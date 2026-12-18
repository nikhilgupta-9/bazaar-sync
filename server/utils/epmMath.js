// Pure quantitative helpers for Realized-Volatility Expected Premium Move (EPM).
//
// Core model:
//   1. Aggregate intraday & historical option LTP ticks into 5-minute OHLC candles
//      within the NSE cash/F&O session (09:15 - 15:30 IST = 375 mins = 75 bars/day).
//   2. Compute realized volatility sigma_5m as a rolling blend of intraday log-return
//      std-dev and prior historical trading-day within-session log-return std-dev
//      (avoiding overnight close-to-open jumps from inflating continuous vol).
//   3. Scale to remaining trading time until expiry 15:30 IST:
//        EPM = LTP * sigma_realized_day * sqrt(remaining_trading_days)
//      where sigma_realized_day = sigma_5m * sqrt(75) and
//      remaining_trading_days = remainingTradingMinutes / 375.
//      Note: sigma_annual * sqrt(remTradingDays / 252) yields the exact same EPM.
//   4. Construct symmetric bands [max(0.05, LTP - EPM), LTP + EPM].
//   5. Optional empirical calibration grouped by (moneynessBucket x dteBucket).

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const SESSION_OPEN_MIN = 9 * 60 + 15; // 555 (09:15 IST)
const SESSION_CLOSE_MIN = 15 * 60 + 30; // 930 (15:30 IST)
const TRADING_MINS_PER_DAY = SESSION_CLOSE_MIN - SESSION_OPEN_MIN; // 375 mins (6.25 hrs)
const BARS_PER_DAY = TRADING_MINS_PER_DAY / 5; // 75 five-minute bars
const TRADING_DAYS_PER_YEAR = 252;
const TICK_FLOOR = 0.05;

