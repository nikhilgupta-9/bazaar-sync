// server/services/tuesdayDecayAlgoService.js
//
// Tuesday 3:30 PM -> Monday 2:00 PM Double-Calendar / Diagonal 50%-Decay Rolling Algo
// (Paper / Simulated analytics only — NEVER places real broker orders).
//
// Rules implemented directly from user's flowchart:
//   1. Every Tuesday 3:30 PM IST (entry snapshot ~15:25–15:30):
//        - SELL 1 lot CE (~0.30 Delta, NEXT TUESDAY expiry)
//        - SELL 1 lot PE (~-0.30 Delta, NEXT TUESDAY expiry)
//        - BUY  1 lot CE (~0.30 Delta, MONTH LAST expiry — No Target / SL)
//        - BUY  1 lot PE (~-0.30 Delta, MONTH LAST expiry — No Target / SL)
//   2. Monitor both SELL legs continuously:
//        - When ANY sell leg decays >= 50% (ltp <= 0.50 * entryPrice):
//            * BUY BACK decayed sell leg & book profit
//            * Read opposite active sell leg's current premium (oppLtp)
//            * Target new sell premium = 50% of oppLtp
//            * Hedge FIRST, then SELL:
//                - Try BUY 2L ₹5–₹10 OTM hedge + SELL 2L @ ~50% oppLtp
//                - Check total margin <= ₹4,00,000 (hard limit)
//                    * YES -> EXECUTE 2L SELL + Hedge
//                    * NO  -> Fallback: BUY 1L hedge + SELL 1L @ oppLtp
//                             Check total margin <= ₹4,00,000
//                               * YES -> EXECUTE 1L SELL + Hedge
//                               * NO  -> DO NOT force order (maintain ₹4L limit)
//            * Set 50% decay target on every new SELL leg; repeat loop
//   3. Next Monday 2:00 PM IST:
//        - NO  -> continue monitoring & re-entry
//        - YES -> stop new entries, square-off ALL open positions, cycle complete

const { pool } = require("../config/db");
const historyStore = require("./historyStore");
const algoHistoryHelper = require("./algoHistoryHelper");
const upstoxOptionChainService = require("./upstoxOptionChainService");
const optionChainService = require("./optionChainService");
const spanMarginService = require("./spanMarginService");
const lotSizeHistoryService = require("./lotSizeHistoryService");
const bs = require("../utils/blackScholes");

const SYMBOL_CONFIG = {
    NIFTY: { symbol: "NIFTY", label: "NIFTY 50", strikeStep: 50, defaultLotSize: 65 },
    BANKNIFTY: { symbol: "BANKNIFTY", label: "BANKNIFTY", strikeStep: 100, defaultLotSize: 30 },
    FINNIFTY: { symbol: "FINNIFTY", label: "FINNIFTY", strikeStep: 50, defaultLotSize: 60 },
    MIDCPNIFTY: { symbol: "MIDCPNIFTY", label: "MIDCPNIFTY", strikeStep: 25, defaultLotSize: 120 },
    SENSEX: { symbol: "SENSEX", label: "SENSEX", strikeStep: 100, defaultLotSize: 20 },
};

const DEFAULT_CAPITAL_CAP = 400000; // ₹4 Lakh
const DEFAULT_DECAY_PCT = 50;
const DEFAULT_HEDGE_MIN = 5;
const DEFAULT_HEDGE_MAX = 10;
const DEFAULT_MAX_ADJUSTMENTS = 10;

function round2(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
}

function getSymbolConfig(raw) {
    const sym = String(raw || "NIFTY").trim().toUpperCase();
    return SYMBOL_CONFIG[sym] || { symbol: sym, label: sym, strikeStep: 50, defaultLotSize: 65 };
}

function dayOfWeekUtc(dateStr) {
    const [y, m, d] = String(dateStr).slice(0, 10).split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun, 1=Mon, 2=Tue, ...
}

function addDaysStr(dateStr, days) {
    const [y, m, d] = String(dateStr).slice(0, 10).split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return dt.toISOString().slice(0, 10);
}

/**
 * Pick the Month Last Expiry (matching official BazaarSync strategy infographic):
 * given sorted expiries and the selected sell expiry, returns the LAST available
 * expiry in the same calendar month (strictly after `sellExpiry`). If `sellExpiry`
 * is already the month's last expiry, picks the LAST available expiry of the NEXT month.
 */
function pickMonthLastExpiry(expiries, sellExpiry) {
    const sorted = [...new Set((expiries || []).map((e) => String(e).slice(0, 10)).filter(Boolean))].sort();
    const afterSell = sorted.filter((e) => e > sellExpiry);
    if (!afterSell.length) return addDaysStr(sellExpiry, 21);

    const sellMonth = String(sellExpiry).slice(0, 7);
    const sameMonthAfter = afterSell.filter((e) => e.slice(0, 7) === sellMonth);
    if (sameMonthAfter.length) {
        return sameMonthAfter[sameMonthAfter.length - 1];
    }
    const nextMonth = afterSell[0].slice(0, 7);
    const nextMonthAll = afterSell.filter((e) => e.slice(0, 7) === nextMonth);
    return nextMonthAll[nextMonthAll.length - 1];
}

