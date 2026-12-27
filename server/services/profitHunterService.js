// services/profitHunterService.js — Profit Hunter (25 Sectors matching SectorPerformance) PDH / PDL / PWH / PWL / PMH / PML Scanner
// Fetches real Upstox live quotes + 90-day historical daily candles for all 25 sectoral/benchmark indices
// and supports interactive 15m / 1h / 1d SMC Pro v3 chart payloads for any sector.

const upstoxQuotes = require("./upstoxQuoteService");
const upstoxHistorical = require("./upstoxHistorical");
const upstoxInstruments = require("./upstoxInstrumentMaster");
const {
    parseTimeframeSpec,
    computeMultiTimeframeLevels,
    aggregateOhlcvCandles,
    computeSmcProOverlays,
} = require("../utils/smcProMath");

const SECTOR_CATALOG = [
    { id: "NIFTY_50", label: "NIFTY 50", shortName: "NIFTY", category: "Broad Market", metadataSectors: ["Indices"] },
    { id: "NIFTY_BANK", label: "NIFTY BANK", shortName: "BANKNIFTY", category: "Banking & Financials", metadataSectors: ["Banking & Finance"] },
    { id: "SENSEX", label: "SENSEX", shortName: "SENSEX", category: "Broad Market", metadataSectors: ["Indices"] },
    { id: "NIFTY_FINANCIAL_SERVICES", label: "NIFTY FIN SERVICE", quoteKey: "NIFTY FINANCIAL SERVICES", aliases: ["NIFTY_FIN_SERVICE", "FINNIFTY"], shortName: "FINNIFTY", category: "Banking & Financials", metadataSectors: ["Banking & Finance"] },
    { id: "NIFTY_MIDCAP", label: "NIFTY MIDCAP 100", aliases: ["NIFTY_MIDCAP_100", "MIDCAP"], shortName: "MIDCAP", category: "Broad Market", metadataSectors: ["Indices"] },
    { id: "NIFTY_IT", label: "NIFTY IT", shortName: "IT", category: "Technology", metadataSectors: ["Information Technology"] },
    { id: "NIFTY_PVT_BANK", label: "NIFTY PVT BANK", shortName: "PVT BANK", category: "Banking & Financials", metadataSectors: ["Banking & Finance"] },
    { id: "NIFTY_PSU_BANK", label: "NIFTY PSU BANK", shortName: "PSU BANK", category: "Banking & Financials", metadataSectors: ["Banking & Finance"] },
    { id: "NIFTY_AUTO", label: "NIFTY AUTO", shortName: "AUTO", category: "Automobiles", metadataSectors: ["Automobile"] },
    { id: "NIFTY_PHARMA", label: "NIFTY PHARMA", shortName: "PHARMA", category: "Healthcare", metadataSectors: ["Pharma & Healthcare"] },
    { id: "NIFTY_HEALTHCARE", label: "NIFTY HEALTHCARE", shortName: "HEALTHCARE", category: "Healthcare", metadataSectors: ["Pharma & Healthcare"] },
    { id: "NIFTY_FMCG", label: "NIFTY FMCG", shortName: "FMCG", category: "Consumer Goods", metadataSectors: ["Consumer Goods & FMCG"] },
    { id: "NIFTY_CONSR_DURBL", label: "NIFTY CONSR DURBL", shortName: "CONSR DURBL", category: "Consumer Goods", metadataSectors: ["Consumer Goods & FMCG"] },
    { id: "NIFTY_CONSUMPTION", label: "NIFTY CONSUMPTION", shortName: "CONSUMPTION", category: "Consumer Goods", metadataSectors: ["Consumer Goods & FMCG"] },
    { id: "NIFTY_ENERGY", label: "NIFTY ENERGY", shortName: "ENERGY", category: "Energy & Utilities", metadataSectors: ["Energy & Petrochemicals"] },
    { id: "NIFTY_OIL_GAS", label: "NIFTY OIL & GAS", shortName: "OIL & GAS", category: "Energy & Utilities", metadataSectors: ["Energy & Petrochemicals"] },
    { id: "NIFTY_METAL", label: "NIFTY METAL", shortName: "METAL", category: "Commodities & Metals", metadataSectors: ["Metals & Mining"] },
    { id: "NIFTY_COMMODITIES", label: "NIFTY COMMODITIES", shortName: "COMMODITIES", category: "Commodities & Metals", metadataSectors: ["Metals & Mining", "Energy & Petrochemicals"] },
    { id: "NIFTY_CHEMICALS", label: "NIFTY CHEMICALS", shortName: "CHEMICALS", category: "Commodities & Metals", metadataSectors: ["Chemicals & Materials"] },
    { id: "NIFTY_REALTY", label: "NIFTY REALTY", shortName: "REALTY", category: "Infrastructure & Realty", metadataSectors: ["Infrastructure & Industrial"] },
    { id: "NIFTY_INFRA", label: "NIFTY INFRA", shortName: "INFRA", category: "Infrastructure & Realty", metadataSectors: ["Infrastructure & Industrial"] },
    { id: "NIFTY_MEDIA", label: "NIFTY MEDIA", shortName: "MEDIA", category: "Media & Ent", categoryAliases: [], metadataSectors: ["Telecom & Media"] },
    { id: "NIFTY_DEFENCE", label: "NIFTY DEFENCE", shortName: "DEFENCE", category: "Industrials & Defence", metadataSectors: ["Infrastructure & Industrial"] },
    { id: "NIFTY_CAPITAL_MRKT", label: "NIFTY CAPITAL MRKT", aliases: ["NIFTY_CAPITAL_MKT"], shortName: "CAPITAL MRKT", category: "Banking & Financials", metadataSectors: ["Banking & Finance"] },
    { id: "NIFTY_SERVICES", label: "NIFTY SERVICES", aliases: ["NIFTY_SERV_SECTOR"], shortName: "SERVICES", category: "Services", metadataSectors: ["Banking & Finance", "Information Technology"] },
];

