// services/historyStore.js — one read path for the big market-history tables.
//
// Callers write ordinary MySQL-style SQL with `?` placeholders (the same SQL
// they already send to mysql2's pool.query) and get back `[rows]`, exactly
// like pool.query. When DATA_BACKEND=clickhouse and the statement only touches
// tables that live in ClickHouse, the `?` placeholders are rewritten into
// ClickHouse typed parameters ({p0:Date}, {p1:Array(Int64)}, ...) and the
// query runs there. Anything else — a MySQL-only function, a write, a table
// ClickHouse doesn't hold — goes to MySQL unchanged.
//
// If ClickHouse errors for any reason the same query is retried on MySQL, so
// a ClickHouse outage degrades to "old speed", never to "no data".
//
// Only switch a call site to this module after checking its SQL is plain
// SELECT/WHERE/ORDER BY/LIMIT/DISTINCT/IN — see server/clickhouse/README.md.
const { pool } = require("../config/db");
const clickhouse = require("../config/clickhouse");

const { toClickHouseQuery, isClickHouseCompatible, CLICKHOUSE_TABLES } = require("./clickhouseSql");

const stats = { clickhouseQueries: 0, mysqlQueries: 0, fallbacks: 0, lastError: null, lastErrorAt: null };
let lastWarnAt = 0;

function querySettings() {
    // FINAL collapses rows that were re-synced and not merged yet, so a
    // backtest never sees the same minute twice. Set CLICKHOUSE_QUERY_FINAL=0
    // only if every write path is guaranteed insert-once.
    const settings = {};
    if (String(process.env.CLICKHOUSE_QUERY_FINAL ?? "1") !== "0") settings.final = 1;
    return settings;
}

async function runMysql(sql, params) {
    stats.mysqlQueries++;
    return pool.query(sql, params);
}

/** Drop-in for pool.query(sql, params) → [rows]. */
async function query(sql, params = []) {
    if (!clickhouse.isEnabled() || !isClickHouseCompatible(sql)) return runMysql(sql, params);
    try {
        const { query: chSql, query_params } = toClickHouseQuery(sql, params);
        const rows = await clickhouse.select(chSql, query_params, querySettings());
        stats.clickhouseQueries++;
        return [rows];
    } catch (err) {
        stats.fallbacks++;
        stats.lastError = err.message;
        stats.lastErrorAt = new Date().toISOString();
        if (Date.now() - lastWarnAt > 60000) {
            lastWarnAt = Date.now();
            console.warn(`[historyStore] ClickHouse query failed, using MySQL instead: ${err.message}`);
        }
        return runMysql(sql, params);
    }
}

function getStatus() {
    return { backend: clickhouse.isEnabled() ? "clickhouse" : "mysql", ...stats };
}

module.exports = { query, getStatus, toClickHouseQuery, isClickHouseCompatible, CLICKHOUSE_TABLES };
