// services/upstoxQuoteService.js — Real-time Upstox Market Quote service with DB fallback and TTL cache.
const https = require("https");
const db = require("../config/db");
const upstoxInstruments = require("./upstoxInstrumentMaster");

const BASE_URL = process.env.UPSTOX_API_BASE_URL || "https://api.upstox.com/v2";
const CACHE_TTL_MS = 3000; // 3-second cache for active live quotes
const BATCH_CONCURRENCY = 4; // parallel quote batches (Upstox allows ~50 req/s)

const quoteCache = new Map(); // instrumentKey -> { data, timestamp }

// 7 Major Index instrument keys in Upstox
const MAJOR_INDEX_KEYS = {
    NIFTY: "NSE_INDEX|Nifty 50",
    BANKNIFTY: "NSE_INDEX|Nifty Bank",
    FINNIFTY: "NSE_INDEX|Nifty Fin Service",
    MIDCPNIFTY: "NSE_INDEX|NIFTY MID SELECT",
    NIFTYNXT50: "NSE_INDEX|Nifty Next 50",
    SENSEX: "BSE_INDEX|SENSEX",
    BANKEX: "BSE_INDEX|BANKEX",
};

// Well-known NSE Sectoral Index tokens in Upstox
const SECTOR_INDEX_KEYS = {
    "NIFTY 50": "NSE_INDEX|Nifty 50",
    "NIFTY BANK": "NSE_INDEX|Nifty Bank",
    "NIFTY IT": "NSE_INDEX|Nifty IT",
    "NIFTY AUTO": "NSE_INDEX|Nifty Auto",
    "NIFTY FMCG": "NSE_INDEX|Nifty FMCG",
    "NIFTY PHARMA": "NSE_INDEX|Nifty Pharma",
    "NIFTY METAL": "NSE_INDEX|Nifty Metal",
    "NIFTY REALTY": "NSE_INDEX|Nifty Realty",
    "NIFTY ENERGY": "NSE_INDEX|Nifty Energy",
    "NIFTY FINANCIAL SERVICES": "NSE_INDEX|Nifty Fin Service",
    "NIFTY MEDIA": "NSE_INDEX|Nifty Media",
    "NIFTY PSU BANK": "NSE_INDEX|Nifty PSU Bank",
    "NIFTY PVT BANK": "NSE_INDEX|Nifty Pvt Bank",
    // These 3 keys were corrected on 2026-12-13 after a real probe against
    // the live Upstox API (via rrgService.js's RRG snapshot) returned
    // "Invalid Instrument key"/"Instrument key is of invalid format" for the
    // previous guesses ("Nifty Healthcare", "Nifty Oil and Gas", and a
    // missing Consr Durbl key entirely) — Upstox's real index-name casing
    // for these three is ALL CAPS, unlike the Title Case most other entries
    // above use. Confirmed live: NSE_INDEX|NIFTY HEALTHCARE,
    // NSE_INDEX|NIFTY CONSR DURBL, and NSE_INDEX|NIFTY OIL AND GAS each
    // returned real candles; the Title Case variants and "Oil & Gas" with
    // an ampersand did not. Same "test it, don't trust it" lesson as
    // CLAUDE.md Gotcha #13.
    "NIFTY HEALTHCARE": "NSE_INDEX|NIFTY HEALTHCARE",
    "NIFTY CONSUMPTION": "NSE_INDEX|Nifty Consumption",
    "NIFTY INFRA": "NSE_INDEX|Nifty Infra",
    "NIFTY COMMODITIES": "NSE_INDEX|Nifty Commodities",
    "NIFTY OIL & GAS": "NSE_INDEX|NIFTY OIL AND GAS",
    "NIFTY CONSR DURBL": "NSE_INDEX|NIFTY CONSR DURBL",
    "SENSEX": "BSE_INDEX|SENSEX",
    "NIFTY MIDCAP 100": "NSE_INDEX|NIFTY MIDCAP 100",
    "NIFTY CHEMICALS": "NSE_INDEX|Nifty Chemicals",
    "NIFTY DEFENCE": "NSE_INDEX|Nifty Ind Defence",
    "NIFTY CAPITAL MRKT": "NSE_INDEX|Nifty Capital Mkt",
    "NIFTY SERVICES": "NSE_INDEX|Nifty Serv Sector",
    // Key Broad Market Indices (NSE + BSE) for Market Map / Sector Performance dropdown
    "NIFTY 100": "NSE_INDEX|Nifty 100",
    "NIFTY 200": "NSE_INDEX|Nifty 200",
    "NIFTY 500": "NSE_INDEX|Nifty 500",
    "NIFTY SMLCAP 100": "NSE_INDEX|NIFTY SMLCAP 100",
    "NIFTY ALPHA 50": "NSE_INDEX|NIFTY Alpha 50",
    "BSE 100": "BSE_INDEX|BSE100",
    "BSE100": "BSE_INDEX|BSE100",
    "BSE 200": "BSE_INDEX|BSE200",
    "BSE200": "BSE_INDEX|BSE200",
    "BSE 500": "BSE_INDEX|BSE500",
    "BSE500": "BSE_INDEX|BSE500",
    "BSE MIDCAP": "BSE_INDEX|MID150",
    "BSE SMALLCAP": "BSE_INDEX|SML250",
    "BSE SNSX50": "BSE_INDEX|SENSEX50",
    "SENSEX50": "BSE_INDEX|SENSEX50",
    // BSE Sector Indices
    "BSE INDUSTRIALS": "BSE_INDEX|INDSTR",
    "BSE IT": "BSE_INDEX|BSEIT",
    "BSE TELECOM": "BSE_INDEX|TELCOM",
    "BSE AUTO": "BSE_INDEX|AUTO",
    "BSE CAPITAL GOODS": "BSE_INDEX|BSECG",
    "BSE CONSR DURBL": "BSE_INDEX|BSECD",
    "BSE METAL": "BSE_INDEX|METAL",
    "BSE OIL & GAS": "BSE_INDEX|OILGAS",
    "BSE POWER": "BSE_INDEX|POWER",
    "BSE REALTY": "BSE_INDEX|REALTY",
};