// Curated NSE/BSE constituents matching SectorPerformance / RRG drilldowns
const SECTOR_STOCKS = {
    NIFTY_50: ["RELIANCE", "HDFCBANK", "ICICIBANK", "INFY", "TCS", "ITC", "LT", "BHARTIARTL", "SBIN", "HINDUNILVR", "BAJFINANCE", "M&M"],
    NIFTY_BANK: ["HDFCBANK", "ICICIBANK", "SBIN", "KOTAKBANK", "AXISBANK", "INDUSINDBK", "PNB", "BANKBARODA", "FEDERALBNK", "AUBANK", "BANDHANBNK", "IDFCFIRSTB"],
    SENSEX: ["RELIANCE", "HDFCBANK", "ICICIBANK", "INFY", "TCS", "ITC", "LT", "BHARTIARTL", "SBIN", "HINDUNILVR"],
    NIFTY_FINANCIAL_SERVICES: ["HDFCBANK", "ICICIBANK", "KOTAKBANK", "AXISBANK", "SBIN", "BAJFINANCE", "BAJAJFINSV", "HDFCLIFE", "SBILIFE", "CHOLAFIN"],
    NIFTY_MIDCAP: ["TRENT", "BHEL", "POLICYBZR", "SUZLON", "DIXON", "PERSISTENT", "COFORGE", "AUROPHARMA", "FEDERALBNK", "CUMMINSIND"],
    NIFTY_IT: ["TCS", "INFY", "HCLTECH", "WIPRO", "TECHM", "PERSISTENT", "COFORGE", "LTTS", "MPHASIS", "KPITTECH"],
    NIFTY_PVT_BANK: ["HDFCBANK", "ICICIBANK", "KOTAKBANK", "AXISBANK", "INDUSINDBK", "FEDERALBNK", "BANDHANBNK", "IDFCFIRSTB", "AUBANK", "RBLBANK"],
    NIFTY_PSU_BANK: ["SBIN", "PNB", "BANKBARODA", "CANBK", "UNIONBANK", "INDIANB", "BANKINDIA", "MAHABANK", "UCOBANK", "CENTRALBK"],
    NIFTY_AUTO: ["MARUTI", "TMCV", "TMPV", "M&M", "BAJAJ-AUTO", "EICHERMOT", "HEROMOTOCO", "TVSMOTOR", "BHARATFORG", "ASHOKLEY", "BOSCHLTD"],
    NIFTY_PHARMA: ["SUNPHARMA", "DRREDDY", "CIPLA", "DIVISLAB", "APOLLOHOSP", "LUPIN", "TORNTPHARM", "ZYDUSLIFE", "AUROPHARMA", "BIOCON"],
    NIFTY_HEALTHCARE: ["SUNPHARMA", "APOLLOHOSP", "MAXHEALTH", "DRREDDY", "CIPLA", "DIVISLAB", "LUPIN", "FORTIS", "SYNGENE", "GLENMARK"],
    NIFTY_FMCG: ["ITC", "HINDUNILVR", "NESTLEIND", "BRITANNIA", "TATACONSUM", "DABUR", "MARICO", "GODREJCP", "COLPAL", "VBL"],
    NIFTY_CONSR_DURBL: ["HAVELLS", "VOLTAS", "DIXON", "CROMPTON", "WHIRLPOOL", "BLUESTARCO", "BATAINDIA", "TITAN", "KAJARIACER"],
    NIFTY_CONSUMPTION: ["ITC", "HINDUNILVR", "NESTLEIND", "BRITANNIA", "TITAN", "ASIANPAINT", "MARUTI", "TATACONSUM"],
    NIFTY_ENERGY: ["RELIANCE", "NTPC", "POWERGRID", "ONGC", "BPCL", "IOC", "GAIL", "ADANIGREEN", "TATAPOWER", "ADANIPOWER"],
    NIFTY_OIL_GAS: ["RELIANCE", "ONGC", "BPCL", "IOC", "GAIL", "PETRONET", "GSPL", "IGL", "MGL", "OIL"],
    NIFTY_METAL: ["TATASTEEL", "JSWSTEEL", "HINDALCO", "VEDL", "JINDALSTEL", "COALINDIA", "NMDC", "SAIL", "NATIONALUM", "HINDZINC"],
    NIFTY_COMMODITIES: ["TATASTEEL", "JSWSTEEL", "HINDALCO", "GRASIM", "ULTRACEMCO", "AMBUJACEM", "VEDL"],
    NIFTY_CHEMICALS: ["PIDILITIND", "SRF", "AARTIIND", "DEEPAKNTR", "TATACHEM", "ATUL", "NAVINFLUOR"],
    NIFTY_REALTY: ["DLF", "GODREJPROP", "LODHA", "OBEROIRLTY", "PHOENIXLTD", "PRESTIGE", "BRIGADE", "SOBHA", "SUNTECK"],
    NIFTY_INFRA: ["LT", "ADANIPORTS", "POWERGRID", "NTPC", "BHARTIARTL", "ULTRACEMCO", "GRASIM"],
    NIFTY_MEDIA: ["ZEEL", "PVRINOX", "SUNTV", "NETWORK18", "DBCORP", "SAREGAMA", "NAZARA"],
    NIFTY_DEFENCE: ["HAL", "BEL", "MAZDOCK", "BDL", "COCHINSHIP", "BEML", "GRSE", "PARAS", "DATAPATTNS"],
    NIFTY_CAPITAL_MRKT: ["BSE", "CDSL", "MCX", "ANGELONE", "HDFCAMC", "NAM-INDIA", "KFINTECH"],
    NIFTY_SERVICES: ["TCS", "INFY", "HCLTECH", "WIPRO", "HDFCBANK", "ICICIBANK", "SBIN", "BAJFINANCE"],
};

const DAILY_HISTORY_TTL_MS = 30 * 60 * 1000;
const SECTOR_CHART_TTL_MS = 3 * 60 * 1000;
const INTRADAY_HIST_TTL_MS = 15 * 60 * 1000;
const TODAY_INTRADAY_TTL_MS = 5 * 1000;
const LIVE_QUOTE_TTL_MS = 2 * 1000;

let dailyCache = { byId: new Map(), at: 0 };
const stockDailyCache = new Map(); // symbol -> { candles, at }
const intradayHistCache = new Map(); // `${instKey}|${toDate}|${span}` -> { candles, at }
const todayIntradayCache = new Map(); // instKey -> { candles, at, day }
const liveQuoteCache = new Map(); // instKey -> { quote, at }
const formingMinuteAnchor = new Map(); // `${instKey}|${qDate}|${qTime}` -> { startVol, open }
const longDailyCache = new Map(); // instKey -> { candles, at, day }
let inflightDaily = null;
const chartCache = new Map();

function istDateFromIso(iso) {
    if (!iso) return null;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return null;
    const ist = new Date(ms + 5.5 * 60 * 60 * 1000);
    return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
}

function todayIstStr() {
    const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
}

function shiftDaysStr(ymd, delta) {
    const [y, m, d] = ymd.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + delta));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function resolveSectorMeta(input) {
    if (!input) return null;
    const clean = String(input).trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_");
    return (
        SECTOR_CATALOG.find(
            (s) =>
                s.id === clean ||
                s.label.toUpperCase().replace(/[^A-Z0-9]+/g, "_") === clean ||
                s.shortName.toUpperCase().replace(/[^A-Z0-9]+/g, "_") === clean ||
                (s.quoteKey && s.quoteKey.toUpperCase().replace(/[^A-Z0-9]+/g, "_") === clean) ||
                (Array.isArray(s.aliases) && s.aliases.some((a) => a.toUpperCase() === clean))
        ) || null
    );
}

