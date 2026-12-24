// components/indicators/smartMoneyCalc.js — pure, testable calculation
// functions behind the "Smart Money" and "Multi-Timeframe" custom studies
// (customStudies.js wraps these for the TradingView Charting Library's
// PineJS Std custom-indicator runtime). Kept framework-free on purpose:
// every function here takes/returns plain arrays and objects so they can be
// unit-tested (smartMoneyCalc.test.js) without mounting the chart widget —
// this project has no browser/screenshot tool available, so the PineJS
// wiring itself is validated only by build/lint, while the actual pattern
// math is validated here with real assertions (trading-engine.md rule #3).
//
// A bar is { open, high, low, close, time } (time = bar's epoch seconds or
// any sortable value — only used by aggregateHigherTimeframe/prevSessionHighLow).

/** Simple moving average, aligned to the input array (nulls before `length` bars exist). */
export function computeSMA(values, length) {
    const out = new Array(values.length).fill(null);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
        sum += values[i];
        if (i >= length) sum -= values[i - length];
        if (i >= length - 1) out[i] = sum / length;
    }
    return out;
}

/** Exponential moving average, aligned to the input array (seeded with an SMA of the first `length` values). */
export function computeEMA(values, length) {
    const out = new Array(values.length).fill(null);
    if (values.length < length) return out;
    const k = 2 / (length + 1);
    let seed = 0;
    for (let i = 0; i < length; i++) seed += values[i];
    seed /= length;
    out[length - 1] = seed;
    let prev = seed;
    for (let i = length; i < values.length; i++) {
        prev = values[i] * k + prev * (1 - k);
        out[i] = prev;
    }
    return out;
}

/**
 * Swing points via the standard "fractal" definition: bar i is a swing high
 * when its high is strictly the max among [i-length, i+length], swing low
 * symmetrically on lows. Returns one entry per bar: "high" | "low" | null.
 * The last `length` bars can never be confirmed (no future bars to compare
 * against yet) and are left null, same as every real swing-detection study.
 */
export function detectSwingPoints(bars, length = 5) {
    const out = new Array(bars.length).fill(null);
    for (let i = length; i < bars.length - length; i++) {
        const windowBars = bars.slice(i - length, i + length + 1);
        const isHigh = windowBars.every((b, idx) => idx === length || b.high <= bars[i].high);
        const isLow = windowBars.every((b, idx) => idx === length || b.low >= bars[i].low);
        if (isHigh && !isLow) out[i] = "high";
        else if (isLow && !isHigh) out[i] = "low";
    }
    return out;
}

/**
 * Market structure: tracks the most recent confirmed swing high/low and the
 * prevailing trend, emitting a BOS (Break of Structure — trend continuation,
 * price closes beyond the swing in the SAME direction as the current trend)
 * or CHoCH (Change of Character — price closes beyond the swing in the
 * OPPOSITE direction, flipping the trend) event each time a confirmed swing
 * level is closed through.
 */
export function detectStructure(bars, swingLength = 5) {
    const swings = detectSwingPoints(bars, swingLength);
    const events = [];
    let lastSwingHigh = null; // { index, price }
    let lastSwingLow = null;
    let trend = null; // "up" | "down" | null

    for (let i = 0; i < bars.length; i++) {
        // Check a break against the swing as it stood BEFORE this bar first —
        // a bar that itself just set a new swing extreme cannot, in the same
        // breath, have broken through that same extreme (its close can never
        // exceed its own high / fall below its own low). Recording the new
        // swing only after the break check avoids that self-contradiction.
        if (lastSwingHigh && bars[i].close > lastSwingHigh.price && i > lastSwingHigh.index) {
            const label = trend === "down" ? "CHoCH" : "BOS";
            events.push({ index: i, label, direction: "bullish", price: lastSwingHigh.price, swingIndex: lastSwingHigh.index });
            trend = "up";
            lastSwingHigh = null; // consumed — the next break needs a newer swing
        } else if (lastSwingLow && bars[i].close < lastSwingLow.price && i > lastSwingLow.index) {
            const label = trend === "up" ? "CHoCH" : "BOS";
            events.push({ index: i, label, direction: "bearish", price: lastSwingLow.price, swingIndex: lastSwingLow.index });
            trend = "down";
            lastSwingLow = null;
        }

        if (swings[i] === "high") lastSwingHigh = { index: i, price: bars[i].high };
        if (swings[i] === "low") lastSwingLow = { index: i, price: bars[i].low };
    }
    return events;
}

