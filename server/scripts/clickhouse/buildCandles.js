#!/usr/bin/env node
// (Re)build pre-aggregated candles in ClickHouse from ohlcv_data 1-minute rows.
//   npm run ch:candles -- --from 2023-12-01 --to 2026-12-21 [--symbols NIFTY,BANKNIFTY] [--intervals 5,15,60,1440]
// Run once after the migration/archive import; after that the sync job keeps
// candles current for every day it copies. Works month by month so one run
// never holds years of data in memory.
const lib = require("../../clickhouse/lib");

(async () => {
    const args = lib.parseArgs();
    const from = String(args.from || "");
    const to = String(args.to || lib.istToday());
    if (!lib.DATE_ARG.test(from) || !lib.DATE_ARG.test(to)) throw new Error("--from and --to must be YYYY-MM-DD");
    const symbols = args.symbols ? String(args.symbols).split(",").map((s) => s.trim().toUpperCase()).filter(Boolean) : null;
    const intervals = args.intervals ? String(args.intervals).split(",").map(Number) : undefined;
    for (const ym of lib.monthRange(from.slice(0, 7), to.slice(0, 7))) {
        let [a, b] = lib.monthBounds(ym);
        if (a < from) a = from;
        if (b > to) b = to;
        const t0 = Date.now();
        await lib.buildCandles({ fromDate: a, toDate: b, symbols, intervals });
        console.log(`  ✓ candles ${a}..${b} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    }
    await lib.shutdown(0);
})().catch(async (err) => {
    console.error("[ch:candles] failed:", err.message);
    await lib.shutdown(1);
});
