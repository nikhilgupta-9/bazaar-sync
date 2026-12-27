// services/rrgService.js — REAL Relative Rotation Graph (RRG) data.
//
// Replaces what client/src/utils/rrgData.js's buildRrgSnapshot used to do:
// that function generated every trajectory from a seeded random-number
// generator shaped into smooth orbital curves (buildStockTrajectory /
// buildCalibratedHistory) — it never touched real prices. This service
// computes RS-Ratio / RS-Momentum from real daily closes fetched via
// Upstox's historical-candle API (services/upstoxHistorical.js, already
// used elsewhere in this codebase for real backfills).
//
// Formula: the standard "double rolling z-score" JdK RRG approximation used
// by most open RRG implementations (not Bloomberg's exact proprietary one,
// which isn't published) — labelled honestly as an approximation, same
// convention as this project's Sharpe ratio / POP / margin notes elsewhere:
//   priceRel[t]  = 100 * sectorClose[t] / benchmarkClose[t]
//   rsRatio[t]   = 100 + zscore(priceRel, window)
//   rsMomentum[t]= 100 + zscore(rsRatio, window)
//
// A symbol with no confirmed Upstox instrument key (see resolveInstrumentKey)
// is left OUT of the response entirely rather than given a fabricated
// trajectory — the frontend must show "no live data yet" for it, never a
// fake line.

const upstoxHistorical = require("./upstoxHistorical");
const { SECTOR_INDEX_KEYS } = require("./upstoxQuoteService");

// Broad/benchmark indices this app treats as "primary" (not drawn from
// SECTOR_INDEX_KEYS). MIDCAP-INDEX uses the closest confirmed real key
// (NIFTY MID SELECT) — NOT necessarily identical to "Nifty Midcap 100/150"
// the old synthetic UI implied; flagged here, not silently assumed correct.
const BROAD_KEYS = {
    "NIFTY-INDEX": "NSE_INDEX|Nifty 50",
    "NIFTY 500-INDEX": "NSE_INDEX|Nifty 500",
    "BANKNIFTY-INDEX": "NSE_INDEX|Nifty Bank",
    "FINNIFTY-INDEX": "NSE_INDEX|Nifty Fin Service",
    "SENSEX-INDEX": "BSE_INDEX|SENSEX",
    "MIDCAP-INDEX": "NSE_INDEX|NIFTY MIDCAP 100",
};

const SECTOR_KEY_BY_INDEX_NAME = {
    "AUTO-INDEX": "NIFTY AUTO",
    "IT-INDEX": "NIFTY IT",
    "FMCG-INDEX": "NIFTY FMCG",
    "PHARMA-INDEX": "NIFTY PHARMA",
    "METAL-INDEX": "NIFTY METAL",
    "REALTY-INDEX": "NIFTY REALTY",
    "ENERGY-INDEX": "NIFTY ENERGY",
    "OIL & GAS-INDEX": "NIFTY OIL & GAS",
    "INFRA-INDEX": "NIFTY INFRA",
    "COMMODITIES-INDEX": "NIFTY COMMODITIES",
    "CONSUMPTION-INDEX": "NIFTY CONSUMPTION",
    "CHEMICALS-INDEX": "NIFTY CHEMICALS",
    "DEFENCE-INDEX": "NIFTY DEFENCE",
    "CAPITAL MRKT-INDEX": "NIFTY CAPITAL MRKT",
    "SERVICES-INDEX": "NIFTY SERVICES",
    "MEDIA-INDEX": "NIFTY MEDIA",
    "PSU BANK-INDEX": "NIFTY PSU BANK",
    "PVT BANK-INDEX": "NIFTY PVT BANK",
    "HEALTHCARE-INDEX": "NIFTY HEALTHCARE",
    "CONSR DURBL-INDEX": "NIFTY CONSR DURBL",
};

function resolveInstrumentKey(symbol) {
    if (BROAD_KEYS[symbol]) return BROAD_KEYS[symbol];
    const name = SECTOR_KEY_BY_INDEX_NAME[symbol];
    return (name && SECTOR_INDEX_KEYS[name]) || null;
}

function allKnownSymbols() {
    return [...Object.keys(BROAD_KEYS), ...Object.keys(SECTOR_KEY_BY_INDEX_NAME)];
}

const HISTORY_DAYS = 300; // calendar days of daily candles to pull
const CACHE_TTL_MS = 30 * 60 * 1000; // historical closes don't need to be live
const INTRADAY_DAYS = 4; // covers weekends/holidays while staying fast
const INTRADAY_CACHE_TTL_MS = 2 * 60 * 1000;
let cache = { closesBySymbol: null, at: 0 };
let inflightCloses = null;
let intradayCache = { barsBySymbol: null, at: 0 };
let inflightIntraday = null;

function toIsoDate(d) {
    return d.toISOString().slice(0, 10);
}

