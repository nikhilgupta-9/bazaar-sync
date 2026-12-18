// Pure quantitative & price-action helpers for SMC Pro v3:
//   - MTF High/Low levels: Previous Day (PDH/PDL), Previous Week (PWH/PWL), Previous Month (PMH/PML)
// Candle aggregation from 1-min / daily OHLCV bars into any interval:
//   - Minutes / Hours: 1m, 2m, 3m, 4m, 5m, 10m, 15m, 20m, 25m, 30m, 45m, 75m, 125m, 1h, 2h, 3h, 4h (+ custom)
//   - Days / Weeks / Months: 1d, 1w, 1M, 3M, 6M, 12M (+ custom)
//   - Seconds (when tick bars available): 5s, 15s, 30s
const INTRA_MINUTES_ANCHOR = 9 * 60 + 15; // 09:15 IST

function parseTimeframeSpec(tfRaw = "15m") {
    const raw = String(tfRaw || "15m").trim();
    if (!raw) return { raw: "15m", unit: "m", count: 15, totalMinutes: 15, isIntraday: true };

    // Exact uppercase 'M' or 'mo' suffix means months
    const monthMatch = /^(\d+)\s*(M|mo)$/i.exec(raw);
    if (monthMatch && (raw.endsWith("M") || /mo$/i.test(raw))) {
        const count = Math.max(1, Math.min(60, Number(monthMatch[1]) || 1));
        return { raw: `${count}M`, unit: "M", count, isIntraday: false };
    }

    const match = /^(\d+)\s*([smhdw])$/i.exec(raw);
    if (!match) {
        return { raw: "15m", unit: "m", count: 15, totalMinutes: 15, isIntraday: true };
    }
    const val = Math.max(1, Number(match[1]) || 1);
    const unit = match[2].toLowerCase();

    if (unit === "s") {
        const count = Math.max(1, Math.min(59, val));
        return { raw: `${count}s`, unit: "s", count, isIntraday: true, isSubMinute: true };
    }
    if (unit === "m") {
        const count = Math.max(1, Math.min(375, val));
        return { raw: `${count}m`, unit: "m", count, totalMinutes: count, isIntraday: true };
    }
    if (unit === "h") {
        const count = Math.max(1, Math.min(24, val));
        return { raw: `${count}h`, unit: "m", count, totalMinutes: count * 60, isIntraday: true };
    }
    if (unit === "w") {
        const count = Math.max(1, Math.min(52, val));
        return { raw: `${count}w`, unit: "w", count, isIntraday: false };
    }
    // unit === "d"
    const count = Math.max(1, Math.min(365, val));
    return { raw: `${count}d`, unit: "d", count, isIntraday: false };
}
//   - Smart Money Concepts: Swing & Internal BOS / CHoCH, Equal Highs/Lows (EQH/EQL),
//     Order Blocks (OB), Fair Value Gaps (FVG), Liquidity Sweeps, Strong/Weak H/L,
//     and Premium / Equilibrium / Discount zones.

