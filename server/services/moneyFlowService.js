// server/services/moneyFlowService.js
// Real-time Institutional & Bulk Money Flow analyzer across Nifty 500 stocks.
// Combines live Upstox intraday turnover & VWAP spreads with 5-day NSE Bhavcopy
// daily volume baselines to surface genuine bulk buying/selling pressure (₹ Cr).
const upstoxQuotes = require("./upstoxQuoteService");
const { loadNifty500Universe, load500DailyHistoryMap } = require("./candlestickScannerService");

const CACHE_TTL_MS = 20 * 1000;
let cachedPayload = null;
let cachedAt = 0;
let inflightFlow = null;

function todayIstStr() {
    const istMs = Date.now() + 5.5 * 3600 * 1000;
    return new Date(istMs).toISOString().slice(0, 10);
}

function istDateFromIso(isoStr) {
    if (!isoStr) return null;
    const ms = Date.parse(isoStr);
    if (!Number.isFinite(ms)) return null;
    return new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

async function computeMoneyFlow({ forceRefresh = false } = {}) {
    const universe = await loadNifty500Universe();
    const symbols = universe.map((u) => u.symbol);

    const [barsBySymbol, quotes] = await Promise.all([
        load500DailyHistoryMap(universe, { force: forceRefresh }),
        upstoxQuotes.getQuotesForSymbols(symbols).catch(() => ({})),
    ]);

    const todayStr = todayIstStr();
    const results = [];
    const sectorMap = new Map();

    let totalTurnoverCr = 0;
    let totalBuyFlowCr = 0;
    let totalSellFlowCr = 0;
    let bulkCount = 0;
    let shockCount = 0;
    let latestTradeTime = null;

    for (const stock of universe) {
        const storedBars = barsBySymbol.get(stock.symbol) || [];
        const q = quotes[stock.symbol] || null;
        const quoteDate = istDateFromIso(q?.lastTradeTime);
        if (q?.lastTradeTime && (!latestTradeTime || q.lastTradeTime > latestTradeTime)) {
            latestTradeTime = q.lastTradeTime;
        }

        const latestStored = storedBars[storedBars.length - 1] || null;
        const activeDate = quoteDate || latestStored?.trade_date || todayStr;

        // Baseline average daily volume & turnover from prior trading days
        const priorBars = storedBars.filter((b) => b.trade_date < activeDate);
        const baselineBars = priorBars.length ? priorBars : storedBars.slice(0, Math.max(1, storedBars.length - 1));
        const avgVol = baselineBars.length
            ? baselineBars.reduce((acc, b) => acc + Number(b.volume || 0), 0) / baselineBars.length
            : 0;
        const avgTurnoverCr = baselineBars.length
            ? baselineBars.reduce((acc, b) => acc + (Number(b.volume || 0) * Number(b.close || 0)) / 1e7, 0) / baselineBars.length
            : 0;

        const hasLiveQuote = q && Number(q.price) > 0;
        const price = Number(hasLiveQuote ? q.price : latestStored?.close || 0);
        const open = Number(hasLiveQuote && q.open > 0 ? q.open : latestStored?.open || price);
        const high = Number(hasLiveQuote && q.high > 0 ? q.high : latestStored?.high || price);
        const low = Number(hasLiveQuote && q.low > 0 ? q.low : latestStored?.low || price);
        const prevClose = Number(
            hasLiveQuote && q.close > 0
                ? q.close
                : baselineBars[baselineBars.length - 1]?.close || open
        );
        const volume = Number(hasLiveQuote && q.volume > 0 ? q.volume : latestStored?.volume || 0);
        if (!(price > 0) || !(volume > 0)) continue;

        const avgPrice = Number(hasLiveQuote && q.avgPrice > 0 ? q.avgPrice : (high + low + price) / 3);
        const turnoverCr = Number(((volume * avgPrice) / 1e7).toFixed(2));
        const change = hasLiveQuote && q.change != null ? Number(q.change) : Number((price - prevClose).toFixed(2));
        const pChange =
            hasLiveQuote && q.pChange != null
                ? Number(q.pChange)
                : prevClose > 0
                  ? Number((((price - prevClose) / prevClose) * 100).toFixed(2))
                  : 0;

        const volRatio = avgVol > 0 ? Number((volume / avgVol).toFixed(2)) : 1.0;
        const excessFlowCr = Number(Math.max(0, turnoverCr - avgTurnoverCr).toFixed(2));

        // Chaikin Close Location Value + VWAP price conviction -> directional rupee flow split
        const span = high - low;
        const clv = span > 0 ? ((price - low) - (high - price)) / span : pChange >= 0 ? 0.35 : -0.35;
        const vwapSpreadPct = avgPrice > 0 ? ((price - avgPrice) / avgPrice) * 100 : 0;
        const flowScore = clamp(0.65 * clv + 0.35 * Math.tanh(vwapSpreadPct * 0.9), -1, 1);

        const buyPct = Math.round(clamp((1 + flowScore) * 50, 8, 92));
        const sellPct = 100 - buyPct;
        const buyFlowCr = Number((turnoverCr * (buyPct / 100)).toFixed(2));
        const sellFlowCr = Number((turnoverCr * (sellPct / 100)).toFixed(2));
        const netFlowCr = Number((buyFlowCr - sellFlowCr).toFixed(2));

        const isVolShock = volRatio >= 1.45;
        const isBulk = turnoverCr >= 25 && (volRatio >= 1.2 || excessFlowCr >= 20 || Math.abs(netFlowCr) >= 25);

        let signal = "Balanced";
        if (netFlowCr >= 3 && volRatio >= 1.35) signal = "Bulk Buying";
        else if (netFlowCr > 1) signal = "Net Inflow";
        else if (netFlowCr <= -3 && volRatio >= 1.35) signal = "Bulk Selling";
        else if (netFlowCr < -1) signal = "Net Outflow";

        const bulkScore = Number(
            (Math.abs(netFlowCr) * (0.65 + Math.min(3.5, volRatio) * 0.45) + excessFlowCr * 0.5).toFixed(2)
        );

        if (isBulk) bulkCount++;
        if (isVolShock) shockCount++;
        totalTurnoverCr += turnoverCr;
        totalBuyFlowCr += buyFlowCr;
        totalSellFlowCr += sellFlowCr;

        const secName = stock.sector || "Equities";
        const row = {
            symbol: stock.symbol,
            name: stock.name || stock.symbol,
            sector: secName,
            price: Number(price.toFixed(2)),
            open: Number(open.toFixed(2)),
            high: Number(high.toFixed(2)),
            low: Number(low.toFixed(2)),
            vwap: Number(avgPrice.toFixed(2)),
            change: Number(change.toFixed(2)),
            pChange: Number(pChange.toFixed(2)),
            volume,
            avgVolume: Math.round(avgVol),
            volRatio,
            turnoverCr,
            avgTurnoverCr: Number(avgTurnoverCr.toFixed(2)),
            excessFlowCr,
            buyPct,
            sellPct,
            buyFlowCr,
            sellFlowCr,
            netFlowCr,
            signal,
            isBulk,
            isVolShock,
            bulkScore,
            tradeDate: activeDate,
            lastTradeTime: q?.lastTradeTime || null,
            source: hasLiveQuote ? q.source || "upstox_live" : "bhavcopy",
        };
        results.push(row);

        const secAgg = sectorMap.get(secName) || {
            sector: secName,
            stockCount: 0,
            bulkCount: 0,
            turnoverCr: 0,
            buyFlowCr: 0,
            sellFlowCr: 0,
            netFlowCr: 0,
            topStock: null,
        };
        secAgg.stockCount++;
        if (isBulk) secAgg.bulkCount++;
        secAgg.turnoverCr += turnoverCr;
        secAgg.buyFlowCr += buyFlowCr;
        secAgg.sellFlowCr += sellFlowCr;
        secAgg.netFlowCr += netFlowCr;
        if (!secAgg.topStock || Math.abs(netFlowCr) > Math.abs(secAgg.topStock.netFlowCr)) {
            secAgg.topStock = { symbol: row.symbol, netFlowCr: row.netFlowCr, volRatio: row.volRatio, pChange: row.pChange };
        }
        sectorMap.set(secName, secAgg);
    }

    // Default ranking highlights stocks with genuine bulk institutional money flow
    results.sort((a, b) => b.bulkScore - a.bulkScore);

    const sectors = [...sectorMap.values()]
        .map((s) => ({
            ...s,
            turnoverCr: Number(s.turnoverCr.toFixed(2)),
            buyFlowCr: Number(s.buyFlowCr.toFixed(2)),
            sellFlowCr: Number(s.sellFlowCr.toFixed(2)),
            netFlowCr: Number(s.netFlowCr.toFixed(2)),
        }))
        .sort((a, b) => Math.abs(b.netFlowCr) - Math.abs(a.netFlowCr));

    const topInflow = [...results].sort((a, b) => b.netFlowCr - a.netFlowCr)[0] || null;
    const topOutflow = [...results].sort((a, b) => a.netFlowCr - b.netFlowCr)[0] || null;
    const topSurge = [...results].filter((r) => r.turnoverCr >= 15).sort((a, b) => b.volRatio - a.volRatio)[0] || null;

    return {
        status: "success",
        timestamp: new Date().toISOString(),
        latestQuoteTime: latestTradeTime,
        summary: {
            totalScanned: results.length,
            bulkCount,
            shockCount,
            totalTurnoverCr: Number(totalTurnoverCr.toFixed(2)),
            totalBuyFlowCr: Number(totalBuyFlowCr.toFixed(2)),
            totalSellFlowCr: Number(totalSellFlowCr.toFixed(2)),
            netMarketFlowCr: Number((totalBuyFlowCr - totalSellFlowCr).toFixed(2)),
            topInflow,
            topOutflow,
            topSurge,
        },
        sectors,
        results,
    };
}

async function getMoneyFlow({ forceRefresh = false } = {}) {
    if (!forceRefresh && cachedPayload && Date.now() - cachedAt < CACHE_TTL_MS) {
        return cachedPayload;
    }
    if (!inflightFlow) {
        inflightFlow = computeMoneyFlow({ forceRefresh })
            .then((payload) => {
                cachedPayload = payload;
                cachedAt = Date.now();
                return payload;
            })
            .finally(() => {
                inflightFlow = null;
            });
    }
    return inflightFlow;
}

module.exports = {
    getMoneyFlow,
};