// Fast parallel Upstox V3 1-minute fetcher for all sector indices (avoids the
// 1200ms backfill gap so 1m/3m/5m RRG loads cleanly in ~1.5–2s and caches 2m).
async function fetchAllIntradayCloses() {
    if (intradayCache.barsBySymbol && Date.now() - intradayCache.at < INTRADAY_CACHE_TTL_MS) {
        return intradayCache.barsBySymbol;
    }
    if (inflightIntraday) return inflightIntraday;

    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token) return {};

    inflightIntraday = (async () => {
        const toDate = toIsoDate(new Date());
        const fromDate = toIsoDate(new Date(Date.now() - INTRADAY_DAYS * 24 * 60 * 60 * 1000));
        const base = process.env.UPSTOX_API_V3_BASE_URL || "https://api.upstox.com/v3";
        const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };

        const barsBySymbol = {};
        const queue = [...allKnownSymbols()];
        const workers = Array.from({ length: 6 }, async () => {
            while (queue.length) {
                const symbol = queue.shift();
                const key = resolveInstrumentKey(symbol);
                if (!key) continue;
                try {
                    const url = `${base}/historical-candle/${encodeURIComponent(key)}/minutes/1/${toDate}/${fromDate}`;
                    const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
                    if (!res.ok) continue;
                    const body = await res.json().catch(() => null);
                    const raw = body?.data?.candles;
                    if (!Array.isArray(raw) || !raw.length) continue;
                    barsBySymbol[symbol] = raw
                        .map(([ts, , , , close]) => {
                            const s = String(ts);
                            const date = s.slice(0, 10);
                            const time = s.slice(11, 16); // HH:MM IST
                            return { date, time, close: Number(close) };
                        })
                        .filter((c) => Number.isFinite(c.close) && c.close > 0 && c.time >= "09:15" && c.time <= "15:29")
                        .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
                } catch (err) {
                    console.error(`[rrgService] intraday failed for ${symbol} (${key}): ${err.message}`);
                }
            }
        });
        await Promise.all(workers);

        if (Object.keys(barsBySymbol).length > 0) {
            intradayCache = { barsBySymbol, at: Date.now() };
        }
        return barsBySymbol;
    })().finally(() => {
        inflightIntraday = null;
    });

    return inflightIntraday;
}

// Resamples 1-minute IST bars into 1m/3m/5m buckets anchored at 09:15 IST,
// keeping the latest close inside each bucket and capping to recent periods for crisp plotting.
function resampleIntraday(bars, stepMin = 1, maxPeriods = 96) {
    if (!Array.isArray(bars) || !bars.length) return [];
    const byBucket = new Map();
    for (const c of bars) {
        const [hh, mm] = c.time.split(":").map(Number);
        const minsFromOpen = Math.max(0, hh * 60 + mm - (9 * 60 + 15));
        const bucketMins = 9 * 60 + 15 + Math.floor(minsFromOpen / stepMin) * stepMin;
        const bh = String(Math.floor(bucketMins / 60)).padStart(2, "0");
        const bm = String(bucketMins % 60).padStart(2, "0");
        const key = `${c.date} ${bh}:${bm}`;
        byBucket.set(key, { date: key, close: c.close });
    }
    const sorted = [...byBucket.values()].sort((a, b) => a.date.localeCompare(b.date));
    return sorted.length > maxPeriods ? sorted.slice(-maxPeriods) : sorted;
}

// Gentle EMA smoothing pass to turn jagged raw z-scores into smooth RRG trajectories
// while preserving real relative trend direction and turning points.
function emaSmooth(values, span = 3) {
    if (!span || span <= 1) return values;
    const k = 2 / (span + 1);
    const out = new Array(values.length).fill(null);
    let prev = null;
    for (let i = 0; i < values.length; i++) {
        const v = values[i];
        if (v == null || !Number.isFinite(v)) {
            out[i] = null;
            prev = null;
            continue;
        }
        prev = prev == null ? v : v * k + prev * (1 - k);
        out[i] = prev;
    }
    return out;
}

async function fetchAllCloses() {
    if (cache.closesBySymbol && Date.now() - cache.at < CACHE_TTL_MS) {
        return cache.closesBySymbol;
    }
    if (inflightCloses) return inflightCloses;

    inflightCloses = (async () => {
        const toDate = toIsoDate(new Date());
        const fromDate = toIsoDate(new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000));

        const closesBySymbol = {};
        const queue = [...allKnownSymbols()];
        const workers = Array.from({ length: 6 }, async () => {
            while (queue.length) {
                const symbol = queue.shift();
                const key = resolveInstrumentKey(symbol);
                if (!key) continue;
                try {
                    const candles = await upstoxHistorical.getCandles(key, { interval: "day", fromDate, toDate });
                    closesBySymbol[symbol] = candles
                        .filter((c) => Number.isFinite(c.close) && c.close > 0)
                        .map((c) => ({ date: c.date, close: c.close }));
                } catch (err) {
                    console.error(`[rrgService] getCandles failed for ${symbol} (${key}): ${err.message}`);
                }
            }
        });
        await Promise.all(workers);

        cache = { closesBySymbol, at: Date.now() };
        return closesBySymbol;
    })().finally(() => {
        inflightCloses = null;
    });

    return inflightCloses;
}

