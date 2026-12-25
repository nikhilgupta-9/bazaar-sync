// server/services/orbAlgoService.js
//
// ORB Ratio-Spread Algo Engine implementing the user's exact flowchart:
//
//   MARKET OPEN – 9:15 AM
//     -> Capture First 5-Min Candle (9:15–9:20)
//     -> Store Opening High & Low
//     -> Previous Day Last 5-Min Candle Closing Price
//     -> LONG CHECK:  9:15 Candle Close > Prev Day Close
//          -> Wait for High Breakout
//          -> 5-Min Candle Returns Inside Opening Range
//          -> 1-Min Candle Crosses 9:15 High Upward
//          -> LONG ENTRY:  SELL 2 LOT PE (2nd OTM) + BUY 1 LOT PE (4th OTM)
//     -> SHORT CHECK: 9:15 Candle Open  < Prev Day Close
//          -> Wait for Low Breakdown
//          -> 5-Min Candle Returns Inside Opening Range
//          -> 1-Min Candle Crosses 9:15 Low Downward
//          -> SHORT ENTRY: SELL 2 LOT CE (2nd OTM) + BUY 1 LOT CE (4th OTM)
//     -> COMBINED SPREAD MTM
//          -> PROFIT +15 pts -> EXIT BOTH LEGS -> TRADE CLOSED
//          -> LOSS   -15 pts -> EXIT BOTH LEGS -> TRADE CLOSED
//
// Strictly analysis / paper-simulated execution — NEVER places real broker orders.
// Uses real Upstox 1-min candles, option chain expiries/strikes, real option 1-min bars
// when available, and NSE SPAN margin. If an older historical date's expired option
// contracts have no Upstox bars, falls back to Black-Scholes explicitly labeled as estimated.

const profitHunterService = require("./profitHunterService");
const upstoxOptionChainService = require("./upstoxOptionChainService");
const optionChainService = require("./optionChainService");
const lotSizeHistoryService = require("./lotSizeHistoryService");
const marketCache = require("./marketCache");
const instrumentMaster = require("./instrumentMaster");
const spanMarginService = require("./spanMarginService");
const algoHistoryHelper = require("./algoHistoryHelper");
const bs = require("../utils/blackScholes");
const { marketHours } = require("../utils/marketUtils");

const SYMBOL_CONFIG = {
    NIFTY: { symbol: "NIFTY", label: "NIFTY 50", strikeStep: 50, defaultLotSize: 65 },
    BANKNIFTY: { symbol: "BANKNIFTY", label: "BANKNIFTY", strikeStep: 100, defaultLotSize: 30 },
    FINNIFTY: { symbol: "FINNIFTY", label: "FINNIFTY", strikeStep: 50, defaultLotSize: 60 },
    MIDCPNIFTY: { symbol: "MIDCPNIFTY", label: "MIDCPNIFTY", strikeStep: 25, defaultLotSize: 120 },
    SENSEX: { symbol: "SENSEX", label: "SENSEX", strikeStep: 100, defaultLotSize: 20 },
};

const DEFAULT_TARGET_PTS = 15;
const DEFAULT_STOP_LOSS_PTS = 15;
const EOD_EXIT_HHMM = "15:25";
const DEFAULT_BS_IV = 0.14;

function normalizeSymbol(raw) {
    const clean = String(raw || "NIFTY").trim().toUpperCase();
    if (SYMBOL_CONFIG[clean]) return clean;
    if (clean === "NIFTY 50" || clean === "NIFTY_50") return "NIFTY";
    if (clean === "NIFTY BANK" || clean === "NIFTY_BANK") return "BANKNIFTY";
    if (clean === "NIFTY FIN SERVICE" || clean === "NIFTY_FINANCIAL_SERVICES") return "FINNIFTY";
    if (clean === "NIFTY MIDCAP SELECT" || clean === "MIDCAP") return "MIDCPNIFTY";
    return clean;
}

function getSymbolConfig(symbol) {
    const sym = normalizeSymbol(symbol);
    return SYMBOL_CONFIG[sym] || { symbol: sym, label: sym, strikeStep: 50, defaultLotSize: 1 };
}

// Note: profitHunterService.getTvRawBars() and upstoxOptionChainService option bars
// encode IST wall-clock components into UTC seconds via Date.UTC(y, m-1, d, hh, mm, ss).
function barIsoParts(tSec) {
    const iso = new Date(tSec * 1000).toISOString();
    return {
        date: iso.slice(0, 10),
        time: iso.slice(11, 19),
        hhmm: iso.slice(11, 16),
    };
}

function minutesFromHHMM(hhmm) {
    const [h, m] = String(hhmm || "00:00").split(":").map(Number);
    return h * 60 + m;
}

function todayIstStr() {
    const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
    return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
}

function currentIstHHMM() {
    const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
    return `${String(ist.getUTCHours()).padStart(2, "0")}:${String(ist.getUTCMinutes()).padStart(2, "0")}`;
}

function round2(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.round(n * 100) / 100;
}

function roundToStep(price, step) {
    if (!Number.isFinite(price) || !(step > 0)) return 0;
    return Math.round(price / step) * step;
}

/**
 * Groups sorted 1-minute continuous NSE candles (09:15–15:29) into 5-minute buckets
 * anchored at 09:15 IST (09:15–09:19, 09:20–09:24, ..., 15:25–15:29).
 */
