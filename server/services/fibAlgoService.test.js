import { describe, expect, it } from "vitest";
import fibAlgo from "./fibAlgoService.js";

const { computeReverseFibLevels, runReverseFibOnOptionBars } = fibAlgo;

function bar(date, hhmm, o, h, l, c) {
    const [y, m, d] = date.split("-").map(Number);
    const [hh, mm] = hhmm.split(":").map(Number);
    return { t: Math.floor(Date.UTC(y, m - 1, d, hh, mm, 0) / 1000), o, h, l, c };
}

describe("fibAlgoService", () => {
    it("computes Reverse Fibonacci levels correctly from High to Low", () => {
        const fib = computeReverseFibLevels(200, 100, "half_zone");
        expect(fib.range).toBe(100);
        expect(fib.fib0).toBe(200);
        expect(fib.fib236).toBe(176.4);
        expect(fib.fib382).toBe(161.8);
        expect(fib.fib500).toBe(150);
        expect(fib.fib1000).toBe(100);
        // half_zone SL = fib236 + 0.5 * (200 - 176.4) = 188.2
        expect(fib.slLevel).toBe(188.2);
    });

    it("sells on upward touch of Fib 0.382 and books profit at Fib 0.500", () => {
        const date = "2026-12-23";
        const bars = [
            bar(date, "09:15", 100, 200, 100, 140),
            bar(date, "10:59", 140, 150, 135, 145),
            // 11:00+ moves up to touch 161.8 (0.382)
            bar(date, "11:05", 145, 163, 144, 160),
            // Drops down to 149 (hits target 150 = 0.500)
            bar(date, "11:20", 158, 159, 149, 150),
        ];
        const res = runReverseFibOnOptionBars({
            optionBars1m: bars,
            right: "CE",
            strike: 25400,
            lotSize: 65,
            lotMultiplier: 1,
        });
        expect(res.entry).not.toBeNull();
        expect(res.entry.time).toBe("11:05");
        expect(res.entry.price).toBe(161.8);
        expect(res.exit).not.toBeNull();
        expect(res.exit.reason).toBe("PROFIT_TARGET");
        expect(res.exit.price).toBe(150);
        expect(res.pnlPts).toBe(11.8);
        expect(res.pnlRupees).toBe(Math.round(11.8 * 65 * 100) / 100);
    });

    it("exits at SL (Fib 0.236 + half range cross) when premium spikes against short position", () => {
        const date = "2026-12-23";
        const bars = [
            bar(date, "09:15", 100, 200, 100, 140),
            bar(date, "10:59", 140, 150, 135, 145),
            bar(date, "11:05", 145, 163, 144, 162),
            // Spikes to 190 >= 188.2 SL
            bar(date, "11:15", 170, 190, 169, 189),
        ];
        const res = runReverseFibOnOptionBars({
            optionBars1m: bars,
            right: "PE",
            strike: 25200,
            lotSize: 65,
            lotMultiplier: 1,
        });
        expect(res.exit).not.toBeNull();
        expect(res.exit.reason).toBe("STOP_LOSS");
        expect(res.exit.price).toBe(188.2);
        expect(res.pnlPts).toBe(-26.4);
    });

    it("force closes open trade at 2:00 PM cutoff and blocks fresh entries at/after 14:00", () => {
        const date = "2026-12-23";
        const barsOpen = [
            bar(date, "09:15", 100, 200, 100, 140),
            bar(date, "10:59", 140, 150, 135, 145),
            bar(date, "11:10", 145, 163, 144, 160),
            bar(date, "14:00", 156, 158, 155, 156),
        ];
        const res1 = runReverseFibOnOptionBars({ optionBars1m: barsOpen, right: "CE", strike: 25400, lotSize: 65 });
        expect(res1.exit?.reason).toBe("CUTOFF_1400");
        expect(res1.exit?.time).toBe("14:00");

        const barsLate = [
            bar(date, "09:15", 100, 200, 100, 140),
            bar(date, "10:59", 140, 148, 135, 145),
            bar(date, "14:00", 145, 175, 145, 170),
        ];
        const res2 = runReverseFibOnOptionBars({ optionBars1m: barsLate, right: "CE", strike: 25400, lotSize: 65 });
        expect(res2.entry).toBeNull();
    });
});
