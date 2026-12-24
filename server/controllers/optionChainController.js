// controllers/optionChainController.js
//
// Same public contract as always — GET /api/option-chain/:symbol
// (nifty/banknifty/finnifty, ?expiry= optional) — but live data now comes
// from the in-memory market cache fed by the Angel One worker (see
// services/marketCache.js), never from a broker call inside the request.

const optionChainService = require("../services/optionChainService");
const marketCache = require("../services/marketCache");
const instrumentMaster = require("../services/instrumentMaster");
const lotSizeHistoryService = require("../services/lotSizeHistoryService");
const upstoxOptionChainService = require("../services/upstoxOptionChainService");
const { pool } = require("../config/db");
const { marketHours } = require("../utils/marketUtils");

const futuresQuoteCache = new Map(); // symbol -> { at, byExpiry: Map<expiry, { price, oi, lastDate }> }
const FUTURES_QUOTE_TTL_MS = 3000;

async function fetchLiveFuturesQuotes(symbol, expiries) {
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token || !symbol || !expiries?.length) return null;
    const sym = String(symbol).toUpperCase();
    const cached = futuresQuoteCache.get(sym);
    if (cached && Date.now() - cached.at < FUTURES_QUOTE_TTL_MS) {
        return cached.byExpiry;
    }
    try {
        const resolved = await Promise.all(
            expiries.slice(0, 4).map(async (exp) => {
                const key = await upstoxOptionChainService.resolveFutureInstrumentKey(sym, exp).catch(() => null);
                return key ? { exp, key } : null;
            })
        );
        const valid = resolved.filter(Boolean);
        if (!valid.length) return null;

        const res = await fetch(
            `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(valid.map((x) => x.key).join(","))}`,
            {
                headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(4000),
            }
        );
        if (!res.ok) return cached?.byExpiry || null;
        const json = await res.json().catch(() => null);
        const entries = Object.values(json?.data || {});
        const byToken = new Map();
        for (const e of entries) {
            if (e?.instrument_token) byToken.set(e.instrument_token, e);
        }
        const byExpiry = new Map();
        const today = instrumentMaster.todayIst();
        for (const { exp, key } of valid) {
            const q = byToken.get(key);
            if (q && Number(q.last_price) > 0) {
                byExpiry.set(exp, {
                    price: Number(Number(q.last_price).toFixed(2)),
                    oi: q.oi != null && Number(q.oi) > 0 ? Number(q.oi) : null,
                    lastDate: today,
                });
            }
        }
        if (byExpiry.size > 0) {
            futuresQuoteCache.set(sym, { at: Date.now(), byExpiry });
        }
        return byExpiry;
    } catch {
        return cached?.byExpiry || null;
    }
}

