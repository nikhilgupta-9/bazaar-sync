// Pure, unit-testable math shared by the crypto Strategy Builder's
// Buy/Sell/order/position/leverage flow (client/src/pages/CryptoStrategyBuilder.jsx).
// Reference: Delta Exchange linear crypto options & perpetual futures specs.
// Do money math in plain numbers, round once at the final output.

import { computeMarginDetails } from "./payoff";
import { bsPrice, calculatePOP } from "./blackScholes";

/**
 * Delta Exchange contract specifications by underlying coin.
 * - defaultLot: 1 contract size in coin units (BTC=0.001, ETH=0.01, SOL=0.1, XAUT=0.01)
 * - maxLeverage: maximum supported futures leverage (BTC=200x, ETH=100x, SOL/XAUT=50x)
 * - futuresTakerFeeRate: 0.05% (0.0005) of notional
 * - optionFeeRate: 0.03% (0.0003) of underlying notional, capped at 10% of option premium
 */
export const DELTA_CONTRACT_SPECS = {
    BTC: { defaultLot: 0.001, maxLeverage: 200, futuresTakerFeeRate: 0.0005, optionFeeRate: 0.0003, optionFeePremiumCap: 0.1 },
    ETH: { defaultLot: 0.01, maxLeverage: 100, futuresTakerFeeRate: 0.0005, optionFeeRate: 0.0003, optionFeePremiumCap: 0.1 },
    SOL: { defaultLot: 0.1, maxLeverage: 50, futuresTakerFeeRate: 0.0005, optionFeeRate: 0.0003, optionFeePremiumCap: 0.1 },
    XAUT: { defaultLot: 0.01, maxLeverage: 50, futuresTakerFeeRate: 0.0005, optionFeeRate: 0.0003, optionFeePremiumCap: 0.1 },
};

/**
 * Delta Exchange DDMMYY expiry code format (e.g. "11 Nov 26" -> "111126").
 * @param {string|{ label?: string, raw?: string }} exp
 * @returns {string}
 */
export function getDeltaExpiryCode(exp) {
    if (!exp) return "111126";
    const str = typeof exp === "string" ? exp : exp.label || exp.raw || "";
    if (/^\d{6}$/.test(str)) return str;
    const months = {
        jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
        jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
    };
    const parts = str.trim().split(/\s+/);
    if (parts.length >= 3) {
        const dd = parts[0].padStart(2, "0");
        const mm = months[parts[1].toLowerCase()] || "11";
        const yy = parts[2].slice(-2);
        return `${dd}${mm}${yy}`;
    }
    const parsed = new Date(str);
    if (!isNaN(parsed.getTime())) {
        const dd = String(parsed.getUTCDate()).padStart(2, "0");
        const mm = String(parsed.getUTCMonth() + 1).padStart(2, "0");
        const yy = String(parsed.getUTCFullYear()).slice(-2);
        return `${dd}${mm}${yy}`;
    }
    return str;
}

/**
 * Delta-Exchange-style coin volume for a leg: contracts (lots) * per-contract
 * coin size, scaled by the page's global multiplier (1x/2x/.../50x quantity
 * multiplier, distinct from leverage).
 * @param {{ lots?: number, contractValue?: number }} leg
 * @param {number} fallbackContractValue - default lot size for the selected coin
 * @param {number} globalMultiplier
 * @returns {number}
 */
export function computeLegCoinVolume(leg, fallbackContractValue, globalMultiplier = 1) {
    const cVal = leg?.contractValue || fallbackContractValue || 0.001;
    const lots = leg?.lots || 1;
    const mult = globalMultiplier > 0 ? globalMultiplier : 1;
    return lots * cVal * mult;
}

/**
 * Linear perpetual/futures P&L at a given reference price (spot at expiry,
 * a scrubbed target price, or live mark) — Delta Exchange's futures contracts
 * are linear (not inverse), so P&L = (exit - entry) * coinVolume for a long,
 * and the mirror for a short.
 * @param {{ action: "BUY"|"SELL", price?: number, markPrice?: number }} leg
 * @param {number} coinVolume
 * @param {number} refPrice - the price P&L is evaluated at
 * @returns {number}
 */