// Resamples daily closes to one point per ISO week (Monday-keyed), keeping
// the latest trading day's close within each week.
function resampleWeekly(dailyCloses) {
    const byWeek = new Map();
    for (const c of dailyCloses) {
        const d = new Date(`${c.date}T00:00:00Z`);
        const weekdayMon0 = (d.getUTCDay() + 6) % 7;
        const monday = new Date(d);
        monday.setUTCDate(d.getUTCDate() - weekdayMon0);
        const weekKey = toIsoDate(monday);
        const existing = byWeek.get(weekKey);
        if (!existing || c.date > existing.date) byWeek.set(weekKey, c);
    }
    return [...byWeek.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// Rolling z-score: null for any window that doesn't have `window` consecutive
// non-null values, or whose std-dev is 0 (flat/no-volatility window).
function rollingZScore(values, window) {
    const out = new Array(values.length).fill(null);
    for (let i = window - 1; i < values.length; i++) {
        const slice = values.slice(i - window + 1, i + 1);
        if (slice.some((v) => v == null || !Number.isFinite(v))) continue;
        const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
        const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length;
        const std = Math.sqrt(variance);
        if (!(std > 0)) continue;
        out[i] = 100 + (values[i] - mean) / std;
    }
    return out;
}

/**
 * Builds a real RRG snapshot: { periods, symbols: { [sym]: { rs_ratio, rs_momentum } } }.
 * `periods` is the benchmark's own real trading-date axis; every included
 * symbol's arrays are the SAME length, aligned to it (null where that
 * symbol has no data for a given date instead of guessing one).
 */
async function buildRealRrgSnapshot({ timeframe = "weekly", benchmark = "NIFTY-INDEX" } = {}) {
    const tf = ["1m", "3m", "5m", "daily", "weekly"].includes(timeframe) ? timeframe : "weekly";
    const isIntraday = tf === "1m" || tf === "3m" || tf === "5m";
    const stepMin = tf === "5m" ? 5 : tf === "3m" ? 3 : 1;

    const closesBySymbol = isIntraday ? await fetchAllIntradayCloses() : await fetchAllCloses();
    const benchmarkRaw = closesBySymbol[benchmark];
    const minLen = isIntraday ? 18 : 20;
    if (!benchmarkRaw || benchmarkRaw.length < minLen) {
        return { mode: "sectors", timeframe: tf, periods: [], symbols: {}, benchmark, unavailable: allKnownSymbols() };
    }

    const window = isIntraday ? 10 : tf === "weekly" ? 8 : 12;
    const smoothSpan = isIntraday ? 4 : 3;
    const resample = isIntraday
        ? (arr) => resampleIntraday(arr, stepMin, 96)
        : tf === "weekly"
          ? resampleWeekly
          : (arr) => arr;

    const benchSeries = resample(benchmarkRaw);
    const benchMap = new Map(benchSeries.map((c) => [c.date, c.close]));
    const periods = benchSeries.map((c) => c.date);

    const symbols = {};
    const unavailable = [];

    for (const sym of allKnownSymbols()) {
        if (sym === benchmark || sym === "NIFTY 500-INDEX") continue;
        const rawSeries = closesBySymbol[sym];
        if (!rawSeries || rawSeries.length < minLen) {
            unavailable.push(sym);
            continue;
        }

        const series = resample(rawSeries);
        const seriesMap = new Map(series.map((c) => [c.date, c.close]));

        // Project onto the benchmark's period axis; a slot either symbol
        // lacks becomes null (not fabricated).
        const priceRel = periods.map((date) => {
            const b = benchMap.get(date);
            const s = seriesMap.get(date);
            return b && s ? 100 * (s / b) : null;
        });

        const rsRatio = emaSmooth(rollingZScore(priceRel, window), smoothSpan);
        const rsMomentum = emaSmooth(rollingZScore(rsRatio, window), smoothSpan);

        const hasAnyReal = rsRatio.some((v) => v != null);
        if (!hasAnyReal) {
            unavailable.push(sym);
            continue;
        }

        symbols[sym] = {
            rs_ratio: rsRatio.map((v) => (v == null ? null : Number(v.toFixed(4)))),
            rs_momentum: rsMomentum.map((v) => (v == null ? null : Number(v.toFixed(4)))),
        };
    }

    for (const sym of allKnownSymbols()) {
        if (sym !== benchmark && sym !== "NIFTY 500-INDEX" && !symbols[sym] && !unavailable.includes(sym)) {
            unavailable.push(sym);
        }
    }

    const updatedAt = isIntraday ? intradayCache.at : cache.at;
    return { mode: "sectors", timeframe: tf, periods, symbols, benchmark, unavailable, maxts: updatedAt || Date.now() };
}

module.exports = {
    buildRealRrgSnapshot,
    resolveInstrumentKey,
    allKnownSymbols,
};