// Attaches data that's independent of whether the option ROWS came back live
// or historical: VIX, the nearest future's price, lot size (all read from
// the same in-memory cache the worker feeds), plus the full expiry list from
// the instrument master. The worker only ever live-subscribes the nearest
// expiry's option chain (see marketWorker.js's token-budget comment), so
// `expiries` here can list more dates than are actually live right now —
// selecting a non-live one falls back to historical data automatically
// (optionChainService.getOptionChain already does this).
async function withMarketExtras(payload, displaySymbol) {
    // MCX and Upstox NSE equity payloads carry live futures/spot, lotSize,
    // expiries, spot deltas, and session status directly.
    if (payload?.isMcx || payload?.exchange === "MCX" || payload?.isUpstox) {
        return payload;
    }
    const cacheStatus = marketCache.getStatus();
    const vixEntry = marketCache.getVix();
    const futureEntry = marketCache.getFuture(displaySymbol);

    // Only widen the expiry list from the live instrument master for a LIVE
    // payload. For a historical payload (market closed / non-live expiry),
    // payload.expiries is the set of expiries that actually have stored rows
    // for that snapshot's trade_date — replacing it with the instrument
    // master's future-dated list produced a dropdown of expiries that don't
    // match `selectedExpiry` and silently fall back to the same day's data
    // when clicked (found 2026-09-10). Keep the payload's own list there.
    let expiries = payload.expiries;
    if (!payload.isHistorical) {
        try {
            const allExpiries = await instrumentMaster.getExpiries(displaySymbol);
            if (allExpiries.length) expiries = allExpiries;
        } catch (err) {
            console.error("[optionChain] expiry list lookup failed, using payload's own list:", err.message);
        }
    }

    // lot_size_history (see lotSizeHistoryService.js) is the admin-curated,
    // authoritative source — it's what NSE's actual lot-revision circulars
    // get entered against, and it's the only source that covers symbols the
    // Angel One NFO-only scrip master never lists at all (BSE indices like
    // SENSEX/BANKEX, individual F&O stocks). It already falls back to
    // instrumentMaster.getLotSize internally when nothing's recorded for
    // this symbol/date, so this alone is normally enough — Strategy
    // Builder's Est. Margin/P&L math (payoff.js's legMultiplier) was
    // previously only ever fed the live cache/scrip-master value, which
    // could silently disagree with (or simply not know) the real current
    // lot size for anything outside the 3 live-subscribed indices.
    let lotSize = null;
    try {
        lotSize = await lotSizeHistoryService.getLotSizeAsOf(displaySymbol, instrumentMaster.todayIst());
    } catch (err) {
        console.error("[optionChain] lot size history lookup failed:", err.message);
    }
    // Last-resort fallback if the DB itself is unreachable: whatever the
    // live worker already has ticking in memory for this symbol right now.
    if (!lotSize) lotSize = marketCache.getLotSize(displaySymbol);

    // Spot vs previous trading day's <=15:30 close (NEVER compare Friday's
    // cached tick/snapshot against Friday itself on weekends/closed hours).
    const today = instrumentMaster.todayIst();
    const spotEntry = marketCache.getSpot(displaySymbol);
    const toIstDate = (ts) => {
        if (!ts) return null;
        const ms = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000;
        if (!Number.isFinite(ms)) return null;
        const d = new Date(ms + 19800 * 1000);
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    };
    const spotEntryLiveDate = spotEntry ? toIstDate(spotEntry.timestamp) : null;
    let prevClose = null;
    let effectiveSpot = payload.spotPrice;
    if (payload.isHistorical && payload.tradeDate) {
        prevClose = await optionChainService.getPreviousDayClose(displaySymbol, payload.tradeDate);
    } else if (spotEntry && spotEntry.ltp != null && spotEntryLiveDate === today) {
        prevClose = await optionChainService.getPreviousDayClose(displaySymbol, today);
    } else {
        const pair = await optionChainService.getLatestAndPrevClose(displaySymbol);
        if (effectiveSpot == null && pair.value != null) effectiveSpot = pair.value;
        prevClose = pair.prevClose;
    }
    const spotChange = prevClose != null && effectiveSpot > 0 ? Number((effectiveSpot - prevClose).toFixed(2)) : null;
    const spotChangePercent =
        prevClose != null && effectiveSpot > 0 && prevClose > 0
            ? Number((((effectiveSpot - prevClose) / prevClose) * 100).toFixed(2))
            : null;

    // VIX resolution: live worker cache -> DB (freshest of ohlcv_data/
    // live_index_ticks, see getLatestKnownValue) -> ATM Implied Volatility.
    // The old DB fallback read ohlcv_data alone, which can sit weeks stale
    // (nightly cron gap) while live_index_ticks is far fresher — found
    // 2026-12-20 showing a 2026-11-08 VIX value as if it were current.
    // When the live cache is empty, `vixDbFallback` is fetched ONCE as a
    // {value, prevClose} pair off the same merged ohlcv_data/live_index_ticks
    // timeline (getLatestAndPrevClose) — see its header comment. Computing
    // "current" and "previous close" from two independent lookups let them
    // land on the exact same trading date (worker not live, no "today" row
    // yet), which made vixChangePercent always show a fake flat 0.00%.
    let vix = vixEntry && vixEntry.ltp != null ? Number(vixEntry.ltp) : null;
    let vixDbFallback = null;
    if (vix == null) {
        try {
            vixDbFallback = await optionChainService.getLatestAndPrevClose("INDIAVIX");
            if (vixDbFallback.value != null) vix = Number(vixDbFallback.value.toFixed(2));
        } catch (err) {
            console.error("[optionChain] VIX DB fallback failed:", err.message);
        }
    }
    if (vix == null && payload.atmStrike != null && Array.isArray(payload.rows)) {
        const atmRow = payload.rows.find((r) => r.strike === payload.atmStrike);
        const atmIv = atmRow?.ce?.iv || atmRow?.pe?.iv;
        if (atmIv && atmIv > 0) {
            vix = Number(Number(atmIv).toFixed(2));
        }
    }

    // VIX vs its own last recorded EOD close — same "null when unknown,
    // never fabricated" convention as spotChangePercent above. Note VIX
    // moves inversely to risk sentiment (up = more fear), but this is still
    // a plain price delta, not a P&L signal, so it's colored the same
    // green-up/red-down way as every other price change in this app.
    //
    // Prefer the live tick's own `close` field (marketCache.getVix().close)
    // over the DB fallback when the feed is live — unlike the index/stock
    // `close` field (which was found stale/stuck, see getPreviousDayClose's
    // ltp-based fallback for NIFTY), Angel One's VIX `close` field was
    // cross-checked against a real external VIX quote (Investing.com,
    // 2026-11-11: 17.42) and matched exactly, while ohlcv_data's VIX row was
    // several days stale (nightly cron gap, same root cause as the NIFTY
    // issue). VIX ticks were also only cache/IPC'd, never persisted to
    // MySQL (CLAUDE.md Gotcha #13) until this same pass added them to
    // live_index_ticks — so there's no historical VIX row to fall back to
    // yet; the live cache is the only trustworthy source until tomorrow.
    const vixPrevClose =
        vixEntry && vixEntry.close != null
            ? Number(vixEntry.close)
            : vixDbFallback != null
              ? vixDbFallback.prevClose
              : null;
    const vixChangePercent = optionChainService.pctChange(vix, vixPrevClose);

    // Future price resolution: live worker cache -> DB (futures_history) -> Synthetic future
    let futurePrice = futureEntry && futureEntry.ltp != null ? Number(futureEntry.ltp) : null;
    let futureExpiry = futureEntry ? futureEntry.expiry : null;

    if (futurePrice == null) {
        try {
            let futRow = [];
            if (payload.selectedExpiry) {
                [futRow] = await pool.query(
                    `SELECT close, expiry FROM futures_history 
                     WHERE symbol = ? AND expiry = ? 
                     ORDER BY trade_date DESC, trade_time DESC LIMIT 1`,
                    [displaySymbol, payload.selectedExpiry]
                );
            }
            if (!futRow || !futRow.length) {
                [futRow] = await pool.query(
                    `SELECT close, expiry FROM futures_history 
                     WHERE symbol = ? AND expiry >= CURDATE() 
                     ORDER BY trade_date DESC, trade_time DESC, expiry ASC LIMIT 1`,
                    [displaySymbol]
                );
            }
            if (futRow && futRow.length && futRow[0].close != null) {
                futurePrice = Number(Number(futRow[0].close).toFixed(2));
                futureExpiry = futRow[0].expiry ? String(futRow[0].expiry).slice(0, 10) : null;
            }
        } catch (err) {
            console.error("[optionChain] futurePrice DB fallback failed:", err.message);
        }
    }
    // Synthetic future fallback from spot + ATM (CE - PE) or spot
    if (futurePrice == null && payload.spotPrice != null) {
        if (payload.atmStrike != null && Array.isArray(payload.rows)) {
            const atmRow = payload.rows.find((r) => r.strike === payload.atmStrike);
            if (atmRow && atmRow.ce?.ltp != null && atmRow.pe?.ltp != null) {
                futurePrice = Number((payload.atmStrike + (atmRow.ce.ltp - atmRow.pe.ltp)).toFixed(2));
                futureExpiry = payload.selectedExpiry;
            }
        }
        if (futurePrice == null) {
            futurePrice = Number(Number(payload.spotPrice).toFixed(2));
            futureExpiry = payload.selectedExpiry;
        }
    }

    // All active future contracts for the dropdown
    let futures = [];
    try {
        let [futList] = await pool.query(
            `SELECT DATE_FORMAT(expiry, '%Y-%m-%d') as expiry, 
                    SUBSTRING_INDEX(GROUP_CONCAT(close ORDER BY trade_date DESC, trade_time DESC), ',', 1) as close, 
                    SUBSTRING_INDEX(GROUP_CONCAT(COALESCE(oi, 0) ORDER BY trade_date DESC, trade_time DESC), ',', 1) as oi, 
                    MAX(trade_date) as last_date 
             FROM futures_history 
             WHERE symbol = ? 
               AND expiry >= CURDATE() 
               AND trade_date >= (SELECT DATE_SUB(MAX(trade_date), INTERVAL 45 DAY) FROM futures_history WHERE symbol = ?) 
             GROUP BY expiry 
             ORDER BY expiry ASC`,
            [displaySymbol, displaySymbol]
        );
        if (!futList || !futList.length) {
            [futList] = await pool.query(
                `SELECT DATE_FORMAT(expiry, '%Y-%m-%d') as expiry, 
                        SUBSTRING_INDEX(GROUP_CONCAT(close ORDER BY trade_date DESC, trade_time DESC), ',', 1) as close, 
                        SUBSTRING_INDEX(GROUP_CONCAT(COALESCE(oi, 0) ORDER BY trade_date DESC, trade_time DESC), ',', 1) as oi, 
                        MAX(trade_date) as last_date 
                 FROM futures_history 
                 WHERE symbol = ? AND expiry >= CURDATE() 
                 GROUP BY expiry 
                 ORDER BY expiry ASC LIMIT 3`,
                [displaySymbol]
            );
        }
        if (futList && futList.length) {
            futures = futList.map((f) => ({
                expiry: f.expiry,
                price: Number(Number(f.close).toFixed(2)),
                oi: f.oi ? Number(f.oi) : null,
                lastDate: f.last_date,
            }));
        }
    } catch (err) {
        console.error("[optionChain] futures list DB failed:", err.message);
    }

    if (futureEntry && futureEntry.ltp != null) {
        const liveExp = futureEntry.expiry ? String(futureEntry.expiry).slice(0, 10) : futureExpiry;
        const existing = futures.find((f) => f.expiry === liveExp);
        if (existing) {
            existing.price = Number(futureEntry.ltp);
            if (futureEntry.oi) existing.oi = Number(futureEntry.oi);
        } else {
            futures.unshift({
                expiry: liveExp,
                price: Number(futureEntry.ltp),
                oi: futureEntry.oi ? Number(futureEntry.oi) : null,
                lastDate: new Date().toISOString().slice(0, 10),
            });
        }
    }

    if (!futures.length && futurePrice != null) {
        futures = [
            {
                expiry: futureExpiry || payload.selectedExpiry,
                price: futurePrice,
                oi: null,
                lastDate: null,
            }
        ];
    }

    // Merge in every expiry the instrument master says is ACTUALLY trading
    // today (ground truth from the scrip master), not just whichever ones
    // happen to have price history backfilled into `futures_history`
    // (2026-11-09: NIFTY's far-month future was missing from the dropdown
    // for exactly this reason — only 2 of its 3 live months had stored
    // data). A listed expiry with no known price shows `price: null`
    // ("—" in the UI) rather than a fabricated number — never guess.
    try {
        const liveFutures = await instrumentMaster.getAllFutures(displaySymbol);
        for (const lf of liveFutures) {
            if (!futures.some((f) => f.expiry === lf.expiry)) {
                futures.push({ expiry: lf.expiry, price: null, oi: null, lastDate: null });
            }
        }
        futures.sort((a, b) => a.expiry.localeCompare(b.expiry));
    } catch (err) {
        console.error("[optionChain] instrument-master futures merge failed:", err.message);
    }

    // Enrich ALL active future contracts (Near, Next, Far) with real live Upstox
    // LTP + OI so the header FUT button and dropdown always match exactly and
    // Buy/Sell works for every listed contract (not just the near month).
    try {
        const expList = futures.map((f) => f.expiry).filter(Boolean);
        const liveFutMap = await fetchLiveFuturesQuotes(displaySymbol, expList);
        if (liveFutMap && liveFutMap.size > 0) {
            for (const f of futures) {
                const lq = liveFutMap.get(f.expiry);
                if (lq) {
                    f.price = lq.price;
                    if (lq.oi != null) f.oi = lq.oi;
                    f.lastDate = lq.lastDate;
                }
            }
            const firstWithPrice = futures.find((f) => f.price != null);
            if (firstWithPrice) {
                futurePrice = firstWithPrice.price;
                futureExpiry = firstWithPrice.expiry;
            }
        }
    } catch (err) {
        console.error("[optionChain] Upstox live futures enrichment failed:", err.message);
    }

    return {
        ...payload,
        expiries,
        vix,
        futurePrice,
        futureExpiry,
        futures,
        lotSize,
        spotPrevClose: prevClose,
        spotChange,
        spotChangePercent,
        vixPrevClose,
        vixChangePercent,
        marketStatus: {
            isOpen: marketHours.isTradingTime(),
            nextOpen: marketHours.getNextMarketOpen(),
            feedConnected: cacheStatus.feedConnected,
            liveDataFresh: cacheStatus.fresh,
            timestamp: new Date().toISOString(),
        },
    };
}

