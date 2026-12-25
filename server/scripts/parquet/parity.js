// server/scripts/parquet/parity.js
// Compares MySQL vs DuckDB results for key historical Simulator queries on a symbol + date.
// Usage: node scripts/parquet/parity.js --symbol=NIFTY --date=2026-06-11
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env"), quiet: true });
const { pool } = require("../../config/db");
const historyStore = require("../../services/historyStore");

function parseArgs() {
    const out = {};
    for (const a of process.argv.slice(2)) {
        const m = a.match(/^--([a-z-]+)=(.*)$/);
        if (m) out[m[1]] = m[2];
    }
    return out;
}

function approxEqual(a, b, tol = 0.01) {
    if (a === b) return true;
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return Math.abs(na - nb) <= tol;
    return String(a ?? "") === String(b ?? "");
}

function diffRows(myRows, dkRows) {
    if (myRows.length !== dkRows.length) {
        return `Row count mismatch: mysql=${myRows.length} duckdb=${dkRows.length}`;
    }
    for (let i = 0; i < myRows.length; i++) {
        for (const k of Object.keys(myRows[i])) {
            if (!approxEqual(myRows[i][k], dkRows[i][k])) {
                return `Diff at row ${i}.${k}: mysql=${myRows[i][k]} duckdb=${dkRows[i][k]}`;
            }
        }
    }
    return null;
}

(async () => {
    const { symbol = "NIFTY", date } = parseArgs();
    if (!date) {
        console.error("Usage: node scripts/parquet/parity.js --symbol=NIFTY --date=YYYY-MM-DD");
        process.exit(1);
    }

    const queries = [
        {
            name: "ohlcv_day_candles",
            sql: "SELECT trade_date, trade_time, open, high, low, close, volume FROM ohlcv_data WHERE symbol = ? AND trade_date = ? ORDER BY trade_time LIMIT 50",
            params: [symbol.toUpperCase(), date],
        },
        {
            name: "oc_expiries_for_day",
            sql: "SELECT DISTINCT expiry FROM option_chain_history WHERE symbol = ? AND trade_date = ? ORDER BY expiry",
            params: [symbol.toUpperCase(), date],
        },
    ];

    process.env.DATA_BACKEND = "duckdb";
    process.env.PARQUET_SYMBOLS = symbol.toUpperCase();

    let failed = 0;
    for (const q of queries) {
        const t0 = performance.now();
        const [myRows] = await pool.query(q.sql, q.params);
        const myMs = Math.round((performance.now() - t0) * 10) / 10;

        const t1 = performance.now();
        const [dkRows] = await historyStore.query(q.sql, q.params);
        const dkMs = Math.round((performance.now() - t1) * 10) / 10;

        const err = diffRows(myRows, dkRows);
        console.log(`[parity] ${q.name}: mysql=${myRows.length} (${myMs}ms) | duckdb=${dkRows.length} (${dkMs}ms) => ${err ? `FAIL: ${err}` : "PASS"}`);
        if (err) failed++;
    }

    console.log("[historyStore status]", JSON.stringify(historyStore.getStatus(), null, 2));
    await pool.end();
    process.exit(failed ? 1 : 0);
})().catch((err) => {
    console.error("[parity] Error:", err);
    process.exit(1);
});
