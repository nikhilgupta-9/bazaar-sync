import { describe, it, expect } from "vitest";
import {
    TIMEFRAMES,
    aggregateBars,
    buildFootprintData,
    computeVolumeProfile,
    fmtCompact,
    fmtIstTime,
    fmtPriceVal,
    fmtSignedCompact,
} from "./footprintCalc.js";

// Helper: convert IST wall-clock string ("2027-01-01 09:15") to true UTC epoch seconds
function istSec(ymd, hhmm) {
    return Math.floor(Date.parse(`${ymd}T${hhmm}:00+05:30`) / 1000);
}

describe("footprintCalc candle integrity & 09:15 IST alignment", () => {
    it("drops pre-open (<09:15 IST) bars and anchors 5m, 15m, and 1h buckets strictly to 09:15 IST", () => {
        const raw = [
            { time: istSec("2027-01-01", "09:10"), open: 100, high: 101, low: 99, close: 100, volume: 10 },
            { time: istSec("2027-01-01", "09:14"), open: 100, high: 102, low: 98, close: 101, volume: 20 },
            { time: istSec("2027-01-01", "09:15"), open: 102, high: 105, low: 101, close: 104, volume: 100 },
            { time: istSec("2027-01-01", "09:20"), open: 104, high: 110, low: 103, close: 108, volume: 150 },
            { time: istSec("2027-01-01", "10:14"), open: 108, high: 109, low: 100, close: 103, volume: 200 },
            { time: istSec("2027-01-01", "10:15"), open: 103, high: 112, low: 102, close: 111, volume: 180 },
            { time: istSec("2027-01-01", "13:56"), open: 111, high: 115, low: 110, close: 114, volume: 90 },
        ];

        const bars1h = aggregateBars(raw, "1h");
        expect(bars1h.map((b) => fmtIstTime(b.time))).toEqual(["09:15", "10:15", "13:15"]);
        // OHLC rollup invariants — high >= max(open, close), low <= min(open, close), volume summed
        expect(bars1h[0].open).toBe(102);
        expect(bars1h[0].high).toBe(110);
        expect(bars1h[0].low).toBe(100);
        expect(bars1h[0].close).toBe(103);
        expect(bars1h[0].volume).toBe(450);

        const bars15m = aggregateBars(raw, "15m");
        expect(bars15m.map((b) => fmtIstTime(b.time))).toEqual(["09:15", "10:00", "10:15", "13:45"]);

        const bars5m = aggregateBars(raw, "5m");
        for (let i = 1; i < bars5m.length; i++) {
            expect(bars5m[i].time).toBeGreaterThan(bars5m[i - 1].time);
        }
        for (const b of bars5m) {
            expect(b.high).toBeGreaterThanOrEqual(Math.max(b.open, b.close));
            expect(b.low).toBeLessThanOrEqual(Math.min(b.open, b.close));
            expect(b.volume).toBeGreaterThanOrEqual(0);
        }
    });

    it("handles daily bucketing without dropping valid bars and filters malformed values", () => {
        const raw = [
            { time: istSec("2026-12-31", "09:15"), open: 200, high: 220, low: 195, close: 215, volume: 500 },
            { time: istSec("2026-12-31", "15:25"), open: 215, high: 230, low: 210, close: 225, volume: 300 },
            { time: istSec("2027-01-01", "09:15"), open: 226, high: 240, low: 222, close: 235, volume: 400 },
            { time: NaN, open: 10, high: 12, low: 9, close: 11, volume: 5 },
            { time: istSec("2027-01-01", "10:00"), open: 0, high: 0, low: 0, close: 0, volume: 10 },
        ];

        const daily = aggregateBars(raw, "D");
        expect(daily).toHaveLength(2);
        expect(daily[0].open).toBe(200);
        expect(daily[0].high).toBe(230);
        expect(daily[0].low).toBe(195);
        expect(daily[0].close).toBe(225);
        expect(daily[0].volume).toBe(800);
        expect(daily[1].open).toBe(226);
        expect(daily[1].close).toBe(235);
    });

    it("handles empty and missing inputs without throwing", () => {
        expect(aggregateBars([], "5m")).toEqual([]);
        expect(aggregateBars(null, "1h")).toEqual([]);
        expect(TIMEFRAMES.map((t) => t.key)).toEqual(["1m", "3m", "5m", "15m", "1h", "D"]);
    });
});