/** GET /api/option-chain/symbols/list — every symbol with real data, for the Select Asset dropdown. */
async function listSymbols(req, res) {
    try {
        const result = await optionChainService.listSymbols();
        res.json(result);
    } catch (err) {
        console.error("[ListSymbols Error]", err);
        res.status(500).json({ error: err.message || "Failed to list symbols" });
    }
}

async function getOptionChain(req, res) {
    try {
        const { symbol } = req.params;
        const { expiry, forceLive = false } = req.query;

        const payload = await optionChainService.getOptionChain(symbol, expiry, forceLive === "true");
        res.json(await withMarketExtras(payload, payload.symbol));
    } catch (err) {
        console.error("[OptionChain Error]", err);
        res.status(err.status || 500).json({
            error: err.message || "Failed to fetch option chain",
            timestamp: new Date().toISOString(),
        });
    }
}

/**
 * POST /api/option-chain/refresh — kept for the frontend's manual refresh
 * button. With the worker architecture there is nothing to "re-fetch" from a
 * broker (the cache is already the freshest data we have), so this simply
 * returns the current best payload, forcing the live path when possible.
 */
async function refreshOptionChain(req, res) {
    try {
        const { symbol, expiry } = req.body || {};
        if (!symbol) {
            return res.status(400).json({ error: "Symbol is required" });
        }
        const payload = await optionChainService.getOptionChain(symbol, expiry, true);
        res.json({
            success: true,
            live: !payload.isHistorical,
            message: payload.isHistorical
                ? "Live cache unavailable (market closed or worker down) — served latest historical snapshot"
                : "Live data served from market cache",
            timestamp: new Date().toISOString(),
        });
    } catch (err) {
        console.error("[Refresh Error]", err);
        res.status(500).json({
            error: err.message || "Failed to refresh option chain",
            timestamp: new Date().toISOString(),
        });
    }
}

