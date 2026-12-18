import { describe, it, expect } from "vitest";
import {
    DELTA_CONTRACT_SPECS,
    getDeltaExpiryCode,
    computeLegCoinVolume,
    computeFuturesLegPnl,
    computeOptionIntrinsicPnl,
    computeLegPnlAtPrice,
    computeFuturesMargin,
    parseLeverage,
    computeFuturesLiquidationPrice,
    computeDeltaTradingFee,
    buildLegFromOption,
    buildFutureLeg,
    addOrMergeOptionLeg,
    updateLegActionInList,
    updateLegPriceSourceInList,
    updateLegLotsInList,
    setLegCoinQtyInList,
    detectCryptoStrategyName,
    computeCryptoPortfolioMargin,
    computeCryptoPortfolioGreeks,
    computeCryptoStrategyPayoff,
    computePositionClosePnl,
    computePositionRoePct,
} from "./cryptoLegMath";

describe("DELTA_CONTRACT_SPECS & getDeltaExpiryCode", () => {
    it("matches Delta Exchange contract sizes and max leverage per coin", () => {
        expect(DELTA_CONTRACT_SPECS.BTC.defaultLot).toBe(0.001);
        expect(DELTA_CONTRACT_SPECS.BTC.maxLeverage).toBe(200);
        expect(DELTA_CONTRACT_SPECS.ETH.defaultLot).toBe(0.01);
        expect(DELTA_CONTRACT_SPECS.ETH.maxLeverage).toBe(100);
        expect(DELTA_CONTRACT_SPECS.SOL.defaultLot).toBe(0.1);
        expect(DELTA_CONTRACT_SPECS.SOL.maxLeverage).toBe(50);
    });

    it("formats Delta Exchange DDMMYY expiry codes from labels, objects, and ISO strings", () => {
        expect(getDeltaExpiryCode("11 Nov 26")).toBe("111126");
        expect(getDeltaExpiryCode({ label: "5 Jan 26" })).toBe("050126");
        expect(getDeltaExpiryCode("251024")).toBe("251024");
        expect(getDeltaExpiryCode("2026-10-11T12:00:00Z")).toBe("111026");
    });
});

describe("computeLegCoinVolume (1x, 2x, 50x multipliers)", () => {
    it("multiplies lots * contractValue * globalMultiplier (1x / 2x / 50x)", () => {
        const leg = { lots: 3, contractValue: 0.001 };
        expect(computeLegCoinVolume(leg, 0.001, 1)).toBeCloseTo(0.003, 10);
        expect(computeLegCoinVolume(leg, 0.001, 2)).toBeCloseTo(0.006, 10);
        expect(computeLegCoinVolume(leg, 0.001, 50)).toBeCloseTo(0.15, 10);
    });

    it("falls back to the coin's default lot size and clamps invalid multiplier to 1x", () => {
        const leg = {};
        expect(computeLegCoinVolume(leg, 0.01, 1)).toBeCloseTo(0.01, 10);
        expect(computeLegCoinVolume(leg, 0.01, 0)).toBeCloseTo(0.01, 10);
        expect(computeLegCoinVolume(leg, 0.01)).toBeCloseTo(0.01, 10);
    });
});

describe("computeFuturesLegPnl (Delta Exchange linear futures, not inverse)", () => {
    it("pays a BUY leg (price - entry) * coinVolume", () => {
        const leg = { action: "BUY", price: 60000 };
        expect(computeFuturesLegPnl(leg, 0.01, 61000)).toBeCloseTo(10, 6);
        expect(computeFuturesLegPnl(leg, 0.01, 59000)).toBeCloseTo(-10, 6);
    });

    it("pays a SELL leg the mirror image of a BUY leg", () => {
        const leg = { action: "SELL", price: 60000 };
        expect(computeFuturesLegPnl(leg, 0.01, 61000)).toBeCloseTo(-10, 6);
        expect(computeFuturesLegPnl(leg, 0.01, 59000)).toBeCloseTo(10, 6);
    });

    it("falls back to markPrice as entry when price is absent", () => {
        const leg = { action: "BUY", markPrice: 60000 };
        expect(computeFuturesLegPnl(leg, 0.01, 60500)).toBeCloseTo(5, 6);
    });
});

