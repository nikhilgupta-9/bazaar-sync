const test = require("node:test");
const assert = require("node:assert/strict");
const {
    TRADING_MINS_PER_DAY,
    BARS_PER_DAY,
    computeRemainingTradingTime,
    aggregateFiveMinCandles,
    computeRealizedSigmaFromCandles,
    classifyMoneyness,
    classifyDteBucket,
    computeEpmBands,
    buildFiveMinSeriesWithBands,
    calibrateEpmBuckets,
} = require("../utils/epmMath");

test("aggregateFiveMinCandles buckets 1-min ticks into 5-min OHLC bars and filters out-of-hours", () => {
    const ticks = [
        { tick_date: "2026-12-11", tick_time: "06:55:00", ltp: 140.5 }, // out of hours -> ignored
        { tick_date: "2026-12-11", tick_time: "09:15:00", ltp: 100 },
        { tick_date: "2026-12-11", tick_time: "09:17:00", ltp: 108 },
        { tick_date: "2026-12-11", tick_time: "09:19:00", ltp: 97 },
        { tick_date: "2026-12-11", tick_time: "09:19:45", ltp: 104 },
        { tick_date: "2026-12-11", tick_time: "09:20:00", ltp: 105 },
        { tick_date: "2026-12-11", tick_time: "15:30:00", ltp: 120 },
    ];
    const bars = aggregateFiveMinCandles(ticks);
    assert.equal(bars.length, 3);
    assert.equal(bars[0].time, "09:15");
    assert.equal(bars[0].open, 100);
    assert.equal(bars[0].high, 108);
    assert.equal(bars[0].low, 97);
    assert.equal(bars[0].close, 104);
    assert.equal(bars[0].tickCount, 4);
    assert.equal(bars[1].time, "09:20");
    assert.equal(bars[2].time, "15:25");
    assert.equal(bars[2].close, 120);
});

test("computeRemainingTradingTime counts remaining trading mins skipping weekends and holidays", () => {
    // 2026-12-11 10:15 IST = 04:45 UTC (Friday). Expiry Tuesday 2026-12-15.
    // Fri remaining: 15:30 - 10:15 = 315 mins.
    // Sat 12 & Sun 13 skipped.
    // Mon 14 = 375 mins (or skipped if holiday). Tue 15 = 375 mins.
    const friMorningMs = Date.UTC(2026, 11, 11, 4, 45, 0);
    const res = computeRemainingTradingTime({
        expiryStr: "2026-12-15",
        nowMs: friMorningMs,
        holidayMap: {},
    });
    assert.equal(res.remainingTradingMinutes, 315 + 375 + 375);
    assert.equal(Number(res.remainingTradingDays.toFixed(4)), Number(((315 + 750) / TRADING_MINS_PER_DAY).toFixed(4)));
    assert.equal(res.isExpired, false);

    // With Mon 2026-12-14 marked as NSE holiday:
    const resHoliday = computeRemainingTradingTime({
        expiryStr: "2026-12-15",
        nowMs: friMorningMs,
        holidayMap: { "2026-12-14": "Test Holiday" },
    });
    assert.equal(resHoliday.remainingTradingMinutes, 315 + 375);
});

test("computeRealizedSigmaFromCandles blends intraday and historical within-session log returns", () => {
    const candles = [];
    // Day 1: 10 bars oscillating +-2%
    for (let i = 0; i < 10; i++) {
        const hh = 9 + Math.floor((15 + i * 5) / 60);
        const mm = (15 + i * 5) % 60;
        candles.push({
            date: "2026-12-10",
            time: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`,
            close: i % 2 === 0 ? 100 : 102,
        });
    }
    // Day 2 (overnight jump 102 -> 200 should NOT contaminate returns, Day 2 moves +-1%)
    for (let i = 0; i < 10; i++) {
        const hh = 9 + Math.floor((15 + i * 5) / 60);
        const mm = (15 + i * 5) % 60;
        candles.push({
            date: "2026-12-11",
            time: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`,
            close: i % 2 === 0 ? 200 : 202,
        });
    }

    const vol = computeRealizedSigmaFromCandles(candles, { rollingWindow: 24 });
    assert.equal(vol.sourceQuality, "intraday+historical");
    assert.ok(vol.sigmaDaily > 0.05 && vol.sigmaDaily < 0.35, `unexpected daily sigma ${vol.sigmaDaily}`);
    assert.ok(Math.abs(vol.sigmaDaily - vol.sigma5m * Math.sqrt(BARS_PER_DAY)) < 1e-10);
});