/**
 * Fetch raw quotes from Upstox API for a list of instrument keys.
 * Upstox allows up to 500 keys per request in comma-separated query param.
 */
async function fetchRawUpstoxQuotes(instrumentKeys) {
    if (!instrumentKeys || !instrumentKeys.length) return {};
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token) {
        console.warn("[UpstoxQuote] No UPSTOX_ACCESS_TOKEN configured — falling back to database");
        return {};
    }

    const uncachedKeys = [];
    const now = Date.now();
    const result = {};

    for (const key of instrumentKeys) {
        const cached = quoteCache.get(key);
        if (cached && now - cached.timestamp < CACHE_TTL_MS) {
            result[key] = cached.data;
        } else {
            uncachedKeys.push(key);
        }
    }

    if (!uncachedKeys.length) return result;

    // Fetch in batches of 100, a few batches in flight at once — sequential
    // batches made a ~1200-symbol scan take 12+ round trips (10-15s cold).
    const batchSize = 100;
    const batches = [];
    for (let i = 0; i < uncachedKeys.length; i += batchSize) {
        batches.push(uncachedKeys.slice(i, i + batchSize));
    }
    let next = 0;
    const worker = async () => {
        while (next < batches.length) {
            await fetchBatch(batches[next++]);
        }
    };
    await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, batches.length) }, worker));

    return result;

    async function fetchBatch(batch) {
        const encodedKeys = batch.map((k) => encodeURIComponent(k)).join(",");
        const path = `/v2/market-quote/quotes?instrument_key=${encodedKeys}`;

        try {
            const data = await new Promise((resolve, reject) => {
                const req = https.request(
                    {
                        hostname: "api.upstox.com",
                        path,
                        method: "GET",
                        headers: {
                            Accept: "application/json",
                            Authorization: `Bearer ${token}`,
                        },
                        timeout: 5000,
                    },
                    (res) => {
                        let body = "";
                        res.on("data", (chunk) => (body += chunk));
                        res.on("end", () => {
                            if (res.statusCode === 200) {
                                try {
                                    const parsed = JSON.parse(body);
                                    resolve(parsed.data || {});
                                } catch (e) {
                                    reject(e);
                                }
                            } else {
                                reject(new Error(`Upstox API returned ${res.statusCode}: ${body.slice(0, 150)}`));
                            }
                        });
                    }
                );
                req.on("error", reject);
                req.on("timeout", () => {
                    req.destroy();
                    reject(new Error("Upstox quote request timed out"));
                });
                req.end();
            });

            // Map data into result & cache
            // Upstox response keys are like "NSE_EQ:RELIANCE" or "NSE_INDEX:Nifty 50"
            // — i.e. keyed by exchange:tradingsymbol, NOT by the instrument_key we
            // requested (equities are requested as "NSE_EQ|INE..." ISIN-style keys).
            // Indices happen to look up fine because their keys use a human-readable
            // name that coincides with the response key, but every equity silently
            // missed this lookup and fell back to stale DB data. The quote object's
            // own `instrument_token` field always equals the requested instrument_key,
            // so key the result by that too.
            Object.entries(data).forEach(([respKey, quote]) => {
                const normKey = respKey.replace(":", "|");
                result[normKey] = quote;
                result[respKey] = quote;
                quoteCache.set(normKey, { data: quote, timestamp: now });
                quoteCache.set(respKey, { data: quote, timestamp: now });
                if (quote.instrument_token) {
                    result[quote.instrument_token] = quote;
                    quoteCache.set(quote.instrument_token, { data: quote, timestamp: now });
                }
            });
        } catch (err) {
            console.error("[UpstoxQuote] Batch fetch error:", err.message);
        }
    }
}