describe("computeOptionIntrinsicPnl", () => {
    it("pays a long CALL max(0, spot-strike) minus premium, per coin", () => {
        const leg = { action: "BUY", type: "CALL", strike: 60000, price: 500 };
        expect(computeOptionIntrinsicPnl(leg, 0.001, 62000)).toBeCloseTo(1.5, 6);
        expect(computeOptionIntrinsicPnl(leg, 0.001, 58000)).toBeCloseTo(-0.5, 6);
    });

    it("pays a long PUT max(0, strike-spot) minus premium, per coin", () => {
        const leg = { action: "BUY", type: "PUT", strike: 60000, price: 500 };
        expect(computeOptionIntrinsicPnl(leg, 0.001, 58000)).toBeCloseTo(1.5, 6);
        expect(computeOptionIntrinsicPnl(leg, 0.001, 62000)).toBeCloseTo(-0.5, 6);
    });

    it("mirrors BUY math for SELL legs (writer keeps premium, owes intrinsic)", () => {
        const leg = { action: "SELL", type: "CALL", strike: 60000, price: 500 };
        expect(computeOptionIntrinsicPnl(leg, 0.001, 62000)).toBeCloseTo(-1.5, 6);
        expect(computeOptionIntrinsicPnl(leg, 0.001, 58000)).toBeCloseTo(0.5, 6);
    });
});

describe("computeLegPnlAtPrice (FUT vs option dispatch)", () => {
    it("routes a FUT leg to the linear-futures formula", () => {
        const leg = { action: "BUY", type: "FUT", price: 60000 };
        expect(computeLegPnlAtPrice(leg, 0.01, 61000)).toBeCloseTo(10, 6);
    });

    it("routes a CALL/PUT leg to the intrinsic-value formula", () => {
        const leg = { action: "BUY", type: "CALL", strike: 60000, price: 500 };
        expect(computeLegPnlAtPrice(leg, 0.001, 62000)).toBeCloseTo(1.5, 6);
    });
});

describe("computeFuturesMargin & parseLeverage (1x, 2x, 50x, 100x, 200x)", () => {
    const spot = 60000;
    const coinVolume = 0.01; // notional = $600

    it("at 1x leverage, margin equals the full notional", () => {
        expect(computeFuturesMargin(spot, coinVolume, 1)).toBeCloseTo(600, 6);
    });

    it("at 2x leverage, margin is half the notional", () => {
        expect(computeFuturesMargin(spot, coinVolume, 2)).toBeCloseTo(300, 6);
    });

    it("at 50x leverage, margin is 1/50th of the notional", () => {
        expect(computeFuturesMargin(spot, coinVolume, 50)).toBeCloseTo(12, 6);
    });

    it("at 200x leverage (BTC max on Delta Exchange), margin is 1/200th of notional", () => {
        expect(computeFuturesMargin(spot, coinVolume, 200)).toBeCloseTo(3, 6);
    });

    it("never divides by zero leverage — treats 0/negative as 1x", () => {
        expect(computeFuturesMargin(spot, coinVolume, 0)).toBeCloseTo(600, 6);
        expect(computeFuturesMargin(spot, coinVolume, -5)).toBeCloseTo(600, 6);
    });

    it("parses Delta-style leverage strings cleanly", () => {
        expect(parseLeverage("50x")).toBe(50);
        expect(parseLeverage("200x")).toBe(200);
        expect(parseLeverage("1x")).toBe(1);
        expect(parseLeverage(2)).toBe(2);
        expect(parseLeverage(undefined, 20)).toBe(20);
        expect(parseLeverage("0x", 20)).toBe(20);
    });
});