function aggregate1mTo5m(candles1m) {
    const buckets = new Map();
    for (const c of candles1m) {
        const parts = barIsoParts(c.t);
        const mins = minutesFromHHMM(parts.hhmm);
        if (mins < 9 * 60 + 15 || mins > 15 * 60 + 29) continue;
        const offset = mins - (9 * 60 + 15);
        const bucketIdx = Math.floor(offset / 5);
        const bucketStartMins = 9 * 60 + 15 + bucketIdx * 5;
        const bh = String(Math.floor(bucketStartMins / 60)).padStart(2, "0");
        const bm = String(bucketStartMins % 60).padStart(2, "0");
        const bucketKey = `${parts.date}T${bh}:${bm}`;
        const existing = buckets.get(bucketKey);
        if (!existing) {
            buckets.set(bucketKey, {
                key: bucketKey,
                date: parts.date,
                hhmm: `${bh}:${bm}`,
                endHHMM: `${String(Math.floor((bucketStartMins + 4) / 60)).padStart(2, "0")}:${String((bucketStartMins + 4) % 60).padStart(2, "0")}`,
                bucketStartMins,
                bucketEndMins: bucketStartMins + 4,
                o: c.o,
                h: c.h,
                l: c.l,
                c: c.c,
                v: Number(c.v) || 0,
                tStart: c.t,
                tEnd: c.t,
                count: 1,
                lastBarTime: parts.hhmm,
            });
        } else {
            existing.h = Math.max(existing.h, c.h);
            existing.l = Math.min(existing.l, c.l);
            existing.c = c.c;
            existing.v += Number(c.v) || 0;
            existing.tEnd = c.t;
            existing.count += 1;
            existing.lastBarTime = parts.hhmm;
        }
    }
    return [...buckets.values()].sort((a, b) => a.tStart - b.tStart);
}

/**
 * Computes the previous trading day's last 5-min candle close (15:25–15:29 preferred).
 */
function getPrevDayLast5mCandle(prevDayCandles1m) {
    if (!Array.isArray(prevDayCandles1m) || !prevDayCandles1m.length) return null;
    const bars5m = aggregate1mTo5m(prevDayCandles1m);
    if (!bars5m.length) return null;
    return bars5m[bars5m.length - 1];
}

/**
 * Selects the ratio-spread option legs for a given spot price & side:
 *   LONG:  SELL 2 lots PE (2nd OTM = ATM - 2*step) + BUY 1 lot PE (4th OTM = ATM - 4*step)
 *   SHORT: SELL 2 lots CE (2nd OTM = ATM + 2*step) + BUY 1 lot CE (4th OTM = ATM + 4*step)
 */
function selectRatioLegs({ side, spot, strikeStep }) {
    const atm = roundToStep(spot, strikeStep);
    if (side === "LONG") {
        return {
            atm,
            right: "PE",
            shortLeg: { action: "SELL", lots: 2, right: "PE", moneyness: "2nd OTM", strike: atm - 2 * strikeStep },
            longLeg: { action: "BUY", lots: 1, right: "PE", moneyness: "4th OTM", strike: atm - 4 * strikeStep },
        };
    }
    return {
        atm,
        right: "CE",
        shortLeg: { action: "SELL", lots: 2, right: "CE", moneyness: "2nd OTM", strike: atm + 2 * strikeStep },
        longLeg: { action: "BUY", lots: 1, right: "CE", moneyness: "4th OTM", strike: atm + 4 * strikeStep },
    };
}

/**
 * Pure, deterministic state-machine runner implementing the user's exact flowchart.
 * Can be called with unit-test fixtures or real Upstox 1-min candles.
 *
 * @param {Object} params
 * @param {Array<{t:number,o:number,h:number,l:number,c:number,v?:number}>} params.candles1m - Single day 1m candles (IST wall-clock in UTC seconds)
 * @param {number} params.prevDayLast5mClose - Previous trading day's last 5-min candle close
 * @param {number} params.strikeStep - Option strike interval (e.g., 50 for NIFTY, 100 for BANKNIFTY)
 * @param {"close"|"touch"} [params.crossMode="close"] - 1m re-cross trigger mode
 * @param {boolean} [params.isLiveSession=false] - True only while today's market is actively trading
 * @param {string|null} [params.nowHHMM=null] - Optional override for testing live vs completed 5m bars
 */
