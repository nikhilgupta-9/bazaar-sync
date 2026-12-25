import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    ResponsiveContainer,
    AreaChart,
    Area,
    LineChart,
    Line,
    XAxis,
    YAxis,
    Tooltip,
    CartesianGrid,
    ReferenceLine,
} from "recharts";
import {
    FiPlay,
    FiPause,
    FiRefreshCw,
    FiCheckCircle,
    FiXCircle,
    FiClock,
    FiArrowRight,
    FiArrowDown,
    FiSliders,
    FiShield,
    FiAlertTriangle,
    FiTrendingUp,
    FiTrendingDown,
    FiMinusCircle,
    FiChevronDown,
    FiChevronUp,
} from "react-icons/fi";
import { fetchAlgoEvaluation } from "../services/algoApi";

const SYMBOLS = [
    { value: "NIFTY", label: "NIFTY" },
    { value: "BANKNIFTY", label: "BANKNIFTY" },
    { value: "FINNIFTY", label: "FINNIFTY" },
    { value: "MIDCPNIFTY", label: "MIDCPNIFTY" },
    { value: "SENSEX", label: "SENSEX" },
];

function fmtNum(v, decimals = 2) {
    if (v == null || !Number.isFinite(Number(v))) return "—";
    return Number(v).toLocaleString("en-IN", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
    });
}

function fmtInr(v, signed = false) {
    if (v == null || !Number.isFinite(Number(v))) return "—";
    const n = Number(v);
    const abs = Math.abs(n).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
    if (n < 0) return `-₹${abs}`;
    if (signed && n > 0) return `+₹${abs}`;
    return `₹${abs}`;
}

function fmtPts(v) {
    if (v == null || !Number.isFinite(Number(v))) return "—";
    const n = Number(v);
    return `${n > 0 ? "+" : ""}${n.toFixed(2)} pts`;
}

function getPlainSummary(data, targetPts, stopLossPts) {
    if (!data) {
        return {
            tone: "idle",
            title: "Loading strategy data…",
            desc: "Checking 9:15–9:20 opening candle and yesterday's closing price.",
        };
    }

    const { overallStatus, openingRange: or, prevDayLast5mCandle: prev, entry, spread, longState, shortState } = data;
    const exit = spread?.exit;

    if (overallStatus === "TRADE_CLOSED" && exit) {
        if (exit.reason === "PROFIT_TARGET") {
            return {
                tone: "up",
                title: "Target Hit — Profit Booked",
                desc: `${entry.side} trade started at ${entry.time} IST and closed both legs at ${exit.time} IST after reaching your +${targetPts} pts profit goal.`,
            };
        }
        if (exit.reason === "STOP_LOSS") {
            return {
                tone: "down",
                title: "Stop Loss Hit — Trade Closed",
                desc: `${entry.side} trade started at ${entry.time} IST and exited both legs at ${exit.time} IST to protect against further loss (limit: -${stopLossPts} pts).`,
            };
        }
        return {
            tone: (exit.mtmPts ?? 0) >= 0 ? "up" : "down",
            title: "Trade Closed at End of Day",
            desc: `${entry.side} trade started at ${entry.time} IST and auto-closed at ${exit.time} IST (${exit.label}).`,
        };
    }

    if (overallStatus === "IN_TRADE" && entry) {
        return {
            tone: "active",
            title: `Live ${entry.side} Trade Running`,
            desc: `Entered at ${entry.time} IST. Watching combined spread MTM — will exit automatically at +${targetPts} pts profit or -${stopLossPts} pts loss.`,
        };
    }

    if (overallStatus === "NO_BIAS_MATCH" && or && prev) {
        return {
            tone: "idle",
            title: "No Trade Today — Opening Rule Not Met",
            desc: `9:15 Close (${fmtNum(or.close)}) was not above yesterday's close (${fmtNum(prev.close)}) for LONG, and 9:15 Open (${fmtNum(or.open)}) was not below it for SHORT.`,
        };
    }

    if (overallStatus === "CAPTURING_OPENING_RANGE") {
        return {
            tone: "active",
            title: "Capturing First 5-Min Candle (9:15–9:20)",
            desc: "Waiting for the 9:15–9:20 candle to complete before checking LONG / SHORT direction.",
        };
    }

    if (overallStatus === "WAITING_1M_RECROSS") {
        const side = longState?.stage === "WAITING_1M_RECROSS" ? "LONG" : "SHORT";
        const level = side === "LONG" ? fmtNum(or?.high) : fmtNum(or?.low);
        return {
            tone: "active",
            title: `Almost Ready — Waiting for 1-Min ${side === "LONG" ? "Upward" : "Downward"} Cross`,
            desc: `Breakout and 5-min pullback inside the range are done. Entry triggers when a 1-min candle crosses ${level} ${side === "LONG" ? "upward" : "downward"}.`,
        };
    }

    if (overallStatus === "WAITING_RETURN_INSIDE") {
        return {
            tone: "active",
            title: "Breakout Seen — Waiting for Pullback Inside Range",
            desc: `Price broke outside the 9:15–9:20 range (${fmtNum(or?.low)}–${fmtNum(or?.high)}). Next step: wait for a 5-min candle to close back inside.`,
        };
    }

    if (overallStatus === "WAITING_BREAKOUT") {
        return {
            tone: "active",
            title: "Waiting for Opening Range Breakout",
            desc: `Condition matched. Waiting for price to move outside ${fmtNum(or?.low)}–${fmtNum(or?.high)}.`,
        };
    }

    if (overallStatus === "NO_SETUP_TRIGGERED") {
        return {
            tone: "idle",
            title: "No Trade Triggered on This Day",
            desc: "The opening condition checked out, but the full sequence (breakout → 5m return inside → 1m re-cross) did not finish before market close.",
        };
    }

    return {
        tone: "idle",
        title: "Waiting for Market Data",
        desc: "Select another date or symbol to inspect the strategy steps.",
    };
}

