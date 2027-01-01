// lib/tvDatafeed.js — datafeed adapter for the TradingView Charting Library,
// backed by our UDF endpoints in server/routes/tvDatafeed.js (/api/tv/*)
// and direct Binance public endpoints for Crypto (BTC, ETH, SOL).
//
// All drawing tools + 100+ technical indicators live inside the standalone
// TradingView library; this adapter supplies historical & real-time bars.

import { getLiveSocket } from "../services/liveSocket";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5001";
const TV_BASE = `${API_URL}/api/tv`;
const IST_OFFSET_SEC = 5.5 * 3600;

export function computeTickBucketMs(lttMs, resolution, { isMcx = false, isOption = false, isCrypto = false } = {}) {
    const resStr = String(resolution || "1D");
    const isIntraday = /^\d+$/.test(resStr);
    const istSec = Math.floor(lttMs / 1000) + IST_OFFSET_SEC;
    if (!isIntraday) {
        const d = new Date(istSec * 1000);
        return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    }
    const mins = Math.max(1, parseInt(resStr, 10) || 1);
    const step = mins * 60;
    const anchorSec = isCrypto ? 0 : isMcx ? 9 * 3600 : 9 * 3600 + 15 * 60;
    const closeSec = isCrypto ? 86400 : isMcx ? 23 * 3600 + 55 * 60 : isOption ? 15 * 3600 + 45 * 60 : 15 * 3600 + 30 * 60;
    const dayBase = Math.floor(istSec / 86400) * 86400;
    const secOfDay = istSec - dayBase;
    // Drop pre-open and post-close/auction ticks so they never corrupt 09:15 or create ghost 15:30 bars.
    if (!isCrypto && (secOfDay < anchorSec || secOfDay >= closeSec)) {
        return null;
    }
    const sinceOpen = secOfDay - anchorSec;
    const bucketIst = dayBase + anchorSec + Math.floor(sinceOpen / step) * step;
    return (bucketIst - IST_OFFSET_SEC) * 1000;
}

/**
 * Select all REST bars that should be emitted to TradingView in strict ascending order.
 * Fixes the classic live-gap bug where only `bars[bars.length - 1]` was emitted after a
 * tab sleep or WS drop, silently leaving permanent holes for skipped intermediate minutes.
 */
export function selectBarsToEmit(bars, floorTime = 0) {
    if (!Array.isArray(bars) || !bars.length) return { toEmit: [], hasEarlierGap: false };
    const sorted = [...bars].sort((a, b) => a.time - b.time);
    const toEmit = sorted.filter((b) => b.time >= floorTime);
    const hasEarlierGap = floorTime > 0 && sorted.some((b) => b.time < floorTime && b.time >= floorTime - 4 * 3600 * 1000);
    return { toEmit, hasEarlierGap };
}

/**
 * Merge a REST bar with an actively forming WS bar without snapping back fresher WS ticks
 * or clipping a wider live high/low wick.
 */
export function mergeFormingBar(wsBar, restBar, wsUpdatedAfterReqStart) {
    if (!wsBar || wsBar.time !== restBar.time) return { ...restBar };
    return {
        time: restBar.time,
        open: restBar.open,
        high: Math.max(wsBar.high, restBar.high),
        low: Math.min(wsBar.low, restBar.low),
        close: wsUpdatedAfterReqStart ? wsBar.close : restBar.close,
        volume: Math.max(Number(wsBar.volume) || 0, Number(restBar.volume) || 0),
    };
}

/**
 * Advance a live WS bar safely: only carry `open = liveBar.close` when the new bucket is
 * immediately contiguous to the prior bar (`bucketMs === liveBar.time + stepMs`).
 * Across overnight or disconnect gaps, start cleanly at `ltp` so no fake stretched body forms.
 */
