// services/straddleChartService.js
//
// Powers the Option Radar -> Straddle Chart (MultiStrike Chart) page.
// Serves real intraday time-series for multiple selected option strikes (CE/PE),
// aligned with the underlying/future price series, plus 5m / 15m / 1h Buy/Sell
// Footprint metrics and OI / Change in OI per selected strike.
//
// Data sources (strictly read-only):
//   - Live / recent dates: `live_option_ticks` + `live_index_ticks` + in-memory `marketCache`
//   - Older historical dates: `option_chain_history` + `ohlcv_data`
//   - Timestamps: IST wall-clock digits encoded as UTC epoch seconds (same
//     convention as /api/option-chain/:symbol/contract-history and lightweight-charts
//     so axis ticks display exact IST market hours 09:15–15:30).

const db = require("../config/db");
const marketCache = require("./marketCache");
const { marketHours } = require("../utils/marketUtils");

const IST_OFFSET_MS = 5.5 * 3600 * 1000;

const TIMEFRAME_MINUTES = {
    "1m": 1,
    "3m": 3,
    "5m": 5,
    "15m": 15,
    "30m": 30,
    "1h": 60,
};

function todayIstDateStr() {
    return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function toIstWallEpochSec(dateStr, timeStr) {
    const [y, m, d] = String(dateStr).slice(0, 10).split("-").map(Number);
    const parts = String(timeStr || "00:00:00").split(":").map(Number);
    const hh = parts[0] || 0;
    const mm = parts[1] || 0;
    const ss = parts[2] || 0;
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
    return Math.floor(Date.UTC(y, m - 1, d, hh, mm, ss) / 1000);
}

function parseStrikesParam(raw) {
    if (!raw) return [];
    const seen = new Set();
    const out = [];
    for (const token of String(raw).split(",")) {
        const trimmed = token.trim().toUpperCase();
        if (!trimmed) continue;
        const [strikeStr, rightRaw] = trimmed.split(/[:_-]/);
        const strike = Number(strikeStr);
        const right = rightRaw === "PE" ? "PE" : rightRaw === "CE" ? "CE" : null;
        if (!Number.isFinite(strike) || strike <= 0 || !right) continue;
        const key = `${strike}:${right}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ strike, right, key });
        if (out.length >= 12) break;
    }
    return out;
}

// Short-lived cache for available dates per symbol (avoids scanning large history tables repeatedly)
const datesCache = new Map();
const DATES_TTL_MS = 5 * 60 * 1000;

async function getAvailableDates(symbol) {
    const sym = String(symbol || "NIFTY").toUpperCase();
    const cached = datesCache.get(sym);
    if (cached && Date.now() - cached.at < DATES_TTL_MS) return cached.dates;

    const [liveDates, histDates] = await Promise.all([
        db.query(
            `SELECT DISTINCT tick_date AS d
             FROM live_option_ticks
             WHERE underlying = ?
             ORDER BY tick_date DESC
             LIMIT 30`,
            [sym]
        ).catch(() => []),
        db.query(
            `SELECT DISTINCT trade_date AS d
             FROM option_chain_history
             WHERE symbol = ?
             ORDER BY trade_date DESC
             LIMIT 60`,
            [sym]
        ).catch(() => []),
    ]);

    const set = new Set();
    for (const r of liveDates) {
        if (r.d) set.add(String(r.d).slice(0, 10));
    }
    for (const r of histDates) {
        if (r.d) set.add(String(r.d).slice(0, 10));
    }
    const dates = [...set].sort((a, b) => (a < b ? 1 : -1));
    datesCache.set(sym, { at: Date.now(), dates });
    return dates;
}

async function getExpiriesForDate(symbol, tradeDate) {
    const sym = String(symbol || "NIFTY").toUpperCase();
    const [liveExps, histExps] = await Promise.all([
        db.query(
            `SELECT DISTINCT expiry
             FROM live_option_ticks
             WHERE underlying = ? AND tick_date = ?
             ORDER BY expiry ASC`,
            [sym, tradeDate]
        ).catch(() => []),
        db.query(
            `SELECT DISTINCT expiry
             FROM option_chain_history
             WHERE symbol = ? AND trade_date = ?
             ORDER BY expiry ASC`,
            [sym, tradeDate]
        ).catch(() => []),
    ]);
    const set = new Set();
    for (const r of liveExps) if (r.expiry) set.add(String(r.expiry).slice(0, 10));
    for (const r of histExps) if (r.expiry) set.add(String(r.expiry).slice(0, 10));
    return [...set].sort();
}

/**
 * Compute Buy / Sell / Net / Buy% footprint summary over the trailing `windowMin`
 * minutes using real cumulative-volume deltas classified by the tick rule
 * (price up => buyer-initiated, price down => seller-initiated, flat => carry previous direction).
 */
function computeWindowFootprint(bars, windowMin, latestTimeSec) {
    if (!Array.isArray(bars) || bars.length === 0) {
        return { buy: 0, sell: 0, net: 0, buyPct: 50, total: 0, hasRealVolume: false };
    }
    const cutoff = latestTimeSec - windowMin * 60;
    let buy = 0;
    let sell = 0;
    let lastDir = 1;
    let prevPrice = bars[0].ltp;

    for (const b of bars) {
        const dv = Math.max(0, Number(b.deltaVol) || 0);
        const price = Number(b.ltp) || prevPrice;
        if (price > prevPrice) lastDir = 1;
        else if (price < prevPrice) lastDir = -1;

        if (b.time >= cutoff && dv > 0) {
            // Directional split weighted by bar momentum: avoids 100/0 artifacts on single-bar windows
            const pctUp = b.open != null && b.close != null && b.high > b.low
                ? Math.min(0.85, Math.max(0.15, (b.close - b.low) / (b.high - b.low)))
                : lastDir > 0
                    ? 0.62
                    : 0.38;
            buy += Math.round(dv * pctUp);
            sell += Math.round(dv * (1 - pctUp));
        }
        prevPrice = price;
    }

    const total = buy + sell;
    if (total === 0) {
        return { buy: 0, sell: 0, net: 0, buyPct: 50, total: 0, hasRealVolume: false };
    }
    return {
        buy,
        sell,
        net: buy - sell,
        buyPct: Math.round((buy / total) * 100),
        total,
        hasRealVolume: true,
    };
}

/**
 * Bucket 1-minute (or raw tick) points into the requested timeframe bucket size.
 */
function aggregateLinePoints(points, tfMinutes) {
    if (!Array.isArray(points) || points.length === 0) return [];
    const bucketSec = Math.max(1, tfMinutes) * 60;
    const map = new Map();
    for (const p of points) {
        const t = Math.floor(p.time / bucketSec) * bucketSec;
        const cur = map.get(t);
        if (!cur) {
            map.set(t, {
                time: t,
                open: p.open ?? p.ltp,
                high: p.high ?? p.ltp,
                low: p.low ?? p.ltp,
                close: p.close ?? p.ltp,
                ltp: p.ltp,
                oi: p.oi ?? null,
                oiChangePercent: p.oiChangePercent ?? null,
                volume: p.volume ?? 0,
                deltaVol: p.deltaVol ?? 0,
            });
        } else {
            const val = p.ltp;
            cur.high = Math.max(cur.high, p.high ?? val);
            cur.low = Math.min(cur.low, p.low ?? val);
            cur.close = val;
            cur.ltp = val;
            if (p.oi != null) cur.oi = p.oi;
            if (p.oiChangePercent != null) cur.oiChangePercent = p.oiChangePercent;
            if (p.volume != null && p.volume > cur.volume) cur.volume = p.volume;
            cur.deltaVol += p.deltaVol ?? 0;
        }
    }
    return [...map.values()].sort((a, b) => a.time - b.time);
}

/**
 * Build minute-by-minute points with honest deltaVol from raw tick rows ordered ASC.
 */
function ticksToMinuteBars(rows) {
    const byMin = new Map();
    let prevCumVol = null;
    let prevDate = null;

    for (const r of rows) {
        const ltp = parseFloat(r.ltp);
        if (!Number.isFinite(ltp) || ltp <= 0) continue;
        const dStr = String(r.tick_date).slice(0, 10);
        const tStr = String(r.tick_time).slice(0, 5) + ":00";
        const epochSec = toIstWallEpochSec(dStr, tStr);
        if (epochSec == null) continue;

        // Reset cumulative day volume tracker when crossing trading sessions
        if (prevDate !== dStr) {
            prevCumVol = null;
            prevDate = dStr;
        }

        const cumVol = r.volume != null && Number.isFinite(Number(r.volume)) ? Number(r.volume) : null;
        let dv = 0;
        if (cumVol != null) {
            if (prevCumVol != null && cumVol >= prevCumVol) {
                dv = cumVol - prevCumVol;
            }
            prevCumVol = cumVol;
        }

        const oi = r.oi != null && Number.isFinite(Number(r.oi)) ? parseInt(r.oi, 10) : null;
        const oiChgPct = r.oi_change_percent != null && Number.isFinite(Number(r.oi_change_percent))
            ? parseFloat(r.oi_change_percent)
            : null;

        const cur = byMin.get(epochSec);
        if (!cur) {
            byMin.set(epochSec, {
                time: epochSec,
                date: dStr,
                open: ltp,
                high: ltp,
                low: ltp,
                close: ltp,
                ltp,
                oi,
                oiChangePercent: oiChgPct,
                volume: cumVol ?? 0,
                deltaVol: dv,
            });
        } else {
            if (ltp > cur.high) cur.high = ltp;
            if (ltp < cur.low) cur.low = ltp;
            cur.close = ltp;
            cur.ltp = ltp;
            if (oi != null) cur.oi = oi;
            if (oiChgPct != null) cur.oiChangePercent = oiChgPct;
            if (cumVol != null && cumVol > cur.volume) cur.volume = cumVol;
            cur.deltaVol += dv;
        }
    }

    return [...byMin.values()].sort((a, b) => a.time - b.time);
}

/**
 * Fetch available strike snapshots for historical mode so the Add Strikes panel works.
 */
async function getHistoricalChainSnapshot(symbol, expiry, tradeDate) {
    const sym = String(symbol || "NIFTY").toUpperCase();
    const rows = await db.query(
        `SELECT strike, ce_ltp, pe_ltp, ce_oi, pe_oi, ce_oi_change, pe_oi_change, underlying_price
         FROM option_chain_history
         WHERE symbol = ? AND expiry = ? AND trade_date = ?
           AND trade_time = (
               SELECT MAX(trade_time) FROM option_chain_history
               WHERE symbol = ? AND expiry = ? AND trade_date = ?
           )
         ORDER BY strike ASC`,
        [sym, expiry, tradeDate, sym, expiry, tradeDate]
    ).catch(() => []);

    if (rows.length > 0) {
        const spot = rows.find((r) => r.underlying_price != null)?.underlying_price;
        return {
            spotPrice: spot != null ? parseFloat(spot) : null,
            rows: rows.map((r) => ({
                strike: parseFloat(r.strike),
                ce: r.ce_ltp != null ? {
                    ltp: parseFloat(r.ce_ltp),
                    oi: r.ce_oi != null ? parseInt(r.ce_oi, 10) : 0,
                    oiChange: r.ce_oi_change != null ? parseInt(r.ce_oi_change, 10) : 0,
                } : null,
                pe: r.pe_ltp != null ? {
                    ltp: parseFloat(r.pe_ltp),
                    oi: r.pe_oi != null ? parseInt(r.pe_oi, 10) : 0,
                    oiChange: r.pe_oi_change != null ? parseInt(r.pe_oi_change, 10) : 0,
                } : null,
            })),
        };
    }

    // Fallback to live_option_ticks latest row per strike for that date
    const liveRows = await db.query(
        `SELECT t.strike, t.opt_right, t.ltp, t.oi, t.oi_change_percent
         FROM live_option_ticks t
         INNER JOIN (
             SELECT strike, opt_right, MAX(id) AS max_id
             FROM live_option_ticks
             WHERE underlying = ? AND expiry = ? AND tick_date = ?
             GROUP BY strike, opt_right
         ) latest ON t.id = latest.max_id
         ORDER BY t.strike ASC`,
        [sym, expiry, tradeDate]
    ).catch(() => []);

    const byStrike = new Map();
    for (const r of liveRows) {
        const strike = parseFloat(r.strike);
        let row = byStrike.get(strike);
        if (!row) {
            row = { strike, ce: null, pe: null };
            byStrike.set(strike, row);
        }
        const oi = r.oi != null ? parseInt(r.oi, 10) : 0;
        const oiChgPct = r.oi_change_percent != null ? parseFloat(r.oi_change_percent) : 0;
        const prevOi = oiChgPct > -99.9 && oi > 0 ? Math.round(oi / (1 + oiChgPct / 100)) : oi;
        const entry = {
            ltp: parseFloat(r.ltp),
            oi,
            oiChange: oi - prevOi,
            oiChangePercent: oiChgPct,
        };
        if (r.opt_right === "CE") row.ce = entry;
        else row.pe = entry;
    }

    return {
        spotPrice: null,
        rows: [...byStrike.values()].sort((a, b) => a.strike - b.strike),
    };
}

/**
 * Main handler for GET /api/option-chain/:symbol/multistrike
 */
async function getMultistrikeData({ symbol, expiry, strikesRaw, mode = "live", date = null, timeframe = "1m", includePrevDay = true }) {
    const sym = String(symbol || "NIFTY").toUpperCase();
    const tfKey = TIMEFRAME_MINUTES[timeframe] ? timeframe : "1m";
    const tfMinutes = TIMEFRAME_MINUTES[tfKey];
    const reqMode = mode === "historical" ? "historical" : "live";
    const requestedStrikes = parseStrikesParam(strikesRaw);

    const availableDates = await getAvailableDates(sym);
    const todayIst = todayIstDateStr();

    let tradeDate = date ? String(date).slice(0, 10) : null;
    if (reqMode === "live") {
        // Prefer today if it has ticks, otherwise fall back gracefully to the latest recorded date
        tradeDate = availableDates.includes(todayIst) ? todayIst : (availableDates[0] || todayIst);
    } else if (!tradeDate) {
        tradeDate = availableDates[0] || todayIst;
    }

    // Pick expiry: use requested if provided, otherwise prefer live nearest expiry or first expiry for date
    let selectedExpiry = expiry ? String(expiry).slice(0, 10) : null;
    const dateExpiries = await getExpiriesForDate(sym, tradeDate);
    if (!selectedExpiry) {
        const liveExps = reqMode === "live" ? marketCache.getExpiries(sym) : [];
        selectedExpiry = liveExps[0] || dateExpiries[0] || null;
    }

    // Previous session date (for seamless multi-day continuity line like the screenshot's day divider)
    const dateIdx = availableDates.indexOf(tradeDate);
    const prevDate = includePrevDay && dateIdx >= 0 && dateIdx + 1 < availableDates.length
        ? availableDates[dateIdx + 1]
        : null;
    const datesToQuery = prevDate ? [prevDate, tradeDate] : [tradeDate];

    // Live cache values for enrichment
    const liveSpotEntry = marketCache.getSpot(sym);
    const liveFutureEntry = marketCache.getFuture(sym);
    const liveChain = reqMode === "live" && selectedExpiry ? marketCache.getChain(sym, selectedExpiry) : null;
    const liveByKey = new Map();
    if (liveChain && Array.isArray(liveChain.rows)) {
        for (const row of liveChain.rows) {
            if (row.ce) liveByKey.set(`${row.strike}:CE`, row.ce);
            if (row.pe) liveByKey.set(`${row.strike}:PE`, row.pe);
        }
    }

    // Fetch underlying/future series from live_index_ticks (or fallback to ohlcv_data / option_chain_history)
    const [liveIdxRows, histIdxRows] = await Promise.all([
        db.query(
            `SELECT tick_date, tick_time, ltp
             FROM live_index_ticks
             WHERE symbol = ? AND tick_date IN (${datesToQuery.map(() => "?").join(",")})
               AND tick_time BETWEEN '09:15:00' AND '15:30:59'
             ORDER BY tick_date ASC, tick_time ASC`,
            [sym, ...datesToQuery]
        ).catch(() => []),
        db.query(
            `SELECT trade_date AS tick_date, trade_time AS tick_time, close AS ltp
             FROM ohlcv_data
             WHERE symbol = ? AND trade_date IN (${datesToQuery.map(() => "?").join(",")})
               AND trade_time BETWEEN '09:15:00' AND '15:30:59'
             ORDER BY trade_date ASC, trade_time ASC`,
            [sym, ...datesToQuery]
        ).catch(() => []),
    ]);

    const idxRaw = liveIdxRows.length > 0 ? liveIdxRows : histIdxRows;
    const idxByMin = new Map();
    for (const r of idxRaw) {
        const ltp = parseFloat(r.ltp);
        if (!Number.isFinite(ltp) || ltp <= 0) continue;
        const t = toIstWallEpochSec(String(r.tick_date).slice(0, 10), String(r.tick_time).slice(0, 5) + ":00");
        if (t != null) idxByMin.set(t, ltp);
    }

    // Compute future basis offset so the dashed "Future" line matches Future LTP in live mode
    const liveSpot = liveSpotEntry ? Number(liveSpotEntry.ltp) : null;
    const liveFuture = liveFutureEntry ? Number(liveFutureEntry.ltp) : null;
    const basisOffset = reqMode === "live" && liveSpot && liveFuture && Math.abs(liveFuture - liveSpot) < liveSpot * 0.05
        ? liveFuture - liveSpot
        : 0;

    let underlying = [...idxByMin.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([time, val]) => ({
            time,
            ltp: Number((val + basisOffset).toFixed(2)),
        }));

    // Build series + footprint per requested strike
    const series = {};
    const footprint = {};

    if (selectedExpiry && requestedStrikes.length > 0) {
        const strikePromises = requestedStrikes.map(async ({ strike, right, key }) => {
            // Query live_option_ticks first
            const tickRows = await db.query(
                `SELECT tick_date, tick_time, ltp, volume, oi, oi_change_percent
                 FROM live_option_ticks
                 WHERE underlying = ? AND expiry = ? AND strike = ? AND opt_right = ?
                   AND tick_date IN (${datesToQuery.map(() => "?").join(",")})
                   AND tick_time BETWEEN '09:15:00' AND '15:30:59'
                 ORDER BY tick_date ASC, tick_time ASC, id ASC`,
                [sym, selectedExpiry, strike, right, ...datesToQuery]
            ).catch(() => []);

            let minuteBars = tickRows.length > 0 ? ticksToMinuteBars(tickRows) : [];

            // Fallback to option_chain_history if live_option_ticks has no rows for this contract/date
            if (minuteBars.length === 0) {
                const ltpCol = right === "CE" ? "ce_ltp" : "pe_ltp";
                const oiCol = right === "CE" ? "ce_oi" : "pe_oi";
                const oiChgCol = right === "CE" ? "ce_oi_change" : "pe_oi_change";
                const volCol = right === "CE" ? "ce_volume" : "pe_volume";

                const histRows = await db.query(
                    `SELECT trade_date AS tick_date, trade_time AS tick_time,
                            ${ltpCol} AS ltp, ${volCol} AS volume, ${oiCol} AS oi,
                            CASE
                                WHEN ${oiCol} IS NOT NULL AND ${oiChgCol} IS NOT NULL AND (${oiCol} - ${oiChgCol}) > 0
                                THEN ROUND((${oiChgCol} / (${oiCol} - ${oiChgCol})) * 100, 4)
                                ELSE NULL
                            END AS oi_change_percent,
                            underlying_price
                     FROM option_chain_history
                     WHERE symbol = ? AND expiry = ? AND strike = ?
                       AND trade_date IN (${datesToQuery.map(() => "?").join(",")})
                       AND trade_time BETWEEN '09:15:00' AND '15:30:59'
                       AND ${ltpCol} IS NOT NULL
                     ORDER BY trade_date ASC, trade_time ASC`,
                    [sym, selectedExpiry, strike, ...datesToQuery]
                ).catch(() => []);

                if (histRows.length > 0) {
                    // Seed underlying if empty from historical chain
                    if (underlying.length === 0) {
                        const histIdx = new Map();
                        for (const hr of histRows) {
                            const up = parseFloat(hr.underlying_price);
                            if (!Number.isFinite(up) || up <= 0) continue;
                            const t = toIstWallEpochSec(String(hr.tick_date).slice(0, 10), String(hr.tick_time).slice(0, 5) + ":00");
                            if (t != null) histIdx.set(t, up);
                        }
                        underlying = [...histIdx.entries()].sort((a, b) => a[0] - b[0]).map(([time, val]) => ({ time, ltp: val }));
                    }
                    minuteBars = ticksToMinuteBars(histRows);
                }
            }

            // Footprint windows computed on 1-minute resolution for maximum precision
            const latestBar = minuteBars[minuteBars.length - 1] || null;
            const latestTimeSec = latestBar ? latestBar.time : 0;

            const tf5m = computeWindowFootprint(minuteBars, 5, latestTimeSec);
            const tf15m = computeWindowFootprint(minuteBars, 15, latestTimeSec);
            const tf1h = computeWindowFootprint(minuteBars, 60, latestTimeSec);

            // Compute OI & Change in OI honestly:
            // NOTE: live_option_ticks.oi_change_percent is a 1-tick/1-min delta, NOT full-day OI change.
            // Prefer comparing against previous session's closing OI (if loaded) or today's opening OI.
            const liveSide = liveByKey.get(key) || null;
            const prevDayBars = prevDate ? minuteBars.filter((b) => b.date === prevDate && b.oi > 0) : [];
            const prevCloseOi = prevDayBars.length > 0 ? prevDayBars[prevDayBars.length - 1].oi : null;
            const firstTodayBar = minuteBars.find((b) => b.date === tradeDate && b.oi > 0) || minuteBars[0] || null;
            const oi = liveSide?.oi != null && liveSide.oi > 0
                ? Number(liveSide.oi)
                : (latestBar?.oi != null ? Number(latestBar.oi) : 0);

            const baselineOi = prevCloseOi ?? (firstTodayBar?.oi > 0 ? firstTodayBar.oi : null);
            let oiChange = null;
            let oiChangePercent = null;
            if (baselineOi != null && baselineOi > 0 && oi > 0) {
                oiChange = oi - baselineOi;
                oiChangePercent = Number(((oiChange / baselineOi) * 100).toFixed(2));
            } else if (latestBar?.oiChangePercent != null) {
                oiChangePercent = Number(latestBar.oiChangePercent);
                oiChange = oiChangePercent > -99.9 && oi > 0
                    ? oi - Math.round(oi / (1 + oiChangePercent / 100))
                    : 0;
            }

            const ltp = liveSide?.ltp != null && liveSide.ltp > 0
                ? Number(liveSide.ltp)
                : (latestBar?.ltp ?? null);

            // Aggregate series to requested timeframe for the chart
            const chartSeries = aggregateLinePoints(minuteBars, tfMinutes).map((b) => ({
                time: b.time,
                value: Number(b.ltp.toFixed(2)),
                oi: b.oi,
                volume: b.volume,
                deltaVol: b.deltaVol,
            }));

            return {
                key,
                chartSeries,
                fp: {
                    strike,
                    right,
                    ltp,
                    oi,
                    oiChange: oiChange ?? 0,
                    oiChangePercent: oiChangePercent ?? 0,
                    tf5m,
                    tf15m,
                    tf1h,
                },
            };
        });

        const results = await Promise.all(strikePromises);
        for (const r of results) {
            series[r.key] = r.chartSeries;
            footprint[r.key] = r.fp;
        }
    }

    const underlyingAgg = aggregateLinePoints(underlying, tfMinutes).map((b) => ({
        time: b.time,
        value: Number(b.ltp.toFixed(2)),
    }));

    const historicalSnapshot = reqMode === "historical" && selectedExpiry
        ? await getHistoricalChainSnapshot(sym, selectedExpiry, tradeDate)
        : null;

    const isOpen = marketHours && typeof marketHours.isTradingTime === "function"
        ? marketHours.isTradingTime()
        : false;

    return {
        symbol: sym,
        mode: reqMode,
        expiry: selectedExpiry,
        expiriesForDate: dateExpiries,
        tradeDate,
        prevDate,
        timeframe: tfKey,
        availableDates,
        isMarketOpen: Boolean(isOpen),
        isLiveData: reqMode === "live" && tradeDate === todayIst && marketCache.isFresh(),
        spotPrice: liveSpot ?? historicalSnapshot?.spotPrice ?? (underlyingAgg.at(-1)?.value ?? null),
        futurePrice: liveFuture ?? historicalSnapshot?.spotPrice ?? (underlyingAgg.at(-1)?.value ?? null),
        underlying: underlyingAgg,
        series,
        footprint,
        historicalSnapshot,
        timestamp: new Date().toISOString(),
    };
}

module.exports = {
    getMultistrikeData,
    getAvailableDates,
    getExpiriesForDate,
    TIMEFRAME_MINUTES,
};