function detectOrbEntrySignal({
    candles1m,
    prevDayLast5mClose,
    strikeStep = 50,
    crossMode = "close",
    isLiveSession = false,
    nowHHMM = null,
}) {
    const clean1m = [...(candles1m || [])]
        .filter((b) => b && Number.isFinite(b.t) && b.h > 0 && b.l > 0 && b.c > 0)
        .sort((a, b) => a.t - b.t)
        .filter((b) => {
            const { hhmm } = barIsoParts(b.t);
            return hhmm >= "09:15" && hhmm <= "15:29";
        });

    const events = [];
    const baseBranch = (side, condLabel) => ({
        side,
        conditionLabel: condLabel,
        conditionMet: null, // true | false | null
        breakoutSeen: false,
        breakoutAt: null,
        breakoutPrice: null,
        returnInsideSeen: false,
        returnInsideAt: null,
        returnInsidePrice: null,
        entryTriggered: false,
        entryAt: null,
        entryPrice: null,
        stage: "WAITING_OR", // WAITING_OR | CONDITION_FAILED | WAITING_BREAKOUT | WAITING_RETURN_INSIDE | WAITING_1M_RECROSS | ENTERED | SKIPPED
    });

    const longState = baseBranch("LONG", "9:15 Close > Prev Day Close");
    const shortState = baseBranch("SHORT", "9:15 Open < Prev Day Close");

    if (!clean1m.length) {
        return {
            status: "WAITING_MARKET_OPEN",
            openingRange: null,
            prevDayLast5mClose: round2(prevDayLast5mClose),
            longState,
            shortState,
            entry: null,
            events,
            candles1m: clean1m,
        };
    }

    const bars5m = aggregate1mTo5m(clean1m);
    const first5m = bars5m.find((b) => b.hhmm === "09:15") || bars5m[0];
    const nowMins = isLiveSession && nowHHMM ? minutesFromHHMM(nowHHMM) : null;
    const isOrComplete = !isLiveSession || (nowMins != null && nowMins >= 9 * 60 + 20) || clean1m.some((b) => barIsoParts(b.t).hhmm >= "09:20");

    const openingRange = {
        date: first5m.date,
        start: "09:15",
        end: "09:20",
        open: round2(first5m.o),
        high: round2(first5m.h),
        low: round2(first5m.l),
        close: round2(first5m.c),
        rangePts: round2(first5m.h - first5m.l),
        completed: isOrComplete,
        candleCount: first5m.count,
    };

    events.push({
        time: first5m.hhmm,
        branch: "SYSTEM",
        step: "OPENING_RANGE",
        message: isOrComplete
            ? `Captured 9:15–9:20 candle: O ${openingRange.open}, H ${openingRange.high}, L ${openingRange.low}, C ${openingRange.close}`
            : `Forming 9:15–9:20 opening candle (${first5m.count}/5 bars): H ${openingRange.high}, L ${openingRange.low}`,
        price: openingRange.close,
    });

    if (!isOrComplete) {
        return {
            status: "CAPTURING_OPENING_RANGE",
            openingRange,
            prevDayLast5mClose: round2(prevDayLast5mClose),
            longState,
            shortState,
            entry: null,
            events,
            candles1m: clean1m,
        };
    }

    if (!Number.isFinite(prevDayLast5mClose) || prevDayLast5mClose <= 0) {
        return {
            status: "MISSING_PREV_CLOSE",
            openingRange,
            prevDayLast5mClose: null,
            longState,
            shortState,
            entry: null,
            events,
            candles1m: clean1m,
        };
    }

    events.push({
        time: "09:20",
        branch: "SYSTEM",
        step: "PREV_DAY_CLOSE",
        message: `Previous day last 5-min candle close: ${round2(prevDayLast5mClose)}`,
        price: round2(prevDayLast5mClose),
    });

    // Exact condition checks from the user's flowchart:
    //   LONG CHECK:  9:15 Candle Close > Previous Day Close
    //   SHORT CHECK: 9:15 Candle Open  < Previous Day Close
    longState.conditionMet = first5m.c > prevDayLast5mClose;
    shortState.conditionMet = first5m.o < prevDayLast5mClose;

    longState.stage = longState.conditionMet ? "WAITING_BREAKOUT" : "CONDITION_FAILED";
    shortState.stage = shortState.conditionMet ? "WAITING_BREAKOUT" : "CONDITION_FAILED";

    events.push({
        time: "09:20",
        branch: "LONG",
        step: "CONDITION_CHECK",
        message: longState.conditionMet
            ? `LONG check passed: 9:15 Close (${round2(first5m.c)}) > Prev Close (${round2(prevDayLast5mClose)})`
            : `LONG check failed: 9:15 Close (${round2(first5m.c)}) ≤ Prev Close (${round2(prevDayLast5mClose)})`,
        price: round2(first5m.c),
    });
    events.push({
        time: "09:20",
        branch: "SHORT",
        step: "CONDITION_CHECK",
        message: shortState.conditionMet
            ? `SHORT check passed: 9:15 Open (${round2(first5m.o)}) < Prev Close (${round2(prevDayLast5mClose)})`
            : `SHORT check failed: 9:15 Open (${round2(first5m.o)}) ≥ Prev Close (${round2(prevDayLast5mClose)})`,
        price: round2(first5m.o),
    });

    if (!longState.conditionMet && !shortState.conditionMet) {
        return {
            status: "NO_BIAS_MATCH",
            openingRange,
            prevDayLast5mClose: round2(prevDayLast5mClose),
            longState,
            shortState,
            entry: null,
            events,
            candles1m: clean1m,
        };
    }

    const orHigh = first5m.h;
    const orLow = first5m.l;

    // Pre-index completed 5m bars after 09:15–09:19 by their ending 1m timestamp
    // so we evaluate strictly chronologically with zero look-ahead bias.
    const postOr5mByEndT = new Map();
    for (const b5 of bars5m) {
        if (b5.hhmm <= "09:15") continue;
        // During a live session, don't treat the currently forming 5m bucket as closed yet.
        const isBucketComplete = !isLiveSession || nowMins == null || nowMins > b5.bucketEndMins;
        if (isBucketComplete) {
            postOr5mByEndT.set(b5.tEnd, b5);
        }
    }

    let entry = null;
    let prev1mAfterReturnLong = null;
    let prev1mAfterReturnShort = null;
    let longReturnMinuteT = null;
    let shortReturnMinuteT = null;

    for (const bar of clean1m) {
        const parts = barIsoParts(bar.t);
        if (parts.hhmm < "09:20") continue;

        // 1) Process 1-minute re-cross entry checks (only for bars strictly AFTER the 5m return-inside candle closed)
        if (!entry && longState.stage === "WAITING_1M_RECROSS" && bar.t > longReturnMinuteT) {
            const prev = prev1mAfterReturnLong;
            const crossedUp =
                crossMode === "touch"
                    ? bar.h > orHigh && (prev ? prev.h <= orHigh : bar.o <= orHigh)
                    : bar.c > orHigh && (prev ? prev.c <= orHigh : bar.o <= orHigh);
            prev1mAfterReturnLong = bar;

            if (crossedUp) {
                const triggerPrice = crossMode === "touch" ? Math.max(bar.o, orHigh) : bar.c;
                longState.entryTriggered = true;
                longState.entryAt = parts.hhmm;
                longState.entryPrice = round2(triggerPrice);
                longState.stage = "ENTERED";
                if (shortState.stage !== "CONDITION_FAILED") shortState.stage = "SKIPPED";

                const legs = selectRatioLegs({ side: "LONG", spot: triggerPrice, strikeStep });
                entry = {
                    side: "LONG",
                    time: parts.hhmm,
                    t: bar.t,
                    spot: round2(triggerPrice),
                    ...legs,
                };
                events.push({
                    time: parts.hhmm,
                    branch: "LONG",
                    step: "ENTRY_TRIGGERED",
                    message: `1-min candle crossed 9:15 High (${round2(orHigh)}) upward @ ${round2(triggerPrice)} → SELL 2× ${legs.shortLeg.strike} PE, BUY 1× ${legs.longLeg.strike} PE`,
                    price: round2(triggerPrice),
                });
                break;
            }
        }

        if (!entry && shortState.stage === "WAITING_1M_RECROSS" && bar.t > shortReturnMinuteT) {
            const prev = prev1mAfterReturnShort;
            const crossedDown =
                crossMode === "touch"
                    ? bar.l < orLow && (prev ? prev.l >= orLow : bar.o >= orLow)
                    : bar.c < orLow && (prev ? prev.c >= orLow : bar.o >= orLow);
            prev1mAfterReturnShort = bar;

            if (crossedDown) {
                const triggerPrice = crossMode === "touch" ? Math.min(bar.o, orLow) : bar.c;
                shortState.entryTriggered = true;
                shortState.entryAt = parts.hhmm;
                shortState.entryPrice = round2(triggerPrice);
                shortState.stage = "ENTERED";
                if (longState.stage !== "CONDITION_FAILED") longState.stage = "SKIPPED";

                const legs = selectRatioLegs({ side: "SHORT", spot: triggerPrice, strikeStep });
                entry = {
                    side: "SHORT",
                    time: parts.hhmm,
                    t: bar.t,
                    spot: round2(triggerPrice),
                    ...legs,
                };
                events.push({
                    time: parts.hhmm,
                    branch: "SHORT",
                    step: "ENTRY_TRIGGERED",
                    message: `1-min candle crossed 9:15 Low (${round2(orLow)}) downward @ ${round2(triggerPrice)} → SELL 2× ${legs.shortLeg.strike} CE, BUY 1× ${legs.longLeg.strike} CE`,
                    price: round2(triggerPrice),
                });
                break;
            }
        }

        // 2) Process breakout / breakdown on 1-minute resolution
        if (longState.stage === "WAITING_BREAKOUT" && bar.h > orHigh) {
            longState.breakoutSeen = true;
            longState.breakoutAt = parts.hhmm;
            longState.breakoutPrice = round2(bar.h);
            longState.stage = "WAITING_RETURN_INSIDE";
            events.push({
                time: parts.hhmm,
                branch: "LONG",
                step: "HIGH_BREAKOUT",
                message: `High breakout above 9:15 High (${round2(orHigh)}) — reached ${round2(bar.h)}`,
                price: round2(bar.h),
            });
        }
        if (shortState.stage === "WAITING_BREAKOUT" && bar.l < orLow) {
            shortState.breakoutSeen = true;
            shortState.breakoutAt = parts.hhmm;
            shortState.breakoutPrice = round2(bar.l);
            shortState.stage = "WAITING_RETURN_INSIDE";
            events.push({
                time: parts.hhmm,
                branch: "SHORT",
                step: "LOW_BREAKDOWN",
                message: `Low breakdown below 9:15 Low (${round2(orLow)}) — reached ${round2(bar.l)}`,
                price: round2(bar.l),
            });
        }

        // 3) Check if a 5-min candle just closed inside the Opening Range [orLow, orHigh]
        const closed5m = postOr5mByEndT.get(bar.t);
        if (closed5m) {
            const insideOR = closed5m.c >= orLow && closed5m.c <= orHigh;
            if (insideOR && longState.stage === "WAITING_RETURN_INSIDE") {
                longState.returnInsideSeen = true;
                longState.returnInsideAt = `${closed5m.hhmm}–${closed5m.endHHMM}`;
                longState.returnInsidePrice = round2(closed5m.c);
                longState.stage = "WAITING_1M_RECROSS";
                longReturnMinuteT = closed5m.tEnd;
                prev1mAfterReturnLong = bar;
                events.push({
                    time: parts.hhmm,
                    branch: "LONG",
                    step: "RETURN_INSIDE_OR",
                    message: `5-min candle (${closed5m.hhmm}) closed inside OR [${round2(orLow)}–${round2(orHigh)}] @ ${round2(closed5m.c)}`,
                    price: round2(closed5m.c),
                });
            }
            if (insideOR && shortState.stage === "WAITING_RETURN_INSIDE") {
                shortState.returnInsideSeen = true;
                shortState.returnInsideAt = `${closed5m.hhmm}–${closed5m.endHHMM}`;
                shortState.returnInsidePrice = round2(closed5m.c);
                shortState.stage = "WAITING_1M_RECROSS";
                shortReturnMinuteT = closed5m.tEnd;
                prev1mAfterReturnShort = bar;
                events.push({
                    time: parts.hhmm,
                    branch: "SHORT",
                    step: "RETURN_INSIDE_OR",
                    message: `5-min candle (${closed5m.hhmm}) closed inside OR [${round2(orLow)}–${round2(orHigh)}] @ ${round2(closed5m.c)}`,
                    price: round2(closed5m.c),
                });
            }
        }
    }

    let status = "NO_SETUP_TRIGGERED";
    if (entry) {
        status = "ENTRY_TRIGGERED";
    } else if (isLiveSession) {
        if (longState.stage === "WAITING_1M_RECROSS" || shortState.stage === "WAITING_1M_RECROSS") status = "WAITING_1M_RECROSS";
        else if (longState.stage === "WAITING_RETURN_INSIDE" || shortState.stage === "WAITING_RETURN_INSIDE") status = "WAITING_RETURN_INSIDE";
        else status = "WAITING_BREAKOUT";
    }

    return {
        status,
        openingRange,
        prevDayLast5mClose: round2(prevDayLast5mClose),
        longState,
        shortState,
        entry,
        events,
        candles1m: clean1m,
    };
}

