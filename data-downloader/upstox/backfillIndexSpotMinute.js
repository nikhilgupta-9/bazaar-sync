// upstox/backfillIndexSpotMinute.js — 1-minute INDEX SPOT backfill via Upstox,
// into ohlcv_data.
//
// Why this exists: enrich.js's storeUnderlyingDaily already writes to
// ohlcv_data, but only a DAILY candle per day (interval="day", via
// getCandles) — fine for strike-centering/Greeks, not for anything that
// wants a real intraday spot series. This script is the only caller of
// getCandlesV3 (1-minute, "still-active instrument") anywhere in this repo
// — confirmed via a full grep before writing this, nothing else calls it.
// Upstox's v3 endpoint caps a request to ~1 calendar month, so a requested
// range is chunked by month.
//
// Usage:
//   node upstox/backfillIndexSpotMinute.js NIFTY,BANKNIFTY 2026-11-01 2026-12-08
//   node upstox/backfillIndexSpotMinute.js NIFTY 2026-11-01 2026-12-08
//
// Resumable: every insert is ON DUPLICATE KEY UPDATE on ohlcv_data's existing
// uniq_candle(symbol, trade_date, trade_time) key — re-running never
// duplicates rows, only refreshes them.

require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const { pool } = require("../lib/db");
const { addDays, daysBetween } = require("../lib/dates");
const upstox = require("./historicalService");

const INSERT_BATCH_SIZE = 500; // same packet-size guard as enrich.js

async function storeMinuteCandles(symbol, candles) {
    if (!candles.length) return 0;
    for (let i = 0; i < candles.length; i += INSERT_BATCH_SIZE) {
        const chunk = candles.slice(i, i + INSERT_BATCH_SIZE);
        const values = chunk.map((c) => [symbol, c.date, c.time, c.open, c.high, c.low, c.close, c.volume]);
        await pool.query(
            `INSERT INTO ohlcv_data (symbol, trade_date, trade_time, open, high, low, close, volume)
             VALUES ?
             ON DUPLICATE KEY UPDATE open=VALUES(open), high=VALUES(high), low=VALUES(low),
               close=VALUES(close), volume=VALUES(volume)`,
            [values]
        );
    }
    return candles.length;
}

// Split [fromDate, toDate] into <=1-calendar-month chunks (Upstox v3's real
// limit — confirmed in historicalService.js's getCandlesV3 header comment).
function monthChunks(fromDate, toDate) {
    const chunks = [];
    let cursor = fromDate;
    while (daysBetween(cursor, toDate) >= 0) {
        const tentativeEnd = addDays(cursor, 29); // ~30-day span, inclusive of both ends
        const chunkEnd = daysBetween(tentativeEnd, toDate) < 0 ? toDate : tentativeEnd;
        chunks.push({ from: cursor, to: chunkEnd });
        if (chunkEnd === toDate) break;
        cursor = addDays(chunkEnd, 1);
    }
    return chunks;
}

async function backfillSymbol(symbol, fromDate, toDate) {
    const instrumentKey = upstox.UNDERLYING_KEYS[symbol];
    if (!instrumentKey) {
        console.warn(`[backfillIndexSpotMinute] No Upstox instrument key for ${symbol} — skipped.`);
        return { symbol, stored: 0, chunks: 0, failed: 0 };
    }

    const chunks = monthChunks(fromDate, toDate);
    let stored = 0;
    let failed = 0;

    for (const { from, to } of chunks) {
        try {
            const candles = await upstox.getCandlesV3(instrumentKey, { unit: "minutes", interval: 1, fromDate: from, toDate: to });
            const n = await storeMinuteCandles(symbol, candles);
            stored += n;
            console.log(`[backfillIndexSpotMinute] ${symbol} ${from}..${to}: ${n} minute candles stored.`);
        } catch (err) {
            failed++;
            console.error(`[backfillIndexSpotMinute] ${symbol} ${from}..${to} FAILED: ${err.message}`);
        }
    }

    return { symbol, stored, chunks: chunks.length, failed };
}

async function main() {
    const [symbolsArg, fromDate, toDate] = process.argv.slice(2);
    if (!symbolsArg || !fromDate || !toDate) {
        console.error("Usage: node upstox/backfillIndexSpotMinute.js SYMBOL[,SYMBOL...] FROM_DATE TO_DATE");
        console.error("Example: node upstox/backfillIndexSpotMinute.js NIFTY,BANKNIFTY 2026-11-01 2026-12-08");
        process.exit(1);
    }

    const symbols = symbolsArg.toUpperCase() === "ALL"
        ? Object.keys(upstox.UNDERLYING_KEYS)
        : symbolsArg.split(",").map((s) => s.trim().toUpperCase());

    const results = [];
    for (const symbol of symbols) {
        results.push(await backfillSymbol(symbol, fromDate, toDate));
    }

    console.log("\n[backfillIndexSpotMinute] Summary:");
    for (const r of results) {
        console.log(`  ${r.symbol}: ${r.stored} candles stored across ${r.chunks} chunk(s), ${r.failed} chunk(s) failed.`);
    }

    await pool.end();
}

main().catch((err) => {
    console.error("[backfillIndexSpotMinute] Fatal error:", err);
    process.exit(1);
});