function parseYmd(dateStr) {
    if (!dateStr) return null;
    const clean = String(dateStr).slice(0, 10);
    const parts = clean.split("-").map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
    const [y, m, d] = parts;
    if (y < 1990 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    return { y, m, d, str: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` };
}

function parseHmsToMinutes(timeStr) {
    if (!timeStr) return null;
    const parts = String(timeStr).trim().split(":").map(Number);
    if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
    return parts[0] * 60 + parts[1];
}

function formatMinutesHHMM(totalMinutes) {
    const hh = Math.floor(totalMinutes / 60);
    const mm = totalMinutes % 60;
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function getIstParts(nowMs = Date.now()) {
    const ist = new Date(nowMs + IST_OFFSET_MS);
    const y = ist.getUTCFullYear();
    const m = ist.getUTCMonth() + 1;
    const d = ist.getUTCDate();
    const hh = ist.getUTCHours();
    const mm = ist.getUTCMinutes();
    const ss = ist.getUTCSeconds();
    return {
        dateStr: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
        minuteOfDay: hh * 60 + mm + ss / 60,
        dayOfWeek: ist.getUTCDay(), // 0 Sun .. 6 Sat
    };
}

function addDaysYmd(ymdStr, deltaDays) {
    const p = parseYmd(ymdStr);
    if (!p) return null;
    const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + deltaDays));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function dayOfWeekYmd(ymdStr) {
    const p = parseYmd(ymdStr);
    if (!p) return -1;
    return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
}

function isTradingDate(ymdStr, holidayMap = {}) {
    const dow = dayOfWeekYmd(ymdStr);
    if (dow === 0 || dow === 6) return false;
    if (holidayMap && holidayMap[ymdStr]) return false;
    return true;
}

/**
 * Compute remaining NSE trading time until expiryStr at 15:30 IST.
 * Returns minutes, hours, tradingDays (remaining_time_fraction relative to 1 trading day),
 * and annualizedFraction (remainingTradingDays / 252).
 */
function computeRemainingTradingTime({
    expiryStr,
    nowMs = Date.now(),
    holidayMap = {},
    minFloorMinutes = 5,
} = {}) {
    const exp = parseYmd(expiryStr);
    const ist = getIstParts(nowMs);
    if (!exp) {
        return {
            remainingTradingMinutes: TRADING_MINS_PER_DAY,
            remainingTradingHours: 6.25,
            remainingTradingDays: 1,
            remainingYearFraction: 1 / TRADING_DAYS_PER_YEAR,
            calendarDaysLeft: 1,
            isExpired: false,
        };
    }

    const todayP = parseYmd(ist.dateStr);
    const todayUtc = Date.UTC(todayP.y, todayP.m - 1, todayP.d);
    const expUtc = Date.UTC(exp.y, exp.m - 1, exp.d);
    const calendarDaysLeft = Math.max(0, Math.round((expUtc - todayUtc) / 86400000));

    if (ist.dateStr > exp.str) {
        return {
            remainingTradingMinutes: 0,
            remainingTradingHours: 0,
            remainingTradingDays: 0,
            remainingYearFraction: 0,
            calendarDaysLeft: 0,
            isExpired: true,
        };
    }

    let totalMins = 0;
    let cursor = ist.dateStr;
    // Safety cap at 400 calendar days to avoid runaway loops on far LEAPS
    for (let step = 0; step < 400 && cursor <= exp.str; step++) {
        if (isTradingDate(cursor, holidayMap)) {
            if (cursor === ist.dateStr) {
                if (ist.minuteOfDay < SESSION_CLOSE_MIN) {
                    const effectiveStart = Math.max(SESSION_OPEN_MIN, ist.minuteOfDay);
                    totalMins += SESSION_CLOSE_MIN - effectiveStart;
                }
            } else {
                totalMins += TRADING_MINS_PER_DAY;
            }
        }
        cursor = addDaysYmd(cursor, 1);
    }

    const isExpired = ist.dateStr === exp.str && ist.minuteOfDay >= SESSION_CLOSE_MIN;
    const clampedMins = isExpired ? 0 : Math.max(minFloorMinutes, totalMins);
    const remainingTradingHours = clampedMins / 60;
    const remainingTradingDays = clampedMins / TRADING_MINS_PER_DAY;
    const remainingYearFraction = remainingTradingDays / TRADING_DAYS_PER_YEAR;

    return {
        remainingTradingMinutes: Number(clampedMins.toFixed(2)),
        remainingTradingHours: Number(remainingTradingHours.toFixed(3)),
        remainingTradingDays: Number(remainingTradingDays.toFixed(4)),
        remainingYearFraction: Number(remainingYearFraction.toFixed(6)),
        calendarDaysLeft,
        isExpired,
    };
}

/**
 * Aggregate raw tick / 1-min rows into sorted 5-minute OHLC candles (09:15..15:30 IST).
 * Points outside market hours (e.g. 06:55 stale snapshot) are excluded from intraday volatility bars.
 */
function aggregateFiveMinCandles(points = []) {
    const sorted = [...points]
        .map((pt) => {
            const d = parseYmd(pt.date || pt.tick_date || pt.trade_date);
            const tStr = String(pt.time || pt.tick_time || pt.trade_time || "").slice(0, 8);
            const mins = parseHmsToMinutes(tStr);
            const ltp = Number(pt.ltp ?? pt.close);
            if (!d || mins == null || !Number.isFinite(ltp) || ltp <= 0) return null;
            if (mins < SESSION_OPEN_MIN || mins > SESSION_CLOSE_MIN) return null;
            return {
                date: d.str,
                time: tStr,
                mins,
                ltp,
                volume: pt.volume != null ? Number(pt.volume) : null,
                oi: pt.oi != null ? Number(pt.oi) : null,
                spot: pt.spot != null ? Number(pt.spot) : null,
            };
        })
        .filter(Boolean)
        .sort((a, b) => (a.date === b.date ? a.mins - b.mins : a.date.localeCompare(b.date)));

    const buckets = new Map();
    for (const pt of sorted) {
        const idx = Math.min(BARS_PER_DAY - 1, Math.floor((pt.mins - SESSION_OPEN_MIN) / 5));
        const bucketStartMin = SESSION_OPEN_MIN + idx * 5;
        const barTime = formatMinutesHHMM(bucketStartMin);
        const key = `${pt.date} ${barTime}`;

        let bar = buckets.get(key);
        if (!bar) {
            const parsed = parseYmd(pt.date);
            const hh = Math.floor(bucketStartMin / 60);
            const mm = bucketStartMin % 60;
            // Unix timestamp encoding IST wall-clock in UTC for unambiguous chart axis formatting
            const timeSec = Math.floor(Date.UTC(parsed.y, parsed.m - 1, parsed.d, hh, mm, 0) / 1000);
            bar = {
                key,
                date: pt.date,
                time: barTime,
                label: `${pt.date.slice(5)} ${barTime}`,
                timeSec,
                open: pt.ltp,
                high: pt.ltp,
                low: pt.ltp,
                close: pt.ltp,
                volume: pt.volume,
                oi: pt.oi,
                spot: pt.spot,
                tickCount: 1,
            };
            buckets.set(key, bar);
        } else {
            bar.high = Math.max(bar.high, pt.ltp);
            bar.low = Math.min(bar.low, pt.ltp);
            bar.close = pt.ltp;
            if (pt.volume != null) bar.volume = pt.volume;
            if (pt.oi != null) bar.oi = pt.oi;
            if (pt.spot != null) bar.spot = pt.spot;
            bar.tickCount += 1;
        }
    }

    return [...buckets.values()];
}

function sampleStdDev(values) {
    if (!values || values.length < 2) return null;
    const mean = values.reduce((s, v) => s + v, 0) / values.length;
    let sumSq = 0;
    for (const v of values) {
        const diff = v - mean;
        sumSq += diff * diff;
    }
    return Math.sqrt(sumSq / (values.length - 1));
}

/**
 * Compute log-return std dev within each session (no overnight gap contamination)
 * separated into latest session ("intraday") and prior sessions ("historical").
 */
function computeRealizedSigmaFromCandles(candles = [], { rollingWindow = 24, fallbackDailyVol = 0.25 } = {}) {
    if (!candles || candles.length < 3) {
        const sigDay = fallbackDailyVol;
        const sig5m = sigDay / Math.sqrt(BARS_PER_DAY);
        return {
            sigma5m: sig5m,
            sigmaDaily: sigDay,
            sigmaAnnualized: sigDay * Math.sqrt(TRADING_DAYS_PER_YEAR),
            sigmaIntradayDaily: null,
            sigmaHistoricalDaily: null,
            intradayReturns: 0,
            historicalReturns: 0,
            intradayWeight: 0,
            sourceQuality: "fallback",
        };
    }

    const latestDate = candles[candles.length - 1].date;
    const intraReturns = [];
    const histReturns = [];

    for (let i = 1; i < candles.length; i++) {
        const prev = candles[i - 1];
        const curr = candles[i];
        // Compute returns strictly within the same trading session
        if (prev.date !== curr.date) continue;
        if (prev.close <= 0 || curr.close <= 0) continue;
        const lr = Math.log(curr.close / prev.close);
        if (!Number.isFinite(lr)) continue;
        if (curr.date === latestDate) {
            intraReturns.push(lr);
        } else {
            histReturns.push(lr);
        }
    }

    const recentIntra = intraReturns.slice(-Math.max(rollingWindow, 6));
    const sigIntra5m = recentIntra.length >= 2 ? sampleStdDev(recentIntra) : null;
    const sigHist5m = histReturns.length >= 2 ? sampleStdDev(histReturns) : null;

    let combined5m = null;
    let intraWeight = 0;
    let sourceQuality = "fallback";

    if (sigIntra5m != null && sigHist5m != null) {
        // Blend intraday rolling volatility with multi-day historical baseline
        intraWeight = Math.min(0.65, Math.max(0.25, recentIntra.length / 24));
        const blendedVar = intraWeight * sigIntra5m * sigIntra5m + (1 - intraWeight) * sigHist5m * sigHist5m;
        combined5m = Math.sqrt(blendedVar);
        sourceQuality = "intraday+historical";
    } else if (sigIntra5m != null) {
        intraWeight = 1;
        combined5m = sigIntra5m;
        sourceQuality = recentIntra.length >= 8 ? "intraday" : "intraday_thin";
    } else if (sigHist5m != null) {
        intraWeight = 0;
        combined5m = sigHist5m;
        sourceQuality = "historical";
    } else {
        // Cross-day log returns fallback if each day only has 1 snapshot
        const crossReturns = [];
        for (let i = 1; i < candles.length; i++) {
            const prev = candles[i - 1];
            const curr = candles[i];
            if (prev.close > 0 && curr.close > 0) {
                crossReturns.push(Math.log(curr.close / prev.close));
            }
        }
        const sigCross = sampleStdDev(crossReturns);
        if (sigCross != null) {
            const sigDay = sigCross;
            const sig5m = sigDay / Math.sqrt(BARS_PER_DAY);
            return {
                sigma5m: sig5m,
                sigmaDaily: sigDay,
                sigmaAnnualized: sigDay * Math.sqrt(TRADING_DAYS_PER_YEAR),
                sigmaIntradayDaily: null,
                sigmaHistoricalDaily: sigDay,
                intradayReturns: 0,
                historicalReturns: crossReturns.length,
                intradayWeight: 0,
                sourceQuality: "daily_snapshot_fallback",
            };
        }
        const sigDay = fallbackDailyVol;
        return {
            sigma5m: sigDay / Math.sqrt(BARS_PER_DAY),
            sigmaDaily: sigDay,
            sigmaAnnualized: sigDay * Math.sqrt(TRADING_DAYS_PER_YEAR),
            sigmaIntradayDaily: null,
            sigmaHistoricalDaily: null,
            intradayReturns: 0,
            historicalReturns: 0,
            intradayWeight: 0,
            sourceQuality: "fallback",
        };
    }

    // Floor tiny near-zero realized vol so zero-tick stretches don't collapse bands to zero
    const safe5m = Math.max(0.0005, combined5m);
    const sqrtBars = Math.sqrt(BARS_PER_DAY);
    const sigDaily = safe5m * sqrtBars;

    return {
        sigma5m: safe5m,
        sigmaDaily: sigDaily,
        sigmaAnnualized: sigDaily * Math.sqrt(TRADING_DAYS_PER_YEAR),
        sigmaIntradayDaily: sigIntra5m != null ? Math.max(0.0005, sigIntra5m) * sqrtBars : null,
        sigmaHistoricalDaily: sigHist5m != null ? Math.max(0.0005, sigHist5m) * sqrtBars : null,
        intradayReturns: recentIntra.length,
        historicalReturns: histReturns.length,
        intradayWeight: Number(intraWeight.toFixed(2)),
        sourceQuality,
    };
}

function classifyMoneyness(strike, spot, right) {
    if (!spot || !strike) return "ATM";
    const relPct = ((strike - spot) / spot) * 100;
    if (Math.abs(relPct) <= 0.65) return "ATM";
    const isCall = right === "CE";
    if (isCall) return strike < spot ? "ITM" : "OTM";
    return strike > spot ? "ITM" : "OTM";
}

function classifyDteBucket(tradingDaysLeft) {
    if (tradingDaysLeft <= 1.25) return "0-1D";
    if (tradingDaysLeft <= 4.25) return "2-4D";
    return "5+D";
}

/**
 * Core EPM formula:
 *   EPM = LTP * sigma_realized_daily * sqrt(remaining_trading_days)
 *   Symmetric band = [max(0.05, LTP - EPM), LTP + EPM]
 */
function computeEpmBands({
    ltp,
    sigmaDaily,
    remainingTradingDays,
    calibrationFactor = 1.0,
}) {
    const cleanLtp = Number(ltp);
    if (!Number.isFinite(cleanLtp) || cleanLtp <= 0) {
        return {
            rawEpm: 0,
            calibratedEpm: 0,
            epmPct: 0,
            upperBand: 0,
            lowerBand: 0,
            rawUpperBand: 0,
            rawLowerBand: 0,
        };
    }
    const cleanSigma = Number.isFinite(sigmaDaily) && sigmaDaily > 0 ? sigmaDaily : 0.25;
    const sqrtTime = Math.sqrt(Math.max(0, remainingTradingDays || 0));
    const rawEpm = cleanLtp * cleanSigma * sqrtTime;
    const calFactor = Number.isFinite(calibrationFactor) && calibrationFactor > 0 ? calibrationFactor : 1.0;
    const calibratedEpm = rawEpm * calFactor;
    const effectiveEpm = calibratedEpm;

    return {
        rawEpm: Number(rawEpm.toFixed(2)),
        calibratedEpm: Number(calibratedEpm.toFixed(2)),
        epmPct: Number(((effectiveEpm / cleanLtp) * 100).toFixed(2)),
        upperBand: Number((cleanLtp + effectiveEpm).toFixed(2)),
        lowerBand: Number(Math.max(TICK_FLOOR, cleanLtp - effectiveEpm).toFixed(2)),
        rawUpperBand: Number((cleanLtp + rawEpm).toFixed(2)),
        rawLowerBand: Number(Math.max(TICK_FLOOR, cleanLtp - rawEpm).toFixed(2)),
    };
}

/**
 * Attach rolling realized sigma & symmetric [LTP - EPM, LTP + EPM] bands
 * to each 5-minute candle in chronological order for charting.
 */
function buildFiveMinSeriesWithBands({
    candles = [],
    expiryStr,
    holidayMap = {},
    rollingWindow = 20,
    calibrationFactor = 1.0,
    horizonMode = "expiry", // "expiry" | "1d" | "1h"
    baselineSigmaDaily = null,
}) {
    if (!candles.length) return [];

    // Precompute intra-session log returns indexed by candle position
    const intraReturns = [null];
    for (let i = 1; i < candles.length; i++) {
        const prev = candles[i - 1];
        const curr = candles[i];
        if (prev.date === curr.date && prev.close > 0 && curr.close > 0) {
            intraReturns.push(Math.log(curr.close / prev.close));
        } else {
            intraReturns.push(null);
        }
    }

    const sqrtBars = Math.sqrt(BARS_PER_DAY);
    const out = [];

    for (let i = 0; i < candles.length; i++) {
        const c = candles[i];
        // Collect trailing valid intra-session returns up to bar i
        const windowReturns = [];
        for (let j = i; j >= 1 && windowReturns.length < rollingWindow; j--) {
            if (intraReturns[j] != null) windowReturns.push(intraReturns[j]);
        }

        const local5m = windowReturns.length >= 3 ? sampleStdDev(windowReturns) : null;
        let sigmaDailyBar;
        if (local5m != null && baselineSigmaDaily != null) {
            const w = Math.min(0.7, windowReturns.length / rollingWindow);
            const base5m = baselineSigmaDaily / sqrtBars;
            sigmaDailyBar = Math.sqrt(w * local5m * local5m + (1 - w) * base5m * base5m) * sqrtBars;
        } else if (local5m != null) {
            sigmaDailyBar = Math.max(0.0005, local5m) * sqrtBars;
        } else if (baselineSigmaDaily != null) {
            sigmaDailyBar = baselineSigmaDaily;
        } else {
            sigmaDailyBar = 0.25;
        }

        // Convert candle timestamp back to UTC ms representing that IST bar (5m bar ends at +5m)
        const barNowMs = c.timeSec * 1000 - IST_OFFSET_MS;
        const remTime = computeRemainingTradingTime({
            expiryStr,
            nowMs: barNowMs,
            holidayMap,
            minFloorMinutes: 5,
        });

        let timeFractionDays = remTime.remainingTradingDays;
        if (horizonMode === "1d") timeFractionDays = 1;
        else if (horizonMode === "1h") timeFractionDays = 60 / TRADING_MINS_PER_DAY;
        else if (horizonMode === "session") {
            const mins = parseHmsToMinutes(c.time) || SESSION_OPEN_MIN;
            timeFractionDays = Math.max(5, SESSION_CLOSE_MIN - mins) / TRADING_MINS_PER_DAY;
        }

        const rawBands = computeEpmBands({
            ltp: c.close,
            sigmaDaily: sigmaDailyBar,
            remainingTradingDays: timeFractionDays,
            calibrationFactor: 1.0,
        });
        const calBands = computeEpmBands({
            ltp: c.close,
            sigmaDaily: sigmaDailyBar,
            remainingTradingDays: timeFractionDays,
            calibrationFactor,
        });

        out.push({
            ...c,
            sigmaDaily: Number(sigmaDailyBar.toFixed(4)),
            remainingTradingDays: Number(timeFractionDays.toFixed(4)),
            rawEpm: rawBands.rawEpm,
            epm: calBands.calibratedEpm,
            upperBand: calBands.upperBand,
            lowerBand: calBands.lowerBand,
            rawUpperBand: rawBands.rawUpperBand,
            rawLowerBand: rawBands.rawLowerBand,
        });
    }

    return out;
}

/**
 * Calibrate (moneynessBucket x dteBucket) multipliers from historical observations.
 * Each observation: { moneynessBucket, dteBucket, rawEpm, realizedAbsMove }
 * Targets 68.2% (1-sigma Gaussian) empirical coverage with sample-size shrinkage toward 1.0.
 */
function calibrateEpmBuckets(observations = []) {
    const BUCKET_KEYS = [
        "ITM|0-1D", "ATM|0-1D", "OTM|0-1D",
        "ITM|2-4D", "ATM|2-4D", "OTM|2-4D",
        "ITM|5+D", "ATM|5+D", "OTM|5+D",
    ];
    const grouped = new Map();
    for (const k of BUCKET_KEYS) grouped.set(k, []);

    for (const obs of observations) {
        if (!obs || !Number.isFinite(obs.rawEpm) || obs.rawEpm <= 0 || !Number.isFinite(obs.realizedAbsMove)) {
            continue;
        }
        const key = `${obs.moneynessBucket}|${obs.dteBucket}`;
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(obs);
    }

    const buckets = {};
    let totalSamples = 0;
    let totalRawHits = 0;
    let totalCalHits = 0;

    for (const [key, list] of grouped.entries()) {
        const [moneyness, dteBucket] = key.split("|");
        if (!list.length) {
            buckets[key] = {
                moneyness,
                dteBucket,
                samples: 0,
                rawHitRate: null,
                calibratedHitRate: null,
                calibrationFactor: 1.0,
            };
            continue;
        }

        const ratios = list
            .map((o) => o.realizedAbsMove / o.rawEpm)
            .filter((r) => Number.isFinite(r))
            .sort((a, b) => a - b);

        const rawHits = list.filter((o) => o.realizedAbsMove <= o.rawEpm).length;
        const p68Idx = Math.min(ratios.length - 1, Math.max(0, Math.floor(ratios.length * 0.682)));
        const empiricalFactor = ratios[p68Idx] || 1.0;

        // Bayesian shrinkage toward 1.0 when samples < 20, bounded [0.55, 1.85]
        const weight = ratios.length / (ratios.length + 12);
        const rawFactor = weight * empiricalFactor + (1 - weight) * 1.0;
        const calibrationFactor = Number(Math.min(1.85, Math.max(0.55, rawFactor)).toFixed(3));

        const calHits = list.filter((o) => o.realizedAbsMove <= o.rawEpm * calibrationFactor).length;

        totalSamples += list.length;
        totalRawHits += rawHits;
        totalCalHits += calHits;

        buckets[key] = {
            moneyness,
            dteBucket,
            samples: list.length,
            rawHitRate: Number(((rawHits / list.length) * 100).toFixed(1)),
            calibratedHitRate: Number(((calHits / list.length) * 100).toFixed(1)),
            calibrationFactor,
        };
    }

    return {
        buckets,
        summary: {
            totalSamples,
            targetHitRate: 68.2,
            rawHitRate: totalSamples ? Number(((totalRawHits / totalSamples) * 100).toFixed(1)) : null,
            calibratedHitRate: totalSamples ? Number(((totalCalHits / totalSamples) * 100).toFixed(1)) : null,
        },
    };
}

module.exports = {
    TRADING_MINS_PER_DAY,
    BARS_PER_DAY,
    TRADING_DAYS_PER_YEAR,
    SESSION_OPEN_MIN,
    SESSION_CLOSE_MIN,
    parseYmd,
    getIstParts,
    isTradingDate,
    computeRemainingTradingTime,
    aggregateFiveMinCandles,
    computeRealizedSigmaFromCandles,
    classifyMoneyness,
    classifyDteBucket,
    computeEpmBands,
    buildFiveMinSeriesWithBands,
    calibrateEpmBuckets,
};
