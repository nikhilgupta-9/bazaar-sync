// server/services/deltaExchangeService.js — Real-Time Delta Exchange Derivatives Integration
// Live Option Chain, Greeks, Expiries, Spot Index, and Order Book for BTC, ETH, SOL, etc.
const https = require("https");
const zlib = require("zlib");

const DELTA_INDIA_URL = "https://api.india.delta.exchange";
const DELTA_GLOBAL_URL = "https://api.delta.exchange";

// Real fix (2026-11-11): plain https.get() opened a brand-new TCP+TLS
// connection for every call — on this environment's network that handshake
// alone was costing several seconds on top of the actual download, and it
// was paid again on every single refetch. A keep-alive agent reuses the
// connection across the tickers/products refetches that happen every few
// seconds, so only the very first request in a while pays handshake cost.
const keepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 10 });

let tickersCache = { data: null, timestamp: 0 };
let productsCache = { data: null, timestamp: 0 };
// Real fix (2026-11-11): Delta's own /v2/tickers and /v2/products responses
// are large exchange-wide dumps (products alone ~1.2MB) that routinely take
// 5-10s to arrive from this environment's network. The previous 2s TTL was
// SHORTER than that fetch latency, which meant the cache could never
// actually be hit — every single request paid the full 5-10s tax, every
// time. Fixed with a realistic TTL plus stale-while-revalidate: an expired
// cache entry is still served immediately while a background refetch
// updates it, so a user only ever waits on the very first cold request.
const TICKERS_TTL_MS = 3000; // price/greeks move fast; refresh often, but reuse in-flight
const PRODUCTS_TTL_MS = 5 * 60 * 1000; // strikes/expiries/contract metadata rarely change intraday
let tickersInFlight = null;
let productsInFlight = null;

function fetchJson(url) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, {
            agent: keepAliveAgent,
            headers: {
                "User-Agent": "BazaarSync-DeltaClient/1.0",
                "Accept": "application/json",
                "Accept-Encoding": "gzip, deflate",
            },
            // Raised from 8000: a cold connection to Delta's API has been
            // observed taking 9-11s end-to-end from this environment, which
            // is longer than the old timeout — every cold fetch was failing
            // outright, not just slow. The keep-alive agent above means this
            // ceiling is only ever actually approached on the first request.
            timeout: 15000,
        }, (res) => {
            if (res.statusCode !== 200) {
                let body = "";
                res.on("data", c => body += c);
                res.on("end", () => reject(new Error(`Delta API HTTP ${res.statusCode}: ${body.slice(0, 100)}`)));
                return;
            }
            const encoding = res.headers["content-encoding"];
            let stream = res;
            if (encoding === "gzip") stream = res.pipe(zlib.createGunzip());
            else if (encoding === "deflate") stream = res.pipe(zlib.createInflate());

            const chunks = [];
            stream.on("data", (chunk) => chunks.push(chunk));
            stream.on("end", () => {
                try {
                    resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
                } catch (e) {
                    reject(new Error(`Delta JSON parse error: ${e.message}`));
                }
            });
            stream.on("error", reject);
        });
        req.on("error", reject);
        req.on("timeout", () => {
            req.destroy();
            reject(new Error("Delta API request timeout"));
        });
    });
}

/**
 * Get all live tickers from Delta Exchange.
 * Stale-while-revalidate: a fresh (within TTL) cache hit returns instantly.
 * An expired-but-present cache still returns instantly while a background
 * refetch brings it current — only a genuinely cold cache blocks the caller.
 */
async function getAllTickers() {
    const now = Date.now();
    const fresh = tickersCache.data && (now - tickersCache.timestamp < TICKERS_TTL_MS);
    if (fresh) return tickersCache.data;

    const refetch = async () => {
        if (tickersInFlight) return tickersInFlight;
        tickersInFlight = (async () => {
            try {
                // Fetch from India and Global in parallel to get full coverage of all active Delta tickers
                const results = await Promise.allSettled([
                    fetchJson(`${DELTA_INDIA_URL}/v2/tickers`),
                    fetchJson(`${DELTA_GLOBAL_URL}/v2/tickers`),
                ]);
                const mergedMap = new Map();
                for (const res of results) {
                    if (res.status === "fulfilled" && Array.isArray(res.value?.result)) {
                        for (const t of res.value.result) {
                            if (t.symbol && !mergedMap.has(t.symbol)) {
                                mergedMap.set(t.symbol, t);
                            }
                        }
                    }
                }
                const mergedList = Array.from(mergedMap.values());
                if (mergedList.length > 0) {
                    tickersCache = { data: mergedList, timestamp: Date.now() };
                    return mergedList;
                }
                return tickersCache.data || [];
            } finally {
                tickersInFlight = null;
            }
        })();
        return tickersInFlight;
    };

    if (tickersCache.data) {
        // Stale but present: serve it now, refresh in the background.
        refetch().catch(() => {});
        return tickersCache.data;
    }
    // Cold cache: nothing to serve yet, must wait for the real fetch.
    return refetch();
}