/**
 * Pick strike closest to target |delta| (0.30 for CE, -0.30 for PE).
 */
function pickDeltaStrike(rows, right, targetDelta = 0.3) {
    const isCE = right === "CE";
    const candidates = (rows || []).filter((r) => {
        const ltp = isCE ? r.ce_ltp : r.pe_ltp;
        return Number(ltp) > 0;
    });
    if (!candidates.length) return null;

    const withDelta = candidates.filter((r) => {
        const d = isCE ? r.ce_delta : r.pe_delta;
        return d != null && Number.isFinite(Number(d));
    });
    if (withDelta.length) {
        return withDelta.reduce((best, r) => {
            const d = Math.abs(Number(isCE ? r.ce_delta : r.pe_delta));
            const bd = Math.abs(Number(isCE ? best.ce_delta : best.pe_delta));
            return Math.abs(d - targetDelta) < Math.abs(bd - targetDelta) ? r : best;
        });
    }
    // Fallback: ~1.8% OTM when Greeks are unavailable
    const spot = Number(candidates[0].underlying_price || 0);
    if (!spot) return candidates[Math.floor(candidates.length / 2)];
    const goal = isCE ? spot * 1.018 : spot * 0.982;
    return candidates.reduce((best, r) =>
        Math.abs(r.strike - goal) < Math.abs(best.strike - goal) ? r : best
    );
}

/**
 * Pick strike whose LTP is closest to `targetPremium`.
 */
function pickPremiumStrike(rows, right, targetPremium, minStrike = -Infinity, maxStrike = Infinity, preferHigher = true) {
    const isCE = right === "CE";
    const candidates = (rows || []).filter((r) => {
        const ltp = Number(isCE ? r.ce_ltp : r.pe_ltp);
        return ltp > 0 && r.strike >= minStrike && r.strike <= maxStrike;
    });
    if (!candidates.length) return null;
    if (preferHigher) {
        const atOrAbove = candidates.filter((r) => Number(isCE ? r.ce_ltp : r.pe_ltp) >= targetPremium);
        if (atOrAbove.length) {
            return atOrAbove.reduce((best, r) =>
                Number(isCE ? r.ce_ltp : r.pe_ltp) < Number(isCE ? best.ce_ltp : best.pe_ltp) ? r : best
            );
        }
    }
    return candidates.reduce((best, r) => {
        const p = Number(isCE ? r.ce_ltp : r.pe_ltp);
        const bp = Number(isCE ? best.ce_ltp : best.pe_ltp);
        return Math.abs(p - targetPremium) < Math.abs(bp - targetPremium) ? r : best;
    });
}

/**
 * Pick an OTM hedge strike with premium in [minPremium, maxPremium] (default ₹5–₹10).
 */
function pickHedgeStrike(rows, right, sellStrike, minPremium = DEFAULT_HEDGE_MIN, maxPremium = DEFAULT_HEDGE_MAX) {
    const isCE = right === "CE";
    const otm = (rows || []).filter((r) => {
        const ltp = Number(isCE ? r.ce_ltp : r.pe_ltp);
        if (!(ltp > 0)) return false;
        return isCE ? r.strike > sellStrike : r.strike < sellStrike;
    });
    if (!otm.length) return null;
    const inBand = otm.filter((r) => {
        const ltp = Number(isCE ? r.ce_ltp : r.pe_ltp);
        return ltp >= minPremium && ltp <= maxPremium;
    });
    const mid = (minPremium + maxPremium) / 2;
    const poolRows = inBand.length ? inBand : otm;
    return poolRows.reduce((best, r) => {
        const p = Number(isCE ? r.ce_ltp : r.pe_ltp);
        const bp = Number(isCE ? best.ce_ltp : best.pe_ltp);
        return Math.abs(p - mid) < Math.abs(bp - mid) ? r : best;
    });
}

/**
 * Spread-aware margin estimate matching NSE broker ballpark rules (used during fast
 * minute-by-minute rolling loop and whenever active SPAN file lacks historical expiries).
 */
