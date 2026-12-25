import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
    ResponsiveContainer,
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
    FiSliders,
    FiShield,
    FiAlertTriangle,
    FiMinusCircle,
    FiChevronDown,
    FiChevronUp,
    FiArrowRight,
} from "react-icons/fi";
import { fetchFibAlgoEvaluation } from "../services/algoApi";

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

function legBadge(leg) {
    if (!leg) return { text: "OFF", cls: "bg-surface-raised text-fg-subtle border-line" };
    if (leg.exit?.reason === "PROFIT_TARGET") return { text: "TARGET HIT", cls: "bg-emerald-500/15 text-up border-emerald-500/40" };
    if (leg.exit?.reason === "STOP_LOSS") return { text: "SL HIT", cls: "bg-rose-500/15 text-down border-rose-500/40" };
    if (leg.exit?.reason === "CUTOFF_1400") return { text: "2 PM CUTOFF EXIT", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40" };
    if (leg.status === "IN_TRADE") return { text: "SHORT OPEN", cls: "bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/40" };
    if (leg.status === "WAITING_FIB_382") return { text: "WAITING 0.382", cls: "bg-sky-500/10 text-sky-600 dark:text-sky-300 border-sky-500/30" };
    if (leg.status === "WAITING_11AM") return { text: "WAITING 11 AM", cls: "bg-surface-raised text-fg-muted border-line" };
    return { text: "NO 0.382 TOUCH", cls: "bg-surface-raised text-fg-muted border-line" };
}

function OptionLegCard({ leg, symbol, slMode }) {
    if (!leg) return null;
    const badge = legBadge(leg);
    const fib = leg.fib;
    const isProfit = (leg.pnlPts || 0) >= 0;

    const fibRows = fib
        ? [
              { label: "Fib 0.000 (High)", value: fib.fib0, tone: "text-fg-muted", tag: "Range High" },
              {
                  label: slMode === "half_full_range" ? "SL (0.236 + ½ Range)" : "SL (0.236 + ½ Zone)",
                  value: fib.slLevel,
                  tone: "text-down",
                  tag: "Stop Loss",
                  highlight: "border-rose-500/35 bg-rose-500/10",
              },
              { label: "Fib 0.236", value: fib.fib236, tone: "text-fg-muted", tag: "SL Ref" },
              {
                  label: "Fib 0.382",
                  value: fib.entryLevel,
                  tone: "text-sky-600 dark:text-sky-300",
                  tag: "SELL Entry",
                  highlight: "border-sky-500/40 bg-sky-500/10",
              },
              {
                  label: "Fib 0.500",
                  value: fib.targetLevel,
                  tone: "text-up",
                  tag: "Target (Profit)",
                  highlight: "border-emerald-500/40 bg-emerald-500/10",
              },
              { label: "Fib 1.000 (Low)", value: fib.fib1000, tone: "text-fg-muted", tag: "Range Low" },
          ]
        : [];

    return (
        <div className="rounded-2xl border border-line bg-surface p-4 space-y-4 flex flex-col">
            {/* Header */}
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                    <div className="flex items-center gap-2">
                        <span
                            className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                                leg.right === "CE"
                                    ? "bg-emerald-500/15 text-up"
                                    : "bg-rose-500/15 text-down"
                            }`}
                        >
                            2nd OTM {leg.right}
                        </span>
                        <h3 className="text-base font-bold font-mono text-fg">
                            {symbol} {leg.strike} {leg.right}
                        </h3>
                    </div>
                    <div className="mt-1 text-[11px] text-fg-muted">
                        {leg.pricingSource === "upstox_real_option_1m" ? (
                            <span className="text-up font-semibold">Real Upstox 1m Option Bars</span>
                        ) : (
                            <span className="text-amber-600 dark:text-amber-300 font-semibold">Estimated (BS — no option bars)</span>
                        )}
                        {leg.margin ? ` · SPAN ~${fmtInr(leg.margin)}` : ""}
                    </div>
                </div>
                <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${badge.cls}`}>
                    {badge.text}
                </span>
            </div>

            {/* Entry / Exit / P&L Mini Strip */}
            <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-surface-raised p-2.5">
                    <div className="text-[10px] font-semibold uppercase text-fg-muted">Entry (SELL)</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-fg">
                        {leg.entry ? `₹${fmtNum(leg.entry.price)}` : "—"}
                    </div>
                    <div className="text-[10px] text-fg-subtle">{leg.entry ? `${leg.entry.time} IST` : "Not triggered"}</div>
                </div>

                <div className="rounded-xl bg-surface-raised p-2.5">
                    <div className="text-[10px] font-semibold uppercase text-fg-muted">
                        {leg.exit ? "Exit (BUY)" : "Current LTP"}
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-fg">
                        {leg.exit ? `₹${fmtNum(leg.exit.price)}` : leg.currentLtp ? `₹${fmtNum(leg.currentLtp)}` : "—"}
                    </div>
                    <div className="text-[10px] text-fg-subtle">{leg.exit ? `${leg.exit.time} IST` : "Monitoring"}</div>
                </div>

                <div className="rounded-xl bg-surface-raised p-2.5">
                    <div className="text-[10px] font-semibold uppercase text-fg-muted">P&amp;L</div>
                    <div className={`mt-0.5 font-mono text-sm font-extrabold ${leg.entry ? (isProfit ? "text-up" : "text-down") : "text-fg-subtle"}`}>
                        {leg.entry ? fmtInr(leg.pnlRupees, true) : "—"}
                    </div>
                    <div className={`text-[10px] font-mono ${leg.entry ? (isProfit ? "text-up" : "text-down") : "text-fg-subtle"}`}>
                        {leg.entry ? fmtPts(leg.pnlPts) : "No trade"}
                    </div>
                </div>
            </div>

            {/* Reverse Fibonacci Ladder */}
            {fibRows.length > 0 && (
                <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-fg-muted">
                        <span>Reverse Fibonacci (9:15–11:00 Range)</span>
                        <span className="font-mono">Range: ₹{fmtNum(fib.range)}</span>
                    </div>
                    <div className="space-y-1">
                        {fibRows.map((row) => (
                            <div
                                key={row.label}
                                className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs ${
                                    row.highlight || "border-line bg-surface-muted/60"
                                }`}
                            >
                                <span className={`font-semibold ${row.tone}`}>{row.label}</span>
                                <div className="flex items-center gap-2">
                                    <span className="text-[10px] text-fg-subtle">{row.tag}</span>
                                    <span className="font-mono font-bold text-fg">₹{fmtNum(row.value)}</span>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Option Premium Chart with Fib Lines */}
            {Array.isArray(leg.series) && leg.series.length > 1 && fib && (
                <div className="pt-1">
                    <div className="text-[11px] font-semibold text-fg-muted mb-1.5">
                        Premium Chart (9:15 – 2:00 PM Cutoff)
                    </div>
                    <div className="h-[200px] w-full">
                        <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={leg.series} margin={{ top: 8, right: 10, left: -12, bottom: 0 }}>
                                <CartesianGrid strokeDasharray="3 3" stroke="var(--bs-line)" />
                                <XAxis dataKey="time" tick={{ fontSize: 10, fill: "var(--bs-fg-muted)" }} minTickGap={26} />
                                <YAxis domain={["auto", "auto"]} tick={{ fontSize: 10, fill: "var(--bs-fg-muted)" }} />
                                <Tooltip
                                    contentStyle={{
                                        backgroundColor: "var(--bs-surface-raised)",
                                        border: "1px solid var(--bs-line)",
                                        borderRadius: "10px",
                                        fontSize: "12px",
                                        color: "var(--bs-fg)",
                                    }}
                                    formatter={(v) => [`₹${fmtNum(v)}`, `${leg.strike} ${leg.right}`]}
                                />
                                <ReferenceLine y={fib.slLevel} stroke="#f43f5e" strokeDasharray="4 3" />
                                <ReferenceLine y={fib.entryLevel} stroke="#38bdf8" strokeDasharray="4 3" />
                                <ReferenceLine y={fib.targetLevel} stroke="#10b981" strokeDasharray="4 3" />
                                <ReferenceLine x="11:00" stroke="var(--bs-fg-subtle)" strokeDasharray="2 3" />
                                <ReferenceLine x="14:00" stroke="#f59e0b" strokeDasharray="2 3" />
                                <Line
                                    type="monotone"
                                    dataKey="price"
                                    stroke={leg.right === "CE" ? "#2dd4bf" : "#fb7185"}
                                    strokeWidth={1.8}
                                    dot={false}
                                />
                            </LineChart>
                        </ResponsiveContainer>
                    </div>
                </div>
            )}
        </div>
    );
}

export default function FibAlgoTrading() {
    const [symbol, setSymbol] = useState("NIFTY");
    const [date, setDate] = useState("");
    const [expiry, setExpiry] = useState("");
    const [lots, setLots] = useState(1);
    const [slMode, setSlMode] = useState("half_zone");
    const [optionChoice, setOptionChoice] = useState("BOTH");
    const [liveMonitor, setLiveMonitor] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    const [showLog, setShowLog] = useState(false);

    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const pollTimerRef = useRef(null);

    const loadData = useCallback(
        async (overrides = {}, silent = false) => {
            if (!silent) setLoading(true);
            setError(null);
            try {
                const res = await fetchFibAlgoEvaluation({
                    symbol: overrides.symbol ?? symbol,
                    date: overrides.date !== undefined ? overrides.date : date,
                    expiry: overrides.expiry !== undefined ? overrides.expiry : expiry,
                    lots: overrides.lots ?? lots,
                    slMode: overrides.slMode ?? slMode,
                    optionChoice: overrides.optionChoice ?? optionChoice,
                });
                setData(res);
                if (!overrides.date && res.date && date === "") setDate(res.date);
                if (res.expiry && expiry === "" && overrides.expiry === undefined) setExpiry(res.expiry);
            } catch (err) {
                setError(err.message || "Failed to evaluate Reverse Fib algo");
            } finally {
                if (!silent) setLoading(false);
            }
        },
        [symbol, date, expiry, lots, slMode, optionChoice]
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
            loadData({}, true);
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

    const totalPnl = Number(data?.totalPnlRupees || 0);
    const totalPts = Number(data?.totalPnlPts || 0);

    const hero = useMemo(() => {
        if (!data) {
            return {
                tone: "idle",
                title: "Loading Reverse Fib strategy…",
                desc: "Computing 2nd OTM CE & PE premiums and 9:15–11:00 AM range.",
            };
        }
        if (data.overallStatus === "TRADE_COMPLETED") {
            return {
                tone: totalPts >= 0 ? "up" : "down",
                title: totalPts >= 0 ? "Trades Completed — Net Profit" : "Trades Completed — Net Loss",
                desc: `Evaluated 2nd OTM option(s) on ${data.date} using Reverse Fibonacci on the 9:15–11:00 AM range with a hard 2:00 PM exit cutoff.`,
            };
        }
        if (data.overallStatus === "IN_TRADE") {
            return {
                tone: "active",
                title: "Short Position Running",
                desc: "Watching premium for Fib 0.500 profit target, SL cross, or 2:00 PM cutoff.",
            };
        }
        if (data.overallStatus === "WAITING_11AM") {
            return {
                tone: "active",
                title: "Waiting Until 11:00 AM",
                desc: "Market is still inside the 9:15–11:00 AM range-building window. Reverse Fib levels lock at 11:00 AM.",
            };
        }
        if (data.overallStatus === "WAITING_FIB_382") {
            return {
                tone: "active",
                title: "Watching for Fib 0.382 Touch",
                desc: "Range locked at 11:00 AM. Will sell 2nd OTM option if premium moves up to touch Fib 0.382 before 2:00 PM.",
            };
        }
        return {
            tone: "idle",
            title: "No Entry Triggered Before 2:00 PM",
            desc: "Neither selected 2nd OTM option moved up to touch its Fib 0.382 entry level inside the 11:00 AM – 2:00 PM window.",
        };
    }, [data, totalPts]);

    const heroStyles = {
        up: "border-emerald-500/40 bg-emerald-500/[0.08]",
        down: "border-rose-500/40 bg-rose-500/[0.08]",
        active: "border-sky-500/40 bg-sky-500/[0.08]",
        idle: "border-line bg-surface",
    };

    const HeroIcon =
        hero.tone === "up"
            ? FiCheckCircle
            : hero.tone === "down"
              ? FiXCircle
              : hero.tone === "active"
                ? FiClock
                : FiMinusCircle;

    return (
        <div className="min-h-screen bg-page text-fg">
            <div className="mx-auto w-full max-w-[1200px] px-3 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5">
                {/* Header */}
                <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-fg">
                                Reverse Fib 2nd OTM Algo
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
                            <Link
                                to="/algo-trading"
                                className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-fg-muted hover:text-fg hover:bg-surface-hover transition"
                            >
                                ORB Ratio Algo
                                <FiArrowRight size={12} />
                            </Link>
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
                                onClick={() => loadData({})}
                                disabled={loading}
                                title="Refresh"
                                className="inline-flex items-center justify-center rounded-lg border border-line bg-surface px-2.5 py-1.5 text-fg hover:bg-surface-hover transition disabled:opacity-50 cursor-pointer"
                            >
                                <FiRefreshCw size={14} className={loading ? "animate-spin" : ""} />
                            </button>
                        </div>
                    </div>

                    {/* Symbol Pills + Date + Settings Toggle */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-line bg-surface p-2.5 sm:p-3">
                        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full">
                            {SYMBOLS.map((s) => (
                                <button
                                    key={s.value}
                                    type="button"
                                    onClick={() => handleSymbolChange(s.value)}
                                    className={`shrink-0 rounded-lg px-3 py-1.5 text-xs sm:text-sm font-bold transition cursor-pointer ${
                                        symbol === s.value
                                            ? "bg-emerald-500 text-white shadow-xs"
                                            : "bg-surface-raised text-fg-muted hover:bg-surface-hover hover:text-fg"
                                    }`}
                                >
                                    {s.label}
                                </button>
                            ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <select
                                aria-label="Trading / Backtest Date"
                                value={date || data?.date || ""}
                                onChange={(e) => {
                                    const next = e.target.value;
                                    setDate(next);
                                    loadData({ date: next });
                                }}
                                className="rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 text-xs sm:text-sm font-semibold text-fg"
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
                                    {lots}L · {optionChoice}
                                </span>
                                {showSettings ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
                            </button>
                        </div>
                    </div>

                    {showSettings && (
                        <div className="rounded-2xl border border-line bg-surface p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <label className="flex flex-col gap-1">
                                <span className="text-[11px] font-semibold text-fg-muted">Expiry</span>
                                <select
                                    value={expiry || data?.expiry || ""}
                                    onChange={(e) => {
                                        setExpiry(e.target.value);
                                        loadData({ expiry: e.target.value });
                                    }}
                                    className="rounded-lg border border-line bg-surface-raised px-2.5 py-2 text-xs font-semibold text-fg"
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
                                <span className="text-[11px] font-semibold text-fg-muted">Lots per Option</span>
                                <input
                                    type="number"
                                    min={1}
                                    max={50}
                                    value={lots}
                                    onChange={(e) => setLots(Math.max(1, Number(e.target.value) || 1))}
                                    className="rounded-lg border border-line bg-surface-raised px-2.5 py-2 text-xs font-semibold text-fg"
                                />
                            </label>

                            <label className="flex flex-col gap-1">
                                <span className="text-[11px] font-semibold text-fg-muted">2nd OTM Choice</span>
                                <select
                                    value={optionChoice}
                                    onChange={(e) => setOptionChoice(e.target.value)}
                                    className="rounded-lg border border-line bg-surface-raised px-2.5 py-2 text-xs font-semibold text-fg"
                                >
                                    <option value="BOTH">Both CE &amp; PE</option>
                                    <option value="CE">Only 2nd OTM CE</option>
                                    <option value="PE">Only 2nd OTM PE</option>
                                </select>
                            </label>

                            <div className="flex flex-col justify-end gap-1">
                                <span className="text-[11px] font-semibold text-fg-muted">SL Formula</span>
                                <div className="flex gap-1.5">
                                    <select
                                        value={slMode}
                                        onChange={(e) => setSlMode(e.target.value)}
                                        className="flex-1 min-w-0 rounded-lg border border-line bg-surface-raised px-2 py-2 text-xs font-semibold text-fg"
                                    >
                                        <option value="half_zone">0.236 + ½ Zone</option>
                                        <option value="half_full_range">0.236 + ½ Range</option>
                                    </select>
                                    <button
                                        type="button"
                                        onClick={() => loadData({})}
                                        className="rounded-lg bg-emerald-500 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-600 cursor-pointer"
                                    >
                                        Apply
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {error && (
                    <div className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-down">
                        <FiAlertTriangle size={16} className="shrink-0" />
                        <span>{error}</span>
                    </div>
                )}

                {/* Hero Summary Card */}
                <section className={`rounded-2xl border p-4 sm:p-5 ${heroStyles[hero.tone]}`}>
                    <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                        <div className="flex items-start gap-3 min-w-0">
                            <HeroIcon
                                size={26}
                                className={`shrink-0 mt-0.5 ${
                                    hero.tone === "up"
                                        ? "text-up"
                                        : hero.tone === "down"
                                          ? "text-down"
                                          : hero.tone === "active"
                                            ? "text-sky-500"
                                            : "text-fg-muted"
                                }`}
                            />
                            <div className="min-w-0">
                                <div className="text-[11px] font-bold uppercase tracking-wider text-fg-muted">
                                    {symbol} · {data?.date || "—"} · Entry Window 11:00 AM – 2:00 PM IST
                                </div>
                                <h2 className="mt-0.5 text-lg sm:text-xl font-bold text-fg">
                                    {loading ? "Evaluating 2nd OTM options…" : hero.title}
                                </h2>
                                <p className="mt-1 text-xs sm:text-sm text-fg-muted leading-relaxed max-w-2xl">
                                    {hero.desc}
                                </p>
                            </div>
                        </div>

                        <div className="shrink-0 rounded-xl border border-line bg-surface px-4 py-3 text-left md:text-right">
                            <div className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
                                Combined P&amp;L
                            </div>
                            <div
                                className={`mt-0.5 text-2xl sm:text-3xl font-extrabold font-mono ${
                                    totalPts >= 0 ? "text-up" : "text-down"
                                }`}
                            >
                                {fmtInr(totalPnl, true)}
                            </div>
                            <div className={`text-xs font-mono font-bold ${totalPts >= 0 ? "text-up" : "text-down"}`}>
                                {fmtPts(totalPts)}
                            </div>
                        </div>
                    </div>

                    <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-2.5">
                        <div className="rounded-xl border border-line bg-surface/80 px-3 py-2.5">
                            <div className="text-[11px] font-semibold text-fg-muted">11:00 AM Spot</div>
                            <div className="mt-0.5 font-mono text-sm sm:text-base font-bold text-fg">
                                {data?.spotAt11 ? fmtNum(data.spotAt11) : "—"}
                            </div>
                        </div>
                        <div className="rounded-xl border border-line bg-surface/80 px-3 py-2.5">
                            <div className="text-[11px] font-semibold text-fg-muted">ATM Strike</div>
                            <div className="mt-0.5 font-mono text-sm sm:text-base font-bold text-fg">
                                {data?.atmStrike ?? "—"}
                            </div>
                        </div>
                        <div className="rounded-xl border border-line bg-surface/80 px-3 py-2.5">
                            <div className="text-[11px] font-semibold text-fg-muted">2nd OTM CE / PE</div>
                            <div className="mt-0.5 font-mono text-xs sm:text-sm font-bold text-fg">
                                <span className="text-up">{data?.ceStrike ?? "—"} CE</span>
                                <span className="mx-1 text-fg-subtle">/</span>
                                <span className="text-down">{data?.peStrike ?? "—"} PE</span>
                            </div>
                        </div>
                        <div className="rounded-xl border border-line bg-surface/80 px-3 py-2.5">
                            <div className="text-[11px] font-semibold text-fg-muted">Cutoff / Lot Size</div>
                            <div className="mt-0.5 font-mono text-sm sm:text-base font-bold text-fg">
                                14:00 · Lot {data?.lotSize ?? "—"}
                            </div>
                        </div>
                    </div>
                </section>

                {/* Simple 4-Step Visual Guide */}
                <section className="rounded-2xl border border-line bg-surface p-4">
                    <h2 className="text-sm font-bold text-fg mb-3">Strategy Rules (At a Glance)</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                        <div className="rounded-xl border border-line bg-surface-raised p-3">
                            <div className="font-bold text-fg">1. Wait Until 11:00 AM</div>
                            <p className="mt-1 text-fg-muted leading-snug">
                                Capture the full 9:15–11:00 AM High &amp; Low of the 2nd OTM CE and PE option premiums.
                            </p>
                        </div>
                        <div className="rounded-xl border border-line bg-surface-raised p-3">
                            <div className="font-bold text-fg">2. Draw Reverse Fib</div>
                            <p className="mt-1 text-fg-muted leading-snug">
                                Draw 0.000 at High down to 1.000 at Low. Wait for premium to move up &amp; touch{" "}
                                <strong className="text-sky-600 dark:text-sky-300">Fib 0.382</strong>.
                            </p>
                        </div>
                        <div className="rounded-xl border border-line bg-surface-raised p-3">
                            <div className="font-bold text-fg">3. Sell Option (Short)</div>
                            <p className="mt-1 text-fg-muted leading-snug">
                                Target profit at <strong className="text-up">Fib 0.500</strong> (premium drops). SL at{" "}
                                <strong className="text-down">Fib 0.236 + half cross</strong>.
                            </p>
                        </div>
                        <div className="rounded-xl border border-line bg-surface-raised p-3">
                            <div className="font-bold text-fg">4. 2:00 PM Hard Cutoff</div>
                            <p className="mt-1 text-fg-muted leading-snug">
                                Close any open position automatically at <strong className="text-amber-600 dark:text-amber-300">2:00 PM IST</strong>. No fresh entry after 2:00 PM.
                            </p>
                        </div>
                    </div>
                </section>

                {/* Side-by-Side 2nd OTM CE & PE Cards */}
                <div className={`grid grid-cols-1 ${data?.ce && data?.pe ? "lg:grid-cols-2" : ""} gap-4`}>
                    <OptionLegCard leg={data?.ce} symbol={symbol} slMode={slMode} />
                    <OptionLegCard leg={data?.pe} symbol={symbol} slMode={slMode} />
                </div>

                {/* Collapsible Event Log */}
                <section className="rounded-2xl border border-line bg-surface overflow-hidden">
                    <button
                        type="button"
                        onClick={() => setShowLog((v) => !v)}
                        className="w-full flex items-center justify-between px-4 py-3 text-sm font-bold text-fg hover:bg-surface-hover transition cursor-pointer"
                    >
                        <span>Step-by-Step Event Log ({data?.events?.length || 0})</span>
                        {showLog ? <FiChevronUp size={16} /> : <FiChevronDown size={16} />}
                    </button>
                    {showLog && (
                        <div className="border-t border-line p-4 space-y-2 max-h-[300px] overflow-y-auto">
                            {(data?.events || []).length > 0 ? (
                                data.events.map((ev, i) => (
                                    <div
                                        key={`${ev.time}-${ev.side}-${ev.step}-${i}`}
                                        className="flex items-start gap-2.5 rounded-lg border border-line bg-surface-muted/60 px-3 py-2 text-xs"
                                    >
                                        <span className="shrink-0 font-mono font-bold text-fg-muted">{ev.time}</span>
                                        <span
                                            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                                ev.side === "CE"
                                                    ? "bg-emerald-500/15 text-up"
                                                    : "bg-rose-500/15 text-down"
                                            }`}
                                        >
                                            {ev.side}
                                        </span>
                                        <span className="text-fg leading-snug">{ev.message}</span>
                                    </div>
                                ))
                            ) : (
                                <div className="text-xs text-fg-muted">No events logged for this session.</div>
                            )}
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}