async function fetchDirectHistorical(path) {
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token) throw new Error("Missing UPSTOX_ACCESS_TOKEN");
    const res = await fetch(`https://api.upstox.com${path}`, {
        headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.status !== "success") {
        throw new Error(body?.errors?.[0]?.message || body?.message || `Upstox HTTP ${res.status}`);
    }
    return (body.data?.candles || [])
        .map(([ts, open, high, low, close, volume]) => ({
            trade_date: String(ts).slice(0, 10),
            trade_time: String(ts).slice(11, 19) || "00:00:00",
            open: Number(open),
            high: Number(high),
            low: Number(low),
            close: Number(close),
            volume: Number(volume) || 0,
        }))
        .sort((a, b) => `${a.trade_date}${a.trade_time}`.localeCompare(`${b.trade_date}${b.trade_time}`));
}

async function getSectorDailyHistoryMap() {
    if (dailyCache.byId.size >= SECTOR_CATALOG.length && Date.now() - dailyCache.at < DAILY_HISTORY_TTL_MS) {
        return dailyCache.byId;
    }
    if (inflightDaily) return inflightDaily;

    inflightDaily = (async () => {
        const toDate = todayIstStr();
        const fromDate = shiftDaysStr(toDate, -740);
        const byId = new Map();

        // Fetch 4 sectors concurrently with small stagger to stay comfortably inside Upstox limits
        const queue = [...SECTOR_CATALOG];
        const workers = Array.from({ length: 4 }, async () => {
            while (queue.length) {
                const sec = queue.shift();
                const quoteName = sec.quoteKey || sec.label;
                const instKey = upstoxQuotes.SECTOR_INDEX_KEYS[quoteName] || upstoxHistorical.UNDERLYING_KEYS?.[sec.label];
                if (!instKey) continue;
                try {
                    const candles = await fetchDirectHistorical(
                        `/v2/historical-candle/${encodeURIComponent(instKey)}/day/${toDate}/${fromDate}`
                    );
                    byId.set(
                        sec.id,
                        candles.map((c) => ({ ...c, last_time: "15:30:00" }))
                    );
                } catch (err) {
                    console.warn(`[ProfitHunter] daily candle fetch failed for ${sec.label}:`, err.message);
                }
            }
        });
        await Promise.all(workers);

        if (byId.size > 0) {
            dailyCache = { byId, at: Date.now() };
        }
        return dailyCache.byId;
    })().finally(() => {
        inflightDaily = null;
    });

    return inflightDaily;
}

async function getProfitHunterSnapshot({ stockRows = [] } = {}) {
    const [liveList, historyMap] = await Promise.all([
        upstoxQuotes.getSectorQuotes().catch(() => []),
        getSectorDailyHistoryMap(),
    ]);

    const liveByLabel = new Map(liveList.map((q) => [q.label.toUpperCase(), q]));
    const stocksBySector = new Map();
    for (const r of stockRows) {
        if (!r || r.type === "index" || !r.sector) continue;
        if (!stocksBySector.has(r.sector)) stocksBySector.set(r.sector, []);
        stocksBySector.get(r.sector).push(r);
    }

    const sectors = [];
    for (const meta of SECTOR_CATALOG) {
        const quoteName = meta.quoteKey || meta.label;
        const q = liveByLabel.get(quoteName.toUpperCase()) || liveByLabel.get(meta.label.toUpperCase()) || null;
        const allDaily = historyMap.get(meta.id) || [];
        const latestBar = allDaily[allDaily.length - 1] || null;
        const quoteDate = istDateFromIso(q?.lastTradeTime) || latestBar?.trade_date || null;

        // Exclude current session bar so PDH/PDL strictly reflect the PREVIOUS trading day
        let priorBars = quoteDate ? allDaily.filter((b) => b.trade_date < quoteDate) : allDaily.slice(0, -1);
        if (!priorBars.length && allDaily.length) {
            priorBars = allDaily.slice(-1);
        }

        const mtf = computeMultiTimeframeLevels(priorBars);
        const price = Number(q?.price || latestBar?.close || 0);
        const pdh = mtf.prevDay?.pdh ?? Number(q?.high || price);
        const pdl = mtf.prevDay?.pdl ?? Number(q?.low || price);
        const pwh = mtf.prevWeek?.pwh ?? pdh;
        const pwl = mtf.prevWeek?.pwl ?? pdl;
        const pmh = mtf.prevMonth?.pmh ?? pwh;
        const pml = mtf.prevMonth?.pml ?? pwl;

        if (!(price > 0) && !(pdh > 0)) continue;

        const calcHighDist = (lvl) => (lvl > 0 ? Number((((lvl - price) / lvl) * 100).toFixed(2)) : 0);
        const calcLowDist = (lvl) => (lvl > 0 ? Number((((price - lvl) / lvl) * 100).toFixed(2)) : 0);

        // Constituent F&O breadth summary mapped from metadata sectors
        const constituentPool = [];
        for (const sName of meta.metadataSectors || []) {
            const arr = stocksBySector.get(sName);
            if (arr) constituentPool.push(...arr);
        }
        const constTotal = constituentPool.length;
        const constAbovePdh = constituentPool.filter((s) => s.crossedAbovePdh).length;
        const constBelowPdl = constituentPool.filter((s) => s.crossedBelowPdl).length;
        const constAdvancers = constituentPool.filter((s) => Number(s.pChange || 0) > 0).length;

        sectors.push({
            id: meta.id,
            symbol: meta.id,
            label: meta.label,
            shortName: meta.shortName,
            category: meta.category,
            instrumentKey: upstoxQuotes.SECTOR_INDEX_KEYS[quoteName] || null,
            price: Number(price.toFixed(2)),
            change: Number((q?.change ?? 0).toFixed(2)),
            pChange: Number((q?.pChange ?? 0).toFixed(2)),
            todayOpen: q?.open != null ? Number(Number(q.open).toFixed(2)) : latestBar?.open ?? null,
            todayHigh: q?.high != null ? Number(Number(q.high).toFixed(2)) : latestBar?.high ?? null,
            todayLow: q?.low != null ? Number(Number(q.low).toFixed(2)) : latestBar?.low ?? null,
            prevTradeDate: mtf.prevDay?.date || null,
            prevTradeTime: "15:30:00",
            lastTradeTime: q?.lastTradeTime || (latestBar ? `${latestBar.trade_date}T10:00:00.000Z` : new Date().toISOString()),
            source: q ? "upstox_live" : "historical",
            pdh,
            pdl,
            distFromPdh: calcHighDist(pdh),
            distFromPdl: calcLowDist(pdl),
            crossedAbovePdh: pdh > 0 && price > pdh,
            crossedBelowPdl: pdl > 0 && price < pdl,
            pwh,
            pwl,
            prevWeekLabel: mtf.prevWeek?.label || null,
            distFromPwh: calcHighDist(pwh),
            distFromPwl: calcLowDist(pwl),
            crossedAbovePwh: pwh > 0 && price > pwh,
            crossedBelowPwl: pwl > 0 && price < pwl,
            pmh,
            pml,
            prevMonthLabel: mtf.prevMonth?.label || null,
            distFromPmh: calcHighDist(pmh),
            distFromPml: calcLowDist(pml),
            crossedAbovePmh: pmh > 0 && price > pmh,
            crossedBelowPml: pml > 0 && price < pml,
            constituents: {
                total: SECTOR_STOCKS[meta.id]?.length || constTotal,
                abovePdh: constAbovePdh,
                belowPdl: constBelowPdl,
                advancers: constAdvancers,
            },
        });
    }

    const latestPrevDate = sectors.reduce((max, s) => (s.prevTradeDate && (!max || s.prevTradeDate > max) ? s.prevTradeDate : max), null);
    const latestQuoteTime = sectors.reduce((max, s) => (s.lastTradeTime && (!max || s.lastTradeTime > max) ? s.lastTradeTime : max), null);

    return {
        status: "success",
        timestamp: new Date().toISOString(),
        latestPrevDate,
        latestQuoteTime,
        summary: {
            totalSectors: sectors.length,
            abovePdh: sectors.filter((s) => s.crossedAbovePdh).length,
            belowPdl: sectors.filter((s) => s.crossedBelowPdl).length,
            abovePwh: sectors.filter((s) => s.crossedAbovePwh).length,
            belowPwl: sectors.filter((s) => s.crossedBelowPwl).length,
            abovePmh: sectors.filter((s) => s.crossedAbovePmh).length,
            belowPml: sectors.filter((s) => s.crossedBelowPml).length,
            advancers: sectors.filter((s) => s.pChange > 0).length,
            decliners: sectors.filter((s) => s.pChange < 0).length,
        },
        sectors,
    };
}