describe("computeFuturesLiquidationPrice & computeDeltaTradingFee (Delta Exchange specs)", () => {
    it("computes long & short liquidation prices across 1x, 2x, 50x leverage (0.5% MMR)", () => {
        // 50x long @ 80,000: 80000 * (1 - 0.02 + 0.005) = 80000 * 0.985 = 78,800
        expect(computeFuturesLiquidationPrice({ side: "BUY", entryPrice: 80000, leverage: 50 })).toBeCloseTo(78800, 4);
        // 50x short @ 80,000: 80000 * (1 + 0.02 - 0.005) = 80000 * 1.015 = 81,200
        expect(computeFuturesLiquidationPrice({ side: "SELL", entryPrice: 80000, leverage: 50 })).toBeCloseTo(81200, 4);
        // 2x long @ 80,000: 80000 * (1 - 0.5 + 0.005) = 40,400
        expect(computeFuturesLiquidationPrice({ side: "BUY", entryPrice: 80000, leverage: 2 })).toBeCloseTo(40400, 4);
        // 1x long @ 80,000: near zero (only MMR buffer)
        expect(computeFuturesLiquidationPrice({ side: "BUY", entryPrice: 80000, leverage: 1 })).toBeCloseTo(400, 4);
    });

    it("calculates Delta Exchange 0.05% taker fee for perpetual futures", () => {
        // 0.01 BTC @ $80,000 = $800 notional * 0.05% = $0.40
        expect(computeDeltaTradingFee({ type: "FUT", price: 80000, spot: 80000, coinQty: 0.01, coin: "BTC" })).toBeCloseTo(0.4, 6);
    });

    it("calculates Delta Exchange option fee capped at min(0.03% underlying notional, 10% premium)", () => {
        // ATM option: spot 80000, premium 1500, qty 0.01 -> 0.03% of 800 = 0.24 vs 10% of 15 = 1.50 -> $0.24
        expect(computeDeltaTradingFee({ type: "CALL", price: 1500, spot: 80000, coinQty: 0.01, coin: "BTC" })).toBeCloseTo(0.24, 6);
        // Far OTM cheap option: spot 80000, premium 50, qty 0.01 -> 0.03% of 800 = 0.24 vs 10% of 0.50 = 0.05 -> $0.05
        expect(computeDeltaTradingFee({ type: "CALL", price: 50, spot: 80000, coinQty: 0.01, coin: "BTC" })).toBeCloseTo(0.05, 6);
    });
});

