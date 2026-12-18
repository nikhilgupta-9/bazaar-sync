// Pure Delta-Exchange-style order execution, position repricing, and closing
// engine extracted from client/src/pages/CryptoStrategyBuilder.jsx.

import {
    computeDeltaTradingFee,
    computeFuturesLiquidationPrice,
    computeFuturesMargin,
    computeLegCoinVolume,
    computePositionClosePnl,
    computePositionRoePct,
    parseLeverage,
} from "./cryptoLegMath";

/**
 * Formats a Delta Exchange contract label consistently for Options and Futures.
 * @param {string} coin
 * @param {{ type?: string, strike?: number, symbol?: string }} leg
 */
export function formatCryptoContractSymbol(coin, leg) {
    const c = (coin || "BTC").toUpperCase();
    if (leg?.type === "FUT") {
        return leg.symbol || `${c}-PERPETUAL`;
    }
    const strikeStr = leg?.strike != null ? Number(leg.strike).toLocaleString("en-US") : "0";
    const suffix = leg?.type === "CALL" ? "CE" : "PE";
    return `${c} ${strikeStr} ${suffix}`;
}

/**
 * Computes Stop Loss and Take Profit trigger descriptors and mark trigger prices.
 */
export function computeSlTpTrigger({
    leg,
    entryPrice,
    selectedCoin = "BTC",
    enableStopLoss = false,
    slType = "mtm_loss",
    slValue = 150,
    enableTakeProfit = false,
    tpType = "mtm_profit",
    tpValue = 300,
    formatMoneyFn = (v) => `$${Number(v).toFixed(0)}`,
    formatNumberFn = (v) => Number(v).toFixed(2),
}) {
    const isBuy = leg?.action === "BUY";

    let slText = "None";
    let slPrice = null;
    if (enableStopLoss) {
        if (slType === "mtm_loss") {
            slText = `-${formatMoneyFn(slValue, 0)} MTM`;
            slPrice = isBuy ? Math.max(1, entryPrice * 0.7) : entryPrice * 1.3;
        } else if (slType === "pct_loss") {
            slText = `-${slValue}% Loss`;
            slPrice = isBuy ? Math.max(0.01, entryPrice * (1 - slValue / 100)) : entryPrice * (1 + slValue / 100);
        } else {
            slText = `Spot @ ${formatMoneyFn(slValue, 0)}`;
            slPrice = Number(slValue);
        }
    }

    let tpText = "None";
    let tpPrice = null;
    if (enableTakeProfit) {
        if (tpType === "mtm_profit") {
            tpText = `+${formatMoneyFn(tpValue, 0)} MTM`;
            tpPrice = isBuy ? entryPrice * 1.5 : Math.max(1, entryPrice * 0.5);
        } else if (tpType === "pct_profit") {
            tpText = `+${tpValue}% Gain`;
            tpPrice = isBuy ? entryPrice * (1 + tpValue / 100) : Math.max(0.01, entryPrice * (1 - tpValue / 100));
        } else {
            tpText = `Spot @ ${formatMoneyFn(tpValue, 0)}`;
            tpPrice = Number(tpValue);
        }
    }

    const slCondition = enableStopLoss
        ? slType === "spot_price"
            ? `${selectedCoin} Spot ${isBuy ? "<=" : ">="} $${slValue}`
            : `Mark ${isBuy ? "<=" : ">="} $${formatNumberFn(slPrice)}`
        : null;

    const tpCondition = enableTakeProfit
        ? tpType === "spot_price"
            ? `${selectedCoin} Spot ${isBuy ? ">=" : "<="} $${tpValue}`
            : `Mark ${isBuy ? ">=" : "<="} $${formatNumberFn(tpPrice)}`
        : null;

    return { slText, slPrice, slCondition, tpText, tpPrice, tpCondition };
}

/**
 * Executes a multi-leg crypto strategy order (Delta Exchange simulation).
 * Validates balance, applies globalMultiplier (1x/2x/50x), calculates per-leg
 * margin, fees, liquidation price, SL/TP stop orders, fills, and Paper Trade entries.
 */