// The 7 NSE/BSE F&O indices (CLAUDE.md Phase 13's own list) + India VIX —
// one lightweight quote per symbol for the navbar's ticker marquee. Reads
// only marketCache (in-memory, no DB hit) when the worker is live, falling
// back to optionChainService.getLatestAndPrevClose's merged timeline (see
// its header comment for why that one function, not two independent
// lookups) when it isn't — never the full option-chain payload, which would
// mean 8 heavy option-row/ATM/max-pain computations just to show a spot
// price and a %, on every ticker refresh.
const INDEX_QUOTE_LIST = [
    { symbol: "NIFTY", name: "NIFTY 50" },
    { symbol: "BANKNIFTY", name: "BANK NIFTY" },
    { symbol: "FINNIFTY", name: "FIN NIFTY" },
    { symbol: "MIDCPNIFTY", name: "MIDCAP NIFTY" },
    { symbol: "NIFTYNXT50", name: "NIFTY NEXT 50" },
    { symbol: "SENSEX", name: "SENSEX" },
    { symbol: "BANKEX", name: "BANKEX" },
    { symbol: "INDIAVIX", name: "INDIA VIX" },
];

const INDEX_QUOTE_UPSTOX_KEYS = {
    NIFTY: "NSE_INDEX|Nifty 50",
    BANKNIFTY: "NSE_INDEX|Nifty Bank",
    FINNIFTY: "NSE_INDEX|Nifty Fin Service",
    MIDCPNIFTY: "NSE_INDEX|NIFTY MID SELECT",
    NIFTYNXT50: "NSE_INDEX|Nifty Next 50",
    SENSEX: "BSE_INDEX|SENSEX",
    BANKEX: "BSE_INDEX|BANKEX",
    INDIAVIX: "NSE_INDEX|India VIX",
};
let upstoxTickerCache = { map: {}, at: 0 };