async function getSymbolDailyCandles(symbol, instKey) {
    const clean = String(symbol || "").toUpperCase();
    const hit = stockDailyCache.get(clean);
    if (hit && Date.now() - hit.at < DAILY_HISTORY_TTL_MS) {
        return hit.candles;
    }
    const key = instKey || (await upstoxInstruments.resolveInstrumentKey(clean).catch(() => null));
    if (!key) return [];
    const toDate = todayIstStr();
    const fromDate = shiftDaysStr(toDate, -740);
    const candles = await fetchDirectHistorical(
        `/v2/historical-candle/${encodeURIComponent(key)}/day/${toDate}/${fromDate}`
    )
        .then((rows) => rows.map((c) => ({ ...c, last_time: "15:30:00" })))
        .catch(() => []);
    if (candles.length) {
        stockDailyCache.set(clean, { candles, at: Date.now() });
    }
    return candles;
}

async function getSectorStocks(sectorInput, { date = null } = {}) {
    const meta = resolveSectorMeta(sectorInput);
    if (!meta) return null;
    const symbols = SECTOR_STOCKS[meta.id] || [];
    const reqDate = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ? date.trim() : null;

    const quotes = reqDate ? {} : await upstoxQuotes.getQuotesForSymbols(symbols).catch(() => ({}));
    const dailyBySym = new Map();

    // Fetch 2y daily candles in batches of 4 for accurate live levels and historical as-of-date lookups
    const queue = [...symbols];
    const workers = Array.from({ length: 4 }, async () => {
        while (queue.length) {
            const sym = queue.shift();
            const candles = await getSymbolDailyCandles(sym);
            dailyBySym.set(sym, candles);
        }
    });
    await Promise.all(workers);

    const calcHighDist = (lvl, price) => (lvl > 0 ? Number((((lvl - price) / lvl) * 100).toFixed(2)) : 0);
    const calcLowDist = (lvl, price) => (lvl > 0 ? Number((((price - lvl) / lvl) * 100).toFixed(2)) : 0);
    let resolvedSessionDate = null;

    const stocks = symbols
        .map((sym) => {
            const q = reqDate ? null : quotes[sym] || null;
            const allDaily = dailyBySym.get(sym) || [];

            if (reqDate) {
                const eligible = allDaily.filter((b) => b.trade_date <= reqDate);
                const anchorBar = eligible[eligible.length - 1] || null;
                if (!anchorBar) return null;
                const prevBar = eligible.length >= 2 ? eligible[eligible.length - 2] : null;
                if (!resolvedSessionDate || anchorBar.trade_date > resolvedSessionDate) {
                    resolvedSessionDate = anchorBar.trade_date;
                }
                const price = Number(anchorBar.close || 0);
                const prevClose = Number(prevBar?.close || anchorBar.open || price);
                const change = price - prevClose;
                const pChange = prevClose > 0 ? (change / prevClose) * 100 : 0;
                const priorBars = eligible.slice(0, -1);
                const mtf = computeMultiTimeframeLevels(priorBars.length ? priorBars : [anchorBar]);
                const pdh = mtf.prevDay?.pdh ?? Number(anchorBar.high || price);
                const pdl = mtf.prevDay?.pdl ?? Number(anchorBar.low || price);
                const pwh = mtf.prevWeek?.pwh ?? pdh;
                const pwl = mtf.prevWeek?.pwl ?? pdl;
                const pmh = mtf.prevMonth?.pmh ?? pwh;
                const pml = mtf.prevMonth?.pml ?? pwl;
                if (!(price > 0)) return null;

                return {
                    symbol: sym,
                    price: Number(price.toFixed(2)),
                    open: Number(Number(anchorBar.open || price).toFixed(2)),
                    high: Number(Number(anchorBar.high || price).toFixed(2)),
                    low: Number(Number(anchorBar.low || price).toFixed(2)),
                    change: Number(change.toFixed(2)),
                    pChange: Number(pChange.toFixed(2)),
                    prevTradeDate: anchorBar.trade_date,
                    lastTradeTime: `${anchorBar.trade_date}T10:00:00.000Z`,
                    source: "upstox_historical",
                    pdh,
                    pdl,
                    distFromPdh: calcHighDist(pdh, price),
                    distFromPdl: calcLowDist(pdl, price),
                    crossedAbovePdh: pdh > 0 && price > pdh,
                    crossedBelowPdl: pdl > 0 && price < pdl,
                    pwh,
                    pwl,
                    distFromPwh: calcHighDist(pwh, price),
                    distFromPwl: calcLowDist(pwl, price),
                    crossedAbovePwh: pwh > 0 && price > pwh,
                    crossedBelowPwl: pwl > 0 && price < pwl,
                    pmh,
                    pml,
                    distFromPmh: calcHighDist(pmh, price),
                    distFromPml: calcLowDist(pml, price),
                    crossedAbovePmh: pmh > 0 && price > pmh,
                    crossedBelowPml: pml > 0 && price < pml,
                };
            }

            const latestBar = allDaily[allDaily.length - 1] || null;
            const quoteDate = istDateFromIso(q?.lastTradeTime) || latestBar?.trade_date || null;

            let priorBars = quoteDate ? allDaily.filter((b) => b.trade_date < quoteDate) : allDaily.slice(0, -1);
            if (!priorBars.length && allDaily.length) priorBars = allDaily.slice(-1);

            const mtf = computeMultiTimeframeLevels(priorBars);
            const price = Number(q?.price || latestBar?.close || 0);
            const pdh = mtf.prevDay?.pdh ?? Number(q?.high || price);
            const pdl = mtf.prevDay?.pdl ?? Number(q?.low || price);
            const pwh = mtf.prevWeek?.pwh ?? pdh;
            const pwl = mtf.prevWeek?.pwl ?? pdl;
            const pmh = mtf.prevMonth?.pmh ?? pwh;
            const pml = mtf.prevMonth?.pml ?? pwl;
            if (!(price > 0) && !(pdh > 0)) return null;

            return {
                symbol: sym,
                price: Number(price.toFixed(2)),
                open: q?.open != null ? Number(Number(q.open).toFixed(2)) : latestBar?.open ?? null,
                high: q?.high != null ? Number(Number(q.high).toFixed(2)) : latestBar?.high ?? null,
                low: q?.low != null ? Number(Number(q.low).toFixed(2)) : latestBar?.low ?? null,
                change: Number((q?.change ?? 0).toFixed(2)),
                pChange: Number((q?.pChange ?? 0).toFixed(2)),
                prevTradeDate: mtf.prevDay?.date || null,
                lastTradeTime: q?.lastTradeTime || null,
                source: q?.source || "historical",
                pdh,
                pdl,
                distFromPdh: calcHighDist(pdh, price),
                distFromPdl: calcLowDist(pdl, price),
                crossedAbovePdh: pdh > 0 && price > pdh,
                crossedBelowPdl: pdl > 0 && price < pdl,
                pwh,
                pwl,
                distFromPwh: calcHighDist(pwh, price),
                distFromPwl: calcLowDist(pwl, price),
                crossedAbovePwh: pwh > 0 && price > pwh,
                crossedBelowPwl: pwl > 0 && price < pwl,
                pmh,
                pml,
                distFromPmh: calcHighDist(pmh, price),
                distFromPml: calcLowDist(pml, price),
                crossedAbovePmh: pmh > 0 && price > pmh,
                crossedBelowPml: pml > 0 && price < pml,
            };
        })
        .filter(Boolean);

    return {
        status: "success",
        mode: reqDate ? "historical" : "live",
        date: reqDate ? resolvedSessionDate || reqDate : null,
        sector: { id: meta.id, label: meta.label, category: meta.category },
        total: stocks.length,
        stocks,
    };
}

