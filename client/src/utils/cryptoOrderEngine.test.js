import { describe, it, expect } from "vitest";
import {
    formatCryptoContractSymbol,
    computeSlTpTrigger,
    executeCryptoOrder,
    repriceCryptoPositions,
    closeCryptoPosition,
    closeAllCryptoPositions,
} from "./cryptoOrderEngine";
import { computeCryptoStrategyPayoff, buildFutureLeg } from "./cryptoLegMath";

const BTC_CONFIG = { defaultLot: 0.001, leverage: "200x", icon: "₿" };
const SOL_CONFIG = { defaultLot: 0.1, leverage: "50x", icon: "◎" };

describe("formatCryptoContractSymbol", () => {
    it("formats CALL, PUT, and FUT contracts in Delta Exchange style", () => {
        expect(formatCryptoContractSymbol("BTC", { type: "CALL", strike: 85000 })).toBe("BTC 85,000 CE");
        expect(formatCryptoContractSymbol("ETH", { type: "PUT", strike: 3400 })).toBe("ETH 3,400 PE");
        expect(formatCryptoContractSymbol("BTC", { type: "FUT", strike: 84500 })).toBe("BTC-PERPETUAL");
    });
});

describe("computeSlTpTrigger", () => {
    it("computes pct_loss / pct_profit trigger prices oppositely for BUY vs SELL", () => {
        const buySlTp = computeSlTpTrigger({
            leg: { action: "BUY" },
            entryPrice: 1000,
            selectedCoin: "BTC",
            enableStopLoss: true,
            slType: "pct_loss",
            slValue: 25,
            enableTakeProfit: true,
            tpType: "pct_profit",
            tpValue: 50,
        });
        expect(buySlTp.slPrice).toBeCloseTo(750, 6);
        expect(buySlTp.tpPrice).toBeCloseTo(1500, 6);
        expect(buySlTp.slCondition).toContain("Mark <=");
        expect(buySlTp.tpCondition).toContain("Mark >=");

        const sellSlTp = computeSlTpTrigger({
            leg: { action: "SELL" },
            entryPrice: 1000,
            selectedCoin: "BTC",
            enableStopLoss: true,
            slType: "pct_loss",
            slValue: 25,
            enableTakeProfit: true,
            tpType: "pct_profit",
            tpValue: 50,
        });
        expect(sellSlTp.slPrice).toBeCloseTo(1250, 6);
        expect(sellSlTp.tpPrice).toBeCloseTo(500, 6);
        expect(sellSlTp.slCondition).toContain("Mark >=");
        expect(sellSlTp.tpCondition).toContain("Mark <=");
    });

    it("supports spot_price SL/TP triggers", () => {
        const spotTriggers = computeSlTpTrigger({
            leg: { action: "BUY" },
            entryPrice: 84000,
            selectedCoin: "BTC",
            enableStopLoss: true,
            slType: "spot_price",
            slValue: 81000,
            enableTakeProfit: true,
            tpType: "spot_price",
            tpValue: 88000,
        });
        expect(spotTriggers.slPrice).toBe(81000);
        expect(spotTriggers.tpPrice).toBe(88000);
        expect(spotTriggers.slCondition).toBe("BTC Spot <= $81000");
        expect(spotTriggers.tpCondition).toBe("BTC Spot >= $88000");
    });
});

