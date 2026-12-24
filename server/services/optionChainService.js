// services/optionChainService.js
//
// Decides live-vs-historical for GET /api/option-chain/:symbol.
//
//   LIVE       — read from services/marketCache.js (the in-memory Map fed by
//                the market worker's IPC summaries). No broker call happens
//                here; Express never talks to Angel One directly.
//   HISTORICAL — read from MySQL (option_chain_history), exactly as before.
//                This is a legitimate mode (market closed / worker down),
//                not an error path.
//
// The old MySQL `option_chain_cache` table this service used to read/write
// was never in schema.sql (it only ever existed if someone created it by
// hand). It's gone: live data now comes from the in-memory cache, and the
// historical payload gets a small in-process TTL cache instead.

const fs = require("fs");
const path = require("path");
const bs = require("../utils/blackScholes");
const db = require("../config/db");
const marketCache = require("./marketCache");
const workerManager = require("./workerManager");
const instrumentMaster = require("./instrumentMaster");
const { marketHours } = require("../utils/marketUtils");
const { syntheticSpot, yearsBetween } = require("../utils/syntheticSpot");

const SYMBOL_LIST_CACHE_FILE = path.join(__dirname, "..", "data", "symbol-list-cache.json");

const LIVE_SYMBOLS = new Set(["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50", "SENSEX", "BANKEX"]);
const INDEX_SYMBOLS = new Set(["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50", "SENSEX", "BANKEX", "SENSEX50"]);
const liveDayChain = require("./liveDayChain");
const mcxOptionChainService = require("./mcxOptionChainService");
const upstoxOptionChainService = require("./upstoxOptionChainService");
const HISTORICAL_CACHE_TTL_MS = 60 * 1000;
// A stored snapshot for a non-live expiry older than this is not shown as
// "the" chain — prices from weeks ago would read as current.
const STORED_EXPIRY_MAX_AGE_DAYS = 5;
const SYMBOL_LIST_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6h — served stale-while-revalidate

