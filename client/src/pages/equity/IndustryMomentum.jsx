// pages/equity/IndustryMomentum.jsx — Industry & Sector Momentum Leaderboard
// Features: Cards <-> Table view switch, real PDH / PDL levels & Above/Below/Near badges,
// direct click-through to fullscreen Equity Data chart (PDH/PDL ON by default),
// full shimmer loading skeletons, and mobile-first responsive layout.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
    FiRefreshCw,
    FiSearch,
    FiTrendingUp,
    FiTrendingDown,
    FiAward,
    FiGrid,
    FiList,
    FiArrowUpRight,
    FiArrowDownRight,
    FiArrowUp,
    FiArrowDown,
    FiExternalLink,
    FiX,
} from "react-icons/fi";
import { fetchIndustryMomentum } from "../../services/equityApi";
import { formatPrice } from "../../utils/format";

function getEquityChartHref(symbol) {
    const clean = String(symbol || "").trim().toUpperCase();
    return `/equity-data/sector-rotation/chart/${encodeURIComponent(clean)}?label=${encodeURIComponent(clean)}&from=industry-momentum`;
}

function StatusBadge({ status, distFromPdh, distFromPdl, compact = false }) {
    if (status === "above_pdh") {
        return (
            <span
                title={distFromPdh != null ? `${Math.abs(distFromPdh).toFixed(2)}% above PDH` : "Above PDH"}
                className={`inline-flex items-center gap-0.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 font-bold leading-none text-emerald-700 dark:text-emerald-300 whitespace-nowrap shrink-0 ${
                    compact ? "px-1 py-0.5 text-[9px]" : "px-1.5 py-0.5 text-[10px]"
                }`}
            >
                <FiArrowUpRight size={compact ? 9 : 10} aria-hidden="true" />
                <span>{compact ? "PDH" : "Above PDH"}</span>
            </span>
        );
    }
    if (status === "below_pdl") {
        return (
            <span
                title={distFromPdl != null ? `${Math.abs(distFromPdl).toFixed(2)}% below PDL` : "Below PDL"}
                className={`inline-flex items-center gap-0.5 rounded-md border border-rose-500/40 bg-rose-500/15 font-bold leading-none text-rose-700 dark:text-rose-300 whitespace-nowrap shrink-0 ${
                    compact ? "px-1 py-0.5 text-[9px]" : "px-1.5 py-0.5 text-[10px]"
                }`}
            >
                <FiArrowDownRight size={compact ? 9 : 10} aria-hidden="true" />
                <span>{compact ? "PDL" : "Below PDL"}</span>
            </span>
        );
    }
    if (status === "near_pdh") {
        return (
            <span
                title={distFromPdh != null ? `${Math.abs(distFromPdh).toFixed(2)}% below PDH` : "Near PDH"}
                className={`inline-flex items-center gap-0.5 rounded-md border border-emerald-500/30 bg-emerald-500/5 font-semibold leading-none text-emerald-600 dark:text-emerald-400 whitespace-nowrap shrink-0 ${
                    compact ? "px-1 py-0.5 text-[9px]" : "px-1.5 py-0.5 text-[10px]"
                }`}
            >
                <FiTrendingUp size={compact ? 9 : 10} aria-hidden="true" />
                <span>{compact ? "~PDH" : "Near PDH"}</span>
            </span>
        );
    }
    if (status === "near_pdl") {
        return (
            <span
                title={distFromPdl != null ? `${Math.abs(distFromPdl).toFixed(2)}% above PDL` : "Near PDL"}
                className={`inline-flex items-center gap-0.5 rounded-md border border-rose-500/30 bg-rose-500/5 font-semibold leading-none text-rose-600 dark:text-rose-400 whitespace-nowrap shrink-0 ${
                    compact ? "px-1 py-0.5 text-[9px]" : "px-1.5 py-0.5 text-[10px]"
                }`}
            >
                <FiTrendingDown size={compact ? 9 : 10} aria-hidden="true" />
                <span>{compact ? "~PDL" : "Near PDL"}</span>
            </span>
        );
    }
    if (compact) return null;
    if (status === "inside") {
        return (
            <span className="inline-flex items-center rounded-md border border-line bg-surface-raised px-1.5 py-0.5 text-[10px] font-medium leading-none text-fg-muted whitespace-nowrap shrink-0">
                Inside Range
            </span>
        );
    }
    return null;
}

