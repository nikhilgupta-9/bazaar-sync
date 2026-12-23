#!/usr/bin/env node
// Small-scale first run of ClickHouse: one symbol, a few months, backtest only.
//
//   npm run ch:pilot -- --symbol NIFTY --months 3
//
// Steps (stops at the first failure):
//   1. checks ClickHouse answers (CLICKHOUSE_URL / USER / PASSWORD in server/.env)
//   2. creates the tables (safe to re-run)
//   3. copies that symbol's option_chain_history + ohlcv_data for the last
//      N months from MySQL (read-only on MySQL, row counts checked per month)
//   4. builds candles for that symbol
//   5. runs the same backtest on MySQL and on ClickHouse and compares them
// Then it prints the two .env lines that turn the pilot on. Nothing here
// changes the live app by itself: until DATA_BACKEND=clickhouse is set and the
// API restarted, everything keeps reading MySQL.
const path = require("path");
const { spawnSync } = require("child_process");
const ch = require("../../config/clickhouse");
const lib = require("../../clickhouse/lib");

function run(script, args) {
    console.log(`\n$ node scripts/clickhouse/${script} ${args.join(" ")}`);
    const res = spawnSync(process.execPath, [path.join(__dirname, script), ...args], { stdio: "inherit", env: process.env });
    if (res.status !== 0) throw new Error(`${script} exited with ${res.status}`);
}

(async () => {
    const args = lib.parseArgs();
    const symbol = String(args.symbol || "NIFTY").toUpperCase();
    if (!/^[A-Z0-9&_-]{1,20}$/.test(symbol)) throw new Error("--symbol looks wrong");
    const months = Math.max(1, Math.min(36, Number(args.months) || 3));
    const today = lib.istToday();
    const [y, m] = today.split("-").map(Number);
    const fromMonth = new Date(Date.UTC(y, m - 1 - (months - 1), 1)).toISOString().slice(0, 7);
    const toMonth = today.slice(0, 7);
    const fromDate = `${fromMonth}-01`;

    console.log(`[ch:pilot] ${symbol}, ${fromMonth}..${toMonth} → ClickHouse at ${ch.getConfig().url}`);
    if (!(await ch.ping())) throw new Error("ClickHouse is not reachable. Start it (deploy/clickhouse) and check CLICKHOUSE_* in server/.env.");
    await ch.close();

    run("initSchema.js", []);
    run("migrateFromMysql.js", ["--tables", "option_chain_history,ohlcv_data", "--symbols", symbol, "--from", fromMonth, "--to", toMonth]);
    run("buildCandles.js", ["--from", fromDate, "--to", today, "--symbols", symbol]);
    run("verify.js", ["--symbol", symbol, "--from", fromDate, "--to", today, "--tables", "option_chain_history,ohlcv_data"]);

    console.log(`\n[ch:pilot] all good. To turn the pilot on, add to server/.env and restart the API:
    DATA_BACKEND=clickhouse
    CLICKHOUSE_SYMBOLS=${symbol}
  Only ${symbol} backtests then read ClickHouse; every other symbol and every
  other page keeps reading MySQL. To undo: DATA_BACKEND=mysql and restart.`);
    process.exit(0);
})().catch(async (err) => {
    console.error(`\n[ch:pilot] stopped: ${err.message}`);
    await lib.shutdown(1);
});