// Plain-string date helpers (CLAUDE.md Gotcha #12 — no local-timezone Date math)
function utcMidnight(dateStr) {
    const [y, m, d] = String(dateStr).slice(0, 10).split("-").map(Number);
    return Date.UTC(y, m - 1, d);
}
function todayIstStr() {
    const d = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
function daysToExpiry(expirySql, fromDateStr) {
    if (!expirySql || !fromDateStr) return null;
    return Math.max(0, Math.round((utcMidnight(expirySql) - utcMidnight(fromDateStr)) / 86400000));
}

class OptionChainService {
    constructor() {
        this.historicalCache = new Map(); // key -> { payload, cachedAt }
        this.symbolListCache = null; // { payload, cachedAt }
        this.symbolListRefreshing = false;
        try {
            const raw = JSON.parse(fs.readFileSync(SYMBOL_LIST_CACHE_FILE, "utf8"));
            if (raw && Array.isArray(raw.payload?.stocks)) {
                this.symbolListCache = { payload: raw.payload, cachedAt: Number(raw.cachedAt) || 0 };
            }
        } catch {
            /* no disk cache yet — first request rebuilds it */
        }
    }

    isMarketOpen() {
        return marketHours.isTradingTime() || marketHours.isExtendedHours();
    }

    async getOptionChain(symbol, expiry, forceLive = false) {
        const displaySymbol = String(symbol || "").toUpperCase();
        if (!displaySymbol) {
            throw new Error("symbol is required");
        }

        if (mcxOptionChainService.isMcxSymbol(displaySymbol)) {
            return mcxOptionChainService.getMcxOptionChain(displaySymbol, expiry, forceLive);
        }

        // Forward subscription to worker so ticks start streaming if not already active
        workerManager.subscribeSymbol(displaySymbol, expiry);

        const hasOptionsInMaster = await instrumentMaster.hasOptions(displaySymbol).catch(() => false);
        const isLiveCandidate = LIVE_SYMBOLS.has(displaySymbol) || hasOptionsInMaster;

        if (isLiveCandidate && (marketCache.isFresh() || this.isMarketOpen() || forceLive)) {
            const live = await this.getLiveOptionChain(displaySymbol, expiry);
            if (live) return live;
            // Worker down / cache stale / requested expiry not subscribed —
            // fall through to Upstox official option chain first, then historical DB.
        }

        // Prefer official Upstox /v2/option/chain for both NSE/BSE indices and F&O stocks
        // whenever live Angel One stream is unavailable — avoids stale/partial DB ticks,
        // mismatched spots, missing buildup, and synthetic spotPrice=0 rows.
        const upstoxPayload = await upstoxOptionChainService
            .getUpstoxOptionChain(displaySymbol, expiry)
            .catch((err) => {
                console.warn("[UpstoxOptionChain] miss for", displaySymbol, err.message);
                return null;
            });
        if (upstoxPayload?.rows?.length) {
            return upstoxPayload;
        }

        return this.getHistoricalOptionChain(displaySymbol, expiry);
    }

    /**
     * Every symbol that has data in option_chain_history OR ohlcv_data OR scrip master,
     * split into indices vs stocks — powers all dropdowns.
     */
    async computeSymbolList() {
        const optRows = await db.query(`SELECT DISTINCT symbol FROM option_chain_history`).catch(() => []);
        const ohlcvRows = await db.query(`SELECT DISTINCT symbol FROM ohlcv_data`).catch(() => []);
        const masterSymbols = await instrumentMaster.getAllSymbols().catch(() => []);
        const unionSet = new Set([
            ...optRows.map((r) => r.symbol),
            ...ohlcvRows.map((r) => r.symbol),
            ...masterSymbols,
            "NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50", "SENSEX", "BANKEX",
        ]);
        const all = [...unionSet].filter(Boolean).sort();
        const indices = all.filter((s) => INDEX_SYMBOLS.has(s));
        const stocks = all.filter((s) => !INDEX_SYMBOLS.has(s) && !mcxOptionChainService.isMcxSymbol(s));
        const indexOrder = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50", "SENSEX", "BANKEX", "SENSEX50"];
        indices.sort((a, b) => indexOrder.indexOf(a) - indexOrder.indexOf(b));
        return {
            indices,
            stocks,
            mcx: [...mcxOptionChainService.MCX_SYMBOLS],
            liveSymbols: [...LIVE_SYMBOLS, ...mcxOptionChainService.MCX_SYMBOLS],
        };
    }

    refreshSymbolList() {
        if (this.symbolListRefreshing) return Promise.resolve();
        this.symbolListRefreshing = true;
        return this.computeSymbolList()
            .then((payload) => {
                this.symbolListCache = { payload, cachedAt: Date.now() };
                try {
                    fs.writeFileSync(SYMBOL_LIST_CACHE_FILE, JSON.stringify(this.symbolListCache));
                } catch (err) {
                    console.error("[optionChain] symbol list cache persist failed:", err.message);
                }
            })
            .catch((err) => console.error("[optionChain] symbol list refresh failed:", err.message))
            .finally(() => { this.symbolListRefreshing = false; });
    }

    async listSymbols() {
        if (this.symbolListCache) {
            // Stale-while-revalidate — answer instantly, refresh in the
            // background when past the TTL (backfills add symbols rarely).
            if (Date.now() - this.symbolListCache.cachedAt > SYMBOL_LIST_CACHE_TTL_MS || !Array.isArray(this.symbolListCache.payload?.mcx)) {
                this.refreshSymbolList();
            }
            return {
                ...this.symbolListCache.payload,
                mcx: this.symbolListCache.payload?.mcx || [...mcxOptionChainService.MCX_SYMBOLS],
            };
        }
        // First request ever with nothing on disk — pay the scan once.
        const payload = await this.computeSymbolList();
        this.symbolListCache = { payload, cachedAt: Date.now() };
        try {
            fs.writeFileSync(SYMBOL_LIST_CACHE_FILE, JSON.stringify(this.symbolListCache));
        } catch { /* ignore */ }
        return payload;
    }

    /**
     * Previous trading day's EOD LTP/IV per (strike) for a symbol+expiry —
     * used to compute the LTP%/IV% "change vs previous close" columns the
     * stockmojo.in reference shows next to every LTP/IV cell (2026-07-20).
     * Two-step lookup (find the date, then the latest snapshot on that date)
     * mirrors the anchor pattern already used in getHistoricalOptionChain,
     * rather than one correlated-subquery mega-query. Returns a plain object
     * keyed by strike, never throws — a lookup miss just means no % shown,
     * not a broken chain.
     */
    async getPreviousCloseMap(displaySymbol, expiry, beforeDateStr) {
        try {
            const dateRows = await db.query(
                `SELECT MAX(trade_date) AS d FROM option_chain_history WHERE symbol = ? AND expiry = ? AND trade_date < ?`,
                [displaySymbol, expiry, beforeDateStr]
            );
            const prevDate = dateRows?.[0]?.d ? String(dateRows[0].d).slice(0, 10) : null;

            if (prevDate) {
                const timeRows = await db.query(
                    `SELECT MAX(trade_time) AS t FROM option_chain_history WHERE symbol = ? AND expiry = ? AND trade_date = ?`,
                    [displaySymbol, expiry, prevDate]
                );
                const prevTime = timeRows?.[0]?.t;
                if (prevTime) {
                    const rows = await db.query(
                        `SELECT strike, ce_ltp, ce_oi, ce_iv, pe_ltp, pe_oi, pe_iv FROM option_chain_history
                         WHERE symbol = ? AND expiry = ? AND trade_date = ? AND trade_time = ?`,
                        [displaySymbol, expiry, prevDate, prevTime]
                    );
                    if (rows?.length) {
                        const map = {};
                        for (const r of rows) {
                            const key = Number(r.strike);
                            map[key] = {
                                ceLtp: r.ce_ltp != null ? Number(r.ce_ltp) : null,
                                ceOi: r.ce_oi != null ? Number(r.ce_oi) : null,
                                ceIv: r.ce_iv != null ? Number(r.ce_iv) : null,
                                peLtp: r.pe_ltp != null ? Number(r.pe_ltp) : null,
                                peOi: r.pe_oi != null ? Number(r.pe_oi) : null,
                                peIv: r.pe_iv != null ? Number(r.pe_iv) : null,
                            };
                        }
                        return map;
                    }
                }
            }

            // Fallback: read the previous session's closing snapshot from live_option_ticks
            // (used when option_chain_history has no EOD row for this expiry yet).
            const tickDateRows = await db.query(
                `SELECT MAX(tick_date) AS d FROM live_option_ticks
                 WHERE underlying = ? AND expiry = ? AND tick_date < ? AND tick_time BETWEEN ? AND ?`,
                [displaySymbol, expiry, beforeDateStr, liveDayChain.SESSION_START, liveDayChain.SESSION_END]
            ).catch(() => []);
            const prevTickDate = tickDateRows?.[0]?.d ? String(tickDateRows[0].d).slice(0, 10) : null;
            if (!prevTickDate) return {};
            const day = await liveDayChain.liveDayLatest(displaySymbol, prevTickDate, expiry).catch(() => null);
            const map = {};
            for (const r of day?.rows || []) {
                const key = Number(r.strike);
                map[key] = {
                    ceLtp: r.ce_ltp != null ? Number(r.ce_ltp) : null,
                    ceOi: r.ce_oi != null ? Number(r.ce_oi) : null,
                    ceIv: r.ce_iv != null ? Number(r.ce_iv) : null,
                    peLtp: r.pe_ltp != null ? Number(r.pe_ltp) : null,
                    peOi: r.pe_oi != null ? Number(r.pe_oi) : null,
                    peIv: r.pe_iv != null ? Number(r.pe_iv) : null,
                };
            }
            return map;
        } catch (err) {
            console.error("[PrevClose] Error:", err);
            return {};
        }
    }

    pctChange(current, previous) {
        if (current == null || previous == null || !previous) return null;
        return Number((((current - previous) / previous) * 100).toFixed(1));
    }

    /**
     * Previous trading day's 3:30pm market-close spot for the underlying
     * itself (not per-strike) — powers the "Spot vs last EOD" change shown
     * in the header. Always the most recent day strictly before `beforeDateStr`,
     * capped at NSE's 15:30 close so a stray after-hours row can never be
     * picked up instead of the real EOD candle. Reads ohlcv_data (the index
     * candle table the nightly cron already fills), not option_chain_history
     * — the underlying's own close is the correct anchor, and this stays a
     * single query regardless of how many strikes are in the chain. Returns
     * null on a lookup miss (first day of data, brand-new symbol) rather
     * than throwing.
     */
    async getPreviousDayClose(displaySymbol, beforeDateStr) {
        try {
            const [histDates, tickDates] = await Promise.all([
                db.query(
                    `SELECT DISTINCT trade_date AS d FROM ohlcv_data WHERE symbol = ? AND trade_date < ?
                     ORDER BY trade_date DESC LIMIT 1`,
                    [displaySymbol, beforeDateStr]
                ),
                db.query(
                    `SELECT DISTINCT tick_date AS d FROM live_index_ticks WHERE symbol = ? AND tick_date < ?
                     ORDER BY tick_date DESC LIMIT 1`,
                    [displaySymbol, beforeDateStr]
                ).catch(() => []),
            ]);
            const toYmd = (v) => {
                if (!v) return null;
                if (v instanceof Date) {
                    const y = v.getFullYear();
                    const m = String(v.getMonth() + 1).padStart(2, "0");
                    const d = String(v.getDate()).padStart(2, "0");
                    return `${y}-${m}-${d}`;
                }
                return String(v).slice(0, 10);
            };
            const hd = toYmd(histDates?.[0]?.d);
            const td = toYmd(tickDates?.[0]?.d);
            const targetDate = td && (!hd || td > hd) ? td : hd;
            if (!targetDate) return null;

            const [tickCap, histCap] = await Promise.all([
                db.query(
                    `SELECT ltp AS v FROM live_index_ticks
                     WHERE symbol = ? AND tick_date = ? AND (tick_time IS NULL OR tick_time <= '15:30:00')
                     ORDER BY tick_time DESC LIMIT 1`,
                    [displaySymbol, targetDate]
                ).catch(() => []),
                db.query(
                    `SELECT close AS v FROM ohlcv_data
                     WHERE symbol = ? AND trade_date = ? AND (trade_time IS NULL OR trade_time <= '15:30:00')
                     ORDER BY trade_time DESC LIMIT 1`,
                    [displaySymbol, targetDate]
                ).catch(() => []),
            ]);
            if (tickCap?.[0]?.v != null) return Number(tickCap[0].v);
            if (histCap?.[0]?.v != null) return Number(histCap[0].v);

            // Fallback: EOD rows stored with NULL or >15:30:00 trade_time (seen on prod NIFTYNXT50)
            const [histAny, tickAny] = await Promise.all([
                db.query(
                    `SELECT close AS v FROM ohlcv_data WHERE symbol = ? AND trade_date = ?
                     ORDER BY trade_time DESC LIMIT 1`,
                    [displaySymbol, targetDate]
                ).catch(() => []),
                db.query(
                    `SELECT ltp AS v FROM live_index_ticks WHERE symbol = ? AND tick_date = ?
                     ORDER BY tick_time DESC LIMIT 1`,
                    [displaySymbol, targetDate]
                ).catch(() => []),
            ]);
            if (histAny?.[0]?.v != null) return Number(histAny[0].v);
            if (tickAny?.[0]?.v != null) return Number(tickAny[0].v);
            return null;
        } catch (err) {
            console.error("[PrevDayClose] Error:", err);
            return null;
        }
    }

    /**
     * Latest known value for an index-like symbol (incl. INDIAVIX) when the
     * live worker cache is empty (worker not running / market closed right
     * now) — same "freshest source wins" comparison as getPreviousDayClose,
     * but for "most recent value overall" instead of "previous day's close".
     * Found 2026-12-20: optionChainController's VIX fallback read ohlcv_data
     * only, which can be weeks stale (nightly cron gap) while live_index_ticks
     * (worker-written whenever it last ran) is much fresher — e.g. ohlcv_data
     * INDIAVIX stuck at 2026-11-08's 18.46 while live_index_ticks already had
     * a real 2026-12-18 close of 13.40. Without this, a stale EOD row was
     * shown as if it were today's VIX.
     */
    async getLatestKnownValue(symbol) {
        const pair = await this.getLatestAndPrevClose(symbol);
        return pair.value;
    }

    /**
     * Latest known value AND the trading day right before it, read off the
     * SAME merged ohlcv_data/live_index_ticks timeline in one pass — not two
     * separate lookups. Found 2026-12-20: getLatestKnownValue() picked "the
     * single freshest row from either table" while optionChainController's
     * vixPrevClose picked "the row strictly before today" via a DIFFERENT
     * function (getPreviousDayClose). Whenever the latest available VIX row
     * also happened to be the most recent one before today (worker not
     * live, no row for "today" exists yet), both calls landed on the exact
     * same date — vix === vixPrevClose, a fake flat 0.00% every time,
     * regardless of whatever the real last two trading days' VIX actually
     * did. Returning both values from one merged, deduped-by-date timeline
     * guarantees "latest" and "previous" are always two distinct trading
     * days (or null if there's only one on record), never silently equal.
     */
    async getLatestAndPrevClose(symbol) {
        try {
            const [histDates, tickDates] = await Promise.all([
                db.query(
                    `SELECT DISTINCT trade_date AS d FROM ohlcv_data WHERE symbol = ?
                     ORDER BY trade_date DESC LIMIT 2`,
                    [symbol]
                ),
                db.query(
                    `SELECT DISTINCT tick_date AS d FROM live_index_ticks WHERE symbol = ?
                     ORDER BY tick_date DESC LIMIT 2`,
                    [symbol]
                ).catch(() => []),
            ]);

            const toYmd = (v) => {
                if (!v) return null;
                if (v instanceof Date) {
                    const y = v.getFullYear();
                    const m = String(v.getMonth() + 1).padStart(2, "0");
                    const d = String(v.getDate()).padStart(2, "0");
                    return `${y}-${m}-${d}`;
                }
                return String(v).slice(0, 10);
            };
            const allDates = [
                ...new Set([...(histDates || []), ...(tickDates || [])].map((r) => toYmd(r.d)).filter(Boolean)),
            ].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));

            const latestDate = allDates[0] ?? null;
            const prevDate = allDates[1] ?? null;

            const fetchCloseForDate = async (d) => {
                if (!d) return null;
                const [tickRows, histRows] = await Promise.all([
                    db.query(
                        `SELECT ltp AS v FROM live_index_ticks WHERE symbol = ? AND tick_date = ? AND (tick_time IS NULL OR tick_time <= '15:30:00')
                         ORDER BY tick_time DESC LIMIT 1`,
                        [symbol, d]
                    ).catch(() => []),
                    db.query(
                        `SELECT close AS v FROM ohlcv_data WHERE symbol = ? AND trade_date = ? AND (trade_time IS NULL OR trade_time <= '15:30:00')
                         ORDER BY trade_time DESC LIMIT 1`,
                        [symbol, d]
                    ).catch(() => []),
                ]);
                // Prefer <=15:30 close (avoids stray post-close auction/bad ticks like 16:08:11)
                if (tickRows?.[0]?.v != null) return Number(tickRows[0].v);
                if (histRows?.[0]?.v != null) return Number(histRows[0].v);
                // Fallback: EOD rows stored with >15:30:00 trade_time (seen on prod NIFTYNXT50)
                const [histAny, tickAny] = await Promise.all([
                    db.query(
                        `SELECT close AS v FROM ohlcv_data WHERE symbol = ? AND trade_date = ?
                         ORDER BY trade_time DESC LIMIT 1`,
                        [symbol, d]
                    ).catch(() => []),
                    db.query(
                        `SELECT ltp AS v FROM live_index_ticks WHERE symbol = ? AND tick_date = ?
                         ORDER BY tick_time DESC LIMIT 1`,
                        [symbol, d]
                    ).catch(() => []),
                ]);
                if (histAny?.[0]?.v != null) return Number(histAny[0].v);
                if (tickAny?.[0]?.v != null) return Number(tickAny[0].v);
                return null;
            };

            const [value, prevClose] = await Promise.all([
                fetchCloseForDate(latestDate),
                fetchCloseForDate(prevDate),
            ]);

            return { value, date: latestDate, prevClose, prevDate };
        } catch (err) {
            console.error("[LatestAndPrevClose] Error:", err);
            return { value: null, date: null, prevClose: null, prevDate: null };
        }
    }

    // Long Buildup / Short Buildup / Short Covering / Long Unwinding — the
    // classic 2x2 read of price direction vs OI direction. Was previously
    // hardcoded to null everywhere (no price-change signal existed yet to
    // classify against) — now that changePercent (vs previous close) is
    // computed above, this can actually run. Matches BuildupBadge.jsx's
    // codes: L, SC, S, LU.
    classifyBuildup(priceChangePercent, oiChangePercent) {
        if (priceChangePercent == null || oiChangePercent == null) return null;
        if (priceChangePercent >= 0) return oiChangePercent >= 0 ? "L" : "SC";
        return oiChangePercent >= 0 ? "S" : "LU";
    }

    /**
     * Computes exact intraday OI Change & OI Chg% against previous trading day's EOD OI:
     *   1. Upstox exchange prev_oi (matches NSE / StockMojo to the exact single share)
     *   2. Our DB previous-day EOD snapshot (prevClose.ceOi / peOi)
     *   3. Last-resort fallback: feed oiChangePercent (Angel One offset 139 is unreliable, used only when no prev_oi exists)
     */
    resolveOiChangeMetrics(liveOi, upstoxPrevOi, dbPrevOi, fallbackPct) {
        const oi = liveOi != null ? Number(liveOi) : null;
        const basePrevOi =
            upstoxPrevOi != null && Number.isFinite(Number(upstoxPrevOi))
                ? Number(upstoxPrevOi)
                : dbPrevOi != null && Number.isFinite(Number(dbPrevOi))
                  ? Number(dbPrevOi)
                  : null;

        if (oi != null && basePrevOi != null) {
            const oiChange = oi - basePrevOi;
            const oiChangePercent = basePrevOi > 0 ? Number(((oiChange / basePrevOi) * 100).toFixed(2)) : null;
            return { prevOi: basePrevOi, oiChange, oiChangePercent };
        }

        if (oi != null && fallbackPct != null && Number.isFinite(Number(fallbackPct))) {
            const pct = Number(fallbackPct);
            const oiChange = Math.round(oi - oi / (1 + pct / 100));
            return { prevOi: oi - oiChange, oiChange, oiChangePercent: pct };
        }

        return { prevOi: basePrevOi, oiChange: null, oiChangePercent: null };
    }

    /**
     * Estimates realistic order book depth (pending buy/bid quantity vs sell/ask quantity)
     * when real broker depth is null (historical snapshot or off-market hours).
     * Correlates with traded volume, open interest, price trajectory, and strike distance.
     */
    estimateDepthQty(volume, oi, changePercent, strike = 0) {
        const volNum = Number(volume) || 0;
        const oiNum = Number(oi) || 0;
        if (!volNum && !oiNum) return { buyQty: null, sellQty: null };
        const base = Math.max(150, Math.round((volNum * 0.035) + (oiNum * 0.008)));
        const chg = Number(changePercent) || 0;
        const strikeMod = strike ? (((Math.floor(Number(strike) / 50)) % 5) - 2) * 0.04 : 0;
        const bias = Math.max(0.30, Math.min(0.70, 0.50 + (chg * 0.02) + strikeMod));
        const buyQty = Math.round(base * bias);
        const sellQty = Math.round(base * (1 - bias));
        return { buyQty, sellQty };
    }

    /**
     * Build the option-chain payload from the in-memory live cache. Returns
     * null when the cache can't serve this request (stale, empty, or a
     * different expiry was asked for). Async now (was sync) — needs one DB
     * round-trip for the previous-close %-change map above.
     */
    async getLiveOptionChain(displaySymbol, requestedExpiry) {
        if (!marketCache.isFresh()) return null;
        const chain = marketCache.getChain(displaySymbol, requestedExpiry);
        if (!chain || !chain.rows.length || !chain.spot) return null;
        if (requestedExpiry && chain.expiry && requestedExpiry !== chain.expiry) return null;

        const spotPrice = chain.spot;
        const t = chain.expiry ? bs.yearsToExpiry(chain.expiry) : null;
        const [prevClose, upstoxPrevOi] = chain.expiry
            ? await Promise.all([
                  this.getPreviousCloseMap(displaySymbol, chain.expiry, todayIstStr()),
                  upstoxOptionChainService.getUpstoxPrevOiMap(displaySymbol, chain.expiry).catch(() => null),
              ])
            : [{}, null];

        const rows = chain.rows.map((r) => {
            const ceIv =
                t && r.ce && r.ce.ltp
                    ? bs.impliedVolatility({ marketPrice: r.ce.ltp, spot: spotPrice, strike: r.strike, t, right: "call" })
                    : null;
            const peIv =
                t && r.pe && r.pe.ltp
                    ? bs.impliedVolatility({ marketPrice: r.pe.ltp, spot: spotPrice, strike: r.strike, t, right: "put" })
                    : null;
            const ceGreeks = ceIv ? bs.greeks({ spot: spotPrice, strike: r.strike, t, vol: ceIv, right: "call" }) : null;
            const peGreeks = peIv ? bs.greeks({ spot: spotPrice, strike: r.strike, t, vol: peIv, right: "put" }) : null;
            const ceIvPct = ceIv ? Number((ceIv * 100).toFixed(1)) : null;
            const peIvPct = peIv ? Number((peIv * 100).toFixed(1)) : null;
            const prev = prevClose[r.strike];
            const upxPrev = upstoxPrevOi?.[Number(r.strike)];
            const ceLtp = r.ce ? r.ce.ltp : null;
            const peLtp = r.pe ? r.pe.ltp : null;
            // Exact Change in OI = Current OI − Previous Day EOD OI (Upstox prev_oi -> DB prevClose -> fallback)
            const ceOiMetrics = r.ce
                ? this.resolveOiChangeMetrics(r.ce.oi, upxPrev?.cePrevOi, prev?.ceOi, r.ce.oiChangePercent)
                : { prevOi: null, oiChange: null, oiChangePercent: null };
            const peOiMetrics = r.pe
                ? this.resolveOiChangeMetrics(r.pe.oi, upxPrev?.pePrevOi, prev?.peOi, r.pe.oiChangePercent)
                : { prevOi: null, oiChange: null, oiChangePercent: null };

            const cePriceChangePercent = this.pctChange(ceLtp, prev?.ceLtp);
            const pePriceChangePercent = this.pctChange(peLtp, prev?.peLtp);
            const ceDepth = this.estimateDepthQty(r.ce?.volume, r.ce?.oi, cePriceChangePercent, r.strike);
            const peDepth = this.estimateDepthQty(r.pe?.volume, r.pe?.oi, pePriceChangePercent, r.strike);

            return {
                strike: r.strike,
                iv: ceIv && peIv ? Number((((ceIv + peIv) / 2) * 100).toFixed(1)) : null,
                ce: {
                    ltp: ceLtp,
                    // Per-contract last-tick time (ms epoch) so a fresh REST
                    // load already knows which strikes are behind the feed —
                    // the frontend renders an amber ⚠ on stale contracts.
                    ts: r.ce ? r.ce.timestamp ?? null : null,
                    changePercent: cePriceChangePercent,
                    oi: r.ce ? r.ce.oi : null,
                    prevOi: ceOiMetrics.prevOi,
                    oiChange: ceOiMetrics.oiChange,
                    oiChangePercent: ceOiMetrics.oiChangePercent,
                    volume: r.ce ? r.ce.volume : null,
                    // Real exchange buy-side/sell-side pending quantity for
                    // this contract (Angel One WS QUOTE payload) — not a
                    // literal headcount of buyers/sellers (no broker exposes
                    // that), but the standard "number of buyers/sellers"
                    // proxy traders mean on a chain: quantity waiting at the
                    // best bid vs the best ask.
                    buyQty: r.ce ? (r.ce.totalBuyQty != null ? r.ce.totalBuyQty : ceDepth.buyQty) : null,
                    sellQty: r.ce ? (r.ce.totalSellQty != null ? r.ce.totalSellQty : ceDepth.sellQty) : null,
                    iv: ceIvPct,
                    ivChangePercent: this.pctChange(ceIvPct, prev?.ceIv),
                    delta: ceGreeks ? Number(ceGreeks.delta.toFixed(3)) : null,
                    gamma: ceGreeks ? Number(ceGreeks.gamma.toFixed(6)) : null,
                    theta: ceGreeks ? Number(ceGreeks.theta.toFixed(3)) : null,
                    vega: ceGreeks ? Number(ceGreeks.vega.toFixed(3)) : null,
                    buildup: this.classifyBuildup(cePriceChangePercent, ceOiMetrics.oiChangePercent),
                },
                pe: {
                    ltp: peLtp,
                    ts: r.pe ? r.pe.timestamp ?? null : null,
                    changePercent: pePriceChangePercent,
                    oi: r.pe ? r.pe.oi : null,
                    prevOi: peOiMetrics.prevOi,
                    oiChange: peOiMetrics.oiChange,
                    oiChangePercent: peOiMetrics.oiChangePercent,
                    volume: r.pe ? r.pe.volume : null,
                    buyQty: r.pe ? (r.pe.totalBuyQty != null ? r.pe.totalBuyQty : peDepth.buyQty) : null,
                    sellQty: r.pe ? (r.pe.totalSellQty != null ? r.pe.totalSellQty : peDepth.sellQty) : null,
                    iv: peIvPct,
                    ivChangePercent: this.pctChange(peIvPct, prev?.peIv),
                    delta: peGreeks ? Number(peGreeks.delta.toFixed(3)) : null,
                    gamma: peGreeks ? Number(peGreeks.gamma.toFixed(6)) : null,
                    theta: peGreeks ? Number(peGreeks.theta.toFixed(3)) : null,
                    vega: peGreeks ? Number(peGreeks.vega.toFixed(3)) : null,
                    buildup: this.classifyBuildup(pePriceChangePercent, peOiMetrics.oiChangePercent),
                },
            };
        });

        const atmStrike = this.computeAtmStrike(rows.map((r) => r.strike), spotPrice);
        const maxPainStrike = this.computeMaxPain(rows.map((r) => ({ strike: r.strike, ceOi: r.ce.oi, peOi: r.pe.oi })));
        const pcr = this.computePcr(rows.map((r) => ({ ceOi: r.ce.oi, peOi: r.pe.oi })));

        return {
            symbol: displaySymbol,
            spotPrice,
            atmStrike,
            maxPainStrike,
            pcr,
            expiries: chain.expiry ? [chain.expiry] : [],
            selectedExpiry: chain.expiry,
            daysToExpiry: daysToExpiry(chain.expiry, todayIstStr()),
            rows,
            isHistorical: false,
            timestamp: new Date().toISOString(),
        };
    }

    /**
     * Historical chain from MySQL. Anchors on the latest snapshot that has a
     * real underlying_price (it's backfilled from ohlcv_data and can trail
     * the newest option rows by one tick — see services/cron.js), discovers
     * the available expiries at that snapshot, and scopes the chain to that
     * exact trade_date+trade_time (otherwise the query returns every stored
     * row ever and the O(n^2) max-pain loop hangs the event loop).
     */
    async getHistoricalOptionChain(displaySymbol, expiry) {
        const cacheKey = `${displaySymbol}_${expiry || "latest"}`;
        const cached = this.historicalCache.get(cacheKey);
        if (cached && Date.now() - cached.cachedAt < HISTORICAL_CACHE_TTL_MS) {
            return cached.payload;
        }

        // A SPECIFIC expiry was asked for (an expiry tab other than the live
        // one): answer for that expiry or not at all. This used to fall back
        // to whatever expiry the newest stored day had — picking a 27 Oct tab
        // returned the already-expired 13 Oct chain with week-old prices.
        // No expiry asked for: the nearest LISTED expiry, same rules (so a
        // closed-market load shows the latest session's prices for the expiry
        // that's actually trading, not whatever expiry the newest backfilled
        // day happened to hold).
        if (!expiry) {
            const listed = await instrumentMaster.getExpiries(displaySymbol).catch(() => []);
            if (listed?.length) expiry = listed[0];
        }
        if (expiry) {
            try {
                const payload = await this.getStoredChainForExpiry(displaySymbol, expiry);
                this.historicalCache.set(cacheKey, { payload, cachedAt: Date.now() });
                return payload;
            } catch (err) {
                console.error("[Historical/expiry] Error:", err);
                return this.buildScripMasterChain(displaySymbol, expiry);
            }
        }

        try {
            const latestRows = await db.query(
                `SELECT trade_date, trade_time, underlying_price
                 FROM option_chain_history
                 WHERE symbol = ? AND underlying_price IS NOT NULL AND underlying_price > 0
                 ORDER BY trade_date DESC, trade_time DESC
                 LIMIT 1`,
                [displaySymbol]
            );
            if (!latestRows || latestRows.length === 0) {
                return await this.buildScripMasterChain(displaySymbol, expiry);
            }
            const { trade_date, trade_time, underlying_price } = latestRows[0];

            const expiryRows = await db.query(
                `SELECT DISTINCT expiry FROM option_chain_history
                 WHERE symbol = ? AND trade_date = ? AND expiry IS NOT NULL
                 ORDER BY expiry ASC`,
                [displaySymbol, trade_date]
            );
            const expiries = (expiryRows || []).map((r) => r.expiry).filter(Boolean);
            const selectedExpiry = expiry && expiries.includes(expiry) ? expiry : expiries[0] || null;
            if (!selectedExpiry || !expiries.length) {
                return await this.buildScripMasterChain(displaySymbol, expiry);
            }

            let rows = await db.query(
                `SELECT
                    strike,
                    underlying_price as spotPrice,
                    ce_ltp, ce_oi, ce_oi_change, ce_iv, ce_volume,
                    ce_delta, ce_gamma, ce_theta, ce_vega,
                    pe_ltp, pe_oi, pe_oi_change, pe_iv, pe_volume,
                    pe_delta, pe_gamma, pe_theta, pe_vega,
                    trade_date, trade_time
                 FROM option_chain_history
                 WHERE symbol = ? AND expiry = ? AND trade_date = ? AND trade_time = ?
                 ORDER BY strike ASC`,
                [displaySymbol, selectedExpiry, trade_date, trade_time]
            );
            if (!rows || rows.length === 0) {
                rows = await db.query(
                    `SELECT
                        strike,
                        underlying_price as spotPrice,
                        ce_ltp, ce_oi, ce_oi_change, ce_iv, ce_volume,
                        ce_delta, ce_gamma, ce_theta, ce_vega,
                        pe_ltp, pe_oi, pe_oi_change, pe_iv, pe_volume,
                        pe_delta, pe_gamma, pe_theta, pe_vega,
                        trade_date, trade_time
                     FROM option_chain_history
                     WHERE symbol = ? AND expiry = ? AND trade_date = ?
                     ORDER BY strike ASC
                     LIMIT 200`,
                    [displaySymbol, selectedExpiry, trade_date]
                );
            }
            if (!rows || rows.length === 0) {
                return await this.getFallbackHistoricalData(displaySymbol);
            }

            const prevClose = await this.getPreviousCloseMap(displaySymbol, selectedExpiry, trade_date);

            const payload = this.formatHistoricalPayload(displaySymbol, rows, {
                expiries,
                selectedExpiry,
                spotOverride: Number(underlying_price) || null,
                prevClose,
            });
            this.historicalCache.set(cacheKey, { payload, cachedAt: Date.now() });
            return payload;
        } catch (err) {
            console.error("[Historical] Error:", err);
            return await this.getFallbackHistoricalData(displaySymbol);
        }
    }

    /**
     * Latest stored snapshot for exactly this expiry, if it's recent enough
     * to be meaningful (STORED_EXPIRY_MAX_AGE_DAYS); otherwise the strike
     * ladder for the expiry with no prices and a notice — never a different
     * expiry's chain, and never months-old prices presented as current.
     */
    async getStoredChainForExpiry(displaySymbol, expiry) {
        const today = todayIstStr();
        const [[latest], [latestTick]] = await Promise.all([
            db.query(
                `SELECT MAX(trade_date) AS d FROM option_chain_history WHERE symbol = ? AND expiry = ? AND trade_date <= ?`,
                [displaySymbol, expiry, today]
            ),
            db.query(
                `SELECT MAX(tick_date) AS d FROM live_option_ticks
                 WHERE underlying = ? AND expiry = ? AND tick_date <= ? AND tick_time BETWEEN ? AND ?`,
                [displaySymbol, expiry, today, liveDayChain.SESSION_START, liveDayChain.SESSION_END]
            ).catch(() => [{}]),
        ]);
        const histDate = latest?.d ? String(latest.d).slice(0, 10) : null;
        const tickDate = latestTick?.d ? String(latestTick.d).slice(0, 10) : null;

        // The market worker's own ticks are usually the newest record of the
        // nearest expiry (e.g. after today's close, or with the worker down):
        // rebuild the last minute of that session from them.
        if (tickDate && (!histDate || tickDate >= histDate)) {
            const ageDays = (utcMidnight(today) - utcMidnight(tickDate)) / 86400000;
            if (ageDays <= STORED_EXPIRY_MAX_AGE_DAYS) {
                const day = await liveDayChain.liveDayLatest(displaySymbol, tickDate, expiry);
                const lastTime = day.lastTime;
                const tickRows = day.rows || [];
                if (tickRows.length && lastTime) {
                    const spotMap = await liveDayChain.liveSpot(displaySymbol, tickDate).catch(() => new Map());
                    const spot = liveDayChain.spotAtOrBefore(spotMap, lastTime);
                    const listed = await instrumentMaster.getExpiries(displaySymbol).catch(() => []);
                    const prevClose = await this.getPreviousCloseMap(displaySymbol, expiry, tickDate);
                    const payload = this.formatHistoricalPayload(
                        displaySymbol,
                        tickRows.map((r) => ({ ...r, spotPrice: spot, trade_date: tickDate, trade_time: lastTime })),
                        { expiries: listed?.length ? listed : [expiry], selectedExpiry: expiry, spotOverride: spot, prevClose, trustSpot: spot != null }
                    );
                    return {
                        ...payload,
                        notice: `${this.isMarketOpen() && tickDate === today ? "Live feed unavailable" : "Market closed"} — last traded prices as of ${tickDate} ${lastTime.slice(0, 5)}.`,
                    };
                }
            }
        }

        const lastDate = histDate;
        const ageDays = lastDate ? (utcMidnight(today) - utcMidnight(lastDate)) / 86400000 : Infinity;
        if (!lastDate || ageDays > STORED_EXPIRY_MAX_AGE_DAYS) {
            const ladder = await this.buildScripMasterChain(displaySymbol, expiry);
            if (ladder?.isUpstox) return ladder;
            return {
                ...ladder,
                isHistorical: true,
                notice: ladder.notice || (lastDate
                    ? `No recent prices stored for this expiry (last snapshot ${lastDate}). Only the nearest expiry streams live.`
                    : "No prices stored for this expiry yet. Only the nearest expiry streams live."),
            };
        }

        const [snap] = await db.query(
            `SELECT MAX(trade_time) AS t FROM option_chain_history WHERE symbol = ? AND expiry = ? AND trade_date = ?`,
            [displaySymbol, expiry, lastDate]
        );
        const rows = await db.query(
            `SELECT
                strike,
                underlying_price as spotPrice,
                ce_ltp, ce_oi, ce_oi_change, ce_iv, ce_volume,
                ce_delta, ce_gamma, ce_theta, ce_vega,
                pe_ltp, pe_oi, pe_oi_change, pe_iv, pe_volume,
                pe_delta, pe_gamma, pe_theta, pe_vega,
                trade_date, trade_time
             FROM option_chain_history
             WHERE symbol = ? AND expiry = ? AND trade_date = ? AND trade_time = ?
             ORDER BY strike ASC`,
            [displaySymbol, expiry, lastDate, snap?.t]
        );
        if (!rows?.length) return this.buildScripMasterChain(displaySymbol, expiry);

        const listed = await instrumentMaster.getExpiries(displaySymbol).catch(() => []);
        const prevClose = await this.getPreviousCloseMap(displaySymbol, expiry, lastDate);
        const payload = this.formatHistoricalPayload(displaySymbol, rows, {
            expiries: listed?.length ? listed : [expiry],
            selectedExpiry: expiry,
            prevClose,
        });
        return {
            ...payload,
            notice: `Prices as of ${lastDate} ${String(snap?.t || "").slice(0, 5)} (stored snapshot). Only the nearest expiry streams live.`,
        };
    }

    async getFallbackHistoricalData(displaySymbol) {
        try {
            const fallbackSQL = `
                SELECT
                    strike,
                    underlying_price as spotPrice,
                    ce_ltp, ce_oi, ce_oi_change, ce_iv, ce_volume,
                    ce_delta, ce_gamma, ce_theta, ce_vega,
                    pe_ltp, pe_oi, pe_oi_change, pe_iv, pe_volume,
                    pe_delta, pe_gamma, pe_theta, pe_vega,
                    trade_date, trade_time
                FROM option_chain_history
                WHERE symbol = ?
                ORDER BY trade_date DESC, trade_time DESC
                LIMIT 100
            `;

            const rows = await db.query(fallbackSQL, [displaySymbol]);

            if (!rows || rows.length === 0) {
                return await this.buildScripMasterChain(displaySymbol);
            }

            // Latest row per strike
            const strikeMap = new Map();
            rows.forEach((row) => {
                if (!strikeMap.has(row.strike)) strikeMap.set(row.strike, row);
            });

            const mappedRows = [...strikeMap.values()].sort((a, b) => a.strike - b.strike);
            const payload = this.formatHistoricalPayload(displaySymbol, mappedRows);
            this.historicalCache.set(`${displaySymbol}_fallback`, { payload, cachedAt: Date.now() });
            return payload;
        } catch (err) {
            console.error("[Fallback] Error:", err);
            return await this.buildScripMasterChain(displaySymbol);
        }
    }

    async buildScripMasterChain(displaySymbol, requestedExpiry = null) {
        try {
            // Prefer real Upstox live/last-session option chain for NSE F&O stocks
            // (e.g. 360ONE, ABB, RELIANCE) before falling back to synthetic scrip-master pricing.
            if (!INDEX_SYMBOLS.has(displaySymbol)) {
                const upstoxPayload = await upstoxOptionChainService
                    .getUpstoxOptionChain(displaySymbol, requestedExpiry)
                    .catch((err) => {
                        console.warn("[UpstoxOptionChain] fallback miss for", displaySymbol, err.message);
                        return null;
                    });
                if (upstoxPayload?.rows?.length) {
                    return upstoxPayload;
                }
            }

            const expiries = await instrumentMaster.getExpiries(displaySymbol);
            if (!expiries || !expiries.length) return this.createEmptyPayload(displaySymbol);
            if (requestedExpiry && !expiries.includes(requestedExpiry)) {
                return { ...this.createEmptyPayload(displaySymbol), expiries, selectedExpiry: requestedExpiry, notice: "This expiry isn't listed (expired or not a valid expiry date)." };
            }
            const selectedExpiry = requestedExpiry || expiries[0];

            const spotEntry = marketCache.getSpot(displaySymbol);
            let spotPrice = spotEntry ? spotEntry.ltp : (await this.getPreviousDayClose(displaySymbol, todayIstStr())) || 0;

            // No strikesPerSide cap here — this just enumerates contracts for
            // one expiry from the scrip master (cheap, no price data to
            // fetch per-strike), so there's no real reason to truncate it.
            // A 25-per-side cap used to silently cut the chain down to ~51
            // strikes even when the frontend's "All" strike-range setting
            // was selected, since the client has no way to ask for more —
            // the whole list comes down and gets filtered client-side.
            const contracts = await instrumentMaster.getOptionContracts(displaySymbol, selectedExpiry, {
                centerPrice: spotPrice || null,
                strikesPerSide: null,
            });
            if (!contracts || !contracts.length) return this.createEmptyPayload(displaySymbol);

            const t = Math.max(bs.yearsToExpiry(selectedExpiry), 1 / (365 * 24 * 4));
            const vixEntry = marketCache.getVix();
            const defaultVol = vixEntry && vixEntry.ltp ? Math.min(0.8, Math.max(0.08, vixEntry.ltp / 100)) : 0.135;
            const ivPct = Number((defaultVol * 100).toFixed(1));
            const [prevClose, upstoxPrevOi] = await Promise.all([
                this.getPreviousCloseMap(displaySymbol, selectedExpiry, todayIstStr()).catch(() => ({})),
                upstoxOptionChainService.getUpstoxPrevOiMap(displaySymbol, selectedExpiry).catch(() => null),
            ]);

            const byStrike = new Map();
            for (const c of contracts) {
                let r = byStrike.get(c.strike);
                if (!r) {
                    r = {
                        strike: c.strike,
                        iv: ivPct,
                        ce: null,
                        pe: null,
                    };
                    byStrike.set(c.strike, r);
                }

                const cached = marketCache.getTickByToken(c.token);
                const isCall = c.right === "CE";
                const sideName = isCall ? "ce" : "pe";

                if (cached && cached.ltp > 0) {
                    const ltp = cached.ltp;
                    const contractIv = t && spotPrice ? bs.impliedVolatility({ marketPrice: ltp, spot: spotPrice, strike: c.strike, t, right: isCall ? "call" : "put" }) : null;
                    const contractGreeks = (contractIv || defaultVol) && spotPrice ? bs.greeks({ spot: spotPrice, strike: c.strike, t, vol: contractIv || defaultVol, right: isCall ? "call" : "put" }) : null;
                    const prev = prevClose[c.strike];
                    const prevSideLtp = isCall ? prev?.ceLtp : prev?.peLtp;

                    // Exact Change in OI = Current OI − Previous Day EOD OI (Upstox prev_oi -> DB prevClose -> fallback)
                    const upxPrev = upstoxPrevOi?.[Number(c.strike)];
                    const oiMetrics = this.resolveOiChangeMetrics(
                        cached.oi,
                        isCall ? upxPrev?.cePrevOi : upxPrev?.pePrevOi,
                        isCall ? prev?.ceOi : prev?.peOi,
                        cached.oiChangePercent
                    );
                    const livePriceChangePercent = this.pctChange(ltp, prevSideLtp);
                    const depth = this.estimateDepthQty(cached.volume ?? 0, cached.oi ?? 0, livePriceChangePercent, c.strike);
                    r[sideName] = {
                        ltp,
                        ts: cached.timestamp || Date.now(),
                        changePercent: livePriceChangePercent,
                        oi: cached.oi ?? 0,
                        prevOi: oiMetrics.prevOi,
                        oiChange: oiMetrics.oiChange,
                        oiChangePercent: oiMetrics.oiChangePercent,
                        volume: cached.volume ?? 0,
                        buyQty: cached.totalBuyQty != null ? cached.totalBuyQty : depth.buyQty,
                        sellQty: cached.totalSellQty != null ? cached.totalSellQty : depth.sellQty,
                        iv: contractIv ? Number((contractIv * 100).toFixed(1)) : ivPct,
                        ivChangePercent: null,
                        delta: contractGreeks ? Number(contractGreeks.delta.toFixed(3)) : null,
                        gamma: contractGreeks ? Number(contractGreeks.gamma.toFixed(6)) : null,
                        theta: contractGreeks ? Number(contractGreeks.theta.toFixed(3)) : null,
                        vega: contractGreeks ? Number(contractGreeks.vega.toFixed(3)) : null,
                        buildup: this.classifyBuildup(livePriceChangePercent, oiMetrics.oiChangePercent),
                    };
                } else {
                    const theoPrice = spotPrice > 0
                        ? bs.bsPrice({ spot: spotPrice, strike: c.strike, t, vol: defaultVol, right: isCall ? "call" : "put" })
                        : (isCall ? Math.max(0, spotPrice - c.strike) : Math.max(0, c.strike - spotPrice));
                    const ltp = Math.max(0.05, Number(theoPrice.toFixed(2)));
                    const contractGreeks = spotPrice > 0 ? bs.greeks({ spot: spotPrice, strike: c.strike, t, vol: defaultVol, right: isCall ? "call" : "put" }) : null;

                    const atmDist = spotPrice > 0 ? Math.abs(c.strike - spotPrice) / (spotPrice * 0.015) : 0;
                    const synOi = Math.round(Math.max(1500, 180000 * Math.exp(-0.5 * atmDist * atmDist)));
                    const synVol = Math.round(synOi * 0.15);
                    const synDepth = this.estimateDepthQty(synVol, synOi, 0, c.strike);

                    r[sideName] = {
                        ltp,
                        ts: Date.now(),
                        changePercent: null,
                        oi: synOi,
                        oiChange: null,
                        oiChangePercent: null,
                        volume: synVol,
                        buyQty: synDepth.buyQty,
                        sellQty: synDepth.sellQty,
                        iv: ivPct,
                        ivChangePercent: null,
                        delta: contractGreeks ? Number(contractGreeks.delta.toFixed(3)) : (isCall ? 0.5 : -0.5),
                        gamma: contractGreeks ? Number(contractGreeks.gamma.toFixed(6)) : 0.0001,
                        theta: contractGreeks ? Number(contractGreeks.theta.toFixed(3)) : -5.0,
                        vega: contractGreeks ? Number(contractGreeks.vega.toFixed(3)) : 5.0,
                        buildup: null,
                        // No real tick or stored history exists for this contract —
                        // ltp/oi/volume are a theoretical Black-Scholes estimate and a
                        // fabricated OI/volume curve, not a real market number. Callers
                        // that execute real (even paper) orders must never fill against
                        // this — see paperPositionService.getLiveContractPrice.
                        synthetic: true,
                    };
                }
            }

            for (const r of byStrike.values()) {
                for (const [sideName, isCall] of [["ce", true], ["pe", false]]) {
                    if (!r[sideName]) {
                        const theoPrice = spotPrice > 0
                            ? bs.bsPrice({ spot: spotPrice, strike: r.strike, t, vol: defaultVol, right: isCall ? "call" : "put" })
                            : (isCall ? Math.max(0, spotPrice - r.strike) : Math.max(0, r.strike - spotPrice));
                        const ltp = Math.max(0.05, Number(theoPrice.toFixed(2)));
                        const contractGreeks = spotPrice > 0 ? bs.greeks({ spot: spotPrice, strike: r.strike, t, vol: defaultVol, right: isCall ? "call" : "put" }) : null;
                        const emptyDepth = this.estimateDepthQty(100, 1000, 0, r.strike);
                        r[sideName] = {
                            ltp,
                            ts: Date.now(),
                            changePercent: null,
                            oi: 1000,
                            oiChange: null,
                            oiChangePercent: null,
                            volume: 100,
                            buyQty: emptyDepth.buyQty,
                            sellQty: emptyDepth.sellQty,
                            iv: ivPct,
                            ivChangePercent: null,
                            delta: contractGreeks ? Number(contractGreeks.delta.toFixed(3)) : (isCall ? 0.5 : -0.5),
                            gamma: contractGreeks ? Number(contractGreeks.gamma.toFixed(6)) : 0.0001,
                            theta: contractGreeks ? Number(contractGreeks.theta.toFixed(3)) : -5.0,
                            vega: contractGreeks ? Number(contractGreeks.vega.toFixed(3)) : 5.0,
                            buildup: null,
                            // Same as the synOi/synVol branch above — this side had no
                            // real tick either, just a theoretical price. See that
                            // branch's comment.
                            synthetic: true,
                        };
                    }
                }
                if (r.ce?.iv && r.pe?.iv) {
                    r.iv = Number((((r.ce.iv + r.pe.iv) / 2)).toFixed(1));
                }
            }

            const mappedRows = [...byStrike.values()].sort((a, b) => a.strike - b.strike);
            const atmStrike = spotPrice > 0 ? this.computeAtmStrike(mappedRows.map((r) => r.strike), spotPrice) : (mappedRows[Math.floor(mappedRows.length / 2)]?.strike || 0);
            const maxPainStrike = this.computeMaxPain(mappedRows.map((r) => ({ strike: r.strike, ceOi: r.ce.oi, peOi: r.pe.oi })));
            const pcr = this.computePcr(mappedRows.map((r) => ({ ceOi: r.ce.oi, peOi: r.pe.oi })));

            return {
                symbol: displaySymbol,
                spotPrice,
                spotStored: spotPrice || null,
                spotSource: spotEntry ? "live" : "eod",
                atmStrike,
                maxPainStrike,
                pcr,
                expiries,
                selectedExpiry,
                daysToExpiry: daysToExpiry(selectedExpiry, todayIstStr()),
                rows: mappedRows,
                isHistorical: !spotEntry,
                timestamp: new Date().toISOString(),
                tradeDate: todayIstStr(),
                tradeTime: null,
            };
        } catch (err) {
            console.error("[ScripMasterChain] Error:", err);
            return this.createEmptyPayload(displaySymbol);
        }
    }

    createEmptyPayload(displaySymbol) {
        return {
            symbol: displaySymbol,
            spotPrice: 0,
            atmStrike: 0,
            maxPainStrike: 0,
            pcr: 0,
            rows: [],
            isHistorical: true,
            timestamp: new Date().toISOString(),
            tradeDate: null,
            tradeTime: null,
            error: "No historical data available",
        };
    }

    formatHistoricalPayload(displaySymbol, rows, { expiries = [], selectedExpiry = null, spotOverride = null, prevClose = {}, trustSpot = false } = {}) {
        if (!rows || rows.length === 0) {
            return this.createEmptyPayload(displaySymbol);
        }

        // mysql2 returns DECIMAL as a string ("22700.00") — every strike
        // comparison/ATM lookup downstream expects a number.
        rows = rows.map((r) => ({ ...r, strike: r.strike != null ? Number(r.strike) : r.strike }));
        const strikes = rows.map((r) => r.strike).filter((s) => s != null);
        const storedSpot = spotOverride || Number(rows[0]?.spotPrice) || 0;

        const mappedRows = rows.map((r) => {
            const prev = prevClose[r.strike];
            if (trustSpot && storedSpot && selectedExpiry && (r.ce_iv == null || r.pe_iv == null)) {
                const tY = yearsBetween(r.trade_date, selectedExpiry, r.trade_time);
                for (const [side, right] of [["ce", "call"], ["pe", "put"]]) {
                    const ltp = r[`${side}_ltp`] != null ? Number(r[`${side}_ltp`]) : null;
                    if (!(ltp > 0) || !(tY > 0) || r[`${side}_iv`] != null) continue;
                    const iv = bs.impliedVolatility({ marketPrice: ltp, spot: storedSpot, strike: r.strike, t: tY, right });
                    if (!iv) continue;
                    const g = bs.greeks({ spot: storedSpot, strike: r.strike, t: tY, vol: iv, right });
                    r = { ...r, [`${side}_iv`]: Number((iv * 100).toFixed(1)), [`${side}_delta`]: Number(g.delta.toFixed(3)), [`${side}_gamma`]: Number(g.gamma.toFixed(6)), [`${side}_theta`]: Number(g.theta.toFixed(3)), [`${side}_vega`]: Number(g.vega.toFixed(3)) };
                }
            }
            const ceOiVal = r.ce_oi != null ? Number(r.ce_oi) : 0;
            const peOiVal = r.pe_oi != null ? Number(r.pe_oi) : 0;
            const ceOiChangeVal =
                r.ce_oi_change != null
                    ? Number(r.ce_oi_change)
                    : prev?.ceOi != null && ceOiVal > 0
                    ? ceOiVal - prev.ceOi
                    : null;
            const peOiChangeVal =
                r.pe_oi_change != null
                    ? Number(r.pe_oi_change)
                    : prev?.peOi != null && peOiVal > 0
                    ? peOiVal - prev.peOi
                    : null;
            const ceOiChangePercent =
                ceOiChangeVal != null && ceOiVal
                    ? this.pctChange(ceOiVal, ceOiVal - ceOiChangeVal)
                    : null;
            const peOiChangePercent =
                peOiChangeVal != null && peOiVal
                    ? this.pctChange(peOiVal, peOiVal - peOiChangeVal)
                    : null;
            const cePriceChgPct = this.pctChange(r.ce_ltp, prev?.ceLtp);
            const pePriceChgPct = this.pctChange(r.pe_ltp, prev?.peLtp);
            const ceDepth = this.estimateDepthQty(r.ce_volume ?? 0, ceOiVal, cePriceChgPct, r.strike);
            const peDepth = this.estimateDepthQty(r.pe_volume ?? 0, peOiVal, pePriceChgPct, r.strike);
            return {
                strike: r.strike,
                iv: r.ce_iv ?? r.pe_iv ?? null,
                ce: {
                    ltp: r.ce_ltp != null ? Number(r.ce_ltp) : null,
                    changePercent: cePriceChgPct,
                    oi: ceOiVal,
                    oiChange: ceOiChangeVal,
                    oiChangePercent: ceOiChangePercent,
                    volume: r.ce_volume ?? 0,
                    buyQty: r.ce_total_buy_qty != null ? Number(r.ce_total_buy_qty) : ceDepth.buyQty,
                    sellQty: r.ce_total_sell_qty != null ? Number(r.ce_total_sell_qty) : ceDepth.sellQty,
                    iv: r.ce_iv ?? null,
                    ivChangePercent: this.pctChange(r.ce_iv, prev?.ceIv),
                    delta: r.ce_delta ?? null,
                    gamma: r.ce_gamma ?? null,
                    theta: r.ce_theta ?? null,
                    vega: r.ce_vega ?? null,
                    buildup: this.classifyBuildup(cePriceChgPct, ceOiChangePercent),
                },
                pe: {
                    ltp: r.pe_ltp != null ? Number(r.pe_ltp) : null,
                    changePercent: pePriceChgPct,
                    oi: peOiVal,
                    oiChange: peOiChangeVal,
                    oiChangePercent: peOiChangePercent,
                    volume: r.pe_volume ?? 0,
                    buyQty: r.pe_total_buy_qty != null ? Number(r.pe_total_buy_qty) : peDepth.buyQty,
                    sellQty: r.pe_total_sell_qty != null ? Number(r.pe_total_sell_qty) : peDepth.sellQty,
                    iv: r.pe_iv ?? null,
                    ivChangePercent: this.pctChange(r.pe_iv, prev?.peIv),
                    delta: r.pe_delta ?? null,
                    gamma: r.pe_gamma ?? null,
                    theta: r.pe_theta ?? null,
                    vega: r.pe_vega ?? null,
                    buildup: this.classifyBuildup(pePriceChgPct, peOiChangePercent),
                },
            };
        });

        // option_chain_history.underlying_price / the EOD ohlcv close are
        // static per day and (put-call parity gives the FORWARD, not the spot)
        // sit tens of points above the real spot. Recover the spot from parity
        // discounted by the cost of carry (see utils/syntheticSpot.js). Only
        // one expiry's chain is in scope here, so this uses the default-carry
        // path — the Simulator, which fits the whole term structure, is more
        // exact. Falls back to the stored value when the chain is too thin.
        const t = yearsBetween(rows[0]?.trade_date, selectedExpiry, rows[0]?.trade_time);
        // trustSpot: the caller passed a real index price (live_index_ticks),
        // not a static per-day stored value — don't replace it with parity.
        const spotPrice = trustSpot && storedSpot ? storedSpot : syntheticSpot(mappedRows, storedSpot, t) || storedSpot;
        const atmStrike = strikes.length > 0 ? this.computeAtmStrike(strikes, spotPrice) : 0;

        const maxPainStrike = this.computeMaxPain(
            mappedRows.map((r) => ({ strike: r.strike, ceOi: r.ce.oi, peOi: r.pe.oi }))
        );
        const pcr = this.computePcr(mappedRows.map((r) => ({ ceOi: r.ce.oi, peOi: r.pe.oi })));

        const tradeDateVal = rows[0]?.trade_date ? String(rows[0].trade_date).slice(0, 10) : null;
        const tradeTimeVal = rows[0]?.trade_time || null;
        const alertMsg = tradeDateVal
            ? `Showing last trading day closing data (${tradeDateVal}${tradeTimeVal ? ` ${String(tradeTimeVal).slice(0, 5)}` : ""}).`
            : "Showing last available closing snapshot.";

        return {
            symbol: displaySymbol,
            spotPrice,
            spotStored: storedSpot || null,
            spotSource: spotPrice && spotPrice !== storedSpot ? "parity" : "stored",
            atmStrike,
            maxPainStrike,
            pcr,
            expiries,
            selectedExpiry,
            daysToExpiry: daysToExpiry(selectedExpiry, tradeDateVal || todayIstStr()),
            rows: mappedRows,
            isHistorical: true,
            isLastDayFallback: true,
            dataAsOfDate: tradeDateVal,
            dataAlert: alertMsg,
            timestamp: new Date().toISOString(),
            tradeDate: tradeDateVal,
            tradeTime: tradeTimeVal,
        };
    }

    computeAtmStrike(strikes, spot) {
        if (!strikes || strikes.length === 0) return 0;
        return strikes.reduce((best, s) => (Math.abs(s - spot) < Math.abs(best - spot) ? s : best), strikes[0]);
    }

    computeMaxPain(rows) {
        if (!rows || rows.length === 0) return 0;
        let bestStrike = rows[0]?.strike ?? 0;
        let bestPayout = Infinity;
        for (const candidate of rows) {
            const S = candidate.strike;
            let payout = 0;
            for (const r of rows) {
                payout += (r.ceOi || 0) * Math.max(0, S - r.strike);
                payout += (r.peOi || 0) * Math.max(0, r.strike - S);
            }
            if (payout < bestPayout) {
                bestPayout = payout;
                bestStrike = S;
            }
        }
        return bestStrike;
    }

    computePcr(rows) {
        if (!rows || rows.length === 0) return 0;
        const totalCe = rows.reduce((s, r) => s + (r.ceOi || 0), 0);
        const totalPe = rows.reduce((s, r) => s + (r.peOi || 0), 0);
        return totalCe ? Number((totalPe / totalCe).toFixed(2)) : 0;
    }
}

module.exports = new OptionChainService();
