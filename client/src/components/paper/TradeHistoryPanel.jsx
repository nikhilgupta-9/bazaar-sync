import React from "react";
import { formatRupees, formatPrice, formatDateTime } from "../../utils/format";
import { exportClosedTradesCsv } from "./paperMath";
import { FiBookOpen, FiClock, FiDownload } from "react-icons/fi";

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatExpiryShort(sqlDate) {
    if (!sqlDate) return "";
    const parts = String(sqlDate).slice(0, 10).split("-");
    if (parts.length < 3) return sqlDate;
    const [, m, d] = parts.map(Number);
    return `${d} ${MONTHS_SHORT[m - 1] || ""}`;
}

function exitReasonLabel(reason) {
    if (!reason || reason === "manual") return { text: "Manual", cls: "bg-surface-raised text-fg-muted border-line" };
    if (reason === "target") return { text: "Target Hit", cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800" };
    if (reason === "stop_loss") return { text: "Stop Loss", cls: "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border-rose-200 dark:border-rose-800" };
    if (reason === "close_all") return { text: "Square Off All", cls: "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border-amber-200 dark:border-amber-800" };
    return { text: String(reason), cls: "bg-surface-raised text-fg-muted border-line" };
}

export default function TradeHistoryPanel({ closedPositions = [], summary, onOpenLedger }) {
    const {
        totalClosed = 0,
        realizedPnl = 0,
        winRate = 0,
        wins = 0,
        losses = 0,
        avgTradePnl = 0,
        profitFactor = 0,
    } = summary || {};

    return (
        <div className="space-y-3 p-3 sm:p-4">
            {totalClosed > 0 && (
                <>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
                        <div className="p-3 rounded-xl border border-line bg-surface-muted">
                            <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Closed Trades</div>
                            <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-fg mt-0.5">{totalClosed}</div>
                        </div>
                        <div className="p-3 rounded-xl border border-line bg-surface-muted">
                            <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Net Realized P&amp;L</div>
                            <div className={`text-base sm:text-lg font-bold font-mono tabular-nums mt-0.5 ${realizedPnl >= 0 ? "text-up" : "text-down"}`}>
                                {realizedPnl >= 0 ? "+" : ""}{formatRupees(realizedPnl)}
                            </div>
                        </div>
                        <div className="p-3 rounded-xl border border-line bg-surface-muted">
                            <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Win Rate</div>
                            <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-up mt-0.5">
                                {winRate}% <span className="text-label text-fg-muted font-normal">({wins}W/{losses}L)</span>
                            </div>
                        </div>
                        <div className="p-3 rounded-xl border border-line bg-surface-muted">
                            <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Profit Factor</div>
                            <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-fg mt-0.5">
                                {profitFactor === Infinity ? "∞" : profitFactor.toFixed(2)}
                            </div>
                        </div>
                        <div className="col-span-2 sm:col-span-1 p-3 rounded-xl border border-line bg-surface-muted">
                            <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Avg Trade P&amp;L</div>
                            <div className={`text-base sm:text-lg font-bold font-mono tabular-nums mt-0.5 ${avgTradePnl >= 0 ? "text-up" : "text-down"}`}>
                                {avgTradePnl >= 0 ? "+" : ""}{formatRupees(avgTradePnl)}
                            </div>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                            type="button"
                            onClick={onOpenLedger}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-raised hover:bg-surface-hover px-3 py-1.5 text-xs font-bold text-fg transition cursor-pointer"
                        >
                            <FiBookOpen size={13} className="text-emerald-600 dark:text-emerald-400" />
                            <span>View Wallet Settlement Ledger</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => exportClosedTradesCsv(closedPositions)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-raised hover:bg-surface-hover px-3 py-1.5 text-xs font-bold text-fg transition cursor-pointer"
                        >
                            <FiDownload size={13} />
                            <span>Export CSV</span>
                        </button>
                    </div>
                </>
            )}

            {!closedPositions.length ? (
                <div className="py-12 text-center text-fg-muted text-xs space-y-2">
                    <div className="flex justify-center text-3xl text-fg-subtle">
                        <FiClock />
                    </div>
                    <p className="font-bold text-fg">No Closed Trades Yet</p>
                    <p className="max-w-sm mx-auto">
                        Completed trades, exit reasons, and realized P&amp;L settled to your wallet appear here once you square off a position.
                    </p>
                </div>
            ) : (
                <>
                    {/* Mobile Trade History Cards */}
                    <div className="block md:hidden space-y-2.5">
                        {closedPositions.map((pos) => {
                            const pnl = Number(pos.realized_pnl || 0);
                            const isProfit = pnl >= 0;
                            const badge = exitReasonLabel(pos.exit_reason);
                            const qty = Number(pos.lots || 1) * Number(pos.lot_size || 50);

                            return (
                                <div key={pos.id} className="p-3.5 rounded-xl border border-line bg-surface-muted shadow-xs space-y-2.5">
                                    <div className="flex items-start justify-between gap-2">
                                        <div>
                                            <div className="text-xs font-extrabold text-fg flex items-center gap-1.5 flex-wrap">
                                                <span>{pos.option_type === "FUT" ? `${pos.symbol} FUT` : `${pos.symbol} ${pos.strike} ${pos.option_type}`}</span>
                                                <span
                                                    className={`px-1.5 py-0.5 rounded text-micro font-bold uppercase ${
                                                        pos.side === "long"
                                                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                                            : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                                    }`}
                                                >
                                                    {pos.side === "long" ? "BUY" : "SELL"}
                                                </span>
                                            </div>
                                            <div className="text-label text-fg-muted mt-0.5">
                                                {formatExpiryShort(pos.expiry)} · {pos.lots}L ({qty} Qty)
                                            </div>
                                        </div>
                                        <div className="text-right">
                                            <div className={`text-sm font-extrabold font-mono tabular-nums ${isProfit ? "text-up" : "text-down"}`}>
                                                {isProfit ? "+" : ""}{formatRupees(pnl)}
                                            </div>
                                            <span className={`inline-block mt-0.5 rounded border px-1.5 py-0.5 text-micro font-bold ${badge.cls}`}>
                                                {badge.text}
                                            </span>
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2 p-2.5 rounded-lg bg-surface border border-line text-label font-mono tabular-nums">
                                        <div>
                                            <span className="text-fg-subtle block text-micro uppercase font-sans font-bold">Entry Price</span>
                                            <span className="font-bold text-fg">{formatPrice(pos.entry_price)}</span>
                                        </div>
                                        <div>
                                            <span className="text-fg-subtle block text-micro uppercase font-sans font-bold">Exit Price</span>
                                            <span className="font-bold text-fg">{formatPrice(pos.exit_price)}</span>
                                        </div>
                                    </div>
                                    {pos.closed_at && (
                                        <div className="text-label text-fg-muted flex items-center justify-between pt-1 border-t border-line">
                                            <span>Settled to Wallet</span>
                                            <span className="font-mono tabular-nums">{formatDateTime(pos.closed_at)}</span>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {/* Desktop Trade History Table */}
                    <div className="hidden md:block overflow-x-auto rounded-xl border border-line">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-surface-muted text-fg-subtle font-bold uppercase text-micro border-b border-line whitespace-nowrap">
                                <tr>
                                    <th className="px-3 py-2.5">Contract</th>
                                    <th className="px-3 py-2.5 text-center">Side</th>
                                    <th className="px-3 py-2.5 text-center">Qty</th>
                                    <th className="px-3 py-2.5 text-right">Entry (₹)</th>
                                    <th className="px-3 py-2.5 text-right">Exit (₹)</th>
                                    <th className="px-3 py-2.5 text-right">Realized P&amp;L</th>
                                    <th className="px-3 py-2.5 text-center">Exit Reason</th>
                                    <th className="px-3 py-2.5 text-right">Closed At</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line font-mono tabular-nums">
                                {closedPositions.map((pos) => {
                                    const pnl = Number(pos.realized_pnl || 0);
                                    const badge = exitReasonLabel(pos.exit_reason);
                                    const qty = Number(pos.lots || 1) * Number(pos.lot_size || 50);

                                    return (
                                        <tr key={pos.id} className="hover:bg-surface-hover transition-colors">
                                            <td className="px-3 py-2.5 font-sans">
                                                <div className="font-bold text-fg">{pos.option_type === "FUT" ? `${pos.symbol} FUT` : `${pos.symbol} ${pos.strike} ${pos.option_type}`}</div>
                                                <div className="text-micro text-fg-muted">{formatExpiryShort(pos.expiry)}</div>
                                            </td>
                                            <td className="px-3 py-2.5 text-center font-sans">
                                                <span
                                                    className={`px-2 py-0.5 rounded text-micro font-bold uppercase ${
                                                        pos.side === "long"
                                                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                                            : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                                    }`}
                                                >
                                                    {pos.side === "long" ? "BUY" : "SELL"}
                                                </span>
                                            </td>
                                            <td className="px-3 py-2.5 text-center text-fg">
                                                <span className="font-bold">{qty}</span> <span className="text-label text-fg-muted">({pos.lots}L)</span>
                                            </td>
                                            <td className="px-3 py-2.5 text-right text-fg-muted">{formatPrice(pos.entry_price)}</td>
                                            <td className="px-3 py-2.5 text-right text-fg font-semibold">{formatPrice(pos.exit_price)}</td>
                                            <td className={`px-3 py-2.5 text-right font-bold ${pnl >= 0 ? "text-up" : "text-down"}`}>
                                                {pnl >= 0 ? "+" : ""}{formatRupees(pnl)}
                                            </td>
                                            <td className="px-3 py-2.5 text-center font-sans">
                                                <span className={`inline-block rounded border px-2 py-0.5 text-micro font-bold ${badge.cls}`}>
                                                    {badge.text}
                                                </span>
                                            </td>
                                            <td className="px-3 py-2.5 text-right font-sans text-fg-muted text-label whitespace-nowrap">
                                                {pos.closed_at ? formatDateTime(pos.closed_at) : "—"}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </>
            )}
        </div>
    );
}
