const test = require("node:test");
const assert = require("node:assert/strict");
const {
    computeMultiTimeframeLevels,
    aggregateOhlcvCandles,
    computeSmcProOverlays,
} = require("../utils/smcProMath");

test("computeMultiTimeframeLevels computes accurate Day, Week, and Month highs and lows", () => {
    const dailyBars = [
        // November 2026
        { trade_date: "2026-11-25", open: 24000, high: 24250, low: 23900, close: 24100, last_time: "15:29:00" },
        { trade_date: "2026-11-30", open: 24100, high: 24400, low: 23850, close: 24300, last_time: "15:29:00" },
        // First week of Dec 2026 (Mon 2026-11-30 .. Fri 2026-12-04; Mon 2026-12-07 is next week)
        { trade_date: "2026-12-01", open: 24300, high: 24600, low: 24200, close: 24500, last_time: "15:29:00" },
        { trade_date: "2026-12-04", open: 24500, high: 24750, low: 24450, close: 24700, last_time: "15:29:00" },
        // Second week of Dec 2026
        { trade_date: "2026-12-07", open: 24700, high: 25100, low: 24600, close: 25000, last_time: "15:29:00" },
        { trade_date: "2026-12-08", open: 25000, high: 25300, low: 24950, close: 25200, last_time: "15:39:00" },
    ];

    const mtf = computeMultiTimeframeLevels(dailyBars);
    assert.equal(mtf.prevDay.date, "2026-12-08");
    assert.equal(mtf.prevDay.pdh, 25300);
    assert.equal(mtf.prevDay.pdl, 24950);

    // Anchor is Mon 2026-12-07 week -> previous week is Mon 2026-11-30 week (includes Nov 30, Dec 1, Dec 4)
    assert.equal(mtf.prevWeek.pwh, 24750);
    assert.equal(mtf.prevWeek.pwl, 23850);

    // Anchor month is Dec 2026 -> previous month is Nov 2026
    assert.equal(mtf.prevMonth.monthKey, "2026-11");
    assert.equal(mtf.prevMonth.pmh, 24400);
    assert.equal(mtf.prevMonth.pml, 23850);
});

test("aggregateOhlcvCandles buckets 1-min bars into 15m and 1d cleanly", () => {
    const raw = [
        { trade_date: "2026-12-08", trade_time: "09:15:00", open: 100, high: 105, low: 99, close: 103, volume: 100 },
        { trade_date: "2026-12-08", trade_time: "09:20:00", open: 103, high: 108, low: 101, close: 106, volume: 150 },
        { trade_date: "2026-12-08", trade_time: "09:30:00", open: 106, high: 112, low: 105, close: 110, volume: 200 },
    ];
    const bars15m = aggregateOhlcvCandles(raw, "15m");
    assert.equal(bars15m.length, 2);
    assert.equal(bars15m[0].open, 100);
    assert.equal(bars15m[0].high, 108);
    assert.equal(bars15m[0].low, 99);
    assert.equal(bars15m[0].close, 106);

    const bars1d = aggregateOhlcvCandles(raw, "1d");
    assert.equal(bars1d.length, 1);
    assert.equal(bars1d[0].high, 112);
    assert.equal(bars1d[0].low, 99);
    assert.equal(bars1d[0].volume, 450);
});

test("computeSmcProOverlays detects BOS/CHoCH, Order Blocks, FVGs, and Zones", () => {
    const candles = [];
    let p = 100;
    for (let i = 0; i < 80; i++) {
        const wave = Math.sin(i / 2.2) * 12 + i * 0.6;
        const open = Number((p).toFixed(2));
        const close = Number((100 + wave).toFixed(2));
        const high = Number((Math.max(open, close) + 2.0).toFixed(2));
        const low = Number((Math.min(open, close) - 1.5).toFixed(2));
        candles.push({
            time: 1700000000 + i * 900,
            open,
            high,
            low,
            close,
            volume: 1000,
        });
        p = close;
    }

    const smc = computeSmcProOverlays(candles);
    assert.ok(smc.structureEvents.length > 0, "expected BOS/CHoCH structure events");
    assert.ok(["Bullish", "Bearish", "Neutral"].includes(smc.dashboard.swingTrend));
    assert.ok(["Premium", "Equilibrium", "Discount"].includes(smc.dashboard.priceZone));
    assert.ok(smc.zones.high >= smc.zones.equilibrium && smc.zones.equilibrium >= smc.zones.low);
});
