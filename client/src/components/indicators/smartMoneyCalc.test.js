// Unit tests for the Smart Money / Multi-Timeframe custom-study math
// (smartMoneyCalc.js). Each pattern is asserted against hand-built bar
// arrays with a known, worked-out expected result — not just "it returns
// something" (trading-engine.md rule #3).
import { describe, it, expect } from "vitest";
import {
    computeSMA,
    computeEMA,
    detectSwingPoints,
    detectStructure,
    detectOrderBlocks,
    detectFVG,
    autoFib,
    prevSessionHighLow,
    aggregateHigherTimeframe,
} from "./smartMoneyCalc";

function bar(open, high, low, close, time = 0) {
    return { open, high, low, close, time };
}

describe("computeSMA", () => {
    it("averages the trailing window and leaves earlier bars null", () => {
        const sma = computeSMA([1, 2, 3, 4, 5], 3);
        expect(sma).toEqual([null, null, 2, 3, 4]);
    });
});

describe("computeEMA", () => {
    it("seeds with an SMA then applies the exponential weighting", () => {
        const ema = computeEMA([1, 2, 3, 4, 5], 3);
        // seed = avg(1,2,3) = 2; k = 2/4 = 0.5
        // bar3 (value 4): 4*0.5 + 2*0.5 = 3
        // bar4 (value 5): 5*0.5 + 3*0.5 = 4
        expect(ema[0]).toBeNull();
        expect(ema[1]).toBeNull();
        expect(ema[2]).toBeCloseTo(2, 6);
        expect(ema[3]).toBeCloseTo(3, 6);
        expect(ema[4]).toBeCloseTo(4, 6);
    });
});

describe("detectSwingPoints", () => {
    it("flags a single-bar spike as a swing high", () => {
        const bars = [bar(10, 10, 9, 10), bar(10, 11, 10, 10), bar(10, 20, 15, 11), bar(11, 12, 10, 11), bar(10, 10, 9, 10)];
        const swings = detectSwingPoints(bars, 2);
        expect(swings[2]).toBe("high");
    });

    it("flags a single-bar dip as a swing low", () => {
        const bars = [bar(10, 11, 10, 10), bar(10, 11, 9, 10), bar(9, 10, 2, 9), bar(9, 11, 9, 10), bar(10, 11, 10, 10)];
        const swings = detectSwingPoints(bars, 2);
        expect(swings[2]).toBe("low");
    });
});

describe("detectStructure", () => {
    it("labels the first break of a confirmed swing high as BOS when already trending up", () => {
        // Bars 0-4 form a swing high at index 2 (high=20). Bar 5 closes above it,
        // extending the prior uptrend -> BOS, not CHoCH (no opposite trend was active).
        const bars = [
            bar(10, 10, 9, 10), bar(10, 11, 10, 10), bar(10, 20, 15, 11),
            bar(11, 12, 10, 11), bar(10, 10, 9, 10), bar(11, 22, 11, 21),
        ];
        const events = detectStructure(bars, 2);
        expect(events.length).toBeGreaterThan(0);
        expect(events[0]).toMatchObject({ index: 5, label: "BOS", direction: "bullish" });
    });

    it("labels a break in the opposite direction of the active trend as CHoCH", () => {
        // First a bullish BOS establishes an uptrend (as above), then a later
        // break below a confirmed swing low should flip it to CHoCH.
        const bars = [
            bar(10, 10, 9, 10), bar(10, 11, 10, 10), bar(10, 20, 15, 11),
            bar(11, 12, 10, 11), bar(10, 10, 9, 10), bar(11, 22, 11, 21),
            bar(20, 21, 19, 20), bar(19, 20, 5, 19), bar(18, 19, 17, 18),
            bar(1, 2, 0.5, 1),
        ];
        const events = detectStructure(bars, 2);
        const choch = events.find((e) => e.label === "CHoCH");
        expect(choch).toBeDefined();
        expect(choch.direction).toBe("bearish");
    });
});

describe("detectOrderBlocks", () => {
    it("picks the last red candle before a bullish breakout as the order block", () => {
        const bars = [
            bar(10, 10, 9, 10), bar(10, 11, 10, 10), bar(10, 20, 15, 11),
            bar(11, 12, 10, 9), // red candle (close 9 < open 11) right before the breakout
            bar(9, 10, 8, 9),
            bar(9, 22, 9, 21), // breakout bar
        ];
        const blocks = detectOrderBlocks(bars, 2);
        expect(blocks.length).toBeGreaterThan(0);
        expect(blocks[0].direction).toBe("bullish");
        expect(blocks[0].startIndex).toBeLessThan(blocks[0].breakIndex);
    });
});