/**
 * Evaluates Combined Spread MTM on minute-by-minute leg price series:
 *   MTM (pts) = 2 * (shortEntry - shortNow) + 1 * (longNow - longEntry)
 * Exits BOTH legs immediately when mtm >= +targetPts or mtm <= -stopLossPts,
 * or at EOD (15:25 IST) if session has completed.
 */
function simulateSpreadMtm({
    entry,
    shortBarsMap,
    longBarsMap,
    candles1m,
    targetPts = DEFAULT_TARGET_PTS,
    stopLossPts = DEFAULT_STOP_LOSS_PTS,
    lotSize = 1,
    lotMultiplier = 1,
    isLiveSession = false,
}) {
    const postBars = candles1m.filter((b) => b.t >= entry.t);
    const shortEntryBar = shortBarsMap.get(entry.t);
    const longEntryBar = longBarsMap.get(entry.t);

    const shortEntryPrice = shortEntryBar?.price;
    const longEntryPrice = longEntryBar?.price;
    if (!(shortEntryPrice > 0) || !(longEntryPrice > 0)) {
        return {
            available: false,
            reason: "Option prices missing at entry timestamp",
            curve: [],
            exit: null,
        };
    }

    const totalShortQty = entry.shortLeg.lots * lotMultiplier * lotSize;
    const totalLongQty = entry.longLeg.lots * lotMultiplier * lotSize;
    const netEntryCreditPts = 2 * shortEntryPrice - longEntryPrice;

    let lastShortPrice = shortEntryPrice;
    let lastLongPrice = longEntryPrice;
    let peakMtmPts = 0;
    let troughMtmPts = 0;
    let exit = null;
    const curve = [];

    for (const bar of postBars) {
        const parts = barIsoParts(bar.t);
        const sBar = shortBarsMap.get(bar.t);
        const lBar = longBarsMap.get(bar.t);
        if (sBar?.price > 0) lastShortPrice = sBar.price;
        if (lBar?.price > 0) lastLongPrice = lBar.price;

        const mtmPts = 2 * (shortEntryPrice - lastShortPrice) + (lastLongPrice - longEntryPrice);
        const mtmRupees = mtmPts * lotSize * lotMultiplier;
        peakMtmPts = Math.max(peakMtmPts, mtmPts);
        troughMtmPts = Math.min(troughMtmPts, mtmPts);

        curve.push({
            time: parts.hhmm,
            t: bar.t,
            spot: round2(bar.c),
            shortPrice: round2(lastShortPrice),
            longPrice: round2(lastLongPrice),
            mtmPts: round2(mtmPts),
            mtmRupees: round2(mtmRupees),
        });

        if (bar.t === entry.t) continue;

        if (mtmPts >= targetPts) {
            exit = {
                reason: "PROFIT_TARGET",
                label: `TARGET +${targetPts} HIT`,
                time: parts.hhmm,
                t: bar.t,
                spot: round2(bar.c),
                shortPrice: round2(lastShortPrice),
                longPrice: round2(lastLongPrice),
                mtmPts: round2(mtmPts),
                mtmRupees: round2(mtmRupees),
            };
            break;
        }
        if (mtmPts <= -stopLossPts) {
            exit = {
                reason: "STOP_LOSS",
                label: `STOP LOSS -${stopLossPts} HIT`,
                time: parts.hhmm,
                t: bar.t,
                spot: round2(bar.c),
                shortPrice: round2(lastShortPrice),
                longPrice: round2(lastLongPrice),
                mtmPts: round2(mtmPts),
                mtmRupees: round2(mtmRupees),
            };
            break;
        }
        if (!isLiveSession && parts.hhmm >= EOD_EXIT_HHMM) {
            exit = {
                reason: "EOD_SQUAREOFF",
                label: `EOD EXIT (${EOD_EXIT_HHMM})`,
                time: parts.hhmm,
                t: bar.t,
                spot: round2(bar.c),
                shortPrice: round2(lastShortPrice),
                longPrice: round2(lastLongPrice),
                mtmPts: round2(mtmPts),
                mtmRupees: round2(mtmRupees),
            };
            break;
        }
    }

    const latest = curve[curve.length - 1] || {
        time: entry.time,
        spot: entry.spot,
        shortPrice: round2(shortEntryPrice),
        longPrice: round2(longEntryPrice),
        mtmPts: 0,
        mtmRupees: 0,
    };

    if (!exit && !isLiveSession && postBars.length > 0) {
        exit = {
            reason: "EOD_SQUAREOFF",
            label: `EOD EXIT (${latest.time})`,
            time: latest.time,
            t: latest.t,
            spot: latest.spot,
            shortPrice: latest.shortPrice,
            longPrice: latest.longPrice,
            mtmPts: latest.mtmPts,
            mtmRupees: latest.mtmRupees,
        };
    }

    const finalShortPrice = exit ? exit.shortPrice : latest.shortPrice;
    const finalLongPrice = exit ? exit.longPrice : latest.longPrice;
    const finalMtmPts = exit ? exit.mtmPts : latest.mtmPts;
    const finalMtmRupees = exit ? exit.mtmRupees : latest.mtmRupees;

    return {
        available: true,
        isClosed: Boolean(exit),
        targetPts,
        stopLossPts,
        lotSize,
        lotMultiplier,
        netEntryCreditPts: round2(netEntryCreditPts),
        currentMtmPts: finalMtmPts,
        currentMtmRupees: finalMtmRupees,
        peakMtmPts: round2(peakMtmPts),
        troughMtmPts: round2(troughMtmPts),
        legs: [
            {
                ...entry.shortLeg,
                qty: totalShortQty,
                entryPrice: round2(shortEntryPrice),
                exitPrice: exit ? exit.shortPrice : null,
                ltp: finalShortPrice,
                pnlPts: round2(2 * (shortEntryPrice - finalShortPrice)),
                pnlRupees: round2((shortEntryPrice - finalShortPrice) * totalShortQty),
            },
            {
                ...entry.longLeg,
                qty: totalLongQty,
                entryPrice: round2(longEntryPrice),
                exitPrice: exit ? exit.longPrice : null,
                ltp: finalLongPrice,
                pnlPts: round2(finalLongPrice - longEntryPrice),
                pnlRupees: round2((finalLongPrice - longEntryPrice) * totalLongQty),
            },
        ],
        exit,
        curve,
    };
}