function StepHeader({ num, title, statusText, statusTone = "idle" }) {
    const toneCls = {
        done: "bg-emerald-500/15 text-up border-emerald-500/30",
        failed: "bg-rose-500/15 text-down border-rose-500/30",
        active: "bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30",
        idle: "bg-surface-raised text-fg-muted border-line",
    };
    const numCls = {
        done: "bg-emerald-500 text-white",
        failed: "bg-rose-500 text-white",
        active: "bg-sky-500 text-white",
        idle: "bg-surface-raised text-fg-muted border border-line",
    };
    return (
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2.5 min-w-0">
                <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${numCls[statusTone] || numCls.idle}`}
                >
                    {num}
                </span>
                <h3 className="text-sm sm:text-base font-bold text-fg leading-snug">{title}</h3>
            </div>
            {statusText && (
                <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap ${toneCls[statusTone] || toneCls.idle}`}>
                    {statusText}
                </span>
            )}
        </div>
    );
}

function MiniStepPill({ label, value, sub, done, active, skipped }) {
    const cls = done
        ? "border-emerald-500/50 bg-emerald-500/10"
        : active
          ? "border-sky-500/60 bg-sky-500/10 ring-1 ring-sky-500/30"
          : skipped
            ? "border-line bg-surface-muted/60 opacity-65"
            : "border-line bg-surface-raised/70";
    const Icon = done ? FiCheckCircle : active ? FiClock : FiMinusCircle;
    const iconCls = done ? "text-up" : active ? "text-sky-500" : "text-fg-subtle";

    return (
        <div className={`flex-1 min-w-0 rounded-xl border p-3 transition ${cls}`}>
            <div className="flex items-center gap-1.5 text-xs font-bold text-fg">
                <Icon size={14} className={`shrink-0 ${iconCls}`} />
                <span className="leading-snug">{label}</span>
            </div>
            <div className="mt-1.5 text-sm font-mono font-bold text-fg">{value || "—"}</div>
            {sub && <div className="mt-0.5 text-[11px] text-fg-muted leading-snug">{sub}</div>}
        </div>
    );
}