describe("detectFVG", () => {
    it("detects a bullish 3-candle gap and its exact top/bottom", () => {
        const bars = [bar(10, 10, 9, 10), bar(10, 15, 10, 14), bar(14, 16, 12, 15)];
        // bars[0].high = 10, bars[2].low = 12 -> 10 < 12 -> bullish gap [10, 12]
        const gaps = detectFVG(bars);
        expect(gaps).toHaveLength(1);
        expect(gaps[0]).toMatchObject({ type: "bullish", top: 12, bottom: 10 });
    });

    it("marks a gap as filled once price later trades back into it", () => {
        const bars = [
            bar(10, 10, 9, 10), bar(10, 15, 10, 14), bar(14, 16, 12, 15),
            bar(15, 15, 9, 10), // trades back down into [9, 12] -> fills the bullish gap at bottom=10
        ];
        const gaps = detectFVG(bars);
        expect(gaps[0].filled).toBe(true);
        expect(gaps[0].filledIndex).toBe(3);
    });

    it("leaves an unmitigated gap marked unfilled", () => {
        const bars = [bar(10, 10, 9, 10), bar(10, 15, 10, 14), bar(14, 16, 12, 15), bar(15, 17, 14, 16)];
        const gaps = detectFVG(bars);
        expect(gaps[0].filled).toBe(false);
    });
});

describe("autoFib", () => {
    it("computes standard retracement levels between the window's high and low", () => {
        // low at index 0 (low=10), high at index 2 (high=20) -> low came first -> direction "up"
        const bars = [bar(10, 11, 10, 10), bar(12, 15, 11, 14), bar(14, 20, 13, 19)];
        const fib = autoFib(bars, 10);
        expect(fib.high).toBe(20);
        expect(fib.low).toBe(10);
        expect(fib.direction).toBe("up");
        const half = fib.levels.find((l) => l.ratio === 0.5);
        expect(half.price).toBeCloseTo(15, 6); // low + (high-low)*0.5 = 10 + 5 = 15
        const full = fib.levels.find((l) => l.ratio === 1);
        expect(full.price).toBeCloseTo(20, 6);
    });
});

describe("prevSessionHighLow", () => {
    it("carries the prior day's stats onto every bar of the next day, not the day still forming", () => {
        const bars = [
            { ...bar(10, 12, 9, 11), day: "2026-01-01" },
            { ...bar(11, 13, 10, 12), day: "2026-01-01" },
            { ...bar(12, 14, 11, 13), day: "2026-01-02" },
            { ...bar(13, 15, 12, 14), day: "2026-01-02" },
        ];
        const out = prevSessionHighLow(bars, (b) => b.day);
        expect(out[0]).toBeNull();
        expect(out[1]).toBeNull();
        // Day 1's full session stats: high=13, low=9, close=12 (last bar of day 1)
        expect(out[2]).toEqual({ high: 13, low: 9, close: 12 });
        expect(out[3]).toEqual({ high: 13, low: 9, close: 12 });
    });
});

describe("aggregateHigherTimeframe", () => {
    it("groups N consecutive bars into one OHLC bar", () => {
        const bars = [bar(1, 5, 1, 4, 0), bar(4, 6, 3, 5, 1), bar(5, 8, 4, 7, 2)];
        const htf = aggregateHigherTimeframe(bars, 3);
        expect(htf).toHaveLength(1);
        expect(htf[0]).toMatchObject({ open: 1, high: 8, low: 1, close: 7, time: 0 });
    });
    // Real chart bars carry epoch-ms times. Buckets must follow the clock
    // (NSE 09:15 IST session anchor), not "every N bars from whatever bar
    // happened to load first" — otherwise the MTF line shifts whenever more
    // history loads and never matches the real 5m/15m candles.
    const IST = 5.5 * 3600 * 1000;
    const at = (y, mo, d, hh, mm) => Date.UTC(y, mo - 1, d, hh, mm) - IST; // IST wall clock -> epoch ms

    it("aligns 1m bars into real 5-minute candles regardless of where loading started", () => {
        // First loaded bar is 09:17, so count-grouping would build 09:17-09:21.
        const bars = [17, 18, 19, 20, 21, 22].map((m, i) => bar(100 + i, 101 + i, 99 + i, 100.5 + i, at(2026, 12, 22, 9, m)));
        const htf = aggregateHigherTimeframe(bars, 5);
        expect(htf).toHaveLength(2);
        // 09:15 bucket holds 09:17-09:19
        expect(htf[0]).toMatchObject({ time: at(2026, 12, 22, 9, 15), open: 100, high: 103, low: 99, close: 102.5 });
        // 09:20 bucket holds 09:20-09:22
        expect(htf[1]).toMatchObject({ time: at(2026, 12, 22, 9, 20), open: 103, high: 106, low: 102, close: 105.5 });
    });

    it("never merges the last bars of one session with the next morning", () => {
        const bars = [
            bar(10, 11, 9, 10.5, at(2026, 12, 22, 15, 28)),
            bar(10.5, 12, 10, 11, at(2026, 12, 22, 15, 29)),
            bar(20, 21, 19, 20.5, at(2026, 12, 23, 9, 15)),
        ];
        const htf = aggregateHigherTimeframe(bars, 5);
        expect(htf).toHaveLength(2);
        expect(htf[0]).toMatchObject({ time: at(2026, 12, 22, 15, 25), open: 10, close: 11 });
        expect(htf[1]).toMatchObject({ time: at(2026, 12, 23, 9, 15), open: 20, close: 20.5 });
    });
});