function estimateBasketMargin(openLegs, spot, symbol) {
    const sym = String(symbol || "NIFTY").toUpperCase();
    const isIndex = Boolean(SYMBOL_CONFIG[sym]);
    const nakedRate = sym === "BANKNIFTY" ? 0.095 : isIndex ? 0.085 : 0.16;

    const longs = { CE: [], PE: [] };
    const shorts = { CE: [], PE: [] };
    for (const l of openLegs) {
        if (l.status !== "OPEN") continue;
        if (l.action === "buy") longs[l.right].push({ ...l, left: l.lots });
        else shorts[l.right].push({ ...l, left: l.lots });
    }

    const sideMargin = { CE: 0, PE: 0 };
    for (const right of ["CE", "PE"]) {
        for (const s of shorts[right]) {
            const mult = s.lotSize || 1;
            const notional = spot * mult;
            for (const lg of longs[right]) {
                if (s.left <= 0 || lg.left <= 0) continue;
                const pair = Math.min(s.left, lg.left);
                const sameExp = s.expiry === lg.expiry;
                if (sameExp) {
                    const width = Math.abs(s.strike - lg.strike);
                    sideMargin[right] += Math.min(notional * pair * nakedRate, width * mult * pair + notional * pair * 0.012);
                } else {
                    sideMargin[right] += notional * pair * nakedRate * 0.28; // calendar/diagonal offset
                }
                s.left -= pair;
                lg.left -= pair;
            }
            if (s.left > 0) {
                sideMargin[right] += notional * s.left * nakedRate;
            }
        }
    }
    return round2(Math.max(sideMargin.CE, sideMargin.PE) + Math.min(sideMargin.CE, sideMargin.PE) * 0.12);
}

/**
 * Pure state-machine simulation for one Tuesday 3:30 PM -> Monday 2:00 PM cycle.
 */