async function fetchUpstoxIndexQuoteMap() {
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token) return {};
    if (Date.now() - upstoxTickerCache.at < 2500 && Object.keys(upstoxTickerCache.map).length > 0) {
        return upstoxTickerCache.map;
    }
    try {
        const keys = Object.values(INDEX_QUOTE_UPSTOX_KEYS);
        const res = await fetch(
            `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(keys.join(","))}`,
            {
                headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(4000),
            }
        );
        if (!res.ok) return upstoxTickerCache.map;
        const json = await res.json().catch(() => null);
        const data = json?.data || {};
        const map = {};
        for (const [sym, key] of Object.entries(INDEX_QUOTE_UPSTOX_KEYS)) {
            const colonKey = key.replace("|", ":");
            const entry = data[colonKey] || data[key] || null;
            if (entry && Number(entry.last_price) > 0) {
                const ltp = Number(entry.last_price);
                const netChg = entry.net_change != null ? Number(entry.net_change) : null;
                const prevClose = netChg != null ? Number((ltp - netChg).toFixed(2)) : null;
                map[sym] = { price: ltp, prevClose };
            }
        }
        if (Object.keys(map).length > 0) {
            upstoxTickerCache = { map, at: Date.now() };
        }
        return map;
    } catch {
        return upstoxTickerCache.map;
    }
}

