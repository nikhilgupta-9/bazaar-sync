// controllers/simulatorController.js
//
// "Simulator" — replays ONE real historical trading day minute-by-minute so
// a strategy's P&L can be watched evolving like it's happening live. All
// PRICING reads ONLY option_chain_history + ohlcv_data (same hard rule as
// backtestEngine.js and the same query patterns — getEntryPrices/
// getForwardMinutes there are the batch-backtest version of exactly what
// this does for a single day) — replay math never depends on Angel One.
// getChainAtTime/replay additionally read lotSizeHistoryService.getLotSizeAsOf
// (the historical trade date's real lot size, not today's — NSE revises F&O
// lot sizes periodically, so a 2022 replay must not use 2026's lot size;
// falls back to instrumentMaster's current scrip-master value only when no
// historical entry has been recorded yet) purely to attach/apply a real lot
// size — option_chain_history has no lot_size column (never stored
// historically), and without a real value every leg silently defaulted to
// lotSize=1 in payoff.js's legMultiplier, scaling every P&L/Greek number
// wrong. This is a read-only DB/cached-file lookup, not a live broker call —
// it doesn't touch the replay's price determinism, only the quantity
// multiplier.
const fs = require("fs");
const path = require("path");
const { pool } = require("../config/db");
const historyStore = require("../services/historyStore");
const lotSizeHistoryService = require("../services/lotSizeHistoryService");
const { parityForward, spotFromForwardCurve, yearsBetween } = require("../utils/syntheticSpot");
const { impliedVolatility, greeks, RISK_FREE_RATE } = require("../utils/blackScholes");
const liveDayChain = require("../services/liveDayChain");
const marketCache = require("../services/marketCache");
const nseHolidayService = require("../services/nseHolidayService");
const mcxOptionChainService = require("../services/mcxOptionChainService");

function mcxBarTime(bar) {
    return new Date(bar.t * 1000).toISOString().slice(11, 19);
}

async function getMcxBarsForDate(symbol, date) {
    const all = await mcxOptionChainService.getMcxUnderlyingBars(symbol, true);
    const bars = all.filter((b) => b.day === date).sort((a, b) => a.t - b.t);
    return { all, bars };
}

// GET /api/simulator/holidays?years=2023,2026 — {date: holidayName} map for
// the requested years, used by the calendar popover's holiday tooltip/color.
// Years not seeded in `nse_holidays` (see that table's comment in
// schema.sql) simply come back with no entries for that year — the
// frontend's generic "Exchange Holiday" fallback (grey dot, no name) still
// covers those days, it just can't show which festival it was.
async function getHolidays(req, res) {
    try {
        const years = String(req.query.years || "")
            .split(",")
            .map((y) => parseInt(y, 10))
            .filter((y) => Number.isFinite(y));
        if (!years.length) return res.json({ holidays: {} });
        const holidays = await nseHolidayService.getHolidaysForYears(years);
        res.json({ holidays });
    } catch (err) {
        console.error("[simulator/holidays]", err);
        res.status(500).json({ error: err.message });
    }
}

// listDates scans every (trade_date, trade_time) pair for a symbol (NIFTY
// alone is 6M+ rows after Phase 7's backfills) to compute a per-date
// distinct-snapshot count — even with idx_symbol_date_time forced, that's a
// ~3s covering-index scan, and there's no index that can make COUNT(DISTINCT)
// across every row cheap. It must not be redone in a request a user is
// waiting on.
//
// The underlying data is effectively append-only (only nightly cron /
// occasional manual backfill scripts add rows; nothing edits a past date's
// rows in place), so the result is cached with:
//   1. an in-memory Map (per process), AND
//   2. a JSON file on disk (survives restarts — a fresh `npm run dev` or a
//      PM2 reload doesn't re-pay the cold scan),
// and served stale-while-revalidate: a cached answer (even an expired one)
// is returned instantly and a background refresh is kicked off if it's past
// the TTL. Worst case a page load's date picker is a few hours behind — it
// just might not list a date the nightly cron added since the last refresh.
// The full synchronous scan happens at most once per symbol ever (first
// request with no memory AND no disk cache), and warmDatesCache() below
// pre-pays even that for the common index symbols on server boot.
const DATES_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6h
// Bump when computeDatesPayload's rules change so older cached payloads
// (memory or disk) are recomputed instead of served.
const DATES_PAYLOAD_VERSION = 2;
const DATES_CACHE_FILE = path.join(__dirname, "..", "data", "simulator-dates-cache.json");
const DATES_INVALIDATION_FILE = path.join(__dirname, "..", "data", "simulator-dates-cache.invalidated");
const datesCache = new Map(); // symbol -> { computedAt, payload }
const datesRefreshing = new Set(); // symbols with an in-flight background refresh
let lastSeenDatesInvalidation = 0;

function syncExternalDatesInvalidation() {
    try {
        const marker = fs.statSync(DATES_INVALIDATION_FILE).mtimeMs;
        if (marker > lastSeenDatesInvalidation) {
            datesCache.clear();
            datesRefreshing.clear();
            lastSeenDatesInvalidation = marker;
        }
    } catch {
        /* no external invalidation marker yet */
    }
}

(function loadDatesCacheFromDisk() {
    try {
        const raw = JSON.parse(fs.readFileSync(DATES_CACHE_FILE, "utf8"));
        for (const [symbol, entry] of Object.entries(raw)) {
            if (entry && entry.payload && Array.isArray(entry.payload.dates)) {
                datesCache.set(symbol, { computedAt: Number(entry.computedAt) || 0, payload: entry.payload });
            }
        }
    } catch {
        /* no cache file yet, or unreadable — the first request rebuilds it */
    }
})();

function persistDatesCacheToDisk() {
    try {
        const obj = {};
        for (const [symbol, entry] of datesCache) obj[symbol] = entry;
        fs.writeFileSync(DATES_CACHE_FILE, JSON.stringify(obj));
    } catch (err) {
        console.error("[simulator/dates] cache persist failed:", err.message);
    }
}