function runTuesdayDecayLoop({
    snapshots, // sorted [{ date, time, spot, sellRows, buyRows }]
    sellExpiry,
    buyExpiry,
    symbol = "NIFTY",
    lotSize = 65,
    capitalCap = DEFAULT_CAPITAL_CAP,
    decayPct = DEFAULT_DECAY_PCT,
    hedgeMin = DEFAULT_HEDGE_MIN,
    hedgeMax = DEFAULT_HEDGE_MAX,
    maxAdjustments = DEFAULT_MAX_ADJUSTMENTS,
    stopAtDate = null,
    stopAtHHMM = "11:00",
}) {
    if (!snapshots || !snapshots.length) {
        return { error: "No snapshots provided", legs: [], events: [], mtmSeries: [], totalPnl: 0 };
    }

    const events = [];
    const legs = [];
    const mtmSeries = [];
    let nextId = 1;
    let realizedPnl = 0;
    let adjustments = 0;
    let peakMargin = 0;
    let exitReason = "END_OF_DATA";

    const priceOf = (rows, strike, right) => {
        const row = (rows || []).find((r) => Number(r.strike) === Number(strike));
        if (!row) return null;
        const p = Number(right === "CE" ? row.ce_ltp : row.pe_ltp);
        return p > 0 ? p : null;
    };

    const openLeg = ({ action, right, strike, expiry, lots, entryPrice, timeLabel, role, sourceRows, decayTargetOverride = null }) => {
        const leg = {
            id: nextId++,
            action, // 'sell' | 'buy'
            right, // 'CE' | 'PE'
            strike: Number(strike),
            expiry,
            lots,
            lotSize,
            role, // 'INIT_SELL' | 'INIT_BUY_HEDGE' | 'ROLL_SELL' | 'ROLL_HEDGE'
            entryTime: timeLabel,
            entryPrice: round2(entryPrice),
            decayTarget: action === "sell" ? round2(decayTargetOverride != null ? decayTargetOverride : entryPrice * (1 - decayPct / 100)) : null,
            currentPrice: round2(entryPrice),
            exitTime: null,
            exitPrice: null,
            realizedPnl: 0,
            status: "OPEN",
            entryDelta: (() => {
                const row = (sourceRows || []).find((r) => Number(r.strike) === Number(strike));
                return row ? (right === "CE" ? row.ce_delta : row.pe_delta) : null;
            })(),
        };
        legs.push(leg);
        return leg;
    };

    const closeLeg = (leg, exitPrice, timeLabel, reason) => {
        const ep = round2(exitPrice);
        const pnlPerUnit = leg.action === "sell" ? leg.entryPrice - ep : ep - leg.entryPrice;
        const pnl = round2(pnlPerUnit * leg.lots * leg.lotSize);
        leg.exitPrice = ep;
        leg.exitTime = timeLabel;
        leg.currentPrice = ep;
        leg.realizedPnl = pnl;
        leg.exitReason = reason;
        leg.status = "CLOSED";
        realizedPnl = round2(realizedPnl + pnl);
        return pnl;
    };

    // 1. INITIAL POSITIONS — Tuesday 3:30 PM (4-leg Double Calendar / Diagonal at 0.30 Δ)
    const first = snapshots[0];
    const t0Label = `${first.date} ${first.time}`;
    const ceSellRow = pickDeltaStrike(first.sellRows, "CE", 0.3);
    const peSellRow = pickDeltaStrike(first.sellRows, "PE", 0.3);
    const ceBuyRow = pickDeltaStrike(first.buyRows, "CE", 0.3);
    const peBuyRow = pickDeltaStrike(first.buyRows, "PE", 0.3);

    if (!ceSellRow || !peSellRow || !ceBuyRow || !peBuyRow) {
        return { error: "Could not select 0.30 Delta strikes for initial positions", legs: [], events: [], mtmSeries: [], totalPnl: 0 };
    }

    openLeg({ action: "sell", right: "CE", strike: ceSellRow.strike, expiry: sellExpiry, lots: 1, entryPrice: ceSellRow.ce_ltp, timeLabel: t0Label, role: "INIT_SELL", sourceRows: first.sellRows });
    openLeg({ action: "sell", right: "PE", strike: peSellRow.strike, expiry: sellExpiry, lots: 1, entryPrice: peSellRow.pe_ltp, timeLabel: t0Label, role: "INIT_SELL", sourceRows: first.sellRows });
    openLeg({ action: "buy", right: "CE", strike: ceBuyRow.strike, expiry: buyExpiry, lots: 1, entryPrice: ceBuyRow.ce_ltp, timeLabel: t0Label, role: "INIT_BUY_HEDGE", sourceRows: first.buyRows });
    openLeg({ action: "buy", right: "PE", strike: peBuyRow.strike, expiry: buyExpiry, lots: 1, entryPrice: peBuyRow.pe_ltp, timeLabel: t0Label, role: "INIT_BUY_HEDGE", sourceRows: first.buyRows });

    const initMargin = estimateBasketMargin(legs, first.spot, symbol);
    peakMargin = Math.max(peakMargin, initMargin);
    events.push({
        time: t0Label,
        step: "INITIAL_ENTRY",
        message: `Tue 3:30 PM Entry — BUY 1L ${ceBuyRow.strike} CE & 1L ${peBuyRow.strike} PE (Month Last: ${buyExpiry}, No Target/SL) + SELL 1L ${ceSellRow.strike} CE @ ₹${round2(ceSellRow.ce_ltp)} & 1L ${peSellRow.strike} PE @ ₹${round2(peSellRow.pe_ltp)} (Next Tue: ${sellExpiry}) · Margin ₹${Math.round(initMargin).toLocaleString("en-IN")}`,
        margin: initMargin,
    });

    // 2. MONITOR LOOP -> MONDAY 2:00 PM CUTOFF
    for (let i = 0; i < snapshots.length; i++) {
        const snap = snapshots[i];
        const tLabel = `${snap.date} ${snap.time}`;
        const hhmm = String(snap.time || "00:00").slice(0, 5);

        // Update current prices on all open legs
        for (const leg of legs) {
            if (leg.status !== "OPEN") continue;
            const rows = leg.expiry === buyExpiry ? snap.buyRows : snap.sellRows;
            const p = priceOf(rows, leg.strike, leg.right);
            if (p != null) leg.currentPrice = round2(p);
        }

        // Check Monday 11:00 AM cutoff
        const isCutoff =
            (stopAtDate && snap.date > stopAtDate) ||
            (stopAtDate && snap.date === stopAtDate && hhmm >= stopAtHHMM) ||
            (!stopAtDate && i > 0 && dayOfWeekUtc(snap.date) === 1 && hhmm >= stopAtHHMM);

        if (isCutoff) {
            for (const leg of legs) {
                if (leg.status === "OPEN") {
                    closeLeg(leg, leg.currentPrice, tLabel, "MONDAY_11AM_EXIT");
                }
            }
            exitReason = "MONDAY_11AM_CUTOFF";
            events.push({
                time: tLabel,
                step: "MONDAY_11AM_EXIT",
                message: `Monday 11:00 AM Cutoff — Stopped new adjustments & ended cycle. Final P&L: ₹${Math.round(realizedPnl).toLocaleString("en-IN")}`,
                pnl: realizedPnl,
            });
            mtmSeries.push({ time: `${snap.date.slice(5)} ${hhmm}`, spot: round2(snap.spot), mtm: round2(realizedPnl), margin: 0 });
            break;
        }

        // Monitor SELL legs for >= 50% decay (skip entry bar i === 0)
        if (i > 0 && adjustments < maxAdjustments) {
            const activeSells = legs.filter((l) => l.status === "OPEN" && l.action === "sell");
            for (const decayed of activeSells) {
                if (decayed.status !== "OPEN") continue;
                if (decayed.currentPrice <= decayed.decayTarget) {
                    const booked = closeLeg(decayed, decayed.currentPrice, tLabel, "DECAY_50_PROFIT");
                    events.push({
                        time: tLabel,
                        step: "DECAY_50_PROFIT",
                        message: `50% Decay Hit on ${decayed.lots}L ${decayed.strike} ${decayed.right} (Entry ₹${decayed.entryPrice} → ₹${decayed.exitPrice}) · Booked ${booked >= 0 ? "+" : ""}₹${Math.round(booked).toLocaleString("en-IN")}`,
                        pnl: booked,
                    });

                    // Find opposite active sell leg's current premium
                    const oppRight = decayed.right === "CE" ? "PE" : "CE";
                    const oppLeg = legs
                        .filter((l) => l.status === "OPEN" && l.action === "sell" && l.right === oppRight)
                        .sort((a, b) => b.currentPrice - a.currentPrice)[0];
                    if (!oppLeg) continue;

                    const oppLtp = oppLeg.currentPrice;
                    const halfOppTarget = round2(oppLtp * 0.5);
                    // Flowchart rule: NEW POSITION TARGET = 50% OF TRIGGERING POSITION'S ORIGINAL PREMIUM!
                    const triggerBasedTarget = round2(decayed.entryPrice * (1 - decayPct / 100));

                    // Try 2 LOTS @ calculated opp ÷ 2 (slightly higher premium OK)
                    const cand2Sell = pickPremiumStrike(snap.sellRows, decayed.right, halfOppTarget, -Infinity, Infinity, true);
                    const cand2Hedge = cand2Sell ? pickHedgeStrike(snap.sellRows, decayed.right, cand2Sell.strike, hedgeMin, hedgeMax) : null;
                    let executed = false;

                    if (cand2Sell) {
                        const sell2Price = Number(decayed.right === "CE" ? cand2Sell.ce_ltp : cand2Sell.pe_ltp);
                        const hedge2Price = cand2Hedge ? Number(decayed.right === "CE" ? cand2Hedge.ce_ltp : cand2Hedge.pe_ltp) : 0;
                        const hypothetical = [
                            ...legs.filter((l) => l.status === "OPEN"),
                            { status: "OPEN", action: "sell", right: decayed.right, strike: cand2Sell.strike, expiry: sellExpiry, lots: 2, lotSize },
                            ...(cand2Hedge ? [{ status: "OPEN", action: "buy", right: decayed.right, strike: cand2Hedge.strike, expiry: sellExpiry, lots: 2, lotSize }] : []),
                        ];
                        const margin2 = estimateBasketMargin(hypothetical, snap.spot, symbol);

                        if (margin2 <= capitalCap) {
                            // Rule: Hedge FIRST, then new SELL!
                            if (cand2Hedge) {
                                openLeg({ action: "buy", right: decayed.right, strike: cand2Hedge.strike, expiry: sellExpiry, lots: 2, entryPrice: hedge2Price, timeLabel: tLabel, role: "ROLL_HEDGE", sourceRows: snap.sellRows });
                            }
                            openLeg({ action: "sell", right: decayed.right, strike: cand2Sell.strike, expiry: sellExpiry, lots: 2, entryPrice: sell2Price, timeLabel: tLabel, role: "ROLL_SELL", sourceRows: snap.sellRows, decayTargetOverride: triggerBasedTarget });
                            peakMargin = Math.max(peakMargin, margin2);
                            adjustments++;
                            executed = true;
                            events.push({
                                time: tLabel,
                                step: "EXECUTE_2LOT",
                                message: `Margin ≤ ₹${(capitalCap / 100000).toFixed(1)}L (₹${Math.round(margin2).toLocaleString("en-IN")}) → ${cand2Hedge ? `BUY 2L ${cand2Hedge.strike} ${decayed.right} @ ₹${round2(hedge2Price)} → ` : ""}SELL 2L ${cand2Sell.strike} ${decayed.right} @ ₹${round2(sell2Price)} (calc opp ₹${oppLtp}÷2 = ₹${halfOppTarget}, new tgt ₹${triggerBasedTarget})`,
                                margin: margin2,
                            });
                        } else {
                            events.push({
                                time: tLabel,
                                step: "MARGIN_EXCEEDED_2LOT",
                                message: `2-lot margin ₹${Math.round(margin2).toLocaleString("en-IN")} > ₹${(capitalCap / 100000).toFixed(1)}L hard limit → fallback: 1 lot @ opposite premium (₹${oppLtp})`,
                                margin: margin2,
                            });
                        }
                    }

                    // Fallback: Hedge FIRST, then SELL 1 LOT at opposite current premium
                    if (!executed) {
                        const cand1Sell = pickPremiumStrike(snap.sellRows, decayed.right, oppLtp, -Infinity, Infinity, true);
                        const cand1Hedge = cand1Sell ? pickHedgeStrike(snap.sellRows, decayed.right, cand1Sell.strike, hedgeMin, hedgeMax) : null;
                        if (cand1Sell) {
                            const sell1Price = Number(decayed.right === "CE" ? cand1Sell.ce_ltp : cand1Sell.pe_ltp);
                            const hedge1Price = cand1Hedge ? Number(decayed.right === "CE" ? cand1Hedge.ce_ltp : cand1Hedge.pe_ltp) : 0;
                            const hypothetical1 = [
                                ...legs.filter((l) => l.status === "OPEN"),
                                { status: "OPEN", action: "sell", right: decayed.right, strike: cand1Sell.strike, expiry: sellExpiry, lots: 1, lotSize },
                                ...(cand1Hedge ? [{ status: "OPEN", action: "buy", right: decayed.right, strike: cand1Hedge.strike, expiry: sellExpiry, lots: 1, lotSize }] : []),
                            ];
                            const margin1 = estimateBasketMargin(hypothetical1, snap.spot, symbol);
                            if (margin1 <= capitalCap) {
                                // Rule: Hedge FIRST, then new SELL!
                                if (cand1Hedge) {
                                    openLeg({ action: "buy", right: decayed.right, strike: cand1Hedge.strike, expiry: sellExpiry, lots: 1, entryPrice: hedge1Price, timeLabel: tLabel, role: "ROLL_HEDGE", sourceRows: snap.sellRows });
                                }
                                openLeg({ action: "sell", right: decayed.right, strike: cand1Sell.strike, expiry: sellExpiry, lots: 1, entryPrice: sell1Price, timeLabel: tLabel, role: "ROLL_SELL", sourceRows: snap.sellRows, decayTargetOverride: triggerBasedTarget });
                                peakMargin = Math.max(peakMargin, margin1);
                                adjustments++;
                                events.push({
                                    time: tLabel,
                                    step: "EXECUTE_1LOT",
                                    message: `Fallback Margin ≤ ₹${(capitalCap / 100000).toFixed(1)}L (₹${Math.round(margin1).toLocaleString("en-IN")}) → Hedge First: ${cand1Hedge ? `BUY 1L ${cand1Hedge.strike} ${decayed.right} @ ₹${round2(hedge1Price)} → ` : ""}SELL 1L ${cand1Sell.strike} ${decayed.right} @ ₹${round2(sell1Price)}`,
                                    margin: margin1,
                                });
                            } else {
                                events.push({
                                    time: tLabel,
                                    step: "SKIP_MARGIN_CAP",
                                    message: `Order NOT forced — even 1L + Hedge (₹${Math.round(margin1).toLocaleString("en-IN")}) exceeds ₹${(capitalCap / 100000).toFixed(1)}L hard limit.`,
                                    margin: margin1,
                                });
                            }
                        }
                    }
                }
            }
        }

        // Compute mark-to-market snapshot
        let unreal = 0;
        for (const l of legs) {
            if (l.status !== "OPEN") continue;
            const d = l.action === "sell" ? l.entryPrice - l.currentPrice : l.currentPrice - l.entryPrice;
            unreal += d * l.lots * l.lotSize;
        }
        const curMargin = estimateBasketMargin(legs, snap.spot, symbol);
        peakMargin = Math.max(peakMargin, curMargin);
        mtmSeries.push({
            time: `${snap.date.slice(5)} ${hhmm}`,
            spot: round2(snap.spot),
            mtm: round2(realizedPnl + unreal),
            margin: curMargin,
        });
    }

    let unrealizedPnl = 0;
    for (const l of legs) {
        if (l.status !== "OPEN") continue;
        const d = l.action === "sell" ? l.entryPrice - l.currentPrice : l.currentPrice - l.entryPrice;
        unrealizedPnl += d * l.lots * l.lotSize;
    }
    unrealizedPnl = round2(unrealizedPnl);
    const totalPnl = round2(realizedPnl + unrealizedPnl);

    return {
        sellExpiry,
        buyExpiry,
        exitReason,
        adjustments,
        capitalCap,
        peakMargin: round2(peakMargin),
        realizedPnl,
        unrealizedPnl,
        totalPnl,
        roiPct: peakMargin > 0 ? round2((totalPnl / peakMargin) * 100) : 0,
        legs,
        events,
        mtmSeries,
    };
}