export function advanceLiveTickBar({ liveBar, bucketMs, ltp, volDelta = 0, isIntraday = true, stepMs = 60000 }) {
    if (!liveBar || bucketMs > liveBar.time) {
        const isContiguous = Boolean(liveBar && isIntraday && bucketMs === liveBar.time + stepMs);
        const openPrice = isContiguous ? liveBar.close : ltp;
        return {
            bar: {
                time: bucketMs,
                open: openPrice,
                high: Math.max(openPrice, ltp),
                low: Math.min(openPrice, ltp),
                close: ltp,
                volume: volDelta,
            },
            hasGap: Boolean(liveBar && isIntraday && bucketMs > liveBar.time + stepMs),
        };
    }
    return {
        bar: {
            ...liveBar,
            high: Math.max(liveBar.high, ltp),
            low: Math.min(liveBar.low, ltp),
            close: ltp,
            volume: (Number(liveBar.volume) || 0) + volDelta,
        },
        hasGap: false,
    };
}

async function getJson(path) {
    const res = await fetch(`${TV_BASE}${path}`);
    if (!res.ok) throw new Error(`tv datafeed ${path} → HTTP ${res.status}`);
    return res.json();
}

const CRYPTO_MAP = {
    BTC: "BTC",
    ETH: "ETH",
    SOL: "SOL",
    BTCUSDT: "BTC",
    ETHUSDT: "ETH",
    SOLUSDT: "SOL",
    "BTC/USDT": "BTC",
    "ETH/USDT": "ETH",
    "SOL/USDT": "SOL",
};

function getCryptoPair(name) {
    if (!name) return null;
    const clean = String(name).toUpperCase().replace(/^BINANCE:/, "").replace(/^CRYPTO:/, "").trim();
    if (CRYPTO_MAP[clean]) return CRYPTO_MAP[clean];
    return null;
}

const configuration = {
    supported_resolutions: [
        "1", "2", "3", "4", "5", "10", "15", "20", "25", "30", "45",
        "60", "75", "120", "125", "180", "240",
        "1D", "1W", "1M", "3M", "6M", "12M",
    ],
    supports_search: true,
    supports_group_request: false,
    supports_marks: false,
    supports_timescale_marks: false,
    supports_time: true,
    exchanges: [
        { value: "NSE", name: "NSE", desc: "Bazaar Sync Equity & Indices" },
        { value: "NFO", name: "NFO", desc: "Options & Futures Chain" },
        { value: "CRYPTO", name: "CRYPTO", desc: "Crypto 24/7 Spot Indices" },
    ],
    symbols_types: [
        { name: "All", value: "" },
        { name: "Index", value: "index" },
        { name: "Stock", value: "stock" },
        { name: "Option", value: "option" },
        { name: "Future", value: "future" },
        { name: "Crypto", value: "crypto" },
    ],
};

// Option contract tickers (NIFTY_20261019_23150_CE) & Future tickers (NIFTY_20261123_FUT)
// see server/routes/tvDatafeed.js. Built from the chain's strike/expiry/right.
export function optionTicker(symbol, expiry, strike, right) {
    const ymd = String(expiry || "").slice(0, 10).replace(/-/g, "");
    if (right === "FUT" || strike == null) {
        return `${String(symbol || "").toUpperCase()}_${ymd}_FUT`;
    }
    return `${String(symbol || "").toUpperCase()}_${ymd}_${Number(strike)}_${right}`;
}
export function futureTicker(symbol, expiry) {
    const ymd = String(expiry || "").slice(0, 10).replace(/-/g, "");
    return `${String(symbol || "").toUpperCase()}_${ymd}_FUT`;
}
const OPTION_TICKER_RE = /^[A-Z0-9&-]+_\d{8}(?:_\d+(\.\d+)?)?_(CE|PE|FUT)$/;
const isOptionTicker = (name) => OPTION_TICKER_RE.test(String(name || "").toUpperCase().replace(/^(NFO|BFO|NSE|BSE):/, ""));
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatReadableContract(rawSymbol) {
    const clean = String(rawSymbol || "").toUpperCase().replace(/^(NFO|BFO|NSE|BSE|CRYPTO):/, "").trim();
    const m = /^([A-Z0-9&-]+)_(\d{4})(\d{2})(\d{2})(?:_(\d+(?:\.\d+)?))?_(CE|PE|FUT)$/.exec(clean);
    if (!m) return clean;
    const [, und, y, mo, d, strike, right] = m;
    const mon = MONTHS_SHORT[Number(mo) - 1] || mo;
    return right === "FUT"
        ? `${und} · ${Number(d)} ${mon} ${y} · FUT`
        : `${und} · ${Number(d)} ${mon} ${y} · ${strike} ${right}`;
}

