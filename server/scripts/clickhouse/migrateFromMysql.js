#!/usr/bin/env node
// One-time (resumable) copy of history from MySQL into ClickHouse, one
// symbol-month at a time, with a row-count check after every chunk.
//
//   npm run ch:migrate -- --from 2023-12 --to 2026-12
//   npm run ch:migrate -- --tables option_chain_history --symbols NIFTY,BANKNIFTY --from 2025-01 --to 2025-03
//
// Options
//   --tables   comma list (default: option_chain_history,futures_history,ohlcv_data)
//   --from     YYYY-MM (default: 36 months ago)    --to  YYYY-MM (default: this month)
//   --symbols  comma list (default: every symbol in that MySQL table)
//   --batch    rows per ClickHouse insert (default 50000)
//   --restart  ignore saved progress and copy every chunk again
//
// Reads MySQL only (never writes or deletes there). Progress is saved in
// server/data/clickhouse-migration-progress.json, so a stopped run resumes.
// Re-copying a chunk is harmless: ReplacingMergeTree keeps one copy per key.
// When it finishes it records MySQL's MAX(id) per table (taken at start) so
// `npm run ch:sync` continues from there.
const fs = require("fs");
const path = require("path");
const db = require("../../config/db");
const ch = require("../../config/clickhouse");
const lib = require("../../clickhouse/lib");

const PROGRESS_FILE = path.join(__dirname, "../../data/clickhouse-migration-progress.json");

function loadProgress(restart) {
    if (restart || !fs.existsSync(PROGRESS_FILE)) return {};
    try { return JSON.parse(fs.readFileSync(PROGRESS_FILE, "utf8")); } catch { return {}; }
}

function saveProgress(progress) {
    fs.mkdirSync(path.dirname(PROGRESS_FILE), { recursive: true });
    fs.writeFileSync(PROGRESS_FILE, JSON.stringify(progress, null, 2));
}

function defaultFrom() {
    const today = lib.istToday();
    const [y, m] = today.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 - 35, 1));
    return d.toISOString().slice(0, 7);
}

(async () => {
    const args = lib.parseArgs();
    const tables = String(args.tables || Object.keys(lib.TABLES).join(",")).split(",").map((s) => s.trim()).filter(Boolean);
    tables.forEach(lib.assertTable);
    const from = args.from || defaultFrom();
    const to = args.to || lib.istToday().slice(0, 7);
    if (!lib.MONTH_ARG.test(from) || !lib.MONTH_ARG.test(to)) throw new Error("--from/--to must be YYYY-MM");
    const batchSize = Number(args.batch) || 50000;
    const months = lib.monthRange(from, to);
    const progress = loadProgress(Boolean(args.restart));
    const mismatches = [];

    for (const table of tables) {
        const startMaxId = await lib.mysqlMaxId(table);
        const symbols = args.symbols
            ? String(args.symbols).split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
            : await lib.mysqlSymbols(table);
        console.log(`\n[ch:migrate] ${table}: ${symbols.length} symbols × ${months.length} months (MySQL max id ${startMaxId})`);
        progress[table] = progress[table] || {};

        for (const ym of months) {
            const [start, end] = lib.monthBounds(ym);
            for (const symbol of symbols) {
                const key = `${symbol}|${ym}`;
                if (progress[table][key]?.done) continue;
                const t0 = Date.now();
                const where = "symbol = ? AND trade_date BETWEEN ? AND ?";
                const params = [symbol, start, end];
                const [{ cnt }] = await db.query(`SELECT COUNT(*) AS cnt FROM \`${table}\` WHERE ${where}`, params);
                const mysqlCount = Number(cnt) || 0;
                if (mysqlCount === 0) {
                    progress[table][key] = { done: true, rows: 0 };
                    continue;
                }
                const { rows } = await lib.copyMysqlToClickHouse({ table, where, params, batchSize });
                const [chRow] = await ch.select(
                    `SELECT count() AS cnt FROM ${table} FINAL WHERE symbol = {s:String} AND trade_date BETWEEN {a:Date} AND {b:Date}`,
                    { s: symbol, a: start, b: end }
                );
                const chCount = Number(chRow.cnt);
                const ok = chCount === mysqlCount;
                progress[table][key] = { done: ok, rows, mysqlCount, chCount, at: new Date().toISOString() };
                saveProgress(progress);
                const secs = ((Date.now() - t0) / 1000).toFixed(1);
                console.log(`  ${ok ? "✓" : "✗"} ${symbol} ${ym}: MySQL ${mysqlCount.toLocaleString()} → ClickHouse ${chCount.toLocaleString()} (${secs}s)`);
                if (!ok) mismatches.push({ table, symbol, month: ym, mysqlCount, chCount });
            }
        }

        // Hand over to the incremental sync job.
        const current = await lib.getSyncState(table);
        if (current === null || current < startMaxId) await lib.setSyncState(table, startMaxId);
        saveProgress(progress);
    }

    if (mismatches.length) {
        console.log(`\n[ch:migrate] ${mismatches.length} chunk(s) did not match. Re-run the same command to retry them:`);
        for (const m of mismatches) console.log(`  ${m.table} ${m.symbol} ${m.month}: MySQL ${m.mysqlCount} vs ClickHouse ${m.chCount}`);
        await lib.shutdown(2);
    }
    console.log("\n[ch:migrate] done — every chunk matched MySQL.");
    await lib.shutdown(0);
})().catch(async (err) => {
    console.error("[ch:migrate] failed:", err.message);
    await lib.shutdown(1);
});
