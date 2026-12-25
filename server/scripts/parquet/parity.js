// server/scripts/parquet/parity.js
// Compares MySQL vs `local-parquet` (hyparquet) results across ALL core Simulator
// historical queries for one or more 2026 dates. Prints exact JSON diff.
//
// Usage:
//   node scripts/parquet/parity.js --symbol=NIFTY --date=2026-06-11
//   node scripts/parquet/parity.js --symbol=NIFTY --dates=2026-06-11,2026-06-12 --backend=local-parquet

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env"), quiet: true });
const { pool } = require("../../config/db");
const historyStore = require("../../services/historyStore");

function parseArgs() {
    const out = { symbol: "NIFTY", dates: [], backend: "local-parquet" };
    for (const a of process.argv.slice(2)) {
        if (a.startsWith("--symbol=")) out.symbol = a.split("=")[1].trim().toUpperCase();
        else if (a.startsWith("--date=")) out.dates.push(a.split("=")[1].trim());
        else if (a.startsWith("--dates=")) {
            out.dates.push(...a.split("=")[1].split(",").map((d) => d.trim()).filter(Boolean));
        } else if (a.startsWith("--backend=")) out.backend = a.split("=")[1].trim();
    }
    return out;
}

function approxEqual(a, b, tol = 0.01) {
    if (a === b) return true;
    if (a == null && b == null) return true;
    if (a == null || b == null) return false;
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return Math.abs(na - nb) <= tol;
    const sa = a instanceof Date ? a.toISOString().slice(0, 10) : String(a);
    const sb = b instanceof Date ? b.toISOString().slice(0, 10) : String(b);
    return sa === sb;
}

function diffRows(myRows, pqRows) {
    if (myRows.length !== pqRows.length) {
        return { reason: `row_count_mismatch`, mysql: myRows.length, parquet: pqRows.length };
    }
    for (let i = 0; i < myRows.length; i++) {
        const keys = [...new Set([...Object.keys(myRows[i]), ...Object.keys(pqRows[i])])];
        for (const k of keys) {
            if (!approxEqual(myRows[i][k], pqRows[i][k])) {
                return {
                    reason: `value_mismatch`,
                    row: i,
                    column: k,
                    mysql: myRows[i][k],
                    parquet: pqRows[i][k],
                };
            }
        }
    }
    return null;
}