function buildBsOptionMap({ candles1m, strike, right, expiry, iv = DEFAULT_BS_IV }) {
    const map = new Map();
    const bsRight = right === "PE" ? "put" : "call";
    for (const bar of candles1m) {
        const parts = barIsoParts(bar.t);
        const nowFake = new Date(`${parts.date}T${parts.time}+05:30`);
        const expiryDate = expiry ? new Date(`${expiry}T15:30:00+05:30`) : new Date(nowFake.getTime() + 4 * 86400000);
        const tYears = Math.max((expiryDate.getTime() - nowFake.getTime()) / (365 * 24 * 3600 * 1000), 1 / (365 * 24 * 4));
        const price = bs.bsPrice({ spot: bar.c, strike, t: tYears, vol: iv, right: bsRight });
        map.set(bar.t, { price: Math.max(0.05, round2(price)) });
    }
    return map;
}

function groupCandlesByDate(rawBars) {
    const byDate = new Map();
    for (const b of rawBars || []) {
        const { date, hhmm } = barIsoParts(b.t);
        if (hhmm < "09:15" || hhmm > "15:29") continue;
        if (!byDate.has(date)) byDate.set(date, []);
        byDate.get(date).push(b);
    }
    for (const [, arr] of byDate) arr.sort((a, b) => a.t - b.t);
    return byDate;
}

