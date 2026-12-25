// server/services/historyStore.js
// Drop-in replacement for `pool.query(sql, params)` returning `[rows, fields]`.
//
// Prompt v2 Routing (NO Google Drive calls ever in the API request path!):
//   1. Live/today reads, non-SELECT, or unsupported SQL -> MySQL directly.
//   2. DATA_BACKEND === "mysql" (production default) -> MySQL directly.
//   3. Symbol not in PARQUET_SYMBOLS allowlist (when set) -> MySQL directly.
//   4. DATA_BACKEND === "local-parquet":
//        Resolve exact local file(s) from catalog.json -> read via pure-JS
//        `localParquetReader` (hyparquet) with hard per-query timeout (default 1.5s)
//        and bounded 128 MB RAM LRU cache.
//   5. DATA_BACKEND === "duckdb" (dev/VPS where native module loads):
//        Resolve exact local file(s) from catalog.json -> DuckDB + RAM LRU cache.
//   6. ANY miss, parse error, corrupt SHA, or timeout -> log + transparent MySQL fallback.

const os = require("os");
const fs = require("fs");
const path = require("path");
const { pool } = require("../config/db");
const {
    TABLE_TO_DATASET,
    detectTargetTable,
    isDuckDbCompatible,
    extractPartitionHints,
    toDuckDbQuery,
} = require("./parquetSqlAdapter");
const { ParquetCatalog, resolveParquetRoot } = require("./parquetCatalog");
const localReader = require("./localParquetReader");

let duckdb = null;
try {
    duckdb = require("duckdb");
} catch {
    // Expected on Hostinger shared hosting (older glibc) — local-parquet uses pure-JS hyparquet.
}

const MEM_CACHE_MAX_BYTES = Number(process.env.PARQUET_MEM_CACHE_MB || 128) * 1024 * 1024;
const MAX_LATENCY_SAMPLES = 500;

let dbInstance = null;
let dbConn = null;
let catalogInstance = null;
let catalogRootUsed = null;

// Bounded in-memory LRU cache (Map preserves insertion order)
const memCache = new Map();
let memCacheBytes = 0;

const metrics = {
    parquetQueries: 0,
    mysqlQueries: 0,
    cacheHits: 0,
    cacheMisses: 0,
    coldMisses: 0,
    fallbacks: 0,
    timeouts: 0,
    lastError: null,
    latenciesMs: [],
};

function getBackend() {
    const raw = String(process.env.DATA_BACKEND || "mysql").trim().toLowerCase();
    // Map legacy "hyparquet" flag to local-parquet (Drive reads are permanently disabled in request path).
    if (raw === "hyparquet") return "local-parquet";
    return raw;
}

function getAllowlist() {
    const raw = String(process.env.PARQUET_SYMBOLS || "").trim();
    if (!raw) return null;
    return new Set(
        raw
            .split(",")
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
    );
}

function getCatalog() {
    const root = resolveParquetRoot();
    if (!catalogInstance || catalogRootUsed !== root) {
        catalogInstance = new ParquetCatalog(root);
        catalogRootUsed = root;
    }
    return catalogInstance;
}

function getDuckConn() {
    if (!duckdb) return null;
    if (dbConn) return dbConn;
    const root = resolveParquetRoot();
    dbInstance = new duckdb.Database(":memory:");
    dbConn = dbInstance.connect();
    const threads = Math.max(1, Math.min(4, Number(process.env.DUCKDB_THREADS || Math.floor(os.cpus().length / 2) || 2)));
    const memLimitMb = Math.max(256, Number(process.env.DUCKDB_MEMORY_LIMIT_MB || Math.floor((os.totalmem() * 0.25) / 1048576)));
    const tmpDir = path.join(root, "..", "tmp", "duckdb");
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
        dbConn.run(`SET threads = ${threads};`);
        dbConn.run(`SET memory_limit = '${memLimitMb}MB';`);
        dbConn.run(`SET temp_directory = '${tmpDir.replace(/'/g, "''")}';`);
    } catch {
        // Non-fatal tuning failure.
    }
    return dbConn;
}

