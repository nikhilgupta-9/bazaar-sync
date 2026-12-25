// server/services/fibAlgoService.js
//
// Reverse Fibonacci 2nd OTM Option Selling Algo Engine:
//
//   MARKET OPEN – 9:15 AM
//     -> WAIT UNTIL 11:00 AM
//     -> SELECT 2nd OTM OPTION (both 2nd OTM CE & 2nd OTM PE from 11:00 AM ATM spot)
//     -> SELECT OPTION PREMIUM (real Upstox 1-min option candles; BS labeled fallback only if unavailable)
//     -> DRAW REVERSE FIBONACCI ON FULL-DAY RANGE (9:15–11:00 AM High/Low of that option's premium):
//          0.000 = High
//          0.236 = High - 0.236 * Range   (SL reference)
//          0.382 = High - 0.382 * Range   (SHORT ENTRY when premium moves UP & touches 0.382)
//          0.500 = High - 0.500 * Range   (TARGET: buy back to book profit)
//          SL    = fib236 + 0.5 * (High - fib236)   [default "half_zone" — halfway above 0.236 toward High]
//                  OR fib236 + 0.5 * Range          ["half_full_range"]
//     -> MONITOR PREMIUM PRICE (11:00 AM – 2:00 PM IST):
//          TARGET (<= 0.500) -> BUY TO EXIT (BOOK PROFIT)
//          SL     (>= SL)    -> BUY TO EXIT (STOP LOSS)
//     -> 2:00 PM CUTOFF:
//          Close any open position at 14:00 IST; NO FRESH ENTRY at or after 14:00 IST.
//
// Strictly analysis / paper-simulated execution — NEVER places real broker orders.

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

const WAIT_UNTIL_HHMM = "11:00";
const CUTOFF_HHMM = "14:00";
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

function barIsoParts(tSec) {
    const iso = new Date(tSec * 1000).toISOString();
    return {
        date: iso.slice(0, 10),
        time: iso.slice(11, 19),
        hhmm: iso.slice(11, 16),
    };
}