/**
 * Helper to synthesize realistic Black-Scholes cycle snapshots when full multi-day
 * stored minute chains aren't loaded locally (clearly labeled `estimated_black_scholes`).
 */
function buildSyntheticCycleSnapshots({ startDate, spot, step, sellExpiry, buyExpiry, iv = 0.135 }) {
    const snaps = [];
    const strikes = [];
    const atm = Math.round(spot / step) * step;
    for (let i = -25; i <= 25; i++) strikes.push(atm + i * step);

    const buildRows = (s, dateStr, timeStr, expStr) => {
        const nowDate = new Date(`${dateStr}T${timeStr}+05:30`);
        const t = Math.max(bs.yearsToExpiry(expStr, nowDate), 1 / (365 * 24 * 4));
        return strikes.map((k) => {
            const cePrice = bs.bsPrice({ spot: s, strike: k, t, vol: iv, right: "CE" });
            const pePrice = bs.bsPrice({ spot: s, strike: k, t, vol: iv, right: "PE" });
            const ceG = bs.greeks({ spot: s, strike: k, t, vol: iv, right: "CE" });
            const peG = bs.greeks({ spot: s, strike: k, t, vol: iv, right: "PE" });
            return {
                strike: k,
                underlying_price: s,
                ce_ltp: round2(cePrice),
                pe_ltp: round2(pePrice),
                ce_delta: round2(ceG.delta),
                pe_delta: round2(peG.delta),
            };
        });
    };

    // Tue 15:30 -> Wed/Thu/Fri -> Mon 14:00
    const schedule = [
        [0, "15:25:00", 0],
        [1, "10:00:00", 0.002],
        [1, "13:00:00", 0.004],
        [1, "15:25:00", 0.006],
        [2, "10:00:00", 0.008],
        [2, "13:00:00", 0.011],
        [2, "15:25:00", 0.009],
        [3, "10:00:00", 0.013],
        [3, "13:00:00", 0.015],
        [3, "15:25:00", 0.012],
        [6, "09:30:00", 0.014],
        [6, "11:00:00", 0.015],
    ];
    for (const [dayOff, timeStr, movePct] of schedule) {
        const dStr = addDaysStr(startDate, dayOff);
        const s = round2(spot * (1 + movePct));
        snaps.push({
            date: dStr,
            time: timeStr,
            spot: s,
            sellRows: buildRows(s, dStr, timeStr, sellExpiry),
            buyRows: buildRows(s, dStr, timeStr, buyExpiry),
        });
    }
    return snaps;
}

