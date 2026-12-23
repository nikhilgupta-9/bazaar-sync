#!/usr/bin/env node
// Check ClickHouse against MySQL before switching DATA_BACKEND=clickhouse.
//
//   npm run ch:verify -- --symbol NIFTY --from 2026-09-01 --to 2026-10-31 [--tables option_chain_history,ohlcv_data]
//
// 1. Row counts per table and month, MySQL vs ClickHouse.
// 2. The same backtest run twice — once on MySQL, once on ClickHouse — and
//    the trade-by-trade P&L compared, plus how long each took.
// Read-only on both databases.
const db = require("../../config/db");
const ch = require("../../config/clickhouse");
const lib = require("../../clickhouse/lib");

(async () => {
    const args = lib.parseArgs();
    const symbol = String(args.symbol || "NIFTY").toUpperCase();
    const from = String(args.from || "");
    const to = String(args.to || "");
    if (!lib.DATE_ARG.test(from) || !lib.DATE_ARG.test(to)) throw new Error("--from and --to must be YYYY-MM-DD");

    let ok = true;
    console.log(`\n[ch:verify] row counts for ${symbol}, ${from}..${to}`);
    const tables = String(args.tables || Object.keys(lib.TABLES).join(",")).split(",").map((t) => t.trim()).filter(Boolean);
    tables.forEach(lib.assertTable);
    for (const table of tables) {
        for (const ym of lib.monthRange(from.slice(0, 7), to.slice(0, 7))) {
            let [a, b] = lib.monthBounds(ym);
            if (a < from) a = from;
            if (b > to) b = to;
            const [m] = await db.query(`SELECT COUNT(*) AS cnt FROM \`${table}\` WHERE symbol = ? AND trade_date BETWEEN ? AND ?`, [symbol, a, b]);
            const [c] = await ch.select(
                `SELECT count() AS cnt FROM ${table} FINAL WHERE symbol = {s:String} AND trade_date BETWEEN {a:Date} AND {b:Date}`,
                { s: symbol, a, b }
            );
            const mc = Number(m.cnt), cc = Number(c.cnt);
            if (!mc && !cc) continue;
            const same = mc === cc;
            if (!same) ok = false;
            console.log(`  ${same ? "✓" : "✗"} ${table} ${ym}: MySQL ${mc.toLocaleString()} / ClickHouse ${cc.toLocaleString()}`);
        }
    }

    if (!args["skip-backtest"]) {
        const { runBacktest } = require("../../services/backtestEngine");
        const params = {
            symbol, expiryType: String(args.expiry || "weekly"), startDate: from, endDate: to,
            entryTime: String(args.entry || "09:20:00"),
            legs: [
                { action: "sell", type: "CE", strikeOffset: 0, qty: 1 },
                { action: "sell", type: "PE", strikeOffset: 0, qty: 1 },
            ],
        };
        // Compare the two SQL paths, not DuckDB's Parquet shortcut.
        process.env.BACKTEST_SKIP_DUCKDB = "1";
        process.env.CLICKHOUSE_SYMBOLS = symbol;
        const run = async (backend) => {
            process.env.DATA_BACKEND = backend;
            const t0 = Date.now();
            const res = await runBacktest(params);
            return { res, ms: Date.now() - t0 };
        };
        const mysqlRun = await run("mysql");
        const chRun = await run("clickhouse");
        const a = mysqlRun.res.trades.map((t) => `${t.entryDate}:${Number(t.pnl).toFixed(2)}`).join(",");
        const b = chRun.res.trades.map((t) => `${t.entryDate}:${Number(t.pnl).toFixed(2)}`).join(",");
        const same = a === b;
        if (!same) ok = false;
        console.log(`\n[ch:verify] short straddle backtest (${params.expiryType}, ${params.entryTime})`);
        console.log(`  MySQL:      ${mysqlRun.res.trades.length} trades, net ${mysqlRun.res.netPnl}, ${mysqlRun.ms} ms`);
        console.log(`  ClickHouse: ${chRun.res.trades.length} trades, net ${chRun.res.netPnl}, ${chRun.ms} ms`);
        console.log(`  ${same ? "✓ identical trade-by-trade P&L" : "✗ results differ — do not switch yet"}`);
        const { getStatus } = require("../../services/historyStore");
        const st = getStatus();
        if (st.fallbacks) {
            ok = false;
            console.log(`  ✗ ${st.fallbacks} ClickHouse queries fell back to MySQL. Last error: ${st.lastError}`);
        }
    }

    console.log(ok ? "\n[ch:verify] all checks passed." : "\n[ch:verify] some checks failed (see ✗ above).");
    await lib.shutdown(ok ? 0 : 2);
})().catch(async (err) => {
    console.error("[ch:verify] failed:", err.message);
    await lib.shutdown(1);
});