function todayIstStr() {
    const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
    return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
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
 * Draws Reverse Fibonacci levels on an option premium's [low, high] range:
 *   0.000 = High
 *   0.236 = High - 0.236 * Range
 *   0.382 = High - 0.382 * Range  (SHORT ENTRY)
 *   0.500 = High - 0.500 * Range  (TARGET — lower price = profit for option seller)
 *   0.618 = High - 0.618 * Range
 *   1.000 = Low
 *
 * SL Modes:
 *   - "half_zone" (default): fib236 + 0.5 * (High - fib236) = High - 0.118 * Range
 *   - "half_full_range":     fib236 + 0.5 * Range
 */
function computeReverseFibLevels(high, low, slMode = "half_zone") {
    const h = Number(high);
    const l = Number(low);
    const range = Math.max(0, h - l);
    const fib0 = h;
    const fib236 = h - 0.236 * range;
    const fib382 = h - 0.382 * range;
    const fib500 = h - 0.5 * range;
    const fib618 = h - 0.618 * range;
    const fib1000 = l;
    const slLevel = slMode === "half_full_range" ? fib236 + 0.5 * range : fib236 + 0.5 * (h - fib236);

    return {
        high: round2(h),
        low: round2(l),
        range: round2(range),
        slMode: slMode === "half_full_range" ? "half_full_range" : "half_zone",
        fib0: round2(fib0),
        fib236: round2(fib236),
        fib382: round2(fib382),
        fib500: round2(fib500),
        fib618: round2(fib618),
        fib1000: round2(fib1000),
        entryLevel: round2(fib382),
        targetLevel: round2(fib500),
        slLevel: round2(slLevel),
    };
}

/**
 * Pure, deterministic simulator for ONE 2nd OTM option contract (CE or PE).
 * Range is built from 09:15 up to 11:00 IST (11:00 exclusive, so bars 09:15..10:59).
 * Trading window is 11:00..13:59 IST. Any open trade closes at 14:00 IST cutoff.
 */
function runReverseFibOnOptionBars({
    optionBars1m,
    right,
    strike,
    lotSize = 1,
    lotMultiplier = 1,
    slMode = "half_zone",
    isLiveSession = false,
}) {
    const clean = [...(optionBars1m || [])]
        .filter((b) => b && Number.isFinite(b.t) && b.h > 0 && b.l > 0 && b.c > 0)
        .sort((a, b) => a.t - b.t)
        .filter((b) => {
            const { hhmm } = barIsoParts(b.t);
            return hhmm >= "09:15" && hhmm <= "15:29";
        });

    const events = [];
    const qty = lotSize * lotMultiplier;

    const preBars = clean.filter((b) => barIsoParts(b.t).hhmm < WAIT_UNTIL_HHMM);
    const windowBars = clean.filter((b) => {
        const hhmm = barIsoParts(b.t).hhmm;
        return hhmm >= WAIT_UNTIL_HHMM && hhmm <= CUTOFF_HHMM;
    });

    if (!preBars.length) {
        return {
            right,
            strike,
            status: "WAITING_DATA",
            fib: null,
            entry: null,
            exit: null,
            pnlPts: 0,
            pnlRupees: 0,
            currentLtp: null,
            events,
            series: [],
        };
    }

    const lastBar = clean[clean.length - 1];
    const lastHHMM = barIsoParts(lastBar.t).hhmm;
    const isPast11 = !isLiveSession || lastHHMM >= WAIT_UNTIL_HHMM;

    let rangeHigh = -Infinity;
    let rangeLow = Infinity;
    for (const b of preBars) {
        if (b.h > rangeHigh) rangeHigh = b.h;
        if (b.l < rangeLow) rangeLow = b.l;
    }

    const fib = computeReverseFibLevels(rangeHigh, rangeLow, slMode);
    events.push({
        time: "11:00",
        side: right,
        step: "RANGE_FIB",
        message: `2nd OTM ${strike} ${right} (9:15–11:00) Range: Low ${fib.low} – High ${fib.high} | Entry 0.382: ${fib.entryLevel} | Target 0.500: ${fib.targetLevel} | SL: ${fib.slLevel}`,
    });

    if (!isPast11 || !(fib.range > 0)) {
        return {
            right,
            strike,
            status: isPast11 ? "NO_RANGE" : "WAITING_11AM",
            fib,
            entry: null,
            exit: null,
            pnlPts: 0,
            pnlRupees: 0,
            currentLtp: round2(lastBar.c),
            events,
            series: clean
                .filter((b) => barIsoParts(b.t).hhmm <= CUTOFF_HHMM)
                .map((b) => ({ time: barIsoParts(b.t).hhmm, price: round2(b.c), high: round2(b.h), low: round2(b.l) })),
        };
    }

    let entry = null;
    let exit = null;
    // To verify "PREMIUM MOVES UP -> TOUCHES FIB 0.382", track whether price was below 0.382 at/after 11:00
    // (or moved up from below 0.382 to touch >= 0.382). If bar itself opens below and crosses up, counts immediately!
    let sawBelowEntry = false;
    let prevBar = preBars[preBars.length - 1];

    for (const bar of windowBars) {
        const parts = barIsoParts(bar.t);

        // Enforce 2:00 PM hard cutoff: NO fresh entry at or after 14:00, and force close any open position!
        if (parts.hhmm >= CUTOFF_HHMM) {
            if (entry && !exit) {
                const pnlPts = round2(entry.price - bar.c);
                const pnlRupees = round2(pnlPts * qty);
                exit = {
                    reason: "CUTOFF_1400",
                    label: "2:00 PM CUTOFF EXIT",
                    time: parts.hhmm,
                    price: round2(bar.c),
                    pnlPts,
                    pnlRupees,
                };
                events.push({
                    time: parts.hhmm,
                    side: right,
                    step: "CUTOFF_EXIT",
                    message: `2:00 PM cutoff reached — Buy to exit ${strike} ${right} @ ${round2(bar.c)} (${pnlPts >= 0 ? "+" : ""}${pnlPts} pts / ₹${pnlRupees.toLocaleString("en-IN")})`,
                });
            }
            break;
        }

        if (!entry) {
            if (prevBar.c < fib.entryLevel || bar.l < fib.entryLevel || bar.o < fib.entryLevel) {
                sawBelowEntry = true;
            }
            // Touches Fib 0.382 moving upward
            if (sawBelowEntry && bar.h >= fib.entryLevel) {
                const entryPrice = Math.max(bar.o, fib.entryLevel);
                entry = {
                    action: "SELL",
                    right,
                    strike,
                    time: parts.hhmm,
                    price: round2(entryPrice),
                    lots: lotMultiplier,
                    qty,
                };
                events.push({
                    time: parts.hhmm,
                    side: right,
                    step: "SHORT_ENTRY",
                    message: `Premium moved up & touched Fib 0.382 (${fib.entryLevel}) — SELL ${lotMultiplier}L ${strike} ${right} @ ${round2(entryPrice)}`,
                });
                // Check same-bar target/SL only on subsequent bars to avoid intra-minute lookahead bias
                prevBar = bar;
                continue;
            }
        } else if (!exit) {
            // Short option: Target hits when premium DROPS to <= fib500; SL hits when premium RISES to >= slLevel
            const hitTarget = bar.l <= fib.targetLevel;
            const hitSL = bar.h >= fib.slLevel;

            // Conservative tie-breaker if a single volatile 1m bar hits both: assume SL hit first
            if (hitSL) {
                const exitPrice = round2(Math.max(bar.o, fib.slLevel));
                const pnlPts = round2(entry.price - exitPrice);
                const pnlRupees = round2(pnlPts * qty);
                exit = {
                    reason: "STOP_LOSS",
                    label: "SL HIT (FIB 0.236+½)",
                    time: parts.hhmm,
                    price: exitPrice,
                    pnlPts,
                    pnlRupees,
                };
                events.push({
                    time: parts.hhmm,
                    side: right,
                    step: "STOP_LOSS",
                    message: `SL crossed (${fib.slLevel}) — Buy to exit ${strike} ${right} @ ${exitPrice} (${pnlPts >= 0 ? "+" : ""}${pnlPts} pts / ₹${pnlRupees.toLocaleString("en-IN")})`,
                });
                break;
            }
            if (hitTarget) {
                const exitPrice = round2(Math.min(bar.o, fib.targetLevel));
                const pnlPts = round2(entry.price - exitPrice);
                const pnlRupees = round2(pnlPts * qty);
                exit = {
                    reason: "PROFIT_TARGET",
                    label: "TARGET HIT (FIB 0.500)",
                    time: parts.hhmm,
                    price: exitPrice,
                    pnlPts,
                    pnlRupees,
                };
                events.push({
                    time: parts.hhmm,
                    side: right,
                    step: "TARGET_HIT",
                    message: `Target Fib 0.500 (${fib.targetLevel}) hit — Buy to exit ${strike} ${right} @ ${exitPrice} (+${pnlPts} pts / ₹${pnlRupees.toLocaleString("en-IN")})`,
                });
                break;
            }
        }

        prevBar = bar;
    }

    // Completed session where entry happened before 14:00 but data ended before an explicit 14:00 bar
    if (entry && !exit && !isLiveSession && windowBars.length > 0) {
        const lastW = windowBars[windowBars.length - 1];
        const parts = barIsoParts(lastW.t);
        const pnlPts = round2(entry.price - lastW.c);
        const pnlRupees = round2(pnlPts * qty);
        exit = {
            reason: "CUTOFF_1400",
            label: `CUTOFF EXIT (${parts.hhmm})`,
            time: parts.hhmm,
            price: round2(lastW.c),
            pnlPts,
            pnlRupees,
        };
        events.push({
            time: parts.hhmm,
            side: right,
            step: "CUTOFF_EXIT",
            message: `Session closed before target/SL — Buy to exit ${strike} ${right} @ ${round2(lastW.c)} (${pnlPts >= 0 ? "+" : ""}${pnlPts} pts)`,
        });
    }

    const latestPrice = round2(
        exit ? exit.price : windowBars.length ? windowBars[windowBars.length - 1].c : lastBar.c
    );
    const livePnlPts = entry ? round2(exit ? exit.pnlPts : entry.price - latestPrice) : 0;
    const livePnlRupees = entry ? round2(exit ? exit.pnlRupees : livePnlPts * qty) : 0;

    let status = "NO_TOUCH";
    if (exit) status = "TRADE_COMPLETED";
    else if (entry) status = "IN_TRADE";
    else if (isLiveSession && lastHHMM < CUTOFF_HHMM) status = "WAITING_FIB_382";

    const series = clean
        .filter((b) => barIsoParts(b.t).hhmm <= "14:15")
        .map((b) => ({
            time: barIsoParts(b.t).hhmm,
            price: round2(b.c),
            high: round2(b.h),
            low: round2(b.l),
        }));

    return {
        right,
        strike,
        status,
        fib,
        entry,
        exit,
        pnlPts: livePnlPts,
        pnlRupees: livePnlRupees,
        currentLtp: latestPrice,
        events,
        series,
    };
}

function buildBsOptionBars({ spotCandles, strike, right, expiry, iv = DEFAULT_BS_IV }) {
    const bsRight = right === "PE" ? "put" : "call";
    return spotCandles.map((b) => {
        const p = barIsoParts(b.t);
        const nowFake = new Date(`${p.date}T${p.time}+05:30`);
        const expiryDate = expiry ? new Date(`${expiry}T15:30:00+05:30`) : new Date(nowFake.getTime() + 4 * 86400000);
        const tYears = Math.max((expiryDate.getTime() - nowFake.getTime()) / (365 * 24 * 3600 * 1000), 1 / (365 * 24 * 4));
        const o = Math.max(0.05, bs.bsPrice({ spot: b.o, strike, t: tYears, vol: iv, right: bsRight }));
        const h = Math.max(0.05, bs.bsPrice({ spot: right === "CE" ? b.h : b.l, strike, t: tYears, vol: iv, right: bsRight }));
        const l = Math.max(0.05, bs.bsPrice({ spot: right === "CE" ? b.l : b.h, strike, t: tYears, vol: iv, right: bsRight }));
        const c = Math.max(0.05, bs.bsPrice({ spot: b.c, strike, t: tYears, vol: iv, right: bsRight }));
        return {
            t: b.t,
            o: round2(o),
            h: round2(Math.max(o, h, l, c)),
            l: round2(Math.min(o, h, l, c)),
            c: round2(c),
        };
    });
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
        const ivByStrike = new Map();
        for (const row of chain?.rows || []) {
            if (Number.isFinite(row.iv) && row.iv > 0) ivByStrike.set(Number(row.strike), row.iv / 100);
        }
        return {
            lotSize: Number(lotSize || chain?.lotSize || cfg.defaultLotSize) || cfg.defaultLotSize,
            expiry: activeExpiry,
            expiries,
            ivByStrike,
        };
    } catch {
        return {
            lotSize: Number(lotSize || cfg.defaultLotSize) || cfg.defaultLotSize,
            expiry: requestedExpiry || null,
            expiries: [],
            ivByStrike: new Map(),
        };
    }
}

