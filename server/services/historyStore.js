// server/services/historyStore.js
// Drop-in replacement for `pool.query(sql, params)` returning `[rows]`.
//
// Routing priority:
//   1. Live/today reads, non-SELECT, or unsupported SQL -> MySQL directly.
//   2. DATA_BACKEND !== "duckdb" (default in prod: "mysql") -> MySQL directly.
//   3. Symbol not in PARQUET_SYMBOLS allowlist (when set) -> MySQL directly.
//   4. Partition ready in local Parquet catalog -> DuckDB (with bounded RAM LRU cache).
//   5. Cold miss -> enqueue async priority fetch for worker + MySQL fallback.
//   6. ANY DuckDB error -> log + automatic MySQL fallback (never crashes API).

const fs = require("fs");
const path = require("path");
const os = require("os");
const { pool } = require("../config/db");
const {
    TABLE_TO_DATASET,
    detectTargetTable,
    isDuckDbCompatible,
    extractPartitionHints,
    toDuckDbQuery,
} = require("./parquetSqlAdapter");
const { ParquetCatalog, DEFAULT_ROOT } = require("./parquetCatalog");

let duckdb = null;
try {
    duckdb = require("duckdb");
} catch {
    // Expected on hosts without recent glibc (e.g. shared hosting) — MySQL fallback takes over.
}

const MEM_CACHE_MAX_BYTES = Number(process.env.PARQUET_MEM_CACHE_MB || 128) * 1024 * 1024;
const FETCH_QUEUE_PATH = path.join(DEFAULT_ROOT, "fetch-queue.json");
const MAX_LATENCY_SAMPLES = 500;

let dbInstance = null;
let dbConn = null;
let catalogInstance = null;

// Bounded in-memory LRU cache (Map preserves insertion order)
const memCache = new Map();
let memCacheBytes = 0;

const metrics = {
    duckdbQueries: 0,
    mysqlQueries: 0,
    cacheHits: 0,
    cacheMisses: 0,
    coldMisses: 0,
    fallbacks: 0,
    lastError: null,
    latenciesMs: [],
};

function getBackend() {
    return String(process.env.DATA_BACKEND || "mysql").toLowerCase();
}

function getAllowlist() {
    const raw = String(process.env.PARQUET_SYMBOLS || "").trim();
    if (!raw) return null; // empty = all ready symbols when backend=duckdb
    return new Set(
        raw
            .split(",")
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
    );
}

function getCatalog() {
    if (!catalogInstance) catalogInstance = new ParquetCatalog(DEFAULT_ROOT);
    return catalogInstance;
}

function getDuckConn() {
    if (!duckdb) return null;
    if (dbConn) return dbConn;
    dbInstance = new duckdb.Database(":memory:");
    dbConn = dbInstance.connect();
    const threads = Math.max(1, Math.min(4, Number(process.env.DUCKDB_THREADS || Math.floor(os.cpus().length / 2) || 2)));
    const memLimitMb = Math.max(256, Number(process.env.DUCKDB_MEMORY_LIMIT_MB || Math.floor((os.totalmem() * 0.25) / 1048576)));
    const tmpDir = path.join(DEFAULT_ROOT, "..", "export-tmp", "duckdb");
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
    if (approxBytes > MEM_CACHE_MAX_BYTES * 0.25) return; // Don't let one giant result evict everything.
    while (memCacheBytes + approxBytes > MEM_CACHE_MAX_BYTES && memCache.size > 0) {
        const oldestKey = memCache.keys().next().value;
        const oldest = memCache.get(oldestKey);
        memCacheBytes -= oldest.bytes;
        memCache.delete(oldestKey);
    }
    memCache.set(key, { rows, bytes: approxBytes });
    memCacheBytes += approxBytes;
}

