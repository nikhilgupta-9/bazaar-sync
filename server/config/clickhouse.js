// config/clickhouse.js — ClickHouse connection for the heavy time-series
// history tables (option_chain_history, futures_history, ohlcv_data, candles).
//
// MySQL stays the system of record for users, plans, payments, paper trading,
// content and every other small/transactional table. ClickHouse only serves
// the big append-mostly market-history tables, from the VPS's own local disk,
// so backtests and history reads never wait on a download.
//
// Switch:
//   DATA_BACKEND=mysql       (default) — everything reads MySQL, ClickHouse untouched
//   DATA_BACKEND=clickhouse  — history reads that go through services/historyStore.js
//                              use ClickHouse, and fall back to MySQL on any error
//
// The client package is required lazily so a deploy without
// `@clickhouse/client` installed (or with DATA_BACKEND=mysql) never crashes.
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

let client = null;
let loadError = null;

function getConfig() {
    return {
        url: process.env.CLICKHOUSE_URL || "http://127.0.0.1:8123",
        username: process.env.CLICKHOUSE_USER || "default",
        password: process.env.CLICKHOUSE_PASSWORD || "",
        database: process.env.CLICKHOUSE_DB || "bazaar_sync",
    };
}

function isEnabled() {
    return String(process.env.DATA_BACKEND || "mysql").toLowerCase() === "clickhouse";
}

function getClient() {
    if (client) return client;
    if (loadError) throw loadError;
    let createClient;
    try {
        ({ createClient } = require("@clickhouse/client"));
    } catch (err) {
        loadError = new Error(`@clickhouse/client is not installed (run npm install in server/): ${err.message}`);
        throw loadError;
    }
    const cfg = getConfig();
    client = createClient({
        url: cfg.url,
        username: cfg.username,
        password: cfg.password,
        database: cfg.database,
        request_timeout: Number(process.env.CLICKHOUSE_REQUEST_TIMEOUT_MS || 120000),
        compression: { request: false, response: true },
        clickhouse_settings: {
            // mysql2 returns BIGINT as numbers — keep the same shape here.
            output_format_json_quote_64bit_integers: 0,
            date_time_input_format: "best_effort",
        },
    });
    return client;
}

/** Run a SELECT and return plain row objects. */
async function select(query, queryParams = {}, settings = {}) {
    const rs = await getClient().query({
        query,
        query_params: queryParams,
        format: "JSONEachRow",
        clickhouse_settings: settings,
    });
    return rs.json();
}

/** Run DDL / INSERT ... SELECT / anything without a result set. */
async function command(query, settings = {}, queryParams = {}) {
    return getClient().command({ query, query_params: queryParams, clickhouse_settings: settings });
}

/** Insert an array of row objects (or a stream) into a table. */
async function insert(table, values, format = "JSONEachRow", settings = {}) {
    return getClient().insert({ table, values, format, clickhouse_settings: settings });
}

async function ping() {
    try {
        const res = await getClient().ping();
        return Boolean(res && res.success !== false);
    } catch {
        return false;
    }
}

async function close() {
    if (client) {
        await client.close();
        client = null;
    }
}

module.exports = { isEnabled, getConfig, getClient, select, command, insert, ping, close };