/**
 * Order blocks: the last opposite-colored candle immediately before the
 * impulse move that produced each structure event — e.g. for a bullish
 * BOS/CHoCH, the last bearish (red) candle before the breakout bar. Zone is
 * that candle's [low, high]. One order block per structure event; events
 * with no qualifying opposite candle in range are skipped rather than
 * guessed.
 */
export function detectOrderBlocks(bars, swingLength = 5) {
    const events = detectStructure(bars, swingLength);
    const blocks = [];
    for (const ev of events) {
        const wantBearishCandle = ev.direction === "bullish"; // bullish break needs a prior red candle
        for (let i = ev.index - 1; i >= Math.max(0, ev.index - 20); i--) {
            const isBearishCandle = bars[i].close < bars[i].open;
            const isBullishCandle = bars[i].close > bars[i].open;
            if (wantBearishCandle ? isBearishCandle : isBullishCandle) {
                blocks.push({
                    startIndex: i,
                    breakIndex: ev.index,
                    direction: ev.direction,
                    top: bars[i].high,
                    bottom: bars[i].low,
                });
                break;
            }
        }
    }
    return blocks;
}

/**
 * Fair Value Gaps: the classic 3-candle imbalance — a bullish FVG is a gap
 * between candle (i-2)'s high and candle i's low (candle i-1 is the big
 * displacement candle in between); bearish is the mirror on lows/highs.
 * `filled` becomes true once any later bar trades back into the gap zone.
 */
export function detectFVG(bars) {
    const gaps = [];
    for (let i = 2; i < bars.length; i++) {
        if (bars[i - 2].high < bars[i].low) {
            gaps.push({ startIndex: i - 2, midIndex: i - 1, endIndex: i, type: "bullish", top: bars[i].low, bottom: bars[i - 2].high });
        } else if (bars[i - 2].low > bars[i].high) {
            gaps.push({ startIndex: i - 2, midIndex: i - 1, endIndex: i, type: "bearish", top: bars[i - 2].low, bottom: bars[i].high });
        }
    }
    for (const gap of gaps) {
        for (let j = gap.endIndex + 1; j < bars.length; j++) {
            const traded = gap.type === "bullish" ? bars[j].low <= gap.bottom : bars[j].high >= gap.top;
            if (traded) {
                gap.filled = true;
                gap.filledIndex = j;
                break;
            }
        }
        if (!gap.filled) gap.filled = false;
    }
    return gaps;
}

/**
 * Automatic Fibonacci retracement: finds the highest high and lowest low
 * within the last `lookback` bars and returns the standard retracement
 * levels between them. `direction` is "down" (high came first, retracement
 * drawn high->low) or "up" (low came first, low->high) — purely based on
 * which extreme occurred earlier in the window, same convention TradingView's
 * own "Auto Fib Retracement" study uses.
 */
const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

export function autoFib(bars, lookback = 100) {
    if (bars.length === 0) return null;
    const start = Math.max(0, bars.length - lookback);
    let highIndex = start;
    let lowIndex = start;
    for (let i = start; i < bars.length; i++) {
        if (bars[i].high > bars[highIndex].high) highIndex = i;
        if (bars[i].low < bars[lowIndex].low) lowIndex = i;
    }
    const high = bars[highIndex].high;
    const low = bars[lowIndex].low;
    const direction = highIndex <= lowIndex ? "down" : "up";
    const levels = FIB_RATIOS.map((ratio) => ({
        ratio,
        price: direction === "down" ? high - (high - low) * ratio : low + (high - low) * ratio,
    }));
    return { highIndex, lowIndex, high, low, direction, levels };
}

/**
 * Previous completed trading session's high/low/close, aligned to every bar
 * of the CURRENT session. `sessionKey(bar)` extracts the grouping key (e.g.
 * a 'YYYY-MM-DD' date string) — callers decide what a "session" means for
 * their resolution rather than this function guessing from a timestamp.
 */
