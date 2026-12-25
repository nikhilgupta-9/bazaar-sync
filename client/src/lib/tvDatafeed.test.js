import { describe, it, expect } from "vitest";
import {
    computeTickBucketMs,
    selectBarsToEmit,
    mergeFormingBar,
    advanceLiveTickBar,
} from "./tvDatafeed.js";

describe("tvDatafeed live candle gap fixes", () => {
    it("drops pre-open (09:14) and post-close (15:30+) NSE ticks instead of corrupting 09:15 or making ghost bars", () => {
        // 2026-12-24 09:14:55 IST = 2026-12-24T03:44:55Z
        expect(computeTickBucketMs(Date.parse("2026-12-24T03:44:55Z"), "5", { isMcx: false, isOption: false })).toBeNull();
        // 2026-12-24 09:15:00 IST = 2026-12-24T03:45:00Z -> valid 09:15 bucket
        expect(computeTickBucketMs(Date.parse("2026-12-24T03:45:00Z"), "5", { isMcx: false, isOption: false })).toBe(
            Date.parse("2026-12-24T03:45:00Z")
        );
        // 2026-12-24 15:30:05 IST = 2026-12-24T10:00:05Z -> dropped for NSE spot, allowed for options (until 15:45)
        expect(computeTickBucketMs(Date.parse("2026-12-24T10:00:05Z"), "5", { isMcx: false, isOption: false })).toBeNull();
        expect(computeTickBucketMs(Date.parse("2026-12-24T10:00:05Z"), "5", { isMcx: false, isOption: true })).toBe(
            Date.parse("2026-12-24T10:00:00Z")
        );
    });

    it("emits ALL skipped intermediate bars after a tab sleep or WS blip (no live candle hole!)", () => {
        const bars = [
            { time: 1000, open: 100, high: 102, low: 99, close: 101 },
            { time: 2000, open: 101, high: 103, low: 100, close: 102 },
            { time: 3000, open: 102, high: 104, low: 101, close: 103 },
            { time: 4000, open: 103, high: 105, low: 102, close: 104 },
        ];
        const { toEmit } = selectBarsToEmit(bars, 2000);
        expect(toEmit.map((b) => b.time)).toEqual([2000, 3000, 4000]);
    });

    it("merges forming bar cleanly without snapping back fresher WS close or clipping wider high/low", () => {
        const wsBar = { time: 1000, open: 100, high: 112, low: 98, close: 111, volume: 500 };
        const restBar = { time: 1000, open: 101, high: 109, low: 97, close: 105, volume: 480 };
        const mergedFresh = mergeFormingBar(wsBar, restBar, true);
        expect(mergedFresh.open).toBe(101);
        expect(mergedFresh.high).toBe(112);
        expect(mergedFresh.low).toBe(97);
        expect(mergedFresh.close).toBe(111); // fresher WS close preserved!
        expect(mergedFresh.volume).toBe(500);

        const mergedStale = mergeFormingBar(wsBar, restBar, false);
        expect(mergedStale.close).toBe(105); // official REST close wins when no fresher WS tick!
    });

    it("seeds open=prior.close ONLY on contiguous next candle, never across a multi-minute/overnight gap", () => {
        const prev = { time: 60000, open: 100, high: 105, low: 99, close: 104, volume: 10 };
        // Contiguous next 1m bar (120000 === 60000 + 60000)
        const c = advanceLiveTickBar({ liveBar: prev, bucketMs: 120000, ltp: 106, volDelta: 5, isIntraday: true, stepMs: 60000 });
        expect(c.hasGap).toBe(false);
        expect(c.bar.open).toBe(104);

        // 5-minute gap (360000 > 120000) -> open MUST be ltp (no giant fake stretched candle body!) + hasGap=true
        const g = advanceLiveTickBar({ liveBar: prev, bucketMs: 360000, ltp: 120, volDelta: 3, isIntraday: true, stepMs: 60000 });
        expect(g.hasGap).toBe(true);
        expect(g.bar.open).toBe(120);
        expect(g.bar.high).toBe(120);
        expect(g.bar.low).toBe(120);
    });
});