/**
 * Get quotes for equity symbols. Resolves symbol -> instrument_key -> Upstox Quote,
 * with graceful database fallback from ohlcv_data.
 */
async function getQuotesForSymbols(symbols) {
    const normSymbols = (symbols || []).map((s) => s.toUpperCase());
    if (!normSymbols.length) return {};

    const keyMap = await upstoxInstruments.getEquityInstrumentKeyMap().catch(() => new Map());
    const instrumentKeys = [];
    const symbolToKey = {};

    normSymbols.forEach((sym) => {
        let key = MAJOR_INDEX_KEYS[sym] || SECTOR_INDEX_KEYS[sym] || keyMap.get(sym);
        if (key) {
            instrumentKeys.push(key);
            symbolToKey[sym] = key;
        }
    });

    const liveQuotes = await fetchRawUpstoxQuotes(instrumentKeys);

    // Build normalized quote response
    const output = {};
    const missingInLive = [];

    for (const sym of normSymbols) {
        const key = symbolToKey[sym];
        let q = key ? liveQuotes[key] || liveQuotes[key.replace("|", ":")] : null;

        if (q && q.last_price != null) {
            const close = q.ohlc?.close || q.last_price;
            const change = q.net_change ?? (q.last_price - close);
            const pChange = close > 0 ? (change / close) * 100 : 0;

            output[sym] = {
                symbol: sym,
                name: q.symbol !== "NA" && q.symbol ? q.symbol : sym,
                price: Number(q.last_price),
                change: Number(change.toFixed(2)),
                pChange: Number(pChange.toFixed(2)),
                open: q.ohlc?.open != null ? Number(q.ohlc.open) : null,
                high: q.ohlc?.high != null ? Number(q.ohlc.high) : null,
                low: q.ohlc?.low != null ? Number(q.ohlc.low) : null,
                close: q.ohlc?.close != null ? Number(q.ohlc.close) : null,
                volume: q.volume || 0,
                avgPrice: q.average_price || null,
                lastTradeTime: q.last_trade_time ? new Date(Number(q.last_trade_time)).toISOString() : null,
                source: "upstox_live",
            };
        } else {
            missingInLive.push(sym);
        }
    }

    // DB Fallback for any missing symbols — aggregate full day OHLC + actual max_time in IST (+05:30)
    if (missingInLive.length > 0) {
        try {
            const placeholders = missingInLive.map(() => "?").join(",");
            const sql = `
                SELECT
                    d.symbol,
                    d.trade_date,
                    d.day_high,
                    d.day_low,
                    d.day_vol,
                    d.first_time,
                    d.last_time,
                    o_open.open AS day_open,
                    o_close.close AS day_close
                FROM (
                    SELECT
                        o1.symbol,
                        o1.trade_date,
                        MAX(o1.high) AS day_high,
                        MIN(o1.low) AS day_low,
                        SUM(o1.volume) AS day_vol,
                        MIN(o1.trade_time) AS first_time,
                        MAX(o1.trade_time) AS last_time
                    FROM ohlcv_data o1
                    JOIN (
                        SELECT symbol, MAX(trade_date) AS max_date
                        FROM ohlcv_data
                        WHERE symbol IN (${placeholders})
                        GROUP BY symbol
                    ) o2 ON o1.symbol = o2.symbol AND o1.trade_date = o2.max_date
                    GROUP BY o1.symbol, o1.trade_date
                ) d
                LEFT JOIN ohlcv_data o_open
                    ON o_open.symbol = d.symbol AND o_open.trade_date = d.trade_date AND o_open.trade_time = d.first_time
                LEFT JOIN ohlcv_data o_close
                    ON o_close.symbol = d.symbol AND o_close.trade_date = d.trade_date AND o_close.trade_time = d.last_time
            `;
            const rows = await db.query(sql, missingInLive);

            rows.forEach((r) => {
                const open = Number(r.day_open ?? r.day_close);
                const close = Number(r.day_close);
                const high = Number(r.day_high);
                const low = Number(r.day_low);
                const change = close - open;
                const pChange = open > 0 ? (change / open) * 100 : 0;
                const lastTime = String(r.last_time || "15:30:00").slice(0, 8);
                // ohlcv_data trade_date/trade_time are IST wall-clock strings; encode explicit +05:30 offset
                const istIso = new Date(`${r.trade_date}T${lastTime}+05:30`).toISOString();

                output[r.symbol] = {
                    symbol: r.symbol,
                    name: r.symbol,
                    price: close,
                    change: Number(change.toFixed(2)),
                    pChange: Number(pChange.toFixed(2)),
                    open,
                    high,
                    low,
                    close,
                    volume: Number(r.day_vol || 0),
                    avgPrice: Number(((open + close + high + low) / 4).toFixed(2)),
                    lastTradeTime: istIso,
                    source: "database",
                };
            });
        } catch (err) {
            console.error("[UpstoxQuote] DB fallback error:", err.message);
        }
    }

    return output;
}

