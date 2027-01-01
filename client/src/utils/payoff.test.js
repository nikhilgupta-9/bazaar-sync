// Unit tests for the shared options-math utility (this project's
// optionsMath.js equivalent — see the leg-shape comment at the top of
// payoff.js). Covers the sign-convention rule every payoff/Greeks
// calculation is built on: legContribution = (BUY=+1 / SELL=-1) * qty *
// lotSize * X, summed across active legs.
import { describe, it, expect } from "vitest";
import {
    computePayoffCurve,
    computeBreakevens,
    computeMaxProfitLoss,
    computeNetGreeks,
    computeRiskRewardRatio,
    computeMarginDetails,
    computePOP,
    totalPayoffAtPrice,
    legMultiplier,
    otherAction,
} from "./payoff";

// Minimal leg factory — only the fields the math actually reads.
function leg(overrides) {
    return {
        action: "buy",
        type: "CE",
        strike: 100,
        premium: 5,
        qty: 1,
        lotSize: 1,
        delta: 0,
        gamma: 0,
        theta: 0,
        vega: 0,
        ...overrides,
    };
}

describe("legMultiplier", () => {
    it("multiplies lots by lot size", () => {
        expect(legMultiplier(leg({ qty: 2, lotSize: 50 }))).toBe(100);
    });

    it("falls back to 1 when lotSize is missing (not a fabricated constant)", () => {
        expect(legMultiplier(leg({ qty: 3, lotSize: undefined }))).toBe(3);
    });
});

describe("otherAction", () => {
    it("flips buy to sell and back", () => {
        expect(otherAction("buy")).toBe("sell");
        expect(otherAction("sell")).toBe("buy");
    });
});

describe("single long call (buy CE)", () => {
    const legs = [leg({ action: "buy", type: "CE", strike: 100, premium: 5, qty: 1, lotSize: 1 })];

    it("loses exactly the premium below the strike", () => {
        expect(totalPayoffAtPrice(legs, 80)).toBe(-5);
        expect(totalPayoffAtPrice(legs, 100)).toBe(-5);
    });

    it("breaks even at strike + premium and profits above it", () => {
        expect(totalPayoffAtPrice(legs, 105)).toBe(0);
        expect(totalPayoffAtPrice(legs, 120)).toBe(15);
    });

    it("has unlimited max profit and bounded max loss", () => {
        const curve = computePayoffCurve(legs, { minPrice: 50, maxPrice: 150, steps: 40 });
        const { maxProfit, maxLoss } = computeMaxProfitLoss(legs, curve);
        expect(maxProfit).toBe("Unlimited");
        expect(maxLoss).toBe(-5);
    });

    it("has exactly one breakeven, at strike + premium", () => {
        const curve = computePayoffCurve(legs, { minPrice: 50, maxPrice: 150, steps: 100 });
        const breakevens = computeBreakevens(curve);
        expect(breakevens).toHaveLength(1);
        expect(breakevens[0]).toBeCloseTo(105, 0);
    });

    it("has positive net delta (long call)", () => {
        const netGreeks = computeNetGreeks(legs.map((l) => ({ ...l, delta: 0.5 })));
        expect(netGreeks.delta).toBe(0.5);
    });
});

describe("single short put (sell PE)", () => {
    const legs = [leg({ action: "sell", type: "PE", strike: 100, premium: 4, qty: 1, lotSize: 1 })];

    it("keeps the full premium at/above the strike", () => {
        expect(totalPayoffAtPrice(legs, 100)).toBe(4);
        expect(totalPayoffAtPrice(legs, 150)).toBe(4);
    });

    it("loses money below strike - premium", () => {
        expect(totalPayoffAtPrice(legs, 80)).toBe(-16); // intrinsic 20, premium 4 kept -> -16
    });

    it("has bounded max profit (the premium) and unlimited max loss", () => {
        const curve = computePayoffCurve(legs, { minPrice: 0, maxPrice: 150, steps: 60 });
        const { maxProfit, maxLoss } = computeMaxProfitLoss(legs, curve);
        expect(maxProfit).toBe(4);
        expect(maxLoss).toBe("Unlimited");
    });

    it("has negative net delta (short put has positive delta exposure inverted by sign)", () => {
        // per-unit put delta is negative (e.g. -0.4); SELL flips the sign to +0.4
        const netGreeks = computeNetGreeks(legs.map((l) => ({ ...l, delta: -0.4 })));
        expect(netGreeks.delta).toBe(0.4);
    });
});

