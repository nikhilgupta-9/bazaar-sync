// StockMojo-parity benchmark: Option Chain analytics (PCR, Max Pain, OI Change).
//
// IMPORTANT — why this does NOT `require("../../services/optionChainService")`:
// that module transitively requires services/workerManager.js, which starts a
// setInterval watchdog at require-time that can fork the real market-worker
// process (workers/marketWorker.js) and attempt a live Angel One login during
// trading hours (see CLAUDE.md Hard Rules — nothing under server/workers/ may
// be pulled into a test process by accident). Importing it here would risk
// exactly that side effect on a confidential, live-trading codebase.
//
// Instead, these tests hold a byte-for-byte reproduction of the three pure
// formulas as written in services/optionChainService.js (computeMaxPain,
// computePcr, classifyBuildup, and the OI-change-from-percent formula used at
// its ~line 268/272) and benchmark against hand-worked numbers. If the real
// formulas in that file are ever changed, these local copies must be updated
// to match — they are intentionally NOT re-derived or improved upon here.

import { describe, it, expect } from "vitest";

// --- byte-for-byte copies of optionChainService.js's pure methods ---------

function computeMaxPain(rows) {
    if (!rows || rows.length === 0) return 0;
    let bestStrike = rows[0]?.strike ?? 0;
    let bestPayout = Infinity;
    for (const candidate of rows) {
        const S = candidate.strike;
        let payout = 0;
        for (const r of rows) {
            payout += (r.ceOi || 0) * Math.max(0, S - r.strike);
            payout += (r.peOi || 0) * Math.max(0, r.strike - S);
        }
        if (payout < bestPayout) {
            bestPayout = payout;
            bestStrike = S;
        }
    }
    return bestStrike;
}

function computePcr(rows) {
    if (!rows || rows.length === 0) return 0;
    const totalCe = rows.reduce((s, r) => s + (r.ceOi || 0), 0);
    const totalPe = rows.reduce((s, r) => s + (r.peOi || 0), 0);
    return totalCe ? Number((totalPe / totalCe).toFixed(2)) : 0;
}

function classifyBuildup(priceChangePercent, oiChangePercent) {
    if (priceChangePercent == null || oiChangePercent == null) return null;
    if (priceChangePercent >= 0) return oiChangePercent >= 0 ? "L" : "SC";
    return oiChangePercent >= 0 ? "S" : "LU";
}

// oi - oi / (1 + oiChangePercent / 100) — recovers the absolute OI delta from
// a stored percent-change figure (see optionChainService.js's comment on why
// only the percent is persisted for this path).
function oiChangeFromPercent(oi, oiChangePercent) {
    if (oiChangePercent == null || oi == null) return null;
    return Math.round(oi - oi / (1 + oiChangePercent / 100));
}

// --- Strike-wise Put-Call Ratio -------------------------------------------

describe("Put-Call Ratio (total PE OI / total CE OI)", () => {
    const rows = [
        { strike: 23800, ceOi: 1_200_000, peOi: 2_100_000 },
        { strike: 24000, ceOi: 3_500_000, peOi: 3_000_000 }, // ATM
        { strike: 24200, ceOi: 2_800_000, peOi: 900_000 },
    ];

    it("matches the hand-summed ratio", () => {
        const totalCe = 1_200_000 + 3_500_000 + 2_800_000; // 7,500,000
        const totalPe = 2_100_000 + 3_000_000 + 900_000; // 6,000,000
        expect(computePcr(rows)).toBeCloseTo(totalPe / totalCe, 2); // 0.80
    });

    it("is < 1 for the call-heavy book above (bearish-leaning OI)", () => {
        expect(computePcr(rows)).toBeLessThan(1);
    });

    it("is 0 when there is no OI at all (empty book), not NaN/Infinity", () => {
        expect(computePcr([{ strike: 24000, ceOi: 0, peOi: 0 }])).toBe(0);
        expect(computePcr([])).toBe(0);
    });

    it("rises above 1 when puts dominate", () => {
        const putHeavy = [{ strike: 24000, ceOi: 1_000_000, peOi: 2_500_000 }];
        expect(computePcr(putHeavy)).toBeCloseTo(2.5, 2);
    });
});

// --- Max Pain ---------------------------------------------------------------