describe("Buy / Sell Leg Builders & Reducers", () => {
    const option = {
        symbol: "C-BTC-65000-241025",
        contractType: "call",
        strike: 65000,
        contractValue: 0.001,
        markPrice: 450,
        bidPrice: 440,
        askPrice: 460,
        markIv: 35,
        delta: 0.55,
    };
    const coinConfig = { defaultLot: 0.001, leverage: "200x" };

    it("buildLegFromOption creates BUY@ASK, SELL@BID, MARK fallback, and SL/TP only on BUY", () => {
        const buyLeg = buildLegFromOption(option, "BUY", "ASK", coinConfig, "BTC", "25 Oct 24", () => "leg-1");
        expect(buyLeg.action).toBe("BUY");
        expect(buyLeg.price).toBe(460);
        expect(buyLeg.slPct).toBe(25);
        expect(buyLeg.tpPct).toBe(50);

        const sellLeg = buildLegFromOption(option, "SELL", "BID", coinConfig, "BTC", "25 Oct 24", () => "leg-2");
        expect(sellLeg.action).toBe("SELL");
        expect(sellLeg.price).toBe(440);
        expect(sellLeg.slPct).toBeNull();
        expect(sellLeg.tpPct).toBeNull();

        const markLeg = buildLegFromOption(option, "BUY", "MARK", coinConfig, "BTC", "25 Oct 24", () => "leg-3");
        expect(markLeg.price).toBe(450);
    });

    it("buildFutureLeg creates BTC-PERPETUAL with Delta ±1.0 and coin leverage", () => {
        const longFut = buildFutureLeg({ action: "BUY", price: 85000, selectedCoin: "BTC", currentCoinConfig: coinConfig, idGen: () => "f1" });
        expect(longFut.symbol).toBe("BTC-PERPETUAL");
        expect(longFut.type).toBe("FUT");
        expect(longFut.expiry).toBe("PERP");
        expect(longFut.delta).toBe(1);
        expect(longFut.leverage).toBe("200x");

        const shortFut = buildFutureLeg({ action: "SELL", price: 85000, selectedCoin: "SOL", leverage: "50x", idGen: () => "f2" });
        expect(shortFut.symbol).toBe("SOL-PERPETUAL");
        expect(shortFut.delta).toBe(-1);
        expect(shortFut.leverage).toBe("50x");
        expect(shortFut.slPct).toBeNull();
    });

    it("addOrMergeOptionLeg increments lots on same side and flips action + SL/TP on opposite side", () => {
        let legs = addOrMergeOptionLeg([], option, "BUY", "MARK", coinConfig, "BTC", "25 Oct 24", () => "l1");
        expect(legs).toHaveLength(1);
        expect(legs[0].lots).toBe(1);

        // Clicking BUY again on same contract increments lots
        legs = addOrMergeOptionLeg(legs, option, "BUY", "MARK", coinConfig, "BTC", "25 Oct 24");
        expect(legs).toHaveLength(1);
        expect(legs[0].lots).toBe(2);

        // Clicking SELL flips action and clears BUY SL/TP
        legs = addOrMergeOptionLeg(legs, option, "SELL", "MARK", coinConfig, "BTC", "25 Oct 24");
        expect(legs[0].action).toBe("SELL");
        expect(legs[0].slPct).toBeNull();
        expect(legs[0].tpPct).toBeNull();
    });

    it("updates leg action, priceSource, lots, and coin quantity accurately", () => {
        const base = [buildLegFromOption(option, "BUY", "MARK", coinConfig, "BTC", "25 Oct 24", () => "l1")];
        const flipped = updateLegActionInList(base, "l1", "SELL");
        expect(flipped[0].action).toBe("SELL");
        expect(flipped[0].slPct).toBeNull();

        const bidPriced = updateLegPriceSourceInList(flipped, "l1", "BID");
        expect(bidPriced[0].price).toBe(440);
        expect(bidPriced[0].priceSource).toBe("BID");

        const incLots = updateLegLotsInList(bidPriced, "l1", 4, false);
        expect(incLots[0].lots).toBe(5);
        const clampedLots = updateLegLotsInList(incLots, "l1", -10, false);
        expect(clampedLots[0].lots).toBe(1);

        const coinSized = setLegCoinQtyInList(clampedLots, "l1", 0.025, 0.001);
        expect(coinSized[0].lots).toBe(25);
    });
});