async function resolveOptionMeta(symbol, requestedExpiry, asOfDate) {
    const cfg = getSymbolConfig(symbol);
    let lotSize = null;
    try {
        lotSize = await lotSizeHistoryService.getLotSizeAsOf(cfg.symbol, asOfDate || instrumentMaster.todayIst());
    } catch {
        lotSize = null;
    }
    if (!lotSize) {
        try {
            lotSize = marketCache.getLotSize(cfg.symbol);
        } catch {
            lotSize = null;
        }
    }

    try {
        const chain = await optionChainService.getOptionChain(cfg.symbol, requestedExpiry || undefined, false);
        const expiries = Array.isArray(chain?.availableExpiries)
            ? chain.availableExpiries
            : Array.isArray(chain?.expiries)
              ? chain.expiries
              : [];
        const activeExpiry =
            requestedExpiry && expiries.includes(requestedExpiry)
                ? requestedExpiry
                : chain?.selectedExpiry || chain?.expiry || expiries[0] || null;
        const resolvedLotSize =
            Number(lotSize || chain?.lotSize || cfg.defaultLotSize) || cfg.defaultLotSize;
        const ivByStrike = new Map();
        const ltpByStrike = new Map();
        for (const row of chain?.rows || []) {
            const s = Number(row.strike);
            if (Number.isFinite(row.iv) && row.iv > 0) ivByStrike.set(s, row.iv / 100);
            if (row.ce?.ltp > 0) ltpByStrike.set(`${s}|CE`, Number(row.ce.ltp));
            if (row.pe?.ltp > 0) ltpByStrike.set(`${s}|PE`, Number(row.pe.ltp));
        }
        return {
            lotSize: resolvedLotSize,
            expiry: activeExpiry,
            expiries,
            ivByStrike,
            ltpByStrike,
            strikeStep: cfg.strikeStep,
            source: chain?.source || "option-chain",
        };
    } catch {
        return {
            lotSize: Number(lotSize || cfg.defaultLotSize) || cfg.defaultLotSize,
            expiry: requestedExpiry || null,
            expiries: [],
            ivByStrike: new Map(),
            ltpByStrike: new Map(),
            strikeStep: cfg.strikeStep,
            source: "fallback",
        };
    }
}

async function fetchAvailableAlgoDates(symbol = "NIFTY") {
    const cfg = getSymbolConfig(symbol);
    const [rawBars, backtestDates] = await Promise.all([
        profitHunterService.getTvRawBars(cfg.symbol, true).catch(() => []),
        algoHistoryHelper.getAvailableBacktestDates(cfg.symbol),
    ]);
    const byDate = groupCandlesByDate(rawBars);
    const recentDates = [...byDate.keys()].sort().reverse();
    const dates = [...new Set([...recentDates, ...backtestDates])].sort().reverse();
    return {
        symbol: cfg.symbol,
        label: cfg.label,
        dates,
        recentDates,
        backtestDates,
        latestDate: dates[0] || null,
        marketOpen: marketHours.isTradingTime(),
    };
}

/**
 * Full end-to-end evaluation for a symbol & trading date (live or replay).
 */