export default function AlgoTrading() {
    const [symbol, setSymbol] = useState("NIFTY");
    const [date, setDate] = useState("");
    const [expiry, setExpiry] = useState("");
    const [lots, setLots] = useState(1);
    const [targetPts, setTargetPts] = useState(15);
    const [stopLossPts, setStopLossPts] = useState(15);
    const [crossMode, setCrossMode] = useState("close");
    const [liveMonitor, setLiveMonitor] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    const [activeTab, setActiveTab] = useState("charts"); // charts | history | log

    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const pollTimerRef = useRef(null);

    const loadData = useCallback(
        async (overrides = {}, silent = false) => {
            if (!silent) setLoading(true);
            setError(null);
            try {
                const res = await fetchAlgoEvaluation({
                    symbol: overrides.symbol ?? symbol,
                    date: overrides.date !== undefined ? overrides.date : date,
                    expiry: overrides.expiry !== undefined ? overrides.expiry : expiry,
                    targetPts: overrides.targetPts ?? targetPts,
                    stopLossPts: overrides.stopLossPts ?? stopLossPts,
                    lots: overrides.lots ?? lots,
                    crossMode: overrides.crossMode ?? crossMode,
                    scan: overrides.scan ?? true,
                });
                setData(res);
                if (!overrides.date && res.date && date === "") {
                    setDate(res.date);
                }
                if (res.expiry && expiry === "" && overrides.expiry === undefined) {
                    setExpiry(res.expiry);
                }
            } catch (err) {
                setError(err.message || "Failed to load algo data");
            } finally {
                if (!silent) setLoading(false);
            }
        },
        [symbol, date, expiry, targetPts, stopLossPts, lots, crossMode]
    );

    useEffect(() => {
        window.scrollTo({ top: 0, behavior: "auto" });
    }, []);

    useEffect(() => {
        loadData({ date: "", expiry: "" });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [symbol]);

    useEffect(() => {
        if (pollTimerRef.current) clearInterval(pollTimerRef.current);
        if (!liveMonitor) return;
        pollTimerRef.current = setInterval(() => {
            loadData({ scan: false }, true);
        }, 5000);
        return () => {
            if (pollTimerRef.current) clearInterval(pollTimerRef.current);
        };
    }, [liveMonitor, loadData]);

    const handleSymbolChange = (nextSym) => {
        setDate("");
        setExpiry("");
        setSymbol(nextSym);
    };

    const handleSelectScanDate = (scanDate) => {
        setDate(scanDate);
        setActiveTab("charts");
        loadData({ date: scanDate, scan: false });
        window.scrollTo({ top: 0, behavior: "smooth" });
    };

    const or = data?.openingRange;
    const prevClose = data?.prevDayLast5mCandle;
    const longState = data?.longState;
    const shortState = data?.shortState;
    const entry = data?.entry;
    const spread = data?.spread;
    const exit = spread?.exit;

    const summary = useMemo(() => getPlainSummary(data, targetPts, stopLossPts), [data, targetPts, stopLossPts]);

    const heroStyles = {
        up: "border-emerald-500/40 bg-emerald-500/[0.08]",
        down: "border-rose-500/40 bg-rose-500/[0.08]",
        active: "border-sky-500/40 bg-sky-500/[0.08]",
        idle: "border-line bg-surface",
    };
    const heroIcon =
        summary.tone === "up" ? (
            <FiCheckCircle className="text-up shrink-0" size={26} />
        ) : summary.tone === "down" ? (
            <FiXCircle className="text-down shrink-0" size={26} />
        ) : summary.tone === "active" ? (
            <FiClock className="text-sky-500 shrink-0" size={26} />
        ) : (
            <FiMinusCircle className="text-fg-muted shrink-0" size={26} />
        );

    // Choose which branch to highlight in Step 3
    const activeBranch = entry?.side === "LONG"
        ? longState
        : entry?.side === "SHORT"
          ? shortState
          : longState?.conditionMet
            ? longState
            : shortState?.conditionMet
              ? shortState
              : null;

    const mtmPositive = (spread?.currentMtmPts ?? 0) >= 0;

    // Progress meter between -stopLossPts and +targetPts (clamped 0..100%)
    const meterPct = useMemo(() => {
        if (!spread?.available) return 50;
        const val = Number(spread.currentMtmPts) || 0;
        const clamped = Math.max(-stopLossPts, Math.min(targetPts, val));
        return ((clamped + stopLossPts) / (targetPts + stopLossPts)) * 100;
    }, [spread, targetPts, stopLossPts]);

    const spotChartData = Array.isArray(data?.spotSeries) ? data.spotSeries : [];
    const mtmChartData = Array.isArray(spread?.curve) ? spread.curve : [];
    const recentScan = Array.isArray(data?.recentScan) ? data.recentScan : [];

    const step1Tone = or?.completed ? "done" : or ? "active" : "idle";
    const step2Tone = entry
        ? "done"
        : longState?.conditionMet || shortState?.conditionMet
          ? "done"
          : longState?.conditionMet === false && shortState?.conditionMet === false
            ? "failed"
            : "idle";
    const step3Tone = entry ? "done" : activeBranch ? "active" : "idle";
    const step4Tone = entry ? "done" : "idle";
    const step5Tone = exit ? (exit.reason === "STOP_LOSS" ? "failed" : "done") : entry ? "active" : "idle";

    return (
        <div className="min-h-screen bg-page text-fg">
            <div className="mx-auto w-full max-w-[1200px] px-3 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5">
                {/* 1. Simple Top Header */}
                <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-fg">
                                ORB Ratio Algo
                            </h1>
                            <span
                                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                                    data?.isLiveSession
                                        ? "border-emerald-500/40 bg-emerald-500/15 text-up"
                                        : "border-line bg-surface-raised text-fg-muted"
                                }`}
                            >
                                <span
                                    className={`h-2 w-2 rounded-full ${
                                        data?.isLiveSession ? "bg-emerald-500 animate-pulse" : "bg-fg-subtle"
                                    }`}
                                />
                                {data?.isLiveSession ? "Live" : "Replay"}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                                <FiShield size={11} />
                                Paper / Simulated Only
                            </span>
                        </div>

                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setLiveMonitor((v) => !v)}
                                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                                    liveMonitor
                                        ? "border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                        : "border-emerald-500/45 bg-emerald-500/10 text-up hover:bg-emerald-500/20"
                                }`}
                            >
                                {liveMonitor ? <FiPause size={13} /> : <FiPlay size={13} />}
                                {liveMonitor ? "Pause Live" : "Auto Refresh"}
                            </button>
                            <button
                                type="button"
                                onClick={() => loadData({ scan: true })}
                                disabled={loading}
                                title="Refresh data"
                                className="inline-flex items-center justify-center rounded-lg border border-line bg-surface px-2.5 py-1.5 text-fg hover:bg-surface-hover transition disabled:opacity-50 cursor-pointer"
                            >
                                <FiRefreshCw size={14} className={loading ? "animate-spin" : ""} />
                            </button>
                        </div>
                    </div>

                    {/* Simple Symbol Pills + Date Picker + Collapsible Settings */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-line bg-surface p-2.5 sm:p-3">
                        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full">
                            {SYMBOLS.map((s) => {
                                const active = symbol === s.value;
                                return (
                                    <button
                                        key={s.value}
                                        type="button"
                                        onClick={() => handleSymbolChange(s.value)}
                                        className={`shrink-0 rounded-lg px-3 py-1.5 text-xs sm:text-sm font-bold transition cursor-pointer ${
                                            active
                                                ? "bg-emerald-500 text-white shadow-xs"
                                                : "bg-surface-raised text-fg-muted hover:bg-surface-hover hover:text-fg"
                                        }`}
                                    >
                                        {s.label}
                                    </button>
                                );
                            })}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <select
                                aria-label="Trading / Backtest Date"
                                value={date || data?.date || ""}
                                onChange={(e) => {
                                    const next = e.target.value;
                                    setDate(next);
                                    loadData({ date: next, scan: false });
                                }}
                                className="rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 text-xs sm:text-sm font-semibold text-fg focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                            >
                                {(data?.recentDates || []).length > 0 && (
                                    <optgroup label="Live / Recent">
                                        {data.recentDates.map((d) => (
                                            <option key={`r-${d}`} value={d}>
                                                {d}
                                            </option>
                                        ))}
                                    </optgroup>
                                )}
                                {(() => {
                                    const recentSet = new Set(data?.recentDates || []);
                                    const bt = (data?.backtestDates || []).filter((d) => !recentSet.has(d));
                                    if (!bt.length && !(data?.recentDates || []).length) {
                                        return (data?.availableDates || []).map((d) => (
                                            <option key={d} value={d}>{d}</option>
                                        ));
                                    }
                                    if (!bt.length) return null;
                                    return (
                                        <optgroup label={`Backtest History (${bt.length})`}>
                                            {bt.map((d) => (
                                                <option key={`b-${d}`} value={d}>
                                                    {d} (BT)
                                                </option>
                                            ))}
                                        </optgroup>
                                    );
                                })()}
                            </select>
                            {data?.isBacktestMode && (
                                <span className="rounded-md bg-blue-500/15 border border-blue-500/30 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                                    Backtest
                                </span>
                            )}

                            <button
                                type="button"
                                onClick={() => setShowSettings((v) => !v)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover transition cursor-pointer"
                            >
                                <FiSliders size={13} />
                                <span>
                                    {lots}L · +{targetPts}/-{stopLossPts}
                                </span>
                                {showSettings ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
                            </button>
                        </div>
                    </div>

                    {/* Collapsible Advanced Settings */}
                    {showSettings && (
                        <div className="rounded-2xl border border-line bg-surface p-3.5 sm:p-4 grid grid-cols-2 sm:grid-cols-5 gap-3">
                            <label className="flex flex-col gap-1">
                                <span className="text-[11px] font-semibold text-fg-muted">Expiry</span>
                                <select
                                    value={expiry || data?.expiry || ""}
                                    onChange={(e) => {
                                        const next = e.target.value;
                                        setExpiry(next);
                                        loadData({ expiry: next, scan: false });
                                    }}
                                    className="rounded-lg border border-line bg-surface-raised px-2.5 py-2 text-xs sm:text-sm font-semibold text-fg"
                                >
                                    {(data?.expiries || []).length > 0 ? (
                                        data.expiries.map((ex) => (
                                            <option key={ex} value={ex}>
                                                {ex}
                                            </option>
                                        ))
                                    ) : (
                                        <option value="">Default</option>
                                    )}
                                </select>
                            </label>

                            <label className="flex flex-col gap-1">
                                <span className="text-[11px] font-semibold text-fg-muted">Lots Multiplier</span>
                                <input
                                    type="number"
                                    min={1}
                                    max={50}
                                    value={lots}
                                    onChange={(e) => setLots(Math.max(1, Number(e.target.value) || 1))}
                                    className="rounded-lg border border-line bg-surface-raised px-2.5 py-2 text-xs sm:text-sm font-semibold text-fg"
                                />
                            </label>

                            <label className="flex flex-col gap-1">
                                <span className="text-[11px] font-semibold text-fg-muted">Profit Target (pts)</span>
                                <input
                                    type="number"
                                    min={1}
                                    max={500}
                                    value={targetPts}
                                    onChange={(e) => setTargetPts(Math.max(1, Number(e.target.value) || 15))}
                                    className="rounded-lg border border-line bg-surface-raised px-2.5 py-2 text-xs sm:text-sm font-semibold text-up"
                                />
                            </label>

                            <label className="flex flex-col gap-1">
                                <span className="text-[11px] font-semibold text-fg-muted">Stop Loss (pts)</span>
                                <input
                                    type="number"
                                    min={1}
                                    max={500}
                                    value={stopLossPts}
                                    onChange={(e) => setStopLossPts(Math.max(1, Number(e.target.value) || 15))}
                                    className="rounded-lg border border-line bg-surface-raised px-2.5 py-2 text-xs sm:text-sm font-semibold text-down"
                                />
                            </label>

                            <div className="col-span-2 sm:col-span-1 flex flex-col justify-end gap-1">
                                <span className="text-[11px] font-semibold text-fg-muted">1m Cross Rule</span>
                                <div className="flex gap-1.5">
                                    <select
                                        value={crossMode}
                                        onChange={(e) => setCrossMode(e.target.value)}
                                        className="flex-1 min-w-0 rounded-lg border border-line bg-surface-raised px-2 py-2 text-xs font-semibold text-fg"
                                    >
                                        <option value="close">Close Cross</option>
                                        <option value="touch">Wick Touch</option>
                                    </select>
                                    <button
                                        type="button"
                                        onClick={() => loadData({ scan: true })}
                                        className="rounded-lg bg-emerald-500 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-600 transition cursor-pointer"
                                    >
                                        Apply
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Error Notice */}
                {error && (
                    <div className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-down">
                        <FiAlertTriangle size={16} className="shrink-0" />
                        <span>{error}</span>
                    </div>
                )}

                {/* 2. Hero Answer Card — Answers "What happened today?" in 2 seconds */}
                <section className={`rounded-2xl border p-4 sm:p-5 transition ${heroStyles[summary.tone]}`}>
                    <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                        <div className="flex items-start gap-3 min-w-0">
                            <div className="mt-0.5">{heroIcon}</div>
                            <div className="min-w-0">
                                <div className="text-[11px] font-bold uppercase tracking-wider text-fg-muted">
                                    {symbol} · {data?.date || "—"} {data?.lastBarTime ? `(Updated ${data.lastBarTime} IST)` : ""}
                                </div>
                                <h2 className="mt-0.5 text-lg sm:text-xl font-bold text-fg leading-snug">
                                    {loading ? "Checking today's setup…" : summary.title}
                                </h2>
                                <p className="mt-1 text-xs sm:text-sm text-fg-muted leading-relaxed max-w-2xl">
                                    {summary.desc}
                                </p>
                            </div>
                        </div>

                        {/* Big clear P&L readout when a trade exists */}
                        {spread?.available ? (
                            <div className="shrink-0 rounded-xl border border-line bg-surface px-4 py-3 text-left md:text-right">
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
                                    {exit ? "Final P&L" : "Live P&L"}
                                </div>
                                <div className={`mt-0.5 text-2xl sm:text-3xl font-extrabold font-mono ${mtmPositive ? "text-up" : "text-down"}`}>
                                    {fmtInr(spread.currentMtmRupees, true)}
                                </div>
                                <div className={`text-xs font-mono font-bold ${mtmPositive ? "text-up" : "text-down"}`}>
                                    {fmtPts(spread.currentMtmPts)}
                                </div>
                            </div>
                        ) : (
                            <button
                                type="button"
                                onClick={() => setActiveTab("history")}
                                className="shrink-0 self-start md:self-center inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-4 py-2.5 text-xs sm:text-sm font-bold text-fg hover:bg-surface-hover transition cursor-pointer"
                            >
                                Check Past 10 Days
                                <FiArrowRight size={14} />
                            </button>
                        )}
                    </div>

                    {/* 4 Simple Key Numbers */}
                    <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-2.5">
                        <div className="rounded-xl border border-line bg-surface/80 px-3 py-2.5 min-w-0">
                            <div className="text-[11px] font-semibold text-fg-muted">Yesterday Close</div>
                            <div className="mt-0.5 text-sm sm:text-base font-bold font-mono text-fg">
                                {prevClose ? fmtNum(prevClose.close) : "—"}
                            </div>
                            <div className="text-[10px] text-fg-subtle">{prevClose ? prevClose.date : "Last 5m bar"}</div>
                        </div>

                        <div className="rounded-xl border border-line bg-surface/80 px-3 py-2.5 min-w-0">
                            <div className="text-[11px] font-semibold text-fg-muted">9:15–9:20 Range</div>
                            <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1 text-xs sm:text-base font-bold font-mono">
                                {or ? (
                                    <>
                                        <span className="text-up">{fmtNum(or.high)}</span>
                                        <span className="text-fg-subtle">–</span>
                                        <span className="text-down">{fmtNum(or.low)}</span>
                                    </>
                                ) : (
                                    <span className="text-fg-subtle">—</span>
                                )}
                            </div>
                            <div className="text-[10px] text-fg-subtle">
                                {or ? `${fmtNum(or.rangePts)} pts wide` : "Opening candle"}
                            </div>
                        </div>

                        <div className="rounded-xl border border-line bg-surface/80 px-3 py-2.5 min-w-0">
                            <div className="text-[11px] font-semibold text-fg-muted">Trade Taken</div>
                            <div className="mt-0.5 text-sm sm:text-base font-bold text-fg">
                                {entry ? (
                                    <span className={entry.side === "LONG" ? "text-up" : "text-down"}>
                                        {entry.side} @ {entry.time}
                                    </span>
                                ) : (
                                    <span className="text-fg-muted">None</span>
                                )}
                            </div>
                            <div className="text-[10px] text-fg-subtle">
                                {entry ? `Spot ${fmtNum(entry.spot)}` : "No entry signal"}
                            </div>
                        </div>

                        <div className="rounded-xl border border-line bg-surface/80 px-3 py-2.5 min-w-0">
                            <div className="text-[11px] font-semibold text-fg-muted">Margin Needed</div>
                            <div className="mt-0.5 text-sm sm:text-base font-bold font-mono text-fg">
                                {data?.margin?.available ? fmtInr(data.margin.margin) : "—"}
                            </div>
                            <div className="text-[10px] text-fg-subtle">
                                Lot size {data?.lotSize ?? "—"} × {data?.lotMultiplier ?? lots}
                            </div>
                        </div>
                    </div>
                </section>

                {/* 3. Easy Step-by-Step Strategy Flow */}
                <section className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                        <h2 className="text-base sm:text-lg font-bold text-fg">How Today Played Out (Step by Step)</h2>
                        <span className="text-xs text-fg-muted">
                            {data?.pricingSource === "upstox_real_option_1m"
                                ? "Using Real Upstox 1-min Option Prices"
                                : data?.pricingSource === "estimated_black_scholes"
                                  ? "Estimated (BS — no stored option bars)"
                                  : `Rule: +${targetPts} pts Target / -${stopLossPts} pts SL`}
                        </span>
                    </div>

                    {/* Step 1: Opening Candle */}
                    <div className="rounded-2xl border border-line bg-surface p-4">
                        <StepHeader
                            num="1"
                            title="First 5-Min Candle (9:15 AM – 9:20 AM)"
                            statusText={or?.completed ? "Captured" : or ? "Forming…" : "Waiting"}
                            statusTone={step1Tone}
                        />
                        {or ? (
                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center sm:text-left">
                                <div className="rounded-lg bg-surface-raised px-3 py-2">
                                    <div className="text-[10px] font-semibold uppercase text-fg-muted">Open</div>
                                    <div className="font-mono text-sm font-bold text-fg">{fmtNum(or.open)}</div>
                                </div>
                                <div className="rounded-lg bg-surface-raised px-3 py-2">
                                    <div className="text-[10px] font-semibold uppercase text-fg-muted">High</div>
                                    <div className="font-mono text-sm font-bold text-up">{fmtNum(or.high)}</div>
                                </div>
                                <div className="rounded-lg bg-surface-raised px-3 py-2">
                                    <div className="text-[10px] font-semibold uppercase text-fg-muted">Low</div>
                                    <div className="font-mono text-sm font-bold text-down">{fmtNum(or.low)}</div>
                                </div>
                                <div className="rounded-lg bg-surface-raised px-3 py-2">
                                    <div className="text-[10px] font-semibold uppercase text-fg-muted">Close</div>
                                    <div className="font-mono text-sm font-bold text-fg">{fmtNum(or.close)}</div>
                                </div>
                                <div className="col-span-2 sm:col-span-1 rounded-lg bg-amber-500/10 border border-amber-500/25 px-3 py-2">
                                    <div className="text-[10px] font-semibold uppercase text-amber-700 dark:text-amber-300">
                                        Prev Close
                                    </div>
                                    <div className="font-mono text-sm font-bold text-fg">
                                        {prevClose ? fmtNum(prevClose.close) : "—"}
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <p className="text-xs text-fg-muted">Waiting for the 9:15–9:20 AM candle to appear.</p>
                        )}
                    </div>

                    <div className="flex justify-center text-fg-subtle">
                        <FiArrowDown size={15} />
                    </div>

                    {/* Step 2: Direction Check (LONG vs SHORT) */}
                    <div className="rounded-2xl border border-line bg-surface p-4">
                        <StepHeader
                            num="2"
                            title="Check Direction Against Yesterday's Close"
                            statusText={
                                longState?.conditionMet && shortState?.conditionMet
                                    ? "Both Eligible"
                                    : longState?.conditionMet
                                      ? "LONG Eligible"
                                      : shortState?.conditionMet
                                        ? "SHORT Eligible"
                                        : "Neither Matched"
                            }
                            statusTone={step2Tone}
                        />
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {/* LONG Card */}
                            <div
                                className={`rounded-xl border p-3.5 ${
                                    longState?.conditionMet
                                        ? "border-emerald-500/50 bg-emerald-500/10"
                                        : "border-line bg-surface-muted/60"
                                }`}
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 font-bold text-sm text-fg">
                                        <FiTrendingUp className="text-up" size={16} />
                                        LONG Setup
                                    </div>
                                    <span
                                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                            longState?.conditionMet
                                                ? "bg-emerald-500/20 text-up"
                                                : "bg-surface-raised text-fg-muted"
                                        }`}
                                    >
                                        {longState?.conditionMet ? "✓ PASSED" : "✗ NOT MET"}
                                    </span>
                                </div>
                                <div className="mt-1.5 text-xs text-fg-muted">
                                    Rule: <strong className="text-fg">9:15 Close &gt; Yesterday Close</strong>
                                </div>
                                <div className="mt-1 text-xs font-mono font-bold text-fg">
                                    {or && prevClose
                                        ? `${fmtNum(or.close)} ${longState?.conditionMet ? ">" : "≤"} ${fmtNum(prevClose.close)}`
                                        : "—"}
                                </div>
                            </div>

                            {/* SHORT Card */}
                            <div
                                className={`rounded-xl border p-3.5 ${
                                    shortState?.conditionMet
                                        ? "border-rose-500/50 bg-rose-500/10"
                                        : "border-line bg-surface-muted/60"
                                }`}
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 font-bold text-sm text-fg">
                                        <FiTrendingDown className="text-down" size={16} />
                                        SHORT Setup
                                    </div>
                                    <span
                                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                            shortState?.conditionMet
                                                ? "bg-rose-500/20 text-down"
                                                : "bg-surface-raised text-fg-muted"
                                        }`}
                                    >
                                        {shortState?.conditionMet ? "✓ PASSED" : "✗ NOT MET"}
                                    </span>
                                </div>
                                <div className="mt-1.5 text-xs text-fg-muted">
                                    Rule: <strong className="text-fg">9:15 Open &lt; Yesterday Close</strong>
                                </div>
                                <div className="mt-1 text-xs font-mono font-bold text-fg">
                                    {or && prevClose
                                        ? `${fmtNum(or.open)} ${shortState?.conditionMet ? "<" : "≥"} ${fmtNum(prevClose.close)}`
                                        : "—"}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="flex justify-center text-fg-subtle">
                        <FiArrowDown size={15} />
                    </div>

                    {/* Step 3: Entry Trigger Sequence */}
                    <div className="rounded-2xl border border-line bg-surface p-4">
                        <StepHeader
                            num="3"
                            title={
                                activeBranch
                                    ? `${activeBranch.side} Trigger Sequence (3 Confirmations)`
                                    : "Entry Trigger Sequence (3 Confirmations)"
                            }
                            statusText={entry ? `Entered @ ${entry.time}` : activeBranch ? "In Progress" : "Skipped"}
                            statusTone={step3Tone}
                        />

                        {activeBranch ? (
                            <div className="flex flex-col md:flex-row items-stretch gap-2.5">
                                <MiniStepPill
                                    label={activeBranch.side === "LONG" ? "A. Break Above High" : "A. Break Below Low"}
                                    value={activeBranch.breakoutSeen ? `${activeBranch.breakoutAt} IST` : "Waiting"}
                                    sub={
                                        activeBranch.breakoutSeen
                                            ? `Hit ${fmtNum(activeBranch.breakoutPrice)}`
                                            : `Need ${activeBranch.side === "LONG" ? `> ${fmtNum(or?.high)}` : `< ${fmtNum(or?.low)}`}`
                                    }
                                    done={activeBranch.breakoutSeen}
                                    active={activeBranch.stage === "WAITING_BREAKOUT"}
                                />
                                <div className="flex items-center justify-center text-fg-subtle shrink-0">
                                    <FiArrowRight className="hidden md:block" size={16} />
                                    <FiArrowDown className="md:hidden" size={14} />
                                </div>
                                <MiniStepPill
                                    label="B. 5m Back Inside Range"
                                    value={activeBranch.returnInsideSeen ? `${activeBranch.returnInsideAt}` : "Waiting"}
                                    sub={
                                        activeBranch.returnInsideSeen
                                            ? `Closed @ ${fmtNum(activeBranch.returnInsidePrice)}`
                                            : `Close inside ${fmtNum(or?.low)}–${fmtNum(or?.high)}`
                                    }
                                    done={activeBranch.returnInsideSeen}
                                    active={activeBranch.stage === "WAITING_RETURN_INSIDE"}
                                />
                                <div className="flex items-center justify-center text-fg-subtle shrink-0">
                                    <FiArrowRight className="hidden md:block" size={16} />
                                    <FiArrowDown className="md:hidden" size={14} />
                                </div>
                                <MiniStepPill
                                    label={activeBranch.side === "LONG" ? "C. 1m Cross High ↑" : "C. 1m Cross Low ↓"}
                                    value={activeBranch.entryTriggered ? `${activeBranch.entryAt} IST` : "Waiting"}
                                    sub={
                                        activeBranch.entryTriggered
                                            ? `Entry Spot ${fmtNum(activeBranch.entryPrice)}`
                                            : `Re-cross ${activeBranch.side === "LONG" ? fmtNum(or?.high) : fmtNum(or?.low)}`
                                    }
                                    done={activeBranch.entryTriggered}
                                    active={activeBranch.stage === "WAITING_1M_RECROSS"}
                                />
                            </div>
                        ) : (
                            <p className="text-xs sm:text-sm text-fg-muted">
                                Skipped because neither LONG nor SHORT passed Step 2 on this date.
                                When a direction qualifies, the algo waits for:{" "}
                                <strong className="text-fg">Breakout</strong> →{" "}
                                <strong className="text-fg">5m candle closes back inside range</strong> →{" "}
                                <strong className="text-fg">1m candle crosses opening High/Low again</strong>.
                            </p>
                        )}
                    </div>

                    {/* Steps 4 & 5: Shown prominently when a trade actually exists, compact otherwise */}
                    {entry && spread?.available && (
                        <>
                            <div className="flex justify-center text-fg-subtle">
                                <FiArrowDown size={15} />
                            </div>

                            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                                {/* Step 4: Two-Leg Ratio Spread */}
                                <div className="lg:col-span-7 rounded-2xl border border-line bg-surface p-4">
                                    <StepHeader
                                        num="4"
                                        title={`${entry.side} Ratio Spread Position (2 Legs)`}
                                        statusText={`Net Credit ${fmtNum(spread.netEntryCreditPts)} pts`}
                                        statusTone={step4Tone}
                                    />
                                    <div className="space-y-2.5">
                                        {spread.legs.map((leg) => (
                                            <div
                                                key={`${leg.action}-${leg.strike}-${leg.right}`}
                                                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface-raised/60 px-3.5 py-3"
                                            >
                                                <div className="flex items-center gap-2.5 min-w-0">
                                                    <span
                                                        className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-extrabold ${
                                                            leg.action === "SELL"
                                                                ? "bg-rose-500/15 text-down"
                                                                : "bg-emerald-500/15 text-up"
                                                        }`}
                                                    >
                                                        {leg.action} {leg.lots * lots} {leg.lots * lots > 1 ? "Lots" : "Lot"}
                                                    </span>
                                                    <div>
                                                        <div className="font-mono text-sm font-bold text-fg">
                                                            {leg.strike} {leg.right}
                                                        </div>
                                                        <div className="text-[11px] text-fg-muted">
                                                            {leg.moneyness} · Qty {leg.qty}
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="flex items-center gap-4 text-right">
                                                    <div>
                                                        <div className="text-[10px] font-semibold uppercase text-fg-muted">
                                                            Entry → {exit ? "Exit" : "Now"}
                                                        </div>
                                                        <div className="font-mono text-xs sm:text-sm font-semibold text-fg">
                                                            {fmtNum(leg.entryPrice)} → {fmtNum(exit ? leg.exitPrice : leg.ltp)}
                                                        </div>
                                                    </div>
                                                    <div className="min-w-[82px]">
                                                        <div className="text-[10px] font-semibold uppercase text-fg-muted">P&amp;L</div>
                                                        <div
                                                            className={`font-mono text-sm font-extrabold ${
                                                                leg.pnlRupees >= 0 ? "text-up" : "text-down"
                                                            }`}
                                                        >
                                                            {fmtInr(leg.pnlRupees, true)}
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                {/* Step 5: Auto Exit Meter (-15 to +15) */}
                                <div className="lg:col-span-5 rounded-2xl border border-line bg-surface p-4 flex flex-col justify-between">
                                    <div>
                                        <StepHeader
                                            num="5"
                                            title="Auto Exit Rule (Both Legs)"
                                            statusText={exit ? exit.label : "Monitoring"}
                                            statusTone={step5Tone}
                                        />
                                        <p className="text-xs text-fg-muted leading-relaxed">
                                            Exits both option legs together as soon as combined spread MTM hits{" "}
                                            <strong className="text-up">+{targetPts} pts</strong> profit or{" "}
                                            <strong className="text-down">-{stopLossPts} pts</strong> loss.
                                        </p>

                                        {/* Simple visual meter bar */}
                                        <div className="mt-5">
                                            <div className="flex justify-between text-[11px] font-mono font-bold mb-1.5">
                                                <span className="text-down">-{stopLossPts} SL</span>
                                                <span className="text-fg-muted">0</span>
                                                <span className="text-up">+{targetPts} Target</span>
                                            </div>
                                            <div className="relative h-3.5 w-full rounded-full bg-gradient-to-r from-rose-500/30 via-surface-raised to-emerald-500/30 border border-line overflow-hidden">
                                                <div className="absolute left-1/2 top-0 bottom-0 w-px bg-fg-subtle/60" />
                                                <div
                                                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-4 w-4 rounded-full border-2 border-surface shadow-sm ${
                                                        mtmPositive ? "bg-emerald-500" : "bg-rose-500"
                                                    }`}
                                                    style={{ left: `${meterPct}%` }}
                                                />
                                            </div>
                                        </div>
                                    </div>

                                    <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                                        <div className="rounded-lg bg-surface-raised p-2">
                                            <div className="text-[10px] text-fg-muted">Best</div>
                                            <div className="font-mono text-xs font-bold text-up">{fmtPts(spread.peakMtmPts)}</div>
                                        </div>
                                        <div className="rounded-lg bg-surface-raised p-2">
                                            <div className="text-[10px] text-fg-muted">Worst</div>
                                            <div className="font-mono text-xs font-bold text-down">{fmtPts(spread.troughMtmPts)}</div>
                                        </div>
                                        <div className="rounded-lg bg-surface-raised p-2">
                                            <div className="text-[10px] text-fg-muted">Exit Time</div>
                                            <div className="font-mono text-xs font-bold text-fg">
                                                {exit ? `${exit.time}` : "Open"}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </>
                    )}
                </section>

                {/* 4. Clean Tabbed Section: Charts | Past 10 Days | Log */}
                <section className="rounded-2xl border border-line bg-surface overflow-hidden">
                    <div className="flex items-center gap-1 border-b border-line bg-surface-muted/60 px-3 pt-2 overflow-x-auto no-scrollbar">
                        {[
                            { id: "charts", label: "Charts" },
                            { id: "history", label: `Past ${recentScan.length || 10} Days` },
                            { id: "log", label: `Event Log (${data?.events?.length || 0})` },
                        ].map((tab) => {
                            const active = activeTab === tab.id;
                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => setActiveTab(tab.id)}
                                    className={`shrink-0 px-4 py-2.5 text-xs sm:text-sm font-bold border-b-2 transition cursor-pointer ${
                                        active
                                            ? "border-emerald-500 text-fg"
                                            : "border-transparent text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    {tab.label}
                                </button>
                            );
                        })}
                    </div>

                    <div className="p-4 sm:p-5">
                        {activeTab === "charts" && (
                            <div className={`grid grid-cols-1 ${mtmChartData.length > 0 ? "lg:grid-cols-2" : ""} gap-5`}>
                                {mtmChartData.length > 0 && (
                                    <div>
                                        <div className="flex items-center justify-between gap-2 mb-2">
                                            <h3 className="text-sm font-bold text-fg">Profit / Loss Curve (pts)</h3>
                                            <span className={`font-mono text-xs font-bold ${mtmPositive ? "text-up" : "text-down"}`}>
                                                {fmtPts(spread.currentMtmPts)}
                                            </span>
                                        </div>
                                        <div className="h-[240px] w-full">
                                            <ResponsiveContainer width="100%" height="100%">
                                                <AreaChart data={mtmChartData} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                                                    <CartesianGrid strokeDasharray="3 3" stroke="var(--bs-line)" />
                                                    <XAxis dataKey="time" tick={{ fontSize: 11, fill: "var(--bs-fg-muted)" }} minTickGap={24} />
                                                    <YAxis tick={{ fontSize: 11, fill: "var(--bs-fg-muted)" }} />
                                                    <Tooltip
                                                        contentStyle={{
                                                            backgroundColor: "var(--bs-surface-raised)",
                                                            border: "1px solid var(--bs-line)",
                                                            borderRadius: "10px",
                                                            fontSize: "12px",
                                                            color: "var(--bs-fg)",
                                                        }}
                                                        formatter={(value) => [fmtPts(value), "Spread MTM"]}
                                                    />
                                                    <ReferenceLine y={targetPts} stroke="#10b981" strokeDasharray="4 4" />
                                                    <ReferenceLine y={-stopLossPts} stroke="#f43f5e" strokeDasharray="4 4" />
                                                    <ReferenceLine y={0} stroke="var(--bs-fg-subtle)" />
                                                    <Area
                                                        type="monotone"
                                                        dataKey="mtmPts"
                                                        stroke={mtmPositive ? "var(--bs-up)" : "var(--bs-down)"}
                                                        fill={mtmPositive ? "var(--bs-up)" : "var(--bs-down)"}
                                                        fillOpacity={0.14}
                                                        strokeWidth={2}
                                                        dot={false}
                                                    />
                                                </AreaChart>
                                            </ResponsiveContainer>
                                        </div>
                                    </div>
                                )}

                                {spotChartData.length > 0 ? (
                                    <div>
                                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                            <h3 className="text-sm font-bold text-fg">{symbol} Spot Price vs Opening Range</h3>
                                            <div className="flex items-center gap-3 text-[11px] font-mono">
                                                <span className="text-up">● High</span>
                                                <span className="text-down">● Low</span>
                                                <span className="text-amber-500">● Prev Close</span>
                                            </div>
                                        </div>
                                        <div className="h-[240px] w-full">
                                            <ResponsiveContainer width="100%" height="100%">
                                                <LineChart data={spotChartData} margin={{ top: 10, right: 12, left: -4, bottom: 0 }}>
                                                    <CartesianGrid strokeDasharray="3 3" stroke="var(--bs-line)" />
                                                    <XAxis dataKey="time" tick={{ fontSize: 11, fill: "var(--bs-fg-muted)" }} minTickGap={30} />
                                                    <YAxis domain={["auto", "auto"]} tick={{ fontSize: 11, fill: "var(--bs-fg-muted)" }} />
                                                    <Tooltip
                                                        contentStyle={{
                                                            backgroundColor: "var(--bs-surface-raised)",
                                                            border: "1px solid var(--bs-line)",
                                                            borderRadius: "10px",
                                                            fontSize: "12px",
                                                            color: "var(--bs-fg)",
                                                        }}
                                                    />
                                                    {or && <ReferenceLine y={or.high} stroke="#10b981" strokeDasharray="4 4" />}
                                                    {or && <ReferenceLine y={or.low} stroke="#f43f5e" strokeDasharray="4 4" />}
                                                    {prevClose && <ReferenceLine y={prevClose.close} stroke="#f59e0b" strokeDasharray="2 4" />}
                                                    {entry && <ReferenceLine x={entry.time} stroke="#38bdf8" strokeDasharray="3 3" />}
                                                    <Line type="monotone" dataKey="close" stroke="#38bdf8" strokeWidth={1.8} dot={false} />
                                                </LineChart>
                                            </ResponsiveContainer>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="py-10 text-center text-sm text-fg-muted">
                                        No intraday chart bars available for this date.
                                    </div>
                                )}
                            </div>
                        )}

                        {activeTab === "history" && (
                            <div>
                                {recentScan.length > 0 ? (
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-xs sm:text-sm min-w-[580px]">
                                            <thead className="text-fg-muted border-b border-line">
                                                <tr>
                                                    <th className="px-3 py-2 text-left font-semibold">Date</th>
                                                    <th className="px-3 py-2 text-center font-semibold">Signal</th>
                                                    <th className="px-3 py-2 text-left font-semibold">Entry Time</th>
                                                    <th className="px-3 py-2 text-right font-semibold">9:15 Range</th>
                                                    <th className="px-3 py-2 text-right font-semibold">Prev Close</th>
                                                    <th className="px-3 py-2 text-right font-semibold">Action</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-line">
                                                {recentScan.map((row) => {
                                                    const isSelected = row.date === data?.date;
                                                    return (
                                                        <tr
                                                            key={row.date}
                                                            onClick={() => handleSelectScanDate(row.date)}
                                                            className={`cursor-pointer transition ${
                                                                isSelected ? "bg-emerald-500/10" : "hover:bg-surface-hover"
                                                            }`}
                                                        >
                                                            <td className="px-3 py-2.5 font-mono font-bold text-fg">{row.date}</td>
                                                            <td className="px-3 py-2.5 text-center">
                                                                {row.signal === "LONG" ? (
                                                                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-up">
                                                                        LONG
                                                                    </span>
                                                                ) : row.signal === "SHORT" ? (
                                                                    <span className="rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-bold text-down">
                                                                        SHORT
                                                                    </span>
                                                                ) : (
                                                                    <span className="text-xs text-fg-subtle">No Trade</span>
                                                                )}
                                                            </td>
                                                            <td className="px-3 py-2.5 font-mono text-fg">
                                                                {row.entryTime ? `${row.entryTime} IST` : "—"}
                                                            </td>
                                                            <td className="px-3 py-2.5 text-right font-mono text-fg">
                                                                {fmtNum(row.orLow)} – {fmtNum(row.orHigh)}
                                                            </td>
                                                            <td className="px-3 py-2.5 text-right font-mono text-fg-muted">
                                                                {fmtNum(row.prevClose)}
                                                            </td>
                                                            <td className="px-3 py-2.5 text-right font-semibold text-up">
                                                                {isSelected ? "Viewing" : "View →"}
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                ) : (
                                    <div className="py-8 text-center text-sm text-fg-muted">No recent sessions found.</div>
                                )}
                            </div>
                        )}

                        {activeTab === "log" && (
                            <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                                {(data?.events || []).length > 0 ? (
                                    data.events.map((ev, idx) => (
                                        <div
                                            key={`${ev.time}-${ev.step}-${idx}`}
                                            className="flex items-start gap-2.5 rounded-xl border border-line bg-surface-muted/60 px-3.5 py-2.5 text-xs sm:text-sm"
                                        >
                                            <span className="shrink-0 font-mono font-bold text-fg-muted">{ev.time}</span>
                                            <span
                                                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                                    ev.branch === "LONG"
                                                        ? "bg-emerald-500/15 text-up"
                                                        : ev.branch === "SHORT"
                                                          ? "bg-rose-500/15 text-down"
                                                          : "bg-surface-raised text-fg-muted"
                                                }`}
                                            >
                                                {ev.branch}
                                            </span>
                                            <span className="text-fg leading-snug">{ev.message}</span>
                                        </div>
                                    ))
                                ) : (
                                    <div className="py-6 text-center text-sm text-fg-muted">No events recorded yet.</div>
                                )}
                            </div>
                        )}
                    </div>
                </section>
            </div>
        </div>
    );
}