function findBaselineBar(bars, maxDate) {
    for (let i = bars.length - 1; i >= 0; i--) {
        if (bars[i].trade_date <= maxDate) return bars[i];
    }
    return null;
}

function pctMove(currentPrice, basePrice) {
    if (!(currentPrice > 0) || !(basePrice > 0)) return null;
    return Number((((currentPrice - basePrice) / basePrice) * 100).toFixed(2));
}

function computeSectorReturnsFromBars(priorBars, anchorDate, currentPrice, explicit1DPct = null) {
    const prevBar = priorBars[priorBars.length - 1] || null;
    const r1D =
        explicit1DPct !== null && Number.isFinite(explicit1DPct)
            ? Number(explicit1DPct.toFixed(2))
            : pctMove(currentPrice, prevBar?.close);

    const wBase = findBaselineBar(priorBars, shiftDaysStr(anchorDate, -7));
    const mBase = findBaselineBar(priorBars, shiftDaysStr(anchorDate, -30));
    const m3Base = findBaselineBar(priorBars, shiftDaysStr(anchorDate, -90));
    const m6Base = findBaselineBar(priorBars, shiftDaysStr(anchorDate, -180));
    const yBase = findBaselineBar(priorBars, shiftDaysStr(anchorDate, -365));

    const anchorYear = Number(String(anchorDate || "").slice(0, 4)) || new Date().getUTCFullYear();
    const prevYearEnd = `${anchorYear - 1}-12-31`;
    const ytdBase =
        findBaselineBar(priorBars, prevYearEnd) ||
        priorBars.find((b) => String(b.trade_date).startsWith(`${anchorYear}-`)) ||
        null;

    return {
        "1D": r1D,
        "1W": pctMove(currentPrice, wBase?.close),
        "1M": pctMove(currentPrice, mBase?.close),
        "3M": pctMove(currentPrice, m3Base?.close),
        "6M": pctMove(currentPrice, m6Base?.close),
        "1Y": pctMove(currentPrice, yBase?.close),
        YTD: pctMove(currentPrice, ytdBase?.close),
    };
}

/**
 * Returns real Upstox Live or Historical Sector Performance across all 25 sectoral indices.
 */
