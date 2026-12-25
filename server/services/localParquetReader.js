// server/services/localParquetReader.js
// Pure-JavaScript (zero glibc / zero native binary) LOCAL-ONLY Parquet reader
// powered by `hyparquet` + `hyparquet-compressors`.
//
// HARD RULES (Prompt v2):
//   - NEVER makes Google Drive API calls or HTTP requests in the request path.
//   - Reads ONLY local filesystem Parquet files from PARQUET_ROOT.
//   - Per-query timeout guard (default 1500 ms) so slow reads fall back to MySQL.
//   - Normalizes BigInt -> Number, UTC Date -> 'YYYY-MM-DD', trade_time -> 'HH:MM:SS',
//     and preserves NULL vs 0 identically to mysql2.

const fs = require("fs");
const path = require("path");

const DEFAULT_QUERY_TIMEOUT_MS = Math.max(100, Number(process.env.PARQUET_QUERY_TIMEOUT_MS || 1500));

let _mods = null; // { parquetReadObjects, parquetMetadataAsync, cachedAsyncBuffer, compressors }
let _modLoadFailed = false;

// RAM footer/metadata cache keyed by `${absPath}:${size}:${mtimeMs}` (bounded to 200 files)
const _metaCache = new Map();

const _metrics = {
    queries: 0,
    bytesRead: 0,
    timeouts: 0,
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
        console.warn("[localParquetReader] Pure-JS Parquet module unavailable:", err.message);
        return null;
    }
}

function isAvailable() {
    return !_modLoadFailed;
}

function normalizeValue(key, v) {
    if (v === null || v === undefined) return null;
    if (typeof v === "bigint") return Number(v);
    if (v instanceof Date) {
        if (Number.isNaN(v.getTime())) return null;
        return v.toISOString().slice(0, 10);
    }
    if (key === "trade_time" && typeof v === "string") {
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

function withTimeout(promise, ms, label = "local-parquet query") {
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
            _metrics.timeouts++;
            const err = new Error(`${label} timed out after ${ms}ms`);
            err.code = "PARQUET_TIMEOUT";
            reject(err);
        }, ms);
        if (timer && typeof timer.unref === "function") timer.unref();
    });
    return Promise.race([promise, timeoutPromise]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

function createLocalAsyncBuffer(filePath) {
    const stat = fs.statSync(filePath);
    return {
        byteLength: stat.size,
        stat,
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
 * Guard against any accidental remote / Drive read inside the API request path.
 */
function assertLocalSource(source) {
    if (!source || typeof source !== "object") {
        throw new Error("localParquetReader requires { localPath }");
    }
    if (source.fileId || source.url || source.driveId) {
        throw new Error("Remote/Drive reads are disabled in the API request path (local-parquet only)");
    }
    if (!source.localPath || typeof source.localPath !== "string") {
        throw new Error("localParquetReader requires a localPath string");
    }
    return path.resolve(source.localPath);
}

async function openLocalParquet(filePath) {
    const mods = await loadHyparquet();
    if (!mods) throw new Error("hyparquet module unavailable");

    const abs = path.resolve(filePath);
    const stat = fs.statSync(abs);
    const cacheKey = `${abs}:${stat.size}:${stat.mtimeMs}`;
    const existing = _metaCache.get(cacheKey);
    if (existing) {
        _metaCache.delete(cacheKey);
        _metaCache.set(cacheKey, existing);
        return existing;
    }

    const rawBuf = createLocalAsyncBuffer(abs);
    const asyncBuf = mods.cachedAsyncBuffer(rawBuf);
    const metadata = await mods.parquetMetadataAsync(asyncBuf);
    const entry = { cacheKey, absPath: abs, asyncBuf, metadata, byteLength: stat.size, loadedAt: Date.now() };
    if (_metaCache.size >= 200) {
        const oldestKey = _metaCache.keys().next().value;
        _metaCache.delete(oldestKey);
    }
    _metaCache.set(cacheKey, entry);
    return entry;
}

/**
 * Read objects from a LOCAL Parquet file with optional column projection, row-group
 * metadata pruning (`filter` / `rowGroups`), and hard timeout guard.
 */
async function readLocalRows(source, { columns = undefined, filter = undefined, rowStart = undefined, rowEnd = undefined, timeoutMs = DEFAULT_QUERY_TIMEOUT_MS } = {}) {
    const absPath = assertLocalSource(source);
    const mods = await loadHyparquet();
    if (!mods) throw new Error("hyparquet module unavailable");

    const op = (async () => {
        const opened = await openLocalParquet(absPath);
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
    })();

    return withTimeout(op, timeoutMs, `local-parquet read (${path.basename(absPath)})`);
}

function getStatus() {
    return {
        available: isAvailable(),
        mode: "local-only",
        driveCallsEnabled: false,
        queries: _metrics.queries,
        bytesReadMB: Math.round((_metrics.bytesRead / 1048576) * 1000) / 1000,
        cachedFooters: _metaCache.size,
        timeouts: _metrics.timeouts,
        errors: _metrics.errors,
        lastError: _metrics.lastError,
        timeoutMs: DEFAULT_QUERY_TIMEOUT_MS,
    };
}

function recordError(msg) {
    _metrics.errors++;
    _metrics.lastError = { message: String(msg || ""), at: new Date().toISOString() };
}

function clearCaches() {
    _metaCache.clear();
}

module.exports = {
    loadHyparquet,
    isAvailable,
    normalizeValue,
    normalizeRow,
    assertLocalSource,
    openLocalParquet,
    readLocalRows,
    withTimeout,
    getStatus,
    recordError,
    clearCaches,
    DEFAULT_QUERY_TIMEOUT_MS,
};
