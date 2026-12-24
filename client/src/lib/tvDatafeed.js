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

function computeTickBucketMs(lttMs, resolution, isMcx = false) {
    const resStr = String(resolution || "1D");
    const isIntraday = /^\d+$/.test(resStr);
    const istSec = Math.floor(lttMs / 1000) + IST_OFFSET_SEC;
    if (!isIntraday) {
        const d = new Date(istSec * 1000);
        return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    }
    const mins = Math.max(1, parseInt(resStr, 10) || 1);
    const step = mins * 60;
    const anchorSec = isMcx ? 9 * 3600 : 9 * 3600 + 15 * 60;
    const dayBase = Math.floor(istSec / 86400) * 86400;
    const sinceOpen = Math.max(0, istSec - dayBase - anchorSec);
    const bucketIst = dayBase + anchorSec + Math.floor(sinceOpen / step) * step;
    return (bucketIst - IST_OFFSET_SEC) * 1000;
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
    const notifyBarsLoaded = typeof options.onBarsLoaded === "function" ? options.onBarsLoaded : null;
    const lastBarTimes = new Map(); // `${ticker}|${resolution}` -> latest emitted bar time (ms)
    const lastBarCache = new Map(); // `${ticker}|${resolution}` -> latest bar object (for WS tick fusion)
    const activeSubs = new Map(); // subscriberUID -> sub (for Replay cache reset)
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
            if (strat) {
                strategyBars(strat, resolution, from, to)
                    .then((r) => onResult(r.bars, r.bars.length ? { noData: false } : { noData: true, nextTime: r.nextTime }))
                    .catch((err) => onError(err.message || "strategy getBars failed"));
                return;
            }

            // Both Indian Market & Crypto go through our unified, sub-300ms Bazaar Sync UDF (/api/tv/history)
            const cutoffSecEarly = getReplayCutoff ? getReplayCutoff() : null;
            if (cutoffSecEarly != null && from > cutoffSecEarly) {
                setTimeout(() => onResult([], { noData: true }), 0);
                return;
            }
            const targetSymbol = getCryptoPair(symbolInfo.ticker || symbolInfo.name) || symbolInfo.ticker || symbolInfo.name;
            const seriesKey = `${targetSymbol}|${resolution}`;
            const params = new URLSearchParams({
                symbol: targetSymbol,
                resolution,
                from: String(from),
                to: String(cutoffSecEarly != null ? Math.min(to, cutoffSecEarly) : to),
            });
            getJson(`/history?${params}`)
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
            let lastTime = lastBarTimes.get(seriesKey) || 0;
            let liveBar = lastBarCache.get(seriesKey) ? { ...lastBarCache.get(seriesKey) } : null;
            let prevVtt = null;
            let lastWsTickAt = 0;
            let marketOpen = true; // assume open until server says closed via tv:status

            // One REST reconcile at a time. When Upstox WS V3 is actively pushing
            // per-second ticks, REST runs gently (every 30s) just to reconcile official
            // completed candle OHLCV. When market is closed or WS drops, REST serves
            // clean historical minute bars automatically.
            const sub = {
                timer: null,
                active: true,
                inFlight: false,
                startedAt: 0,
                onResetCache: onResetCacheNeededCallback,
                cleanupWs: null,
            };
            activeSubs.set(subscriberUID, sub);

            const poll = (force = false) => {
                if (!sub.active) return;
                if (getReplayCutoff && getReplayCutoff() != null) return;
                if (sub.inFlight && Date.now() - sub.startedAt < 60000) return;
                const wsHealthy = Date.now() - lastWsTickAt < 5000;
                // Skip redundant REST fetches while live WS is flowing unless forced reconcile
                if (!force && wsHealthy && !isCrypto) return;
                sub.inFlight = true;
                sub.startedAt = Date.now();
                const now = Math.floor(Date.now() / 1000);
                const from = now - lookbackSec;
                const load = strat ? strategyBars(strat, resolution, from, now + 60) : fetchHistoryBars(tickerName, resolution, from, now + 60);
                load
                    .then(({ bars }) => {
                        if (!sub.active) return;
                        if (getReplayCutoff && getReplayCutoff() != null) return;
                        const bar = bars[bars.length - 1];
                        if (!bar) return;
                        const floorTime = Math.max(lastTime, lastBarTimes.get(seriesKey) || 0);
                        if (bar.time < floorTime) return;
                        lastTime = bar.time;
                        liveBar = { ...bar };
                        lastBarTimes.set(seriesKey, bar.time);
                        lastBarCache.set(seriesKey, { ...bar });
                        onRealtimeCallback(bar);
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
                        lastWsTickAt = Date.now();
                        marketOpen = true;

                        const lttMs = Number(tk.lttMs) || Date.now();
                        const bucketMs = computeTickBucketMs(lttMs, resolution, isMcxSym);
                        const floorTime = Math.max(lastTime, lastBarTimes.get(seriesKey) || 0);
                        if (bucketMs < floorTime) return;

                        // Compute incremental volume from Upstox cumulative vtt (indices stay 0)
                        let volDelta = 0;
                        if (tk.vtt != null && Number(tk.vtt) > 0) {
                            const vtt = Number(tk.vtt);
                            if (prevVtt != null && vtt > prevVtt) {
                                volDelta = vtt - prevVtt;
                            }
                            prevVtt = vtt;
                        }

                        if (!liveBar || bucketMs > liveBar.time) {
                            liveBar = {
                                time: bucketMs,
                                open: liveBar && isIntraday ? liveBar.close : ltp,
                                high: Math.max(liveBar && isIntraday ? liveBar.close : ltp, ltp),
                                low: Math.min(liveBar && isIntraday ? liveBar.close : ltp, ltp),
                                close: ltp,
                                volume: volDelta,
                            };
                        } else {
                            liveBar = {
                                ...liveBar,
                                high: Math.max(liveBar.high, ltp),
                                low: Math.min(liveBar.low, ltp),
                                close: ltp,
                                volume: (Number(liveBar.volume) || 0) + volDelta,
                            };
                        }

                        lastTime = liveBar.time;
                        lastBarTimes.set(seriesKey, liveBar.time);
                        lastBarCache.set(seriesKey, { ...liveBar });
                        onRealtimeCallback({ ...liveBar });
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