test("computeEpmBands produces exact symmetric bands LTP +/- EPM", () => {
    // LTP = 100, sigmaDaily = 0.20 (20%/day), remainingTradingDays = 2.25 => sqrt = 1.5
    // EPM = 100 * 0.20 * 1.5 = 30
    const bands = computeEpmBands({
        ltp: 100,
        sigmaDaily: 0.2,
        remainingTradingDays: 2.25,
        calibrationFactor: 1.0,
    });
    assert.equal(bands.rawEpm, 30);
    assert.equal(bands.calibratedEpm, 30);
    assert.equal(bands.upperBand, 130);
    assert.equal(bands.lowerBand, 70);

    // Deep low-LTP clamp at tick floor 0.05
    const deep = computeEpmBands({
        ltp: 10,
        sigmaDaily: 0.8,
        remainingTradingDays: 4,
        calibrationFactor: 1.0,
    });
    assert.equal(deep.rawEpm, 16);
    assert.equal(deep.upperBand, 26);
    assert.equal(deep.lowerBand, 0.05);
});

test("buildFiveMinSeriesWithBands emits symmetric rolling bands per candle", () => {
    const raw = [];
    for (let i = 0; i < 15; i++) {
        const hh = 9 + Math.floor((15 + i * 5) / 60);
        const mm = (15 + i * 5) % 60;
        raw.push({
            tick_date: "2026-12-11",
            tick_time: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`,
            ltp: 100 + Math.sin(i) * 3,
        });
    }
    const candles = aggregateFiveMinCandles(raw);
    const series = buildFiveMinSeriesWithBands({
        candles,
        expiryStr: "2026-12-15",
        baselineSigmaDaily: 0.2,
    });
    assert.equal(series.length, 15);
    for (const bar of series) {
        assert.ok(bar.epm > 0);
        assert.equal(bar.upperBand, Number((bar.close + bar.epm).toFixed(2)));
    }
});

test("classifyMoneyness & calibrateEpmBuckets compute accurate hit rates and factors", () => {
    assert.equal(classifyMoneyness(26000, 26010, "CE"), "ATM");
    assert.equal(classifyMoneyness(25500, 26000, "CE"), "ITM");
    assert.equal(classifyMoneyness(26500, 26000, "CE"), "OTM");
    assert.equal(classifyMoneyness(26500, 26000, "PE"), "ITM");
    assert.equal(classifyDteBucket(0.8), "0-1D");
    assert.equal(classifyDteBucket(3.0), "2-4D");
    assert.equal(classifyDteBucket(8.0), "5+D");

    const obs = Array.from({ length: 50 }, (_, i) => ({
        moneynessBucket: "ATM",
        dteBucket: "0-1D",
        rawEpm: 20,
        // 50 uniform ratios from 0.25x to 1.5x rawEpm -> 68th percentile is ~1.1x rawEpm
        realizedAbsMove: 5 + (i / 49) * 25,
    }));
    const cal = calibrateEpmBuckets(obs);
    const b = cal.buckets["ATM|0-1D"];
    assert.equal(b.samples, 50);
    assert.ok(b.calibrationFactor > 1.0 && b.calibrationFactor < 1.3);
    assert.ok(b.calibratedHitRate > b.rawHitRate);
});