export function computeFuturesLegPnl(leg, coinVolume, refPrice) {
    const entryPrice = leg?.price || leg?.markPrice || 100;
    const isBuy = leg?.action === "BUY";
    return isBuy ? (refPrice - entryPrice) * coinVolume : (entryPrice - refPrice) * coinVolume;
}

/**
 * Option leg P&L from intrinsic value at a given reference price (used for
 * the expiry payoff curve and the "at target price" preview — NOT the live
 * Black-Scholes mark, which is computed separately via blackScholes.js).
 * @param {{ action: "BUY"|"SELL", type: "CALL"|"PUT", strike: number, price?: number, markPrice?: number }} leg
 * @param {number} coinVolume
 * @param {number} refPrice
 * @returns {number}
 */
export function computeOptionIntrinsicPnl(leg, coinVolume, refPrice) {
    const premium = leg?.price || leg?.markPrice || 100;
    const isBuy = leg?.action === "BUY";
    const isCall = leg?.type === "CALL";
    const intrinsic = isCall ? Math.max(0, refPrice - leg.strike) : Math.max(0, leg.strike - refPrice);
    return isBuy ? (intrinsic - premium) * coinVolume : (premium - intrinsic) * coinVolume;
}

/**
 * Dispatches to the futures or option P&L formula based on leg.type.
 */
export function computeLegPnlAtPrice(leg, coinVolume, refPrice) {
    return leg?.type === "FUT"
        ? computeFuturesLegPnl(leg, coinVolume, refPrice)
        : computeOptionIntrinsicPnl(leg, coinVolume, refPrice);
}

/**
 * Delta-Exchange-style leverage margin for a futures leg: notional / leverage.
 * Options margin is handled separately by utils/payoff.js's computeMarginDetails
 * (SPAN+Exposure-derived) — this is only the linear-futures case.
 * @param {number} spot
 * @param {number} coinVolume
 * @param {number} leverage - e.g. 1, 2, 50 (never 0)
 * @returns {number}
 */
export function computeFuturesMargin(spot, coinVolume, leverage) {
    const lev = leverage > 0 ? leverage : 1;
    const notional = spot * coinVolume;
    return notional / lev;
}

/**
 * Parses a leverage badge string like "50x"/"100x" into a plain number,
 * never 0 (0 leverage would divide-by-zero every margin calc downstream).
 * @param {string|number|undefined} leverageStr
 * @param {number} fallback
 */
