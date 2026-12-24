import React from "react";
import { formatRupees, formatPrice } from "../../utils/format";
import { computeLivePositionMetrics, getPositionMarginBlocked } from "./paperMath";
import { FiActivity, FiBarChart2, FiFolder } from "react-icons/fi";

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatExpiryShort(sqlDate) {
    if (!sqlDate) return "";
    const parts = String(sqlDate).slice(0, 10).split("-");
    if (parts.length < 3) return sqlDate;
    const [, m, d] = parts.map(Number);
    return `${d} ${MONTHS_SHORT[m - 1] || ""}`;
}

export default function OpenPositionsPanel({
    openPositions = [],
    spotPrice = null,
    closingId = null,
    closingAll = false,
    onAnalyzePosition,
    onAnalyzeAll,
    onOpenSlModal,
    onClosePosition,
    onCloseAll,
    onOpenDirectOrder,
}) {
    if (!openPositions.length) {
        return (
            <div className="p-8 text-center text-xs text-fg-muted space-y-3">
                <div className="flex justify-center text-3xl text-fg-subtle">
                    <FiFolder />
                </div>
                <div className="font-bold text-fg text-sm">No Active Paper Positions</div>
                <p className="max-w-sm mx-auto">
                    Tap any strike in the Option Chain to add legs or place a direct Buy/Sell order, or load a Ready-Made Strategy.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                        type="button"
                        onClick={onOpenDirectOrder}
                        className="px-4 py-2 rounded-xl border border-line bg-surface-raised hover:bg-surface-hover text-fg font-bold text-xs transition cursor-pointer"
                    >
                        + Place Direct Order
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-3 p-3 sm:p-4">
            {/* Toolbar Actions */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="text-xs font-semibold text-fg-muted">
                    Showing <strong className="text-fg">{openPositions.length}</strong> live{" "}
                    {openPositions.length === 1 ? "position" : "positions"} (auto-updating MTM)
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                    <button
                        type="button"
                        onClick={onAnalyzeAll}
                        className="flex-1 sm:flex-none min-h-[36px] px-3 py-1.5 rounded-lg border border-line bg-surface-raised hover:bg-surface-hover text-fg font-bold text-xs transition cursor-pointer inline-flex items-center justify-center gap-1.5"
                        title="Load all open trades into the Payoff Chart"
                    >
                        <FiBarChart2 size={13} className="text-emerald-600 dark:text-emerald-400" />
                        <span>Analyze Combined Payoff</span>
                    </button>
                    <button
                        type="button"
                        onClick={onCloseAll}
                        disabled={closingAll}
                        className="flex-1 sm:flex-none min-h-[36px] px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs transition cursor-pointer disabled:opacity-50 shadow-xs"
                    >
                        {closingAll ? "Squaring Off…" : "Square Off All"}
                    </button>
                </div>
            </div>

            {/* Mobile Open Position Cards */}
            <div className="block md:hidden space-y-2.5">
                {openPositions.map((pos) => {
                    const { current, qty, unrealizedPnl, pnlPct } = computeLivePositionMetrics(pos);
                    const isProfit = unrealizedPnl >= 0;
                    const entry = Number(pos.entry_price || 0);
                    const blocked = getPositionMarginBlocked(pos, spotPrice);

                    return (
                        <div key={pos.id} className="p-3.5 rounded-xl border border-line bg-surface-muted shadow-xs space-y-2.5">
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                    <span
                                        className={`px-2 py-0.5 rounded-md text-micro font-extrabold uppercase shrink-0 ${
                                            pos.side === "long"
                                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                                : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                        }`}
                                    >
                                        {pos.side === "long" ? "BUY" : "SELL"}
                                    </span>
                                    <div className="min-w-0">
                                        <div className="text-xs font-extrabold text-fg flex items-center gap-1.5 flex-wrap">
                                            <span>{pos.option_type === "FUT" ? pos.symbol : `${pos.symbol} ${pos.strike}`}</span>
                                            <span
                                                className={`px-1.5 py-0.5 rounded text-micro font-bold ${
                                                    pos.option_type === "FUT"
                                                        ? "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300"
                                                        : pos.option_type === "CE"
                                                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                                          : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                                }`}
                                            >
                                                {pos.option_type}
                                            </span>
                                            {pos.market === "crypto" && (
                                                <span className="px-1.5 py-0.5 rounded text-micro font-bold bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                                                    CRYPTO
                                                </span>
                                            )}
                                        </div>
                                        <div className="text-label text-fg-muted mt-0.5">
                                            {formatExpiryShort(pos.expiry)} · {pos.lots} {pos.lots === 1 ? "Lot" : "Lots"} ({qty} Qty)
                                        </div>
                                    </div>
                                </div>
                                <div className="text-right shrink-0">
                                    <div className={`text-sm font-extrabold font-mono tabular-nums ${isProfit ? "text-up" : "text-down"}`}>
                                        {isProfit ? "+" : ""}{formatRupees(unrealizedPnl)}
                                    </div>
                                    <div className={`text-label font-bold font-mono tabular-nums ${isProfit ? "text-up" : "text-down"}`}>
                                        {pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(1)}%
                                    </div>
                                </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2 p-2.5 rounded-lg bg-surface border border-line text-label font-mono tabular-nums">
                                <div>
                                    <span className="text-fg-subtle block text-micro uppercase font-sans font-bold">Entry LTP</span>
                                    <span className="font-bold text-fg">{formatPrice(entry)}</span>
                                </div>
                                <div>
                                    <span className="text-fg-subtle block text-micro uppercase font-sans font-bold">Live LTP</span>
                                    <span className="font-bold text-fg">{formatPrice(current)}</span>
                                </div>
                                <div>
                                    <span className="text-fg-subtle block text-micro uppercase font-sans font-bold">Margin</span>
                                    <span className="font-bold text-fg">{formatRupees(blocked)}</span>
                                </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                    <button
                                        type="button"
                                        onClick={() => onAnalyzePosition(pos)}
                                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg text-label font-semibold text-fg bg-surface hover:bg-surface-hover cursor-pointer border border-line inline-flex items-center gap-1"
                                    >
                                        <FiActivity size={12} className="text-emerald-600 dark:text-emerald-400" />
                                        <span>Payoff</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => onOpenSlModal(pos)}
                                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg text-label font-semibold text-fg-muted hover:text-fg bg-surface hover:bg-surface-hover cursor-pointer border border-line"
                                    >
                                        {pos.stop_loss_price == null && pos.target_price == null ? (
                                            <span className="text-up font-bold">+ SL / TG</span>
                                        ) : (
                                            <span className="font-mono tabular-nums">
                                                SL {pos.stop_loss_price != null ? formatPrice(pos.stop_loss_price) : "—"} · T {pos.target_price != null ? formatPrice(pos.target_price) : "—"}
                                            </span>
                                        )}
                                    </button>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => onClosePosition(pos)}
                                    disabled={closingId === pos.id}
                                    className="min-h-[36px] px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-xs transition cursor-pointer disabled:opacity-50 shrink-0"
                                >
                                    {closingId === pos.id ? "Exiting…" : "Exit"}
                                </button>
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Desktop Open Positions Table */}
            <div className="hidden md:block overflow-x-auto rounded-xl border border-line">
                <table className="w-full text-xs text-left">
                    <thead className="bg-surface-muted text-fg-subtle border-b border-line font-bold uppercase text-micro whitespace-nowrap">
                        <tr>
                            <th className="px-3 py-2.5">Contract</th>
                            <th className="px-3 py-2.5 text-center">Side</th>
                            <th className="px-3 py-2.5 text-center">Qty (Lots)</th>
                            <th className="px-3 py-2.5 text-right">Entry (₹)</th>
                            <th className="px-3 py-2.5 text-right">Live LTP (₹)</th>
                            <th className="px-3 py-2.5 text-right">Unrealized P&amp;L</th>
                            <th className="px-3 py-2.5 text-center">SL / Target</th>
                            <th className="px-3 py-2.5 text-right">Margin Blocked</th>
                            <th className="px-3 py-2.5 text-center">Action</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-line font-mono tabular-nums text-xs">
                        {openPositions.map((pos) => {
                            const { current, qty, unrealizedPnl, pnlPct } = computeLivePositionMetrics(pos);
                            const isProfit = unrealizedPnl >= 0;
                            const blocked = getPositionMarginBlocked(pos, spotPrice);

                            return (
                                <tr key={pos.id} className="hover:bg-surface-hover transition-colors">
                                    <td className="px-3 py-2.5 font-sans">
                                        <div className="flex items-center gap-1.5 font-bold text-fg">
                                            <span>{pos.option_type === "FUT" ? `${pos.symbol} FUT` : `${pos.symbol} ${pos.strike} ${pos.option_type}`}</span>
                                            {pos.market === "crypto" && (
                                                <span className="px-1.5 py-0.5 rounded text-micro font-bold bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                                                    CRYPTO
                                                </span>
                                            )}
                                        </div>
                                        <div className="text-micro text-fg-muted">{formatExpiryShort(pos.expiry)}</div>
                                    </td>
                                    <td className="px-3 py-2.5 text-center font-sans">
                                        <span
                                            className={`px-2 py-0.5 rounded-md text-micro font-extrabold uppercase ${
                                                pos.side === "long"
                                                    ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                                                    : "bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300"
                                            }`}
                                        >
                                            {pos.side === "long" ? "BUY" : "SELL"}
                                        </span>
                                    </td>
                                    <td className="px-3 py-2.5 text-center text-fg">
                                        <span className="font-bold">{qty}</span>{" "}
                                        <span className="text-label text-fg-muted">({pos.lots}L)</span>
                                    </td>
                                    <td className="px-3 py-2.5 text-right font-semibold text-fg-muted">{formatPrice(pos.entry_price)}</td>
                                    <td className="px-3 py-2.5 text-right font-bold text-fg">{formatPrice(current)}</td>
                                    <td className={`px-3 py-2.5 text-right font-bold ${isProfit ? "text-up" : "text-down"}`}>
                                        <div>{isProfit ? "+" : ""}{formatRupees(unrealizedPnl)}</div>
                                        <div className="text-micro font-semibold opacity-85">
                                            ({pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(1)}%)
                                        </div>
                                    </td>
                                    <td className="px-3 py-2.5 text-center font-sans">
                                        <button
                                            type="button"
                                            onClick={() => onOpenSlModal(pos)}
                                            className="px-2 py-1 rounded-lg hover:bg-surface-raised cursor-pointer font-mono text-label border border-transparent hover:border-line transition"
                                        >
                                            {pos.stop_loss_price == null && pos.target_price == null ? (
                                                <span className="font-sans font-bold text-up hover:underline">+ Add SL / TG</span>
                                            ) : (
                                                <span className="text-fg font-mono tabular-nums">
                                                    SL {pos.stop_loss_price != null ? formatPrice(pos.stop_loss_price) : "—"} · T {pos.target_price != null ? formatPrice(pos.target_price) : "—"}
                                                </span>
                                            )}
                                        </button>
                                    </td>
                                    <td className="px-3 py-2.5 text-right font-semibold text-fg">{formatRupees(blocked)}</td>
                                    <td className="px-3 py-2.5 text-center font-sans">
                                        <div className="flex items-center justify-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => onAnalyzePosition(pos)}
                                                className="p-1.5 rounded-lg hover:bg-surface-raised text-fg-muted hover:text-emerald-600 dark:hover:text-emerald-400 transition cursor-pointer"
                                                title="Analyze in Payoff Chart"
                                            >
                                                <FiActivity size={13} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => onClosePosition(pos)}
                                                disabled={closingId === pos.id}
                                                className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-600 dark:bg-rose-950/40 dark:hover:bg-rose-600 border border-rose-200 dark:border-rose-800 text-rose-700 hover:text-white dark:text-rose-300 font-bold text-label transition cursor-pointer disabled:opacity-50"
                                            >
                                                {closingId === pos.id ? "…" : "Exit"}
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
