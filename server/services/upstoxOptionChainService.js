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

const INDEX_KEYS = {
    NIFTY: { key: "NSE_INDEX|Nifty 50", exchange: "NSE" },
    BANKNIFTY: { key: "NSE_INDEX|Nifty Bank", exchange: "NSE" },
    FINNIFTY: { key: "NSE_INDEX|Nifty Fin Service", exchange: "NSE" },
    MIDCPNIFTY: { key: "NSE_INDEX|NIFTY MID SELECT", exchange: "NSE" },
    NIFTYNXT50: { key: "NSE_INDEX|Nifty Next 50", exchange: "NSE" },
    SENSEX: { key: "BSE_INDEX|SENSEX", exchange: "BSE" },
    BANKEX: { key: "BSE_INDEX|BANKEX", exchange: "BSE" },
    SENSEX50: { key: "BSE_INDEX|SENSEX50", exchange: "BSE" },
};
const INDIA_VIX_KEY = "NSE_INDEX|India VIX";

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
    const oiChangePercent = prevOi != null && prevOi > 0 ? Number(((oiChange / prevOi) * 100).toFixed(2)) : null;
    const changePercent = pctChange(ltp, prevClose);
    const volume = md.volume != null ? Number(md.volume) : 0;

    return {
        ltp,
        ts: Date.now(),
        changePercent,
        oi,
        prevOi,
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
        const indexMeta = INDEX_KEYS[sym] || null;
        let instrumentKey = indexMeta?.key || null;
        let exchange = indexMeta?.exchange || "NSE";
        let masterLastPrice = 0;

        if (!instrumentKey) {
            const map = await getEquityKeyMap();
            const eq = map.get(sym);
            if (!eq?.instrumentKey) return null;
            instrumentKey = eq.instrumentKey;
            masterLastPrice = eq.lastPrice || 0;
        }

        const meta = await fetchContractsMeta(instrumentKey, token);
        if (!meta?.expiries?.length) return null;

        const today = todayIstStr();
        const activeExpiries = meta.expiries.filter((e) => e >= today);
        const expiries = activeExpiries.length ? activeExpiries : meta.expiries;
        const selectedExpiry =
            requestedExpiry && expiries.includes(requestedExpiry) ? requestedExpiry : expiries[0];

        const quoteKeys = indexMeta ? `${instrumentKey},${INDIA_VIX_KEY}` : instrumentKey;
        const [chainRes, quoteRes] = await Promise.all([
            fetch(
                `https://api.upstox.com/v2/option/chain?instrument_key=${encodeURIComponent(instrumentKey)}&expiry_date=${encodeURIComponent(selectedExpiry)}`,
                {
                    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
                    signal: AbortSignal.timeout(9000),
                }
            ),
            fetch(
                `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(quoteKeys)}`,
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
        let vixQuoteObj = null;
        if (quoteRes?.ok) {
            const qJson = await quoteRes.json().catch(() => null);
            const entries = Object.values(qJson?.data || {});
            quoteObj = entries.find((x) => x?.instrument_token === instrumentKey) || entries[0] || null;
            vixQuoteObj = entries.find((x) => x?.instrument_token === INDIA_VIX_KEY) || null;
        }

        const spotPrice =
            Number(rawRows[0]?.underlying_spot_price) ||
            Number(quoteObj?.last_price) ||
            masterLastPrice ||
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

        // Compute synthetic future cleanly from ATM parity (never cross-contaminate symbols!)
        let futurePrice = null;
        if (atmRow?.ce?.ltp > 0 && atmRow?.pe?.ltp > 0 && atmStrike > 0) {
            futurePrice = Number((atmStrike + (atmRow.ce.ltp - atmRow.pe.ltp)).toFixed(2));
        } else if (spotPrice > 0) {
            futurePrice = Number(spotPrice.toFixed(2));
        }
        const futureExpiry = futurePrice != null ? selectedExpiry : null;

        let vix = vixQuoteObj?.last_price != null ? Number(Number(vixQuoteObj.last_price).toFixed(2)) : null;
        let vixPrevClose = null;
        let vixChangePercent = null;
        if (vix != null && vixQuoteObj?.net_change != null) {
            vixPrevClose = Number((vix - Number(vixQuoteObj.net_change)).toFixed(2));
            if (vixPrevClose > 0) {
                vixChangePercent = Number((((vix - vixPrevClose) / vixPrevClose) * 100).toFixed(2));
            }
        }
        if (vix == null) {
            vix = atmRow?.ce?.iv || atmRow?.pe?.iv || null;
        }
        const marketOpen = isNseMarketOpen();

        const payload = {
            symbol: sym,
            isUpstox: true,
            exchange,
            spotPrice,
            spotPrevClose,
            spotChange,
            spotChangePercent,
            futurePrice,
            futureExpiry,
            futures: futurePrice != null ? [{ expiry: selectedExpiry, price: futurePrice, oi: null, lastDate: today }] : [],
            lotSize: meta.lotSize || 1,
            vix,
            vixPrevClose,
            vixChangePercent,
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

const optionKeyMapCache = new Map(); // `${underlying}|${expiry}` -> { at, map: Map }
const optionCandleCache = new Map(); // `${instrumentKey}|${mode}` -> { at, bars }
const OPTION_KEY_TTL_MS = 15 * 60 * 1000;
const OPTION_CANDLE_TTL_MS = 15 * 1000;

function parseUpstoxOptionCandles(rawCandles, isDaily = false) {
    if (!Array.isArray(rawCandles) || !rawCandles.length) return [];
    const out = [];
    for (const row of rawCandles) {
        if (!Array.isArray(row) || row.length < 5) continue;
        const ts = String(row[0] || "");
        const day = ts.slice(0, 10);
        const timeStr = ts.slice(11, 19) || "00:00:00";
        const [y, m, d] = day.split("-").map(Number);
        if (!y || !m || !d) continue;
        const [hh, mm, ss] = timeStr.split(":").map(Number);
        const o = Number(row[1]);
        const h = Number(row[2]);
        const l = Number(row[3]);
        const c = Number(row[4]);
        const v = Number(row[5]) || 0;
        if (!(c > 0)) continue;
        const tday = Math.floor(Date.UTC(y, m - 1, d) / 1000);
        const t = isDaily ? tday : Math.floor(Date.UTC(y, m - 1, d, hh || 0, mm || 0, ss || 0) / 1000);
        out.push({ t, tday, day, o, h, l, c, v, isDailyMarker: isDaily });
    }
    return out.sort((a, b) => a.t - b.t);
}

async function resolveOptionInstrumentKey(underlying, expiry, strike, right) {
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token) return null;
    const sym = String(underlying || "").trim().toUpperCase();
    const exp = String(expiry || "").slice(0, 10);
    const rt = String(right || "").trim().toUpperCase();
    const strk = Number(strike);
    if (!sym || !exp || !Number.isFinite(strk) || (rt !== "CE" && rt !== "PE")) return null;

    const mapKey = `${sym}|${exp}`;
    let cached = optionKeyMapCache.get(mapKey);
    if (!cached || Date.now() - cached.at >= OPTION_KEY_TTL_MS) {
        const indexMeta = INDEX_KEYS[sym] || null;
        let underlyingKey = indexMeta?.key || null;
        if (!underlyingKey) {
            const eqMap = await getEquityKeyMap();
            underlyingKey = eqMap.get(sym)?.instrumentKey || null;
        }
        if (!underlyingKey) return null;

        const res = await fetch(
            `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(underlyingKey)}&expiry_date=${encodeURIComponent(exp)}`,
            {
                headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(8000),
            }
        ).catch(() => null);
        if (!res || !res.ok) return null;
        const json = await res.json().catch(() => null);
        const list = Array.isArray(json?.data) ? json.data : [];
        if (!list.length) return null;
        const map = new Map();
        for (const item of list) {
            const k = `${Number(item.strike_price)}|${String(item.instrument_type || "").toUpperCase()}`;
            if (item.instrument_key) map.set(k, item.instrument_key);
        }
        cached = { at: Date.now(), map };
        optionKeyMapCache.set(mapKey, cached);
    }

    return cached.map.get(`${strk}|${rt}`) || null;
}

/**
 * Fetches full-session real OHLCV candles (09:15–15:30 IST + exact volume) for an
 * active NSE/BSE option contract directly from Upstox historical-candle + intraday APIs.
 */
async function getUpstoxOptionContractBars(opt, isIntraday) {
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token || !opt || (opt.right !== "CE" && opt.right !== "PE")) return [];

    const instrumentKey = await resolveOptionInstrumentKey(opt.underlying, opt.expiry, opt.strike, opt.right);
    if (!instrumentKey) return [];
    return getUpstoxContractBarsByKey(instrumentKey, isIntraday);
}

// Real OHLCV candles for any active Upstox F&O instrument key (option or
// future): recent history + today's intraday session, 15s cache.
async function getUpstoxContractBarsByKey(instrumentKey, isIntraday) {
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token || !instrumentKey) return [];

    const cacheKey = `${instrumentKey}|${isIntraday ? "1m" : "1d"}`;
    const cached = optionCandleCache.get(cacheKey);
    if (cached && Date.now() - cached.at < OPTION_CANDLE_TTL_MS) {
        return cached.bars;
    }

    const encodedKey = encodeURIComponent(instrumentKey);
    const today = todayIstStr();
    const daysBack = isIntraday ? 14 : 365;
    const fromDt = new Date(Date.now() - daysBack * 86400000).toISOString().slice(0, 10);

    const urls = isIntraday
        ? [
              `https://api.upstox.com/v2/historical-candle/${encodedKey}/1minute/${today}/${fromDt}`,
              `https://api.upstox.com/v2/historical-candle/intraday/${encodedKey}/1minute`,
          ]
        : [`https://api.upstox.com/v2/historical-candle/${encodedKey}/day/${today}/${fromDt}`];

    const results = await Promise.all(
        urls.map((u) =>
            fetch(u, {
                headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(10000),
            })
                .then((r) => (r.ok ? r.json() : null))
                .catch(() => null)
        )
    );

    const byTime = new Map();
    for (const json of results) {
        for (const bar of parseUpstoxOptionCandles(json?.data?.candles, !isIntraday)) {
            byTime.set(bar.t, bar);
        }
    }

    // For daily bars, also fold today's live intraday session into today's daily candle.
    if (!isIntraday) {
        const intraJson = await fetch(`https://api.upstox.com/v2/historical-candle/intraday/${encodedKey}/1minute`, {
            headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(8000),
        })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);
        const intraBars = parseUpstoxOptionCandles(intraJson?.data?.candles, false);
        if (intraBars.length) {
            const first = intraBars[0];
            let o = first.o,
                h = first.h,
                l = first.l,
                c = first.c,
                v = 0;
            for (const b of intraBars) {
                h = Math.max(h, b.h);
                l = Math.min(l, b.l);
                c = b.c;
                v += b.v || 0;
            }
            byTime.set(first.tday, { t: first.tday, tday: first.tday, day: first.day, o, h, l, c, v, isDailyMarker: true });
        }
    }

    const bars = [...byTime.values()].sort((a, b) => a.t - b.t);
    if (bars.length > 0) {
        optionCandleCache.set(cacheKey, { at: Date.now(), bars });
        if (optionCandleCache.size > 300) {
            optionCandleCache.delete(optionCandleCache.keys().next().value);
        }
    }
    return bars;
}


// -- index/stock FUTURES (NSE only: the Upstox master downloaded here is
// -- Upstox future contract key resolver (supports NSE.csv.gz + BSE.json.gz) --
const upstoxInstruments = require("./upstoxInstrumentMaster");
let futureKeyMap = null; // `${SYMBOL}|${YYYY-MM-DD}` -> instrument_key
let futureKeyMapFrom = null;
let futureKeyMapAt = 0;
let bseFutureKeyMap = null; // `${SYMBOL}|${YYYY-MM-DD}` -> instrument_key (BSE_FO: SENSEX, BANKEX)
let bseFutureKeyMapAt = 0;
let bseFutureInflight = null;

async function getBseFutureKeyMap() {
    if (bseFutureKeyMap && Date.now() - bseFutureKeyMapAt < MASTER_TTL_MS) {
        return bseFutureKeyMap;
    }
    if (bseFutureInflight) return bseFutureInflight;
    bseFutureInflight = (async () => {
        try {
            const res = await fetch("https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz", {
                signal: AbortSignal.timeout(15000),
            });
            if (!res.ok) return bseFutureKeyMap || new Map();
            const buf = Buffer.from(await res.arrayBuffer());
            const list = JSON.parse(zlib.gunzipSync(buf).toString("utf8"));
            const map = new Map();
            for (const x of Array.isArray(list) ? list : []) {
                if (x?.segment !== "BSE_FO" || String(x?.instrument_type || "").toUpperCase() !== "FUT") continue;
                const key = x.instrument_key;
                const e = normalizeCsvExpiry(x.expiry);
                if (!key || !e) continue;
                for (const raw of [x.name, x.underlying_symbol]) {
                    const s2 = String(raw || "").toUpperCase().replace(/\s+/g, "");
                    if (s2) map.set(`${s2}|${e}`, key);
                }
            }
            bseFutureKeyMap = map;
            bseFutureKeyMapAt = Date.now();
            return map;
        } catch {
            return bseFutureKeyMap || new Map();
        } finally {
            bseFutureInflight = null;
        }
    })();
    return bseFutureInflight;
}

function normalizeCsvExpiry(raw) {
    const v = String(raw || "").trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
    if (/^\d{10,13}$/.test(v)) {
        const ms = v.length === 13 ? Number(v) : Number(v) * 1000;
        // Exchange expiry timestamps are IST; shift so the IST calendar date comes out.
        const d = new Date(ms + 5.5 * 3600 * 1000);
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    }
    return null;
}

async function resolveFutureInstrumentKey(underlying, expiry) {
    if (!process.env.UPSTOX_ACCESS_TOKEN) return null;
    const sym = String(underlying || "").trim().toUpperCase();
    const exp = String(expiry || "").slice(0, 10);
    if (!sym || !/^\d{4}-\d{2}-\d{2}$/.test(exp)) return null;

    // Fast path for BSE index futures (SENSEX / BANKEX) which aren't present in NSE.csv.gz.
    if (sym === "SENSEX" || sym === "BANKEX") {
        const bseMap = await getBseFutureKeyMap();
        const bseHit = bseMap.get(`${sym}|${exp}`);
        if (bseHit) return bseHit;
    }

    let csvPath;
    try {
        csvPath = await upstoxInstruments.downloadInstruments();
    } catch {
        const bseMap = await getBseFutureKeyMap();
        return bseMap.get(`${sym}|${exp}`) || null;
    }
    if (!futureKeyMap || futureKeyMapFrom !== csvPath || Date.now() - futureKeyMapAt > MASTER_TTL_MS) {
        const text = fs.readFileSync(csvPath, "utf8");
        const lines = text.split("\n").filter((l) => l.trim().length);
        const header = (lines[0] || "").split(",").map((h) => h.trim().replace(/^"(.*)"$/, "$1").toLowerCase());
        const col = (name) => header.indexOf(name);
        const iKey = col("instrument_key");
        const iTs = col("tradingsymbol");
        const iName = col("name");
        const iExp = col("expiry");
        const iType = col("instrument_type");
        const map = new Map();
        for (let i = 1; i < lines.length; i++) {
            const cells = lines[i].split(",").map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
            const type = String(cells[iType] || "").toUpperCase();
            if (type !== "FUTIDX" && type !== "FUTSTK" && type !== "FUT") continue;
            const key = cells[iKey];
            const e = normalizeCsvExpiry(cells[iExp]);
            if (!key || !e) continue;
            const fromTs = String(cells[iTs] || "").toUpperCase().replace(/\s+/g, "").replace(/\d{2}[A-Z]{3}FUT$/, "");
            const fromName = String(cells[iName] || "").toUpperCase().replace(/\s+/g, "");
            for (const s2 of new Set([fromTs, fromName])) {
                if (s2) map.set(`${s2}|${e}`, key);
            }
        }
        futureKeyMap = map;
        futureKeyMapFrom = csvPath;
        futureKeyMapAt = Date.now();
    }
    return futureKeyMap.get(`${sym}|${exp}`) || null;
}

async function getUpstoxFutureContractBars(fut, isIntraday) {
    if (!fut || fut.right !== "FUT") return [];
    const key = await resolveFutureInstrumentKey(fut.underlying, fut.expiry).catch(() => null);
    if (!key) return [];
    return getUpstoxContractBarsByKey(key, isIntraday);
}

// Previous trading day EOD OI never changes intraday — cache for 30 minutes per symbol/expiry/day.
const prevOiMapCache = new Map(); // `${sym}|${exp}|${today}` -> { at, map }
const prevOiInflight = new Map();
const PREV_OI_TTL_MS = 30 * 60 * 1000;

async function getUpstoxPrevOiMap(symbol, expiry) {
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token || !symbol || !expiry) return null;
    const sym = String(symbol).trim().toUpperCase();
    const exp = String(expiry).slice(0, 10);
    const today = todayIstStr();
    const key = `${sym}|${exp}|${today}`;

    const cached = prevOiMapCache.get(key);
    if (cached && Date.now() - cached.at < PREV_OI_TTL_MS) {
        return cached.map;
    }
    if (prevOiInflight.has(key)) return prevOiInflight.get(key);

    const task = (async () => {
        try {
            const chain = await getUpstoxOptionChain(sym, exp);
            if (!chain?.rows?.length) return null;
            const map = {};
            for (const row of chain.rows) {
                const s = Number(row.strike);
                map[s] = {
                    cePrevOi: row.ce?.prevOi != null ? Number(row.ce.prevOi) : null,
                    pePrevOi: row.pe?.prevOi != null ? Number(row.pe.prevOi) : null,
                };
            }
            prevOiMapCache.set(key, { at: Date.now(), map });
            if (prevOiMapCache.size > 100) {
                prevOiMapCache.delete(prevOiMapCache.keys().next().value);
            }
            return map;
        } catch {
            return null;
        } finally {
            prevOiInflight.delete(key);
        }
    })();

    prevOiInflight.set(key, task);
    return task;
}

module.exports = {
    getUpstoxOptionChain,
    getUpstoxPrevOiMap,
    resolveOptionInstrumentKey,
    getUpstoxOptionContractBars,
    getUpstoxFutureContractBars,
    resolveFutureInstrumentKey,
};