async function getSectorPerformanceSnapshot({ mode = "live", date = null } = {}) {
    const cleanMode = mode === "historical" ? "historical" : "live";
    const reqDate = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ? date.trim() : null;

    const [historyMap, liveList] = await Promise.all([
        getSectorDailyHistoryMap(),
        cleanMode === "live" ? upstoxQuotes.getSectorQuotes().catch(() => []) : Promise.resolve([]),
    ]);

    // Derive sorted trading dates (descending) from NIFTY_50 (fallback to any sector)
    const dateSet = new Set();
    const niftyBars = historyMap.get("NIFTY_50") || [];
    for (const b of niftyBars) dateSet.add(b.trade_date);
    if (!dateSet.size) {
        for (const bars of historyMap.values()) {
            for (const b of bars) dateSet.add(b.trade_date);
        }
    }
    const availableDates = Array.from(dateSet).sort((a, b) => b.localeCompare(a));

    let resolvedDate = availableDates[0] || todayIstStr();
    if (cleanMode === "historical") {
        if (reqDate) {
            const match = availableDates.find((d) => d <= reqDate);
            resolvedDate = match || availableDates[availableDates.length - 1] || reqDate;
        } else {
            resolvedDate = availableDates[0] || todayIstStr();
        }
    }

    const liveByLabel = new Map(liveList.map((q) => [q.label.toUpperCase(), q]));
    const sectors = [];

    for (const meta of SECTOR_CATALOG) {
        const allDaily = historyMap.get(meta.id) || [];
        if (cleanMode === "historical") {
            const eligible = allDaily.filter((b) => b.trade_date <= resolvedDate);
            const anchorBar = eligible[eligible.length - 1] || null;
            if (!anchorBar) continue;
            const priorBars = eligible.slice(0, -1);
            const prevBar = priorBars[priorBars.length - 1] || null;
            const price = Number(anchorBar.close || 0);
            const prevClose = Number(prevBar?.close || anchorBar.open || price);
            const change = price - prevClose;
            const pChange = prevClose > 0 ? (change / prevClose) * 100 : 0;
            const returns = computeSectorReturnsFromBars(priorBars, anchorBar.trade_date, price, pChange);
            const pdh = prevBar?.high != null ? Number(Number(prevBar.high).toFixed(2)) : null;
            const pdl = prevBar?.low != null ? Number(Number(prevBar.low).toFixed(2)) : null;
            const distFromPdh = pdh > 0 ? Number((((pdh - price) / pdh) * 100).toFixed(2)) : null;
            const distFromPdl = pdl > 0 ? Number((((price - pdl) / pdl) * 100).toFixed(2)) : null;

            sectors.push({
                key: meta.id,
                label: meta.label,
                short: meta.shortName,
                category: meta.category,
                price: Number(price.toFixed(2)),
                open: Number(Number(anchorBar.open || price).toFixed(2)),
                high: Number(Number(anchorBar.high || price).toFixed(2)),
                low: Number(Number(anchorBar.low || price).toFixed(2)),
                prevClose: Number(prevClose.toFixed(2)),
                pdh,
                pdl,
                distFromPdh,
                distFromPdl,
                crossedAbovePdh: pdh > 0 && price > pdh,
                crossedBelowPdl: pdl > 0 && price < pdl,
                change: Number(change.toFixed(2)),
                pChange: Number(pChange.toFixed(2)),
                returns,
                tradeDate: anchorBar.trade_date,
                isLive: false,
                source: "upstox_historical",
            });
            continue;
        }

        const quoteName = meta.quoteKey || meta.label;
        const liveQ = liveByLabel.get(quoteName.toUpperCase()) || liveByLabel.get(meta.label.toUpperCase()) || null;
        const latestBar = allDaily[allDaily.length - 1] || null;
        const anchorDate = istDateFromIso(liveQ?.lastTradeTime) || latestBar?.trade_date || todayIstStr();
        const priorBars = allDaily.filter((b) => b.trade_date < anchorDate);
        const fallbackPrior = priorBars.length ? priorBars : allDaily.slice(0, -1);
        const prevBar = fallbackPrior[fallbackPrior.length - 1] || null;

        const price = Number(liveQ?.price ?? latestBar?.close ?? 0);
        if (!(price > 0)) continue;
        const prevClose = Number(liveQ?.close ?? prevBar?.close ?? latestBar?.open ?? price);
        const change = liveQ?.change != null ? Number(liveQ.change) : price - prevClose;
        const pChange = liveQ?.pChange != null ? Number(liveQ.pChange) : prevClose > 0 ? (change / prevClose) * 100 : 0;
        const returns = computeSectorReturnsFromBars(fallbackPrior, anchorDate, price, pChange);
        const pdh = prevBar?.high != null ? Number(Number(prevBar.high).toFixed(2)) : null;
        const pdl = prevBar?.low != null ? Number(Number(prevBar.low).toFixed(2)) : null;
        const distFromPdh = pdh > 0 ? Number((((pdh - price) / pdh) * 100).toFixed(2)) : null;
        const distFromPdl = pdl > 0 ? Number((((price - pdl) / pdl) * 100).toFixed(2)) : null;

        sectors.push({
            key: meta.id,
            label: meta.label,
            short: meta.shortName,
            category: meta.category,
            price: Number(price.toFixed(2)),
            open: liveQ?.open != null ? Number(Number(liveQ.open).toFixed(2)) : latestBar?.open ?? null,
            high: liveQ?.high != null ? Number(Number(liveQ.high).toFixed(2)) : latestBar?.high ?? null,
            low: liveQ?.low != null ? Number(Number(liveQ.low).toFixed(2)) : latestBar?.low ?? null,
            prevClose: Number(prevClose.toFixed(2)),
            pdh,
            pdl,
            distFromPdh,
            distFromPdl,
            crossedAbovePdh: pdh > 0 && price > pdh,
            crossedBelowPdl: pdl > 0 && price < pdl,
            change: Number(change.toFixed(2)),
            pChange: Number(pChange.toFixed(2)),
            returns,
            tradeDate: anchorDate,
            isLive: Boolean(liveQ),
            source: liveQ ? "upstox_live" : "upstox_historical",
        });
    }

    return {
        status: "success",
        mode: cleanMode,
        requestedDate: reqDate,
        resolvedDate: cleanMode === "historical" ? resolvedDate : sectors[0]?.tradeDate || availableDates[0] || null,
        availableDates,
        timestamp: new Date().toISOString(),
        sectors,
    };
}

async function fetchTodayIntraday1m(instKey) {
    const today = todayIstStr();
    const cached = todayIntradayCache.get(instKey);
    if (cached && cached.day === today && Date.now() - cached.at < TODAY_INTRADAY_TTL_MS) {
        return cached.candles;
    }
    try {
        const candles = await fetchDirectHistorical(
            `/v3/historical-candle/intraday/${encodeURIComponent(instKey)}/minutes/1`
        );
        todayIntradayCache.set(instKey, { candles, at: Date.now(), day: today });
        if (todayIntradayCache.size > 300) {
            todayIntradayCache.delete(todayIntradayCache.keys().next().value);
        }
        return candles;
    } catch {
        // Fallback to v2 intraday endpoint if v3 fails transiently; keep last good cache if available
        try {
            const candles = await fetchDirectHistorical(
                `/v2/historical-candle/intraday/${encodeURIComponent(instKey)}/1minute`
            );
            todayIntradayCache.set(instKey, { candles, at: Date.now(), day: today });
            return candles;
        } catch {
            if (cached && cached.day === today) return cached.candles;
            return [];
        }
    }
}

async function getIntraday1mForInstrument(instKey, needMoreHistory = false) {
    const toDate = todayIstStr();
    const cacheKey = `${instKey}|${toDate}|${needMoreHistory ? "56d" : "28d"}`;
    const histPromise = (async () => {
        const cached = intradayHistCache.get(cacheKey);
        if (cached && Date.now() - cached.at < INTRADAY_HIST_TTL_MS) {
            return cached.candles;
        }
        const from1 = shiftDaysStr(toDate, -28);
        let candles;
        if (!needMoreHistory) {
            candles = await fetchDirectHistorical(
                `/v3/historical-candle/${encodeURIComponent(instKey)}/minutes/1/${toDate}/${from1}`
            );
        } else {
            const prevTo = shiftDaysStr(from1, -1);
            const from2 = shiftDaysStr(prevTo, -28);
            const [older, newer] = await Promise.all([
                fetchDirectHistorical(`/v3/historical-candle/${encodeURIComponent(instKey)}/minutes/1/${prevTo}/${from2}`).catch(() => []),
                fetchDirectHistorical(`/v3/historical-candle/${encodeURIComponent(instKey)}/minutes/1/${toDate}/${from1}`),
            ]);
            candles = [...older, ...newer];
        }
        if (candles.length > 0) {
            intradayHistCache.set(cacheKey, { candles, at: Date.now() });
            if (intradayHistCache.size > 200) {
                intradayHistCache.delete(intradayHistCache.keys().next().value);
            }
        }
        return candles;
    })();

    const [histCandles, liveCandles] = await Promise.all([
        histPromise.catch(() => []),
        fetchTodayIntraday1m(instKey),
    ]);
    if (!liveCandles.length) return histCandles;
    if (!histCandles.length) return liveCandles;

    const merged = new Map();
    for (const c of histCandles) merged.set(`${c.trade_date}|${c.trade_time}`, c);
    for (const c of liveCandles) merged.set(`${c.trade_date}|${c.trade_time}`, c);
    return [...merged.values()].sort((a, b) =>
        `${a.trade_date}${a.trade_time}`.localeCompare(`${b.trade_date}${b.trade_time}`)
    );
}

