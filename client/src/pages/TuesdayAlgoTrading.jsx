import { useCallback, useEffect, useState } from "react";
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
    FiRefreshCw,
    FiSliders,
    FiShield,
    FiAlertTriangle,
    FiArrowRight,
    FiRepeat,
    FiClock,
    FiCheckCircle,
} from "react-icons/fi";
import { fetchTuesdayAlgoEvaluation } from "../services/algoApi";
import AlgoDatePicker from "../components/algo/AlgoDatePicker";
import TuesdayDecayCyclePanel from "../components/algo/TuesdayDecayCyclePanel";

const SYMBOLS = [
    { value: "NIFTY", label: "NIFTY" },
    { value: "BANKNIFTY", label: "BANKNIFTY" },
    { value: "FINNIFTY", label: "FINNIFTY" },
    { value: "MIDCPNIFTY", label: "MIDCPNIFTY" },
    { value: "SENSEX", label: "SENSEX" },
];

function fmtRs(v) {
    if (v == null || !Number.isFinite(Number(v))) return "—";
    const n = Math.round(Number(v));
    return `${n >= 0 ? "+" : "-"}₹${Math.abs(n).toLocaleString("en-IN")}`;
}

function fmtMargin(v) {
    if (v == null || !Number.isFinite(Number(v))) return "—";
    const n = Number(v);
    if (n >= 100000) return `₹${(n / 100000).toFixed(2)}L`;
    return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

const STEP_BADGE = {
    INITIAL_ENTRY: "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30",
    DECAY_50_PROFIT: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
    EXECUTE_2LOT: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
    MARGIN_EXCEEDED_2LOT: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30",
    EXECUTE_1LOT: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-500/30",
    SKIP_MARGIN_CAP: "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30",
    MONDAY_11AM_EXIT: "bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/30",
    MONDAY_2PM_EXIT: "bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/30",
};

export default function TuesdayAlgoTrading() {
    const [symbol, setSymbol] = useState("NIFTY");
    const [date, setDate] = useState("");
    const [capitalCap, setCapitalCap] = useState(400000);
    const [decayPct, setDecayPct] = useState(50);
    const [hedgeMin, setHedgeMin] = useState(5);
    const [hedgeMax, setHedgeMax] = useState(10);
    const [showSettings, setShowSettings] = useState(false);
    const [activeTab, setActiveTab] = useState("legs"); // legs | chart | log
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    const loadData = useCallback(
        async (overrides = {}) => {
            setLoading(true);
            setError("");
            try {
                const res = await fetchTuesdayAlgoEvaluation({
                    symbol: overrides.symbol ?? symbol,
                    date: overrides.date !== undefined ? overrides.date : date,
                    capitalCap: overrides.capitalCap ?? capitalCap,
                    decayPct: overrides.decayPct ?? decayPct,
                    hedgeMin: overrides.hedgeMin ?? hedgeMin,
                    hedgeMax: overrides.hedgeMax ?? hedgeMax,
                });
                setData(res);
                if (!overrides.date && res.date && date === "") setDate(res.date);
            } catch (err) {
                setError(err.message || "Failed to load Tuesday 50% Decay Algo");
            } finally {
                setLoading(false);
            }
        },
        [symbol, date, capitalCap, decayPct, hedgeMin, hedgeMax]
    );

    useEffect(() => {
        loadData({ date: "" });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [symbol]);

    const handleSymbolChange = (nextSym) => {
        setSymbol(nextSym);
        setDate("");
    };

    const marginPct = data?.capitalCap > 0 ? Math.min(100, Math.round(((data.peakMargin || 0) / data.capitalCap) * 100)) : 0;
    const isProfit = (data?.totalPnl || 0) >= 0;

    return (
        <div className="min-h-screen bg-page text-fg px-3 sm:px-6 py-4 sm:py-6">
            <div className="mx-auto max-w-6xl space-y-4">
                {/* Header & Navigation */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                        <div className="flex flex-wrap items-center gap-2">
                            <h1 className="text-lg sm:text-2xl font-black tracking-tight text-fg">
                                Tuesday 50% Decay Rolling Algo
                            </h1>
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                                <FiShield size={11} /> Paper / Simulated
                            </span>
                            {data?.isBacktestMode && (
                                <span className="rounded-full bg-blue-500/15 border border-blue-500/30 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                                    Backtest
                                </span>
                            )}
                        </div>
                        <p className="mt-1 text-xs sm:text-sm text-fg-muted">
                            Tue 3:30 PM (Sell Next Tue 0.30 Δ + Buy Month Last 0.30 Δ, No SL/Booking) → 50% Decay → SELL 2L @ Opp÷2 (slightly higher OK) · New Tgt = 50% of triggering orig premium → Mon 11:00 AM Stop.
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                        <Link
                            to="/algo-trading"
                            className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 font-semibold text-fg-muted hover:text-fg transition"
                        >
                            ORB Ratio <FiArrowRight size={12} />
                        </Link>
                        <Link
                            to="/algo-trading/reverse-fib"
                            className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 font-semibold text-fg-muted hover:text-fg transition"
                        >
                            Reverse Fib <FiArrowRight size={12} />
                        </Link>
                    </div>
                </div>

                {/* Controls Bar */}
                <div className="rounded-xl border border-line bg-surface p-3 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                            {SYMBOLS.map((s) => (
                                <button
                                    key={s.value}
                                    type="button"
                                    onClick={() => handleSymbolChange(s.value)}
                                    className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition cursor-pointer ${
                                        symbol === s.value
                                            ? "bg-emerald-600 text-white shadow-xs"
                                            : "bg-surface-raised text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    {s.label}
                                </button>
                            ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <AlgoDatePicker
                                value={date || data?.date || ""}
                                recentDates={data?.recentDates || []}
                                backtestDates={data?.backtestDates || []}
                                availableDates={data?.availableDates || []}
                                onChange={(next) => {
                                    setDate(next);
                                    loadData({ date: next });
                                }}
                            />
                            <button
                                type="button"
                                onClick={() => setShowSettings((v) => !v)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover transition cursor-pointer"
                            >
                                <FiSliders size={13} />
                                <span>
                                    {fmtMargin(capitalCap)} · {decayPct}% · ₹{hedgeMin}-{hedgeMax}
                                </span>
                            </button>
                            <button
                                type="button"
                                onClick={() => loadData()}
                                disabled={loading}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                            >
                                <FiRefreshCw size={13} className={loading ? "animate-spin" : ""} />
                                Run
                            </button>
                        </div>
                    </div>

                    {showSettings && (
                        <div className="mt-3 pt-3 border-t border-line grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                            <label className="flex flex-col gap-1">
                                <span className="font-semibold text-fg-muted">Capital Cap (₹)</span>
                                <input
                                    type="number"
                                    min={50000}
                                    step={50000}
                                    value={capitalCap}
                                    onChange={(e) => setCapitalCap(Number(e.target.value) || 400000)}
                                    className="rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 font-semibold text-fg"
                                />
                            </label>
                            <label className="flex flex-col gap-1">
                                <span className="font-semibold text-fg-muted">Decay Target (%)</span>
                                <input
                                    type="number"
                                    min={10}
                                    max={90}
                                    value={decayPct}
                                    onChange={(e) => setDecayPct(Number(e.target.value) || 50)}
                                    className="rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 font-semibold text-fg"
                                />
                            </label>
                            <label className="flex flex-col gap-1">
                                <span className="font-semibold text-fg-muted">Hedge Min (₹)</span>
                                <input
                                    type="number"
                                    min={1}
                                    max={50}
                                    value={hedgeMin}
                                    onChange={(e) => setHedgeMin(Number(e.target.value) || 5)}
                                    className="rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 font-semibold text-fg"
                                />
                            </label>
                            <label className="flex flex-col gap-1">
                                <span className="font-semibold text-fg-muted">Hedge Max (₹)</span>
                                <input
                                    type="number"
                                    min={1}
                                    max={100}
                                    value={hedgeMax}
                                    onChange={(e) => setHedgeMax(Number(e.target.value) || 10)}
                                    className="rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 font-semibold text-fg"
                                />
                            </label>
                        </div>
                    )}
                </div>

                {error && (
                    <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-400 flex items-center gap-2">
                        <FiAlertTriangle size={14} />
                        <span>{error}</span>
                    </div>
                )}

                {data?.pricingSource === "estimated_black_scholes" && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
                        <FiAlertTriangle size={14} className="shrink-0" />
                        <span>
                            Preview Mode: Full Tue→Mon multi-day stored minute chains weren&apos;t available locally for this cycle, so premiums use an explicit{" "}
                            <strong>Black-Scholes cycle estimate</strong> from live Spot &amp; VIX.
                        </span>
                    </div>
                )}

                {/* Live / Paper MySQL Cycle Tracker (0.3-Delta Strangle, Mon 11:00 AM Cutoff) */}
                <TuesdayDecayCyclePanel symbol={symbol} />

                {/* Hero KPI Strip */}
                {data && (
                    <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                        <div className="rounded-xl border border-line bg-surface p-3.5">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">Total Cycle P&amp;L</div>
                            <div className={`mt-1 text-xl font-black tabular-nums ${isProfit ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                {fmtRs(data.totalPnl)}
                            </div>
                            <div className="text-[11px] text-fg-subtle">ROI on peak margin: {data.roiPct}%</div>
                        </div>

                        <div className="rounded-xl border border-line bg-surface p-3.5">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">Peak Margin / Cap</div>
                            <div className="mt-1 text-xl font-black tabular-nums text-fg">
                                {fmtMargin(data.peakMargin)}
                            </div>
                            <div className="mt-1 h-1.5 w-full rounded-full bg-surface-raised overflow-hidden">
                                <div
                                    className={`h-full rounded-full ${marginPct >= 95 ? "bg-rose-500" : marginPct >= 75 ? "bg-amber-500" : "bg-emerald-500"}`}
                                    style={{ width: `${marginPct}%` }}
                                />
                            </div>
                            <div className="mt-0.5 text-[10px] text-fg-subtle">{marginPct}% of {fmtMargin(data.capitalCap)} cap</div>
                        </div>

                        <div className="rounded-xl border border-line bg-surface p-3.5">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">Adjustments</div>
                            <div className="mt-1 text-xl font-black tabular-nums text-fg flex items-center gap-1.5">
                                <FiRepeat size={16} className="text-blue-500" />
                                {data.adjustments || 0}
                            </div>
                            <div className="text-[11px] text-fg-subtle">{data.decayPct}% decay rolling loop</div>
                        </div>

                        <div className="rounded-xl border border-line bg-surface p-3.5">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">Cycle Expiries</div>
                            <div className="mt-1 text-sm font-bold text-rose-600 dark:text-rose-400 tabular-nums">Sell (Next Tue): {data.sellExpiry}</div>
                            <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">Buy (Month Last): {data.buyExpiry}</div>
                        </div>

                        <div className="rounded-xl border border-line bg-surface p-3.5 col-span-2 lg:col-span-1">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">Exit Status</div>
                            <div className="mt-1 text-sm font-black text-purple-600 dark:text-purple-400 flex items-center gap-1">
                                {data.exitReason === "MONDAY_11AM_CUTOFF" ? <FiCheckCircle size={14} /> : <FiClock size={14} />}
                                {data.exitReason === "MONDAY_11AM_CUTOFF" ? "Mon 11:00 AM Stop" : data.exitReason}
                            </div>
                            <div className="text-[11px] text-fg-subtle">{data.date} → {data.stopAtDate}</div>
                        </div>
                    </div>
                )}

                {/* Visual Flowchart Steps */}
                <div className="rounded-xl border border-line bg-surface p-3.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-fg-subtle mb-2.5">
                        Strategy Execution Loop
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                        {[
                            { n: "1", title: "Tue 3:30 PM Entry", desc: "Next Tue: SELL 1L CE & PE (0.30 Δ) · Month Last: BUY 1L CE & PE (0.30 Δ, No SL / No Profit Booking)" },
                            { n: "2", title: `Any Sell ${decayPct}% Decay?`, desc: "Each SELL leg has its own target · On 50% decay, book THAT leg & check opposite current premium" },
                            { n: "3", title: "Sell 2L @ Opp ÷ 2", desc: "Ex: opp ₹200 ÷ 2 = ₹100 (₹103 also OK) · New target = 50% of triggering position's ORIGINAL premium" },
                            { n: "4", title: "Mon 11:00 AM Cutoff", desc: "NO → monitor again & repeat loop · YES → stop new adjustments & end adjustment cycle" },
                        ].map((s) => (
                            <div key={s.n} className="rounded-lg border border-line bg-surface-raised p-2.5">
                                <div className="flex items-center gap-1.5 font-bold text-fg">
                                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-[10px] font-black text-white">
                                        {s.n}
                                    </span>
                                    <span>{s.title}</span>
                                </div>
                                <p className="mt-1 text-[11px] text-fg-muted leading-snug">{s.desc}</p>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Official Key Rules / Highlights / Important Points */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    <div className="rounded-xl border border-line bg-surface p-3.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 mb-2">Key Rules</div>
                        <ul className="space-y-1 text-fg-muted">
                            <li><strong className="text-fg">SELL Target:</strong> {decayPct}% Premium Decay (own tgt)</li>
                            <li><strong className="text-fg">BUY Legs:</strong> No SL / No Profit Booking</li>
                            <li><strong className="text-fg">Adjustment:</strong> SELL 2L @ opposite ÷ 2</li>
                            <li><strong className="text-fg">Execution:</strong> Slightly higher OK (ex: ₹100 → ₹103)</li>
                            <li><strong className="text-fg">New Target:</strong> 50% of triggering original premium</li>
                        </ul>
                    </div>
                    <div className="rounded-xl border border-line bg-surface p-3.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 mb-2">Strategy Highlights</div>
                        <ul className="space-y-1 text-fg-muted">
                            <li>Next Tuesday CE/PE — SELL (0.30 Δ)</li>
                            <li>Month Last Expiry CE/PE — BUY (0.30 Δ)</li>
                            <li>Dynamic 2 Lot / 1 Lot SELL scaling</li>
                            <li>₹{hedgeMin}–₹{hedgeMax} OTM hedge protection</li>
                            <li>Weekly repeating cycle (Tue → Mon)</li>
                        </ul>
                    </div>
                    <div className="rounded-xl border border-line bg-surface p-3.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 mb-2">Important Points</div>
                        <ul className="space-y-1 text-fg-muted">
                            <li>Example: opp ₹200 ÷ 2 = ₹100 (₹103 OK)</li>
                            <li>New target stays tied to triggering orig prem</li>
                            <li>BUY positions par koi SL / Profit Booking nahi</li>
                            <li>Continuous loop across all running CE &amp; PE sells</li>
                            <li><strong>Monday 11:00 AM</strong> par adjustments band</li>
                        </ul>
                    </div>
                </div>

                {/* Tabs: Legs | MTM Chart | Adjustment Log */}
                <div className="rounded-xl border border-line bg-surface overflow-hidden">
                    <div className="flex items-center gap-1 border-b border-line px-3 py-2 bg-surface-raised/50">
                        {[
                            { key: "legs", label: `Legs (${data?.legs?.length || 0})` },
                            { key: "chart", label: "MTM Curve" },
                            { key: "log", label: `Event Log (${data?.events?.length || 0})` },
                        ].map((t) => (
                            <button
                                key={t.key}
                                type="button"
                                onClick={() => setActiveTab(t.key)}
                                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                                    activeTab === t.key
                                        ? "bg-emerald-600 text-white"
                                        : "text-fg-muted hover:text-fg hover:bg-surface-hover"
                                }`}
                            >
                                {t.label}
                            </button>
                        ))}
                    </div>

                    {activeTab === "legs" && (
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[680px] text-xs">
                                <thead className="border-b border-line bg-surface-raised/40 text-fg-subtle uppercase text-[10px]">
                                    <tr>
                                        <th className="px-3 py-2 text-left">Side</th>
                                        <th className="px-3 py-2 text-left">Role</th>
                                        <th className="px-3 py-2 text-left">Contract</th>
                                        <th className="px-3 py-2 text-center">Lots</th>
                                        <th className="px-3 py-2 text-right">Entry</th>
                                        <th className="px-3 py-2 text-right">Decay Tgt</th>
                                        <th className="px-3 py-2 text-right">Exit / LTP</th>
                                        <th className="px-3 py-2 text-right">P&amp;L</th>
                                        <th className="px-3 py-2 text-left">Status</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-line">
                                    {(data?.legs || []).map((leg) => (
                                        <tr key={leg.id} className="hover:bg-surface-hover/50">
                                            <td className="px-3 py-2">
                                                <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-black text-white ${leg.action === "buy" ? "bg-emerald-600" : "bg-rose-600"}`}>
                                                    {leg.action.toUpperCase()}
                                                </span>
                                            </td>
                                            <td className="px-3 py-2 text-[11px] font-semibold text-fg-muted">{leg.role}</td>
                                            <td className="px-3 py-2 font-bold text-fg tabular-nums">
                                                {leg.strike} {leg.right}{" "}
                                                <span className="text-[10px] font-normal text-fg-subtle">({leg.expiry})</span>
                                            </td>
                                            <td className="px-3 py-2 text-center font-semibold tabular-nums">{leg.lots}</td>
                                            <td className="px-3 py-2 text-right font-mono tabular-nums">₹{leg.entryPrice}</td>
                                            <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-600 dark:text-amber-400">
                                                {leg.decayTarget != null ? `₹${leg.decayTarget}` : <span className="text-[10px] text-fg-subtle">No Target / SL</span>}
                                            </td>
                                            <td className="px-3 py-2 text-right font-mono tabular-nums">₹{leg.exitPrice ?? leg.currentPrice}</td>
                                            <td className={`px-3 py-2 text-right font-mono font-bold tabular-nums ${leg.realizedPnl >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                                {fmtRs(leg.realizedPnl)}
                                            </td>
                                            <td className="px-3 py-2 text-[11px] text-fg-muted">
                                                {leg.exitReason || leg.status}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}

                    {activeTab === "chart" && (
                        <div className="p-4 h-[320px]">
                            <ResponsiveContainer width="100%" height="100%">
                                <LineChart data={data?.mtmSeries || []}>
                                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                                    <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                                    <YAxis tick={{ fontSize: 10 }} tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} />
                                    <Tooltip formatter={(val) => [`₹${Math.round(Number(val)).toLocaleString("en-IN")}`, "MTM"]} />
                                    <ReferenceLine y={0} stroke="#6b7280" strokeDasharray="3 3" />
                                    <Line type="monotone" dataKey="mtm" stroke="#10b981" strokeWidth={2.5} dot={{ r: 3 }} />
                                </LineChart>
                            </ResponsiveContainer>
                        </div>
                    )}

                    {activeTab === "log" && (
                        <div className="divide-y divide-line max-h-[420px] overflow-y-auto">
                            {(data?.events || []).map((ev, idx) => (
                                <div key={idx} className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                                    <span className="font-mono text-[11px] text-fg-subtle shrink-0 w-36">{ev.time}</span>
                                    <span className={`inline-block shrink-0 rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${STEP_BADGE[ev.step] || "border-line text-fg-muted"}`}>
                                        {ev.step.replace(/_/g, " ")}
                                    </span>
                                    <span className="text-fg">{ev.message}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