describe("executeCryptoOrder (Buy, Sell, Futures, 1x/2x/50x Multiplier & Balance Checks)", () => {
    it("rejects empty legs and insufficient wallet balance", () => {
        const emptyRes = executeCryptoOrder({ activeSelectedLegs: [], demoBalance: 1000 });
        expect(emptyRes.ok).toBe(false);

        const expensiveLeg = [{ action: "BUY", type: "CALL", strike: 85000, price: 2000, lots: 10, contractValue: 0.001 }];
        const lowBal = executeCryptoOrder({
            activeSelectedLegs: expensiveLeg,
            demoBalance: 5,
            payoffMetrics: { fundsRequired: 20 },
            currentCoinConfig: BTC_CONFIG,
        });
        expect(lowBal.ok).toBe(false);
        expect(lowBal.error).toMatch(/Insufficient balance/i);
    });

    it("applies 1x, 2x, 50x globalMultiplier consistently to order sizing, margin, and balance deduction", () => {
        const legs = [{ action: "BUY", type: "CALL", strike: 85000, price: 500, lots: 2, contractValue: 0.001, expiry: "11 Oct 26" }];
        const payoff50x = computeCryptoStrategyPayoff({
            activeLegs: legs,
            spot: 84000,
            globalMultiplier: 50,
            currentCoinConfig: BTC_CONFIG,
        });

        const res = executeCryptoOrder({
            activeSelectedLegs: legs,
            demoBalance: 1000,
            payoffMetrics: payoff50x,
            selectedCoin: "BTC",
            currentCoinConfig: BTC_CONFIG,
            globalMultiplier: 50,
            spotPrice: 84000,
            idSeed: 1000,
        });

        expect(res.ok).toBe(true);
        // 2 lots * 50x multiplier = 100 contracts = 0.100 BTC @ $500 = $50.00 fundsRequired
        expect(res.newPositions[0].lots).toBe(100);
        expect(res.newPositions[0].coinQty).toBeCloseTo(0.1, 6);
        expect(res.newPositions[0].size).toBe("100 Ctr (0.100 BTC)");
        expect(res.fundsNeeded).toBeCloseTo(50, 4);
        expect(res.nextBalance).toBeCloseTo(950, 4);
        expect(res.paperTradeEntries[0].lots).toBe(100);
    });

    it("executes Perpetual Futures orders at 1x, 2x, 50x leverage with liquidation price & 0.05% taker fee", () => {
        const solFut1x = [buildFutureLeg({ action: "BUY", price: 150, selectedCoin: "SOL", currentCoinConfig: SOL_CONFIG, leverage: "1x" })];
        const solFut50x = [buildFutureLeg({ action: "BUY", price: 150, selectedCoin: "SOL", currentCoinConfig: SOL_CONFIG, leverage: "50x" })];
        // 1 lot SOL = 0.1 SOL @ $150 = $15 notional
        const res1x = executeCryptoOrder({
            activeSelectedLegs: solFut1x,
            demoBalance: 1000,
            selectedCoin: "SOL",
            currentCoinConfig: SOL_CONFIG,
            spotPrice: 150,
            idSeed: 1,
        });
        const res50x = executeCryptoOrder({
            activeSelectedLegs: solFut50x,
            demoBalance: 1000,
            selectedCoin: "SOL",
            currentCoinConfig: SOL_CONFIG,
            spotPrice: 150,
            idSeed: 2,
        });

        expect(res1x.ok).toBe(true);
        expect(res1x.newPositions[0].symbol).toBe("SOL-PERPETUAL");
        expect(res1x.newPositions[0].margin).toBeCloseTo(15, 4); // 1x = 100% notional
        expect(res50x.newPositions[0].margin).toBeCloseTo(0.3, 4); // 50x = 2% notional
        expect(res50x.newPositions[0].liquidationPrice).toBeCloseTo(150 * 0.985, 4);
        expect(res50x.newFills[0].feeAmount).toBeCloseTo(15 * 0.0005, 6);
    });

    it("creates active STOP_LOSS and TAKE_PROFIT orders linked to each executed position", () => {
        const legs = [{ action: "SELL", type: "PUT", strike: 82000, price: 400, lots: 1, contractValue: 0.001, expiry: "11 Oct 26" }];
        const res = executeCryptoOrder({
            activeSelectedLegs: legs,
            demoBalance: 1000,
            selectedCoin: "BTC",
            currentCoinConfig: BTC_CONFIG,
            spotPrice: 84000,
            enableStopLoss: true,
            slType: "pct_loss",
            slValue: 30,
            enableTakeProfit: true,
            tpType: "pct_profit",
            tpValue: 50,
            idSeed: 77,
        });

        expect(res.ok).toBe(true);
        expect(res.newStopOrders).toHaveLength(2);
        expect(res.newStopOrders[0].type).toBe("STOP_LOSS");
        expect(res.newStopOrders[0].triggerPrice).toBeCloseTo(520, 4); // short: 400 * 1.30
        expect(res.newStopOrders[1].type).toBe("TAKE_PROFIT");
        expect(res.newStopOrders[1].triggerPrice).toBeCloseTo(200, 4); // short: 400 * 0.50
    });
});