async function getLongDailyForInstrument(instKey) {
    const toDate = todayIstStr();
    const cached = longDailyCache.get(instKey);
    if (cached && cached.day === toDate && Date.now() - cached.at < DAILY_HISTORY_TTL_MS) {
        return cached.candles;
    }
    const fromDate = shiftDaysStr(toDate, -3000); // ~8.2 years (within Upstox 10y daily limit)
    const candles = await fetchDirectHistorical(
        `/v2/historical-candle/${encodeURIComponent(instKey)}/day/${toDate}/${fromDate}`
    );
    if (candles.length > 0) {
        longDailyCache.set(instKey, { candles, at: Date.now(), day: toDate });
    }
    return candles;
}

async function buildUpstoxSmcChart({ cacheKey, symbol, label, instKey, isSector, tf = "15m", allDaily, liveQ }) {
    const spec = parseTimeframeSpec(tf);
    const fullCacheKey = `${cacheKey}|${spec.raw}`;
    const cached = chartCache.get(fullCacheKey);
    if (cached && Date.now() - cached.at < SECTOR_CHART_TTL_MS) {
        return cached.payload;
    }

    const needMoreIntra = spec.isIntraday && (spec.totalMinutes || 15) >= 60;
    const rawCandles = spec.isIntraday
        ? await getIntraday1mForInstrument(instKey, needMoreIntra)
        : await getLongDailyForInstrument(instKey);

    const maxBars = spec.isIntraday ? 260 : 300;
    const candles = aggregateOhlcvCandles(rawCandles, spec, maxBars);
    const quoteDate = istDateFromIso(liveQ?.lastTradeTime) || allDaily[allDaily.length - 1]?.trade_date || null;
    let priorBars = quoteDate ? allDaily.filter((b) => b.trade_date < quoteDate) : allDaily.slice(0, -1);
    if (!priorBars.length && allDaily.length) priorBars = allDaily.slice(-1);

    const mtfLevels = computeMultiTimeframeLevels(priorBars);
    const smc = computeSmcProOverlays(candles);
    const lastCandle = candles[candles.length - 1];

    const payload = {
        status: "success",
        symbol,
        label,
        isSector,
        timeframe: spec.raw,
        subMinuteNote: spec.isSubMinute
            ? "Upstox REST history starts at 1m — showing 1m resolution for sub-minute interval."
            : null,
        currentLtp: Number(liveQ?.price || lastCandle?.close || 0),
        change: Number(liveQ?.change || 0),
        pChange: Number(liveQ?.pChange || 0),
        lastTradeTime: liveQ?.lastTradeTime || null,
        source: liveQ ? "upstox_live" : "historical",
        candles,
        mtfLevels,
        smc,
    };
    chartCache.set(fullCacheKey, { at: Date.now(), payload });
    return payload;
}

async function getSectorSmcChart(sectorInput, tf = "15m") {
    const meta = resolveSectorMeta(sectorInput);
    if (!meta) return null;
    const quoteName = meta.quoteKey || meta.label;
    const instKey = upstoxQuotes.SECTOR_INDEX_KEYS[quoteName];
    if (!instKey) return null;

    const [historyMap, liveMap] = await Promise.all([
        getSectorDailyHistoryMap(),
        upstoxQuotes.getSectorQuotes().catch(() => []),
    ]);
    const liveQ =
        liveMap.find((x) => {
            const up = x.label.toUpperCase();
            return up === quoteName.toUpperCase() || up === meta.label.toUpperCase();
        }) || null;

    return buildUpstoxSmcChart({
        cacheKey: meta.id,
        symbol: meta.id,
        label: meta.label,
        instKey,
        isSector: true,
        tf,
        allDaily: historyMap.get(meta.id) || [],
        liveQ,
    });
}

async function getStockSmcChart(stockSymbol, tf = "15m") {
    const sym = String(stockSymbol || "").trim().toUpperCase();
    if (!sym) return null;
    const instKey =
        upstoxHistorical.UNDERLYING_KEYS?.[sym] ||
        upstoxQuotes.SECTOR_INDEX_KEYS[sym] ||
        (await upstoxInstruments.resolveInstrumentKey(sym).catch(() => null));
    if (!instKey) return null;

    const [allDaily, quotes] = await Promise.all([
        getSymbolDailyCandles(sym, instKey),
        upstoxQuotes.getQuotesForSymbols([sym]).catch(() => ({})),
    ]);
    return buildUpstoxSmcChart({
        cacheKey: `EQ_${sym}`,
        symbol: sym,
        label: sym,
        instKey,
        isSector: false,
        tf,
        allDaily,
        liveQ: quotes[sym] || null,
    });
}

async function fetchLiveQuoteTick(instKey) {
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token || !instKey) return null;
    const cached = liveQuoteCache.get(instKey);
    if (cached && Date.now() - cached.at < LIVE_QUOTE_TTL_MS) {
        return cached.quote;
    }
    try {
        const res = await fetch(
            `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(instKey)}`,
            {
                headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(4000),
            }
        );
        if (!res.ok) return cached?.quote || null;
        const json = await res.json().catch(() => null);
        const data = json?.data || {};
        const entry = Object.values(data)[0] || null;
        if (!entry || !(Number(entry.last_price) > 0)) return cached?.quote || null;
        const tsStr = String(entry.timestamp || "");
        const qDate = tsStr.length >= 10 ? tsStr.slice(0, 10) : todayIstStr();
        const qTime = tsStr.length >= 16 ? `${tsStr.slice(11, 16)}:00` : null;
        const quote = {
            ltp: Number(entry.last_price),
            volume: entry.volume != null && Number(entry.volume) >= 0 ? Number(entry.volume) : null,
            ohlc: entry.ohlc || null,
            qDate,
            qTime,
        };
        liveQuoteCache.set(instKey, { quote, at: Date.now() });
        if (liveQuoteCache.size > 300) {
            liveQuoteCache.delete(liveQuoteCache.keys().next().value);
        }
        return quote;
    } catch {
        return cached?.quote || null;
    }
}

