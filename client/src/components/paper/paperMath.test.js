import { describe, it, expect } from "vitest";
import { computeLivePositionMetrics, computePortfolioSummary } from "./paperMath";

describe("paperMath live MTM & wallet reconciliation", () => {
    it("computes positive pnlPct for profitable short option when premium drops", () => {
        const shortPos = {
            id: 1,
            symbol: "NIFTY",
            side: "short",
            lots: 1,
            lot_size: 75,
            entry_price: 100,
            margin_blocked: 15000,
        };
        const m = computeLivePositionMetrics(shortPos, 60);
        expect(m.unrealizedPnl).toBe(3000);
        expect(m.pnlPct).toBe(40);
    });

    it("preserves exact Net Equity across opening and closing both long and short positions", () => {
        const initial = 500000;
        // Open Long: 1 lot @ 100 (lot_size 50 -> cost 5,000 -> cash 495,000)
        // Open Short: 1 lot @ 80 (lot_size 50 -> +4,000 premium, -15,000 margin -> cash 484,000)
        const openCash = initial - 5000 + 4000 - 15000; // 484,000
        const openPositions = [
            { id: 1, symbol: "NIFTY", side: "long", lots: 1, lot_size: 50, entry_price: 100, margin_blocked: 5000, current_price: 120 }, // +1,000 MTM
            { id: 2, symbol: "NIFTY", side: "short", lots: 1, lot_size: 50, entry_price: 80, margin_blocked: 15000, current_price: 50 }, // +1,500 MTM
        ];

        const openSummary = computePortfolioSummary({ walletBalance: openCash, openPositions, closedPositions: [] });
        expect(openSummary.unrealizedPnl).toBe(2500);
        expect(openSummary.marginBlocked).toBe(20000);
        expect(openSummary.netEquity).toBe(502500);

        // Close Long @ 120 (+6,000 cash) & Close Short @ 50 (+15,000 margin release - 2,500 buyback)
        const closedCash = openCash + 6000 + 15000 - 2500; // 502,500
        const closedPositions = [
            { id: 1, realized_pnl: 1000 },
            { id: 2, realized_pnl: 1500 },
        ];
        const closedSummary = computePortfolioSummary({ walletBalance: closedCash, openPositions: [], closedPositions });
        expect(closedSummary.availableCash).toBe(502500);
        expect(closedSummary.realizedPnl).toBe(2500);
        expect(closedSummary.marginBlocked).toBe(0);
        expect(closedSummary.netEquity).toBe(502500);
    });

    it("supports fractional crypto contract lot sizes (BTC 0.001)", () => {
        const btcPos = {
            id: 3,
            symbol: "BTC",
            side: "long",
            lots: 10,
            lot_size: 0.001,
            entry_price: 86500, // INR per 1 BTC option
            margin_blocked: 865,
        };
        const m = computeLivePositionMetrics(btcPos, 96500);
        expect(m.qty).toBeCloseTo(0.01, 4);
        expect(m.unrealizedPnl).toBeCloseTo(100, 2);
    });

    it("preserves exact Net Equity for long and short Futures (no 10x notional inflation)", () => {
        const initial = 500000;
        const futMargin = 190000;
        // Open Long FUT @ 25,000 (lot_size 65) — only margin is debited, never full notional
        const openCash = initial - futMargin; // 310,000
        const openPositions = [
            {
                id: 10,
                symbol: "NIFTY",
                option_type: "FUT",
                side: "long",
                lots: 1,
                lot_size: 65,
                entry_price: 25000,
                margin_blocked: futMargin,
                current_price: 25100, // +100 * 65 = +6,500
            },
        ];
        const s = computePortfolioSummary({ walletBalance: openCash, openPositions, closedPositions: [] });
        expect(s.unrealizedPnl).toBe(6500);
        expect(s.marginBlocked).toBe(futMargin);
        expect(s.netEquity).toBe(506500);
    });
});