/**
 * Get all active products from Delta Exchange.
 * Same stale-while-revalidate shape as getAllTickers() — products (strikes,
 * expiries, contract metadata) change far less often, hence the longer TTL.
 */
async function getAllProducts() {
    const now = Date.now();
    const fresh = productsCache.data && (now - productsCache.timestamp < PRODUCTS_TTL_MS);
    if (fresh) return productsCache.data;

    const refetch = async () => {
        if (productsInFlight) return productsInFlight;
        productsInFlight = (async () => {
            try {
                // Fetch from India and Global in parallel to get full coverage of all active Delta products & full expiries
                const results = await Promise.allSettled([
                    fetchJson(`${DELTA_INDIA_URL}/v2/products`),
                    fetchJson(`${DELTA_GLOBAL_URL}/v2/products`),
                ]);
                const mergedMap = new Map();
                for (const res of results) {
                    if (res.status === "fulfilled" && Array.isArray(res.value?.result)) {
                        for (const p of res.value.result) {
                            if (p.symbol && !mergedMap.has(p.symbol)) {
                                mergedMap.set(p.symbol, p);
                            }
                        }
                    }
                }
                const mergedList = Array.from(mergedMap.values());
                if (mergedList.length > 0) {
                    productsCache = { data: mergedList, timestamp: Date.now() };
                    return mergedList;
                }
                return productsCache.data || [];
            } finally {
                productsInFlight = null;
            }
        })();
        return productsInFlight;
    };

    if (productsCache.data) {
        refetch().catch(() => {});
        return productsCache.data;
    }
    return refetch();
}

/**
 * Prefetch both caches once, ideally at server boot, so the first real
 * request against /api/crypto/option-chain doesn't pay Delta's 5-10s cold
 * fetch itself. Safe to call repeatedly — getAllTickers/getAllProducts
 * already dedupe concurrent in-flight fetches.
 */
async function warmCryptoCache() {
    await Promise.allSettled([getAllTickers(), getAllProducts()]);
}

/**
 * Format timestamp into standard Delta expiry string (e.g. "05 Oct 26" or "11 Oct 26")
 */
function formatExpiryPill(dateStrOrTs) {
    const d = new Date(dateStrOrTs);
    const day = String(d.getUTCDate()).padStart(2, "0");
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const month = months[d.getUTCMonth()];
    const yr = String(d.getUTCFullYear()).slice(-2);
    return `${day} ${month} ${yr}`;
}

/**
 * Format time to expiry countdown string (e.g. "1d:2h:27m")
 */