async function getIndexQuotes(req, res) {
    try {
        const isVix = (sym) => sym === "INDIAVIX";
        const today = instrumentMaster.todayIst();
        const toIstDate = (ts) => {
            if (!ts) return null;
            const ms = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000;
            if (!Number.isFinite(ms)) return null;
            const d = new Date(ms + 19800 * 1000);
            return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
        };

        const upstoxMap = await fetchUpstoxIndexQuoteMap();

        const results = await Promise.all(
            INDEX_QUOTE_LIST.map(async ({ symbol, name }) => {
                const uq = upstoxMap[symbol];
                if (uq && uq.price != null) {
                    const price = uq.price;
                    const prevClose =
                        uq.prevClose != null
                            ? uq.prevClose
                            : await optionChainService.getPreviousDayClose(symbol, today).catch(() => null);
                    const change = prevClose != null ? Number((price - prevClose).toFixed(2)) : null;
                    const changePercent =
                        change != null && prevClose > 0 ? Number(((change / prevClose) * 100).toFixed(2)) : null;
                    return { symbol, name, price, prevClose, change, changePercent };
                }

                const live = isVix(symbol) ? marketCache.getVix() : marketCache.getSpot(symbol);
                const liveDate = live ? toIstDate(live.timestamp) : null;
                const isTodayLive = live && live.ltp != null && liveDate === today;

                let price = null;
                let prevClose = null;

                if (isTodayLive) {
                    price = Number(live.ltp);
                    prevClose =
                        isVix(symbol) && live.close != null
                            ? Number(live.close)
                            : await optionChainService.getPreviousDayClose(symbol, today);
                } else {
                    const pair = await optionChainService.getLatestAndPrevClose(symbol);
                    price = pair.value;
                    prevClose = pair.prevClose;
                    if (price == null && live && live.ltp != null) {
                        price = Number(live.ltp);
                    }
                }

                const change = price != null && prevClose != null ? Number((price - prevClose).toFixed(2)) : null;
                const changePercent =
                    price != null && prevClose != null && prevClose > 0
                        ? Number((((price - prevClose) / prevClose) * 100).toFixed(2))
                        : null;
                return { symbol, name, price, prevClose, change, changePercent };
            })
        );
        res.json({ indices: results, timestamp: new Date().toISOString() });
    } catch (err) {
        console.error("[IndexQuotes Error]", err);
        res.status(500).json({ error: err.message || "Failed to load index quotes" });
    }
}

module.exports = { getOptionChain, refreshOptionChain, listSymbols, getIndexQuotes };