describe("reverse testing (flipping BUY <-> SELL)", () => {
    const flipAll = (legs) => legs.map((l) => ({ ...l, action: otherAction(l.action) }));

    it("single CE BUY -> SELL negates payoff at every price, swaps Max Profit/Loss, and negates Greeks", () => {
        const longCe = [leg({ action: "buy", type: "CE", strike: 25200, premium: 126.5, qty: 1, lotSize: 65, delta: 0.503, gamma: 0.001309, theta: -16.569, vega: 10.829 })];
        const shortCe = flipAll(longCe);

        for (const p of [24500, 25000, 25200, 25326.5, 25600, 26000]) {
            expect(totalPayoffAtPrice(shortCe, p)).toBeCloseTo(-totalPayoffAtPrice(longCe, p), 5);
        }

        const cLong = computePayoffCurve(longCe, { minPrice: 24000, maxPrice: 26500, steps: 100 });
        const cShort = computePayoffCurve(shortCe, { minPrice: 24000, maxPrice: 26500, steps: 100 });
        const mmLong = computeMaxProfitLoss(longCe, cLong);
        const mmShort = computeMaxProfitLoss(shortCe, cShort);
        expect(mmLong.maxProfit).toBe("Unlimited");
        expect(mmShort.maxLoss).toBe("Unlimited");
        expect(mmShort.maxProfit).toBeCloseTo(-mmLong.maxLoss, 2);

        const gLong = computeNetGreeks(longCe);
        const gShort = computeNetGreeks(shortCe);
        expect(gShort.delta).toBeCloseTo(-gLong.delta, 5);
        expect(gShort.gamma).toBeCloseTo(-gLong.gamma, 6);
        expect(gShort.theta).toBeCloseTo(-gLong.theta, 5);
        expect(gShort.vega).toBeCloseTo(-gLong.vega, 5);
    });

    it("reversing a Short Iron Condor produces exact opposite P&L and Greeks (Long Iron Condor)", () => {
        const shortIc = [
            leg({ action: "buy", type: "CE", strike: 25350, premium: 50, qty: 1, lotSize: 65, delta: 0.3, theta: -8 }),
            leg({ action: "sell", type: "CE", strike: 25250, premium: 90, qty: 1, lotSize: 65, delta: 0.45, theta: -12 }),
            leg({ action: "sell", type: "PE", strike: 25150, premium: 85, qty: 1, lotSize: 65, delta: -0.45, theta: -12 }),
            leg({ action: "buy", type: "PE", strike: 25050, premium: 52, qty: 1, lotSize: 65, delta: -0.3, theta: -8 }),
        ];
        const longIc = flipAll(shortIc);

        for (const p of [24900, 25050, 25150, 25200, 25250, 25350, 25500]) {
            expect(totalPayoffAtPrice(longIc, p)).toBeCloseTo(-totalPayoffAtPrice(shortIc, p), 4);
        }

        const cShort = computePayoffCurve(shortIc, { minPrice: 24500, maxPrice: 26000, steps: 120 });
        const cLong = computePayoffCurve(longIc, { minPrice: 24500, maxPrice: 26000, steps: 120 });
        const mmShort = computeMaxProfitLoss(shortIc, cShort);
        const mmLong = computeMaxProfitLoss(longIc, cLong);
        expect(mmLong.maxProfit).toBeCloseTo(-mmShort.maxLoss, 2);
        expect(mmLong.maxLoss).toBeCloseTo(-mmShort.maxProfit, 2);

        const gShort = computeNetGreeks(shortIc);
        const gLong = computeNetGreeks(longIc);
        expect(gLong.delta).toBeCloseTo(-gShort.delta, 5);
        expect(gLong.theta).toBeCloseTo(-gShort.theta, 5);
    });

    it("scaling lots 1x -> 2x doubles P&L and Greeks exactly", () => {
        const oneLot = [
            leg({ action: "sell", type: "CE", strike: 25200, premium: 126.5, qty: 1, lotSize: 65, delta: 0.5, theta: -16, gamma: 0.001, vega: 10 }),
            leg({ action: "sell", type: "PE", strike: 25200, premium: 117.65, qty: 1, lotSize: 65, delta: -0.5, theta: -13, gamma: 0.001, vega: 10 }),
        ];
        const twoLots = oneLot.map((l) => ({ ...l, qty: 2 }));

        expect(totalPayoffAtPrice(twoLots, 25200)).toBeCloseTo(2 * totalPayoffAtPrice(oneLot, 25200), 4);
        expect(totalPayoffAtPrice(twoLots, 25600)).toBeCloseTo(2 * totalPayoffAtPrice(oneLot, 25600), 4);

        const g1 = computeNetGreeks(oneLot);
        const g2 = computeNetGreeks(twoLots);
        expect(g2.theta).toBeCloseTo(2 * g1.theta, 4);
        expect(g2.gamma).toBeCloseTo(2 * g1.gamma, 6);
        expect(g2.vega).toBeCloseTo(2 * g1.vega, 4);
    });
});