// Option charts poll the stored live ticks for the current bar — the market
// worker writes them every ~2s, so a 15s poll keeps the last candle moving
// during market hours without a socket subscription per chart.
const OPTION_POLL_MS = 3000;
const RESOLUTION_SECONDS = {
    1: 60, 2: 120, 3: 180, 4: 240, 5: 300, 10: 600, 15: 900, 20: 1200, 25: 1500, 30: 1800, 45: 2700,
    60: 3600, 75: 4500, 120: 7200, 125: 7500, 180: 10800, 240: 14400,
};
const optionPollers = new Map();

// UDF /history → { bars (ms times), noData, nextTime (ms) }.
async function fetchHistoryBars(ticker, resolution, from, to) {
    const params = new URLSearchParams({ symbol: ticker, resolution, from: String(from), to: String(to) });
    const data = await getJson(`/history?${params}`);
    if (data.s === "no_data") return { bars: [], noData: true, nextTime: data.nextTime != null ? data.nextTime : undefined };
    if (data.s !== "ok") throw new Error(data.errmsg || "getBars failed");
    const bars = data.t.map((time, i) => ({
        time: time * 1000,
        open: data.o[i],
        high: data.h[i],
        low: data.l[i],
        close: data.c[i],
        volume: data.v ? data.v[i] : undefined,
    }));
    return { bars, noData: bars.length === 0 };
}

// ---------------------------------------------------------------------------
// Strategy "symbols" — STRATEGY_<hash>. A page registers its legs and gets a
// ticker back; the library then charts the strategy's real running P&L (₹)
// as if it were an instrument. Each bar = Σ side × (leg price − entry) ×
// qty × lot size, from every leg's REAL stored option bars (the same
// /history option tickers the contract chart uses). A leg with no bar in a
// minute carries its last price; minutes before every leg has traded once
// are skipped (the strategy can't be valued yet). Bar high/low are the
// open/close envelope — summing per-leg highs would overstate the range.
// ---------------------------------------------------------------------------
const strategies = new Map(); // ticker -> { symbol, label, spec: [{ ticker, sign, mult, entry }] }

function hashKey(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
    return h.toString(36).toUpperCase();
}

export function registerStrategy(symbol, legs) {
    const clean = (legs || []).filter(
        (l) => l && l.active !== false && !l.exit && l.strike && l.expiry && (l.type === "CE" || l.type === "PE") && Number.isFinite(Number(l.premium))
    );
    if (!clean.length) return null;
    const spec = clean.map((l) => ({
        ticker: optionTicker(symbol, l.expiry, l.strike, l.type),
        sign: l.action === "buy" ? 1 : -1,
        mult: (Number(l.qty) || 1) * (Number(l.lotSize) || 1),
        entry: Number(l.premium),
    }));
    const ticker = `STRATEGY_${hashKey(JSON.stringify(spec))}`;
    const label = clean.map((l) => `${l.action === "buy" ? "B" : "S"} ${l.qty}× ${Number(l.strike)} ${l.type}`).join(" · ");
    strategies.set(ticker, { symbol: String(symbol || "").toUpperCase(), label, spec });
    return ticker;
}
const strategyOf = (name) => strategies.get(String(name || "").toUpperCase().replace(/^BAZAAR:/, ""));

async function strategyBars(strat, resolution, from, to) {
    const results = await Promise.all(strat.spec.map((leg) => fetchHistoryBars(leg.ticker, resolution, from, to).catch(() => ({ bars: [], noData: true }))));
    if (results.every((r) => !r.bars.length)) {
        const nexts = results.map((r) => r.nextTime).filter(Boolean);
        return { bars: [], noData: true, nextTime: nexts.length ? Math.max(...nexts) : undefined };
    }
    const byLeg = results.map((r) => new Map(r.bars.map((b) => [b.time, b])));
    const times = [...new Set(results.flatMap((r) => r.bars.map((b) => b.time)))].sort((a, b) => a - b);
    const last = strat.spec.map(() => null);
    const bars = [];
    for (const t of times) {
        let o = 0;
        let c = 0;
        let ready = true;
        strat.spec.forEach((leg, i) => {
            const b = byLeg[i].get(t);
            const open = b ? b.open : last[i];
            const close = b ? b.close : last[i];
            if (b) last[i] = b.close;
            if (close == null) {
                ready = false;
                return;
            }
            o += leg.sign * ((open ?? close) - leg.entry) * leg.mult;
            c += leg.sign * (close - leg.entry) * leg.mult;
        });
        if (!ready) continue;
        o = Math.round(o * 100) / 100;
        c = Math.round(c * 100) / 100;
        bars.push({ time: t, open: o, high: Math.max(o, c), low: Math.min(o, c), close: c });
    }
    return { bars, noData: bars.length === 0 };
}