function getTimeToExpiry(settlementTimeStr) {
    if (!settlementTimeStr) return "";
    const diffMs = new Date(settlementTimeStr).getTime() - Date.now();
    if (diffMs <= 0) return "Expired";
    const days = Math.floor(diffMs / (24 * 60 * 60 * 1000));
    const hours = Math.floor((diffMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
    const mins = Math.floor((diffMs % (60 * 60 * 1000)) / (60 * 1000));
    if (days > 0) return `${days}d:${hours}h:${mins}m`;
    return `${hours}h:${mins}m`;
}

/**
 * Build Full Live Option Chain for Crypto Underlying (BTC, ETH, SOL, etc.)
 */
async function getCryptoOptionChain(underlying = "BTC", selectedExpiry = null) {
    const cleanAsset = underlying.toUpperCase().replace(/USD|USDT/g, "");
    const [tickers, products] = await Promise.all([getAllTickers(), getAllProducts()]);

    // 1. Determine Spot Index Price and metadata
    let spotPrice = 0;
    let spot24hChange = 0;
    let spot24hVol = 0;

    // Look for spot / perpetual futures ticker (e.g. BTCUSDT, ETHUSDT, SOLUSDT)
    const spotTicker = tickers.find(t => 
        t.contract_type === "perpetual_futures" && (t.symbol === `${cleanAsset}USDT` || t.symbol === `${cleanAsset}USD`)
    ) || tickers.find(t => 
        t.contract_type === "spot" && (t.symbol === `${cleanAsset}_USDT` || t.symbol === `${cleanAsset}USDT`)
    ) || tickers.find(t => 
        (t.symbol === `${cleanAsset}USDT` || t.symbol === `${cleanAsset}USD`) && !t.symbol.startsWith("C-") && !t.symbol.startsWith("P-")
    );

    if (spotTicker) {
        spotPrice = parseFloat(spotTicker.spot_price || spotTicker.mark_price || spotTicker.close || 0);
        spot24hChange = parseFloat(spotTicker.mark_change_24h || spotTicker.ltp_change_24h || 0);
        spot24hVol = parseFloat(spotTicker.turnover_usd || spotTicker.volume || 0);
    }

    // Look for perpetual futures ticker (e.g. BTCUSD, BTCUSDT)
    const futTicker = tickers.find(t => 
        t.contract_type === "perpetual_futures" && (t.symbol === `${cleanAsset}USD` || t.symbol === `${cleanAsset}USDT`)
    );
    const futPrice = futTicker 
        ? parseFloat(futTicker.mark_price || futTicker.close || futTicker.spot_price || spotPrice) 
        : (spotPrice || 85000);
    const futChange = futTicker 
        ? parseFloat(futTicker.mark_change_24h || futTicker.ltp_change_24h || spot24hChange) 
        : spot24hChange;
    const futSymbol = futTicker?.symbol || `${cleanAsset}USD`;
    const futFunding = futTicker?.funding_rate ? parseFloat(futTicker.funding_rate) : 0.0001;
    const futBasis = futPrice && spotPrice ? parseFloat((futPrice - spotPrice).toFixed(2)) : 0;

    // 2. Filter options products for this asset
    const assetProducts = products.filter(p => 
        (p.contract_type === "call_options" || p.contract_type === "put_options") &&
        (p.underlying_asset?.symbol === cleanAsset || p.symbol?.includes(`-${cleanAsset}-`)) &&
        p.state === "live"
    );

    // Map tickers by symbol for quick lookup
    const tickerMap = new Map();
    for (const t of tickers) {
        if (t.symbol) tickerMap.set(t.symbol, t);
    }

    // 3. Extract unique expiries
    const expiryMap = new Map(); // key: settlement_time (ISO), value: formatted label
    for (const p of assetProducts) {
        if (p.settlement_time) {
            const rawTime = p.settlement_time;
            if (!expiryMap.has(rawTime)) {
                const diffMs = new Date(rawTime).getTime() - Date.now();
                const dte = Math.max(0, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
                expiryMap.set(rawTime, {
                    raw: rawTime,
                    label: formatExpiryPill(rawTime),
                    timeToExpiry: getTimeToExpiry(rawTime),
                    dte,
                    timestamp: new Date(rawTime).getTime()
                });
            }
        }
    }

    const sortedExpiries = Array.from(expiryMap.values()).sort((a, b) => a.timestamp - b.timestamp);

    // Determine target expiry
    let activeExpiry = sortedExpiries[0]?.raw || null;
    if (selectedExpiry) {
        const selStr = String(selectedExpiry).trim();
        const selNorm = selStr.slice(0, 10);
        const match = sortedExpiries.find(e => 
            e.raw === selStr || 
            e.label.toLowerCase() === selStr.toLowerCase() ||
            (e.raw && e.raw.slice(0, 10) === selNorm)
        );
        if (match) activeExpiry = match.raw;
    }

    const activeExpiryMeta = sortedExpiries.find(e => e.raw === activeExpiry) || sortedExpiries[0] || null;

    // 4. Group calls and puts by strike price for the active expiry
    const strikeMap = new Map();

    for (const p of assetProducts) {
        if (p.settlement_time !== activeExpiry) continue;
        const strike = parseFloat(p.strike_price);
        if (!strike || isNaN(strike)) continue;

        if (!strikeMap.has(strike)) {
            strikeMap.set(strike, {
                strike,
                call: null,
                put: null,
            });
        }

        const entry = strikeMap.get(strike);
        const t = tickerMap.get(p.symbol) || {};
        const quotes = t.quotes || {};
        const greeks = t.greeks || {};

        // Real bug fixed here (2026-11-02): when Delta's ticker had no
        // mark/bid/ask for a contract (illiquid far strike, or a momentary
        // gap right after a trade triggers a refetch), this used to invent
        // an "intrinsic value only" price (spot - strike, floored at 0.1)
        // and silently present it as a real markPrice — a fully fabricated
        // number with zero time value, which is never a real market price.
        // Same for delta: a hardcoded ±0.5 when Delta's own greeks were
        // missing. Both are the exact "fabricated placeholder" pattern this
        // project's trading-engine.md rule forbids. Now: null when genuinely
        // unknown, so the frontend shows "—" instead of a fake number that
        // looks real but has nothing to do with Delta Exchange.
        const rawMark = parseFloat(t.mark_price || 0);
        const bidPrice = parseFloat(quotes.best_bid || 0);
        const askPrice = parseFloat(quotes.best_ask || 0);
        let finalMark = rawMark;
        if (!finalMark || isNaN(finalMark) || finalMark <= 0) {
            if (bidPrice > 0 && askPrice > 0) {
                finalMark = (bidPrice + askPrice) / 2;
            } else if (askPrice > 0) {
                finalMark = askPrice;
            } else if (bidPrice > 0) {
                finalMark = bidPrice;
            } else {
                finalMark = null;
            }
        }

        const rawDelta = greeks.delta != null ? parseFloat(greeks.delta) : null;

        const optionData = {
            symbol: p.symbol,
            productId: p.id,
            contractType: p.contract_type === "call_options" ? "call" : "put",
            strike,
            expiryDate: p.settlement_time,
            expiryLabel: activeExpiryMeta?.label || "",
            markPrice: finalMark != null ? parseFloat(finalMark.toFixed(4)) : null,
            markIv: quotes.mark_iv != null || t.mark_vol != null ? parseFloat(quotes.mark_iv || t.mark_vol) * 100 : null, // percentage
            bidPrice: bidPrice > 0 ? bidPrice : null,
            bidIv: quotes.bid_iv != null ? parseFloat(quotes.bid_iv) * 100 : null,
            bidQty: quotes.bid_size != null ? parseFloat(quotes.bid_size) * parseFloat(p.contract_value || 0.001) : null,
            askPrice: askPrice > 0 ? askPrice : null,
            askIv: quotes.ask_iv != null ? parseFloat(quotes.ask_iv) * 100 : null,
            askQty: quotes.ask_size != null ? parseFloat(quotes.ask_size) * parseFloat(p.contract_value || 0.001) : null,
            oi: t.oi != null ? parseFloat(t.oi) : null,
            oiValueUsd: t.oi_value_usd != null ? parseFloat(t.oi_value_usd) : (t.oi != null && spotPrice ? parseFloat(t.oi) * spotPrice : null),
            volume: t.volume != null ? parseFloat(t.volume) : null,
            delta: !Number.isNaN(rawDelta) ? rawDelta : null,
            gamma: greeks.gamma != null ? parseFloat(greeks.gamma) : null,
            theta: greeks.theta != null ? parseFloat(greeks.theta) : null,
            vega: greeks.vega != null ? parseFloat(greeks.vega) : null,
            leverage: p.default_leverage != null ? Number(p.default_leverage) : null,
            contractValue: parseFloat(p.contract_value || 0.001),
            tickSize: parseFloat(p.tick_size || 0.1),
        };

        if (p.contract_type === "call_options") {
            entry.call = optionData;
        } else {
            entry.put = optionData;
        }
    }

    const chainRows = Array.from(strikeMap.values()).sort((a, b) => a.strike - b.strike);

    // Calculate max OI for depth visualization bars
    let maxCallOi = 1;
    let maxPutOi = 1;
    for (const r of chainRows) {
        if (r.call?.oiValueUsd > maxCallOi) maxCallOi = r.call.oiValueUsd;
        if (r.put?.oiValueUsd > maxPutOi) maxPutOi = r.put.oiValueUsd;
    }

    // Attach relative OI percentages
    chainRows.forEach(r => {
        if (r.call) r.call.oiPercent = Math.min(100, (r.call.oiValueUsd / maxCallOi) * 100);
        if (r.put) r.put.oiPercent = Math.min(100, (r.put.oiValueUsd / maxPutOi) * 100);
    });

    const rowsWithSides = chainRows.map(r => ({
        strike: r.strike,
        ce: r.call ? { ltp: r.call.markPrice || r.call.askPrice || r.call.bidPrice || 0, ...r.call } : null,
        pe: r.put ? { ltp: r.put.markPrice || r.put.askPrice || r.put.bidPrice || 0, ...r.put } : null,
        call: r.call,
        put: r.put,
    }));

    return {
        underlying: cleanAsset,
        spotPrice: spotPrice || (chainRows.length > 0 ? chainRows[Math.floor(chainRows.length / 2)].strike : 85000),
        spot24hChange,
        spot24hVol,
        futurePrice: futPrice,
        future24hChange: futChange,
        futureSymbol: futSymbol,
        futureFundingRate: futFunding,
        futureBasis: futBasis,
        futureExpiry: "PERPETUAL",
        futures: [
            {
                symbol: futSymbol,
                name: `${cleanAsset} Perpetual Future`,
                price: futPrice,
                markPrice: futPrice,
                change24h: futChange,
                fundingRate: futFunding,
                basis: futBasis,
                expiry: "PERPETUAL",
                expiryLabel: "Perpetual",
                lotSize: cleanAsset === "BTC" ? 0.001 : cleanAsset === "ETH" ? 0.01 : 0.1,
                leverage: "100x",
            }
        ],
        expiries: sortedExpiries,
        activeExpiry: activeExpiryMeta,
        selectedExpiry: activeExpiry,
        chain: chainRows,
        rows: rowsWithSides,
        totalStrikes: chainRows.length,
        timestamp: Date.now(),
    };
}

module.exports = {
    getAllTickers,
    getAllProducts,
    getCryptoOptionChain,
    getTimeToExpiry,
    formatExpiryPill,
    warmCryptoCache,
};
