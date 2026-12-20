// services/upstoxOptionChainService.js
//
// Real live/last-session option chain provider for NSE F&O equities (e.g.
// 360ONE, RELIANCE, ABB, etc.) using Upstox's /v2/option/contract,
// /v2/option/chain, and /v2/market-quote/quotes APIs. Used cleanly when no
// Angel One live stream or stored DB snapshot exists for a symbol — replacing
// the old synthetic spotPrice=0 fallback with 100% real market quotes, OI,
// previous OI, volume, Greeks, and buildup classification.

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const NSE_MASTER_URL =
    process.env.UPSTOX_NSE_INSTRUMENTS_URL || "https://assets.upstox.com/market-quote/instruments/exchange/NSE.csv.gz";
const NSE_MASTER_CACHE_FILE = path.join(__dirname, "..", "data", "upstox-nse-instruments.csv");
const MASTER_TTL_MS = 12 * 60 * 60 * 1000;
const CONTRACT_CACHE_TTL_MS = 60 * 60 * 1000;
const CHAIN_CACHE_TTL_MS = 8 * 1000;

let eqKeyMap = null; // Map<symbol, { instrumentKey, lastPrice, name }>
let masterLoadPromise = null;
const contractCache = new Map(); // instrumentKey -> { at, expiries, lotSize }
const chainCache = new Map(); // `${sym}|${exp}` -> { at, payload }
const chainInflight = new Map();

function todayIstStr() {
    const d = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function isNseMarketOpen() {
    const d = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    const day = d.getUTCDay();
    if (day === 0 || day === 6) return false;
    const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
    return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
}

function pctChange(current, previous) {
    if (current == null || previous == null || !previous) return null;
    return Number((((current - previous) / previous) * 100).toFixed(1));
}

function classifyBuildup(priceChangePct, oiChangePct) {
    if (priceChangePct == null || oiChangePct == null) return null;
    if (priceChangePct >= 0) return oiChangePct >= 0 ? "L" : "SC";
    return oiChangePct >= 0 ? "S" : "LU";
}

function computeAtmStrike(strikes, spot) {
    if (!strikes.length || spot == null || spot <= 0) return 0;
    return strikes.reduce((best, s) => (Math.abs(s - spot) < Math.abs(best - spot) ? s : best), strikes[0]);
}

function computeMaxPain(rows) {
    if (!rows.length) return 0;
    let bestStrike = rows[0].strike;
    let minPain = Infinity;
    for (const c of rows) {
        let pain = 0;
        for (const r of rows) {
            pain += (r.ceOi || 0) * Math.max(0, c.strike - r.strike);
            pain += (r.peOi || 0) * Math.max(0, r.strike - c.strike);
        }
        if (pain < minPain) {
            minPain = pain;
            bestStrike = c.strike;
        }
    }
    return bestStrike;
}

function computePcr(rows) {
    let ce = 0;
    let pe = 0;
    for (const r of rows) {
        ce += r.ceOi || 0;
        pe += r.peOi || 0;
    }
    return ce > 0 ? Number((pe / ce).toFixed(2)) : 0;
}

function daysToExpiry(expiryStr, refDateStr = todayIstStr()) {
    if (!expiryStr) return 0;
    const a = Date.parse(`${expiryStr}T00:00:00Z`);
    const b = Date.parse(`${refDateStr}T00:00:00Z`);
    if (Number.isNaN(a) || Number.isNaN(b)) return 0;
    return Math.max(0, Math.round((a - b) / 86400000));
}

function parseCsvLine(line) {
    const out = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            inQuotes = !inQuotes;
        } else if (ch === "," && !inQuotes) {
            out.push(cur);
            cur = "";
        } else {
            cur += ch;
        }
    }
    out.push(cur);
    return out;
}