const INTRADAY_POLL_RESOLUTIONS = new Set(Object.keys(RESOLUTION_SECONDS));

export function createBazaarDatafeed(options = {}) {
    const getReplayCutoff = typeof options.getReplayCutoff === "function" ? options.getReplayCutoff : null;
    const getReplayBars = typeof options.getReplayBars === "function" ? options.getReplayBars : null;
    const notifyBarsLoaded = typeof options.onBarsLoaded === "function" ? options.onBarsLoaded : null;
    const lastBarTimes = new Map(); // `${ticker}|${resolution}` -> latest emitted bar time (ms)
    const lastBarCache = new Map(); // `${ticker}|${resolution}` -> latest bar object (for WS tick fusion)
    const activeSubs = new Map(); // subscriberUID -> sub (for Replay cache reset & zero-flicker push)
    return {
        resetCache() {
            for (const sub of activeSubs.values()) {
                try {
                    sub.onResetCache?.();
                } catch {
                    /* safe */
                }
            }
        },
        // Clean up all active polling timers & WebSocket listeners when chart unmounts/rebuilds.
        cleanup() {
            for (const [uid, sub] of activeSubs.entries()) {
                sub.active = false;
                if (sub.timer) clearInterval(sub.timer);
                if (typeof sub.cleanupWs === "function") {
                    try {
                        sub.cleanupWs();
                    } catch {
                        /* safe */
                    }
                }
                optionPollers.delete(uid);
            }
            activeSubs.clear();
        },
        // Zero-flicker Bar Replay: push the next candle directly into TradingView's active
        // realtime callback without calling resetData() or hitting the network!
        pushReplayBar(bar) {
            if (!bar || !Number.isFinite(bar.time)) return false;
            let pushed = false;
            for (const sub of activeSubs.values()) {
                if (!sub.active || typeof sub.onRealtime !== "function") continue;
                try {
                    sub.onRealtime({ ...bar });
                    pushed = true;
                } catch {
                    /* safe */
                }
            }
            return pushed;
        },
        onReady(callback) {
            setTimeout(() => callback(configuration), 0);
        },

        searchSymbols(userInput, exchange, symbolType, onResult) {
            const queryUpper = (userInput || "").toUpperCase();
            const cryptoMatches = (!symbolType || symbolType === "crypto")
                ? [
                    { symbol: "BTC", full_name: "CRYPTO:BTC", description: "Bitcoin / USD Index", exchange: "CRYPTO", ticker: "BTC", type: "crypto" },
                    { symbol: "ETH", full_name: "CRYPTO:ETH", description: "Ethereum / USD Index", exchange: "CRYPTO", ticker: "ETH", type: "crypto" },
                    { symbol: "SOL", full_name: "CRYPTO:SOL", description: "Solana / USD Index", exchange: "CRYPTO", ticker: "SOL", type: "crypto" },
                ].filter((c) => !userInput || c.symbol.includes(queryUpper) || c.description.toUpperCase().includes(queryUpper))
                : [];

            const params = new URLSearchParams({ query: userInput || "", type: symbolType || "", limit: "40" });
            getJson(`/search?${params}`)
                .then((rows) => {
                    const list = Array.isArray(rows) ? rows : [];
                    const hasCryptoInRows = list.some((r) => r.type === "crypto");
                    const combined = hasCryptoInRows ? list : [...cryptoMatches, ...list];
                    onResult(combined);
                })
                .catch(() => onResult(cryptoMatches));
        },

        resolveSymbol(symbolName, onResolve, onError) {
            const strat = strategyOf(symbolName);
            if (strat) {
                const name = String(symbolName).toUpperCase().replace(/^BAZAAR:/, "");
                return setTimeout(
                    () =>
                        onResolve({
                            name,
                            ticker: name,
                            full_name: `BAZAAR:${name}`,
                            description: `${strat.symbol} Strategy P&L (₹) — ${strat.label}`,
                            "exchange-traded": "BAZAAR",
                            "exchange-listed": "BAZAAR",
                            exchange: "BAZAAR",
                            listed_exchange: "BAZAAR",
                            type: "index",
                            session: "0915-1530",
                            timezone: "Asia/Kolkata",
                            minmov: 1,
                            pricescale: 100,
                            has_intraday: true,
                            has_daily: false,
                            intraday_multipliers: ["1", "5", "15", "60"],
                            supported_resolutions: ["1", "5", "15", "60"],
                            volume_precision: 0,
                            has_no_volume: true,
                            data_status: "streaming",
                        }),
                    0
                );
            }
            const coin = getCryptoPair(symbolName);
            if (coin) {
                const symbolInfo = {
                    name: coin,
                    ticker: coin,
                    full_name: `CRYPTO:${coin}`,
                    description: `${coin} / USD Index`,
                    "exchange-traded": "CRYPTO",
                    "exchange-listed": "CRYPTO",
                    exchange: "CRYPTO",
                    listed_exchange: "CRYPTO",
                    type: "crypto",
                    session: "24x7",
                    timezone: "Asia/Kolkata",
                    minmov: 1,
                    pricescale: coin === "SOL" ? 1000 : 100,
                    has_intraday: true,
                    has_daily: true,
                    has_weekly_and_monthly: true,
                    supported_resolutions: configuration.supported_resolutions,
                    volume_precision: 2,
                    data_status: "streaming",
                };
                return setTimeout(() => onResolve(symbolInfo), 0);
            }

            getJson(`/symbols?symbol=${encodeURIComponent(symbolName)}`)
                .then((info) => {
                    if (!info || info.s === "error") return onError("symbol not found");
                    onResolve(info);
                })
                .catch((err) => onError(err.message || "resolveSymbol failed"));
        },

        getBars(symbolInfo, resolution, periodParams, onResult, onError) {
            const { from, to } = periodParams;
            const strat = strategyOf(symbolInfo.ticker || symbolInfo.name);
            const tickerKey = `${getCryptoPair(symbolInfo.ticker || symbolInfo.name) || symbolInfo.ticker || symbolInfo.name}|${resolution}`;
            if (strat) {
                strategyBars(strat, resolution, from, to)
                    .then((r) => {
                        if (r.bars.length) {
                            const newestBar = r.bars[r.bars.length - 1];
                            if (newestBar.time >= (lastBarTimes.get(tickerKey) || 0)) {
                                lastBarTimes.set(tickerKey, newestBar.time);
                                lastBarCache.set(tickerKey, { ...newestBar });
                            }
                        }
                        onResult(r.bars, r.bars.length ? { noData: false } : { noData: true, nextTime: r.nextTime });
                    })
                    .catch((err) => onError(err.message || "strategy getBars failed"));
                return;
            }

            // Both Indian Market & Crypto go through our unified, sub-300ms Bazaar Sync UDF (/api/tv/history)
            const cutoffSecEarly = getReplayCutoff ? getReplayCutoff() : null;
            if (cutoffSecEarly != null) {
                if (from > cutoffSecEarly) {
                    setTimeout(() => onResult([], { noData: true }), 0);
                    return;
                }
                // Serve Replay bars straight from frozen in-memory snapshot (zero HTTP flicker!)
                const snapshot = getReplayBars ? getReplayBars() : null;
                if (Array.isArray(snapshot) && snapshot.length > 0 && from * 1000 >= snapshot[0].time) {
                    const sliced = snapshot.filter((b) => b.time >= from * 1000 && b.time <= cutoffSecEarly * 1000);
                    setTimeout(() => onResult(sliced, { noData: sliced.length === 0 }), 0);
                    return;
                }
            }
            const targetSymbol = getCryptoPair(symbolInfo.ticker || symbolInfo.name) || symbolInfo.ticker || symbolInfo.name;
            const seriesKey = `${targetSymbol}|${resolution}`;
            const params = new URLSearchParams({
                symbol: targetSymbol,
                resolution,
                from: String(from),
                to: String(cutoffSecEarly != null ? Math.min(to, cutoffSecEarly) : to),
            });
            const fetchWithRetry = (url, attempt = 0) =>
                getJson(url).catch((err) => {
                    if (attempt < 1) {
                        return new Promise((resolve) => setTimeout(resolve, 350)).then(() =>
                            fetchWithRetry(url, attempt + 1)
                        );
                    }
                    throw err;
                });
            fetchWithRetry(`/history?${params}`)
                .then((data) => {
                    if (data.s === "no_data") {
                        // nextTime must be in unix seconds, as TradingView Charting Library internally multiplies by 1000
                        onResult([], { noData: true, nextTime: data.nextTime != null ? data.nextTime : undefined });
                        return;
                    }
                    if (data.s !== "ok") {
                        onError(data.errmsg || "getBars failed");
                        return;
                    }
                    const allBars = data.t.map((time, i) => ({
                        time: time * 1000, // library expects ms
                        open: data.o[i],
                        high: data.h[i],
                        low: data.l[i],
                        close: data.c[i],
                        volume: data.v ? data.v[i] : undefined,
                    }));
                    if (notifyBarsLoaded && allBars.length) {
                        notifyBarsLoaded(allBars, targetSymbol, resolution);
                    }
                    const cutoffSec = getReplayCutoff ? getReplayCutoff() : null;
                    const bars = cutoffSec != null ? allBars.filter((b) => b.time <= cutoffSec * 1000) : allBars;
                    if (!bars.length && cutoffSec != null && allBars.length) {
                        onResult([], { noData: true, nextTime: cutoffSec });
                        return;
                    }
                    if (bars.length && cutoffSec == null) {
                        const newestBar = bars[bars.length - 1];
                        if (newestBar.time >= (lastBarTimes.get(seriesKey) || 0)) {
                            lastBarTimes.set(seriesKey, newestBar.time);
                            lastBarCache.set(seriesKey, { ...newestBar });
                        }
                    }
                    onResult(bars, { noData: bars.length === 0 });
                })
                .catch((err) => {
                    console.error("[tvDatafeed ERROR]", err);
                    onError(err.message || "getBars failed");
                });
        },

        subscribeBars(symbolInfo, resolution, onRealtimeCallback, subscriberUID, onResetCacheNeededCallback) {
            const tickerName = getCryptoPair(symbolInfo.ticker || symbolInfo.name) || symbolInfo.ticker || symbolInfo.name;
            const seriesKey = `${tickerName}|${resolution}`;
            const strat = strategyOf(tickerName);
            const isCrypto = !!getCryptoPair(tickerName);

            // Poll the latest bar across all timeframes (intraday, daily, weekly, monthly)
            // so live market moves update candles in real time without a WebSocket per chart.
            const resStr = String(resolution);
            const isIntraday = INTRADAY_POLL_RESOLUTIONS.has(resStr);
            const upperRes = resStr.toUpperCase();
            const isWeekly = upperRes === "1W" || upperRes === "W";
            const isMonthly = upperRes.endsWith("M") && !isIntraday;
            const monthSpan = isMonthly ? Math.max(1, parseInt(upperRes, 10) || 1) : 1;
            const step = isIntraday
                ? RESOLUTION_SECONDS[resolution]
                : isWeekly
                  ? 7 * 86400
                  : isMonthly
                    ? monthSpan * 31 * 86400
                    : 86400;
            const pollInterval = isCrypto ? 2500 : isIntraday ? OPTION_POLL_MS : 5000;
            const lookbackSec = isCrypto
                ? Math.max(step * 3, 86400)
                : isIntraday
                  ? Math.max(step * 3, 4 * 3600)
                  : Math.max(step * 2, 3 * 86400);
            const cleanTicker = String(tickerName || "").toUpperCase().replace(/^(NSE|BSE|NFO|BFO|MCX):/, "").trim();
            const isMcxSym = String(symbolInfo.exchange || "").toUpperCase() === "MCX";
            const isOptSym = String(symbolInfo.type || "").toLowerCase() === "option" && !cleanTicker.endsWith("_FUT");
            const stepMs = step * 1000;
            let lastTime = lastBarTimes.get(seriesKey) || 0;
            let liveBar = lastBarCache.get(seriesKey) ? { ...lastBarCache.get(seriesKey) } : null;
            let prevVtt = null;
            let prevTickDay = null;
            let lastWsTickAt = 0;
            let lastEmittedSet = new Set(); // tracks bar timestamps seen in REST polls to detect holes
            let lastGapResetAt = 0;
            let noDataBackoffUntil = 0;
            let marketOpen = true; // assume open until server says closed via tv:status

            // One REST reconcile at a time. When Upstox WS V3 is actively pushing
            // per-second ticks, REST runs gently (every 30s) just to reconcile official
            // completed candle OHLCV — AND triggers immediately whenever WS detects a
            // skipped bucket gap so live charts never leave holes.
            const sub = {
                timer: null,
                active: true,
                inFlight: false,
                startedAt: 0,
                onResetCache: onResetCacheNeededCallback,
                onRealtime: onRealtimeCallback,
                cleanupWs: null,
            };
            activeSubs.set(subscriberUID, sub);

            const poll = (force = false) => {
                if (!sub.active) return;
                if (getReplayCutoff && getReplayCutoff() != null) return;
                if (sub.inFlight && Date.now() - sub.startedAt < 60000) return;
                if (!force && !isCrypto && Date.now() < noDataBackoffUntil) return;
                const wsHealthy = Date.now() - lastWsTickAt < 5000;
                if (!force && wsHealthy && !isCrypto) return;
                sub.inFlight = true;
                const reqStartedAt = Date.now();
                sub.startedAt = reqStartedAt;
                const now = Math.floor(reqStartedAt / 1000);
                const from = now - lookbackSec;
                const load = strat ? strategyBars(strat, resolution, from, now + 60) : fetchHistoryBars(tickerName, resolution, from, now + 60);
                load
                    .then(({ bars }) => {
                        if (!sub.active) return;
                        if (getReplayCutoff && getReplayCutoff() != null) return;
                        if (!bars.length) {
                            // Back off 60s on holidays / closed market instead of hammering /history every 5s!
                            if (!isCrypto) noDataBackoffUntil = Date.now() + 60000;
                            return;
                        }
                        noDataBackoffUntil = 0;

                        // Keep overlay cache (FVG / Order Blocks / Big Trades) synced with live bars.
                        if (notifyBarsLoaded) {
                            notifyBarsLoaded(bars, tickerName, resolution);
                        }

                        const floorTime = Math.max(lastTime, lastBarTimes.get(seriesKey) || 0);
                        // Detect if REST has missing bars STRICTLY earlier than current floorTime (e.g. WS jumped ahead during blip).
                        if (isIntraday && floorTime > 0 && lastEmittedSet.size > 0) {
                            const missingEarlier = bars.some((b) => b.time < floorTime && b.time >= floorTime - stepMs * 15 && !lastEmittedSet.has(b.time));
                            if (missingEarlier && Date.now() - lastGapResetAt > 15000 && typeof sub.onResetCache === "function") {
                                lastGapResetAt = Date.now();
                                bars.forEach((b) => lastEmittedSet.add(b.time));
                                sub.onResetCache();
                                return;
                            }
                        }

                        const { toEmit } = selectBarsToEmit(bars, floorTime);
                        const wsUpdatedAfterReq = lastWsTickAt > reqStartedAt;
                        for (const rawBar of toEmit) {
                            const merged = mergeFormingBar(liveBar, rawBar, wsUpdatedAfterReq);
                            lastTime = merged.time;
                            liveBar = { ...merged };
                            lastBarTimes.set(seriesKey, merged.time);
                            lastBarCache.set(seriesKey, { ...merged });
                            lastEmittedSet.add(merged.time);
                            onRealtimeCallback({ ...merged });
                        }
                        if (lastEmittedSet.size > 500) {
                            lastEmittedSet = new Set([...lastEmittedSet].sort((a, b) => a - b).slice(-300));
                        }
                    })
                    .catch(() => {})
                    .finally(() => {
                        sub.inFlight = false;
                    });
            };

            // Real-time per-second tick streaming via socket.io (Upstox WS V3) for Indian markets.
            if (!isCrypto && !strat && cleanTicker) {
                try {
                    const socket = getLiveSocket();
                    const handleStatus = (st) => {
                        if (!sub.active || !st || st.symbol !== cleanTicker) return;
                        marketOpen = !!st.marketOpen;
                    };
                    const handleTick = (tk) => {
                        if (!sub.active || !tk || tk.symbol !== cleanTicker) return;
                        if (getReplayCutoff && getReplayCutoff() != null) return;
                        const ltp = Number(tk.ltp);
                        if (!(ltp > 0)) return;

                        const lttMs = Number(tk.lttMs) || Date.now();
                        const bucketMs = computeTickBucketMs(lttMs, resolution, { isMcx: isMcxSym, isOption: isOptSym, isCrypto: false });
                        // Ignore pre-open / post-close ticks cleanly.
                        if (bucketMs == null) return;

                        lastWsTickAt = Date.now();
                        marketOpen = true;

                        const floorTime = Math.max(lastTime, lastBarTimes.get(seriesKey) || 0);
                        if (bucketMs < floorTime) return;

                        // Reset cumulative day volume tracker on new IST trading day.
                        const istDay = new Date(lttMs + IST_OFFSET_SEC * 1000).toISOString().slice(0, 10);
                        if (prevTickDay !== istDay) {
                            prevTickDay = istDay;
                            prevVtt = null;
                        }

                        let volDelta = 0;
                        if (tk.vtt != null && Number(tk.vtt) > 0) {
                            const vtt = Number(tk.vtt);
                            if (prevVtt != null && vtt > prevVtt) {
                                volDelta = vtt - prevVtt;
                            }
                            prevVtt = vtt;
                        }

                        const { bar: nextBar, hasGap } = advanceLiveTickBar({
                            liveBar,
                            bucketMs,
                            ltp,
                            volDelta,
                            isIntraday,
                            stepMs,
                        });
                        liveBar = nextBar;
                        lastTime = liveBar.time;
                        lastBarTimes.set(seriesKey, liveBar.time);
                        lastBarCache.set(seriesKey, { ...liveBar });
                        lastEmittedSet.add(liveBar.time);
                        if (notifyBarsLoaded) {
                            notifyBarsLoaded([{ ...liveBar }], tickerName, resolution);
                        }
                        onRealtimeCallback({ ...liveBar });

                        // If WS skipped 1+ candles (disconnect / tab sleep), immediately fetch REST to fill the hole.
                        if (hasGap) {
                            poll(true);
                        }
                    };
                    const join = () => socket.emit("tv:subscribe", { symbol: cleanTicker });

                    socket.on("tv:status", handleStatus);
                    socket.on("tv:tick", handleTick);
                    socket.on("connect", join);
                    if (socket.connected) join();

                    sub.cleanupWs = () => {
                        socket.emit("tv:unsubscribe", { symbol: cleanTicker });
                        socket.off("tv:status", handleStatus);
                        socket.off("tv:tick", handleTick);
                        socket.off("connect", join);
                    };
                } catch {
                    /* fall back to REST polling seamlessly */
                }
            }

            // Fire once immediately so a freshly opened chart shows latest historical/forming bar.
            poll(true);
            let tickCount = 0;
            sub.timer = setInterval(() => {
                tickCount += 1;
                // Every ~30s reconcile official completed candle from REST (or show closed-market data).
                const reconcileNow = tickCount % Math.max(1, Math.round(30000 / pollInterval)) === 0;
                if (!marketOpen && !reconcileNow) return;
                poll(reconcileNow);
            }, pollInterval);
            optionPollers.set(subscriberUID, sub);
        },

        unsubscribeBars(subscriberUID) {
            const sub = optionPollers.get(subscriberUID) || activeSubs.get(subscriberUID);
            if (sub) {
                sub.active = false;
                if (sub.timer) clearInterval(sub.timer);
                if (typeof sub.cleanupWs === "function") {
                    try {
                        sub.cleanupWs();
                    } catch {
                        /* safe */
                    }
                }
                optionPollers.delete(subscriberUID);
                activeSubs.delete(subscriberUID);
            }
        },

        getServerTime(callback) {
            fetch(`${TV_BASE}/time`)
                .then((r) => r.text())
                .then((t) => callback(parseInt(t, 10)))
                .catch(() => callback(Math.floor(Date.now() / 1000)));
        },
    };
}
