import { FiPlay, FiActivity, FiRefreshCw, FiAlertTriangle, FiClock, FiCheckCircle } from "react-icons/fi";
import { useTuesdayDecayCycle } from "../../hooks/useTuesdayDecayCycle";

const STATUS_BADGE = {
    OPEN: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
    BOOKED: "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30",
    CLOSED: "bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30",
};

const ROLE_BADGE = {
    ORIGINAL_SELL: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25",
    REBALANCE_SELL: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25",
    LONG_HEDGE_BUY: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25",
    BUYBACK_CLOSE: "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/25",
};

function fmtIst(iso) {
    if (!iso) return "—";
    try {
        return new Date(iso).toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
        });
    } catch {
        return iso;
    }
}

function fmtMoney(v) {
    if (v == null || !Number.isFinite(Number(v))) return "—";
    return `₹${Number(v).toFixed(2)}`;
}

function fmtPnl(v) {
    if (v == null || !Number.isFinite(Number(v))) return "—";
    const n = Math.round(Number(v));
    return `${n >= 0 ? "+" : "-"}₹${Math.abs(n).toLocaleString("en-IN")}`;
}

export default function TuesdayDecayCyclePanel({ symbol = "NIFTY" }) {
    const { cycle, cycles, loading, starting, monitoring, error, refresh, startCycle, runMonitor } =
        useTuesdayDecayCycle(symbol, 5000);

    return (
        <div className="rounded-xl border border-line bg-surface overflow-hidden shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 border-b border-line px-4 py-3 bg-surface-raised/50">
                <div>
                    <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm sm:text-base font-black text-fg">
                            Live / Paper Cycle Tracker ({symbol})
                        </h2>
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">
                            5s Poll · MySQL
                        </span>
                        {cycle?.status === "ACTIVE" && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-blue-500/30 bg-blue-500/15 px-2 py-0.5 text-[10px] font-bold text-blue-600 dark:text-blue-400">
                                <FiClock size={10} /> Ends {fmtIst(cycle.endsAt)} IST (Mon 11 AM)
                            </span>
                        )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-fg-muted">
                        Tue 3:30 PM: SELL 1L CE/PE (0.30 Δ, Next Tue) + BUY 1L CE/PE (0.30 Δ, Month Last — No SL/Booking) · 50% decay → SELL 2L @ opp÷2 (slightly higher OK) · New tgt = 50% of triggering orig premium · Ends Mon 11:00 AM IST.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => runMonitor()}
                        disabled={monitoring || !cycle}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover disabled:opacity-50 cursor-pointer"
                    >
                        <FiActivity size={13} className={monitoring ? "animate-pulse" : ""} />
                        Check Ticks
                    </button>
                    <button
                        type="button"
                        onClick={() => refresh()}
                        disabled={loading}
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-fg-muted hover:text-fg cursor-pointer"
                    >
                        <FiRefreshCw size={12} className={loading ? "animate-spin" : ""} />
                    </button>
                    <button
                        type="button"
                        onClick={() => startCycle(symbol)}
                        disabled={starting}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                    >
                        <FiPlay size={12} />
                        {starting ? "Starting..." : "Start Tuesday Roll"}
                    </button>
                </div>
            </div>

            {error && (
                <div className="mx-4 mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400 flex items-center gap-2">
                    <FiAlertTriangle size={13} className="shrink-0" />
                    <span>{error}</span>
                </div>
            )}

            <div className="p-4 space-y-4">
                {!loading && cycles.length === 0 && (
                    <div className="rounded-lg border border-dashed border-line bg-surface-raised/40 px-4 py-6 text-center text-xs text-fg-muted">
                        No tracked cycles for <strong className="text-fg">{symbol}</strong> yet. Click{" "}
                        <strong className="text-emerald-600 dark:text-emerald-400">Start Tuesday Roll</strong> to create Cycle #1 with 0.3-delta CE/PE legs (paper-simulated).
                    </div>
                )}

                {cycles.map((c) => {
                    const isActive = c.status === "ACTIVE";
                    return (
                        <div key={c.id} className="rounded-lg border border-line overflow-hidden">
                            <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-raised/60 px-3 py-2 text-xs border-b border-line">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-black text-fg">Cycle #{c.id}</span>
                                    <span
                                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                                            isActive
                                                ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                                : "border-purple-500/30 bg-purple-500/15 text-purple-600 dark:text-purple-400"
                                        }`}
                                    >
                                        {isActive ? <FiActivity size={10} /> : <FiCheckCircle size={10} />}
                                        {c.status}
                                    </span>
                                    <span className="text-[11px] text-fg-muted">
                                        {fmtIst(c.startedAt)} → {fmtIst(c.endsAt)} IST
                                    </span>
                                </div>
                                <div className="flex items-center gap-3 text-[11px]">
                                    <span className="text-fg-muted">
                                        Open: <strong className="text-fg">{c.openSellCount}</strong> · Booked:{" "}
                                        <strong className="text-blue-600 dark:text-blue-400">{c.bookedCount}</strong> · Rebalances:{" "}
                                        <strong className="text-amber-600 dark:text-amber-400">{c.rebalanceCount}</strong>
                                    </span>
                                    <span
                                        className={`font-mono font-bold tabular-nums ${
                                            (c.totalPnl || 0) >= 0
                                                ? "text-emerald-600 dark:text-emerald-400"
                                                : "text-rose-600 dark:text-rose-400"
                                        }`}
                                    >
                                        {fmtPnl(c.totalPnl)}
                                    </span>
                                </div>
                            </div>

                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[780px] text-xs">
                                    <thead className="border-b border-line bg-surface-raised/30 text-[10px] uppercase text-fg-subtle">
                                        <tr>
                                            <th className="px-3 py-1.5 text-left">Type</th>
                                            <th className="px-3 py-1.5 text-left">Strike</th>
                                            <th className="px-3 py-1.5 text-left">Expiry</th>
                                            <th className="px-3 py-1.5 text-center">Lots</th>
                                            <th className="px-3 py-1.5 text-right">Entry</th>
                                            <th className="px-3 py-1.5 text-right">Current</th>
                                            <th className="px-3 py-1.5 text-right">Target (50%)</th>
                                            <th className="px-3 py-1.5 text-center">Status</th>
                                            <th className="px-3 py-1.5 text-left">Role</th>
                                            <th className="px-3 py-1.5 text-right">P&amp;L</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-line">
                                        {(c.legs || []).map((leg) => (
                                            <tr key={leg.id} className="hover:bg-surface-hover/40">
                                                <td className="px-3 py-2 font-black text-fg">
                                                    <span className={leg.optionType === "CE" ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>
                                                        {leg.optionType}
                                                    </span>
                                                </td>
                                                <td className="px-3 py-2 font-mono font-bold text-fg tabular-nums">
                                                    {leg.strike}
                                                    {leg.parentLegId && (
                                                        <span className="ml-1 text-[10px] font-normal text-fg-subtle">
                                                            (← #{leg.parentLegId})
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-3 py-2 font-mono text-[11px] text-fg-muted tabular-nums">
                                                    {leg.expiry}
                                                </td>
                                                <td className="px-3 py-2 text-center font-bold tabular-nums">{leg.lots}</td>
                                                <td className="px-3 py-2 text-right font-mono tabular-nums">{fmtMoney(leg.entryPremium)}</td>
                                                <td className="px-3 py-2 text-right font-mono tabular-nums">{fmtMoney(leg.currentPremium)}</td>
                                                <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-600 dark:text-amber-400">
                                                    {leg.role === "BUYBACK_CLOSE" || leg.role === "LONG_HEDGE_BUY" ? (
                                                        <span className="text-[10px] text-fg-subtle">No SL / Booking</span>
                                                    ) : (
                                                        fmtMoney(leg.targetPremium)
                                                    )}
                                                </td>
                                                <td className="px-3 py-2 text-center">
                                                    <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-bold ${STATUS_BADGE[leg.status] || "border-line text-fg-muted"}`}>
                                                        {leg.status}
                                                    </span>
                                                </td>
                                                <td className="px-3 py-2">
                                                    <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${ROLE_BADGE[leg.role] || "border-line text-fg-muted"}`}>
                                                        {leg.role}
                                                    </span>
                                                </td>
                                                <td
                                                    className={`px-3 py-2 text-right font-mono font-bold tabular-nums ${
                                                        leg.role === "BUYBACK_CLOSE"
                                                            ? "text-fg-subtle"
                                                            : (leg.pnl || 0) >= 0
                                                            ? "text-emerald-600 dark:text-emerald-400"
                                                            : "text-rose-600 dark:text-rose-400"
                                                    }`}
                                                >
                                                    {leg.role === "BUYBACK_CLOSE" ? "—" : fmtPnl(leg.pnl)}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