export function executeCryptoOrder({
    activeSelectedLegs,
    demoBalance = 0,
    payoffMetrics = {},
    selectedCoin = "BTC",
    currentCoinConfig = { defaultLot: 0.001, leverage: "200x", icon: "₿" },
    globalMultiplier = 1,
    expiryLabel = "11 Oct 26",
    spotPrice = 85000,
    enableStopLoss = false,
    slType = "mtm_loss",
    slValue = 150,
    enableTakeProfit = false,
    tpType = "mtm_profit",
    tpValue = 300,
    formatMoneyFn = (v, d = 2) => `$${Number(v).toFixed(d)}`,
    formatNumberFn = (v, d = 2) => Number(v).toFixed(d),
    now = new Date(),
    idSeed = Date.now(),
}) {
    if (!activeSelectedLegs || activeSelectedLegs.length === 0) {
        return { ok: false, error: "No active legs selected" };
    }

    const mult = globalMultiplier > 0 ? globalMultiplier : 1;
    const defaultLot = currentCoinConfig?.defaultLot || 0.001;
    const defaultLev = parseLeverage(currentCoinConfig?.leverage, 20);

    // Compute exact per-leg capital/margin requirements if payoffMetrics wasn't pre-supplied
    const optionSellLegs = activeSelectedLegs.filter((l) => l.type !== "FUT" && l.action === "SELL");
    const optionSellCount = optionSellLegs.length || 1;
    const optionMarginPool = payoffMetrics.optionMargin ?? payoffMetrics.orderMargin ?? 0;

    let computedFundsNeeded = 0;
    const perLegData = activeSelectedLegs.map((leg, idx) => {
        const entryPrice = leg.price || leg.markPrice || 100;
        const cVal = leg.contractValue || defaultLot;
        const effectiveLots = (leg.lots || 1) * mult;
        const coinQty = computeLegCoinVolume(leg, defaultLot, mult);
        const isBuy = leg.action === "BUY";
        const isFut = leg.type === "FUT";
        const legLev = parseLeverage(leg.leverage, defaultLev);

        const legMargin = isFut
            ? computeFuturesMargin(entryPrice, coinQty, legLev)
            : isBuy
            ? entryPrice * coinQty
            : optionMarginPool > 0
            ? optionMarginPool / optionSellCount
            : computeFuturesMargin(spotPrice || entryPrice, coinQty, legLev);
        computedFundsNeeded += legMargin;

        const fee = computeDeltaTradingFee({
            type: leg.type,
            price: entryPrice,
            spot: spotPrice,
            coinQty,
            coin: selectedCoin,
        });

        const liquidationPrice = isFut || !isBuy
            ? computeFuturesLiquidationPrice({
                  side: leg.action,
                  entryPrice: isFut ? entryPrice : (spotPrice || entryPrice),
                  leverage: legLev,
              })
            : null;

        return {
            leg,
            idx,
            entryPrice,
            cVal,
            effectiveLots,
            coinQty,
            isBuy,
            isFut,
            legLev,
            legMargin,
            fee,
            liquidationPrice,
        };
    });

    const fundsNeeded = payoffMetrics.fundsRequired > 0 ? payoffMetrics.fundsRequired : computedFundsNeeded;
    if (demoBalance < fundsNeeded) {
        return {
            ok: false,
            error: "Insufficient balance to place this order",
            fundsNeeded,
            availableBalance: demoBalance,
        };
    }

    const timestamp = now.toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const dateStr = `${now.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} ${timestamp}`;

    const newPositions = [];
    const newStopOrders = [];
    const newFills = [];
    const newHistory = [];
    const paperTradeEntries = [];

    perLegData.forEach(({ leg, idx, entryPrice, cVal, effectiveLots, coinQty, isBuy, legLev, legMargin, fee, liquidationPrice }) => {
        const posId = `pos-${idSeed}-${idx}`;
        const soId = `SO-${idSeed}-${idx}`;
        const tpId = `TP-${idSeed}-${idx}`;
        const ordId = `ORD-${idSeed}-${idx}`;
        const contractLabel = formatCryptoContractSymbol(selectedCoin, leg);
        const sizeStr = `${effectiveLots} Ctr (${coinQty.toFixed(3)} ${selectedCoin})`;
        const expiry = leg.expiry || expiryLabel;

        const { slText, slPrice, slCondition, tpText, tpPrice, tpCondition } = computeSlTpTrigger({
            leg,
            entryPrice,
            selectedCoin,
            enableStopLoss,
            slType,
            slValue,
            enableTakeProfit,
            tpType,
            tpValue,
            formatMoneyFn,
            formatNumberFn,
        });

        if (enableStopLoss) {
            newStopOrders.push({
                id: soId,
                contract: contractLabel,
                type: "STOP_LOSS",
                condition: slCondition,
                triggerPrice: slPrice,
                orderType: "Market SL",
                status: "ACTIVE",
                createdAt: dateStr,
                posId,
            });
        }

        if (enableTakeProfit) {
            newStopOrders.push({
                id: tpId,
                contract: contractLabel,
                type: "TAKE_PROFIT",
                condition: tpCondition,
                triggerPrice: tpPrice,
                orderType: "Market TP",
                status: "ACTIVE",
                createdAt: dateStr,
                posId,
            });
        }

        newPositions.push({
            id: posId,
            symbol: contractLabel,
            side: leg.action,
            type: leg.type,
            strike: leg.strike,
            expiry,
            lots: effectiveLots,
            contractValue: cVal,
            coinQty,
            coinSymbol: selectedCoin,
            coinIcon: currentCoinConfig.icon || "₿",
            size: sizeStr,
            entryPrice,
            markPrice: entryPrice,
            margin: legMargin,
            leverage: `${legLev}x`,
            liquidationPrice,
            unrealizedPnl: 0.0,
            pnlPct: 0.0,
            roePct: 0.0,
            slTrigger: slText,
            tpTrigger: tpText,
            slAmountUsd: enableStopLoss && slType === "mtm_loss" ? Number(slValue) : null,
            tpAmountUsd: enableTakeProfit && tpType === "mtm_profit" ? Number(tpValue) : null,
            stopOrderId: soId,
            status: "OPEN",
            createdAt: dateStr,
        });

        newFills.push({
            id: `fill-${idSeed}-${idx}`,
            orderId: ordId,
            contract: contractLabel,
            side: leg.action,
            size: sizeStr,
            price: `$${formatNumberFn(entryPrice)}`,
            fee: `$${fee.toFixed(2)}`,
            feeAmount: fee,
            time: dateStr,
            type: "ENTRY",
        });

        newHistory.push({
            id: ordId,
            contract: contractLabel,
            side: leg.action,
            type: "MARKET",
            status: "FILLED",
            price: `$${formatNumberFn(entryPrice)}`,
            time: dateStr,
        });

        paperTradeEntries.push({
            id: idSeed + idx,
            symbol: selectedCoin,
            market: "crypto",
            expiry,
            strategy_name: `${selectedCoin} Strategy (${activeSelectedLegs.length} Legs)`,
            option_type: leg.type === "CALL" ? "CE" : leg.type === "PUT" ? "PE" : "FUT",
            strike: Number(leg.strike),
            side: isBuy ? "long" : "short",
            lots: effectiveLots,
            lot_size: cVal,
            entry_price: entryPrice,
            current_price: entryPrice,
            unrealizedPnl: 0,
            margin_blocked: legMargin,
            leverage: legLev,
            stop_loss_price: slPrice,
            target_price: tpPrice,
            created_at: now.toISOString(),
        });
    });

    const totalFees = perLegData.reduce((s, d) => s + d.fee, 0);

    return {
        ok: true,
        fundsNeeded,
        totalFees,
        nextBalance: Math.max(0, demoBalance - fundsNeeded),
        newPositions,
        newStopOrders,
        newFills,
        newHistory,
        paperTradeEntries,
    };
}