async function computeDatesPayload(symbol) {
    // FORCE INDEX: see the note on idx_symbol_date_time in schema.sql — the
    // optimizer otherwise picks uniq_snapshot here and the scan balloons to ~12s.
    // A pre-existing DB might not have that index yet (schema.sql's
    // CREATE TABLE IF NOT EXISTS doesn't retrofit it — see the required
    // manual ALTER TABLE there), which makes FORCE INDEX a hard SQL error
    // (1176), not just slow — confirmed for real (2026-09-13, logged as
    // "[simulator/dates] background refresh failed: Key ... doesn't exist").
    // Fall back to the plain (bounded ~12s, not disk-exhausting) scan instead
    // of failing outright; self-heals once the index finishes building.
    // Statement-level timeout (MariaDB max_statement_time, seconds) so a
    // stuck/orphaned run of this query (e.g. surviving a dev-server restart
    // as a server-side zombie — MySQL only notices a vanished client on
    // write-back, not mid-scan) self-aborts instead of holding a pool
    // connection and disk I/O for many minutes. See the identical note in
    // dataCoverageService.js's withStatementTimeout.
    // Both coverage tables are maintained during ingestion and contain one
    // small row per symbol/day (or symbol/expiry/day). Reading them avoids a
    // multi-million-row GROUP BY over option_chain_history on every cold page
    // load, which previously hit MariaDB's 90-second statement timeout.
    const [rows] = await pool.query(
        `SELECT trade_date, SUM(minute_rows) AS snapshotCount
         FROM option_chain_coverage_summary
         WHERE symbol = ? AND minute_rows > 0
         GROUP BY trade_date ORDER BY trade_date DESC`,
        [symbol]
    );
    const [liveRows] = await pool.query(
        // In-session minutes only — the worker stores a stale pre-open
        // snapshot on start-up (e.g. 06:55 on a Saturday) that isn't a
        // trading day. See services/liveDayChain.js.
        `SELECT tick_date as trade_date, COUNT(DISTINCT LEFT(tick_time, 5)) AS snapshotCount
         FROM live_option_ticks
         WHERE underlying = ? AND tick_time BETWEEN ? AND ?
         GROUP BY tick_date ORDER BY tick_date DESC`,
        [symbol, liveDayChain.SESSION_START, liveDayChain.SESSION_END]
    ).catch(() => [[]]);

    const [ohlcvRows] = await pool.query(
        `SELECT trade_date, minute_rows AS snapshotCount
         FROM ohlcv_coverage_summary
         WHERE symbol = ? AND minute_rows > 0 ORDER BY trade_date DESC`,
        [symbol]
    );
    const [liveOhlcvRows] = await pool.query(
        `SELECT tick_date as trade_date, COUNT(DISTINCT LEFT(tick_time, 5)) AS snapshotCount
         FROM live_index_ticks
         WHERE symbol = ? AND tick_time BETWEEN ? AND ?
         GROUP BY tick_date ORDER BY tick_date DESC`,
        [symbol, liveDayChain.SESSION_START, liveDayChain.SESSION_END]
    ).catch(() => [[]]);

    const optionByDate = new Map(rows.map((r) => [r.trade_date, Number(r.snapshotCount)]));
    for (const lr of liveRows) {
        if (lr && lr.trade_date) {
            optionByDate.set(lr.trade_date, Math.max(optionByDate.get(lr.trade_date) || 0, Number(lr.snapshotCount || 0)));
        }
    }

    const spotByDate = new Map(ohlcvRows.map((r) => [r.trade_date, Number(r.snapshotCount)]));
    for (const lr of liveOhlcvRows) {
        if (lr && lr.trade_date) {
            spotByDate.set(lr.trade_date, Math.max(spotByDate.get(lr.trade_date) || 0, Number(lr.snapshotCount || 0)));
        }
    }

    const allDates = [...new Set([...optionByDate.keys(), ...spotByDate.keys()])].sort().reverse();
    const dateStatus = Object.fromEntries(allDates.map((date) => [date, {
        optionMinutes: optionByDate.get(date) || 0,
        ohlcvMinutes: spotByDate.get(date) || 0,
        hasOptions: optionByDate.has(date),
        hasOhlcv: spotByDate.has(date),
        complete: optionByDate.has(date) && spotByDate.has(date),
    }]));
    const dates = allDates.filter((date) => optionByDate.has(date));
    const sparseDates = dates.filter((date) => (optionByDate.get(date) || 0) <= 1);
    return { v: DATES_PAYLOAD_VERSION, symbol, dates, sparseDates, allDates, dateStatus };
}

function refreshDatesCache(symbol) {
    if (datesRefreshing.has(symbol)) return Promise.resolve();
    datesRefreshing.add(symbol);
    return computeDatesPayload(symbol)
        .then((payload) => {
            datesCache.set(symbol, { computedAt: Date.now(), payload });
            persistDatesCacheToDisk();
        })
        .catch((err) => console.error("[simulator/dates] background refresh failed:", err.message))
        .finally(() => datesRefreshing.delete(symbol));
}

function invalidateDatesCache() {
    // Guard the disk-persist like dataCoverageService.js's invalidate() does
    // (`if (changed) persistCacheToDisk()`) — when this runs from a genuinely
    // separate process (e.g. rebuildCoverageSummaries.js) this process's own
    // datesCache Map is empty, and persisting it unconditionally would
    // overwrite the disk cache file with {} and clobber whatever the actual
    // running Express server has legitimately cached.
    const hadEntries = datesCache.size > 0;
    datesCache.clear();
    datesRefreshing.clear();
    if (hadEntries) persistDatesCacheToDisk();
    // Also write the cross-process marker (mirrors dataCoverageService.js's
    // invalidate()) so a genuinely separate process — a standalone backfill
    // script, the data-downloader/ app — can signal staleness too. When this
    // function runs inside the same Express process (dataDownloaderRunner.js's
    // job-completion callback), the Map.clear() above already did the real
    // work and this write is a harmless no-op for THIS process; it matters
    // for whichever OTHER process's syncExternalDatesInvalidation() reads it.
    try {
        const now = Date.now();
        fs.writeFileSync(DATES_INVALIDATION_FILE, String(now));
        lastSeenDatesInvalidation = now;
    } catch (err) {
        console.error("[simulator/dates] invalidation marker write failed:", err.message);
    }
}

// Called once on server boot (see server.js) so the first real user never
// waits on the cold scan for the common index symbols. Runs the scans one
// at a time — each is a multi-million-row covering-index scan, and firing
// all three at once needlessly spikes DB load right as the server comes up.
async function warmDatesCache(symbols = ["NIFTY", "BANKNIFTY", "FINNIFTY"]) {
    for (const symbol of symbols) {
        const cached = datesCache.get(symbol);
        if (!cached || cached.payload?.v !== DATES_PAYLOAD_VERSION || Date.now() - cached.computedAt > DATES_CACHE_TTL_MS) {
            await refreshDatesCache(symbol);
        }
    }
}

function computeAtmStrike(strikes, spot) {
    if (!strikes.length || spot == null) return null;
    return strikes.reduce((best, s) => (Math.abs(s - spot) < Math.abs(best - spot) ? s : best), strikes[0]);
}