async function evaluateSymbolAlgo({
    symbol = "NIFTY",
    date = null,
    expiry = null,
    targetPts = DEFAULT_TARGET_PTS,
    stopLossPts = DEFAULT_STOP_LOSS_PTS,
    lotMultiplier = 1,
    crossMode = "close",
    includeRecentScan = false,
} = {}) {
    const cfg = getSymbolConfig(symbol);
    const safeTarget = Math.max(1, Number(targetPts) || DEFAULT_TARGET_PTS);
    const safeSL = Math.max(1, Number(stopLossPts) || DEFAULT_STOP_LOSS_PTS);
    const safeLots = Math.max(1, Math.min(100, Math.floor(Number(lotMultiplier) || 1)));
    const safeCrossMode = crossMode === "touch" ? "touch" : "close";

    const [rawBars, optMeta, backtestDates] = await Promise.all([
        profitHunterService.getTvRawBars(cfg.symbol, true).catch(() => []),
        resolveOptionMeta(cfg.symbol, expiry, date || todayIstStr()),
        algoHistoryHelper.getAvailableBacktestDates(cfg.symbol),
    ]);

    const byDate = groupCandlesByDate(rawBars);
    const allDatesAsc = [...byDate.keys()].sort();
    const recentDates = [...allDatesAsc].reverse();
    const availableDates = [...new Set([...recentDates, ...backtestDates])].sort().reverse();

    if (!allDatesAsc.length && !backtestDates.length) {
        return {
            available: false,
            symbol: cfg.symbol,
            label: cfg.label,
            error: `No candle or backtest data available for ${cfg.symbol}.`,
            availableDates: [],
            recentDates: [],
            backtestDates: [],
            expiries: optMeta.expiries,
        };
    }

    let selectedDate = date || recentDates[0] || backtestDates[0];
    let dayCandles1m = byDate.get(selectedDate) || [];
    let prevDate = null;
    let prevCandle5m = null;
    let isBacktestMode = false;
    let activeExpiry = optMeta.expiry;
    let activeExpiries = optMeta.expiries;

    if (dayCandles1m.length > 0) {
        const dateIdx = allDatesAsc.indexOf(selectedDate);
        prevDate = dateIdx > 0 ? allDatesAsc[dateIdx - 1] : null;
        prevCandle5m = prevDate ? getPrevDayLast5mCandle(byDate.get(prevDate)) : null;
    } else if (selectedDate) {
        // Fallback to stored historical backtest data via historyStore (MySQL / DuckDB / hyparquet)
        const hist = await algoHistoryHelper.loadHistoricalSpotBars(cfg.symbol, selectedDate);
        if (hist.dayBars.length > 0) {
            dayCandles1m = hist.dayBars;
            prevDate = hist.prevDate;
            prevCandle5m = hist.prevDayBars.length ? getPrevDayLast5mCandle(hist.prevDayBars) : null;
            isBacktestMode = true;
        } else if (allDatesAsc.length > 0) {
            selectedDate = allDatesAsc[allDatesAsc.length - 1];
            dayCandles1m = byDate.get(selectedDate) || [];
            const dateIdx = allDatesAsc.indexOf(selectedDate);
            prevDate = dateIdx > 0 ? allDatesAsc[dateIdx - 1] : null;
            prevCandle5m = prevDate ? getPrevDayLast5mCandle(byDate.get(prevDate)) : null;
        }
    }

    const today = todayIstStr();
    const isMarketOpen = marketHours.isTradingTime();
    const isLiveSession = selectedDate === today && isMarketOpen;

    const signal = detectOrbEntrySignal({
        candles1m: dayCandles1m,
        prevDayLast5mClose: prevCandle5m ? prevCandle5m.c : null,
        strikeStep: cfg.strikeStep,
        crossMode: safeCrossMode,
        isLiveSession,
        nowHHMM: isLiveSession ? currentIstHHMM() : null,
    });

    let spread = null;
    let margin = null;
    let pricingSource = "none";

    if (signal.entry) {
        const { entry } = signal;
        const targetExpiry = optMeta.expiry;
        let shortBars = [];
        let longBars = [];

        if (isBacktestMode) {
            const [sHist, lHist] = await Promise.all([
                algoHistoryHelper.loadHistoricalOptionBars({ symbol: cfg.symbol, date: selectedDate, strike: entry.shortLeg.strike, right: entry.right, preferredExpiry: expiry }),
                algoHistoryHelper.loadHistoricalOptionBars({ symbol: cfg.symbol, date: selectedDate, strike: entry.longLeg.strike, right: entry.right, preferredExpiry: expiry }),
            ]);
            if (sHist.expiry) {
                activeExpiry = sHist.expiry;
                activeExpiries = sHist.expiries;
            }
            shortBars = sHist.bars;
            longBars = lHist.bars;
        } else if (targetExpiry) {
            [shortBars, longBars] = await Promise.all([
                upstoxOptionChainService
                    .getUpstoxOptionContractBars(
                        { underlying: cfg.symbol, expiry: targetExpiry, strike: entry.shortLeg.strike, right: entry.right },
                        true
                    )
                    .catch(() => []),
                upstoxOptionChainService
                    .getUpstoxOptionContractBars(
                        { underlying: cfg.symbol, expiry: targetExpiry, strike: entry.longLeg.strike, right: entry.right },
                        true
                    )
                    .catch(() => []),
            ]);
        }

        const shortBarsMap = new Map();
        const longBarsMap = new Map();
        for (const b of shortBars) {
            if (barIsoParts(b.t).date === selectedDate && b.c > 0) shortBarsMap.set(b.t, { price: b.c });
        }
        for (const b of longBars) {
            if (barIsoParts(b.t).date === selectedDate && b.c > 0) longBarsMap.set(b.t, { price: b.c });
        }

        const hasRealEntryBars = shortBarsMap.has(entry.t) && longBarsMap.has(entry.t);
        if (hasRealEntryBars) {
            pricingSource = isBacktestMode ? "stored_option_chain_1m" : "upstox_real_option_1m";
            spread = simulateSpreadMtm({
                entry,
                shortBarsMap,
                longBarsMap,
                candles1m: signal.candles1m,
                targetPts: safeTarget,
                stopLossPts: safeSL,
                lotSize: optMeta.lotSize,
                lotMultiplier: safeLots,
                isLiveSession,
            });
        } else {
            // Explicit Black-Scholes estimate ONLY when historical/expired contracts have no real Upstox 1m bars.
            pricingSource = "estimated_black_scholes";
            const shortIv = optMeta.ivByStrike.get(entry.shortLeg.strike) || optMeta.ivByStrike.get(entry.atm) || DEFAULT_BS_IV;
            const longIv = optMeta.ivByStrike.get(entry.longLeg.strike) || shortIv;
            const bsShortMap = buildBsOptionMap({
                candles1m: signal.candles1m,
                strike: entry.shortLeg.strike,
                right: entry.right,
                expiry: targetExpiry && targetExpiry >= selectedDate ? targetExpiry : null,
                iv: shortIv,
            });
            const bsLongMap = buildBsOptionMap({
                candles1m: signal.candles1m,
                strike: entry.longLeg.strike,
                right: entry.right,
                expiry: targetExpiry && targetExpiry >= selectedDate ? targetExpiry : null,
                iv: longIv,
            });
            spread = simulateSpreadMtm({
                entry,
                shortBarsMap: bsShortMap,
                longBarsMap: bsLongMap,
                candles1m: signal.candles1m,
                targetPts: safeTarget,
                stopLossPts: safeSL,
                lotSize: optMeta.lotSize,
                lotMultiplier: safeLots,
                isLiveSession,
            });
        }

        if (spread?.exit) {
            signal.events.push({
                time: spread.exit.time,
                branch: entry.side,
                step: spread.exit.reason,
                message: `${spread.exit.label} — Exit both legs @ MTM ${spread.exit.mtmPts >= 0 ? "+" : ""}${spread.exit.mtmPts} pts (₹${spread.exit.mtmRupees.toLocaleString("en-IN")})`,
                price: spread.exit.spot,
            });
        }

        // Compute NSE SPAN margin for the exact ratio spread when expiry is active in SPAN file
        if (targetExpiry) {
            try {
                const spanRes = await spanMarginService.calculateMargin({
                    symbol: cfg.symbol,
                    spot: entry.spot,
                    legs: [
                        {
                            expiry: targetExpiry,
                            strike: entry.shortLeg.strike,
                            type: entry.right,
                            action: "SELL",
                            lots: entry.shortLeg.lots * safeLots,
                            lotSize: optMeta.lotSize,
                        },
                        {
                            expiry: targetExpiry,
                            strike: entry.longLeg.strike,
                            type: entry.right,
                            action: "BUY",
                            lots: entry.longLeg.lots * safeLots,
                            lotSize: optMeta.lotSize,
                        },
                    ],
                });
                if (spanRes?.available) {
                    margin = spanRes;
                }
            } catch {
                margin = null;
            }
        }
    }

    // Determine final top-level status
    let overallStatus = signal.status;
    if (spread?.available) {
        if (spread.exit) overallStatus = "TRADE_CLOSED";
        else overallStatus = "IN_TRADE";
    }

    // Optional quick multi-day signal scan over the most recent 10 trading days (spot state machine only — fast!)
    let recentScan = null;
    if (includeRecentScan) {
        recentScan = [];
        const scanStart = Math.max(1, allDatesAsc.length - 10);
        for (let i = allDatesAsc.length - 1; i >= scanStart; i--) {
            const d = allDatesAsc[i];
            const prevD = allDatesAsc[i - 1];
            const prev5 = getPrevDayLast5mCandle(byDate.get(prevD));
            const res = detectOrbEntrySignal({
                candles1m: byDate.get(d),
                prevDayLast5mClose: prev5 ? prev5.c : null,
                strikeStep: cfg.strikeStep,
                crossMode: safeCrossMode,
                isLiveSession: d === today && isMarketOpen,
                nowHHMM: d === today && isMarketOpen ? currentIstHHMM() : null,
            });
            recentScan.push({
                date: d,
                prevClose: prev5 ? round2(prev5.c) : null,
                orHigh: res.openingRange?.high ?? null,
                orLow: res.openingRange?.low ?? null,
                orOpen: res.openingRange?.open ?? null,
                orClose: res.openingRange?.close ?? null,
                longCheck: res.longState.conditionMet,
                shortCheck: res.shortState.conditionMet,
                signal: res.entry ? res.entry.side : "NONE",
                entryTime: res.entry?.time ?? null,
                entrySpot: res.entry?.spot ?? null,
                status: res.status,
            });
        }
    }

    const lastBar = signal.candles1m[signal.candles1m.length - 1] || null;
    const spotSeries = signal.candles1m.map((b) => {
        const p = barIsoParts(b.t);
        return { time: p.hhmm, close: round2(b.c), high: round2(b.h), low: round2(b.l) };
    });

    return {
        available: true,
        executionMode: "PAPER_SIMULATED",
        symbol: cfg.symbol,
        label: cfg.label,
        strikeStep: cfg.strikeStep,
        lotSize: optMeta.lotSize,
        lotMultiplier: safeLots,
        date: selectedDate,
        prevDate,
        prevDayLast5mCandle: prevCandle5m
            ? {
                  date: prevCandle5m.date,
                  time: `${prevCandle5m.hhmm}–${prevCandle5m.endHHMM}`,
                  close: round2(prevCandle5m.c),
              }
            : null,
        availableDates,
        recentDates,
        backtestDates,
        isBacktestMode,
        expiry: activeExpiry,
        expiries: activeExpiries,
        crossMode: safeCrossMode,
        targetPts: safeTarget,
        stopLossPts: safeSL,
        isMarketOpen,
        isLiveSession,
        lastSpot: lastBar ? round2(lastBar.c) : null,
        lastBarTime: lastBar ? barIsoParts(lastBar.t).hhmm : null,
        overallStatus,
        openingRange: signal.openingRange,
        longState: signal.longState,
        shortState: signal.shortState,
        entry: signal.entry,
        spread,
        pricingSource,
        margin,
        events: signal.events,
        spotSeries,
        recentScan,
        updatedAt: new Date().toISOString(),
    };
}

module.exports = {
    SYMBOL_CONFIG,
    aggregate1mTo5m,
    getPrevDayLast5mCandle,
    selectRatioLegs,
    detectOrbEntrySignal,
    simulateSpreadMtm,
    fetchAvailableAlgoDates,
    evaluateSymbolAlgo,
};
