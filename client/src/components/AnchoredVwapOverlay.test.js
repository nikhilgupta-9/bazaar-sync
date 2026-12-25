import { describe, it, expect } from "vitest";
import { findAnchorIndex, computeAnchoredVwap } from "./AnchoredVwapOverlay.jsx";

describe("AnchoredVwapOverlay math", () => {
    const bars = [
        // Day 1 (2026-12-23 IST)
        { time: Date.parse("2026-12-23T09:55:00Z"), open: 100, high: 102, low: 98, close: 100, volume: 100 },
        // Day 2 (2026-12-24 IST)
        { time: Date.parse("2026-12-24T03:45:00Z"), open: 100, high: 110, low: 90, close: 100, volume: 10 }, // hlc3 = 100
        { time: Date.parse("2026-12-24T03:50:00Z"), open: 100, high: 120, low: 120, close: 120, volume: 30 }, // hlc3 = 120
    ];

    it("anchors to latest trading session open by default", () => {
        expect(findAnchorIndex(bars, "session")).toBe(1);
    });

    it("computes exact volume-weighted AVWAP and ±1 SD bands", () => {
        const res = computeAnchoredVwap(bars, 1, { source: "hlc3", stdevMult: 1 });
        expect(res.length).toBe(2);
        // Bar 1: vwap=100, sd=0
        expect(res[0].vwap).toBeCloseTo(100, 6);
        expect(res[0].upper).toBeCloseTo(100, 6);
        expect(res[0].lower).toBeCloseTo(100, 6);
        // Bar 2: (100*10 + 120*30)/40 = 4600/40 = 115; var = (10000*10 + 14400*30)/40 - 115^2 = 13300 - 13225 = 75 -> sd = sqrt(75)
        expect(res[1].vwap).toBeCloseTo(115, 6);
        expect(res[1].upper).toBeCloseTo(115 + Math.sqrt(75), 6);
        expect(res[1].lower).toBeCloseTo(115 - Math.sqrt(75), 6);
    });
});