export function parseLeverage(leverageStr, fallback = 20) {
    if (typeof leverageStr === "number" && leverageStr > 0) return leverageStr;
    const parsed = parseInt(leverageStr, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Delta Exchange linear-contract liquidation price estimate.
 * Long:  entry * (1 - 1/leverage + mmr)
 * Short: entry * (1 + 1/leverage - mmr)
 * Returns null for BUY options (max loss is capped at premium paid).
 */
export function computeFuturesLiquidationPrice({
    side = "BUY",
    entryPrice,
    leverage = 50,
    maintenanceMarginRate = 0.005,
}) {
    if (!entryPrice || entryPrice <= 0) return null;
    const lev = parseLeverage(leverage, 1);
    const mmr = Math.max(0, maintenanceMarginRate);
    if (lev <= 1) {
        return side === "BUY" ? Math.max(0, entryPrice * mmr) : entryPrice * (2 - mmr);
    }
    if (side === "BUY") {
        return Math.max(0, entryPrice * (1 - 1 / lev + mmr));
    }
    return entryPrice * (1 + 1 / lev - mmr);
}

/**
 * Delta Exchange trading fee calculation:
 * - Futures: 0.05% of notional (entryPrice * coinQty)
 * - Options: min(0.03% of underlying spot notional, 10% of option premium value)
 */
export function computeDeltaTradingFee({ type = "CALL", price = 0, spot = 0, coinQty = 0, coin = "BTC" }) {
    const specs = DELTA_CONTRACT_SPECS[String(coin || "BTC").toUpperCase()] || DELTA_CONTRACT_SPECS.BTC;
    const qty = Math.max(0, Number(coinQty) || 0);
    const px = Math.max(0, Number(price) || 0);
    if (qty === 0 || px === 0) return 0;

    if (type === "FUT") {
        return px * qty * specs.futuresTakerFeeRate;
    }
    const refSpot = spot > 0 ? spot : px;
    const underlyingFee = refSpot * qty * specs.optionFeeRate;
    const premiumCap = px * qty * specs.optionFeePremiumCap;
    return Math.min(underlyingFee, premiumCap);
}

/**
 * Builds the persisted leg object for a Buy/Sell click (handleAddLeg's core
 * shape), minus the random id — pass idGen for a deterministic id in tests,
 * omit it in the component to keep using Date.now()+Math.random().
 */
export function buildLegFromOption(option, action, priceSource, currentCoinConfig, selectedCoin, expiryLabel, idGen) {
    const act = (action || "BUY").toUpperCase();
    const contractVal = option?.contractValue || currentCoinConfig?.defaultLot || 0.001;

    let legPrice = option?.markPrice && option.markPrice > 0 ? option.markPrice : (option?.bidPrice || option?.askPrice || 100);
    if (priceSource === "BID" && option?.bidPrice > 0) legPrice = option.bidPrice;
    else if (priceSource === "ASK" && option?.askPrice > 0) legPrice = option.askPrice;

    return {
        id: idGen ? idGen() : `leg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        symbol: option?.symbol || `${option?.contractType === "call" ? "C" : "P"}-${selectedCoin}-${option?.strike}`,
        action: act,
        type: option?.contractType?.toUpperCase() || (option?.symbol?.startsWith("C") ? "CALL" : "PUT"),
        strike: option?.strike,
        expiry: expiryLabel,
        lots: 1,
        contractValue: contractVal,
        price: legPrice,
        markPrice: option?.markPrice || legPrice,
        bidPrice: option?.bidPrice || 0,
        askPrice: option?.askPrice || 0,
        priceSource: (priceSource || "MARK").toUpperCase(),
        iv: option?.markIv || 22.0,
        delta: option?.delta != null ? Number(option.delta) : (option?.contractType === "call" ? 0.5 : -0.5),
        gamma: option?.gamma != null ? Number(option.gamma) : 0.0002,
        theta: option?.theta != null ? Number(option.theta) : -1.5,
        vega: option?.vega != null ? Number(option.vega) : 3.0,
        leverage: currentCoinConfig?.leverage || "100x",
        selected: true,
        slPct: act === "BUY" ? 25 : null,
        tpPct: act === "BUY" ? 50 : null,
    };
}

/**
 * Builds a Delta Exchange linear perpetual future leg (BTC-PERPETUAL, ETH-PERPETUAL, etc.).
 */
export function buildFutureLeg({
    action = "BUY",
    price = 85000,
    symbol,
    selectedCoin = "BTC",
    currentCoinConfig,
    leverage,
    idGen,
}) {
    const act = (action || "BUY").toUpperCase();
    const specs = DELTA_CONTRACT_SPECS[selectedCoin] || DELTA_CONTRACT_SPECS.BTC;
    const cVal = currentCoinConfig?.defaultLot || specs.defaultLot;
    const futPrice = Number(price) || 85000;
    const levStr = leverage || currentCoinConfig?.leverage || `${specs.maxLeverage}x`;

    return {
        id: idGen ? idGen() : `leg-fut-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        symbol: symbol || `${selectedCoin}-PERPETUAL`,
        action: act,
        type: "FUT",
        strike: futPrice,
        expiry: "PERP",
        expiryDate: null,
        lots: 1,
        contractValue: cVal,
        price: futPrice,
        markPrice: futPrice,
        bidPrice: futPrice,
        askPrice: futPrice,
        priceSource: "MARK",
        iv: 0,
        delta: act === "BUY" ? 1.0 : -1.0,
        gamma: 0,
        theta: 0,
        vega: 0,
        leverage: typeof levStr === "number" ? `${levStr}x` : levStr,
        selected: true,
        slPct: act === "BUY" ? 10 : null,
        tpPct: act === "BUY" ? 20 : null,
    };
}

/**
 * Pure reducer for handleAddLeg:
 * - If strike + contractType already exists with same action -> increments lots + 1
 * - If strike + contractType already exists with opposite action -> flips action & syncs SL/TP
 * - Otherwise appends a newly built option leg
 */
export function addOrMergeOptionLeg(prevLegs, option, action, priceSource, currentCoinConfig, selectedCoin, expiryLabel, idGen) {
    if (!option) return prevLegs;
    const act = (action || "BUY").toUpperCase();
    const optType = (option.contractType || "").toLowerCase();
    const existingIdx = prevLegs.findIndex(
        (l) => l.strike === option.strike && l.type?.toLowerCase() === optType
    );

    if (existingIdx !== -1) {
        return prevLegs.map((l, i) => {
            if (i !== existingIdx) return l;
            if (l.action === act) {
                return { ...l, lots: (l.lots || 1) + 1, selected: true };
            }
            return {
                ...l,
                action: act,
                selected: true,
                slPct: act === "BUY" ? (l.slPct ?? 25) : null,
                tpPct: act === "BUY" ? (l.tpPct ?? 50) : null,
            };
        });
    }

    const newLeg = buildLegFromOption(option, act, priceSource, currentCoinConfig, selectedCoin, expiryLabel, idGen);
    return [...prevLegs, newLeg];
}

export function updateLegActionInList(prevLegs, id, newAction) {
    const act = (newAction || "BUY").toUpperCase();
    return prevLegs.map((l) =>
        l.id === id
            ? {
                  ...l,
                  action: act,
                  delta: l.type === "FUT" ? (act === "BUY" ? 1.0 : -1.0) : l.delta,
                  slPct: act === "BUY" ? (l.slPct ?? 25) : null,
                  tpPct: act === "BUY" ? (l.tpPct ?? 50) : null,
              }
            : l
    );
}

export function updateLegPriceSourceInList(prevLegs, id, source) {
    const s = (source || "MARK").toUpperCase();
    return prevLegs.map((l) => {
        if (l.id !== id) return l;
        let p = l.markPrice;
        if (s === "BID" && l.bidPrice > 0) p = l.bidPrice;
        else if (s === "ASK" && l.askPrice > 0) p = l.askPrice;
        return { ...l, priceSource: s, price: p };
    });
}

export function updateLegLotsInList(prevLegs, id, deltaOrExact, isExact = false) {
    return prevLegs.map((l) => {
        if (l.id !== id) return l;
        const nextLots = isExact
            ? Math.max(1, Math.round(Number(deltaOrExact)) || 1)
            : Math.max(1, (l.lots || 1) + deltaOrExact);
        return { ...l, lots: nextLots };
    });
}

export function setLegCoinQtyInList(prevLegs, id, coinQty, fallbackContractValue = 0.001) {
    return prevLegs.map((l) => {
        if (l.id !== id) return l;
        const cVal = l.contractValue || fallbackContractValue || 0.001;
        const computedLots = Math.max(1, Math.round(Number(coinQty) / cVal));
        return { ...l, lots: computedLots };
    });
}

/**
 * Auto-detects multi-leg crypto option/futures strategy name (Delta Exchange parity).
 */
export function detectCryptoStrategyName(strategyLegs) {
    if (!strategyLegs || strategyLegs.length === 0) return "Custom Strategy";
    const active = strategyLegs.filter((l) => l.selected);
    if (active.length === 0) return "No Legs Selected";
    if (active.length === 1) {
        const leg = active[0];
        if (leg.type === "FUT") return `${leg.action === "BUY" ? "Long" : "Short"} Future`;
        return `${leg.action === "BUY" ? "Long" : "Short"} ${leg.type === "CALL" ? "Call" : "Put"}`;
    }
    if (active.length === 2) {
        const [l1, l2] = active;
        if (l1.type === "FUT" || l2.type === "FUT") {
            const fut = l1.type === "FUT" ? l1 : l2;
            const opt = l1.type === "FUT" ? l2 : l1;
            if (fut.action === "BUY" && opt.action === "SELL" && opt.type === "CALL") return "Covered Call";
            if (fut.action === "BUY" && opt.action === "BUY" && opt.type === "PUT") return "Protective Put";
            if (fut.action === "SELL" && opt.action === "SELL" && opt.type === "PUT") return "Covered Put";
            return "Futures Hedge";
        }
        if (l1.strike === l2.strike && ((l1.type === "CALL" && l2.type === "PUT") || (l1.type === "PUT" && l2.type === "CALL"))) {
            if (l1.action === "BUY" && l2.action === "BUY") return "Long Straddle";
            if (l1.action === "SELL" && l2.action === "SELL") return "Short Straddle";
        }
        if ((l1.type === "CALL" && l2.type === "PUT") || (l1.type === "PUT" && l2.type === "CALL")) {
            if (l1.action === "BUY" && l2.action === "BUY") return "Long Strangle";
            if (l1.action === "SELL" && l2.action === "SELL") return "Short Strangle";
        }
        if (l1.type === "CALL" && l2.type === "CALL") {
            const buyLeg = l1.action === "BUY" ? l1 : l2;
            const sellLeg = l1.action === "SELL" ? l1 : l2;
            if (buyLeg.strike < sellLeg.strike) return "Bull Call Spread";
            if (buyLeg.strike > sellLeg.strike) return "Bear Call Spread";
        }
        if (l1.type === "PUT" && l2.type === "PUT") {
            const buyLeg = l1.action === "BUY" ? l1 : l2;
            const sellLeg = l1.action === "SELL" ? l1 : l2;
            if (buyLeg.strike > sellLeg.strike) return "Bear Put Spread";
            if (buyLeg.strike < sellLeg.strike) return "Bull Put Spread";
        }
    }
    if (active.length === 4) {
        const calls = active.filter((l) => l.type === "CALL");
        const puts = active.filter((l) => l.type === "PUT");
        if (calls.length === 2 && puts.length === 2) {
            const strikes = [...new Set(active.map((l) => l.strike))];
            if (strikes.length === 3) return "Iron Butterfly";
            if (strikes.length === 4) return "Iron Condor";
        }
    }
    return "Custom Strategy";
}

/**
 * Portfolio margin across mixed Crypto Options + Perpetual Futures legs.
 * - Options go through computeMarginDetails (long options: 0 margin, premium debit only;
 *   short options: notional / leverage, hedged spreads capped at spread width).
 * - Futures (BUY or SELL) use Delta Exchange linear initial margin: (price * coinVolume) / leverage.
 */
export function computeCryptoPortfolioMargin(
    activeLegs,
    spot,
    selectedCoin = "BTC",
    currentCoinConfig = { defaultLot: 0.001, leverage: "200x" },
    globalMultiplier = 1,
    leverageOverride = null
) {
    if (!activeLegs || activeLegs.length === 0 || !spot) {
        return {
            orderMargin: 0,
            fundsRequired: 0,
            marginBenefit: 0,
            nakedMargin: 0,
            netPremium: 0,
            premiumPaid: 0,
            premiumReceived: 0,
            isHedged: false,
            futuresMargin: 0,
            optionMargin: 0,
        };
    }

    const defaultLot = currentCoinConfig?.defaultLot || DELTA_CONTRACT_SPECS[selectedCoin]?.defaultLot || 0.001;
    const defaultLev = parseLeverage(leverageOverride ?? currentCoinConfig?.leverage, 20);

    const futLegs = activeLegs.filter((l) => l.type === "FUT");
    const optLegs = activeLegs.filter((l) => l.type !== "FUT");

    let futuresMargin = 0;
    futLegs.forEach((leg) => {
        const coinVolume = computeLegCoinVolume(leg, defaultLot, globalMultiplier);
        const legLev = parseLeverage(leverageOverride ?? leg.leverage, defaultLev);
        const refPrice = leg.price || leg.markPrice || spot;
        futuresMargin += computeFuturesMargin(refPrice, coinVolume, legLev);
    });

    const mappedOptionLegs = optLegs.map((leg) => {
        const cVal = leg.contractValue || defaultLot;
        return {
            type: leg.type === "CALL" ? "CE" : "PE",
            action: leg.action?.toLowerCase() === "buy" ? "buy" : "sell",
            strike: Number(leg.strike),
            lotSize: cVal,
            qty: (leg.lots || 1) * (globalMultiplier > 0 ? globalMultiplier : 1),
            premium: Number(leg.price || leg.markPrice || 0),
            expiry: leg.expiry,
        };
    });

    const optMarginInfo = computeMarginDetails(mappedOptionLegs, spot, selectedCoin, {
        isCrypto: true,
        leverage: defaultLev,
    });

    const r = (v) => Math.round(v * 10000) / 10000;
    const orderMargin = r(optMarginInfo.estMargin + futuresMargin);
    const fundsRequired = r(optMarginInfo.fundsRequired + futuresMargin);
    const nakedMargin = r(optMarginInfo.nakedMargin + futuresMargin);

    return {
        orderMargin,
        fundsRequired,
        marginBenefit: optMarginInfo.marginBenefit,
        nakedMargin,
        netPremium: optMarginInfo.netPremium,
        premiumPaid: optMarginInfo.premiumPaid,
        premiumReceived: optMarginInfo.premiumReceived,
        isHedged: optMarginInfo.isHedged,
        futuresMargin: r(futuresMargin),
        optionMargin: optMarginInfo.estMargin,
    };
}

/**
 * Portfolio Greeks across active legs (Delta, Gamma, Theta, Vega).
 */
export function computeCryptoPortfolioGreeks(activeLegs, fallbackContractValue = 0.001, globalMultiplier = 1) {
    let delta = 0;
    let gamma = 0;
    let theta = 0;
    let vega = 0;

    (activeLegs || []).forEach((leg) => {
        const volume = computeLegCoinVolume(leg, fallbackContractValue, globalMultiplier);
        const direction = leg.action === "BUY" ? 1 : -1;
        const isFut = leg.type === "FUT";
        const d = isFut ? 1.0 : (leg.delta != null ? Number(leg.delta) : (leg.type === "CALL" ? 0.5 : -0.5));
        const g = isFut ? 0 : (leg.gamma != null ? Number(leg.gamma) : 0.0002);
        const t = isFut ? 0 : (leg.theta != null ? Number(leg.theta) : -1.5);
        const v = isFut ? 0 : (leg.vega != null ? Number(leg.vega) : 3.0);

        delta += direction * d * volume;
        gamma += direction * g * volume;
        theta += direction * t * volume;
        vega += direction * v * volume;
    });

    return { delta, gamma, theta, vega };
}

/**
 * Full Payoff & Risk Summary engine for CryptoStrategyBuilder.
 */
export function computeCryptoStrategyPayoff({
    activeLegs,
    spot = 83025,
    globalMultiplier = 1,
    targetDaysAhead = 0,
    targetIvShift = 0,
    currentCoinConfig = { defaultLot: 0.001, leverage: "200x" },
    selectedCoin = "BTC",
    chainRows = [],
    leverageOverride = null,
}) {
    if (!activeLegs || activeLegs.length === 0) {
        return {
            maxProfit: 0,
            maxLoss: 0,
            rewardRisk: 0,
            breakevens: [],
            pop: null,
            isMaxProfitUnlimited: false,
            isMaxLossUnlimited: false,
            orderMargin: 0,
            fundsRequired: 0,
            marginBenefit: 0,
            nakedMargin: 0,
            totalNetPremium: 0,
            isHedged: false,
            futuresMargin: 0,
            optionMargin: 0,
            spotExpiryPnl: 0,
            spotTargetPnl: 0,
            totalNotionalUsd: 0,
            totalCoins: 0,
            chartData: [],
        };
    }

    const defaultLot = currentCoinConfig?.defaultLot || 0.001;
    const minPrice = spot * 0.75;
    const maxPrice = spot * 1.25;
    const steps = 100;
    const priceStep = (maxPrice - minPrice) / steps;

    const chartData = [];
    let maxP = -Infinity;
    let minP = Infinity;
    const breakevens = [];
    let prevPnl = null;
    let netFutVol = 0;
    let netCallVol = 0;
    let netPutVol = 0;
    let totalIvSum = 0;

    activeLegs.forEach((leg) => {
        const vol = computeLegCoinVolume(leg, defaultLot, globalMultiplier);
        const dir = leg.action === "BUY" ? 1 : -1;
        if (leg.type === "FUT") netFutVol += dir * vol;
        else if (leg.type === "CALL") netCallVol += dir * vol;
        else netPutVol += dir * vol;
        totalIvSum += leg.iv || 22;
    });

    const isMaxProfitUnlimited = netFutVol > 0.0001 || netCallVol > 0.0001 || netPutVol > 0.0001;
    const isMaxLossUnlimited = netFutVol < -0.0001 || netCallVol < -0.0001 || netPutVol < -0.0001;
    const tYearsTarget = Math.max(0.002, (1 - targetDaysAhead / 30) * (3 / 365));

    for (let p = minPrice; p <= maxPrice; p += priceStep) {
        let expiryPnl = 0;
        let targetPnl = 0;

        activeLegs.forEach((leg) => {
            const coinVolume = computeLegCoinVolume(leg, defaultLot, globalMultiplier);
            if (leg.type === "FUT") {
                const futPnl = computeFuturesLegPnl(leg, coinVolume, p);
                expiryPnl += futPnl;
                targetPnl += futPnl;
            } else {
                expiryPnl += computeOptionIntrinsicPnl(leg, coinVolume, p);
                const effectiveVol = Math.max(0.05, ((leg.iv || 22) + targetIvShift) / 100);
                const bsTheoretical = bsPrice({
                    spot: p,
                    strike: leg.strike,
                    t: tYearsTarget,
                    vol: effectiveVol,
                    right: leg.type === "CALL" ? "CE" : "PE",
                });
                const premium = leg.price || leg.markPrice || 100;
                const isBuy = leg.action === "BUY";
                targetPnl += isBuy ? (bsTheoretical - premium) * coinVolume : (premium - bsTheoretical) * coinVolume;
            }
        });

        if (expiryPnl > maxP) maxP = expiryPnl;
        if (expiryPnl < minP) minP = expiryPnl;

        if (prevPnl !== null && ((prevPnl < 0 && expiryPnl >= 0) || (prevPnl > 0 && expiryPnl <= 0))) {
            const zeroP = p - priceStep + (-prevPnl / (expiryPnl - prevPnl)) * priceStep;
            breakevens.push(Math.round(zeroP));
        }
        prevPnl = expiryPnl;

        const chainRow = (chainRows || []).find((r) => Math.abs(r.strike - p) < priceStep * 0.55);
        const callOi = chainRow?.call?.oiValueUsd || (chainRow?.call?.oi ? chainRow.call.oi * spot : 0);
        const putOi = chainRow?.put?.oiValueUsd || (chainRow?.put?.oi ? chainRow.put.oi * spot : 0);

        chartData.push({
            price: Math.round(p),
            expiryPnl: parseFloat(expiryPnl.toFixed(2)),
            targetPnl: parseFloat(targetPnl.toFixed(2)),
            profitArea: expiryPnl >= 0 ? parseFloat(expiryPnl.toFixed(2)) : 0,
            lossArea: expiryPnl < 0 ? parseFloat(expiryPnl.toFixed(2)) : 0,
            callOi: callOi > 0 ? parseFloat(callOi.toFixed(0)) : null,
            putOi: putOi > 0 ? parseFloat(putOi.toFixed(0)) : null,
        });
    }

    const maxLossAbs = minP < 0 ? Math.abs(minP) : 0;
    const rewardRisk = isMaxProfitUnlimited
        ? "Unlimited"
        : isMaxLossUnlimited
        ? "N/A"
        : maxLossAbs > 0
        ? (maxP / maxLossAbs).toFixed(2)
        : "Unlimited";

    const avgIv = totalIvSum / Math.max(1, activeLegs.length) / 100;
    const pop = calculatePOP({ chartData, spot, tYears: Math.max(1 / 365, 3 / 365), avgIv });

    const marginInfo = computeCryptoPortfolioMargin(
        activeLegs,
        spot,
        selectedCoin,
        currentCoinConfig,
        globalMultiplier,
        leverageOverride
    );

    let totalNotionalUsd = 0;
    let totalCoins = 0;
    let spotExpiryPnl = 0;
    let spotTargetPnl = 0;

    activeLegs.forEach((leg) => {
        const coinVolume = computeLegCoinVolume(leg, defaultLot, globalMultiplier);
        totalCoins += coinVolume;
        totalNotionalUsd += spot * coinVolume;

        if (leg.type === "FUT") {
            const futPnl = computeFuturesLegPnl(leg, coinVolume, spot);
            spotExpiryPnl += futPnl;
            spotTargetPnl += futPnl;
        } else {
            spotExpiryPnl += computeOptionIntrinsicPnl(leg, coinVolume, spot);
            const effectiveVol = Math.max(0.05, ((leg.iv || 22) + targetIvShift) / 100);
            const bsTheoretical = bsPrice({
                spot,
                strike: leg.strike,
                t: tYearsTarget,
                vol: effectiveVol,
                right: leg.type === "CALL" ? "CE" : "PE",
            });
            const premium = leg.price || leg.markPrice || 100;
            const isBuy = leg.action === "BUY";
            spotTargetPnl += isBuy ? (bsTheoretical - premium) * coinVolume : (premium - bsTheoretical) * coinVolume;
        }
    });

    return {
        maxProfit: maxP > 0 ? maxP : 0,
        maxLoss: minP < 0 ? minP : 0,
        rewardRisk,
        breakevens,
        pop,
        isMaxProfitUnlimited,
        isMaxLossUnlimited,
        orderMargin: marginInfo.orderMargin,
        fundsRequired: marginInfo.fundsRequired,
        marginBenefit: marginInfo.marginBenefit,
        nakedMargin: marginInfo.nakedMargin,
        totalNetPremium: marginInfo.netPremium,
        isHedged: marginInfo.isHedged,
        futuresMargin: marginInfo.futuresMargin,
        optionMargin: marginInfo.optionMargin,
        spotExpiryPnl: parseFloat(spotExpiryPnl.toFixed(2)),
        spotTargetPnl: parseFloat(spotTargetPnl.toFixed(2)),
        totalNotionalUsd,
        totalCoins,
        chartData,
    };
}

/**
 * Realized P&L when a position is closed at its current mark price —
 * Delta Exchange settles a close at mark, mirroring computeFuturesLegPnl/
 * computeOptionIntrinsicPnl's BUY/SELL direction convention but against
 * markPrice rather than a scrubbed reference price.
 * @param {{ side: "BUY"|"SELL", entryPrice: number, markPrice: number, coinQty: number }} position
 */
export function computePositionClosePnl(position) {
    const { side, entryPrice, markPrice, coinQty } = position || {};
    const isBuy = side === "BUY";
    return isBuy ? (markPrice - entryPrice) * coinQty : (entryPrice - markPrice) * coinQty;
}

/**
 * Delta Exchange ROE % = unrealizedPnl / initialMarginOrCost * 100.
 * At 50x leverage, a +1% underlying move yields +50% ROE.
 */
export function computePositionRoePct({ side, entryPrice, markPrice, coinQty, margin }) {
    const pnl = computePositionClosePnl({ side, entryPrice, markPrice, coinQty });
    const denom = margin > 0 ? margin : entryPrice * coinQty;
    if (!denom || denom <= 0) return 0;
    return (pnl / denom) * 100;
}