function Bone({ className = "" }) {
    return <div className={`animate-pulse rounded-md bg-surface-raised ${className}`} />;
}

export default function IndustryMomentum() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [query, setQuery] = useState("");
    const [viewMode, setViewMode] = useState("cards"); // 'cards' | 'table'
    const [statusFilter, setStatusFilter] = useState("all"); // 'all' | 'above_pdh' | 'below_pdl' | 'near_pdh' | 'near_pdl' | 'pos' | 'neg'
    const [sortKey, setSortKey] = useState("avgMomentum");
    const [sortDir, setSortDir] = useState("desc");

    const loadData = useCallback(() => {
        setLoading(true);
        fetchIndustryMomentum()
            .then((res) => {
                setData(res);
                setError(null);
            })
            .catch((err) => setError(err.message))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    function handleSort(key) {
        if (sortKey === key) {
            setSortDir((d) => (d === "desc" ? "asc" : "desc"));
        } else {
            setSortKey(key);
            setSortDir(key === "industry" ? "asc" : "desc");
        }
    }

    const summary = data?.summary || {
        totalIndustries: 0,
        totalStocks: 0,
        abovePdh: 0,
        belowPdl: 0,
        nearPdh: 0,
        nearPdl: 0,
    };

    const filteredIndustries = useMemo(() => {
        const list = data?.industries || [];
        const q = query.trim().toLowerCase();
        return list
            .filter((ind) => {
                if (statusFilter === "pos" && ind.avgMomentum < 0) return false;
                if (statusFilter === "neg" && ind.avgMomentum >= 0) return false;
                if (statusFilter === "above_pdh" && !(ind.abovePdhCount > 0)) return false;
                if (statusFilter === "below_pdl" && !(ind.belowPdlCount > 0)) return false;
                if (statusFilter === "near_pdh" && !(ind.nearPdhCount > 0)) return false;
                if (statusFilter === "near_pdl" && !(ind.nearPdlCount > 0)) return false;
                if (!q) return true;
                return (
                    ind.industry.toLowerCase().includes(q) ||
                    ind.sector.toLowerCase().includes(q) ||
                    ind.stocks.some((s) => s.symbol.toLowerCase().includes(q))
                );
            })
            .slice()
            .sort((a, b) => {
                let cmp = 0;
                if (sortKey === "industry") cmp = a.industry.localeCompare(b.industry);
                else if (sortKey === "stockCount") cmp = (a.stockCount || 0) - (b.stockCount || 0);
                else if (sortKey === "advancers") cmp = (a.advancers || 0) - (b.advancers || 0);
                else if (sortKey === "abovePdh") cmp = (a.abovePdhCount || 0) - (b.abovePdhCount || 0);
                else if (sortKey === "leader") cmp = (a.topPerformer?.pChange || -999) - (b.topPerformer?.pChange || -999);
                else cmp = (a.avgMomentum || 0) - (b.avgMomentum || 0);
                return sortDir === "asc" ? cmp : -cmp;
            });
    }, [data, query, statusFilter, sortKey, sortDir]);

    const SortIcon = ({ col }) =>
        sortKey === col ? (sortDir === "asc" ? <FiArrowUp size={11} /> : <FiArrowDown size={11} />) : null;

    return (
        <div className="space-y-4 sm:space-y-5 pb-12">
            {/* Header + View Switcher + Refresh */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                    <h2 className="text-xl font-bold tracking-tight text-fg sm:text-2xl">
                        Industry Momentum Ranking
                    </h2>
                    <p className="mt-0.5 text-xs text-fg-muted sm:text-sm">
                        Industry groups ranked by weighted momentum with live PDH / PDL breakout status &amp; instant Equity Charts.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
                    {/* Cards / Table Switch */}
                    <div className="inline-flex rounded-xl border border-line bg-surface p-0.5 shadow-xs" role="group" aria-label="Switch view mode">
                        <button
                            type="button"
                            onClick={() => setViewMode("cards")}
                            aria-pressed={viewMode === "cards"}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                                viewMode === "cards"
                                    ? "bg-surface-raised text-fg shadow-xs"
                                    : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            <FiGrid size={13} />
                            <span>Cards</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode("table")}
                            aria-pressed={viewMode === "table"}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                                viewMode === "table"
                                    ? "bg-surface-raised text-fg shadow-xs"
                                    : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            <FiList size={13} />
                            <span>Table</span>
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={loadData}
                        disabled={loading}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-fg shadow-xs transition hover:bg-surface-hover active:scale-95 disabled:opacity-50 cursor-pointer"
                    >
                        <FiRefreshCw size={13} className={loading ? "animate-spin text-emerald-600" : ""} />
                        <span>Refresh</span>
                    </button>
                </div>
            </div>

            {/* KPI Summary Cards (clickable PDH / PDL filters) */}
            {loading && !data ? (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                    {Array.from({ length: 5 }, (_, i) => (
                        <div key={i} className="rounded-xl border border-line bg-surface p-3.5 space-y-2">
                            <Bone className="h-3 w-20" />
                            <Bone className="h-6 w-12" />
                        </div>
                    ))}
                </div>
            ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                    {[
                        { id: "all", label: "Industries", value: summary.totalIndustries, sub: `${summary.totalStocks} stocks`, tone: "text-fg" },
                        { id: "above_pdh", label: "Above PDH", value: summary.abovePdh, sub: "stocks breakout", tone: "text-up" },
                        { id: "near_pdh", label: "Near PDH", value: summary.nearPdh, sub: "within 0.75%", tone: "text-emerald-600 dark:text-emerald-400" },
                        { id: "below_pdl", label: "Below PDL", value: summary.belowPdl, sub: "stocks breakdown", tone: "text-down" },
                        { id: "near_pdl", label: "Near PDL", value: summary.nearPdl, sub: "within 0.75%", tone: "text-rose-600 dark:text-rose-400" },
                    ].map((kpi) => {
                        const active = statusFilter === kpi.id;
                        return (
                            <button
                                key={kpi.id}
                                type="button"
                                onClick={() => setStatusFilter(active && kpi.id !== "all" ? "all" : kpi.id)}
                                className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                                    active
                                        ? "border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/30"
                                        : "border-line bg-surface hover:bg-surface-hover"
                                }`}
                            >
                                <div className="text-micro font-semibold uppercase tracking-wide text-fg-muted">{kpi.label}</div>
                                <div className={`mt-1 text-xl font-bold font-mono tabular-nums ${kpi.tone}`}>{kpi.value}</div>
                                <div className="text-[10px] text-fg-subtle">{kpi.sub}</div>
                            </button>
                        );
                    })}
                </div>
            )}

            {/* Filter Chips + Search Bar */}
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-1.5">
                    {[
                        { id: "all", label: "All" },
                        { id: "above_pdh", label: "Above PDH", tone: "emerald" },
                        { id: "near_pdh", label: "Near PDH", tone: "emerald" },
                        { id: "below_pdl", label: "Below PDL", tone: "rose" },
                        { id: "near_pdl", label: "Near PDL", tone: "rose" },
                        { id: "pos", label: "Bullish" },
                        { id: "neg", label: "Bearish" },
                    ].map((f) => {
                        const active = statusFilter === f.id;
                        const activeCls =
                            f.tone === "rose" || f.id === "neg"
                                ? "bg-rose-600 text-white"
                                : "bg-emerald-600 text-white";
                        return (
                            <button
                                key={f.id}
                                type="button"
                                onClick={() => setStatusFilter(f.id)}
                                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                                    active
                                        ? activeCls
                                        : "border border-line bg-surface text-fg-muted hover:text-fg hover:bg-surface-hover"
                                }`}
                            >
                                {f.label}
                            </button>
                        );
                    })}
                </div>

                <div className="relative w-full lg:w-80">
                    <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" size={14} />
                    <input
                        type="text"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search industry, sector, or stock..."
                        className="w-full rounded-xl border border-line bg-surface py-2 pl-9 pr-8 text-xs text-fg placeholder:text-fg-subtle focus:border-emerald-500 focus:outline-none"
                    />
                    {query && (
                        <button
                            type="button"
                            onClick={() => setQuery("")}
                            aria-label="Clear search"
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg cursor-pointer"
                        >
                            <FiX size={13} />
                        </button>
                    )}
                </div>
            </div>

            {/* Loading Skeletons (matches active Cards vs Table view) */}
            {loading && !data && viewMode === "cards" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
                    {Array.from({ length: 6 }, (_, i) => (
                        <div key={i} className="rounded-xl border border-line bg-surface p-4 space-y-3">
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                    <Bone className="h-6 w-6 rounded-full shrink-0" />
                                    <div className="space-y-1.5 flex-1">
                                        <Bone className="h-4 w-3/4" />
                                        <Bone className="h-2.5 w-1/2" />
                                    </div>
                                </div>
                                <Bone className="h-5 w-14 rounded-md shrink-0" />
                            </div>
                            <Bone className="h-14 w-full rounded-lg" />
                            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-line">
                                <Bone className="h-6 w-20 rounded-md" />
                                <Bone className="h-6 w-24 rounded-md" />
                                <Bone className="h-6 w-18 rounded-md" />
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {loading && !data && viewMode === "table" && (
                <div className="overflow-hidden rounded-xl border border-line bg-surface" aria-busy="true">
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[760px]">
                            <thead className="border-b border-line bg-surface-muted">
                                <tr>
                                    {Array.from({ length: 6 }, (_, i) => (
                                        <th key={i} className="px-4 py-3">
                                            <Bone className={`h-3 ${i === 0 ? "w-28" : "ml-auto w-16"}`} />
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {Array.from({ length: 8 }, (_, r) => (
                                    <tr key={r}>
                                        <td className="px-4 py-3"><Bone className="h-4 w-36" /></td>
                                        <td className="px-4 py-3"><Bone className="ml-auto h-5 w-16" /></td>
                                        <td className="px-4 py-3"><Bone className="ml-auto h-4 w-12" /></td>
                                        <td className="px-4 py-3"><Bone className="ml-auto h-4 w-24" /></td>
                                        <td className="px-4 py-3"><Bone className="ml-auto h-4 w-28" /></td>
                                        <td className="px-4 py-3"><Bone className="ml-auto h-6 w-16" /></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {error && !loading && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-5 text-center text-xs text-down flex flex-col items-center gap-2">
                    <span>Couldn&apos;t load industry momentum data. {error}</span>
                    <button
                        type="button"
                        onClick={loadData}
                        className="rounded-lg border border-line bg-surface px-3 py-1 text-xs font-semibold text-fg hover:bg-surface-hover cursor-pointer"
                    >
                        Retry
                    </button>
                </div>
            )}

            {!loading && !error && filteredIndustries.length === 0 && (
                <div className="rounded-xl border border-line bg-surface p-8 text-center text-xs text-fg-muted space-y-2">
                    <p className="font-semibold text-fg">No industries match your current filters.</p>
                    <button
                        type="button"
                        onClick={() => {
                            setQuery("");
                            setStatusFilter("all");
                        }}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                    >
                        Reset Filters
                    </button>
                </div>
            )}

            {/* CARDS VIEW */}
            {!loading && filteredIndustries.length > 0 && viewMode === "cards" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredIndustries.map((ind, index) => {
                        const isPos = ind.avgMomentum >= 0;
                        const rank = index + 1;
                        const leader = ind.topPerformer;
                        return (
                            <div
                                key={ind.industry}
                                className="group flex flex-col justify-between rounded-xl border border-line bg-surface p-4 shadow-xs transition hover:-translate-y-0.5 hover:border-emerald-500/40 hover:shadow-md"
                            >
                                <div>
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="flex min-w-0 items-center gap-2">
                                            <span
                                                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-micro font-bold ${
                                                    rank <= 3
                                                        ? "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400"
                                                        : "bg-surface-raised text-fg-muted"
                                                }`}
                                            >
                                                {rank}
                                            </span>
                                            <h3 className="truncate text-sm font-bold text-fg" title={ind.industry}>
                                                {ind.industry}
                                            </h3>
                                        </div>
                                        <span
                                            className={`flex shrink-0 items-center gap-0.5 rounded-md px-2 py-0.5 text-xs font-bold font-mono tabular-nums ${
                                                isPos ? "bg-emerald-500/15 text-up" : "bg-rose-500/15 text-down"
                                            }`}
                                        >
                                            {isPos ? <FiTrendingUp size={11} /> : <FiTrendingDown size={11} />}
                                            {isPos ? "+" : ""}{ind.avgMomentum}%
                                        </span>
                                    </div>
                                    <div className="mt-1 pl-8 flex flex-wrap items-center gap-1.5 text-label text-fg-subtle">
                                        <span>{ind.sector}</span>
                                        {ind.abovePdhCount > 0 && (
                                            <span className="rounded bg-emerald-500/10 px-1 py-0.2 text-[9px] font-bold text-emerald-700 dark:text-emerald-300">
                                                {ind.abovePdhCount} Above PDH
                                            </span>
                                        )}
                                        {ind.belowPdlCount > 0 && (
                                            <span className="rounded bg-rose-500/10 px-1 py-0.2 text-[9px] font-bold text-rose-700 dark:text-rose-300">
                                                {ind.belowPdlCount} Below PDL
                                            </span>
                                        )}
                                    </div>

                                    {/* Leader Block with PDH/PDL + Equity Chart Link */}
                                    {leader && (
                                        <div className="mt-3 rounded-lg border border-line bg-surface-muted p-2.5 space-y-1.5">
                                            <div className="flex items-center justify-between gap-2 text-xs">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <FiAward className="text-amber-500 shrink-0" size={13} />
                                                    <span className="font-bold text-fg truncate">{leader.symbol}</span>
                                                    <StatusBadge
                                                        status={leader.pdhPdlStatus}
                                                        distFromPdh={leader.distFromPdh}
                                                        distFromPdl={leader.distFromPdl}
                                                    />
                                                </div>
                                                <span
                                                    className={`font-semibold font-mono tabular-nums text-label shrink-0 ${
                                                        leader.pChange >= 0 ? "text-up" : "text-down"
                                                    }`}
                                                >
                                                    {leader.pChange >= 0 ? "+" : ""}{leader.pChange}%
                                                </span>
                                            </div>
                                            <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-fg-subtle">
                                                <span>
                                                    {leader.pdh > 0 && leader.pdl > 0
                                                        ? `PDH ₹${formatPrice(leader.pdh)} · PDL ₹${formatPrice(leader.pdl)}`
                                                        : leader.price > 0
                                                          ? `LTP ₹${formatPrice(leader.price)}`
                                                          : "—"}
                                                </span>
                                                <Link
                                                    to={getEquityChartHref(leader.symbol)}
                                                    className="inline-flex items-center gap-1 font-sans font-bold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                                                    title={`Open ${leader.symbol} Equity Chart with PDH & PDL`}
                                                >
                                                    <span>Chart</span>
                                                    <FiExternalLink size={10} />
                                                </Link>
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* Constituent Stock Pills (clickable -> Equity Chart with PDH/PDL ON) */}
                                <div className="mt-3 border-t border-line pt-2.5">
                                    <div className="mb-1.5 flex items-center justify-between text-micro font-bold uppercase tracking-wider text-fg-subtle">
                                        <span>Constituents ({ind.stockCount})</span>
                                        <span className="font-mono font-normal normal-case text-[10px]">
                                            <span className="text-up">{ind.advancers}↑</span>{" "}
                                            <span className="text-down">{ind.decliners}↓</span>
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                        {ind.stocks.map((st) => (
                                            <Link
                                                key={st.symbol}
                                                to={getEquityChartHref(st.symbol)}
                                                title={`${st.symbol}${st.pdh > 0 ? ` · PDH ₹${formatPrice(st.pdh)}` : ""}${st.pdl > 0 ? ` · PDL ₹${formatPrice(st.pdl)}` : ""} — Click to open Equity Chart`}
                                                className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-raised px-2 py-1 text-label font-medium text-fg hover:border-blue-500/40 hover:bg-blue-500/10 transition"
                                            >
                                                <span>{st.symbol}</span>
                                                <span
                                                    className={`text-micro font-mono tabular-nums ${
                                                        st.pChange >= 0 ? "text-up" : "text-down"
                                                    }`}
                                                >
                                                    {st.pChange >= 0 ? "+" : ""}{st.pChange}%
                                                </span>
                                                <StatusBadge
                                                    status={st.pdhPdlStatus}
                                                    distFromPdh={st.distFromPdh}
                                                    distFromPdl={st.distFromPdl}
                                                    compact
                                                />
                                            </Link>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* TABLE VIEW */}
            {!loading && filteredIndustries.length > 0 && viewMode === "table" && (
                <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs min-w-[820px]">
                            <thead className="border-b border-line bg-surface-muted text-fg-muted">
                                <tr>
                                    <th className="sticky left-0 z-10 bg-surface-muted px-4 py-3 font-semibold whitespace-nowrap">
                                        <button type="button" onClick={() => handleSort("industry")} className="inline-flex items-center gap-1 hover:text-fg cursor-pointer">
                                            <span>Industry &amp; Sector</span>
                                            <SortIcon col="industry" />
                                        </button>
                                    </th>
                                    <th className="px-3 py-3 text-right font-semibold whitespace-nowrap">
                                        <button type="button" onClick={() => handleSort("avgMomentum")} className="inline-flex items-center gap-1 hover:text-fg cursor-pointer ml-auto">
                                            <span>Momentum</span>
                                            <SortIcon col="avgMomentum" />
                                        </button>
                                    </th>
                                    <th className="px-3 py-3 text-center font-semibold whitespace-nowrap">
                                        <button type="button" onClick={() => handleSort("advancers")} className="inline-flex items-center gap-1 hover:text-fg cursor-pointer">
                                            <span>Adv / Dec</span>
                                            <SortIcon col="advancers" />
                                        </button>
                                    </th>
                                    <th className="px-3 py-3 font-semibold whitespace-nowrap">
                                        <button type="button" onClick={() => handleSort("leader")} className="inline-flex items-center gap-1 hover:text-fg cursor-pointer">
                                            <span>Leader Stock</span>
                                            <SortIcon col="leader" />
                                        </button>
                                    </th>
                                    <th className="px-3 py-3 font-semibold whitespace-nowrap">
                                        <button type="button" onClick={() => handleSort("abovePdh")} className="inline-flex items-center gap-1 hover:text-fg cursor-pointer">
                                            <span>PDH / PDL Levels</span>
                                            <SortIcon col="abovePdh" />
                                        </button>
                                    </th>
                                    <th className="px-3 py-3 font-semibold whitespace-nowrap">Constituents</th>
                                    <th className="px-4 py-3 text-right font-semibold whitespace-nowrap">Chart</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {filteredIndustries.map((ind, idx) => {
                                    const isPos = ind.avgMomentum >= 0;
                                    const leader = ind.topPerformer;
                                    return (
                                        <tr key={ind.industry} className="group hover:bg-surface-hover transition">
                                            {/* Sticky Industry column for mobile scroll */}
                                            <td className="sticky left-0 z-10 bg-surface group-hover:bg-surface-hover px-4 py-3 transition">
                                                <div className="flex items-center gap-2">
                                                    <span
                                                        className={`hidden sm:flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                                                            idx < 3
                                                                ? "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400"
                                                                : "bg-surface-raised text-fg-muted"
                                                        }`}
                                                    >
                                                        {idx + 1}
                                                    </span>
                                                    <div className="min-w-0">
                                                        <div className="font-bold text-fg whitespace-nowrap">{ind.industry}</div>
                                                        <div className="text-[11px] text-fg-subtle truncate max-w-[170px]">{ind.sector}</div>
                                                    </div>
                                                </div>
                                            </td>

                                            <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                                                <span
                                                    className={`inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 font-bold ${
                                                        isPos ? "bg-emerald-500/15 text-up" : "bg-rose-500/15 text-down"
                                                    }`}
                                                >
                                                    {isPos ? <FiTrendingUp size={11} /> : <FiTrendingDown size={11} />}
                                                    {isPos ? "+" : ""}{ind.avgMomentum}%
                                                </span>
                                            </td>

                                            <td className="px-3 py-3 text-center font-mono tabular-nums whitespace-nowrap">
                                                <span className="text-up font-semibold">{ind.advancers}</span>
                                                <span className="text-fg-subtle mx-1">/</span>
                                                <span className="text-down font-semibold">{ind.decliners}</span>
                                            </td>

                                            <td className="px-3 py-3 whitespace-nowrap">
                                                {leader ? (
                                                    <div className="flex flex-col gap-0.5">
                                                        <div className="flex items-center gap-1.5">
                                                            <Link
                                                                to={getEquityChartHref(leader.symbol)}
                                                                className="font-bold text-fg hover:text-blue-600 dark:hover:text-blue-400"
                                                            >
                                                                {leader.symbol}
                                                            </Link>
                                                            <span className={`font-mono tabular-nums font-semibold ${leader.pChange >= 0 ? "text-up" : "text-down"}`}>
                                                                {leader.pChange >= 0 ? "+" : ""}{leader.pChange}%
                                                            </span>
                                                        </div>
                                                        {leader.price > 0 && (
                                                            <span className="text-[10px] font-mono tabular-nums text-fg-subtle">
                                                                ₹{formatPrice(leader.price)}
                                                            </span>
                                                        )}
                                                    </div>
                                                ) : "—"}
                                            </td>

                                            <td className="px-3 py-3 whitespace-nowrap">
                                                {leader && leader.pdh > 0 && leader.pdl > 0 ? (
                                                    <div className="flex flex-col gap-1">
                                                        <StatusBadge
                                                            status={leader.pdhPdlStatus}
                                                            distFromPdh={leader.distFromPdh}
                                                            distFromPdl={leader.distFromPdl}
                                                        />
                                                        <span className="text-[10px] font-mono tabular-nums text-fg-subtle">
                                                            H ₹{formatPrice(leader.pdh)} · L ₹{formatPrice(leader.pdl)}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <span className="text-fg-subtle">—</span>
                                                )}
                                            </td>

                                            <td className="px-3 py-3">
                                                <div className="flex flex-wrap gap-1 max-w-[260px]">
                                                    {ind.stocks.map((st) => (
                                                        <Link
                                                            key={st.symbol}
                                                            to={getEquityChartHref(st.symbol)}
                                                            title={`Open ${st.symbol} Equity Chart with PDH & PDL`}
                                                            className="inline-flex items-center gap-1 rounded border border-line bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-fg hover:border-blue-500/40 hover:bg-blue-500/10 transition"
                                                        >
                                                            <span>{st.symbol}</span>
                                                            <StatusBadge status={st.pdhPdlStatus} compact />
                                                        </Link>
                                                    ))}
                                                </div>
                                            </td>

                                            <td className="px-4 py-3 text-right whitespace-nowrap">
                                                {leader && (
                                                    <Link
                                                        to={getEquityChartHref(leader.symbol)}
                                                        className="inline-flex items-center gap-1 rounded-lg border border-blue-500/30 bg-blue-500/10 px-2.5 py-1.5 text-micro font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition"
                                                    >
                                                        <span>Chart</span>
                                                        <FiExternalLink size={11} />
                                                    </Link>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </div>
    );
}