describe("2-leg spread with mixed sides (bull call spread: buy 100CE, sell 120CE)", () => {
    const legs = [
        leg({ action: "buy", type: "CE", strike: 100, premium: 8, qty: 1, lotSize: 1 }),
        leg({ action: "sell", type: "CE", strike: 120, premium: 2, qty: 1, lotSize: 1 }),
    ];

    it("has max loss = net debit, below the lower strike", () => {
        expect(totalPayoffAtPrice(legs, 80)).toBe(-6); // -8 (buy leg) + 2 (sell leg) = net debit paid
    });

    it("has max profit = spread width - net debit, above the higher strike", () => {
        expect(totalPayoffAtPrice(legs, 140)).toBe(14); // (140-100-8) + (2-(140-120)) = 32 + (-18) = 14
    });

    it("both max profit and max loss are bounded (not Unlimited) for a vertical spread", () => {
        const curve = computePayoffCurve(legs, { minPrice: 50, maxPrice: 170, steps: 80 });
        const { maxProfit, maxLoss } = computeMaxProfitLoss(legs, curve);
        expect(maxProfit).toBe(14);
        expect(maxLoss).toBe(-6);
    });

    it("nets qty*lotSize per leg independently when sizes differ", () => {
        const mixed = [
            leg({ action: "buy", type: "CE", strike: 100, premium: 8, qty: 2, lotSize: 50 }),
            leg({ action: "sell", type: "CE", strike: 120, premium: 2, qty: 1, lotSize: 50 }),
        ];
        // At price 140: buy leg = (140-100-8)*2*50 = 3200; sell leg = (2-(140-120))*1*50 = -900
        expect(totalPayoffAtPrice(mixed, 140)).toBe(2300);
    });

    it("net Greeks sum sign-adjusted per-leg contributions across both legs", () => {
        const withGreeks = [
            { ...legs[0], delta: 0.6, theta: -1.2 },
            { ...legs[1], delta: 0.3, theta: -0.8 },
        ];
        const net = computeNetGreeks(withGreeks);
        // buy leg: +0.6 delta, -1.2 theta; sell leg: -0.3 delta, +0.8 theta
        expect(net.delta).toBeCloseTo(0.3, 5);
        expect(net.theta).toBeCloseTo(-0.4, 5);
    });
});

describe("computeRiskRewardRatio", () => {
    it("returns NA when max loss is Unlimited", () => {
        expect(computeRiskRewardRatio(28980.25, "Unlimited")).toBe("NA");
    });

    it("returns 1 : ∞ when max profit is Unlimited", () => {
        expect(computeRiskRewardRatio("Unlimited", -5000)).toBe("1 : ∞");
    });

    it("formats standard defined risk:reward as 1 : (profit / loss)", () => {
        expect(computeRiskRewardRatio(10000, -5000)).toBe("1 : 2.00");
        expect(computeRiskRewardRatio(5000, -10000)).toBe("1 : 0.50");
    });

    it("returns — for null or missing values", () => {
        expect(computeRiskRewardRatio(null, null)).toBe("—");
    });
});