/**
 * Full API evaluation for `/api/algo/tuesday-evaluate`.
 */
async function evaluateTuesdayDecayAlgo({
    symbol = "NIFTY",
    date = null,
    capitalCap = DEFAULT_CAPITAL_CAP,
    decayPct = DEFAULT_DECAY_PCT,
    hedgeMin = DEFAULT_HEDGE_MIN,
    hedgeMax = DEFAULT_HEDGE_MAX,
} = {}) {
    const cfg = getSymbolConfig(symbol);
    const safeCap = Math.max(50000, Number(capitalCap) || DEFAULT_CAPITAL_CAP);
    const safeDecay = Math.max(10, Math.min(90, Number(decayPct) || DEFAULT_DECAY_PCT));
    const safeHMin = Math.max(0.5, Number(hedgeMin) || DEFAULT_HEDGE_MIN);
    const safeHMax = Math.max(safeHMin, Number(hedgeMax) || DEFAULT_HEDGE_MAX);

    const backtestDates = await algoHistoryHelper.getAvailableBacktestDates(cfg.symbol);
    const tuesdayBacktestDates = backtestDates.filter((d) => dayOfWeekUtc(d) === 2);

    // Build live/recent anchor from Upstox option chain (for latest Tuesday preview)
    let liveChain = null;
    try {
        liveChain = await optionChainService.getOptionChain(cfg.symbol);
    } catch {
        liveChain = null;
    }

    const todayIst = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    const recentTuesdays = [];
    for (let i = 0; i < 35; i++) {
        const d = addDaysStr(todayIst, -i);
        if (dayOfWeekUtc(d) === 2) recentTuesdays.push(d);
    }
    const availableDates = [...new Set([...recentTuesdays, ...backtestDates])].sort().reverse();
    const completedTuesdays = tuesdayBacktestDates.filter((d) => addDaysStr(d, 6) <= todayIst);
    const hasExplicitDate = Boolean(date && /^\d{4}-\d{2}-\d{2}$/.test(date));
    let selectedDate = hasExplicitDate
        ? date
        : (completedTuesdays[0] || tuesdayBacktestDates[0] || recentTuesdays[0] || todayIst);
    let isBacktestMode = backtestDates.includes(selectedDate) && selectedDate < todayIst;

    // Choose Next Tuesday SELL expiry & Month Last BUY expiry
    const expiries = liveChain?.expiries || [];
    let sellExpiry = expiries.find((e) => e > selectedDate) || addDaysStr(selectedDate, 7);
    let buyExpiry = pickMonthLastExpiry(expiries, sellExpiry);

    // Helper: load REAL stored multi-day snapshots for a given Tuesday cycle.
    async function tryLoadStoredCycle(tueDate) {
        const monDate = addDaysStr(tueDate, 6);
        const [expRows] = await historyStore.query(
            `SELECT DISTINCT expiry FROM option_chain_history WHERE symbol = ? AND trade_date = ? ORDER BY expiry ASC`,
            [cfg.symbol, tueDate]
        );
        const storedExps = (expRows || []).map((r) => String(r.expiry).slice(0, 10)).filter((e) => e > tueDate);
        if (storedExps.length < 2) return null;
        const sExp = storedExps[0];
        const bExp = pickMonthLastExpiry(storedExps, sExp);
        const cycleDates = [];
        for (let off = 0; off <= 6; off++) {
            const d = addDaysStr(tueDate, off);
            const dow = dayOfWeekUtc(d);
            if (dow !== 0 && dow !== 6) cycleDates.push(d);
        }
        const sampleTimes = ["09:20:00", "11:00:00", "13:00:00", "15:25:00"];
        const out = [];
        for (const d of cycleDates) {
            const times = d === tueDate ? ["15:25:00"] : d === monDate ? ["09:20:00", "10:15:00", "11:00:00"] : sampleTimes;
            for (const tm of times) {
                const [[sellRows], [buyRows]] = await Promise.all([
                    historyStore.query(
                        `SELECT strike, underlying_price, ce_ltp, pe_ltp, ce_delta, pe_delta FROM option_chain_history
                         WHERE symbol = ? AND trade_date = ? AND expiry = ? AND trade_time = ? ORDER BY strike ASC`,
                        [cfg.symbol, d, sExp, tm]
                    ),
                    historyStore.query(
                        `SELECT strike, underlying_price, ce_ltp, pe_ltp, ce_delta, pe_delta FROM option_chain_history
                         WHERE symbol = ? AND trade_date = ? AND expiry = ? AND trade_time = ? ORDER BY strike ASC`,
                        [cfg.symbol, d, bExp, tm]
                    ),
                ]);
                if (sellRows?.length && buyRows?.length) {
                    const spot = Number(sellRows[0].underlying_price || liveChain?.spotPrice || 0);
                    out.push({ date: d, time: tm, spot, sellRows, buyRows });
                }
            }
        }
        return out.length >= 2 ? { sellExpiry: sExp, buyExpiry: bExp, snapshots: out } : null;
    }

    // Try loading REAL stored multi-day snapshots from historyStore first.
    // When no explicit date was requested, auto-select the newest completed Tuesday
    // cycle that actually has stored multi-day snapshots (avoids Preview Mode on prod!).
    let snapshots = [];
    let pricingSource = "estimated_black_scholes";

    const candidateDates = hasExplicitDate
        ? (isBacktestMode ? [selectedDate] : [])
        : completedTuesdays.slice(0, 12);

    for (const cand of candidateDates) {
        try {
            const loaded = await tryLoadStoredCycle(cand);
            if (loaded) {
                selectedDate = cand;
                isBacktestMode = true;
                sellExpiry = loaded.sellExpiry;
                buyExpiry = loaded.buyExpiry;
                snapshots = loaded.snapshots;
                pricingSource = "stored_option_chain_1m";
                break;
            }
        } catch {
            // Try next candidate Tuesday
        }
    }

    const lotSize = (await lotSizeHistoryService.getLotSizeAsOf(cfg.symbol, selectedDate).catch(() => null)) || liveChain?.lotSize || cfg.defaultLotSize;
    const stopAtDate = addDaysStr(selectedDate, 6); // Next Monday (Tue + 6 days)

    // Fallback: realistic Black-Scholes cycle preview using current live spot/IV
    if (snapshots.length < 2) {
        const spot = Number(liveChain?.spotPrice || 25280);
        const iv = Math.max(0.08, Number(liveChain?.vix || 13.5) / 100);
        snapshots = buildSyntheticCycleSnapshots({
            startDate: selectedDate,
            spot,
            step: cfg.strikeStep,
            sellExpiry,
            buyExpiry,
            iv,
        });
        pricingSource = "estimated_black_scholes";
    }

    const sim = runTuesdayDecayLoop({
        snapshots,
        sellExpiry,
        buyExpiry,
        symbol: cfg.symbol,
        lotSize,
        capitalCap: safeCap,
        decayPct: safeDecay,
        hedgeMin: safeHMin,
        hedgeMax: safeHMax,
        stopAtDate,
        stopAtHHMM: "11:00",
    });

    // Optional live SPAN check for reference
    let spanAvailable = false;
    try {
        const s = spanMarginService.status();
        spanAvailable = Boolean(s?.portfolios);
    } catch {
        spanAvailable = false;
    }

    return {
        available: !sim.error,
        error: sim.error || null,
        executionMode: "PAPER_SIMULATED",
        symbol: cfg.symbol,
        label: cfg.label,
        lotSize,
        date: selectedDate,
        stopAtDate,
        isBacktestMode,
        pricingSource,
        spanAvailable,
        recentDates: recentTuesdays,
        backtestDates,
        availableDates,
        decayPct: safeDecay,
        hedgeMin: safeHMin,
        hedgeMax: safeHMax,
        ...sim,
        updatedAt: new Date().toISOString(),
    };
}

module.exports = {
    SYMBOL_CONFIG,
    pickDeltaStrike,
    pickPremiumStrike,
    pickHedgeStrike,
    pickMonthLastExpiry,
    estimateBasketMargin,
    runTuesdayDecayLoop,
    evaluateTuesdayDecayAlgo,
};