/**
 * Reprices open positions when live chainData ticks (supports CALL, PUT, and FUT).
 * Respects coinSymbol and expiry guards so unrelated chains don't misprice positions.
 */
export function repriceCryptoPositions(prevPositions, chainData) {
    if (!chainData || !prevPositions || prevPositions.length === 0) return prevPositions;

    let hasChanged = false;
    const updated = prevPositions.map((pos) => {
        if (pos.coinSymbol && chainData.underlying && pos.coinSymbol !== chainData.underlying) return pos;

        let currentMark = null;
        if (pos.type === "FUT") {
            const futMark = chainData.futurePrice || chainData.spotPrice;
            if (futMark != null) currentMark = Number(futMark);
        } else {
            if (pos.expiry && chainData.activeExpiry?.label && pos.expiry !== chainData.activeExpiry.label) return pos;
            const row = (chainData.chain || []).find((r) => r.strike === pos.strike);
            if (!row) return pos;
            const optionData = pos.type === "CALL" ? row.call : row.put;
            currentMark = optionData?.markPrice != null ? optionData.markPrice : pos.markPrice;
        }

        if (currentMark == null) return pos;

        const cVal = pos.contractValue || (pos.coinSymbol === "BTC" ? 0.001 : 0.01);
        const volume = pos.coinQty || (pos.lots || 1) * cVal;
        const isBuy = pos.side === "BUY";
        const pnl = computePositionClosePnl({
            side: pos.side,
            entryPrice: pos.entryPrice,
            markPrice: currentMark,
            coinQty: volume,
        });
        const pnlPct = pos.entryPrice > 0
            ? isBuy
                ? ((currentMark - pos.entryPrice) / pos.entryPrice) * 100
                : ((pos.entryPrice - currentMark) / pos.entryPrice) * 100
            : 0;
        const roePct = computePositionRoePct({
            side: pos.side,
            entryPrice: pos.entryPrice,
            markPrice: currentMark,
            coinQty: volume,
            margin: pos.margin,
        });

        if (
            Math.abs(currentMark - pos.markPrice) > 0.0001 ||
            Math.abs(pnl - (pos.unrealizedPnl || 0)) > 0.005
        ) {
            hasChanged = true;
            return {
                ...pos,
                markPrice: currentMark,
                unrealizedPnl: pnl,
                pnlPct,
                roePct,
            };
        }
        return pos;
    });

    return hasChanged ? updated : prevPositions;
}