export function prevSessionHighLow(bars, sessionKey) {
    const out = new Array(bars.length).fill(null);
    let curKey = null;
    let curHigh = -Infinity;
    let curLow = Infinity;
    let curClose = null;
    let prev = null; // { high, low, close } of the last FULLY completed session

    for (let i = 0; i < bars.length; i++) {
        const key = sessionKey(bars[i]);
        if (key !== curKey) {
            if (curKey !== null) prev = { high: curHigh, low: curLow, close: curClose };
            curKey = key;
            curHigh = -Infinity;
            curLow = Infinity;
        }
        curHigh = Math.max(curHigh, bars[i].high);
        curLow = Math.min(curLow, bars[i].low);
        curClose = bars[i].close;
        out[i] = prev; // the PREVIOUS session's stats, not the one still forming
    }
    return out;
}

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const NSE_SESSION_ANCHOR_MS = (9 * 60 + 15) * 60 * 1000; // 09:15 IST

function barTimeMs(t) {
    const n = Number(t) || 0;
    return n > 0 && n < 1e12 ? n * 1000 : n; // accept epoch seconds or ms
}

function mergeInto(out, key, b) {
    const last = out[out.length - 1];
    if (last && last.time === key) {
        last.high = Math.max(last.high, b.high);
        last.low = Math.min(last.low, b.low);
        last.close = b.close;
    } else {
        out.push({ time: key, open: b.open, high: b.high, low: b.low, close: b.close });
    }
}

/**
 * Aggregates bars into higher-timeframe OHLC bars `factor` times the chart's
 * own bar size (factor=5 on 1-minute bars = real 5-minute candles).
 *
 * With real epoch times the buckets follow the CLOCK: intraday buckets are
 * anchored to the 09:15 IST session open and never span two days, and
 * daily-or-longer bars are grouped by calendar day number. The old version
 * grouped every N bars counting from the first loaded bar, so the MTF line
 * moved whenever more history loaded, crossed overnight gaps, and didn't
 * match the real 5m/15m candles.
 *
 * Bars without real epoch times (plain sortable values, as in some tests)
 * still fall back to grouping N consecutive bars.
 */
export function aggregateHigherTimeframe(bars, factor) {
    const out = [];
    const f = Math.max(1, Math.floor(Number(factor) || 1));
    if (!bars.length) return out;

    const times = bars.map((b) => barTimeMs(b.time));
    const realTimes = times.every((t) => t > 1e11); // after 1973 in ms
    if (!realTimes) {
        for (let i = 0; i < bars.length; i += f) {
            const chunk = bars.slice(i, i + f);
            if (chunk.length === 0) continue;
            out.push({
                time: chunk[0].time,
                open: chunk[0].open,
                high: Math.max(...chunk.map((b) => b.high)),
                low: Math.min(...chunk.map((b) => b.low)),
                close: chunk[chunk.length - 1].close,
            });
        }
        return out;
    }

    // The chart's base bar size = the smallest positive gap between bars.
    let baseMs = Infinity;
    for (let i = 1; i < times.length; i++) {
        const gap = times[i] - times[i - 1];
        if (gap > 0 && gap < baseMs) baseMs = gap;
    }
    if (!Number.isFinite(baseMs)) baseMs = 60 * 1000;

    const DAY_MS = 86400 * 1000;
    if (baseMs >= 18 * 3600 * 1000) {
        // Daily or longer: group by calendar-day number (IST).
        const span = Math.max(1, Math.round(baseMs / DAY_MS)) * f;
        bars.forEach((b, i) => {
            const day = Math.floor((times[i] + IST_OFFSET_MS) / DAY_MS);
            const keyDay = Math.floor(day / span) * span;
            mergeInto(out, keyDay * DAY_MS - IST_OFFSET_MS, b);
        });
        return out;
    }

    const bucketMs = baseMs * f;
    bars.forEach((b, i) => {
        const istMs = times[i] + IST_OFFSET_MS;
        const dayStart = Math.floor(istMs / DAY_MS) * DAY_MS;
        const sinceOpen = istMs - dayStart - NSE_SESSION_ANCHOR_MS;
        const slot = Math.floor(sinceOpen / bucketMs); // negative before 09:15 (crypto) still buckets cleanly
        mergeInto(out, dayStart + NSE_SESSION_ANCHOR_MS + slot * bucketMs - IST_OFFSET_MS, b);
    });
    return out;
}