function recordLatency(ms) {
    metrics.latenciesMs.push(ms);
    if (metrics.latenciesMs.length > MAX_LATENCY_SAMPLES) {
        metrics.latenciesMs.shift();
    }
}

function percentile(arr, p) {
    if (!arr.length) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
    return Math.round(sorted[idx] * 100) / 100;
}

function cacheGet(key) {
    const entry = memCache.get(key);
    if (!entry) return null;
    memCache.delete(key);
    memCache.set(key, entry);
    return entry.rows;
}

function cacheSet(key, rows) {
    let approxBytes;
    try {
        approxBytes = Buffer.byteLength(JSON.stringify(rows), "utf8");
    } catch {
        return;
    }
    if (approxBytes > MEM_CACHE_MAX_BYTES * 0.25) return;
    while (memCacheBytes + approxBytes > MEM_CACHE_MAX_BYTES && memCache.size > 0) {
        const oldestKey = memCache.keys().next().value;
        const oldest = memCache.get(oldestKey);
        memCacheBytes -= oldest.bytes;
        memCache.delete(oldestKey);
    }
    memCache.set(key, { rows, bytes: approxBytes });
    memCacheBytes += approxBytes;
}

function todayIst() {
    return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function paramIndexBefore(sql, pos) {
    let inQuote = false;
    let idx = 0;
    for (let i = 0; i < pos; i++) {
        if (sql[i] === "'" && sql[i - 1] !== "\\") inQuote = !inQuote;
        else if (sql[i] === "?" && !inQuote) idx++;
    }
    return idx;
}

function parseSimpleFilters(sql, params = []) {
    const timeFilters = []; // { op, value }
    const timeRe = /\btrade_time\s*(=|>=|<=|>|<)\s*(?:'(\d{1,2}:\d{2}(?::\d{2})?)'|\?)/gi;
    let m;
    while ((m = timeRe.exec(sql)) !== null) {
        const op = m[1];
        const raw = m[2] != null ? m[2] : params[paramIndexBefore(sql, m.index)];
        if (typeof raw === "string") {
            timeFilters.push({ op, value: localReader.normalizeValue("trade_time", raw) });
        }
    }

    let strikeIn = null;
    const strikeInRe = /\bstrike\s+IN\s*\(\s*\?\s*\)/i;
    const sm = strikeInRe.exec(sql);
    if (sm) {
        const arr = params[paramIndexBefore(sql, sm.index)];
        if (Array.isArray(arr)) strikeIn = new Set(arr.map(Number));
    }

    const underlyingNotNull = /\bunderlying_price\s+IS\s+NOT\s+NULL\b/i.test(sql);

    return { timeFilters, strikeIn, underlyingNotNull };
}

function isSimpleLocalSqlSupported(sql) {
    // Reject joins, unions, grouping, ORs, BETWEEN, aggregates, arbitrary inequalities.
    if (/\b(?:JOIN|GROUP\s+BY|HAVING|UNION|BETWEEN|OR)\b|\b(?:MAX|MIN|SUM|COUNT|AVG)\s*\(|!=/i.test(sql)) {
        return false;
    }
    // Allow `IN (?)` ONLY for `strike IN (?)`.
    const inMatches = sql.match(/\b[a-z0-9_]+\s+IN\s*\(/gi) || [];
    for (const im of inMatches) {
        if (!/^strike\s+IN\s*\(/i.test(im)) return false;
    }
    // Allow `IS NOT NULL` ONLY for `underlying_price IS NOT NULL`.
    const isNullMatches = sql.match(/\b[a-z0-9_]+\s+IS\s+(?:NOT\s+)?NULL\b/gi) || [];
    for (const nm of isNullMatches) {
        if (!/^underlying_price\s+IS\s+NOT\s+NULL$/i.test(nm)) return false;
    }
    // Allow `<`, `<=`, `>`, `>=` ONLY on `trade_time`.
    const ineqStrip = sql.replace(/\btrade_time\s*[<>]=?\s*(?:'[^']*'|\?)/gi, "");
    if (/[<>]/.test(ineqStrip)) return false;
    return true;
}

function extractSelectColumns(sql) {
    const m = sql.match(/^\s*SELECT\s+(?:DISTINCT\s+)?([\s\S]+?)\s+FROM\b/i);
    if (!m) return null;
    const raw = m[1].trim();
    if (raw === "*") return null;
    const cols = raw
        .split(",")
        .map((c) => c.trim().replace(/^[a-z0-9_]+\./i, ""))
        .map((c) => c.split(/\s+AS\s+/i)[0].trim())
        .filter((c) => /^[a-z0-9_]+$/i.test(c));
    return cols.length ? cols : null;
}

function parseOrderBy(sql) {
    const m = sql.match(/\bORDER\s+BY\s+([\s\S]+?)(?:\bLIMIT\b|$)/i);
    if (!m) return [];
    return m[1]
        .split(",")
        .map((part) => part.trim())
        .map((part) => {
            const pm = part.match(/^([a-z0-9_]+)(?:\s+(ASC|DESC))?$/i);
            return pm ? { col: pm[1], dir: String(pm[2] || "ASC").toUpperCase() === "DESC" ? -1 : 1 } : null;
        })
        .filter(Boolean);
}

function projectRow(row, selectCols) {
    if (!selectCols) return row;
    const out = {};
    for (const c of selectCols) out[c] = row[c] !== undefined ? row[c] : null;
    return out;
}

function compareValues(a, b) {
    if (a === b) return 0;
    if (a == null) return -1;
    if (b == null) return 1;
    if (typeof a === "number" && typeof b === "number") return a - b;
    return String(a).localeCompare(String(b));
}

function usesDuckDbFor(symbol) {
    const backend = getBackend();
    if (backend === "duckdb" && !duckdb) return false;
    if (backend !== "duckdb" && backend !== "local-parquet") return false;
    const allow = getAllowlist();
    if (!allow) return true;
    return Boolean(symbol && allow.has(String(symbol).toUpperCase()));
}

function runDuck(sql, params) {
    return new Promise((resolve, reject) => {
        const conn = getDuckConn();
        if (!conn) return reject(new Error("DuckDB native module unavailable"));
        if (!params || !params.length) {
            conn.all(sql, (err, rows) => (err ? reject(err) : resolve(rows || [])));
        } else {
            conn.all(sql, ...params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
        }
    });
}

function normalizeDuckRows(rows) {
    return rows.map((r) => localReader.normalizeRow(r));
}

function matchTimeOp(val, op, target) {
    if (val == null || target == null) return false;
    if (op === "=") return val === target;
    if (op === ">=") return val >= target;
    if (op === "<=") return val <= target;
    if (op === ">") return val > target;
    if (op === "<") return val < target;
    return false;
}

/**
 * Drop-in replacement for `pool.query(sql, params)` returning `[rows, fields]`.
 */
async function query(sql, params = [], opts = {}) {
    const start = performance.now();
    const mysqlPool = opts.mysqlPool || pool;
    const catalog = opts.catalog || getCatalog();
    const duckRunner = opts.duckRunner || runDuck;
    const readerFn = opts.localReaderFn || localReader.readLocalRows;
    const timeoutMs = Number(opts.timeoutMs || process.env.PARQUET_QUERY_TIMEOUT_MS || localReader.DEFAULT_QUERY_TIMEOUT_MS);

    const backend = getBackend();
    if ((backend !== "duckdb" && backend !== "local-parquet") || !isDuckDbCompatible(sql)) {
        metrics.mysqlQueries++;
        return mysqlPool.query(sql, params);
    }

    const tableName = detectTargetTable(sql);
    const dataset = TABLE_TO_DATASET[tableName];
    const hints = extractPartitionHints(sql, params);
    if (!hints.symbol || !usesDuckDbFor(hints.symbol)) {
        metrics.mysqlQueries++;
        return mysqlPool.query(sql, params);
    }

    // Today's live trading day always reads MySQL live tables directly.
    const today = todayIst();
    if (hints.tradeDate === today || (hints.dateTo && hints.dateTo >= today)) {
        metrics.mysqlQueries++;
        return mysqlPool.query(sql, params);
    }

    // Local-only pure-JS `hyparquet` mode (zero Drive calls in request path!).
    if (backend === "local-parquet") {
        if (!isSimpleLocalSqlSupported(sql)) {
            metrics.mysqlQueries++;
            return mysqlPool.query(sql, params);
        }

        const resolved = catalog.resolve({
            dataset,
            symbol: hints.symbol,
            expiry: hints.expiry,
            tradeDate: hints.tradeDate,
            dateFrom: hints.dateFrom,
            dateTo: hints.dateTo,
        });
        if (!resolved.length) {
            metrics.coldMisses++;
            metrics.mysqlQueries++;
            return mysqlPool.query(sql, params);
        }

        const cacheKey = `lp|${dataset}|${hints.symbol}|${sql}|${JSON.stringify(params)}|${resolved.map((r) => r.entry.sha256.slice(0, 8)).join(",")}`;
        const cached = cacheGet(cacheKey);
        if (cached) {
            metrics.cacheHits++;
            recordLatency(performance.now() - start);
            return [cached, undefined];
        }
        metrics.cacheMisses++;

        try {
            const filters = parseSimpleFilters(sql, params);
            const distinctMatch = sql.match(/^\s*SELECT\s+DISTINCT\s+([a-z0-9_]+)\s+FROM\b/i);
            const selectCols = distinctMatch ? [distinctMatch[1]] : extractSelectColumns(sql);
            const needed = new Set(selectCols || []);
            if (needed.size) {
                if (hints.tradeDate) needed.add("trade_date");
                if (hints.expiry) needed.add("expiry");
                if (filters.timeFilters.length) needed.add("trade_time");
                if (filters.strikeIn) needed.add("strike");
                if (filters.underlyingNotNull) needed.add("underlying_price");
            }
            const columns = needed.size ? [...needed] : undefined;

            const rawRows = [];
            const deadline = Date.now() + timeoutMs;
            for (const item of resolved) {
                const remainingMs = Math.max(50, deadline - Date.now());
                const part = await readerFn({ localPath: item.absPath }, { columns, timeoutMs: remainingMs });
                for (const r of part) {
                    if (hints.tradeDate && r.trade_date !== hints.tradeDate) continue;
                    if (hints.expiry && r.expiry !== hints.expiry) continue;
                    if (filters.underlyingNotNull && r.underlying_price == null) continue;
                    if (filters.strikeIn && !filters.strikeIn.has(Number(r.strike))) continue;
                    let timeOk = true;
                    for (const tf of filters.timeFilters) {
                        if (!matchTimeOp(r.trade_time, tf.op, tf.value)) {
                            timeOk = false;
                            break;
                        }
                    }
                    if (!timeOk) continue;
                    rawRows.push(r);
                }
            }

            let rows;
            if (distinctMatch) {
                const col = distinctMatch[1];
                const seen = new Set();
                rows = [];
                for (const r of rawRows) {
                    const v = r[col];
                    if (v != null && !seen.has(v)) {
                        seen.add(v);
                        rows.push({ [col]: v });
                    }
                }
            } else {
                rows = rawRows;
            }

            const orderSpec = parseOrderBy(sql);
            if (orderSpec.length) {
                rows.sort((a, b) => {
                    for (const { col, dir } of orderSpec) {
                        const cmp = compareValues(a[col], b[col]);
                        if (cmp !== 0) return cmp * dir;
                    }
                    return 0;
                });
            }

            const limitMatch = sql.match(/\bLIMIT\s+(\d+)\b/i);
            if (limitMatch) rows = rows.slice(0, Number(limitMatch[1]));

            if (!distinctMatch && selectCols) {
                rows = rows.map((r) => projectRow(r, selectCols));
            }

            cacheSet(cacheKey, rows);
            metrics.parquetQueries++;
            recordLatency(performance.now() - start);
            return [rows, undefined];
        } catch (err) {
            if (err.code === "PARQUET_TIMEOUT") metrics.timeouts++;
            localReader.recordError(err.message);
            metrics.fallbacks++;
            metrics.lastError = { message: err.message, at: new Date().toISOString() };
            console.warn(`[historyStore] local-parquet fallback to MySQL (${hints.symbol}/${dataset}): ${err.message}`);
            metrics.mysqlQueries++;
            return mysqlPool.query(sql, params);
        }
    }

    // Native DuckDB path (only when available or injected in tests).
    if (!opts.duckRunner && !duckdb) {
        metrics.mysqlQueries++;
        return mysqlPool.query(sql, params);
    }

    const resolved = catalog.resolve({
        dataset,
        symbol: hints.symbol,
        expiry: hints.expiry,
        tradeDate: hints.tradeDate,
        dateFrom: hints.dateFrom,
        dateTo: hints.dateTo,
    });

    if (!resolved.length) {
        metrics.coldMisses++;
        metrics.mysqlQueries++;
        return mysqlPool.query(sql, params);
    }

    const cacheKey = `dk|${dataset}|${hints.symbol}|${sql}|${JSON.stringify(params)}|${resolved.map((r) => r.entry.sha256.slice(0, 8)).join(",")}`;
    const cached = cacheGet(cacheKey);
    if (cached) {
        metrics.cacheHits++;
        recordLatency(performance.now() - start);
        return [cached, undefined];
    }
    metrics.cacheMisses++;

    try {
        const filePaths = resolved.map((r) => r.absPath);
        const adapted = toDuckDbQuery(sql, params, tableName, filePaths);
        const rawRows = await localReader.withTimeout(
            duckRunner(adapted.sql, adapted.params),
            timeoutMs,
            `duckdb query (${hints.symbol}/${dataset})`
        );
        const rows = normalizeDuckRows(rawRows);
        cacheSet(cacheKey, rows);
        metrics.parquetQueries++;
        recordLatency(performance.now() - start);
        return [rows, undefined];
    } catch (err) {
        if (err.code === "PARQUET_TIMEOUT") metrics.timeouts++;
        metrics.fallbacks++;
        metrics.lastError = { message: err.message, at: new Date().toISOString() };
        console.warn(`[historyStore] DuckDB fallback to MySQL (${hints.symbol}/${dataset}): ${err.message}`);
        metrics.mysqlQueries++;
        return mysqlPool.query(sql, params);
    }
}

function getStatus() {
    const totalCacheOps = metrics.cacheHits + metrics.cacheMisses;
    const catSummary = getCatalog().summary();
    const backend = getBackend();
    const readerAvailable = backend === "duckdb" ? Boolean(duckdb) : localReader.isAvailable();
    return {
        backend,
        readerAvailable,
        duckdbAvailable: Boolean(duckdb),
        hyparquet: localReader.getStatus(),
        allowlist: getAllowlist() ? [...getAllowlist()] : "ALL",
        parquetQueries: metrics.parquetQueries,
        duckdbQueries: metrics.parquetQueries, // kept for backward compatibility
        mysqlQueries: metrics.mysqlQueries,
        coldMisses: metrics.coldMisses,
        fallbacks: metrics.fallbacks,
        timeouts: metrics.timeouts,
        lastError: metrics.lastError,
        cache: {
            entries: memCache.size,
            usedMB: Math.round((memCacheBytes / 1048576) * 100) / 100,
            capMB: Math.round(MEM_CACHE_MAX_BYTES / 1048576),
            hitRatePct: totalCacheOps ? Math.round((metrics.cacheHits / totalCacheOps) * 1000) / 10 : 0,
        },
        latencyMs: {
            p50: percentile(metrics.latenciesMs, 50),
            p95: percentile(metrics.latenciesMs, 95),
            samples: metrics.latenciesMs.length,
        },
        lastSyncAt: catSummary.lastSyncAt,
        catalog: catSummary,
    };
}

function clearMemoryCache() {
    memCache.clear();
    memCacheBytes = 0;
}

module.exports = {
    query,
    usesDuckDbFor,
    isSimpleLocalSqlSupported,
    getBackend,
    getStatus,
    getCatalog,
    clearMemoryCache,
};