/**
 * Market-closes an individual position at its current mark price.
 */
export function closeCryptoPosition({
    positions,
    stopOrders = [],
    demoBalance = 0,
    posId,
    formatNumberFn = (v, d = 2) => Number(v).toFixed(d),
    now = new Date(),
    idSeed = Date.now(),
}) {
    const targetPos = (positions || []).find((p) => p.id === posId);
    if (!targetPos) return { ok: false, error: "Position not found" };

    const timestamp = now.toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const dateStr = `${now.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} ${timestamp}`;
    const closeOrderId = `ORD-${idSeed}`;

    const realizedPnl = computePositionClosePnl({
        side: targetPos.side,
        entryPrice: targetPos.entryPrice,
        markPrice: targetPos.markPrice,
        coinQty: targetPos.coinQty || (targetPos.lots || 1) * (targetPos.contractValue || 0.001),
    });

    const closeFee = computeDeltaTradingFee({
        type: targetPos.type,
        price: targetPos.markPrice,
        spot: targetPos.markPrice,
        coinQty: targetPos.coinQty || (targetPos.lots || 1) * (targetPos.contractValue || 0.001),
        coin: targetPos.coinSymbol,
    });

    const nextBalance = Math.max(0, demoBalance + (targetPos.margin || 0) + realizedPnl);

    return {
        ok: true,
        closedPosition: targetPos,
        realizedPnl,
        closeFee,
        nextBalance,
        nextPositions: positions.filter((p) => p.id !== posId),
        nextStopOrders: stopOrders.filter((so) => so.posId !== posId && so.id !== targetPos.stopOrderId),
        fill: {
            id: `fill-${idSeed}`,
            orderId: closeOrderId,
            contract: targetPos.symbol,
            side: targetPos.side === "BUY" ? "SELL" : "BUY",
            size: targetPos.size,
            price: `$${formatNumberFn(targetPos.markPrice)}`,
            fee: `$${closeFee.toFixed(2)}`,
            feeAmount: closeFee,
            time: dateStr,
            type: "MARKET_CLOSE",
        },
        historyEntry: {
            id: closeOrderId,
            contract: targetPos.symbol,
            side: targetPos.side === "BUY" ? "SELL" : "BUY",
            type: "MARKET_CLOSE",
            status: "FILLED",
            price: `$${formatNumberFn(targetPos.markPrice)}`,
            time: dateStr,
        },
    };
}

/**
 * Market-closes all open positions at their current mark prices.
 */
export function closeAllCryptoPositions({
    positions,
    demoBalance = 0,
    formatNumberFn = (v, d = 2) => Number(v).toFixed(d),
    now = new Date(),
    idSeed = Date.now(),
}) {
    if (!positions || positions.length === 0) {
        return { ok: false, error: "No open positions" };
    }

    const timestamp = now.toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const dateStr = `${now.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} ${timestamp}`;

    let totalPnl = 0;
    let totalMarginReleased = 0;
    const newFills = [];
    const newHistory = [];

    positions.forEach((pos, idx) => {
        const qty = pos.coinQty || (pos.lots || 1) * (pos.contractValue || 0.001);
        const pnl = computePositionClosePnl({
            side: pos.side,
            entryPrice: pos.entryPrice,
            markPrice: pos.markPrice,
            coinQty: qty,
        });
        const closeFee = computeDeltaTradingFee({
            type: pos.type,
            price: pos.markPrice,
            spot: pos.markPrice,
            coinQty: qty,
            coin: pos.coinSymbol,
        });
        totalPnl += pnl;
        totalMarginReleased += Number(pos.margin || 0);

        const closeOrderId = `ORD-${idSeed}-${idx}`;
        newFills.push({
            id: `fill-${idSeed}-${idx}`,
            orderId: closeOrderId,
            contract: pos.symbol,
            side: pos.side === "BUY" ? "SELL" : "BUY",
            size: pos.size,
            price: `$${formatNumberFn(pos.markPrice)}`,
            fee: `$${closeFee.toFixed(2)}`,
            feeAmount: closeFee,
            time: dateStr,
            type: "BATCH_CLOSE",
        });
        newHistory.push({
            id: closeOrderId,
            contract: pos.symbol,
            side: pos.side === "BUY" ? "SELL" : "BUY",
            type: "MARKET_CLOSE",
            status: "FILLED",
            price: `$${formatNumberFn(pos.markPrice)}`,
            time: dateStr,
        });
    });

    return {
        ok: true,
        closedCount: positions.length,
        totalPnl,
        totalMarginReleased,
        nextBalance: Math.max(0, demoBalance + totalMarginReleased + totalPnl),
        nextPositions: [],
        nextStopOrders: [],
        newFills,
        newHistory,
    };
}
