import React from "react";
import { formatRupees, formatDateTime } from "../../utils/format";
import { FiBookOpen, FiRefreshCw, FiArrowUpRight, FiArrowDownLeft } from "react-icons/fi";

const TYPE_META = {
    trial_grant: { label: "Trial Grant", cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/50" },
    pro_purchase_grant: { label: "Pro Grant", cls: "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800/50" },
    refill_purchase: { label: "Capital Refill", cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/50" },
    trade_credit: { label: "Trade Credit", cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/50" },
    trade_debit: { label: "Trade Debit", cls: "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border-rose-200 dark:border-rose-800/50" },
    admin_credit: { label: "Admin Credit", cls: "bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border-blue-200 dark:border-blue-800/50" },
    admin_debit: { label: "Admin Debit", cls: "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border-rose-200 dark:border-rose-800/50" },
};

export default function WalletLedgerPanel({ ledger = [], summary, onRefresh, loading = false }) {
    return (
        <div className="p-3 sm:p-4 space-y-4">
            {/* Wallet Settlement Reconciliation Banner */}
            <div className="rounded-xl border border-line bg-surface-muted p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-bold text-fg">
                        <FiBookOpen className="text-emerald-600 dark:text-emerald-400" size={14} />
                        <span>Wallet &amp; Trade Settlement Audit</span>
                    </div>
                    <p className="text-label text-fg-muted leading-relaxed">
                        Every BUY debits premium from your wallet; every SELL credits premium and blocks margin. On square-off, margin is released and realized profit or loss settles directly to your Available Cash.
                    </p>
                </div>
                <button
                    type="button"
                    onClick={onRefresh}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 shrink-0 self-start sm:self-center rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-bold text-fg hover:bg-surface-hover transition cursor-pointer disabled:opacity-50"
                >
                    <FiRefreshCw size={12} className={loading ? "animate-spin" : ""} />
                    <span>Refresh Ledger</span>
                </button>
            </div>

            {/* Summary Reconciliation Row */}
            {summary && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                    <div className="rounded-xl border border-line bg-surface p-3">
                        <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Wallet Cash</div>
                        <div className="mt-1 font-mono text-sm sm:text-base font-bold tabular-nums text-fg">
                            {formatRupees(summary.availableCash)}
                        </div>
                    </div>
                    <div className="rounded-xl border border-line bg-surface p-3">
                        <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Open Margin</div>
                        <div className="mt-1 font-mono text-sm sm:text-base font-bold tabular-nums text-fg">
                            {formatRupees(summary.marginBlocked)}
                        </div>
                    </div>
                    <div className="rounded-xl border border-line bg-surface p-3">
                        <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Settled Realized P&amp;L</div>
                        <div className={`mt-1 font-mono text-sm sm:text-base font-bold tabular-nums ${summary.realizedPnl >= 0 ? "text-up" : "text-down"}`}>
                            {summary.realizedPnl >= 0 ? "+" : ""}{formatRupees(summary.realizedPnl)}
                        </div>
                    </div>
                    <div className="rounded-xl border border-line bg-surface p-3">
                        <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Live Net Equity</div>
                        <div className="mt-1 font-mono text-sm sm:text-base font-bold tabular-nums text-up">
                            {formatRupees(summary.netEquity)}
                        </div>
                    </div>
                </div>
            )}

            {!ledger.length ? (
                <div className="py-10 text-center text-xs text-fg-muted space-y-1">
                    <div className="font-bold text-fg">No wallet transactions yet</div>
                    <p>Place a paper trade or refill capital to view your real-time cash ledger.</p>
                </div>
            ) : (
                <>
                    {/* Mobile Ledger Cards */}
                    <div className="block md:hidden space-y-2">
                        {ledger.map((item, idx) => {
                            const amt = Number(item.amount || 0);
                            const isCredit = amt >= 0;
                            const meta = TYPE_META[item.type] || { label: item.type, cls: "bg-surface-raised text-fg-muted border-line" };
                            return (
                                <div key={`${item.created_at}_${idx}`} className="rounded-xl border border-line bg-surface p-3 space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className={`rounded-md border px-2 py-0.5 text-micro font-bold uppercase ${meta.cls}`}>
                                            {meta.label}
                                        </span>
                                        <span className={`font-mono text-xs font-extrabold tabular-nums ${isCredit ? "text-up" : "text-down"}`}>
                                            {isCredit ? "+" : ""}{formatRupees(amt)}
                                        </span>
                                    </div>
                                    <div className="text-xs font-medium text-fg">{item.note || "—"}</div>
                                    <div className="flex items-center justify-between text-label text-fg-muted pt-1 border-t border-line">
                                        <span>{item.created_at ? formatDateTime(item.created_at) : "—"}</span>
                                        <span className="font-mono font-semibold text-fg tabular-nums">
                                            Bal: {formatRupees(Number(item.balance_after || 0))}
                                        </span>
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* Desktop Ledger Table */}
                    <div className="hidden md:block overflow-x-auto rounded-xl border border-line">
                        <table className="w-full text-left text-xs">
                            <thead className="bg-surface-muted text-fg-subtle font-bold uppercase text-micro border-b border-line whitespace-nowrap">
                                <tr>
                                    <th className="px-3 py-2.5">Type</th>
                                    <th className="px-3 py-2.5">Description</th>
                                    <th className="px-3 py-2.5 text-right">Amount</th>
                                    <th className="px-3 py-2.5 text-right">Balance After</th>
                                    <th className="px-3 py-2.5 text-right">Time</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line font-mono tabular-nums">
                                {ledger.map((item, idx) => {
                                    const amt = Number(item.amount || 0);
                                    const isCredit = amt >= 0;
                                    const meta = TYPE_META[item.type] || { label: item.type, cls: "bg-surface-raised text-fg-muted border-line" };
                                    return (
                                        <tr key={`${item.created_at}_${idx}`} className="hover:bg-surface-hover transition-colors">
                                            <td className="px-3 py-2.5 font-sans">
                                                <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-micro font-bold uppercase ${meta.cls}`}>
                                                    {isCredit ? <FiArrowDownLeft size={10} /> : <FiArrowUpRight size={10} />}
                                                    <span>{meta.label}</span>
                                                </span>
                                            </td>
                                            <td className="px-3 py-2.5 font-sans text-fg max-w-[320px] truncate" title={item.note || ""}>
                                                {item.note || "—"}
                                            </td>
                                            <td className={`px-3 py-2.5 text-right font-bold ${isCredit ? "text-up" : "text-down"}`}>
                                                {isCredit ? "+" : ""}{formatRupees(amt)}
                                            </td>
                                            <td className="px-3 py-2.5 text-right font-semibold text-fg">
                                                {formatRupees(Number(item.balance_after || 0))}
                                            </td>
                                            <td className="px-3 py-2.5 text-right font-sans text-label text-fg-muted whitespace-nowrap">
                                                {item.created_at ? formatDateTime(item.created_at) : "—"}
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