function parseYmdParts(ymd) {
    if (!ymd) return null;
    const clean = String(ymd).slice(0, 10);
    const [y, m, d] = clean.split("-").map(Number);
    if (!y || !m || !d) return null;
    return { y, m, d, str: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` };
}

// ISO-like Monday-anchored week key 'YYYY-MM-DD' of that week's Monday (UTC calendar math)
function getMondayKey(ymd) {
    const p = parseYmdParts(ymd);
    if (!p) return null;
    const dt = new Date(Date.UTC(p.y, p.m - 1, p.d));
    const dow = dt.getUTCDay(); // 0 Sun .. 6 Sat
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    dt.setUTCDate(dt.getUTCDate() + diffToMon);
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function getMonthKey(ymd) {
    const p = parseYmdParts(ymd);
    return p ? `${p.y}-${String(p.m).padStart(2, "0")}` : null;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatShortDate(ymd) {
    const p = parseYmdParts(ymd);
    if (!p) return ymd || "";
    return `${String(p.d).padStart(2, "0")} ${MONTH_NAMES[p.m - 1]}`;
}

/**
 * Given sorted daily bars [{ trade_date, open, high, low, close, last_time? }],
 * compute Previous Day (PDH/PDL), Previous Week (PWH/PWL), and Previous Month (PMH/PML).
 */
function computeMultiTimeframeLevels(dailyBars = []) {
    const sorted = [...dailyBars]
        .filter((b) => b && b.trade_date && Number(b.high) > 0 && Number(b.low) > 0)
        .sort((a, b) => String(a.trade_date).localeCompare(String(b.trade_date)));

    if (!sorted.length) {
        return {
            prevDay: null,
            prevWeek: null,
            prevMonth: null,
        };
    }

    const latestBar = sorted[sorted.length - 1];
    const anchorDate = String(latestBar.trade_date).slice(0, 10);
    const anchorWeek = getMondayKey(anchorDate);
    const anchorMonth = getMonthKey(anchorDate);

    // 1. Previous Stored Trading Day (anchor candle for PDH/PDL comparison)
    const prevDay = {
        date: anchorDate,
        lastTime: latestBar.last_time ? String(latestBar.last_time).slice(0, 8) : null,
        pdh: Number(Number(latestBar.high).toFixed(2)),
        pdl: Number(Number(latestBar.low).toFixed(2)),
        close: Number(Number(latestBar.close).toFixed(2)),
    };

    // 2. Previous Completed Week (most recent week strictly before anchorDate's Monday week)
    let prevWeek = null;
    const priorWeekBars = sorted.filter((b) => getMondayKey(b.trade_date) < anchorWeek);
    if (priorWeekBars.length) {
        const targetWeekKey = getMondayKey(priorWeekBars[priorWeekBars.length - 1].trade_date);
        const weekSlice = priorWeekBars.filter((b) => getMondayKey(b.trade_date) === targetWeekKey);
        const pwh = Math.max(...weekSlice.map((b) => Number(b.high)));
        const pwl = Math.min(...weekSlice.map((b) => Number(b.low)));
        prevWeek = {
            weekKey: targetWeekKey,
            label: `${formatShortDate(weekSlice[0].trade_date)}–${formatShortDate(weekSlice[weekSlice.length - 1].trade_date)}`,
            pwh: Number(pwh.toFixed(2)),
            pwl: Number(pwl.toFixed(2)),
            bars: weekSlice.length,
        };
    } else if (sorted.length >= 2) {
        // Fallback: all stored bars if only 1 week present
        const slice = sorted.slice(-Math.min(5, sorted.length));
        prevWeek = {
            weekKey: anchorWeek,
            label: `${formatShortDate(slice[0].trade_date)}–${formatShortDate(slice[slice.length - 1].trade_date)}`,
            pwh: Number(Math.max(...slice.map((b) => Number(b.high))).toFixed(2)),
            pwl: Number(Math.min(...slice.map((b) => Number(b.low))).toFixed(2)),
            bars: slice.length,
        };
    }

    // 3. Previous Completed Month (most recent YYYY-MM strictly before anchorDate's month)
    let prevMonth = null;
    const priorMonthBars = sorted.filter((b) => getMonthKey(b.trade_date) < anchorMonth);
    if (priorMonthBars.length) {
        const targetMonthKey = getMonthKey(priorMonthBars[priorMonthBars.length - 1].trade_date);
        const monthSlice = priorMonthBars.filter((b) => getMonthKey(b.trade_date) === targetMonthKey);
        const [yy, mm] = targetMonthKey.split("-").map(Number);
        const pmh = Math.max(...monthSlice.map((b) => Number(b.high)));
        const pml = Math.min(...monthSlice.map((b) => Number(b.low)));
        prevMonth = {
            monthKey: targetMonthKey,
            label: `${MONTH_NAMES[mm - 1]} ${yy}`,
            pmh: Number(pmh.toFixed(2)),
            pml: Number(pml.toFixed(2)),
            bars: monthSlice.length,
        };
    } else if (sorted.length >= 2) {
        const [yy, mm] = anchorMonth.split("-").map(Number);
        prevMonth = {
            monthKey: anchorMonth,
            label: `${MONTH_NAMES[mm - 1]} ${yy}`,
            pmh: Number(Math.max(...sorted.map((b) => Number(b.high))).toFixed(2)),
            pml: Number(Math.min(...sorted.map((b) => Number(b.low))).toFixed(2)),
            bars: sorted.length,
        };
    }

    return { prevDay, prevWeek, prevMonth };
}

/**
 * Aggregate OHLCV rows into any intraday (1m..125m, 1h..4h, custom) or higher-TF
 * (1d, 1w, 1M, 3M, 6M, 12M, custom) candle series with UTC-encoded IST timestamps.
 */
function aggregateOhlcvCandles(rows = [], timeframe = "15m", maxBars = 240) {
    if (!rows.length) return [];
    const spec = typeof timeframe === "string" ? parseTimeframeSpec(timeframe) : timeframe;
    const buckets = new Map();

    // Assign day index for multi-day ('Nd') or week index for multi-week ('Nw') grouping
    const sortedRows =
        spec.unit === "d" || spec.unit === "w" || spec.unit === "M"
            ? [...rows].sort((a, b) => String(a.trade_date).localeCompare(String(b.trade_date)))
            : rows;

    const seenDayKeys = [];
    const dayIndexMap = new Map();
    const seenWeekKeys = [];
    const weekIndexMap = new Map();
    if (spec.unit === "d" && spec.count > 1) {
        for (const r of sortedRows) {
            const p = parseYmdParts(r.trade_date);
            if (p && !dayIndexMap.has(p.str)) {
                dayIndexMap.set(p.str, seenDayKeys.length);
                seenDayKeys.push(p.str);
            }
        }
    } else if (spec.unit === "w" && spec.count > 1) {
        for (const r of sortedRows) {
            const wk = getMondayKey(r.trade_date);
            if (wk && !weekIndexMap.has(wk)) {
                weekIndexMap.set(wk, seenWeekKeys.length);
                seenWeekKeys.push(wk);
            }
        }
    }

    for (const r of sortedRows) {
        const p = parseYmdParts(r.trade_date);
        if (!p) continue;
        const o = Number(r.open);
        const h = Number(r.high);
        const l = Number(r.low);
        const c = Number(r.close);
        if (!(h > 0) || !(l > 0) || !(c > 0)) continue;

        let bucketKey;
        let timeSec;
        let timeLabel;

        if (spec.unit === "d") {
            if (spec.count > 1) {
                const groupIdx = Math.floor((dayIndexMap.get(p.str) || 0) / spec.count);
                const anchorStr = seenDayKeys[groupIdx * spec.count] || p.str;
                const ap = parseYmdParts(anchorStr) || p;
                bucketKey = `D${groupIdx}`;
                timeSec = Math.floor(Date.UTC(ap.y, ap.m - 1, ap.d, 9, 15, 0) / 1000);
                timeLabel = anchorStr;
            } else {
                bucketKey = p.str;
                timeSec = Math.floor(Date.UTC(p.y, p.m - 1, p.d, 9, 15, 0) / 1000);
                timeLabel = p.str;
            }
        } else if (spec.unit === "w") {
            const wk = getMondayKey(p.str) || p.str;
            if (spec.count > 1) {
                const groupIdx = Math.floor((weekIndexMap.get(wk) || 0) / spec.count);
                const anchorStr = seenWeekKeys[groupIdx * spec.count] || wk;
                const ap = parseYmdParts(anchorStr) || p;
                bucketKey = `W${groupIdx}`;
                timeSec = Math.floor(Date.UTC(ap.y, ap.m - 1, ap.d, 9, 15, 0) / 1000);
                timeLabel = anchorStr;
            } else {
                const wp = parseYmdParts(wk) || p;
                bucketKey = wk;
                timeSec = Math.floor(Date.UTC(wp.y, wp.m - 1, wp.d, 9, 15, 0) / 1000);
                timeLabel = wk;
            }
        } else if (spec.unit === "M") {
            const absMonth = p.y * 12 + (p.m - 1);
            const groupMonth = Math.floor(absMonth / spec.count) * spec.count;
            const gy = Math.floor(groupMonth / 12);
            const gm = (groupMonth % 12) + 1;
            const label = `${gy}-${String(gm).padStart(2, "0")}`;
            bucketKey = label;
            timeSec = Math.floor(Date.UTC(gy, gm - 1, 1, 9, 15, 0) / 1000);
            timeLabel = label;
        } else if (spec.unit === "s") {
            const parts = String(r.trade_time || "09:15:00").split(":").map(Number);
            const secsTotal = (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
            const anchorSec = INTRA_MINUTES_ANCHOR * 60;
            if (secsTotal < anchorSec || secsTotal > 15 * 3600 + 35 * 60) continue;
            const idx = Math.floor((secsTotal - anchorSec) / spec.count);
            const bStart = anchorSec + idx * spec.count;
            const hh = Math.floor(bStart / 3600);
            const mm = Math.floor((bStart % 3600) / 60);
            const ss = bStart % 60;
            bucketKey = `${p.str} ${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
            timeSec = Math.floor(Date.UTC(p.y, p.m - 1, p.d, hh, mm, ss) / 1000);
            timeLabel = bucketKey;
        } else {
            const parts = String(r.trade_time || "09:15:00").split(":").map(Number);
            const mins = (parts[0] || 0) * 60 + (parts[1] || 0);
            if (mins < INTRA_MINUTES_ANCHOR || mins > 15 * 60 + 35) continue;
            const intervalMins = spec.totalMinutes || 15;
            const idx = Math.floor((mins - INTRA_MINUTES_ANCHOR) / intervalMins);
            const bStart = INTRA_MINUTES_ANCHOR + idx * intervalMins;
            const hh = Math.floor(bStart / 60);
            const mm = bStart % 60;
            bucketKey = `${p.str} ${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
            timeSec = Math.floor(Date.UTC(p.y, p.m - 1, p.d, hh, mm, 0) / 1000);
            timeLabel = bucketKey;
        }

        const existing = buckets.get(bucketKey);
        if (!existing) {
            buckets.set(bucketKey, {
                time: timeSec,
                date: p.str,
                label: timeLabel,
                open: Number((o > 0 ? o : c).toFixed(2)),
                high: Number(h.toFixed(2)),
                low: Number(l.toFixed(2)),
                close: Number(c.toFixed(2)),
                volume: Number(r.volume || 0),
            });
        } else {
            existing.high = Number(Math.max(existing.high, h).toFixed(2));
            existing.low = Number(Math.min(existing.low, l).toFixed(2));
            existing.close = Number(c.toFixed(2));
            existing.volume += Number(r.volume || 0);
        }
    }

    const sorted = [...buckets.values()].sort((a, b) => a.time - b.time);
    return sorted.slice(-maxBars);
}

function computeAtr(candles, period = 14) {
    if (candles.length < 2) return 0;
    const trs = [];
    for (let i = 1; i < candles.length; i++) {
        const cur = candles[i];
        const prev = candles[i - 1];
        const tr = Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
        trs.push(tr);
    }
    const slice = trs.slice(-period);
    return slice.reduce((s, v) => s + v, 0) / Math.max(1, slice.length);
}

function detectPivots(candles, lookback) {
    const highs = [];
    const lows = [];
    for (let i = lookback; i < candles.length - lookback; i++) {
        let isHigh = true;
        let isLow = true;
        for (let j = i - lookback; j <= i + lookback; j++) {
            if (j === i) continue;
            if (j < i ? candles[j].high > candles[i].high : candles[j].high >= candles[i].high) isHigh = false;
            if (j < i ? candles[j].low < candles[i].low : candles[j].low <= candles[i].low) isLow = false;
        }
        if (isHigh) highs.push({ idx: i, time: candles[i].time, price: candles[i].high });
        if (isLow) lows.push({ idx: i, time: candles[i].time, price: candles[i].low });
    }
    return { highs, lows };
}

function extractStructure(candles, lookback, tier) {
    const { highs, lows } = detectPivots(candles, lookback);
    let lastHigh = null;
    let lastLow = null;
    let trend = 0; // +1 bull, -1 bear, 0 neutral
    let highBroken = false;
    let lowBroken = false;

    const highMap = new Map(highs.map((h) => [h.idx, h]));
    const lowMap = new Map(lows.map((l) => [l.idx, l]));
    const events = [];
    const orderBlocks = [];

    for (let i = 0; i < candles.length; i++) {
        // Reveal pivot confirmed `lookback` bars ago
        const confirmedIdx = i - lookback;
        if (confirmedIdx >= 0) {
            if (highMap.has(confirmedIdx)) {
                lastHigh = highMap.get(confirmedIdx);
                highBroken = false;
            }
            if (lowMap.has(confirmedIdx)) {
                lastLow = lowMap.get(confirmedIdx);
                lowBroken = false;
            }
        }

        const c = candles[i];
        if (lastHigh && !highBroken && c.close > lastHigh.price) {
            highBroken = true;
            const kind = trend === -1 ? "CHoCH" : "BOS";
            trend = 1;
            events.push({
                tier,
                kind,
                dir: "bull",
                time: c.time,
                pivotTime: lastHigh.time,
                level: lastHigh.price,
            });
            // Last down-close candle between pivot and break forms Bullish OB
            for (let k = i - 1; k >= Math.max(0, lastHigh.idx); k--) {
                if (candles[k].close < candles[k].open) {
                    orderBlocks.push({
                        tier,
                        dir: "bull",
                        high: candles[k].high,
                        low: candles[k].low,
                        time: candles[k].time,
                    });
                    break;
                }
            }
        } else if (lastLow && !lowBroken && c.close < lastLow.price) {
            lowBroken = true;
            const kind = trend === 1 ? "CHoCH" : "BOS";
            trend = -1;
            events.push({
                tier,
                kind,
                dir: "bear",
                time: c.time,
                pivotTime: lastLow.time,
                level: lastLow.price,
            });
            // Last up-close candle between pivot and break forms Bearish OB
            for (let k = i - 1; k >= Math.max(0, lastLow.idx); k--) {
                if (candles[k].close > candles[k].open) {
                    orderBlocks.push({
                        tier,
                        dir: "bear",
                        high: candles[k].high,
                        low: candles[k].low,
                        time: candles[k].time,
                    });
                    break;
                }
            }
        }
    }

    // Determine active unmitigated Order Blocks (relative to subsequent closes/wicks)
    const activeObs = orderBlocks
        .filter((ob) => {
            const startIdx = candles.findIndex((c) => c.time === ob.time);
            if (startIdx === -1) return false;
            for (let i = startIdx + 2; i < candles.length; i++) {
                if (ob.dir === "bull" && candles[i].low < ob.low) return false;
                if (ob.dir === "bear" && candles[i].high > ob.high) return false;
            }
            return true;
        })
        .slice(-5);

    return { highs, lows, trend, events, activeObs };
}

/**
 * Full SMC Pro v3 analysis on a candle array [{ time, open, high, low, close, volume }].
 */
function computeSmcProOverlays(candles = []) {
    if (candles.length < 15) {
        return {
            structureEvents: [],
            equalLevels: [],
            sweeps: [],
            orderBlocks: [],
            fvgs: [],
            strongWeak: null,
            zones: null,
            dashboard: {
                swingTrend: "Neutral",
                internalTrend: "Neutral",
                lastSwingEvent: "—",
                lastInternalEvent: "—",
                priceZone: "Equilibrium",
                activeBullOb: 0,
                activeBearOb: 0,
                lastSweep: "None",
                atr: 0,
            },
        };
    }

    const atr = computeAtr(candles, 14);
    const swingLen = Math.min(12, Math.max(4, Math.floor(candles.length / 10)));
    const internalLen = Math.min(5, Math.max(2, Math.floor(swingLen / 2)));

    const swing = extractStructure(candles, swingLen, "swing");
    const internal = extractStructure(candles, internalLen, "internal");

    // Equal Highs / Equal Lows within 0.12 * ATR
    const equalLevels = [];
    const eqTol = Math.max(atr * 0.12, candles[candles.length - 1].close * 0.0005);
    for (let i = 1; i < internal.highs.length; i++) {
        const a = internal.highs[i - 1];
        const b = internal.highs[i];
        if (Math.abs(a.price - b.price) <= eqTol) {
            equalLevels.push({ kind: "EQH", time: b.time, price: b.price });
        }
    }
    for (let i = 1; i < internal.lows.length; i++) {
        const a = internal.lows[i - 1];
        const b = internal.lows[i];
        if (Math.abs(a.price - b.price) <= eqTol) {
            equalLevels.push({ kind: "EQL", time: b.time, price: b.price });
        }
    }

    // Liquidity Sweeps: wick pierces prior swing level by >= 0.2 * ATR and closes back inside
    const sweeps = [];
    const minSweepDepth = Math.max(atr * 0.15, 0.01);
    const refHigh = swing.highs[swing.highs.length - 1];
    const refLow = swing.lows[swing.lows.length - 1];
    for (let i = Math.max(1, candles.length - 60); i < candles.length; i++) {
        const c = candles[i];
        if (refHigh && c.time > refHigh.time && c.high - refHigh.price >= minSweepDepth && c.close < refHigh.price) {
            if (!sweeps.length || i - sweeps[sweeps.length - 1].idx >= 8) {
                sweeps.push({ idx: i, kind: "Bear Sweep", dir: "bear", time: c.time, price: c.high });
            }
        }
        if (refLow && c.time > refLow.time && refLow.price - c.low >= minSweepDepth && c.close > refLow.price) {
            if (!sweeps.length || i - sweeps[sweeps.length - 1].idx >= 8) {
                sweeps.push({ idx: i, kind: "Bull Sweep", dir: "bull", time: c.time, price: c.low });
            }
        }
    }

    // Fair Value Gaps (unfilled 3-candle gaps)
    const fvgs = [];
    for (let i = 2; i < candles.length; i++) {
        const c0 = candles[i - 2];
        const c2 = candles[i];
        if (c2.low > c0.high) {
            const gap = { dir: "bull", top: c2.low, bottom: c0.high, time: c2.time, idx: i };
            const filled = candles.slice(i + 1).some((f) => f.low <= gap.bottom);
            if (!filled) fvgs.push(gap);
        } else if (c2.high < c0.low) {
            const gap = { dir: "bear", top: c0.low, bottom: c2.high, time: c2.time, idx: i };
            const filled = candles.slice(i + 1).some((f) => f.high >= gap.top);
            if (!filled) fvgs.push(gap);
        }
    }

    // Strong/Weak High/Low & Premium/Discount Range
    const recentCandles = candles.slice(-Math.max(30, swingLen * 4));
    const rangeHigh = Math.max(...recentCandles.map((c) => c.high));
    const rangeLow = Math.min(...recentCandles.map((c) => c.low));
    const equilibrium = Number(((rangeHigh + rangeLow) / 2).toFixed(2));
    const lastClose = candles[candles.length - 1].close;

    let priceZone = "Equilibrium";
    if (rangeHigh > rangeLow) {
        const pos = (lastClose - rangeLow) / (rangeHigh - rangeLow);
        if (pos >= 0.62) priceZone = "Premium";
        else if (pos <= 0.38) priceZone = "Discount";
    }

    const strongWeak = {
        highLabel: swing.trend === -1 ? "Strong High" : "Weak High",
        highPrice: Number(rangeHigh.toFixed(2)),
        lowLabel: swing.trend === 1 ? "Strong Low" : "Weak Low",
        lowPrice: Number(rangeLow.toFixed(2)),
    };

    const allEvents = [...swing.events, ...internal.events].sort((a, b) => a.time - b.time);
    const activeObs = [...internal.activeObs, ...swing.activeObs];
    const lastSwingEv = swing.events[swing.events.length - 1];
    const lastIntEv = internal.events[internal.events.length - 1];
    const lastSweep = sweeps[sweeps.length - 1];

    return {
        structureEvents: allEvents.slice(-14),
        equalLevels: equalLevels.slice(-6),
        sweeps: sweeps.slice(-6).map(({ kind, dir, time, price }) => ({ kind, dir, time, price })),
        orderBlocks: activeObs.slice(-6),
        fvgs: fvgs.slice(-6).map(({ dir, top, bottom, time }) => ({ dir, top, bottom, time })),
        strongWeak,
        zones: {
            high: Number(rangeHigh.toFixed(2)),
            equilibrium,
            low: Number(rangeLow.toFixed(2)),
            currentZone: priceZone,
        },
        dashboard: {
            swingTrend: swing.trend === 1 ? "Bullish" : swing.trend === -1 ? "Bearish" : "Neutral",
            internalTrend: internal.trend === 1 ? "Bullish" : internal.trend === -1 ? "Bearish" : "Neutral",
            lastSwingEvent: lastSwingEv ? `${lastSwingEv.dir === "bull" ? "Bull" : "Bear"} ${lastSwingEv.kind}` : "—",
            lastInternalEvent: lastIntEv ? `${lastIntEv.dir === "bull" ? "Bull" : "Bear"} ${lastIntEv.kind}` : "—",
            priceZone,
            activeBullOb: activeObs.filter((o) => o.dir === "bull").length,
            activeBearOb: activeObs.filter((o) => o.dir === "bear").length,
            lastSweep: lastSweep ? lastSweep.kind : "None",
            atr: Number(atr.toFixed(2)),
        },
    };
}

module.exports = {
    parseTimeframeSpec,
    computeMultiTimeframeLevels,
    aggregateOhlcvCandles,
    computeSmcProOverlays,
};