async function getTvRawBars(symbolInput, isIntraday = false) {
    const meta = resolveSectorMeta(symbolInput);
    let instKey = null;
    if (meta) {
        instKey = upstoxQuotes.SECTOR_INDEX_KEYS[meta.quoteKey || meta.label] || null;
    } else {
        const clean = String(symbolInput || "").trim().toUpperCase();
        instKey =
            upstoxHistorical.UNDERLYING_KEYS?.[clean] ||
            upstoxQuotes.SECTOR_INDEX_KEYS[clean] ||
            (await upstoxInstruments.resolveInstrumentKey(clean).catch(() => null));
    }
    if (!instKey) return [];

    const today = todayIstStr();
    let rawCandles;
    let liveQuote = null;
    if (isIntraday) {
        [rawCandles, liveQuote] = await Promise.all([
            getIntraday1mForInstrument(instKey, true),
            fetchLiveQuoteTick(instKey),
        ]);
        rawCandles = [...rawCandles];
        if (
            liveQuote &&
            liveQuote.ltp > 0 &&
            liveQuote.qDate === today &&
            liveQuote.qTime &&
            liveQuote.qTime >= "09:15:00" &&
            liveQuote.qTime <= "15:29:59"
        ) {
            const qKey = `${liveQuote.qDate}${liveQuote.qTime}`;
            const last = rawCandles[rawCandles.length - 1];
            const anchorKey = `${instKey}|${liveQuote.qDate}|${liveQuote.qTime}`;
            let anchor = formingMinuteAnchor.get(anchorKey);
            if (!anchor) {
                const defaultOpen = last && last.trade_date === today ? Number(last.close) || liveQuote.ltp : liveQuote.ltp;
                anchor = {
                    open: last && last.trade_date === today && last.trade_time === liveQuote.qTime ? Number(last.open) || liveQuote.ltp : defaultOpen,
                    startVol: liveQuote.volume != null ? Math.max(0, liveQuote.volume) : null,
                };
                formingMinuteAnchor.set(anchorKey, anchor);
                if (formingMinuteAnchor.size > 400) {
                    formingMinuteAnchor.delete(formingMinuteAnchor.keys().next().value);
                }
            }
            const priorTodayVol = rawCandles.reduce((sum, r) => {
                if (r.trade_date === today && r.trade_time < liveQuote.qTime) {
                    return sum + (Number(r.volume) || 0);
                }
                return sum;
            }, 0);
            const rawDiffVol =
                liveQuote.volume != null && liveQuote.volume > 0 ? Math.max(0, liveQuote.volume - priorTodayVol) : 0;
            const anchorDiffVol =
                liveQuote.volume != null && anchor.startVol != null
                    ? Math.max(0, liveQuote.volume - anchor.startVol)
                    : 0;
            // When Upstox hasn't emitted the immediately preceding completed 1m bar yet,
            // fall back to the minute-open volume anchor so forming volume never spikes
            // with the prior minute's volume then drops back down.
            const qMins = Number(liveQuote.qTime.slice(0, 2)) * 60 + Number(liveQuote.qTime.slice(3, 5));
            const lastMins =
                last && last.trade_date === today
                    ? Number(last.trade_time.slice(0, 2)) * 60 + Number(last.trade_time.slice(3, 5))
                    : -999;
            const hasPrevCompleted = lastMins >= qMins - 1;
            const formingVol = hasPrevCompleted ? rawDiffVol : anchorDiffVol;
            if (last && last.trade_date === liveQuote.qDate && last.trade_time === liveQuote.qTime) {
                rawCandles[rawCandles.length - 1] = {
                    ...last,
                    high: Math.max(last.high, liveQuote.ltp),
                    low: Math.min(last.low, liveQuote.ltp),
                    close: liveQuote.ltp,
                    volume: Math.max(Number(last.volume) || 0, formingVol),
                };
            } else if (!last || `${last.trade_date}${last.trade_time}` < qKey) {
                const open = hasPrevCompleted && last && last.trade_date === today ? Number(last.close) || anchor.open : liveQuote.ltp;
                rawCandles.push({
                    trade_date: liveQuote.qDate,
                    trade_time: liveQuote.qTime,
                    open,
                    high: Math.max(open, liveQuote.ltp),
                    low: Math.min(open, liveQuote.ltp),
                    close: liveQuote.ltp,
                    volume: formingVol,
                });
            }
        }
    } else {
        const [dailyCandles, liveCandles, q] = await Promise.all([
            getLongDailyForInstrument(instKey).catch(() => []),
            fetchTodayIntraday1m(instKey),
            fetchLiveQuoteTick(instKey),
        ]);
        liveQuote = q;
        rawCandles = [...dailyCandles];
        if (liveCandles.length > 0) {
            const liveDay = liveCandles[0].trade_date;
            let o = liveCandles[0].open;
            let h = liveCandles[0].high;
            let l = liveCandles[0].low;
            let c = liveCandles[0].close;
            let v = 0;
            for (const b of liveCandles) {
                h = Math.max(h, b.high);
                l = Math.min(l, b.low);
                c = b.close;
                v += Number(b.volume) || 0;
            }
            const todayBar = { trade_date: liveDay, trade_time: "00:00:00", open: o, high: h, low: l, close: c, volume: v };
            const idx = rawCandles.findIndex((r) => r.trade_date === liveDay);
            if (idx >= 0) rawCandles[idx] = todayBar;
            else rawCandles.push(todayBar);
        }
        if (liveQuote && liveQuote.ltp > 0 && liveQuote.qDate === today) {
            const idx = rawCandles.findIndex((r) => r.trade_date === today);
            const prev = idx >= 0 ? rawCandles[idx] : null;
            const o = Number(liveQuote.ohlc?.open) || prev?.open || liveQuote.ltp;
            const h = Math.max(prev?.high || liveQuote.ltp, Number(liveQuote.ohlc?.high) || 0, liveQuote.ltp);
            const l = Math.min(
                prev?.low && prev.low > 0 ? prev.low : liveQuote.ltp,
                Number(liveQuote.ohlc?.low) > 0 ? Number(liveQuote.ohlc.low) : liveQuote.ltp,
                liveQuote.ltp
            );
            const v = Math.max(Number(prev?.volume) || 0, liveQuote.volume || 0);
            const liveDayBar = { trade_date: today, trade_time: "00:00:00", open: o, high: h, low: l, close: liveQuote.ltp, volume: v };
            if (idx >= 0) rawCandles[idx] = liveDayBar;
            else rawCandles.push(liveDayBar);
        }
    }

    return rawCandles
        .map((c) => {
            const [y, m, d] = String(c.trade_date || "").slice(0, 10).split("-").map(Number);
            if (!y || !m || !d) return null;
            const [hh, mm, ss] = String(c.trade_time || "00:00:00").split(":").map(Number);
            return {
                t: Math.floor(Date.UTC(y, m - 1, d, isIntraday ? hh : 0, isIntraday ? mm : 0, isIntraday ? ss || 0 : 0) / 1000),
                tday: Math.floor(Date.UTC(y, m - 1, d) / 1000),
                isDailyMarker: !isIntraday,
                o: Number(c.open),
                h: Number(c.high),
                l: Number(c.low),
                c: Number(c.close),
                v: Number(c.volume) || 0,
            };
        })
        .filter((r) => r && r.h > 0 && r.l > 0 && r.c > 0);
}

module.exports = {
    SECTOR_CATALOG,
    SECTOR_STOCKS,
    resolveSectorMeta,
    getProfitHunterSnapshot,
    getSectorPerformanceSnapshot,
    getSectorStocks,
    getSectorSmcChart,
    getStockSmcChart,
    getTvRawBars,
};
