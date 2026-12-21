#!/usr/bin/env node
// Keeps ClickHouse in step with MySQL after the one-time migration.
//
//   npm run ch:sync                 # one pass, then exit
//   npm run ch:sync -- --watch      # run forever (PM2 app "bazaar-sync-clickhouse-sync")
//
// Every pass:
//   1. New rows: copies rows with id > last synced id (MySQL primary-key range
//      scan, cheap) for option_chain_history, futures_history, ohlcv_data.
//      This picks up the nightly cron, the Kotak poller, backfills and imports.
//   2. Candles: rebuilds 5m/15m/60m/daily candles for every ohlcv symbol-day touched.
// Once a day (after --refresh-at, default 23:45 IST) it also re-copies the last
// --refresh-days (default 3) days per symbol, to pick up rows that were
// UPDATEd in place (ON DUPLICATE KEY UPDATE keeps the old id).
//
// --watch only runs when CLICKHOUSE_SYNC_ENABLED=true (otherwise it idles).
// It never writes to MySQL and never touches the market worker / tick path.
// If ClickHouse is down it logs and tries again next pass; the app keeps
// reading MySQL through services/historyStore.js's fallback meanwhile.
const db = require("../../config/db");
const lib = require("../../clickhouse/lib");

const args = lib.parseArgs();
const INTERVAL_MS = (Number(args.interval) || Number(process.env.CLICKHOUSE_SYNC_INTERVAL_SEC) || 120) * 1000;
const BATCH = Number(args.batch) || 50000;
const REFRESH_DAYS = Number(args["refresh-days"]) || 3;
const REFRESH_AT = String(args["refresh-at"] || "23:45");
const TABLES = Object.keys(lib.TABLES);

let lastRefreshDate = null;
let stopping = false;

async function syncNewRows(table) {
    let lastId = await lib.getSyncState(table);
    if (lastId === null) {
        // Never migrated: start from now rather than copying the whole table
        // through this incremental path. Run `npm run ch:migrate` for history.
        lastId = await lib.mysqlMaxId(table);
        await lib.setSyncState(table, lastId);
        console.log(`[ch:sync] ${table}: no sync state yet, starting after MySQL id ${lastId}. Run ch:migrate for older data.`);
        return { rows: 0, touched: [] };
    }
    let total = 0;
    const touched = new Map();
    for (;;) {
        const where = "id > ? ORDER BY id LIMIT ?";
        const { rows, maxId } = await lib.copyMysqlToClickHouse({
            table, where, params: [lastId, BATCH], batchSize: BATCH,
        });
        if (table === "ohlcv_data" && rows) {
            // Which symbol-days changed (for candle rebuilds).
            const days = await db.query(
                "SELECT DISTINCT symbol, trade_date FROM ohlcv_data WHERE id > ? AND id <= ?",
                [lastId, maxId]
            );
            for (const d of days) touched.set(`${d.symbol}|${d.trade_date}`, d);
        }
        if (!rows) break;
        lastId = maxId;
        await lib.setSyncState(table, lastId);
        total += rows;
        if (rows < BATCH) break;
    }
    return { rows: total, touched: [...touched.values()] };
}

async function refreshRecentDays() {
    const today = lib.istToday();
    const from = lib.addDays(today, -REFRESH_DAYS);
    let total = 0;
    for (const table of TABLES) {
        const symbols = await lib.mysqlSymbols(table);
        for (const symbol of symbols) {
            const { rows } = await lib.copyMysqlToClickHouse({
                table,
                where: "symbol = ? AND trade_date BETWEEN ? AND ?",
                params: [symbol, from, today],
                batchSize: BATCH,
            });
            total += rows;
        }
    }
    await lib.buildCandles({ fromDate: from, toDate: today });
    console.log(`[ch:sync] daily refresh: re-copied ${total.toLocaleString()} rows for ${from}..${today} and rebuilt candles`);
}

function istClock() {
    return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(11, 16);
}

async function pass() {
    const t0 = Date.now();
    const summary = [];
    const touched = [];
    for (const table of TABLES) {
        const res = await syncNewRows(table);
        if (res.rows) summary.push(`${table} +${res.rows.toLocaleString()}`);
        touched.push(...res.touched);
    }
    if (touched.length) {
        const byDate = new Map();
        for (const t of touched) {
            if (!byDate.has(t.trade_date)) byDate.set(t.trade_date, new Set());
            byDate.get(t.trade_date).add(t.symbol);
        }
        for (const [date, symbols] of byDate) {
            await lib.buildCandles({ fromDate: date, toDate: date, symbols: [...symbols] });
        }
        summary.push(`candles rebuilt for ${touched.length} symbol-day(s)`);
    }
    const today = lib.istToday();
    if (args.watch && lastRefreshDate !== today && istClock() >= REFRESH_AT) {
        await refreshRecentDays();
        lastRefreshDate = today;
    }
    if (summary.length) console.log(`[ch:sync] ${summary.join(", ")} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

async function main() {
    if (!args.watch) {
        await pass();
        if (args.refresh) await refreshRecentDays();
        await lib.shutdown(0);
        return;
    }
    if (String(process.env.CLICKHOUSE_SYNC_ENABLED || "").toLowerCase() !== "true") {
        // Idle instead of exiting, so PM2 doesn't restart-loop it on boxes
        // where ClickHouse isn't set up yet.
        console.log("[ch:sync] CLICKHOUSE_SYNC_ENABLED is not true — idle. Set it in .env and restart this app to start syncing.");
        setInterval(() => {}, 1 << 30);
        return;
    }
    console.log(`[ch:sync] watching every ${INTERVAL_MS / 1000}s, daily refresh after ${REFRESH_AT} IST`);
    process.on("SIGINT", () => { stopping = true; });
    process.on("SIGTERM", () => { stopping = true; });
    while (!stopping) {
        try {
            await pass();
        } catch (err) {
            console.error(`[ch:sync] pass failed, will retry: ${err.message}`);
        }
        const until = Date.now() + INTERVAL_MS;
        while (!stopping && Date.now() < until) await new Promise((r) => setTimeout(r, 1000));
    }
    await lib.shutdown(0);
}

main().catch(async (err) => {
    console.error("[ch:sync] failed:", err.message);
    await lib.shutdown(1);
});