async function evaluateFibAlgo({
    symbol = "NIFTY",
    date = null,
    expiry = null,
    lotMultiplier = 1,
    slMode = "half_zone",
    optionChoice = "BOTH", // BOTH | CE | PE
} = {}) {
    const cfg = getSymbolConfig(symbol);
    const safeLots = Math.max(1, Math.min(100, Math.floor(Number(lotMultiplier) || 1)));
    const safeSlMode = slMode === "half_full_range" ? "half_full_range" : "half_zone";
    const safeChoice = ["CE", "PE", "BOTH"].includes(String(optionChoice).toUpperCase())
        ? String(optionChoice).toUpperCase()
        : "BOTH";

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
    let isBacktestMode = false;
    let activeExpiry = optMeta.expiry;
    let activeExpiries = optMeta.expiries;

    if (!dayCandles1m.length && selectedDate) {
        const hist = await algoHistoryHelper.loadHistoricalSpotBars(cfg.symbol, selectedDate);
        if (hist.dayBars.length > 0) {
            dayCandles1m = hist.dayBars;
            isBacktestMode = true;
        } else if (allDatesAsc.length > 0) {
            selectedDate = allDatesAsc[allDatesAsc.length - 1];
            dayCandles1m = byDate.get(selectedDate) || [];
        }
    }
    const today = todayIstStr();
    const isMarketOpen = marketHours.isTradingTime();
    const isLiveSession = selectedDate === today && isMarketOpen;

    // Spot at 11:00 AM (or latest bar before 11:00 if still forming) determines ATM -> 2nd OTM CE / PE
    const barAt11 =
        dayCandles1m.find((b) => barIsoParts(b.t).hhmm >= WAIT_UNTIL_HHMM) ||
        dayCandles1m[dayCandles1m.length - 1];
    const spotAt11 = barAt11 ? round2(barAt11.c) : null;
    const atmStrike = spotAt11 ? roundToStep(spotAt11, cfg.strikeStep) : null;
    const ceStrike = atmStrike != null ? atmStrike + 2 * cfg.strikeStep : null;
    const peStrike = atmStrike != null ? atmStrike - 2 * cfg.strikeStep : null;

    const loadLeg = async (right, strike) => {
        if (!strike) return null;
        let realBars = [];
        if (isBacktestMode) {
            const histOpt = await algoHistoryHelper.loadHistoricalOptionBars({
                symbol: cfg.symbol,
                date: selectedDate,
                strike,
                right,
                preferredExpiry: expiry,
            });
            if (histOpt.expiry) {
                activeExpiry = histOpt.expiry;
                activeExpiries = histOpt.expiries;
            }
            realBars = histOpt.bars;
        } else if (optMeta.expiry) {
            realBars = await upstoxOptionChainService
                .getUpstoxOptionContractBars({ underlying: cfg.symbol, expiry: optMeta.expiry, strike, right }, true)
                .catch(() => []);
        }
        const dayRealBars = realBars.filter((b) => barIsoParts(b.t).date === selectedDate && b.c > 0);
        const pricingSource =
            dayRealBars.length >= 20
                ? isBacktestMode
                    ? "stored_option_chain_1m"
                    : "upstox_real_option_1m"
                : "estimated_black_scholes";
        const useBars =
            dayRealBars.length >= 20
                ? dayRealBars
                : buildBsOptionBars({
                      spotCandles: dayCandles1m,
                      strike,
                      right,
                      expiry: activeExpiry && activeExpiry >= selectedDate ? activeExpiry : null,
                      iv: optMeta.ivByStrike.get(strike) || optMeta.ivByStrike.get(atmStrike) || DEFAULT_BS_IV,
                  });

        const sim = runReverseFibOnOptionBars({
            optionBars1m: useBars,
            right,
            strike,
            lotSize: optMeta.lotSize,
            lotMultiplier: safeLots,
            slMode: safeSlMode,
            isLiveSession,
        });

        let margin = null;
        if (optMeta.expiry) {
            try {
                const spanRes = await spanMarginService.calculateMargin({
                    symbol: cfg.symbol,
                    spot: spotAt11,
                    legs: [
                        {
                            expiry: optMeta.expiry,
                            strike,
                            type: right,
                            action: "SELL",
                            lots: safeLots,
                            lotSize: optMeta.lotSize,
                        },
                    ],
                });
                if (spanRes?.available) margin = spanRes.margin;
            } catch {
                margin = null;
            }
        }

        return { ...sim, pricingSource, margin };
    };

    const [ceResult, peResult] = await Promise.all([
        safeChoice === "PE" ? Promise.resolve(null) : loadLeg("CE", ceStrike),
        safeChoice === "CE" ? Promise.resolve(null) : loadLeg("PE", peStrike),
    ]);

    const legs = [ceResult, peResult].filter(Boolean);
    const totalPnlPts = round2(legs.reduce((s, l) => s + (l.pnlPts || 0), 0));
    const totalPnlRupees = round2(legs.reduce((s, l) => s + (l.pnlRupees || 0), 0));
    const anyEntered = legs.some((l) => l.entry != null);
    const anyOpen = legs.some((l) => l.status === "IN_TRADE");
    const allClosed = anyEntered && legs.every((l) => !l.entry || l.exit != null);

    let overallStatus = "NO_SETUP";
    if (anyOpen) overallStatus = "IN_TRADE";
    else if (allClosed) overallStatus = "TRADE_COMPLETED";
    else if (isLiveSession && barIsoParts(dayCandles1m[dayCandles1m.length - 1].t).hhmm < WAIT_UNTIL_HHMM) {
        overallStatus = "WAITING_11AM";
    } else if (legs.some((l) => l.status === "WAITING_FIB_382")) {
        overallStatus = "WAITING_FIB_382";
    }

    const lastBar = dayCandles1m[dayCandles1m.length - 1] || null;
    const events = legs
        .flatMap((l) => l.events || [])
        .sort((a, b) => String(a.time).localeCompare(String(b.time)));

    return {
        available: true,
        executionMode: "PAPER_SIMULATED",
        symbol: cfg.symbol,
        label: cfg.label,
        strikeStep: cfg.strikeStep,
        lotSize: optMeta.lotSize,
        lotMultiplier: safeLots,
        slMode: safeSlMode,
        optionChoice: safeChoice,
        date: selectedDate,
        availableDates,
        recentDates,
        backtestDates,
        isBacktestMode,
        expiry: activeExpiry,
        expiries: activeExpiries,
        isMarketOpen,
        isLiveSession,
        lastSpot: lastBar ? round2(lastBar.c) : null,
        lastBarTime: lastBar ? barIsoParts(lastBar.t).hhmm : null,
        spotAt11,
        atmStrike,
        ceStrike,
        peStrike,
        waitUntil: WAIT_UNTIL_HHMM,
        cutoffTime: CUTOFF_HHMM,
        overallStatus,
        totalPnlPts,
        totalPnlRupees,
        ce: ceResult,
        pe: peResult,
        events,
        updatedAt: new Date().toISOString(),
    };
}

module.exports = {
    SYMBOL_CONFIG,
    computeReverseFibLevels,
    runReverseFibOnOptionBars,
    evaluateFibAlgo,
};
