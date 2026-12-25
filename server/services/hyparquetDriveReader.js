// server/services/hyparquetDriveReader.js
// Pure-JavaScript (zero glibc / zero native binary) Parquet reader powered by
// `hyparquet` + `hyparquet-compressors`, reading directly from Google Drive API v3
// via HTTP Range requests (206 Partial Content) OR local Parquet files.
//
// Designed specifically for Hostinger Business shared hosting where native
// `duckdb` fails to load due to older glibc.
//
// Safety guarantees:
//   - Lazy ESM import inside try/catch — never crashes server startup.
//   - OAuth2 token pulled dynamically from googleDriveService (never hardcoded).
//   - Hard per-request timeout (8s) + concurrent identical slice coalescing.
//   - Metadata & footer cached in RAM per fileId so Drive is hit minimally.
//   - Scoped to 2026 index allowlist by default (7 indices).
//   - Any error throws cleanly so historyStore transparently falls back to MySQL.

const fs = require("fs");
const path = require("path");
const { HOT_INDICES } = require("./parquetCatalog");

const RANGE_TIMEOUT_MS = Math.max(1000, Number(process.env.HYPARQUET_TIMEOUT_MS || 8000));
const DEFAULT_MANIFEST_PATH = process.env.HYPARQUET_MANIFEST_PATH
    ? path.resolve(process.env.HYPARQUET_MANIFEST_PATH)
    : path.resolve(__dirname, "../data/parquet/drive-manifest.json");
const MAX_LOCAL_MANIFEST_ENTRIES = 5000;

let _mods = null; // { parquetReadObjects, parquetMetadataAsync, cachedAsyncBuffer, compressors }
let _modLoadFailed = false;

// RAM caches (bounded softly by file count / eviction)
const _metaCache = new Map(); // cacheKey -> { asyncBuf, metadata, byteLength, loadedAt }
const _inFlightSlices = new Map(); // `${cacheKey}:${start}:${end}` -> Promise<ArrayBuffer>
let _manifestCache = { mtimeMs: 0, entries: [] };

const _metrics = {
    rangeRequests: 0,
    coalescedRequests: 0,
    bytesRead: 0,
    queries: 0,
    errors: 0,
    lastError: null,
};

async function loadHyparquet() {
    if (_mods) return _mods;
    if (_modLoadFailed) return null;
    try {
        const [hp, hc] = await Promise.all([
            import("hyparquet"),
            import("hyparquet-compressors"),
        ]);
        _mods = {
            parquetReadObjects: hp.parquetReadObjects,
            parquetMetadataAsync: hp.parquetMetadataAsync,
            cachedAsyncBuffer: hp.cachedAsyncBuffer,
            compressors: hc.compressors,
        };
        return _mods;
    } catch (err) {
        _modLoadFailed = true;
        console.warn("[hyparquet] Pure-JS Parquet module unavailable:", err.message);
        return null;
    }
}

function isAvailable() {
    return !_modLoadFailed;
}

/**
 * Normalize a single Parquet cell to match mysql2 / Bazaar Sync JS conventions:
 *  - BigInt -> Number (OI, volume)
 *  - Date   -> 'YYYY-MM-DD' UTC string (prevents timezone -1 day shift!)
 *  - null/undefined -> null (never silently coerced to 0!)
 */
function normalizeValue(key, v) {
    if (v === null || v === undefined) return null;
    if (typeof v === "bigint") return Number(v);
    if (v instanceof Date) {
        if (Number.isNaN(v.getTime())) return null;
        return v.toISOString().slice(0, 10);
    }
    if (key === "trade_time" && typeof v === "string") {
        // Ensure zero-padded HH:MM:SS
        const m = v.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
        if (m) return `${m[1].padStart(2, "0")}:${m[2]}:${m[3] || "00"}`;
    }
    return v;
}

function normalizeRow(row) {
    const out = {};
    for (const [k, v] of Object.entries(row)) {
        out[k] = normalizeValue(k, v);
    }
    return out;
}

/**
 * Fetch a fresh Google OAuth2 Bearer token via the existing googleDriveService.
 */
async function getDriveBearerToken() {
    const { getDriveClient } = require("./googleDriveService");
    const drive = await getDriveClient();
    const auth = drive?.context?._options?.auth;
    if (!auth || typeof auth.getAccessToken !== "function") {
        throw new Error("Google Drive OAuth client unavailable");
    }
    const res = await auth.getAccessToken();
    const token = typeof res === "string" ? res : res?.token;
    if (!token) throw new Error("Empty Google Drive access token");
    return token;
}

/**
 * Build a coalescing, timeout-guarded AsyncBuffer backed by HTTP Range requests.
 * Works with BOTH Google Drive API v3 (`alt=media` + Bearer token) AND any
 * HTTP Range-capable object store (e.g. Cloudflare R2 / S3 presigned URLs).
 */