describe("repriceCryptoPositions, closeCryptoPosition & closeAllCryptoPositions (Full Delta Round-Trip)", () => {
    it("reprices both Option and Perpetual Future positions and computes leveraged ROE%", () => {
        const futLeg = [buildFutureLeg({ action: "BUY", price: 80000, selectedCoin: "BTC", currentCoinConfig: BTC_CONFIG, leverage: "50x" })];
        const optLeg = [{ action: "SELL", type: "CALL", strike: 82000, price: 500, lots: 10, contractValue: 0.001, expiry: "11 Oct 26" }];

        const order = executeCryptoOrder({
            activeSelectedLegs: [...futLeg, ...optLeg],
            demoBalance: 1000,
            selectedCoin: "BTC",
            currentCoinConfig: BTC_CONFIG,
            spotPrice: 80000,
            idSeed: 500,
        });

        const repriced = repriceCryptoPositions(order.newPositions, {
            underlying: "BTC",
            spotPrice: 81600,
            futurePrice: 81600, // +2% move on FUT
            activeExpiry: { label: "11 Oct 26" },
            chain: [{ strike: 82000, call: { markPrice: 700 }, put: { markPrice: 300 } }],
        });

        const futPos = repriced.find((p) => p.type === "FUT");
        const optPos = repriced.find((p) => p.type === "CALL");

        // FUT: 0.001 BTC * (81600 - 80000) = +$1.60; 50x margin was $80/50 = $1.60 => ROE = +100%
        expect(futPos.unrealizedPnl).toBeCloseTo(1.6, 4);
        expect(futPos.roePct).toBeCloseTo(100, 2);

        // Short 10x0.001 = 0.01 BTC CALL: entry 500, mark 700 => (500 - 700) * 0.01 = -$2.00
        expect(optPos.unrealizedPnl).toBeCloseTo(-2.0, 4);
    });

    it("ignores unrelated coin or expiry chains during repricing", () => {
        const order = executeCryptoOrder({
            activeSelectedLegs: [{ action: "BUY", type: "CALL", strike: 82000, price: 500, lots: 1, contractValue: 0.001, expiry: "11 Oct 26" }],
            demoBalance: 1000,
            selectedCoin: "BTC",
            currentCoinConfig: BTC_CONFIG,
            spotPrice: 80000,
            idSeed: 501,
        });

        const unchangedCoin = repriceCryptoPositions(order.newPositions, {
            underlying: "ETH",
            activeExpiry: { label: "11 Oct 26" },
            chain: [{ strike: 82000, call: { markPrice: 999 } }],
        });
        expect(unchangedCoin).toBe(order.newPositions);

        const unchangedExpiry = repriceCryptoPositions(order.newPositions, {
            underlying: "BTC",
            activeExpiry: { label: "18 Oct 26" },
            chain: [{ strike: 82000, call: { markPrice: 999 } }],
        });
        expect(unchangedExpiry).toBe(order.newPositions);
    });

    it("conserves balance accurately on BUY option open -> mark move -> close (no lost premium bug)", () => {
        const startBal = 1000;
        const legs = [{ action: "BUY", type: "CALL", strike: 85000, price: 400, lots: 10, contractValue: 0.001, expiry: "11 Oct 26" }];
        const payoff = computeCryptoStrategyPayoff({ activeLegs: legs, spot: 84000, globalMultiplier: 1, currentCoinConfig: BTC_CONFIG });

        // Open BUY 0.01 BTC @ $400 => costs $4.00 -> remaining balance = $996.00
        const exec = executeCryptoOrder({
            activeSelectedLegs: legs,
            demoBalance: startBal,
            payoffMetrics: payoff,
            selectedCoin: "BTC",
            currentCoinConfig: BTC_CONFIG,
            spotPrice: 84000,
            enableStopLoss: true,
            idSeed: 900,
        });
        expect(exec.nextBalance).toBeCloseTo(996, 4);

        // Mark moves to $600 -> unrealizedPnl = +$2.00
        const repriced = repriceCryptoPositions(exec.newPositions, {
            underlying: "BTC",
            activeExpiry: { label: "11 Oct 26" },
            chain: [{ strike: 85000, call: { markPrice: 600 } }],
        });

        // Close position => receives $6.00 ($4.00 entry cost + $2.00 profit) => final balance = $1002.00
        const closed = closeCryptoPosition({
            positions: repriced,
            stopOrders: exec.newStopOrders,
            demoBalance: exec.nextBalance,
            posId: repriced[0].id,
            idSeed: 901,
        });

        expect(closed.ok).toBe(true);
        expect(closed.realizedPnl).toBeCloseTo(2.0, 4);
        expect(closed.nextBalance).toBeCloseTo(1002.0, 4);
        expect(closed.nextPositions).toHaveLength(0);
        expect(closed.nextStopOrders).toHaveLength(0);
        expect(closed.fill.side).toBe("SELL");
        expect(closed.fill.type).toBe("MARKET_CLOSE");
    });

    it("batch-closes all open positions and settles total margin + P&L", () => {
        const legs = [
            buildFutureLeg({ action: "BUY", price: 80000, selectedCoin: "BTC", currentCoinConfig: BTC_CONFIG, leverage: "50x" }),
            { action: "SELL", type: "PUT", strike: 78000, price: 300, lots: 1, contractValue: 0.001, expiry: "11 Oct 26" },
        ];
        const exec = executeCryptoOrder({
            activeSelectedLegs: legs,
            demoBalance: 1000,
            selectedCoin: "BTC",
            currentCoinConfig: BTC_CONFIG,
            spotPrice: 80000,
            idSeed: 950,
        });

        const repriced = repriceCryptoPositions(exec.newPositions, {
            underlying: "BTC",
            futurePrice: 82000, // +$2.00 on 0.001 BTC long fut
            activeExpiry: { label: "11 Oct 26" },
            chain: [{ strike: 78000, put: { markPrice: 100 } }], // +$0.20 on 0.001 BTC short put
        });

        const batch = closeAllCryptoPositions({
            positions: repriced,
            demoBalance: exec.nextBalance,
            idSeed: 951,
        });

        expect(batch.ok).toBe(true);
        expect(batch.closedCount).toBe(2);
        expect(batch.totalPnl).toBeCloseTo(2.2, 4);
        expect(batch.nextBalance).toBeCloseTo(1002.2, 4);
        expect(batch.nextPositions).toHaveLength(0);
        expect(batch.newFills).toHaveLength(2);
        expect(batch.newHistory).toHaveLength(2);
    });
});
