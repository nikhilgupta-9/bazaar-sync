import React from "react";
import { formatRupees } from "../../utils/format";
import { FiBriefcase, FiTrendingUp, FiTrendingDown, FiActivity, FiLayers, FiPlusCircle, FiBookOpen } from "react-icons/fi";

export default function PortfolioSummaryStrip({
    summary,
    isLoggedIn,
    onOpenRefill,
    onOpenLedger,
}) {
    const {
        availableCash = 0,
        marginBlocked = 0,
        unrealizedPnl = 0,
        realizedPnl = 0,
        netEquity = 0,
        wins = 0,
        losses = 0,
    } = summary || {};

    const totalPnl = unrealizedPnl + realizedPnl;

    return (
        <section
            aria-label="Paper trading portfolio summary"
            className="mb-3"
        >
            {/* Mobile Dhan-Style Compact Portfolio Card (< sm) */}
            <div className="sm:hidden rounded-xl border border-line bg-surface p-3 shadow-xs space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                        <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle flex items-center gap-1">
                            <FiActivity size={11} className={unrealizedPnl >= 0 ? "text-up" : "text-down"} />
                            <span>Live MTM P&amp;L</span>
                        </div>
                        <div className={`mt-0.5 font-mono text-lg font-bold tabular-nums leading-tight ${unrealizedPnl >= 0 ? "text-up" : "text-down"}`}>
                            {isLoggedIn ? `${unrealizedPnl >= 0 ? "+" : ""}${formatRupees(unrealizedPnl)}` : "—"}
                        </div>
                    </div>

                    <div className="text-right shrink-0">
                        <div className="flex items-center justify-end gap-1.5">
                            <span className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Net Equity</span>
                            {isLoggedIn && (
                                <button
                                    type="button"
                                    onClick={onOpenLedger}
                                    className="inline-flex items-center gap-1 rounded-md bg-surface-raised border border-line px-2 py-1 text-micro font-bold text-fg-muted hover:text-fg hover:bg-surface-hover transition cursor-pointer min-h-[26px]"
                                >
                                    <FiBookOpen size={10} />
                                    <span>Ledger</span>
                                </button>
                            )}
                        </div>
                        <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-fg">
                            {isLoggedIn ? formatRupees(netEquity) : "—"}
                        </div>
                        <div className={`text-micro font-semibold tabular-nums ${totalPnl >= 0 ? "text-up" : "text-down"}`}>
                            {isLoggedIn ? `Net: ${totalPnl >= 0 ? "+" : ""}${formatRupees(totalPnl)}` : "Log in to track"}
                        </div>
                    </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-line">
                    <div className="min-w-0">
                        <div className="flex items-center justify-between gap-1">
                            <span className="text-micro font-bold uppercase tracking-wider text-fg-subtle truncate">Cash</span>
                            {isLoggedIn && (
                                <button
                                    type="button"
                                    onClick={onOpenRefill}
                                    className="inline-flex items-center gap-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/60 px-1.5 py-0.5 text-micro font-bold text-emerald-700 dark:text-emerald-300 cursor-pointer"
                                    title="Add +₹5,00,000 Virtual Capital"
                                >
                                    <FiPlusCircle size={9} />
                                    <span>Refill</span>
                                </button>
                            )}
                        </div>
                        <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-fg truncate">
                            {isLoggedIn ? formatRupees(availableCash) : "—"}
                        </div>
                    </div>

                    <div className="min-w-0 border-l border-line pl-2">
                        <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle truncate">Margin Used</div>
                        <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-fg truncate">
                            {isLoggedIn ? formatRupees(marginBlocked) : "—"}
                        </div>
                    </div>

                    <div className="min-w-0 border-l border-line pl-2">
                        <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle truncate">
                            Realized {wins + losses > 0 ? `(${wins}W/${losses}L)` : ""}
                        </div>
                        <div className={`mt-0.5 font-mono text-xs font-bold tabular-nums truncate ${realizedPnl >= 0 ? "text-up" : "text-down"}`}>
                            {isLoggedIn ? `${realizedPnl >= 0 ? "+" : ""}${formatRupees(realizedPnl)}` : "—"}
                        </div>
                    </div>
                </div>
            </div>

            {/* Tablet & Desktop 5-Card Strip (>= sm) */}
            <div className="hidden sm:grid sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                {/* 1. Available Wallet Cash */}
                <div className="rounded-xl border border-line bg-surface p-3 shadow-xs">
                    <div className="flex items-center justify-between gap-1.5">
                        <span className="text-micro font-bold uppercase tracking-wider text-fg-subtle flex items-center gap-1">
                            <FiBriefcase size={11} className="text-emerald-600 dark:text-emerald-400" />
                            <span>Available Cash</span>
                        </span>
                        {isLoggedIn && (
                            <button
                                type="button"
                                onClick={onOpenRefill}
                                className="inline-flex items-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/60 px-1.5 py-0.5 text-micro font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600 hover:text-white transition cursor-pointer"
                                title="Add +₹5,00,000 Virtual Capital"
                            >
                                <FiPlusCircle size={10} />
                                <span>Refill</span>
                            </button>
                        )}
                    </div>
                    <div className="mt-1.5 font-mono text-base sm:text-lg font-bold tabular-nums text-fg">
                        {isLoggedIn ? formatRupees(availableCash) : "—"}
                    </div>
                    <div className="mt-0.5 text-label text-fg-muted">Free margin for new orders</div>
                </div>

                {/* 2. Margin Blocked */}
                <div className="rounded-xl border border-line bg-surface p-3 shadow-xs">
                    <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle flex items-center gap-1">
                        <FiLayers size={11} className="text-fg-muted" />
                        <span>Margin Used</span>
                    </div>
                    <div className="mt-1.5 font-mono text-base sm:text-lg font-bold tabular-nums text-fg">
                        {isLoggedIn ? formatRupees(marginBlocked) : "—"}
                    </div>
                    <div className="mt-0.5 text-label text-fg-muted">Released back on square-off</div>
                </div>

                {/* 3. Live Unrealized MTM */}
                <div className="rounded-xl border border-line bg-surface p-3 shadow-xs">
                    <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle flex items-center gap-1">
                        <FiActivity size={11} className={unrealizedPnl >= 0 ? "text-up" : "text-down"} />
                        <span>Live MTM P&amp;L</span>
                    </div>
                    <div className={`mt-1.5 font-mono text-base sm:text-lg font-bold tabular-nums ${unrealizedPnl >= 0 ? "text-up" : "text-down"}`}>
                        {isLoggedIn ? `${unrealizedPnl >= 0 ? "+" : ""}${formatRupees(unrealizedPnl)}` : "—"}
                    </div>
                    <div className="mt-0.5 text-label text-fg-muted">Real-time open positions</div>
                </div>

                {/* 4. Realized P&L (Completed Trades) */}
                <div className="rounded-xl border border-line bg-surface p-3 shadow-xs">
                    <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle flex items-center gap-1">
                        {realizedPnl >= 0 ? <FiTrendingUp size={11} className="text-up" /> : <FiTrendingDown size={11} className="text-down" />}
                        <span>Realized P&amp;L</span>
                    </div>
                    <div className={`mt-1.5 font-mono text-base sm:text-lg font-bold tabular-nums ${realizedPnl >= 0 ? "text-up" : "text-down"}`}>
                        {isLoggedIn ? `${realizedPnl >= 0 ? "+" : ""}${formatRupees(realizedPnl)}` : "—"}
                    </div>
                    <div className="mt-0.5 text-label text-fg-muted">
                        {wins + losses > 0 ? `${wins}W / ${losses}L settled to wallet` : "Settled directly to wallet"}
                    </div>
                </div>

                {/* 5. Net Portfolio Equity */}
                <div className="col-span-2 sm:col-span-1 rounded-xl border border-line bg-surface p-3 shadow-xs">
                    <div className="flex items-center justify-between gap-1.5">
                        <span className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Net Equity</span>
                        {isLoggedIn && (
                            <button
                                type="button"
                                onClick={onOpenLedger}
                                className="inline-flex items-center gap-1 rounded-md bg-surface-raised border border-line px-1.5 py-0.5 text-micro font-bold text-fg-muted hover:text-fg hover:bg-surface-hover transition cursor-pointer"
                            >
                                <FiBookOpen size={10} />
                                <span>Ledger</span>
                            </button>
                        )}
                    </div>
                    <div className="mt-1.5 font-mono text-base sm:text-lg font-bold tabular-nums text-fg">
                        {isLoggedIn ? formatRupees(netEquity) : "—"}
                    </div>
                    <div className={`mt-0.5 text-label font-semibold ${totalPnl >= 0 ? "text-up" : "text-down"}`}>
                        {isLoggedIn ? `Net P&L: ${totalPnl >= 0 ? "+" : ""}${formatRupees(totalPnl)}` : "Log in to track equity"}
                    </div>
                </div>
            </div>
        </section>
    );
}