function createHttpRangeAsyncBuffer({ url, byteLength, headersFactory, cacheKey, fetchImpl = fetch }) {
    const raw = {
        byteLength,
        async slice(start, end) {
            const safeStart = Math.max(0, start);
            const safeEnd = end != null ? Math.min(byteLength, end) : byteLength;
            if (safeEnd <= safeStart) return new ArrayBuffer(0);

            const sliceKey = `${cacheKey}:${safeStart}:${safeEnd}`;
            if (_inFlightSlices.has(sliceKey)) {
                _metrics.coalescedRequests++;
                return _inFlightSlices.get(sliceKey);
            }

            const p = (async () => {
                const extraHeaders = headersFactory ? await headersFactory() : {};
                const headers = {
                    ...extraHeaders,
                    // HTTP Range end is inclusive; hyparquet passes exclusive end.
                    Range: `bytes=${safeStart}-${safeEnd - 1}`,
                };
                const res = await fetchImpl(url, {
                    headers,
                    signal: AbortSignal.timeout(RANGE_TIMEOUT_MS),
                });
                if (!res.ok && res.status !== 206) {
                    throw new Error(`HTTP Range failed (${res.status}) for ${cacheKey}`);
                }
                const buf = await res.arrayBuffer();
                _metrics.rangeRequests++;
                _metrics.bytesRead += buf.byteLength;
                // If server ignored Range (returned 200 full body), slice locally to exact window.
                if (res.status === 200 && buf.byteLength > safeEnd - safeStart) {
                    return buf.slice(safeStart, safeEnd);
                }
                return buf;
            })().finally(() => {
                _inFlightSlices.delete(sliceKey);
            });

            _inFlightSlices.set(sliceKey, p);
            return p;
        },
    };
    return raw;
}

/**
 * Create a local-file AsyncBuffer (used for Mac testing / small local cache).
 */
function createLocalAsyncBuffer(filePath) {
    const stat = fs.statSync(filePath);
    return {
        byteLength: stat.size,
        async slice(start, end) {
            const safeStart = Math.max(0, start);
            const safeEnd = end != null ? Math.min(stat.size, end) : stat.size;
            const len = safeEnd - safeStart;
            if (len <= 0) return new ArrayBuffer(0);
            const fd = fs.openSync(filePath, "r");
            try {
                const buf = Buffer.allocUnsafe(len);
                fs.readSync(fd, buf, 0, len, safeStart);
                _metrics.bytesRead += len;
                return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
            } finally {
                fs.closeSync(fd);
            }
        },
    };
}

/**
 * Open (and cache metadata for) a Parquet source (Drive fileId, HTTP URL, or local path).
 */
async function openParquetSource({ fileId, url, localPath, byteLength, headersFactory, fetchImpl }) {
    const mods = await loadHyparquet();
    if (!mods) throw new Error("hyparquet module unavailable");

    const cacheKey = fileId ? `drive:${fileId}` : url ? `url:${url}` : `file:${localPath}`;
    const existing = _metaCache.get(cacheKey);
    if (existing && Date.now() - existing.loadedAt < 30 * 60 * 1000) {
        return existing;
    }

    let rawBuf;
    let resolvedSize = byteLength;

    if (localPath) {
        rawBuf = createLocalAsyncBuffer(localPath);
        resolvedSize = rawBuf.byteLength;
    } else if (fileId) {
        const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
        const hFactory = async () => ({ Authorization: `Bearer ${await getDriveBearerToken()}` });
        if (!resolvedSize || resolvedSize <= 0) {
            const hdrs = await hFactory();
            const metaRes = await (fetchImpl || fetch)(
                `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=size`,
                { headers: hdrs, signal: AbortSignal.timeout(RANGE_TIMEOUT_MS) }
            );
            if (!metaRes.ok) throw new Error(`Drive metadata failed (${metaRes.status}) for ${fileId}`);
            const metaJson = await metaRes.json();
            resolvedSize = Number(metaJson.size || 0);
        }
        if (!resolvedSize) throw new Error(`Unknown byteLength for Drive file ${fileId}`);
        rawBuf = createHttpRangeAsyncBuffer({
            url: driveUrl,
            byteLength: resolvedSize,
            headersFactory: hFactory,
            cacheKey,
            fetchImpl,
        });
    } else if (url) {
        if (!resolvedSize || resolvedSize <= 0) {
            const hdrs = headersFactory ? await headersFactory() : {};
            const headRes = await (fetchImpl || fetch)(url, {
                method: "HEAD",
                headers: hdrs,
                signal: AbortSignal.timeout(RANGE_TIMEOUT_MS),
            });
            if (!headRes.ok) throw new Error(`HEAD failed (${headRes.status}) for ${url}`);
            resolvedSize = Number(headRes.headers.get("content-length") || 0);
        }
        if (!resolvedSize) throw new Error(`Unknown Content-Length for ${url}`);
        rawBuf = createHttpRangeAsyncBuffer({
            url,
            byteLength: resolvedSize,
            headersFactory,
            cacheKey,
            fetchImpl,
        });
    } else {
        throw new Error("openParquetSource requires fileId, url, or localPath");
    }

    const asyncBuf = mods.cachedAsyncBuffer(rawBuf);
    const metadata = await mods.parquetMetadataAsync(asyncBuf);
    const entry = { cacheKey, asyncBuf, metadata, byteLength: resolvedSize, loadedAt: Date.now() };
    if (_metaCache.size > 200) {
        const oldestKey = _metaCache.keys().next().value;
        _metaCache.delete(oldestKey);
    }
    _metaCache.set(cacheKey, entry);
    return entry;
}