describe("detectCryptoStrategyName", () => {
    const leg = (overrides) => ({ selected: true, action: "BUY", type: "CALL", strike: 85000, ...overrides });

    it("identifies single-leg, 2-leg spreads, straddles, futures hedges, and 4-leg condors", () => {
        expect(detectCryptoStrategyName([])).toBe("Custom Strategy");
        expect(detectCryptoStrategyName([leg({ selected: false })])).toBe("No Legs Selected");
        expect(detectCryptoStrategyName([leg({ type: "FUT", action: "BUY" })])).toBe("Long Future");
        expect(detectCryptoStrategyName([leg({ type: "PUT", action: "SELL" })])).toBe("Short Put");
        expect(detectCryptoStrategyName([leg({ type: "FUT", action: "BUY" }), leg({ type: "CALL", action: "SELL" })])).toBe("Covered Call");
        expect(detectCryptoStrategyName([leg({ type: "FUT", action: "BUY" }), leg({ type: "PUT", action: "BUY" })])).toBe("Protective Put");
        expect(detectCryptoStrategyName([leg({ action: "BUY", type: "CALL", strike: 85000 }), leg({ action: "BUY", type: "PUT", strike: 85000 })])).toBe("Long Straddle");
        expect(detectCryptoStrategyName([leg({ action: "SELL", type: "CALL", strike: 86000 }), leg({ action: "SELL", type: "PUT", strike: 84000 })])).toBe("Short Strangle");
        expect(detectCryptoStrategyName([leg({ action: "BUY", type: "CALL", strike: 84000 }), leg({ action: "SELL", type: "CALL", strike: 86000 })])).toBe("Bull Call Spread");
        expect(detectCryptoStrategyName([
            leg({ action: "BUY", type: "PUT", strike: 82000 }),
            leg({ action: "SELL", type: "PUT", strike: 83000 }),
            leg({ action: "SELL", type: "CALL", strike: 85000 }),
            leg({ action: "BUY", type: "CALL", strike: 86000 }),
        ])).toBe("Iron Condor");
    });
});

describe("computeCryptoPortfolioMargin & computeCryptoStrategyPayoff (1x, 2x, 50x)", () => {
    const btcConfig = { defaultLot: 0.001, leverage: "200x" };

    it("computes futures margin accurately across 1x, 2x, 50x leverage (never treats FUT price as option premium)", () => {
        const longFut = [buildFutureLeg({ action: "BUY", price: 80000, selectedCoin: "BTC", currentCoinConfig: btcConfig })];
        // 1 lot = 0.001 BTC => notional $80.00
        expect(computeCryptoPortfolioMargin(longFut, 80000, "BTC", btcConfig, 1, 1).orderMargin).toBeCloseTo(80, 4);
        expect(computeCryptoPortfolioMargin(longFut, 80000, "BTC", btcConfig, 1, 2).orderMargin).toBeCloseTo(40, 4);
        expect(computeCryptoPortfolioMargin(longFut, 80000, "BTC", btcConfig, 1, 50).orderMargin).toBeCloseTo(1.6, 4);
        // 50x global multiplier at 50x leverage => 0.05 BTC ($4000 notional) / 50 = $80 margin
        const mult50 = computeCryptoPortfolioMargin(longFut, 80000, "BTC", btcConfig, 50, 50);
        expect(mult50.orderMargin).toBeCloseTo(80, 4);
        expect(mult50.fundsRequired).toBeCloseTo(80, 4);
    });

    it("requires zero margin for BUY options (only premium fundsRequired) and scales with 1x/2x/50x multiplier", () => {
        const longCall = [{ action: "BUY", type: "CALL", strike: 85000, price: 500, lots: 1, contractValue: 0.001, iv: 25 }];
        const m1 = computeCryptoPortfolioMargin(longCall, 84000, "BTC", btcConfig, 1);
        const m2 = computeCryptoPortfolioMargin(longCall, 84000, "BTC", btcConfig, 2);
        const m50 = computeCryptoPortfolioMargin(longCall, 84000, "BTC", btcConfig, 50);

        expect(m1.orderMargin).toBe(0);
        expect(m1.fundsRequired).toBeCloseTo(0.5, 4);
        expect(m2.fundsRequired).toBeCloseTo(1.0, 4);
        expect(m50.fundsRequired).toBeCloseTo(25.0, 4);
    });

    it("computes Covered Call margin combining Futures IM + Short Call IM", () => {
        const coveredCall = [
            buildFutureLeg({ action: "BUY", price: 80000, selectedCoin: "BTC", currentCoinConfig: btcConfig }),
            { action: "SELL", type: "CALL", strike: 82000, price: 600, lots: 1, contractValue: 0.001, iv: 25 },
        ];
        // At 50x leverage: FUT IM = $80/50 = $1.60, Short Call IM = $80/50 = $1.60 -> Total = $3.20
        const margin = computeCryptoPortfolioMargin(coveredCall, 80000, "BTC", btcConfig, 1, 50);
        expect(margin.futuresMargin).toBeCloseTo(1.6, 4);
        expect(margin.optionMargin).toBeCloseTo(1.6, 4);
        expect(margin.orderMargin).toBeCloseTo(3.2, 4);
    });

    it("scales Payoff maxLoss, spotExpiryPnl, and Portfolio Greeks linearly with 1x, 2x, 50x multiplier", () => {
        const spread = [
            { action: "BUY", type: "CALL", strike: 80000, price: 1200, lots: 1, contractValue: 0.001, iv: 25, delta: 0.6, gamma: 0.0002, theta: -2, vega: 4 },
            { action: "SELL", type: "CALL", strike: 82000, price: 500, lots: 1, contractValue: 0.001, iv: 25, delta: 0.35, gamma: 0.0001, theta: -1.5, vega: 3 },
        ];
        const p1 = computeCryptoStrategyPayoff({ activeLegs: spread, spot: 80000, globalMultiplier: 1, currentCoinConfig: btcConfig });
        const p2 = computeCryptoStrategyPayoff({ activeLegs: spread, spot: 80000, globalMultiplier: 2, currentCoinConfig: btcConfig });
        const p50 = computeCryptoStrategyPayoff({ activeLegs: spread, spot: 80000, globalMultiplier: 50, currentCoinConfig: btcConfig });

        // Max profit = (2000 - 700) * 0.001 = $1.30 at 1x, $2.60 at 2x, $65.00 at 50x
        expect(p1.maxProfit).toBeCloseTo(1.3, 2);
        expect(p2.maxProfit).toBeCloseTo(2.6, 2);
        expect(p50.maxProfit).toBeCloseTo(65.0, 2);

        expect(p1.maxLoss).toBeCloseTo(-0.7, 2);
        expect(p50.maxLoss).toBeCloseTo(-35.0, 2);

        const g1 = computeCryptoPortfolioGreeks(spread, 0.001, 1);
        const g50 = computeCryptoPortfolioGreeks(spread, 0.001, 50);
        expect(g1.delta).toBeCloseTo((0.6 - 0.35) * 0.001, 8);
        expect(g50.delta).toBeCloseTo(g1.delta * 50, 8);
    });
});