describe("footprintCalc footprint, big trades & volume profile", () => {
    const sampleBars = Array.from({ length: 24 }, (_, i) => {
        const base = 100 + Math.sin(i / 3) * 12;
        const isUp = i % 2 === 0;
        const open = Number(base.toFixed(2));
        const close = Number((base + (isUp ? 4 : -4)).toFixed(2));
        return {
            time: istSec("2027-01-01", "09:15") + i * 300,
            open,
            high: Math.max(open, close) + 2,
            low: Math.min(open, close) - 2,
            close,
            volume: 1000 + (i === 18 ? 9000 : i * 120),
        };
    });

    it("builds valid footprint cells and sorted, deduplicated Big Trades", () => {
        const fp = buildFootprintData(sampleBars, { levels: 6, imbalanceRatio: 1.5 });
        expect(fp.hasRealVolume).toBe(true);
        expect(fp.bars).toHaveLength(sampleBars.length);
        expect(fp.tickStep).toBeGreaterThan(0);

        for (const bar of fp.bars) {
            expect(bar.cells.length).toBeGreaterThan(0);
            expect(bar.totalVol).toBe(bar.bidVol + bar.askVol);
            expect(bar.delta).toBe(bar.bidVol - bar.askVol);
            expect(bar.buyPct + bar.sellPct).toBeCloseTo(100, 4);
            expect(bar.cells.some((c) => c.isPoc)).toBe(true);
        }

        const ids = new Set();
        for (let i = 0; i < fp.bigTrades.length; i++) {
            const tr = fp.bigTrades[i];
            expect(["BUY", "SELL"]).toContain(tr.type);
            expect(tr.qty).toBeGreaterThan(0);
            expect(Number.isFinite(tr.price)).toBe(true);
            expect(ids.has(tr.id)).toBe(false);
            ids.add(tr.id);
            if (i > 0) {
                expect(fp.bigTrades[i - 1].time).toBeGreaterThanOrEqual(tr.time);
            }
        }
    });

    it("flags zero-volume bars honestly with hasRealVolume=false without NaN", () => {
        const zeroVolBars = sampleBars.map((b) => ({ ...b, volume: 0 }));
        const fp = buildFootprintData(zeroVolBars, { levels: 5 });
        expect(fp.hasRealVolume).toBe(false);
        expect(fp.bars.every((b) => Number.isFinite(b.delta) && Number.isFinite(b.buyPct))).toBe(true);
    });

    it("computes consistent volume profile invariants (valPrice <= pocPrice <= vahPrice <= sessionHigh)", () => {
        const fp = buildFootprintData(sampleBars, { levels: 6 });
        const prof = computeVolumeProfile(fp.bars, 24);
        expect(prof.bins).toHaveLength(24);
        expect(prof.bins.filter((b) => b.isPoc)).toHaveLength(1);
        expect(prof.valPrice).toBeLessThanOrEqual(prof.pocPrice);
        expect(prof.pocPrice).toBeLessThanOrEqual(prof.vahPrice);
        expect(prof.vahPrice).toBeLessThanOrEqual(prof.sessionHigh + 1e-6);

        const emptyProf = computeVolumeProfile([]);
        expect(emptyProf.bins).toEqual([]);
        expect(emptyProf.pocPrice).toBe(0);
    });
});

describe("footprintCalc formatting edge cases", () => {
    it("formats compact numbers, signed deltas, prices, and IST times safely", () => {
        expect(fmtCompact(0)).toBe("0");
        expect(fmtCompact(1250)).toBe("1.3K");
        expect(fmtCompact(2450000)).toBe("2.5M");
        expect(fmtSignedCompact(1500)).toBe("+1.5K");
        expect(fmtSignedCompact(-25000)).toBe("-25K");
        expect(fmtSignedCompact(0)).toBe("0");
        expect(fmtPriceVal(25260.4, true)).toBe("25260.40");
        expect(fmtPriceVal(NaN)).toBe("—");
        expect(fmtIstTime(istSec("2027-01-01", "14:15"), false)).toBe("14:15");
        expect(fmtIstTime(NaN)).toBe("—");
    });
});