describe("Iron Condor (4 legs, fully defined risk)", () => {
    const legs = [
        leg({ action: "buy", type: "PE", strike: 90, premium: 1, qty: 1, lotSize: 50 }),
        leg({ action: "sell", type: "PE", strike: 95, premium: 3, qty: 1, lotSize: 50 }),
        leg({ action: "sell", type: "CE", strike: 105, premium: 3, qty: 1, lotSize: 50 }),
        leg({ action: "buy", type: "CE", strike: 110, premium: 1, qty: 1, lotSize: 50 }),
    ];

    it("calculates bounded max profit and bounded max loss without Unlimited", () => {
        const curve = computePayoffCurve(legs, { minPrice: 70, maxPrice: 130, steps: 100 });
        const { maxProfit, maxLoss } = computeMaxProfitLoss(legs, curve);
        expect(maxProfit).toBe(200); // net credit = (3-1) + (3-1) = 4 per share * 50 = 200
        expect(maxLoss).toBe(-50); // wing width 5 - 4 credit = 1 loss per share * 50 = -50
    });

    it("computes defined risk:reward ratio", () => {
        const curve = computePayoffCurve(legs, { minPrice: 70, maxPrice: 130, steps: 100 });
        const { maxProfit, maxLoss } = computeMaxProfitLoss(legs, curve);
        expect(computeRiskRewardRatio(maxProfit, maxLoss)).toBe("1 : 4.00");
    });

    it("hedges margin properly and shows significant margin benefit for Iron Condor", () => {
        const margin = computeMarginDetails(legs, 100, "NIFTY");
        expect(margin.isHedged).toBe(true);
        expect(margin.marginBenefit).toBeGreaterThan(0);
        expect(margin.fundsRequired).toBeLessThan(margin.nakedMargin);
    });

    it("calculates accurate margin for a 2-leg Credit Spread", () => {
        const creditSpread = [
            leg({ action: "sell", type: "CE", strike: 18000, premium: 119.25, qty: 1, lotSize: 65, expiry: "2023-01-12", iv: 13.23 }),
            leg({ action: "buy", type: "CE", strike: 18200, premium: 54.00, qty: 1, lotSize: 65, expiry: "2023-01-12", iv: 12.53 }),
        ];
        const margin = computeMarginDetails(creditSpread, 18000, "NIFTY");
        expect(margin.isHedged).toBe(true);
        expect(margin.fundsRequired).toBeLessThan(50000);
        expect(margin.marginBenefit).toBeGreaterThan(50000);
    });

    it("requires margin for debit spread accounting for short leg exposure", () => {
        const debitSpread = [
            leg({ action: "buy", type: "CE", strike: 18000, premium: 119.25, qty: 1, lotSize: 65, expiry: "2023-01-12", iv: 13.23 }),
            leg({ action: "sell", type: "CE", strike: 18200, premium: 54.00, qty: 1, lotSize: 65, expiry: "2023-01-12", iv: 12.53 }),
        ];
        const margin = computeMarginDetails(debitSpread, 18000, "NIFTY");
        expect(margin.isHedged).toBe(true);
        expect(margin.fundsRequired).toBeLessThan(40000);
    });

    it("matches exact StockMojo Iron Butterfly margin for 6 Jan 2023", () => {
        const ironFly = [
            leg({ action: "sell", type: "CE", strike: 18000, premium: 113.95, qty: 1, lotSize: 65, expiry: "2023-01-12" }),
            leg({ action: "sell", type: "PE", strike: 18000, premium: 115.80, qty: 1, lotSize: 65, expiry: "2023-01-12" }),
            leg({ action: "buy", type: "CE", strike: 18200, premium: 38.30, qty: 1, lotSize: 65, expiry: "2023-01-12" }),
            leg({ action: "buy", type: "PE", strike: 17750, premium: 35.80, qty: 1, lotSize: 65, expiry: "2023-01-12" }),
        ];
        const margin = computeMarginDetails(ironFly, 17979.55, "NIFTY");
        expect(margin.isHedged).toBe(true);
        expect(margin.estMargin).toBeCloseTo(32435.97, 0);
        expect(margin.fundsRequired).toBeCloseTo(32435.97, 0);
    });

    it("calculates exact Delta Exchange Buy option premium without integer rounding loss", () => {
        // 1 contract of BTC Call at $1,250 (contract value 0.001 BTC)
        const btcBuy = [leg({ action: "buy", type: "CE", strike: 84000, premium: 1250, qty: 1, lotSize: 0.001 })];
        const margin = computeMarginDetails(btcBuy, 83400, "BTC", { isCrypto: true });
        expect(margin.fundsRequired).toBe(1.25);
        expect(margin.premiumPaid).toBe(1.25);
        expect(margin.estMargin).toBe(0);
    });

    it("calculates exact Delta Exchange Naked Sell option Initial Margin at 20x leverage (5% notional)", () => {
        // 1 contract of BTC Call at spot $84,000, lotSize 0.001. Notional = $84. IM @ 20x (5%) = $4.20
        const btcSell = [leg({ action: "sell", type: "CE", strike: 84000, premium: 1200, qty: 1, lotSize: 0.001 })];
        const margin = computeMarginDetails(btcSell, 84000, "BTC", { isCrypto: true, leverage: 20 });
        expect(margin.estMargin).toBe(4.2);
        expect(margin.fundsRequired).toBe(4.2);
        expect(margin.premiumReceived).toBe(1.2);
    });

    it("calculates accurate Delta Exchange Bull Call Spread margin bounded by net debit", () => {
        // Buy 83000 CE @ 1500, Sell 84000 CE @ 900. Net Debit = (1500 - 900) * 0.001 = $0.60
        const bullSpread = [
            leg({ action: "buy", type: "CE", strike: 83000, premium: 1500, qty: 1, lotSize: 0.001 }),
            leg({ action: "sell", type: "CE", strike: 84000, premium: 900, qty: 1, lotSize: 0.001 }),
        ];
        const margin = computeMarginDetails(bullSpread, 83400, "BTC", { isCrypto: true, leverage: 20 });
        expect(margin.isHedged).toBe(true);
        expect(margin.fundsRequired).toBe(0.6);
        expect(margin.netPremium).toBe(-0.6);
    });

    it("calculates accurate Delta Exchange Credit Spread margin bounded by strike difference", () => {
        // Sell 83000 CE @ 1500, Buy 84000 CE @ 900. Strike diff = 1000 * 0.001 = $1.00 max risk
        const creditSpread = [
            leg({ action: "sell", type: "CE", strike: 83000, premium: 1500, qty: 1, lotSize: 0.001 }),
            leg({ action: "buy", type: "CE", strike: 84000, premium: 900, qty: 1, lotSize: 0.001 }),
        ];
        const margin = computeMarginDetails(creditSpread, 83400, "BTC", { isCrypto: true, leverage: 20 });
        expect(margin.isHedged).toBe(true);
        expect(margin.fundsRequired).toBe(1.0);
        expect(margin.netPremium).toBe(0.6);
    });

    it("handles ETH and SOL Delta Exchange contract sizing and lots fallback", () => {
        // ETH: spot 3500, lotSize 0.01, 10 lots = 0.1 ETH volume. 100x leverage -> 1% IM. Notional = 350. IM = 3.50
        const ethShort = [leg({ action: "sell", type: "PE", strike: 3400, premium: 80, qty: 10, lots: 10, lotSize: 0.01 })];
        const ethMargin = computeMarginDetails(ethShort, 3500, "ETH", { isCrypto: true, leverage: 100 });
        expect(ethMargin.estMargin).toBe(3.5);

        // SOL: spot 150, lotSize 0.1, 5 lots = 0.5 SOL volume. 50x leverage -> 2% IM. Notional = 75. IM = 1.50
        const solShort = [leg({ action: "sell", type: "CE", strike: 160, premium: 4, qty: 5, lots: 5, lotSize: 0.1 })];
        const solMargin = computeMarginDetails(solShort, 150, "SOL", { isCrypto: true, leverage: 50 });
        expect(solMargin.estMargin).toBe(1.5);
    });

    it("calculates Delta Exchange 4-leg Iron Condor with margin benefit", () => {
        // BTC Iron Condor at spot 84,000:
        // Buy 82000 PE, Sell 83000 PE, Sell 85000 CE, Buy 86000 CE. Lot size 0.001
        const condor = [
            leg({ action: "buy", type: "PE", strike: 82000, premium: 300, lots: 1, lotSize: 0.001 }),
            leg({ action: "sell", type: "PE", strike: 83000, premium: 600, lots: 1, lotSize: 0.001 }),
            leg({ action: "sell", type: "CE", strike: 85000, premium: 600, lots: 1, lotSize: 0.001 }),
            leg({ action: "buy", type: "CE", strike: 86000, premium: 300, lots: 1, lotSize: 0.001 }),
        ];
        const margin = computeMarginDetails(condor, 84000, "BTC", { isCrypto: true, leverage: 20 });
        expect(margin.isHedged).toBe(true);
        expect(margin.marginBenefit).toBeGreaterThan(0);
        expect(margin.fundsRequired).toBeLessThan(margin.nakedMargin);
    });
});