function computeMaxPain(rows) {
    if (!rows.length) return null;
    let bestStrike = rows[0].strike;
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

function computePcr(rows) {
    const totalCe = rows.reduce((s, r) => s + (r.ceOi || 0), 0);
    const totalPe = rows.reduce((s, r) => s + (r.peOi || 0), 0);
    return totalCe ? Number((totalPe / totalCe).toFixed(2)) : null;
}

// Any symbol with real data in option_chain_history is valid — indices and
// the ~280 F&O stocks Bhavcopy/Breeze backfilled (Phase 7), not just the
// original 3 hardcoded indices. Mirrors optionChainService's DB-driven
// symbol handling rather than a fixed enum; an unknown symbol still comes
// back as a clean 404 ("no stored option data") from the query below, same
// as a known symbol with no data for the requested date.
function resolveSymbol(req, res) {
    const raw = req.params.symbol;
    const displaySymbol = raw ? raw.toUpperCase() : null;
    if (!displaySymbol || !/^[A-Z0-9&-]+$/.test(displaySymbol)) {
        res.status(400).json({ error: "a valid symbol is required" });
        return null;
    }
    return displaySymbol;
}

/**
 * GET /api/simulator/dates/:symbol — every trading day that actually has
 * stored option data. Previously capped at `LIMIT 60` (~3 months back),
 * which broke the calendar for anything older: Phase 7's NSE Bhavcopy
 * backfill stores YEARS of history, but the calendar's month/year nav lets
 * a user go back arbitrarily far — with only the 60 most recent dates known
 * client-side, every day in an older month looked unavailable (and wrongly
 * got a "Holiday" dot, since the frontend can't tell "never fetched" apart
 * from "confirmed no data"). No LIMIT now: distinct trade_dates for one
 * symbol over ~5 years is at most ~1,250 rows — a small, cheap payload.
 *
 * Also reports `sparseDates`: days with only 1 stored snapshot (an EOD-only
 * Bhavcopy row, see CLAUDE.md Phase 7) where the time-step scrubber has
 * nothing to move between. Previously a user only discovered this AFTER
 * picking the day and hitting a disabled -1m/+1m button; now the calendar
 * can mark it up front so real per-minute days (Angel One nightly cron) are
 * visually distinguishable from EOD-only days (Bhavcopy/Breeze-not-yet-run).
 */
async function listDates(req, res) {
    try {
        syncExternalDatesInvalidation();
        const symbol = resolveSymbol(req, res);
        if (!symbol) return;

        if (mcxOptionChainService.isMcxSymbol(symbol)) {
            const bars = await mcxOptionChainService.getMcxUnderlyingBars(symbol, true);
            const dates = [...new Set(bars.map((b) => b.day).filter(Boolean))].sort().reverse();
            const dateStatus = {};
            for (const d of dates) dateStatus[d] = "full";
            return res.json({
                v: DATES_PAYLOAD_VERSION,
                symbol,
                isMcx: true,
                dates,
                sparseDates: [],
                allDates: dates,
                dateStatus,
            });
        }

        const cached = datesCache.get(symbol);
        if (cached && cached.payload?.v === DATES_PAYLOAD_VERSION) {
            // Stale-while-revalidate: answer instantly, refresh in the
            // background if the cache is past its TTL (see the cache notes above).
            if (Date.now() - cached.computedAt > DATES_CACHE_TTL_MS) refreshDatesCache(symbol);
            return res.json(cached.payload);
        }

        // First request ever for this symbol with nothing on disk either —
        // the one time the full ~3s scan is paid inside a waited-on request.
        const payload = await computeDatesPayload(symbol);
        datesCache.set(symbol, { computedAt: Date.now(), payload });
        persistDatesCacheToDisk();
        res.json(payload);
    } catch (err) {
        console.error("[simulator/dates]", err);
        res.status(500).json({ error: err.message });
    }
}

async function getSpotAt(symbol, date, time) {
    const [rows] = await historyStore.query(
        `SELECT close FROM ohlcv_data USE INDEX (idx_symbol_date) WHERE symbol = ? AND trade_date = ? AND trade_time >= ?
         ORDER BY trade_time ASC LIMIT 1`,
        [symbol, date, time]
    );
    return rows[0]?.close != null ? Number(rows[0].close) : null;
}

// Nearest front-month future's price as of a historical instant, from
// futures_history (populated by cron.js's Angel One nightly pull + the
// standalone Upstox/Bhavcopy futures backfills — see scripts/
// backfillFutures.js). Powers the Simulator header bar's "FUT" figure,
// previously always hardcoded "—".
//
// Tries an EXACT trade_time match first (the common case when futures and
// options were both sourced from the same day's Angel One cron run, so their
// minute timestamps line up) — cheap point lookup on uniq_fut_snapshot's
// leading columns. Bhavcopy-sourced days, or a day where futures only has
// EOD-only granularity while options has real minute data, won't have an
// exact match at every minute, so this falls back to the LATEST snapshot at
// or before the requested time (same "nearest wins" convention the frontend's
// -1m/+5m/etc scrubber buttons already use) rather than showing a gap for
// every minute that doesn't happen to line up exactly.
async function getFuturesAt(symbol, date, time) {
    const [exact] = await historyStore.query(
        `SELECT expiry, close FROM futures_history
         WHERE symbol = ? AND trade_date = ? AND trade_time = ?
         ORDER BY expiry ASC LIMIT 1`,
        [symbol, date, time]
    );
    if (exact.length) {
        return { futPrice: exact[0].close != null ? Number(exact[0].close) : null, futExpiry: exact[0].expiry };
    }
    const [nearest] = await historyStore.query(
        `SELECT expiry, close FROM futures_history
         WHERE symbol = ? AND trade_date = ? AND trade_time <= ?
         ORDER BY trade_time DESC, expiry ASC LIMIT 1`,
        [symbol, date, time]
    );
    if (nearest.length) {
        return { futPrice: nearest[0].close != null ? Number(nearest[0].close) : null, futExpiry: nearest[0].expiry };
    }
    return { futPrice: null, futExpiry: null };
}

// GET /api/simulator/futures/:symbol?date=&time= — every stored future
// contract (not just the nearest) for that historical instant, powering the
// Simulator header's FUT dropdown (Expiry | LTP | Lots table, same shape as
// Strategy Builder's live FUT picker). Same exact-then-nearest-snapshot
// fallback as getFuturesAt, just grouped per expiry instead of LIMIT 1.
async function getFuturesList(req, res) {
    const symbol = resolveSymbol(req, res);
    if (!symbol) return;
    if (mcxOptionChainService.isMcxSymbol(symbol)) {
        try {
            const chain = await mcxOptionChainService.getMcxOptionChain(symbol);
            const futures = (chain.futures || []).map((f) => ({
                expiry: f.expiry,
                ltp: f.price != null ? Number(f.price) : null,
                oi: f.oi != null ? Number(f.oi) : null,
            }));
            return res.json({ futures });
        } catch (err) {
            console.error("[simulator/futures/mcx] failed:", err.message);
            return res.status(500).json({ error: "Failed to load MCX futures list" });
        }
    }
    const { date, time } = req.query;
    if (!date || !time) {
        return res.status(400).json({ error: "date and time are required" });
    }
    try {
        const [exact] = await historyStore.query(
            `SELECT expiry, close, oi FROM futures_history
             WHERE symbol = ? AND trade_date = ? AND trade_time = ?
             ORDER BY expiry ASC`,
            [symbol, date, time]
        );
        let rows = exact;
        if (!rows.length) {
            const [nearest] = await historyStore.query(
                `SELECT f.expiry, f.close, f.oi FROM futures_history f
                 INNER JOIN (
                   SELECT expiry, MAX(trade_time) AS trade_time
                   FROM futures_history
                   WHERE symbol = ? AND trade_date = ? AND trade_time <= ?
                   GROUP BY expiry
                 ) latest ON latest.expiry = f.expiry AND latest.trade_time = f.trade_time
                 WHERE f.symbol = ? AND f.trade_date = ?
                 ORDER BY f.expiry ASC`,
                [symbol, date, time, symbol, date]
            );
            rows = nearest;
        }
        res.json({
            futures: rows.map((r) => ({
                expiry: r.expiry,
                ltp: r.close != null ? Number(r.close) : null,
                oi: r.oi != null ? Number(r.oi) : null,
            })),
        });
    } catch (err) {
        console.error("[simulator/futures] failed:", err.message);
        res.status(500).json({ error: "Failed to load futures list" });
    }
}

// India VIX — same exact-then-nearest-snapshot pattern as getFuturesAt above,
// against ohlcv_data's symbol='INDIAVIX' rows instead of futures_history (one
// series, not per-underlying, so no `symbol` param here — every Simulator
// symbol/expiry shares the same VIX value for a given date/time). Historical
// VIX coverage depends on the data-downloader vix/ pipeline having been run
// (admin Data Extraction page, source=icici_breeze, type=vix) — returns null
// gracefully (frontend shows "—") until that's been backfilled for a date.
async function getVixAt(date, time) {
    const [exact] = await pool.query(
        `SELECT close FROM ohlcv_data WHERE symbol = 'INDIAVIX' AND trade_date = ? AND trade_time = ? LIMIT 1`,
        [date, time]
    );
    if (exact.length) return exact[0].close != null ? Number(exact[0].close) : null;

    const [nearest] = await pool.query(
        `SELECT close FROM ohlcv_data WHERE symbol = 'INDIAVIX' AND trade_date = ? AND trade_time <= ?
         ORDER BY trade_time DESC LIMIT 1`,
        [date, time]
    );
    return nearest.length && nearest[0].close != null ? Number(nearest[0].close) : null;
}

/**
 * GET /api/simulator/chain/:symbol?date=YYYY-MM-DD&expiry=YYYY-MM-DD&time=HH:MM:SS
 * A real historical option-chain snapshot — same shape the frontend already
 * knows how to render (Strategy Builder's chain table). `expiry`/`time` are
 * optional: omitted expiry defaults to the earliest listed that day, omitted
 * time defaults to the day's earliest stored snapshot (so building legs
 * starts from "the beginning of the day", matching a real trading session).
 */
async function getChainAtTime(req, res) {
    try {
        const symbol = resolveSymbol(req, res);
        if (!symbol) return;
        const { date, expiry, time } = req.query;
        if (!date) return res.status(400).json({ error: "date is required (see /api/simulator/dates/:symbol)" });

        if (mcxOptionChainService.isMcxSymbol(symbol)) {
            const [chain, { bars }] = await Promise.all([
                mcxOptionChainService.getMcxOptionChain(symbol, expiry || undefined),
                getMcxBarsForDate(symbol, date),
            ]);
            const times = bars.map(mcxBarTime);
            let selectedTime = times[0] || "09:00:00";
            if (time && times.includes(time)) selectedTime = time;
            else if (time && times.length) selectedTime = [...times].reverse().find((t) => t <= time) || times[0];
            const bar = bars.find((b) => mcxBarTime(b) === selectedTime) || bars[bars.length - 1] || null;
            const spotOpen = bars[0]?.o ?? chain.spotPrevClose ?? chain.spotPrice ?? null;
            const spotPrice = bar?.c ?? chain.spotPrice ?? null;
            const spotChange = spotPrice != null && spotOpen != null ? Number((spotPrice - spotOpen).toFixed(2)) : chain.spotChange ?? 0;
            const spotChangePct =
                spotPrice != null && spotOpen != null && spotOpen > 0
                    ? Number((((spotPrice - spotOpen) / spotOpen) * 100).toFixed(2))
                    : chain.spotChangePercent ?? 0;
            const rows = (chain.rows || []).map((r) => ({
                strike: r.strike,
                ce: {
                    ltp: r.ce?.ltp ?? null,
                    oi: r.ce?.oi ?? null,
                    oiChange: r.ce?.oiChange ?? null,
                    iv: r.ce?.iv ?? null,
                    volume: r.ce?.volume ?? null,
                    delta: r.ce?.delta ?? null,
                    gamma: r.ce?.gamma ?? null,
                    theta: r.ce?.theta ?? null,
                    vega: r.ce?.vega ?? null,
                },
                pe: {
                    ltp: r.pe?.ltp ?? null,
                    oi: r.pe?.oi ?? null,
                    oiChange: r.pe?.oiChange ?? null,
                    iv: r.pe?.iv ?? null,
                    volume: r.pe?.volume ?? null,
                    delta: r.pe?.delta ?? null,
                    gamma: r.pe?.gamma ?? null,
                    theta: r.pe?.theta ?? null,
                    vega: r.pe?.vega ?? null,
                },
            }));
            const futPrice = chain.futurePrice ?? spotPrice;
            const futBasis = futPrice != null && spotPrice != null ? Number((futPrice - spotPrice).toFixed(2)) : 0;
            const futBasisPct = futPrice != null && spotPrice != null && spotPrice > 0 ? Number((((futPrice - spotPrice) / spotPrice) * 100).toFixed(2)) : 0;
            return res.json({
                symbol,
                isMcx: true,
                exchange: "MCX",
                date,
                expiries: chain.expiries || [],
                selectedExpiry: chain.selectedExpiry || expiry || "",
                times: times.length ? times : [selectedTime],
                selectedTime,
                spotPrice,
                spotStored: spotPrice,
                spotSource: bars.length ? "upstox_mcx_1m" : "upstox_mcx_live",
                spotOpen,
                spotChange,
                spotChangePct,
                futPrice,
                futExpiry: chain.futureExpiry || chain.selectedExpiry || null,
                futSource: "upstox_mcx",
                futBasis,
                futBasisPct,
                vix: null,
                vixSource: "none",
                vixOpen: null,
                vixChange: 0,
                vixChangePct: 0,
                lotSize: chain.lotSize || 1,
                atmStrike: chain.atmStrike ?? findAtm(rows.map((r) => r.strike), spotPrice),
                maxPainStrike: chain.maxPainStrike ?? computeMaxPain(rows.map((r) => ({ strike: r.strike, ceOi: r.ce.oi, peOi: r.pe.oi }))),
                pcr: chain.pcr ?? computePcr(rows.map((r) => ({ ceOi: r.ce.oi, peOi: r.pe.oi }))),
                rows,
            });
        }

        let [expiryRows] = await historyStore.query(
            `SELECT DISTINCT expiry FROM option_chain_history USE INDEX (idx_sym_date_expiry) WHERE symbol = ? AND trade_date = ? ORDER BY expiry ASC`,
            [symbol, date]
        ).catch(() => [[]]);
        let expiries = expiryRows.map((r) => r.expiry);
        let isLiveSource = false;

        if (!expiries.length) {
            expiries = await liveDayChain.liveExpiries(symbol, date).catch(() => []);
            if (expiries.length) isLiveSource = true;
        }

        if (!expiries.length) {
            return res.status(404).json({ error: `No stored option data for ${symbol} on ${date}` });
        }
        const selectedExpiry = expiry && expiries.includes(expiry) ? expiry : expiries[0];

        let times = [];
        let rawRows = [];
        let selectedTime = null;

        let liveSpotMap = null;
        if (isLiveSource) {
            // Minute-bucketed chain rebuilt from raw ticks (each contract's
            // last trade carried forward) — see services/liveDayChain.js.
            const day = await liveDayChain.liveDay(symbol, date, selectedExpiry);
            times = day.times;
            if (time && times.includes(time)) selectedTime = time;
            else if (time) selectedTime = [...times].reverse().find((t) => t <= time) || times[0];
            else selectedTime = times[0];
            rawRows = selectedTime ? day.byMinute.get(selectedTime) || [] : [];
            liveSpotMap = await liveDayChain.liveSpot(symbol, date).catch(() => new Map());
        } else {
            const [timeRows] = await historyStore.query(
                `SELECT DISTINCT trade_time FROM option_chain_history USE INDEX (idx_backtest_range)
                 WHERE symbol = ? AND trade_date = ? AND expiry = ? ORDER BY trade_time ASC`,
                [symbol, date, selectedExpiry]
            );
            times = timeRows.map((r) => r.trade_time);
            selectedTime = time && times.includes(time) ? time : times[0];

            const [historyRows] = await historyStore.query(
                `SELECT strike, underlying_price,
                        ce_ltp, ce_oi, ce_oi_change, ce_iv, ce_volume, ce_delta, ce_gamma, ce_theta, ce_vega,
                        pe_ltp, pe_oi, pe_oi_change, pe_iv, pe_volume, pe_delta, pe_gamma, pe_theta, pe_vega
                 FROM option_chain_history USE INDEX (idx_backtest_range)
                 WHERE symbol = ? AND trade_date = ? AND expiry = ? AND trade_time = ?
                 ORDER BY strike ASC`,
                [symbol, date, selectedExpiry, selectedTime]
            );
            rawRows = historyRows;
        }

        let lotSize = null;
        try {
            lotSize = await lotSizeHistoryService.getLotSizeAsOf(symbol, date);
        } catch (err) {
            console.error("[simulator/chain] lot size lookup failed:", err.message);
        }

        // Real spot for this minute: the stored underlying_price / EOD ohlcv
        // close are static all day. Recover it by computing the put-call
        // parity FORWARD at every expiry available this minute and fitting
        // F(T) = spot + carry·T — the intercept is the spot (see
        // utils/syntheticSpot.js). ohlcv_data wins only when it has a real
        // minute bar (rare, Angel-One-cron days).
        const storedSpot = rawRows.find((r) => r.underlying_price != null)?.underlying_price;
        // Live days: the real index LTP that minute from live_index_ticks.
        const liveIndexSpot = liveSpotMap ? liveDayChain.spotAtOrBefore(liveSpotMap, selectedTime) : null;
        const ohlcvSpot = liveIndexSpot ?? (await getSpotAt(symbol, date, selectedTime));
        const anchor = storedSpot != null ? Number(storedSpot) : (ohlcvSpot ?? null);

        let paritySpot = null;
        if (isLiveSource && liveIndexSpot == null) {
            // No index tick yet — parity on the one recorded expiry (default carry).
            const forward = parityForward(rawRows.filter((r) => r.ce_ltp > 0 && r.pe_ltp > 0).map((r) => ({ strike: Number(r.strike), ce: { ltp: Number(r.ce_ltp) }, pe: { ltp: Number(r.pe_ltp) } })));
            if (forward != null) paritySpot = spotFromForwardCurve([{ t: yearsBetween(date, selectedExpiry, selectedTime), forward }]);
        } else if (anchor != null && !isLiveSource) {
            const [fwdRows] = await historyStore.query(
                `SELECT expiry, strike, ce_ltp, pe_ltp FROM option_chain_history USE INDEX (idx_symbol_date_time)
                 WHERE symbol = ? AND trade_date = ? AND trade_time = ?
                   AND strike BETWEEN ? AND ? AND ce_ltp > 0 AND pe_ltp > 0`,
                [symbol, date, selectedTime, anchor - 600, anchor + 600]
            );
            const byExpiry = new Map();
            for (const r of fwdRows) {
                if (!byExpiry.has(r.expiry)) byExpiry.set(r.expiry, []);
                byExpiry.get(r.expiry).push({ strike: Number(r.strike), ce: { ltp: Number(r.ce_ltp) }, pe: { ltp: Number(r.pe_ltp) } });
            }
            const points = [];
            for (const [exp, chainRows] of byExpiry) {
                const forward = parityForward(chainRows);
                if (forward != null) points.push({ t: yearsBetween(date, exp, selectedTime), forward });
            }
            paritySpot = spotFromForwardCurve(points);
        }

        const ohlcvIsMinuteBar = ohlcvSpot != null;
        const spotPrice = (ohlcvIsMinuteBar ? ohlcvSpot : null) ?? paritySpot ?? anchor;
        const spotSource = liveIndexSpot != null ? "live_index" : ohlcvIsMinuteBar ? "ohlcv" : paritySpot != null ? "parity" : "stored";

        // Time to expiry `t` in fractional years for Black-Scholes calculations
        const [y, m, d] = date.split("-").map(Number);
        const [hh, mm, ss] = (selectedTime || "09:15:00").split(":").map(Number);
        const nowInstant = new Date(Date.UTC(y, m - 1, d, hh - 5, mm - 30, ss || 0)); // IST UTC+5:30
        const [ey, em, ed] = selectedExpiry.split("-").map(Number);
        const expiryInstant = new Date(Date.UTC(ey, em - 1, ed, 10, 0, 0)); // 15:30 IST is 10:00 UTC
        const tYears = Math.max((expiryInstant.getTime() - nowInstant.getTime()) / (365 * 24 * 60 * 60 * 1000), 1 / (365 * 24 * 4));

        const rows = rawRows.map((r) => {
            const strike = Number(r.strike);
            let ceLtp = r.ce_ltp != null ? Number(r.ce_ltp) : null;
            let ceOi = r.ce_oi != null ? Number(r.ce_oi) : null;
            let ceOiChange = r.ce_oi_change != null ? Number(r.ce_oi_change) : null;
            let ceIv = r.ce_iv != null && Number(r.ce_iv) > 0 ? Number(r.ce_iv) : null;
            let ceVolume = r.ce_volume != null ? Number(r.ce_volume) : null;
            let ceDelta = r.ce_delta != null ? Number(r.ce_delta) : null;
            let ceGamma = r.ce_gamma != null ? Number(r.ce_gamma) : null;
            let ceTheta = r.ce_theta != null ? Number(r.ce_theta) : null;
            let ceVega = r.ce_vega != null ? Number(r.ce_vega) : null;

            let peLtp = r.pe_ltp != null ? Number(r.pe_ltp) : null;
            let peOi = r.pe_oi != null ? Number(r.pe_oi) : null;
            let peOiChange = r.pe_oi_change != null ? Number(r.pe_oi_change) : null;
            let peIv = r.pe_iv != null && Number(r.pe_iv) > 0 ? Number(r.pe_iv) : null;
            let peVolume = r.pe_volume != null ? Number(r.pe_volume) : null;
            let peDelta = r.pe_delta != null ? Number(r.pe_delta) : null;
            let peGamma = r.pe_gamma != null ? Number(r.pe_gamma) : null;
            let peTheta = r.pe_theta != null ? Number(r.pe_theta) : null;
            let peVega = r.pe_vega != null ? Number(r.pe_vega) : null;

            // Black-Scholes fallback for CE if missing in database
            if (spotPrice && spotPrice > 0 && ceLtp != null && ceLtp > 0) {
                if (ceIv == null) {
                    const solved = impliedVolatility({ marketPrice: ceLtp, spot: spotPrice, strike, t: tYears, right: "call" });
                    if (solved != null) ceIv = Number((solved * 100).toFixed(2));
                }
                if (ceDelta == null) {
                    const vol = (ceIv && ceIv > 0 ? ceIv : 15.0) / 100;
                    const g = greeks({ spot: spotPrice, strike, t: tYears, vol, right: "call" });
                    ceDelta = Number(g.delta.toFixed(4));
                    ceGamma = Number(g.gamma.toFixed(4));
                    ceTheta = Number(g.theta.toFixed(2));
                    ceVega = Number(g.vega.toFixed(2));
                }
            }

            // Black-Scholes fallback for PE if missing in database
            if (spotPrice && spotPrice > 0 && peLtp != null && peLtp > 0) {
                if (peIv == null) {
                    const solved = impliedVolatility({ marketPrice: peLtp, spot: spotPrice, strike, t: tYears, right: "put" });
                    if (solved != null) peIv = Number((solved * 100).toFixed(2));
                }
                if (peDelta == null) {
                    const vol = (peIv && peIv > 0 ? peIv : 15.0) / 100;
                    const g = greeks({ spot: spotPrice, strike, t: tYears, vol, right: "put" });
                    peDelta = Number(g.delta.toFixed(4));
                    peGamma = Number(g.gamma.toFixed(4));
                    peTheta = Number(g.theta.toFixed(2));
                    peVega = Number(g.vega.toFixed(2));
                }
            }

            return {
                strike,
                ce: {
                    ltp: ceLtp,
                    oi: ceOi,
                    oiChange: ceOiChange,
                    iv: ceIv,
                    volume: ceVolume,
                    delta: ceDelta,
                    gamma: ceGamma,
                    theta: ceTheta,
                    vega: ceVega,
                },
                pe: {
                    ltp: peLtp,
                    oi: peOi,
                    oiChange: peOiChange,
                    iv: peIv,
                    volume: peVolume,
                    delta: peDelta,
                    gamma: peGamma,
                    theta: peTheta,
                    vega: peVega,
                },
            };
        });

        const atmStrike = computeAtmStrike(rows.map((r) => r.strike), spotPrice);

        let futPrice = null;
        let futExpiry = null;
        let futSource = "history";
        try {
            ({ futPrice, futExpiry } = await getFuturesAt(symbol, date, selectedTime));
        } catch (err) {
            console.error("[simulator/chain] futures lookup failed:", err.message);
        }

        // Put-Call Parity Synthetic Future fallback if database has no futures record
        if (futPrice == null && spotPrice != null) {
            futPrice = paritySpot != null
                ? Number((paritySpot * Math.exp(RISK_FREE_RATE * tYears)).toFixed(2))
                : Number((spotPrice * Math.exp(RISK_FREE_RATE * tYears)).toFixed(2));
            futSource = "parity";
            futExpiry = selectedExpiry;
        }

        const futBasis = futPrice != null && spotPrice != null ? Number((futPrice - spotPrice).toFixed(2)) : null;
        const futBasisPct = futBasis != null && spotPrice ? Number(((futBasis / spotPrice) * 100).toFixed(2)) : null;

        // Calculate Spot Change from Day Open
        let spotOpen = null;
        if (liveSpotMap && liveSpotMap.size) {
            spotOpen = liveSpotMap.values().next().value;
        } else if (times.length > 0) {
            if (selectedTime === times[0]) {
                spotOpen = spotPrice;
            } else {
                try {
                    const [firstRow] = await historyStore.query(
                        `SELECT underlying_price FROM option_chain_history USE INDEX (idx_backtest_range)
                         WHERE symbol = ? AND trade_date = ? AND expiry = ? AND trade_time = ? AND underlying_price IS NOT NULL LIMIT 1`,
                        [symbol, date, selectedExpiry, times[0]]
                    );
                    spotOpen = firstRow[0]?.underlying_price != null ? Number(firstRow[0].underlying_price) : null;
                    if (spotOpen == null) {
                        const ohlcvOpen = await getSpotAt(symbol, date, times[0]);
                        spotOpen = ohlcvOpen ?? spotPrice;
                    }
                } catch (e) {
                    spotOpen = spotPrice;
                }
            }
        }
        const spotChange = spotOpen != null && spotPrice != null ? Number((spotPrice - spotOpen).toFixed(2)) : 0;
        const spotChangePct = spotOpen != null && spotOpen > 0 && spotPrice != null ? Number((((spotPrice - spotOpen) / spotOpen) * 100).toFixed(2)) : 0;

        let vix = null;
        let vixSource = "ohlcv";
        let vixOpen = null;
        try {
            vix = await getVixAt(date, selectedTime);
            if (vix != null) {
                const [firstVix] = await pool.query(
                    `SELECT open, close FROM ohlcv_data WHERE symbol = 'INDIAVIX' AND trade_date = ? ORDER BY trade_time ASC LIMIT 1`,
                    [date]
                );
                if (firstVix.length) {
                    vixOpen = firstVix[0].open != null ? Number(firstVix[0].open) : (firstVix[0].close != null ? Number(firstVix[0].close) : null);
                }
            }
        } catch (err) {
            console.error("[simulator/chain] vix lookup failed:", err.message);
        }

        // Today's session: the live worker's India VIX tick (cache-only,
        // never persisted — CLAUDE.md Gotcha #13), when it's the current day.
        if (vix == null && isLiveSource) {
            const ist = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
            const liveVix = date === ist ? marketCache.getVix() : null;
            if (liveVix?.ltp != null) {
                vix = Number(Number(liveVix.ltp).toFixed(2));
                vixSource = "live";
            }
        }

        // Implied Volatility VIX Fallback: if India VIX OHLC is missing, use ATM option IV average.
        // Skipped within ~2 days of expiry, where ATM IV balloons (0-DTE IV of
        // 30%+ on a ~13 VIX day) and would misrepresent VIX.
        if (vix == null && atmStrike != null && tYears >= 2 / 365) {
            const atmRow = rows.find((r) => r.strike === atmStrike);
            const ivs = [atmRow?.ce?.iv, atmRow?.pe?.iv].filter((v) => v != null && v > 0);
            const atmIv = ivs.length ? ivs.reduce((x, y) => x + y, 0) / ivs.length : null;
            if (atmIv != null) {
                vix = Number(atmIv.toFixed(2));
                vixSource = "implied";
            }
        }
        if (vix != null && vixOpen == null) vixOpen = vix;
        const vixChange = vix != null && vixOpen != null ? Number((vix - vixOpen).toFixed(2)) : 0;
        const vixChangePct = vix != null && vixOpen != null && vixOpen > 0 ? Number((((vix - vixOpen) / vixOpen) * 100).toFixed(2)) : 0;

        res.json({
            symbol,
            date,
            expiries,
            selectedExpiry,
            times,
            selectedTime,
            spotPrice,
            spotStored: storedSpot != null ? Number(storedSpot) : null,
            spotSource,
            spotOpen,
            spotChange,
            spotChangePct,
            futPrice,
            futExpiry,
            futSource,
            futBasis,
            futBasisPct,
            vix,
            vixSource,
            vixOpen,
            vixChange,
            vixChangePct,
            lotSize,
            atmStrike,
            maxPainStrike: computeMaxPain(rows.map((r) => ({ strike: r.strike, ceOi: r.ce.oi, peOi: r.pe.oi }))),
            pcr: computePcr(rows.map((r) => ({ ceOi: r.ce.oi, peOi: r.pe.oi }))),
            rows,
        });
    } catch (err) {
        console.error("[simulator/chain]", err);
        res.status(500).json({ error: err.message });
    }
}

/**
 * POST /api/simulator/replay/:symbol  body: { date, expiry, legs }
 * legs: [{ strike, type: 'CE'|'PE', action: 'buy'|'sell', qty, slPercent?, tgPercent? }]
 *
 * Entry price for every leg is looked up from the real stored LTP at the
 * day's EARLIEST snapshot (not trusted from the client) so a replay always
 * matches what was actually recorded, then every subsequent minute's P&L is
 * computed from the real stored LTP at that minute too — no Black-Scholes
 * approximation needed here, unlike the live "Strategy Chart" tab, because
 * the historical per-minute option prices are already persisted.
 *
 * slPercent/tgPercent (optional, per leg) are now actually applied here —
 * previously the Positions table's SL/TG editor was a planning-only note,
 * never fed into the replay math. Each is a percentage of THAT LEG's own
 * entry notional (|entryPrice * qty * lot size|) — per-leg, matching what
 * the Positions table actually lets you configure (one SL/TG per leg), NOT
 * a single whole-strategy threshold the way backtestEngine.js's
 * stopLossPct/targetPct works against combined entryCost. Once a leg's own
 * running P&L crosses ±its threshold, that leg "closes": its P&L freezes at
 * the triggering minute's value for every later minute, while other legs
 * (untriggered, or with no SL/TG set) keep moving — a multi-leg strategy can
 * end up with some legs closed early and others still open at EOD/expiry.
 */
async function replay(req, res) {
    try {
        const symbol = resolveSymbol(req, res);
        if (!symbol) return;
        const { date, expiry, legs, entryTime: requestedEntryTime } = req.body || {};
        if (!date || !expiry) return res.status(400).json({ error: "date and expiry are required" });
        if (!Array.isArray(legs) || !legs.length) return res.status(400).json({ error: "legs must be a non-empty array" });
        for (const leg of legs) {
            if (!leg.strike || !["CE", "PE"].includes(leg.type) || !["buy", "sell"].includes(leg.action)) {
                return res.status(400).json({ error: "each leg needs strike, type ('CE'|'PE'), action ('buy'|'sell')" });
            }
        }

        if (mcxOptionChainService.isMcxSymbol(symbol)) {
            const [chain, { bars: undBars }] = await Promise.all([
                mcxOptionChainService.getMcxOptionChain(symbol, expiry),
                getMcxBarsForDate(symbol, date),
            ]);
            const lotSize = chain.lotSize || 1;
            const times = undBars.map(mcxBarTime);
            if (!times.length) {
                return res.status(404).json({ error: `No MCX intraday bars for ${symbol} on ${date}` });
            }
            const spotByTime = new Map(undBars.map((b) => [mcxBarTime(b), b.c]));
            const entryTime =
                requestedEntryTime && times.includes(requestedEntryTime)
                    ? requestedEntryTime
                    : (requestedEntryTime && [...times].reverse().find((t) => t <= requestedEntryTime)) || times[0];

            const chainByStrike = new Map((chain.rows || []).map((r) => [Number(r.strike), r]));
            const legBars = await Promise.all(
                legs.map(async (leg) => {
                    const strike = Number(leg.strike);
                    const right = leg.type === "CE" ? "CE" : "PE";
                    const bars = await mcxOptionChainService
                        .getMcxContractBars({ underlying: symbol, expiry, strike, right }, true)
                        .catch(() => []);
                    const dayBars = bars.filter((b) => b.day === date).sort((a, b) => a.t - b.t);
                    const byTime = new Map(dayBars.map((b) => [mcxBarTime(b), b]));
                    const snapRow = chainByStrike.get(strike);
                    const snapLtp = snapRow ? Number(right === "CE" ? snapRow.ce?.ltp : snapRow.pe?.ltp) : null;
                    return { byTime, snapLtp: Number.isFinite(snapLtp) && snapLtp > 0 ? snapLtp : null };
                })
            );

            const lastKnown = legBars.map((lb) => {
                let first = null;
                for (const t of times) {
                    const b = lb.byTime.get(t);
                    if (b?.c != null) {
                        first = b.c;
                        break;
                    }
                }
                return first ?? lb.snapLtp;
            });

            const legsWithEntry = legs.map((leg, i) => {
                const strike = Number(leg.strike);
                const qty = Math.max(1, Number(leg.qty) || 1);
                let entryPrice = null;
                for (const t of times) {
                    if (t > entryTime) break;
                    const b = legBars[i].byTime.get(t);
                    if (b?.c != null) entryPrice = b.c;
                }
                if (entryPrice == null) entryPrice = lastKnown[i];
                return {
                    strike,
                    type: leg.type,
                    action: leg.action,
                    qty,
                    entryPrice,
                    slPercent: leg.slPercent != null ? Number(leg.slPercent) : null,
                    tgPercent: leg.tgPercent != null ? Number(leg.tgPercent) : null,
                    exitTime: null,
                    exitReason: null,
                    exitPrice: null,
                };
            });

            const runningPrices = [...lastKnown];
            const series = times.map((t) => {
                const spot = spotByTime.get(t) ?? null;
                if (t < entryTime) return { time: t, spot, pnl: null, volume: null, oi: null };
                let pnl = 0;
                let volume = 0;
                let anyMissing = false;
                legsWithEntry.forEach((leg, i) => {
                    const b = legBars[i].byTime.get(t);
                    if (b?.c != null) {
                        runningPrices[i] = b.c;
                        volume += Number(b.v || 0);
                    }
                    const price = runningPrices[i];
                    if (price == null || leg.entryPrice == null) {
                        anyMissing = true;
                        return;
                    }
                    const diff = leg.action === "buy" ? price - leg.entryPrice : leg.entryPrice - price;
                    pnl += diff * leg.qty * lotSize;
                });
                if (anyMissing) return { time: t, spot, pnl: null, volume: null, oi: null };
                return { time: t, spot, pnl: Number(pnl.toFixed(2)), volume, oi: 0 };
            });

            return res.json({ symbol, isMcx: true, date, expiry, entryTime, lotSize, legs: legsWithEntry, series });
        }

        const strikes = [...new Set(legs.map((l) => Number(l.strike)))];

        // Real lot size AS OF `date` (see getChainAtTime above) — every leg's
        // `qty` is a LOT count (same convention as payoff.js's
        // legMultiplier), so the pnl series below must scale by lotSize, not
        // just qty, or every P&L figure is wrong by a factor of the real lot
        // size (e.g. NIFTY's 75) — this was previously missing entirely (qty
        // used bare).
        let lotSize = null;
        try {
            lotSize = await lotSizeHistoryService.getLotSizeAsOf(symbol, date);
        } catch (err) {
            console.error("[simulator/replay] lot size lookup failed:", err.message);
        }
        const shareMultiplier = lotSize || 1;

        const [timeRows] = await historyStore.query(
            `SELECT DISTINCT trade_time FROM option_chain_history
             WHERE symbol = ? AND trade_date = ? AND expiry = ? ORDER BY trade_time ASC`,
            [symbol, date, expiry]
        );
        let times = timeRows.map((r) => r.trade_time);
        // Days only the market worker recorded: replay off the minute chain
        // rebuilt from its raw ticks (services/liveDayChain.js).
        let liveDay = null;
        let liveSpotMap = null;
        if (!times.length) {
            liveDay = await liveDayChain.liveDay(symbol, date, expiry).catch(() => null);
            if (liveDay?.times.length) {
                times = liveDay.times;
                liveSpotMap = await liveDayChain.liveSpot(symbol, date).catch(() => new Map());
            }
        }
        if (!times.length) return res.status(404).json({ error: `No stored option data for ${symbol} ${date} expiry ${expiry}` });
        // The leg's entry premium is whatever was on screen the moment the
        // user built it (client sends the chain-scrubbed time it was viewing,
        // same value legs' own `premium` field already came from) — NOT
        // always the day's opening snapshot. Using the wrong entry price here
        // was the cause of "P&L doesn't start at 0": a position built at, say,
        // 12:00 was priced against the 09:15 open, so the replay's P&L was
        // already nonzero drift by the time playback reached 12:00 instead of
        // reading 0 right at the real entry instant. Falls back to the day's
        // first snapshot only if no valid entryTime was supplied.
        const entryTime = requestedEntryTime && times.includes(requestedEntryTime) ? requestedEntryTime : times[0];

        let priceRows;
        if (liveDay) {
            const wanted = new Set(strikes);
            priceRows = [];
            for (const t of times) {
                for (const r of liveDay.byMinute.get(t) || []) if (wanted.has(r.strike)) priceRows.push({ ...r, trade_time: t });
            }
        } else {
            [priceRows] = await historyStore.query(
                `SELECT trade_time, strike, underlying_price, ce_ltp, pe_ltp, ce_volume, pe_volume, ce_oi, pe_oi FROM option_chain_history
                 WHERE symbol = ? AND trade_date = ? AND expiry = ? AND strike IN (?)
                 ORDER BY trade_time ASC`,
                [symbol, date, expiry, strikes]
            );
        }
        const byMinute = new Map(); // time -> Map<strike, {ce_ltp, pe_ltp}>
        const fallbackSpotByTime = new Map(); // time -> underlying_price stored on the row itself
        for (const r of priceRows) {
            if (!byMinute.has(r.trade_time)) byMinute.set(r.trade_time, new Map());
            byMinute.get(r.trade_time).set(Number(r.strike), r);
            if (r.underlying_price != null && !fallbackSpotByTime.has(r.trade_time)) {
                fallbackSpotByTime.set(r.trade_time, Number(r.underlying_price));
            }
        }

        const entryPrices = byMinute.get(entryTime);
        const legsWithEntry = legs.map((leg) => {
            const row = entryPrices?.get(Number(leg.strike));
            const entryPrice = row ? Number(leg.type === "CE" ? row.ce_ltp : row.pe_ltp) : null;
            const qty = Number(leg.qty) || 1;
            const slPercent = leg.slPercent != null && leg.slPercent !== "" ? Number(leg.slPercent) : null;
            const tgPercent = leg.tgPercent != null && leg.tgPercent !== "" ? Number(leg.tgPercent) : null;
            const legNotional = entryPrice != null ? Math.abs(entryPrice * qty * shareMultiplier) : null;
            const slAmount = slPercent && legNotional != null ? (slPercent / 100) * legNotional : null;
            const tgAmount = tgPercent && legNotional != null ? (tgPercent / 100) * legNotional : null;
            // Price-based SL/TG (the option's own premium, stockmojo-style) wins over the % form.
            const slPrice = leg.slPrice != null && leg.slPrice !== "" && Number(leg.slPrice) > 0 ? Number(leg.slPrice) : null;
            const tgPrice = leg.tgPrice != null && leg.tgPrice !== "" && Number(leg.tgPrice) > 0 ? Number(leg.tgPrice) : null;
            return { ...leg, strike: Number(leg.strike), qty, entryPrice, slPercent, tgPercent, slAmount, tgAmount, slPrice, tgPrice };
        });

        const [ohlcvRows] = await historyStore.query(
            `SELECT trade_time, close FROM ohlcv_data WHERE symbol = ? AND trade_date = ? ORDER BY trade_time ASC`,
            [symbol, date]
        );
        const spotByTime = liveSpotMap
            ? new Map(times.map((t) => [t, liveDayChain.spotAtOrBefore(liveSpotMap, t)]).filter(([, v]) => v != null))
            : new Map(ohlcvRows.map((r) => [r.trade_time, Number(r.close)]));

        // Real per-minute spot: the stored underlying_price is static all day.
        // Per minute, compute the put-call parity FORWARD at every expiry
        // (near-ATM strikes only) and fit F(T) = spot + carry·T — the
        // intercept is the spot (see utils/syntheticSpot.js). A ±600-point
        // window around the day's anchor keeps the near-ATM strikes it needs
        // even when the strategy's own legs are all far OTM.
        const [dayStored] = await historyStore.query(
            `SELECT underlying_price FROM option_chain_history
             WHERE symbol = ? AND trade_date = ? AND underlying_price IS NOT NULL LIMIT 1`,
            [symbol, date]
        );
        const anchorSpot = !liveDay && dayStored[0]?.underlying_price != null ? Number(dayStored[0].underlying_price) : null;
        const paritySpotByTime = new Map();
        if (anchorSpot != null) {
            const [wideRows] = await historyStore.query(
                `SELECT trade_time, expiry, strike, ce_ltp, pe_ltp FROM option_chain_history
                 WHERE symbol = ? AND trade_date = ?
                   AND strike BETWEEN ? AND ? AND ce_ltp > 0 AND pe_ltp > 0`,
                [symbol, date, anchorSpot - 600, anchorSpot + 600]
            );
            const byTimeExpiry = new Map(); // time -> Map<expiry, chainRows[]>
            for (const r of wideRows) {
                if (!byTimeExpiry.has(r.trade_time)) byTimeExpiry.set(r.trade_time, new Map());
                const em = byTimeExpiry.get(r.trade_time);
                if (!em.has(r.expiry)) em.set(r.expiry, []);
                em.get(r.expiry).push({ strike: Number(r.strike), ce: { ltp: Number(r.ce_ltp) }, pe: { ltp: Number(r.pe_ltp) } });
            }
            for (const [t, em] of byTimeExpiry) {
                const points = [];
                for (const [exp, chainRows] of em) {
                    const forward = parityForward(chainRows);
                    if (forward != null) points.push({ t: yearsBetween(date, exp, t), forward });
                }
                paritySpotByTime.set(t, spotFromForwardCurve(points));
            }
        }

        // Per-leg exit state, updated as the minute-by-minute walk below
        // progresses. Once a leg's SL/TG triggers, its P&L freezes at that
        // minute's value for every later minute — it no longer needs live
        // price data, so a later gap in that specific contract's rows can't
        // null out the whole point the way a still-open leg's missing price
        // still does (see anyMissing below).
        const legExit = legsWithEntry.map(() => ({ exited: false, exitTime: null, exitReason: null, exitPrice: null, frozenPnl: 0 }));

        // volume/oi are summed once per leg's own contract (not multiplied by
        // qty) — they're real market-wide activity on that strike, not scaled
        // to this position's size. A leg shared by two legs (e.g. same strike
        // bought and sold, rare but possible) would double-count; acceptable
        // for a "how active are the strikes in this strategy" chart, not a
        // precise per-position figure the way pnl is.
        const series = times.map((time) => {
            const priceByStrike = byMinute.get(time);
            const spot = spotByTime.get(time) ?? paritySpotByTime.get(time) ?? fallbackSpotByTime.get(time) ?? null;

            // The position doesn't exist yet before its own entry instant —
            // show a gap rather than a fabricated pnl (same "gap, not a
            // guess" convention as a missing per-minute price below), so the
            // chart/scrubber honestly reads 0 exactly at entryTime and only
            // moves from there, instead of implying the position was already
            // open (and drifting) since the day's opening snapshot.
            if (time < entryTime) return { time, spot, pnl: null, volume: null, oi: null };

            let pnl = 0;
            let volume = 0;
            let oi = 0;
            let anyMissing = false;

            legsWithEntry.forEach((leg, i) => {
                const state = legExit[i];
                if (state.exited) {
                    pnl += state.frozenPnl;
                    return;
                }
                const row = priceByStrike?.get(leg.strike);
                const price = row ? Number(leg.type === "CE" ? row.ce_ltp : row.pe_ltp) : null;
                if (price == null || leg.entryPrice == null) {
                    anyMissing = true;
                    return;
                }
                const diff = leg.action === "buy" ? price - leg.entryPrice : leg.entryPrice - price;
                const legPnl = diff * leg.qty * shareMultiplier;
                const isSell = leg.action === "sell";
                // Price trigger: a short leg's SL is a price ABOVE entry, its
                // target BELOW; a long leg's the reverse. Exit fills at this
                // minute's real price (not the trigger level), like a market
                // square-off on the first minute that crosses it.
                const slByPrice = leg.slPrice != null && (isSell ? price >= leg.slPrice : price <= leg.slPrice);
                const tgByPrice = leg.tgPrice != null && (isSell ? price <= leg.tgPrice : price >= leg.tgPrice);
                if (time > entryTime && (slByPrice || (leg.slPrice == null && leg.slAmount != null && legPnl <= -leg.slAmount))) {
                    state.exited = true; state.exitTime = time; state.exitReason = "stop_loss"; state.exitPrice = price; state.frozenPnl = legPnl;
                } else if (time > entryTime && (tgByPrice || (leg.tgPrice == null && leg.tgAmount != null && legPnl >= leg.tgAmount))) {
                    state.exited = true; state.exitTime = time; state.exitReason = "target"; state.exitPrice = price; state.frozenPnl = legPnl;
                }
                pnl += legPnl;
                volume += (row ? Number(leg.type === "CE" ? row.ce_volume : row.pe_volume) : 0) || 0;
                oi += (row ? Number(leg.type === "CE" ? row.ce_oi : row.pe_oi) : 0) || 0;
            });

            if (anyMissing) return { time, spot, pnl: null, volume: null, oi: null };
            return {
                time,
                spot,
                pnl: Number(pnl.toFixed(2)),
                volume,
                oi,
            };
        });

        // Attach each leg's own SL/TG outcome (null/null if it had none
        // configured, or had one but never triggered — ran the full day) so
        // the frontend can show e.g. "Closed via SL @ 10:32" per leg.
        const legsWithExit = legsWithEntry.map((leg, i) => ({
            ...leg,
            exitTime: legExit[i].exited ? legExit[i].exitTime : null,
            exitReason: legExit[i].exited ? legExit[i].exitReason : null,
            exitPrice: legExit[i].exited ? legExit[i].exitPrice : null,
        }));

        res.json({ symbol, date, expiry, entryTime, lotSize, legs: legsWithExit, series });
    } catch (err) {
        console.error("[simulator/replay]", err);
        res.status(500).json({ error: err.message });
    }
}

/**
 * GET /api/simulator/candles/:symbol?date=YYYY-MM-DD
 * Real 1-minute OHLC candles for the underlying on one historical trading
 * day, straight from ohlcv_data (same table the replay endpoint already
 * reads spot closes from) — powers the Simulator's NIFTY Chart tab. Never
 * touches Angel One; timeframe aggregation (5m/15m/1h) is done client-side
 * from these 1m bars rather than adding query variants for each interval.
 */
async function getCandles(req, res) {
    try {
        const symbol = resolveSymbol(req, res);
        if (!symbol) return;
        const { date } = req.query;
        if (!date) return res.status(400).json({ error: "date is required (see /api/simulator/dates/:symbol)" });

        if (mcxOptionChainService.isMcxSymbol(symbol)) {
            const { bars } = await getMcxBarsForDate(symbol, date);
            if (!bars.length) {
                return res.status(404).json({ error: `No MCX candle data for ${symbol} on ${date}` });
            }
            const candles = bars.map((b) => ({
                time: mcxBarTime(b),
                open: Number(b.o),
                high: Number(b.h),
                low: Number(b.l),
                close: Number(b.c),
                volume: b.v != null ? Number(b.v) : null,
            }));
            return res.json({ symbol, date, isMcx: true, candles });
        }

        const [rows] = await historyStore.query(
            `SELECT trade_time, open, high, low, close, volume FROM ohlcv_data
             WHERE symbol = ? AND trade_date = ? ORDER BY trade_time ASC`,
            [symbol, date]
        );
        if (!rows.length) {
            return res.status(404).json({ error: `No stored candle data for ${symbol} on ${date}` });
        }
        const candles = rows
            .filter((r) => r.open != null && r.high != null && r.low != null && r.close != null)
            .map((r) => ({
                time: r.trade_time,
                open: Number(r.open),
                high: Number(r.high),
                low: Number(r.low),
                close: Number(r.close),
                volume: r.volume != null ? Number(r.volume) : null,
            }));
        res.json({ symbol, date, candles });
    } catch (err) {
        console.error("[simulator/candles]", err);
        res.status(500).json({ error: err.message });
    }
}

module.exports = { listDates, getChainAtTime, replay, getCandles, getFuturesList, getHolidays, warmDatesCache, invalidateDatesCache };