async function runDateParity(symbol, date) {
    const queries = [
        {
            name: "candles_ohlcv_day",
            sql: "SELECT trade_time, open, high, low, close, volume FROM ohlcv_data WHERE symbol = ? AND trade_date = ? ORDER BY trade_time ASC",
            params: [symbol, date],
        },
        {
            name: "spot_at_09_15",
            sql: "SELECT close FROM ohlcv_data WHERE symbol = ? AND trade_date = ? AND trade_time >= ? ORDER BY trade_time ASC LIMIT 1",
            params: [symbol, date, "09:15:00"],
        },
        {
            name: "chain_expiries",
            sql: "SELECT DISTINCT expiry FROM option_chain_history WHERE symbol = ? AND trade_date = ? ORDER BY expiry ASC",
            params: [symbol, date],
        },
        {
            name: "futures_at_09_15",
            sql: "SELECT expiry, close, oi FROM futures_history WHERE symbol = ? AND trade_date = ? AND trade_time = ? ORDER BY expiry ASC",
            params: [symbol, date, "09:15:00"],
        },
        {
            name: "futures_nearest_12_00",
            sql: "SELECT expiry, close FROM futures_history WHERE symbol = ? AND trade_date = ? AND trade_time <= ? ORDER BY trade_time DESC, expiry ASC LIMIT 1",
            params: [symbol, date, "12:00:00"],
        },
    ];

    // Add expiry-specific chain & replay queries dynamically if expiries exist in MySQL.
    const [expRows] = await pool.query(
        "SELECT DISTINCT expiry FROM option_chain_history WHERE symbol = ? AND trade_date = ? ORDER BY expiry ASC LIMIT 1",
        [symbol, date]
    );
    if (expRows.length) {
        const exp = expRows[0].expiry instanceof Date ? expRows[0].expiry.toISOString().slice(0, 10) : String(expRows[0].expiry).slice(0, 10);
        queries.push({
            name: `chain_times_${exp}`,
            sql: "SELECT DISTINCT trade_time FROM option_chain_history WHERE symbol = ? AND trade_date = ? AND expiry = ? ORDER BY trade_time ASC",
            params: [symbol, date, exp],
        });
        const [tRows] = await pool.query(
            "SELECT DISTINCT trade_time FROM option_chain_history WHERE symbol = ? AND trade_date = ? AND expiry = ? ORDER BY trade_time ASC LIMIT 1",
            [symbol, date, exp]
        );
        if (tRows.length) {
            const tm = String(tRows[0].trade_time);
            queries.push({
                name: `chain_snapshot_${exp}_${tm}`,
                sql: `SELECT strike, underlying_price, ce_ltp, ce_oi, ce_iv, ce_delta, pe_ltp, pe_oi, pe_iv, pe_delta
                      FROM option_chain_history
                      WHERE symbol = ? AND trade_date = ? AND expiry = ? AND trade_time = ?
                      ORDER BY strike ASC`,
                params: [symbol, date, exp, tm],
            });
            const [sRows] = await pool.query(
                "SELECT DISTINCT strike FROM option_chain_history WHERE symbol = ? AND trade_date = ? AND expiry = ? AND trade_time = ? ORDER BY strike ASC LIMIT 3",
                [symbol, date, exp, tm]
            );
            if (sRows.length) {
                queries.push({
                    name: `replay_strikes_${exp}`,
                    sql: `SELECT trade_time, strike, underlying_price, ce_ltp, pe_ltp, ce_volume, pe_volume, ce_oi, pe_oi
                          FROM option_chain_history
                          WHERE symbol = ? AND trade_date = ? AND expiry = ? AND strike IN (?)
                          ORDER BY trade_time ASC`,
                    params: [symbol, date, exp, sRows.map((r) => Number(r.strike))],
                });
            }
        }
    }

    let failed = 0;
    const results = [];
    for (const q of queries) {
        const t0 = performance.now();
        const [myRows] = await pool.query(q.sql, q.params);
        const myMs = Math.round((performance.now() - t0) * 10) / 10;

        historyStore.clearMemoryCache();
        const t1 = performance.now();
        const [pqRows] = await historyStore.query(q.sql, q.params);
        const pqMs = Math.round((performance.now() - t1) * 10) / 10;

        const diff = diffRows(myRows, pqRows);
        const status = diff ? "FAIL" : "PASS";
        if (diff) failed++;
        results.push({ name: q.name, status, mysqlRows: myRows.length, parquetRows: pqRows.length, myMs, pqMs, diff });
        console.log(`[parity ${date}] ${q.name}: mysql=${myRows.length} (${myMs}ms) | parquet=${pqRows.length} (${pqMs}ms) => ${status}${diff ? " " + JSON.stringify(diff) : ""}`);
    }
    return { failed, results };
}

(async () => {
    const args = parseArgs();
    if (!args.dates.length) {
        console.error("Usage: node scripts/parquet/parity.js --symbol=NIFTY --dates=YYYY-MM-DD,YYYY-MM-DD [--backend=local-parquet]");
        process.exit(1);
    }

    process.env.DATA_BACKEND = args.backend;
    process.env.PARQUET_SYMBOLS = args.symbol;

    let totalFailed = 0;
    for (const d of args.dates) {
        const r = await runDateParity(args.symbol, d);
        totalFailed += r.failed;
    }

    console.log("[historyStore status]", JSON.stringify(historyStore.getStatus(), null, 2));
    await pool.end();
    process.exit(totalFailed ? 1 : 0);
})().catch((err) => {
    console.error("[parity] Error:", err);
    process.exit(1);
});