describe("computePOP (Probability of Profit)", () => {
    it("returns null for invalid inputs", () => {
        expect(computePOP([], 100, 15, 0.05)).toBe(null);
        expect(computePOP(null, 100, 15, 0.05)).toBe(null);
    });

    it("returns a sensible percentage between 0 and 100", () => {
        const legs = [leg({ action: "sell", type: "CE", strike: 105, premium: 3, qty: 1, lotSize: 50 })];
        const curve = computePayoffCurve(legs, { minPrice: 80, maxPrice: 120, steps: 100 });
        const pop = computePOP(curve, 100, 15, 7 / 365);
        expect(pop).toBeGreaterThan(50);
        expect(pop).toBeLessThanOrEqual(100);
    });
});

describe("FUT and debit spread pro-trader regressions", () => {
    it("gives negative delta for short FUT even with legacy delta=-1", () => {
        const shortFut = [leg({ action: "sell", type: "FUT", strike: 25000, premium: 25000, qty: 1, lotSize: 65, delta: -1 })];
        expect(computeNetGreeks(shortFut).delta).toBe(-65);

        const shortFutUnsigned = [leg({ action: "sell", type: "FUT", strike: 25000, premium: 25000, qty: 1, lotSize: 65, delta: 1 })];
        expect(computeNetGreeks(shortFutUnsigned).delta).toBe(-65);

        const longFut = [leg({ action: "buy", type: "FUT", strike: 25000, premium: 25000, qty: 1, lotSize: 65, delta: 1 })];
        expect(computeNetGreeks(longFut).delta).toBe(65);
    });

    it("computes Covered Call max loss down to spot=0 instead of -10% chart edge", () => {
        const coveredCall = [
            leg({ action: "buy", type: "FUT", strike: 25000, premium: 25000, qty: 1, lotSize: 65, delta: 1, expiry: "2026-12-29" }),
            leg({ action: "sell", type: "CE", strike: 25200, premium: 100, qty: 1, lotSize: 65, delta: 0.4, expiry: "2026-12-29" }),
        ];
        const curve = computePayoffCurve(coveredCall, { minPrice: 22500, maxPrice: 27500, steps: 100 });
        const { maxProfit, maxLoss } = computeMaxProfitLoss(coveredCall, curve);
        expect(maxProfit).toBe((200 + 100) * 65);
        expect(maxLoss).toBe((-25000 + 100) * 65);
    });

    it("sets heuristic margin of same-expiry NSE debit spread to 0 (fundsRequired = net debit)", () => {
        const debitSpread = [
            leg({ action: "buy", type: "CE", strike: 25000, premium: 200, qty: 1, lotSize: 65, expiry: "2026-12-29" }),
            leg({ action: "sell", type: "CE", strike: 25200, premium: 100, qty: 1, lotSize: 65, expiry: "2026-12-29" }),
        ];
        const m = computeMarginDetails(debitSpread, 25000, "NIFTY");
        expect(m.estMargin).toBe(0);
        expect(m.fundsRequired).toBe(100 * 65);
    });
});