/**
 * Read objects from a Parquet source with column pushdown & optional row filter.
 * Supports ZSTD/SNAPPY/GZIP/BROTLI/LZ4 via pure-JS `hyparquet-compressors`.
 */
async function readRows(source, { columns = undefined, filter = undefined, rowStart = undefined, rowEnd = undefined } = {}) {
    const mods = await loadHyparquet();
    if (!mods) throw new Error("hyparquet module unavailable");
    const opened = await openParquetSource(source);
    const rows = await mods.parquetReadObjects({
        file: opened.asyncBuf,
        metadata: opened.metadata,
        compressors: mods.compressors,
        columns,
        filter,
        rowStart,
        rowEnd,
    });
    _metrics.queries++;
    return rows.map(normalizeRow);
}

/**
 * Load drive-manifest.json mapping partitioned 2026 index Parquet files on Drive.
 */
function loadManifest(manifestPath = DEFAULT_MANIFEST_PATH) {
    try {
        if (!fs.existsSync(manifestPath)) return [];
        const st = fs.statSync(manifestPath);
        if (st.mtimeMs === _manifestCache.mtimeMs && _manifestCache.entries.length) {
            return _manifestCache.entries;
        }
        const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        const entries = Array.isArray(raw?.files) ? raw.files.slice(0, MAX_LOCAL_MANIFEST_ENTRIES) : [];
        _manifestCache = { mtimeMs: st.mtimeMs, entries };
        return entries;
    } catch (err) {
        _metrics.errors++;
        _metrics.lastError = { message: err.message, at: new Date().toISOString() };
        return [];
    }
}

/**
 * Resolve matching Drive/local Parquet entry for a historical index read.
 * Restricted to HOT_INDICES (7 indices) & 2026 by default for speed & safety.
 */
function resolveManifestEntries({ dataset, symbol, expiry = null, tradeDate = null, year = "2026", manifestEntries = null }) {
    const sym = String(symbol || "").toUpperCase();
    const onlyIndices = String(process.env.HYPARQUET_ALLOW_STOCKS || "false").toLowerCase() !== "true";
    if (onlyIndices && !HOT_INDICES.has(sym)) return [];

    const list = manifestEntries || loadManifest();
    return list.filter((e) => {
        if (e.dataset !== dataset) return false;
        if (String(e.symbol || "").toUpperCase() !== sym) return false;
        if (year && e.year && String(e.year) !== String(year)) return false;
        if (dataset === "option_chain" && expiry && e.expiry !== expiry) return false;
        if (tradeDate && e.minDate && e.maxDate && (tradeDate < e.minDate || tradeDate > e.maxDate)) return false;
        return Boolean(e.fileId || e.url || (e.localPath && fs.existsSync(e.localPath)));
    });
}

function getStatus() {
    return {
        available: isAvailable(),
        rangeRequests: _metrics.rangeRequests,
        coalescedRequests: _metrics.coalescedRequests,
        bytesReadMB: Math.round((_metrics.bytesRead / 1048576) * 1000) / 1000,
        queries: _metrics.queries,
        cachedFooters: _metaCache.size,
        errors: _metrics.errors,
        lastError: _metrics.lastError,
    };
}

function recordError(msg) {
    _metrics.errors++;
    _metrics.lastError = { message: String(msg || ""), at: new Date().toISOString() };
}

function clearCaches() {
    _metaCache.clear();
    _inFlightSlices.clear();
    _manifestCache = { mtimeMs: 0, entries: [] };
}

module.exports = {
    loadHyparquet,
    isAvailable,
    normalizeValue,
    normalizeRow,
    createHttpRangeAsyncBuffer,
    openParquetSource,
    readRows,
    loadManifest,
    resolveManifestEntries,
    getStatus,
    recordError,
    clearCaches,
};