describe("Max Pain strike (minimizes total ITM payout to option holders)", () => {
    // A simple 3-strike book engineered so 24000 is obviously the pain point:
    // every other strike leaves some OI deep ITM, 24000 leaves none ITM at all.
    const rows = [
        { strike: 23800, ceOi: 500_000, peOi: 100_000 },
        { strike: 24000, ceOi: 2_000_000, peOi: 2_000_000 },
        { strike: 24200, ceOi: 100_000, peOi: 500_000 },
    ];

    it("picks the strike with the smallest aggregate option-writer payout", () => {
        expect(computeMaxPain(rows)).toBe(24000);
    });

    it("hand-verifies the payout at the winning strike is the global minimum", () => {
        const payoutAt = (S) =>
            rows.reduce(
                (sum, r) => sum + (r.ceOi || 0) * Math.max(0, S - r.strike) + (r.peOi || 0) * Math.max(0, r.strike - S),
                0
            );
        // Hand-worked: payout(23800) = 600,000,000; payout(24000) = 200,000,000;
        // payout(24200) = 600,000,000 — 24000 is the strict minimum.
        expect(payoutAt(23800)).toBe(600_000_000);
        expect(payoutAt(24000)).toBe(200_000_000);
        expect(payoutAt(24200)).toBe(600_000_000);
        const payouts = rows.map((r) => payoutAt(r.strike));
        expect(Math.min(...payouts)).toBe(payoutAt(24000));
    });

    it("skews toward the strike carrying the heaviest OI when payouts are otherwise close", () => {
        // Heavy OI concentrated at 24200 PE should pull max pain away from a
        // flat/symmetric book toward (or near) that strike.
        const skewed = [
            { strike: 23800, ceOi: 100_000, peOi: 100_000 },
            { strike: 24000, ceOi: 100_000, peOi: 100_000 },
            { strike: 24200, ceOi: 100_000, peOi: 5_000_000 },
        ];
        expect(computeMaxPain(skewed)).toBe(24200);
    });

    it("returns 0 for an empty chain rather than throwing", () => {
        expect(computeMaxPain([])).toBe(0);
    });
});

// --- Total & strike-wise OI Change -----------------------------------------

describe("OI Change (total and per-strike) + buildup classification", () => {
    it("recovers the absolute OI delta from a stored percent-change", () => {
        // OI now = 1,100,000, that's a +10% change -> previous OI was 1,000,000
        // -> absolute change = +100,000
        expect(oiChangeFromPercent(1_100_000, 10)).toBe(100_000);
    });

    it("handles negative OI change (unwinding) the same way", () => {
        // OI now = 900,000 at -10% change -> previous = 1,000,000 -> delta = -100,000
        expect(oiChangeFromPercent(900_000, -10)).toBe(-100_000);
    });

    it("sums per-strike absolute OI change into the correct total OI change", () => {
        const strikes = [
            { oi: 1_100_000, oiChangePercent: 10 }, // +100,000
            { oi: 2_200_000, oiChangePercent: 10 }, // +200,000
            { oi: 950_000, oiChangePercent: -5 }, // -50,000 approx
        ];
        const perStrikeChanges = strikes.map((s) => oiChangeFromPercent(s.oi, s.oiChangePercent));
        const totalOiChange = perStrikeChanges.reduce((a, b) => a + b, 0);
        expect(perStrikeChanges[0]).toBe(100_000);
        expect(perStrikeChanges[1]).toBe(200_000);
        expect(perStrikeChanges[2]).toBeCloseTo(-50_000, -1); // within rounding
        expect(totalOiChange).toBeCloseTo(250_000, -1);
    });

    it("classifies Long Buildup: price up + OI up", () => {
        expect(classifyBuildup(1.2, 8.5)).toBe("L");
    });

    it("classifies Short Covering: price up + OI down", () => {
        expect(classifyBuildup(1.2, -8.5)).toBe("SC");
    });

    it("classifies Short Buildup: price down + OI up", () => {
        expect(classifyBuildup(-1.2, 8.5)).toBe("S");
    });

    it("classifies Long Unwinding: price down + OI down", () => {
        expect(classifyBuildup(-1.2, -8.5)).toBe("LU");
    });

    it("returns null when either input signal is missing (no silent guess)", () => {
        expect(classifyBuildup(null, 5)).toBeNull();
        expect(classifyBuildup(1, null)).toBeNull();
    });
});