/**
 * Fetch sector indices live quotes
 */
async function getSectorQuotes() {
    const keys = Object.values(SECTOR_INDEX_KEYS);
    const rawQuotes = await fetchRawUpstoxQuotes(keys);
    const result = [];

    for (const [name, key] of Object.entries(SECTOR_INDEX_KEYS)) {
        const q = rawQuotes[key] || rawQuotes[key.replace("|", ":")];
        if (q && q.last_price != null) {
            const close = q.ohlc?.close || q.last_price;
            const change = q.net_change ?? (q.last_price - close);
            const pChange = close > 0 ? (change / close) * 100 : 0;
            result.push({
                key: name.replace(/\s+/g, "_"),
                label: name,
                price: Number(q.last_price),
                change: Number(change.toFixed(2)),
                pChange: Number(pChange.toFixed(2)),
                open: q.ohlc?.open ?? null,
                high: q.ohlc?.high ?? null,
                low: q.ohlc?.low ?? null,
                close: q.ohlc?.close ?? null,
                lastTradeTime: q.last_trade_time ? new Date(Number(q.last_trade_time)).toISOString() : null,
                source: "upstox_live",
            });
        }
    }

    return result;
}

module.exports = {
    fetchRawUpstoxQuotes,
    getQuotesForSymbols,
    getSectorQuotes,
    SECTOR_INDEX_KEYS,
};
