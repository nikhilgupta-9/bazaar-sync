// StockMojo-parity benchmark: Strategy Builder payoff math.
// Verifies multi-leg payoff/max-profit/max-loss/breakeven calculations in
// client/src/utils/payoff.js against hand-worked option-theory numbers for
// three common strategies, plus Target-Date (mark-to-market) vs Expiry-Day
// (intrinsic) payoff divergence.
import { describe, it, expect } from "vitest";
import {
    computePayoffCurve,
    computeBreakevens,
    computeMaxProfitLoss,
    addMarkToMarketCurve,
    totalPayoffAtPrice,
} from "../../src/utils/payoff.js";

const LOT_SIZE = 50; // NIFTY lot size, used throughout to also prove multiplier scaling

describe("Bull Call Spread (buy 24000CE @150, sell 24200CE @60)", () => {
    const legs = [
        { action: "buy", type: "CE", strike: 24000, premium: 150, qty: 1, lotSize: LOT_SIZE },
        { action: "sell", type: "CE", strike: 24200, premium: 60, qty: 1, lotSize: LOT_SIZE },
    ];
    const curve = computePayoffCurve(legs, { minPrice: 23000, maxPrice: 25000, steps: 200 });

    it("has a net debit of 90/share -> max loss 4500, max profit 5500", () => {
        const { maxProfit, maxLoss } = computeMaxProfitLoss(legs, curve);
        // netDebit = 150 - 60 = 90; width = 200
        expect(maxLoss).toBeCloseTo(-90 * LOT_SIZE, 1); // -4500
        expect(maxProfit).toBeCloseTo((200 - 90) * LOT_SIZE, 1); // 5500
    });

    it("breaks even at strike + net debit = 24090", () => {
        const breakevens = computeBreakevens(curve);
        expect(breakevens).toHaveLength(1);
        expect(breakevens[0]).toBeCloseTo(24090, 0);
    });

    it("is a defined-risk spread, never classified Unlimited either side", () => {
        const { maxProfit, maxLoss } = computeMaxProfitLoss(legs, curve);
        expect(maxProfit).not.toBe("Unlimited");
        expect(maxLoss).not.toBe("Unlimited");
    });
});

describe("Long Straddle (buy 24000CE @150, buy 24000PE @140)", () => {
    const legs = [
        { action: "buy", type: "CE", strike: 24000, premium: 150, qty: 1, lotSize: LOT_SIZE },
        { action: "buy", type: "PE", strike: 24000, premium: 140, qty: 1, lotSize: LOT_SIZE },
    ];
    const curve = computePayoffCurve(legs, { minPrice: 20000, maxPrice: 30000, steps: 400 });

    it("has unlimited profit on both wings", () => {
        const { maxProfit } = computeMaxProfitLoss(legs, curve);
        expect(maxProfit).toBe("Unlimited");
    });

    it("max loss is bounded at total premium paid = 290/share = 14500", () => {
        const { maxLoss } = computeMaxProfitLoss(legs, curve);
        expect(maxLoss).toBeCloseTo(-290 * LOT_SIZE, 1);
    });

    it("loses exactly the full premium at expiry if spot settles exactly at the strike", () => {
        const pnlAtStrike = totalPayoffAtPrice(legs, 24000);
        expect(pnlAtStrike).toBeCloseTo(-290 * LOT_SIZE, 1);
    });

    it("breaks even at strike ± total premium (23710 and 24290)", () => {
        const breakevens = computeBreakevens(curve);
        expect(breakevens).toHaveLength(2);
        expect(breakevens[0]).toBeCloseTo(23710, 0);
        expect(breakevens[1]).toBeCloseTo(24290, 0);
    });
});

describe("Short Iron Condor (sell 23800PE/55, buy 23600PE/25, sell 24200CE/55, buy 24400CE/28)", () => {
    const legs = [
        { action: "sell", type: "PE", strike: 23800, premium: 55, qty: 1, lotSize: LOT_SIZE },
        { action: "buy", type: "PE", strike: 23600, premium: 25, qty: 1, lotSize: LOT_SIZE },
        { action: "sell", type: "CE", strike: 24200, premium: 55, qty: 1, lotSize: LOT_SIZE },
        { action: "buy", type: "CE", strike: 24400, premium: 28, qty: 1, lotSize: LOT_SIZE },
    ];
    const curve = computePayoffCurve(legs, { minPrice: 22000, maxPrice: 26000, steps: 400 });

    // Net credit = (55-25) + (55-28) = 30 + 27 = 57/share
    // Wing width = 200 both sides -> max loss = (200 - 57) = 143/share
    const netCredit = 57;
    const wingWidth = 200;

    it("has a plateau (bounded) max profit equal to the net credit received", () => {
        const { maxProfit } = computeMaxProfitLoss(legs, curve);
        expect(maxProfit).not.toBe("Unlimited");
        expect(maxProfit).toBeCloseTo(netCredit * LOT_SIZE, 1); // 2850
    });

    it("has a bounded max loss equal to wing width minus net credit", () => {
        const { maxLoss } = computeMaxProfitLoss(legs, curve);
        expect(maxLoss).not.toBe("Unlimited");
        expect(maxLoss).toBeCloseTo(-(wingWidth - netCredit) * LOT_SIZE, 1); // -7150
    });

    it("is profitable (near max) when spot settles between the short strikes", () => {
        const midPnl = totalPayoffAtPrice(legs, 24000);
        expect(midPnl).toBeCloseTo(netCredit * LOT_SIZE, 1);
    });

    it("breaks even at lowerShortStrike - netCredit and upperShortStrike + netCredit", () => {
        const breakevens = computeBreakevens(curve);
        expect(breakevens).toHaveLength(2);
        expect(breakevens[0]).toBeCloseTo(23800 - netCredit, 0); // 23743
        expect(breakevens[1]).toBeCloseTo(24200 + netCredit, 0); // 24257
    });
});

describe("Target Date (mark-to-market) vs Expiry Day (intrinsic) payoff divergence", () => {
    // Long straddle, well away from expiry: the "today" curve must show
    // positive time value (smoother/higher than pure intrinsic) away from the
    // strike, and must converge to the exact intrinsic curve as t -> 0.
    const legs = [
        { action: "buy", type: "CE", strike: 24000, premium: 150, qty: 1, lotSize: LOT_SIZE, iv: 15 },
        { action: "buy", type: "PE", strike: 24000, premium: 140, qty: 1, lotSize: LOT_SIZE, iv: 15 },
    ];
    const curve = computePayoffCurve(legs, { minPrice: 23500, maxPrice: 24500, steps: 100 });

    it("today's P&L (30 days left) is strictly higher than expiry intrinsic P&L at the ATM strike", () => {
        const withTime = addMarkToMarketCurve(curve, legs, 30 / 365);
        const atmPoint = withTime.find((p) => Math.abs(p.price - 24000) < 5);
        // At expiry, ATM straddle P&L = -full premium (both legs worthless).
        // With 30 days of time value remaining, today's P&L must be better
        // (closer to zero / less negative) than the expiry-day intrinsic P&L.
        expect(atmPoint.todayPnl).toBeGreaterThan(atmPoint.pnl);
    });

    it("converges to the exact intrinsic (expiry) curve as time-to-expiry -> 0", () => {
        const atExpiry = addMarkToMarketCurve(curve, legs, 0);
        for (const point of atExpiry) {
            expect(point.todayPnl).toBeCloseTo(point.pnl, 1);
        }
    });
});