function enqueueColdFetch({ symbol, dataset, year = "2026", expiry = null }) {
    try {
        fs.mkdirSync(path.dirname(FETCH_QUEUE_PATH), { recursive: true });
        let q = [];
        if (fs.existsSync(FETCH_QUEUE_PATH)) {
            q = JSON.parse(fs.readFileSync(FETCH_QUEUE_PATH, "utf8")) || [];
        }
        const key = `${dataset}:${symbol}:${year}:${expiry || "*"}`;
        if (!q.some((item) => item.key === key)) {
            q.push({ key, symbol, dataset, year, expiry, requestedAt: new Date().toISOString() });
            if (q.length > 200) q = q.slice(-200);
            const tmp = `${FETCH_QUEUE_PATH}.tmp.${process.pid}`;
            fs.writeFileSync(tmp, JSON.stringify(q, null, 2));
            fs.renameSync(tmp, FETCH_QUEUE_PATH);
        }
    } catch {
        // Queueing is best-effort; MySQL fallback serves the request immediately.
    }
}

function todayIst() {
    return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function usesDuckDbFor(symbol) {
    if (getBackend() !== "duckdb" || !duckdb) return false;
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
    // DuckDB returns BigInt for INT64 (OI/volume) and Date objects for DATE columns.
    return rows.map((r) => {
        const out = {};
        for (const [k, v] of Object.entries(r)) {
            if (typeof v === "bigint") out[k] = Number(v);
            else if (v instanceof Date) out[k] = v.toISOString().slice(0, 10);
            else out[k] = v;
        }
        return out;
    });
}

/**
 * Drop-in replacement for `pool.query(sql, params)` returning `[rows, fields]`.
 */
async function query(sql, params = [], opts = {}) {
    const start = performance.now();
    const mysqlPool = opts.mysqlPool || pool;
    const catalog = opts.catalog || getCatalog();
    const duckRunner = opts.duckRunner || runDuck;

    if (getBackend() !== "duckdb" || !isDuckDbCompatible(sql)) {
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

    // Today's live trading day always comes from MySQL.
    const today = todayIst();
    if (hints.tradeDate === today || (hints.dateTo && hints.dateTo >= today)) {
        metrics.mysqlQueries++;
        return mysqlPool.query(sql, params);
    }

    // Only allow DuckDB when native module is present (or custom test runner injected).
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
        enqueueColdFetch({
            symbol: hints.symbol,
            dataset,
            year: (hints.tradeDate || hints.expiry || "2026").slice(0, 4),
            expiry: hints.expiry,
        });
        metrics.mysqlQueries++;
        return mysqlPool.query(sql, params);
    }

    const cacheKey = `${dataset}|${hints.symbol}|${sql}|${JSON.stringify(params)}|${resolved.map((r) => r.entry.sha256.slice(0, 8)).join(",")}`;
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
        const rawRows = await duckRunner(adapted.sql, adapted.params);
        const rows = normalizeDuckRows(rawRows);
        cacheSet(cacheKey, rows);
        metrics.duckdbQueries++;
        recordLatency(performance.now() - start);
        return [rows, undefined];
    } catch (err) {
        metrics.fallbacks++;
        metrics.lastError = { message: err.message, at: new Date().toISOString() };
        console.warn(`[historyStore] DuckDB fallback to MySQL (${hints.symbol}/${dataset}): ${err.message}`);
        metrics.mysqlQueries++;
        return mysqlPool.query(sql, params);
    }
}

function getStatus() {
    const totalCacheOps = metrics.cacheHits + metrics.cacheMisses;
    return {
        backend: getBackend(),
        duckdbAvailable: Boolean(duckdb),
        allowlist: getAllowlist() ? [...getAllowlist()] : "ALL",
        duckdbQueries: metrics.duckdbQueries,
        mysqlQueries: metrics.mysqlQueries,
        coldMisses: metrics.coldMisses,
        fallbacks: metrics.fallbacks,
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
        catalog: getCatalog().summary(),
    };
}

function clearMemoryCache() {
    memCache.clear();
    memCacheBytes = 0;
}

module.exports = {
    query,
    usesDuckDbFor,
    getStatus,
    getCatalog,
    clearMemoryCache,
    enqueueColdFetch,
};