async function ensureMasterFile() {
    if (fs.existsSync(NSE_MASTER_CACHE_FILE)) {
        const stat = fs.statSync(NSE_MASTER_CACHE_FILE);
        if (Date.now() - stat.mtimeMs < MASTER_TTL_MS && stat.size > 50000) {
            return NSE_MASTER_CACHE_FILE;
        }
    }
    const res = await fetch(NSE_MASTER_URL, { signal: AbortSignal.timeout(25000) });
    if (!res.ok) {
        if (fs.existsSync(NSE_MASTER_CACHE_FILE)) return NSE_MASTER_CACHE_FILE;
        throw new Error(`Upstox NSE master download failed: HTTP ${res.status}`);
    }
    const gzBuf = Buffer.from(await res.arrayBuffer());
    const csvBuf = zlib.gunzipSync(gzBuf);
    const dir = path.dirname(NSE_MASTER_CACHE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(NSE_MASTER_CACHE_FILE, csvBuf);
    return NSE_MASTER_CACHE_FILE;
}

async function getEquityKeyMap() {
    if (eqKeyMap) return eqKeyMap;
    if (masterLoadPromise) return masterLoadPromise;

    masterLoadPromise = (async () => {
        const file = await ensureMasterFile();
        const csv = fs.readFileSync(file, "utf8");
        const map = new Map();
        const lines = csv.split(/\r?\n/);
        for (let i = 1; i < lines.length; i++) {
            const line = lines[i];
            if (!line || !line.startsWith('"NSE_EQ|')) continue;
            const cols = parseCsvLine(line);
            const instrumentKey = cols[0];
            const tradingSymbol = String(cols[2] || "").trim().toUpperCase();
            const instrumentType = String(cols[9] || "").trim().toUpperCase();
            if (!tradingSymbol || !instrumentKey) continue;
            if (instrumentType === "EQUITY" || !map.has(tradingSymbol)) {
                map.set(tradingSymbol, {
                    instrumentKey,
                    name: cols[3] || tradingSymbol,
                    lastPrice: Number(cols[4]) || 0,
                });
            }
        }
        eqKeyMap = map;
        return map;
    })();

    try {
        return await masterLoadPromise;
    } finally {
        masterLoadPromise = null;
    }
}

function mapSide(opt) {
    const md = opt?.market_data || {};
    const og = opt?.option_greeks || {};
    const ltp = md.ltp != null ? Number(md.ltp) : null;
    const prevClose = md.close_price != null && Number(md.close_price) > 0 ? Number(md.close_price) : null;
    const oi = md.oi != null ? Number(md.oi) : 0;
    const prevOi = md.prev_oi != null ? Number(md.prev_oi) : null;
    const oiChange = prevOi != null ? oi - prevOi : null;
    const oiChangePercent = prevOi != null && prevOi > 0 ? Number(((oiChange / prevOi) * 100).toFixed(1)) : null;
    const changePercent = pctChange(ltp, prevClose);
    const volume = md.volume != null ? Number(md.volume) : 0;

    return {
        ltp,
        ts: Date.now(),
        changePercent,
        oi,
        oiChange,
        oiChangePercent,
        volume,
        buyQty: md.bid_qty != null ? Number(md.bid_qty) : null,
        sellQty: md.ask_qty != null ? Number(md.ask_qty) : null,
        iv: og.iv != null ? Number(Number(og.iv).toFixed(2)) : null,
        ivChangePercent: null,
        delta: og.delta != null ? Number(Number(og.delta).toFixed(3)) : null,
        gamma: og.gamma != null ? Number(Number(og.gamma).toFixed(6)) : null,
        theta: og.theta != null ? Number(Number(og.theta).toFixed(3)) : null,
        vega: og.vega != null ? Number(Number(og.vega).toFixed(3)) : null,
        buildup: classifyBuildup(changePercent, oiChangePercent),
        synthetic: false,
    };
}

async function fetchContractsMeta(instrumentKey, token) {
    const cached = contractCache.get(instrumentKey);
    if (cached && Date.now() - cached.at < CONTRACT_CACHE_TTL_MS) {
        return cached;
    }
    const res = await fetch(
        `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(instrumentKey)}`,
        {
            headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(8000),
        }
    );
    if (!res.ok) return null;
    const json = await res.json();
    const list = Array.isArray(json?.data) ? json.data : [];
    const expiries = [...new Set(list.map((x) => x.expiry).filter(Boolean))].sort();
    const lotSize = list[0]?.lot_size != null ? Number(list[0].lot_size) : null;
    const out = { at: Date.now(), expiries, lotSize };
    contractCache.set(instrumentKey, out);
    return out;
}

async function getUpstoxOptionChain(symbol, requestedExpiry = null) {
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token) return null;

    const sym = String(symbol || "").trim().toUpperCase();
    const cacheKey = `${sym}|${requestedExpiry || ""}`;
    const cached = chainCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CHAIN_CACHE_TTL_MS) {
        return cached.payload;
    }
    if (chainInflight.has(cacheKey)) {
        return chainInflight.get(cacheKey);
    }

    const promise = (async () => {
        const map = await getEquityKeyMap();
        const eq = map.get(sym);
        if (!eq?.instrumentKey) return null;

        const meta = await fetchContractsMeta(eq.instrumentKey, token);
        if (!meta?.expiries?.length) return null;

        const today = todayIstStr();
        const activeExpiries = meta.expiries.filter((e) => e >= today);
        const expiries = activeExpiries.length ? activeExpiries : meta.expiries;
        const selectedExpiry =
            requestedExpiry && expiries.includes(requestedExpiry) ? requestedExpiry : expiries[0];

        const [chainRes, quoteRes] = await Promise.all([
            fetch(
                `https://api.upstox.com/v2/option/chain?instrument_key=${encodeURIComponent(eq.instrumentKey)}&expiry_date=${encodeURIComponent(selectedExpiry)}`,
                {
                    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
                    signal: AbortSignal.timeout(9000),
                }
            ),
            fetch(
                `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(eq.instrumentKey)}`,
                {
                    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
                    signal: AbortSignal.timeout(6000),
                }
            ).catch(() => null),
        ]);

        if (!chainRes.ok) return null;
        const chainJson = await chainRes.json();
        const rawRows = Array.isArray(chainJson?.data) ? chainJson.data : [];
        if (!rawRows.length) return null;

        let quoteObj = null;
        if (quoteRes?.ok) {
            const qJson = await quoteRes.json().catch(() => null);
            const vals = Object.values(qJson?.data || {});
            quoteObj = vals[0] || null;
        }

        const spotPrice =
            Number(rawRows[0]?.underlying_spot_price) ||
            Number(quoteObj?.last_price) ||
            eq.lastPrice ||
            0;

        let spotPrevClose = null;
        let spotChange = null;
        let spotChangePercent = null;
        if (quoteObj && spotPrice > 0 && quoteObj.net_change != null) {
            spotChange = Number(Number(quoteObj.net_change).toFixed(2));
            spotPrevClose = Number((spotPrice - spotChange).toFixed(2));
            if (spotPrevClose > 0) {
                spotChangePercent = Number(((spotChange / spotPrevClose) * 100).toFixed(2));
            }
        }

        const rows = rawRows
            .map((r) => {
                const ce = mapSide(r.call_options);
                const pe = mapSide(r.put_options);
                return {
                    strike: Number(r.strike_price),
                    iv: ce.iv ?? pe.iv ?? null,
                    ce,
                    pe,
                };
            })
            .sort((a, b) => a.strike - b.strike);

        const atmStrike = computeAtmStrike(
            rows.map((r) => r.strike),
            spotPrice
        );
        const maxPainStrike = computeMaxPain(
            rows.map((r) => ({ strike: r.strike, ceOi: r.ce.oi, peOi: r.pe.oi }))
        );
        const pcr = computePcr(rows.map((r) => ({ ceOi: r.ce.oi, peOi: r.pe.oi })));
        const atmRow = rows.find((r) => r.strike === atmStrike);
        const vix = atmRow?.ce?.iv || atmRow?.pe?.iv || null;
        const marketOpen = isNseMarketOpen();

        const payload = {
            symbol: sym,
            isUpstox: true,
            exchange: "NSE",
            spotPrice,
            spotPrevClose,
            spotChange,
            spotChangePercent,
            futurePrice: null,
            futureExpiry: null,
            futures: [],
            lotSize: meta.lotSize || 1,
            vix,
            vixPrevClose: null,
            vixChangePercent: null,
            atmStrike,
            maxPainStrike,
            pcr,
            expiries,
            selectedExpiry,
            daysToExpiry: daysToExpiry(selectedExpiry, today),
            rows,
            isHistorical: false,
            isLastDayFallback: !marketOpen,
            dataAsOfDate: today,
            marketStatus: {
                isOpen: marketOpen,
                feedConnected: true,
                liveDataFresh: true,
                timestamp: new Date().toISOString(),
            },
            timestamp: new Date().toISOString(),
            tradeDate: today,
            tradeTime: null,
        };

        chainCache.set(cacheKey, { at: Date.now(), payload });
        return payload;
    })();

    chainInflight.set(cacheKey, promise);
    try {
        return await promise;
    } finally {
        chainInflight.delete(cacheKey);
    }
}

module.exports = {
    getUpstoxOptionChain,
};