describe("computePositionClosePnl & computePositionRoePct (Delta Exchange ROE)", () => {
    it("realizes (mark - entry) * coinQty for long and (entry - mark) * coinQty for short", () => {
        expect(computePositionClosePnl({ side: "BUY", entryPrice: 60000, markPrice: 61500, coinQty: 0.01 })).toBeCloseTo(15, 6);
        expect(computePositionClosePnl({ side: "SELL", entryPrice: 60000, markPrice: 61500, coinQty: 0.01 })).toBeCloseTo(-15, 6);
    });

    it("computes leveraged ROE% on Delta Exchange (50x leverage amplifies 1% move to +50% ROE)", () => {
        // Long 0.01 BTC @ 80,000 -> 81,600 (+2% price move), notional $800
        // At 1x: margin = $800, pnl = $16 => ROE = +2%
        expect(computePositionRoePct({ side: "BUY", entryPrice: 80000, markPrice: 81600, coinQty: 0.01, margin: 800 })).toBeCloseTo(2, 4);
        // At 2x: margin = $400, pnl = $16 => ROE = +4%
        expect(computePositionRoePct({ side: "BUY", entryPrice: 80000, markPrice: 81600, coinQty: 0.01, margin: 400 })).toBeCloseTo(4, 4);
        // At 50x: margin = $16, pnl = $16 => ROE = +100%
        expect(computePositionRoePct({ side: "BUY", entryPrice: 80000, markPrice: 81600, coinQty: 0.01, margin: 16 })).toBeCloseTo(100, 4);
    });
});
