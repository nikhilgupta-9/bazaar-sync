// pages/equity/PrevDayHighLow.jsx — Clean Previous Day High (PDH) / Previous Day Low (PDL) Scanner
// Features:
//   - Shared NSE | BSE KeyIndicesDropdown (same as 52-Week High/Low Scanner, default F&O STOCKS) + Spotlight Card
//   - Day / Week / Month horizon toggle & breakout status tabs
//   - Clean responsive Table view (sticky Symbol column on mobile, NO Cmp column, NO clutter)
//   - Direct fullscreen Equity Chart links (PDH / PDL ON by default)
//   - Full shimmer loading skeletons & mobile-first layout
import { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { Link } from "react-router-dom";
import { fetchPrevDayHighLow } from "../../services/equityApi";
import { formatPrice, formatNumber, formatIstShortDateTime, formatIstDateLabel, formatTime12h } from "../../utils/format";
import { SymbolLogo } from "../../utils/symbolIcons";
import KeyIndicesDropdown from "../../components/KeyIndicesDropdown";
import {
    FiRefreshCw,
    FiTrendingUp,
    FiArrowUp,
    FiArrowDown,
    FiArrowUpRight,
    FiArrowDownRight,
    FiDownload,
    FiX,
    FiExternalLink,
    FiZap,
} from "react-icons/fi";

const DEFAULT_BATCH_SIZE = 30;
const SKELETON_ROWS = 10;

function Bone({ className = "" }) {
    return <div className={`animate-pulse rounded-md bg-surface-raised ${className}`} />;
}

function getPrevDayRangePosition(price, pdl, pdh) {
    const low = Number(pdl) || 0;
    const high = Number(pdh) || 0;
    const cur = Number(price) || 0;
    const span = high - low;
    if (!(span > 0)) return { clamped: 50, raw: 50 };
    const raw = Math.round(((cur - low) / span) * 100);
    return { clamped: Math.max(0, Math.min(100, raw)), raw };
}

function getPrevDaySpreadPct(pdl, pdh) {
    const low = Number(pdl) || 0;
    const high = Number(pdh) || 0;
    if (!(low > 0)) return "0.0";
    return (((high - low) / low) * 100).toFixed(2);
}

function getEquityChartHref(symbol, mode) {
    const clean = String(symbol || "").trim().toUpperCase();
    const from = mode === "low" ? "prev-day-low" : "prev-day-high";
    return `/equity-data/sector-rotation/chart/${encodeURIComponent(clean)}?label=${encodeURIComponent(clean)}&from=${from}`;
}

function PrevDayRangeGauge({ pdl, pdh, price }) {
    const { clamped, raw } = getPrevDayRangePosition(price, pdl, pdh);
    const isBreakout = raw > 100;
    const isBreakdown = raw < 0;

    return (
        <div className="flex flex-col gap-1 w-full">
            <div className="flex items-center justify-between gap-2 text-micro text-fg-subtle font-mono tabular-nums whitespace-nowrap">
                <span>₹{formatPrice(pdl)}</span>
                <span className={`font-semibold ${isBreakout ? "text-up" : isBreakdown ? "text-down" : "text-fg-muted"}`}>
                    {raw}%
                </span>
                <span>₹{formatPrice(pdh)}</span>
            </div>
            <div className="relative h-2 w-full rounded-full bg-surface-raised overflow-hidden">
                <div className="absolute inset-y-0 left-0 bg-gradient-to-r from-rose-500/25 via-amber-500/15 to-emerald-500/25 w-full" />
                <div
                    className={`absolute inset-y-0 left-0 rounded-full transition-all duration-300 ${
                        isBreakout ? "bg-emerald-500" : isBreakdown ? "bg-rose-500" : raw >= 75 ? "bg-emerald-600/80" : raw <= 25 ? "bg-rose-500/80" : "bg-sky-600/70"
                    }`}
                    style={{ width: `${Math.max(2, Math.min(100, clamped))}%` }}
                />
                <div
                    className="absolute top-0 bottom-0 w-1.5 -ml-0.75 bg-fg rounded-full shadow-xs"
                    style={{ left: `${Math.max(1, Math.min(99, clamped))}%` }}
                />
            </div>
        </div>
    );
}

export default function PrevDayHighLow({ mode = "high" }) {
    const isHighMode = mode === "high";
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    // Index dropdown (same as 52-Week High/Low Scanner, default F&O STOCKS)
    const [selectedKeyIndex, setSelectedKeyIndex] = useState("F&O STOCKS");
    const [activeIndexSymbol, setActiveIndexSymbol] = useState(null);
    const [fnoOnly, setFnoOnly] = useState(true);

    // Clean essential controls only
    const [statusTab, setStatusTab] = useState("all"); // 'all' | 'above_pdh' | 'near' | 'below_pdl' | 'inside'
    const [horizonScope, setHorizonScope] = useState("day"); // 'day' | 'week' | 'month'
    const [sortKey, setSortKey] = useState(isHighMode ? "activeDistHigh" : "activeDistLow");
    const [sortDir, setSortDir] = useState("asc");
    const [visibleCount, setVisibleCount] = useState(DEFAULT_BATCH_SIZE);
    const [selectedStock, setSelectedStock] = useState(null);
    const observerRef = useRef(null);

    useEffect(() => {
        setSortKey(isHighMode ? "activeDistHigh" : "activeDistLow");
        setSortDir("asc");
        setStatusTab("all");
    }, [isHighMode]);

    useEffect(() => {
        if (!selectedStock) return undefined;
        const onKey = (e) => {
            if (e.key === "Escape") setSelectedStock(null);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [selectedStock]);

    const loadData = useCallback(() => {
        setLoading(true);
        setError(null);
        fetchPrevDayHighLow()
            .then((res) => setData(res))
            .catch((err) => setError(err?.message || "Failed to load PDH/PDL scanner data."))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    function handleSelectKeyIndex(item) {
        setSelectedKeyIndex(item.label);
        if (item.isFnoShortcut) {
            setActiveIndexSymbol(null);
            setFnoOnly(true);
            return;
        }
        setFnoOnly(false);
        setActiveIndexSymbol(String(item.symbol || "").toUpperCase());
    }

    function clearSelectedIndex() {
        setSelectedKeyIndex("F&O STOCKS");
        setActiveIndexSymbol(null);
        setFnoOnly(true);
    }

    const activeIndexRecord = useMemo(() => {
        if (!activeIndexSymbol || !data?.indices) return null;
        return data.indices.find((idx) => idx.symbol?.toUpperCase() === activeIndexSymbol) || null;
    }, [activeIndexSymbol, data]);

    const activeIndexConstituents = useMemo(() => {
        if (!activeIndexSymbol || !data?.constituentsByIndex) return null;
        const list = data.constituentsByIndex[activeIndexSymbol];
        return Array.isArray(list) && list.length ? new Set(list.map((s) => String(s).toUpperCase())) : null;
    }, [activeIndexSymbol, data]);

    const rows = useMemo(() => {
        const list = data?.results || [];
        const hasAnyFno = list.some((r) => Boolean(r.isFno));
        return list.filter((r) => {
            if (activeIndexConstituents) {
                return r.type === "stock" && activeIndexConstituents.has(r.symbol.toUpperCase());
            }
            if (activeIndexSymbol && !activeIndexConstituents) {
                return r.symbol.toUpperCase() === activeIndexSymbol;
            }
            if (fnoOnly && hasAnyFno) {
                return r.type === "stock" && Boolean(r.isFno);
            }
            return true;
        });
    }, [data, fnoOnly, activeIndexSymbol, activeIndexConstituents]);

    const enrichedRows = useMemo(
        () =>
            rows.map((r) => {
                const activeHigh = horizonScope === "week" ? (r.pwh ?? r.pdh) : horizonScope === "month" ? (r.pmh ?? r.pdh) : r.pdh;
                const activeLow = horizonScope === "week" ? (r.pwl ?? r.pdl) : horizonScope === "month" ? (r.pml ?? r.pdl) : r.pdl;
                const activeDistHigh = horizonScope === "week" ? (r.distFromPwh ?? r.distFromPdh) : horizonScope === "month" ? (r.distFromPmh ?? r.distFromPdh) : r.distFromPdh;
                const activeDistLow = horizonScope === "week" ? (r.distFromPwl ?? r.distFromPdl) : horizonScope === "month" ? (r.distFromPml ?? r.distFromPdl) : r.distFromPdl;
                const activeCrossHigh = horizonScope === "week" ? Boolean(r.crossedAbovePwh ?? r.crossedAbovePdh) : horizonScope === "month" ? Boolean(r.crossedAbovePmh ?? r.crossedAbovePdh) : Boolean(r.crossedAbovePdh);
                const activeCrossLow = horizonScope === "week" ? Boolean(r.crossedBelowPwl ?? r.crossedBelowPdl) : horizonScope === "month" ? Boolean(r.crossedBelowPml ?? r.crossedBelowPdl) : Boolean(r.crossedBelowPdl);

                const { raw } = getPrevDayRangePosition(r.price, activeLow, activeHigh);
                const activeDist = isHighMode ? activeDistHigh : activeDistLow;
                const isNearActive = !activeCrossHigh && !activeCrossLow && activeDist >= 0 && activeDist <= 1.0;
                return {
                    ...r,
                    activeHigh,
                    activeLow,
                    activeDistHigh,
                    activeDistLow,
                    activeCrossHigh,
                    activeCrossLow,
                    rangePos: raw,
                    activeDist,
                    isNearActive,
                };
            }),
        [rows, isHighMode, horizonScope]
    );

    const summaryStats = useMemo(() => {
        const total = enrichedRows.length;
        const abovePdh = enrichedRows.filter((r) => r.activeCrossHigh).length;
        const belowPdl = enrichedRows.filter((r) => r.activeCrossLow).length;
        const nearLevel = enrichedRows.filter((r) => r.isNearActive).length;
        const insideRange = enrichedRows.filter((r) => !r.activeCrossHigh && !r.activeCrossLow).length;
        return { total, abovePdh, belowPdl, nearLevel, insideRange };
    }, [enrichedRows]);

    const filteredResults = useMemo(() => {
        return enrichedRows.filter((r) => {
            if (statusTab === "above_pdh" && !r.activeCrossHigh) return false;
            if (statusTab === "below_pdl" && !r.activeCrossLow) return false;
            if (statusTab === "near" && !r.isNearActive) return false;
            if (statusTab === "inside" && (r.activeCrossHigh || r.activeCrossLow)) return false;
            return true;
        });
    }, [enrichedRows, statusTab]);

    const sortedResults = useMemo(() => {
        const sorted = [...filteredResults];
        sorted.sort((a, b) => {
            const aVal = a[sortKey];
            const bVal = b[sortKey];
            if (typeof aVal === "string") {
                return sortDir === "asc"
                    ? aVal.localeCompare(bVal || "")
                    : (bVal || "").localeCompare(aVal);
            }
            const numA = Number(aVal) || 0;
            const numB = Number(bVal) || 0;
            return sortDir === "asc" ? numA - numB : numB - numA;
        });
        return sorted;
    }, [filteredResults, sortKey, sortDir]);

    useEffect(() => {
        setVisibleCount(activeIndexSymbol ? Math.max(DEFAULT_BATCH_SIZE, 100) : DEFAULT_BATCH_SIZE);
    }, [statusTab, horizonScope, selectedKeyIndex, activeIndexSymbol, sortKey, sortDir]);

    const visibleItems = useMemo(() => sortedResults.slice(0, visibleCount), [sortedResults, visibleCount]);
    const hasMore = visibleCount < sortedResults.length;

    useEffect(() => {
        const el = observerRef.current;
        if (!el || !hasMore) return undefined;
        const io = new IntersectionObserver(
            (entries) => {
                if (entries[0].isIntersecting) {
                    setVisibleCount((prev) => Math.min(prev + DEFAULT_BATCH_SIZE, sortedResults.length));
                }
            },
            { rootMargin: "300px 0px" }
        );
        io.observe(el);
        return () => io.disconnect();
    }, [hasMore, sortedResults.length]);

    function handleSort(key) {
        if (sortKey === key) {
            setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
        } else {
            setSortKey(key);
            setSortDir(key === "pChange" || key === "rangePos" || key === "price" ? "desc" : "asc");
        }
    }

    function exportToCsv() {
        if (!sortedResults.length) return;
        const headers = ["Symbol", "Name", "Type", "Sector", "LTP", "Change %", "PDH", "PDL", "Range Pos %", "Dist from PDH %", "Dist from PDL %", "Status"];
        const csvRows = sortedResults.map((r) => [
            r.symbol,
            `"${r.name || r.symbol}"`,
            r.type,
            `"${r.sector || ""}"`,
            r.price,
            r.pChange,
            r.pdh,
            r.pdl,
            r.rangePos,
            r.distFromPdh,
            r.distFromPdl,
            r.crossedAbovePdh ? "Above PDH" : r.crossedBelowPdl ? "Below PDL" : "Inside Range",
        ]);
        const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...csvRows.map((row) => row.join(","))].join("\n");
        const link = document.createElement("a");
        link.setAttribute("href", encodeURI(csvContent));
        link.setAttribute("download", `bazaar_${isHighMode ? "pdh" : "pdl"}_scanner_${new Date().toISOString().split("T")[0]}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }

    const title = isHighMode ? "Previous Day High (PDH) Scanner" : "Previous Day Low (PDL) Scanner";
    const levelHighCode = horizonScope === "week" ? "PWH" : horizonScope === "month" ? "PMH" : "PDH";
    const levelLowCode = horizonScope === "week" ? "PWL" : horizonScope === "month" ? "PML" : "PDL";
    const isInitialLoading = loading && !data;

    const renderSortButton = (colKey, label, align = "left") => {
        const isSorted = sortKey === colKey;
        return (
            <button
                type="button"
                onClick={() => handleSort(colKey)}
                aria-description="Sortable"
                className={`flex w-full items-center gap-1 px-3.5 py-2.5 text-micro font-bold uppercase tracking-wider hover:text-fg transition cursor-pointer select-none whitespace-nowrap ${
                    align === "right" ? "justify-end" : align === "center" ? "justify-center" : "justify-start"
                } ${isSorted ? "text-fg" : "text-fg-subtle"}`}
            >
                <span>{label}</span>
                {isSorted && (sortDir === "asc" ? <FiArrowUp size={11} aria-hidden="true" /> : <FiArrowDown size={11} aria-hidden="true" />)}
            </button>
        );
    };

    return (
        <div className="space-y-3.5 pb-10">
            {/* Minimal Hero Header — ONLY Title + 52W-style Index Dropdown + CSV + Refresh */}
            <header className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                    <h1 className="text-xl font-bold tracking-tight text-fg sm:text-2xl truncate">{title}</h1>
                    <p className="mt-0.5 text-xs text-fg-muted">
                        {selectedKeyIndex}
                        {data?.latestDate ? ` · As of ${formatIstDateLabel(data.latestDate)}` : ""}
                        {!isInitialLoading && ` · ${visibleItems.length} of ${sortedResults.length}`}
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <KeyIndicesDropdown
                        selectedLabel={selectedKeyIndex}
                        onSelect={handleSelectKeyIndex}
                        align="right"
                    />

                    <button
                        type="button"
                        onClick={exportToCsv}
                        disabled={loading || !sortedResults.length}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover disabled:opacity-40 cursor-pointer"
                        title="Export CSV"
                    >
                        <FiDownload size={13} />
                        <span className="hidden sm:inline">CSV</span>
                    </button>

                    <button
                        type="button"
                        onClick={loadData}
                        disabled={loading}
                        aria-label="Refresh scanner"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover disabled:opacity-50 cursor-pointer"
                    >
                        <FiRefreshCw size={13} className={loading ? "animate-spin text-emerald-600" : ""} />
                        <span className="hidden sm:inline">Refresh</span>
                    </button>
                </div>
            </header>

            {/* Pinned Selected Index Spotlight Card (same UX as 52-Week High/Low Scanner) */}
            {activeIndexRecord && (
                <div className="rounded-2xl border border-blue-500/40 bg-blue-500/5 p-4 shadow-sm space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                                <h2 className="text-base sm:text-lg font-bold text-fg">{activeIndexRecord.name}</h2>
                                <span className="rounded-md bg-blue-500/15 border border-blue-500/30 px-1.5 py-0.5 text-[10px] font-bold text-blue-600 dark:text-blue-400">
                                    {activeIndexRecord.exchange} · INDEX
                                </span>
                            </div>
                            <p className="text-xs text-fg-muted mt-0.5">
                                Showing {enrichedRows.length} {enrichedRows.length === 1 ? "stock" : "stocks"} inside {activeIndexRecord.name} below
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {activeIndexRecord.isFno && (
                                <Link
                                    to={`/option-chain/${encodeURIComponent(activeIndexRecord.symbol.toLowerCase())}`}
                                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover transition"
                                >
                                    <FiExternalLink size={12} /> Option Chain
                                </Link>
                            )}
                            <Link
                                to={getEquityChartHref(activeIndexRecord.symbol, mode)}
                                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition"
                            >
                                <FiExternalLink size={12} /> Chart
                            </Link>
                            <button
                                type="button"
                                onClick={clearSelectedIndex}
                                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-fg-muted hover:text-fg hover:bg-surface-hover transition cursor-pointer"
                            >
                                <FiX size={13} /> Clear
                            </button>
                        </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="rounded-xl border border-line bg-surface p-2.5">
                            <span className="text-[10px] font-semibold uppercase text-fg-subtle block">LTP</span>
                            <div className="text-sm sm:text-base font-bold font-mono tabular-nums text-fg">
                                ₹{formatPrice(activeIndexRecord.price)}
                            </div>
                            <span className={`text-[11px] font-bold font-mono tabular-nums ${activeIndexRecord.pChange >= 0 ? "text-up" : "text-down"}`}>
                                {activeIndexRecord.pChange >= 0 ? "+" : ""}{activeIndexRecord.pChange}%
                            </span>
                        </div>
                        <div className="rounded-xl border border-line bg-surface p-2.5">
                            <span className="text-[10px] font-semibold uppercase text-fg-subtle block">PDH / PDL</span>
                            <div className="text-xs font-bold font-mono tabular-nums text-fg mt-0.5">
                                {activeIndexRecord.pdh > 0 ? `H ₹${formatPrice(activeIndexRecord.pdh)}` : "—"}
                            </div>
                            <div className="text-xs font-mono tabular-nums text-fg-muted">
                                {activeIndexRecord.pdl > 0 ? `L ₹${formatPrice(activeIndexRecord.pdl)}` : "—"}
                            </div>
                        </div>
                        <div className="rounded-xl border border-line bg-surface p-2.5">
                            <span className="text-[10px] font-semibold uppercase text-fg-subtle block">52W High</span>
                            <div className="text-sm font-bold font-mono tabular-nums text-up">
                                ₹{formatPrice(activeIndexRecord.yearHigh)}
                            </div>
                            <span className="text-[11px] font-mono tabular-nums text-fg-muted">-{activeIndexRecord.distFromHigh}% away</span>
                        </div>
                        <div className="rounded-xl border border-line bg-surface p-2.5">
                            <span className="text-[10px] font-semibold uppercase text-fg-subtle block">52W Low</span>
                            <div className="text-sm font-bold font-mono tabular-nums text-down">
                                ₹{formatPrice(activeIndexRecord.yearLow)}
                            </div>
                            <span className="text-[11px] font-mono tabular-nums text-fg-muted">+{activeIndexRecord.distFromLow}% above</span>
                        </div>
                    </div>
                </div>
            )}

            {/* Clean Single-Strip Horizon (Day/Week/Month) + Status Tabs */}
            <div className="rounded-xl border border-line bg-surface p-2.5 sm:p-3 shadow-xs">
                {isInitialLoading ? (
                    <div className="flex flex-wrap items-center gap-2" aria-busy="true">
                        <Bone className="h-8 w-52 rounded-lg" />
                        <Bone className="h-8 w-16 rounded-lg" />
                        <Bone className="h-8 w-24 rounded-lg" />
                        <Bone className="h-8 w-24 rounded-lg" />
                        <Bone className="h-8 w-24 rounded-lg" />
                    </div>
                ) : (
                    <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 scrollbar-none sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
                        <div className="inline-flex shrink-0 rounded-lg border border-line bg-surface-muted p-0.5">
                            {[
                                { key: "day", label: "Day (PDH/L)", shortLabel: "Day" },
                                { key: "week", label: "Week (PWH/L)", shortLabel: "Week" },
                                { key: "month", label: "Month (PMH/L)", shortLabel: "Month" },
                            ].map((h) => (
                                <button
                                    key={h.key}
                                    type="button"
                                    onClick={() => setHorizonScope(h.key)}
                                    aria-pressed={horizonScope === h.key}
                                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                                        horizonScope === h.key
                                            ? "bg-blue-600 text-white shadow-xs"
                                            : "text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    <span className="hidden sm:inline">{h.label}</span>
                                    <span className="sm:hidden">{h.shortLabel}</span>
                                </button>
                            ))}
                        </div>

                        {[
                            { id: "all", label: "All", count: summaryStats.total },
                            { id: "above_pdh", label: `Above ${levelHighCode}`, count: summaryStats.abovePdh, tone: "text-up" },
                            { id: "near", label: `Near ${isHighMode ? levelHighCode : levelLowCode} ≤1%`, count: summaryStats.nearLevel, tone: "text-amber-600 dark:text-amber-400" },
                            { id: "below_pdl", label: `Below ${levelLowCode}`, count: summaryStats.belowPdl, tone: "text-down" },
                            { id: "inside", label: "Inside Range", count: summaryStats.insideRange },
                        ].map((t) => {
                            const active = statusTab === t.id;
                            return (
                                <button
                                    key={t.id}
                                    type="button"
                                    onClick={() => setStatusTab(t.id)}
                                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                                        active
                                            ? "bg-emerald-600 text-white shadow-xs"
                                            : "border border-line bg-surface-muted text-fg-muted hover:bg-surface-hover hover:text-fg"
                                    }`}
                                >
                                    <span>{t.label}</span>
                                    <span
                                        className={`rounded-full px-1.5 py-0.2 text-micro font-mono tabular-nums font-bold ${
                                            active ? "bg-white/20 text-white" : `bg-surface ${t.tone || "text-fg"}`
                                        }`}
                                    >
                                        {t.count}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            {error && !loading && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 p-4 text-xs text-down flex items-center justify-between gap-2">
                    <span>Couldn&apos;t load the scanner: {error}</span>
                    <button
                        type="button"
                        onClick={loadData}
                        className="rounded-lg border border-line bg-surface px-3 py-1 text-xs font-semibold text-fg hover:bg-surface-hover cursor-pointer"
                    >
                        Retry
                    </button>
                </div>
            )}

            {/* Clean Mobile-Responsive Table View (NO Cmp column, sticky Asset column) */}
            <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
                <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={title}>
                    <table className="w-full min-w-[700px] text-left text-xs">
                        <thead className="border-b border-line bg-surface-muted">
                            <tr>
                                <th scope="col" aria-sort={sortKey === "symbol" ? (sortDir === "asc" ? "ascending" : "descending") : undefined} className="sticky left-0 z-10 bg-surface-muted p-0">
                                    {renderSortButton("symbol", "Asset & Sector", "left")}
                                </th>
                                <th scope="col" aria-sort={sortKey === "price" ? (sortDir === "asc" ? "ascending" : "descending") : undefined} className="p-0">
                                    {renderSortButton("price", "LTP", "right")}
                                </th>
                                <th scope="col" aria-sort={sortKey === "pChange" ? (sortDir === "asc" ? "ascending" : "descending") : undefined} className="p-0">
                                    {renderSortButton("pChange", "Chg %", "right")}
                                </th>
                                <th scope="col" aria-sort={sortKey === "activeHigh" ? (sortDir === "asc" ? "ascending" : "descending") : undefined} className="p-0">
                                    {renderSortButton("activeHigh", `${levelHighCode} / ${levelLowCode}`, "right")}
                                </th>
                                <th scope="col" aria-sort={sortKey === (isHighMode ? "activeDistHigh" : "activeDistLow") ? (sortDir === "asc" ? "ascending" : "descending") : undefined} className="p-0">
                                    {renderSortButton(isHighMode ? "activeDistHigh" : "activeDistLow", `Dist. ${isHighMode ? levelHighCode : levelLowCode}`, "right")}
                                </th>
                                <th scope="col" className="px-3.5 py-2.5 text-right text-micro font-bold uppercase tracking-wider text-fg-subtle whitespace-nowrap">
                                    Status &amp; Chart
                                </th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                            {isInitialLoading ? (
                                Array.from({ length: SKELETON_ROWS }, (_, i) => (
                                    <tr key={i}>
                                        <td className="sticky left-0 z-10 bg-surface px-3.5 py-3">
                                            <div className="flex items-center gap-2.5">
                                                <Bone className="h-5 w-5 rounded-full shrink-0" />
                                                <Bone className="h-6 w-6 rounded-full shrink-0" />
                                                <div className="space-y-1">
                                                    <Bone className="h-3.5 w-24" />
                                                    <Bone className="h-2.5 w-16" />
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-3.5 py-3"><Bone className="ml-auto h-4 w-16" /></td>
                                        <td className="px-3.5 py-3"><Bone className="ml-auto h-4 w-14" /></td>
                                        <td className="px-3.5 py-3">
                                            <div className="space-y-1">
                                                <Bone className="ml-auto h-3.5 w-16" />
                                                <Bone className="ml-auto h-2.5 w-14" />
                                            </div>
                                        </td>
                                        <td className="px-3.5 py-3"><Bone className="ml-auto h-4 w-12" /></td>
                                        <td className="px-3.5 py-3">
                                            <div className="flex items-center justify-end gap-1.5">
                                                <Bone className="h-5 w-16 rounded-md" />
                                                <Bone className="h-5 w-14 rounded-md" />
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            ) : visibleItems.length === 0 ? (
                                <tr>
                                    <td colSpan={6} className="px-4 py-10 text-center text-fg-muted space-y-2">
                                        <p className="text-sm font-semibold text-fg">No matching securities found</p>
                                        {statusTab !== "all" && (
                                            <button
                                                type="button"
                                                onClick={() => setStatusTab("all")}
                                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                                            >
                                                Show All {selectedKeyIndex}
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            ) : (
                                visibleItems.map((r, idx) => {
                                    const isPos = r.pChange >= 0;
                                    const crossed = isHighMode ? r.activeCrossHigh : r.activeCrossLow;
                                    const dist = isHighMode ? r.activeDistHigh : r.activeDistLow;

                                    return (
                                        <tr
                                            key={r.symbol}
                                            onClick={() => setSelectedStock(r)}
                                            className={`group cursor-pointer hover:bg-surface-hover transition ${
                                                r.type === "index" ? "bg-blue-50/20 dark:bg-blue-950/10" : ""
                                            }`}
                                        >
                                            <td className={`sticky left-0 z-10 px-3.5 py-2.5 transition ${
                                                r.type === "index"
                                                    ? "bg-blue-50/90 group-hover:bg-blue-50 dark:bg-slate-900 dark:group-hover:bg-slate-800"
                                                    : "bg-surface group-hover:bg-surface-hover"
                                            }`}>
                                                <div className="flex items-center gap-2 sm:gap-2.5">
                                                    <span className="hidden sm:flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-raised text-micro font-bold text-fg-muted font-mono tabular-nums">
                                                        {idx + 1}
                                                    </span>
                                                    <SymbolLogo symbol={r.symbol} size="sm" />
                                                    <div className="min-w-0">
                                                        <div className="font-bold text-fg flex items-center gap-1.5 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors whitespace-nowrap">
                                                            <span>{r.symbol}</span>
                                                            {r.type === "index" ? (
                                                                <span className="rounded-sm bg-blue-100 px-1 py-0.2 text-micro font-semibold text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                                                                    INDEX
                                                                </span>
                                                            ) : r.isFno ? (
                                                                <span className="rounded-sm bg-emerald-100 px-1 py-0.2 text-micro font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                                                    F&amp;O
                                                                </span>
                                                            ) : null}
                                                        </div>
                                                        <div className="text-micro text-fg-subtle truncate max-w-[130px] sm:max-w-[190px]">
                                                            {r.type === "index" ? r.name : r.sector}
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>

                                            <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-bold text-fg whitespace-nowrap">
                                                ₹{formatPrice(r.price)}
                                            </td>

                                            <td className={`px-3.5 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${isPos ? "text-up" : "text-down"}`}>
                                                <span className="inline-flex items-center gap-0.5 justify-end">
                                                    {isPos ? <FiArrowUpRight size={12} /> : <FiArrowDownRight size={12} />}
                                                    {isPos ? "+" : ""}{r.pChange}%
                                                </span>
                                            </td>

                                            <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                                <div className="font-semibold text-fg">₹{formatPrice(r.activeHigh)}</div>
                                                <div className="text-micro text-fg-subtle">L: ₹{formatPrice(r.activeLow)}</div>
                                            </td>

                                            <td className={`px-3.5 py-2.5 text-right font-mono tabular-nums font-bold whitespace-nowrap ${crossed ? (isHighMode ? "text-up" : "text-down") : "text-fg-muted"}`}>
                                                <span className="inline-flex items-center gap-1 justify-end">
                                                    {isHighMode ? <FiArrowUp size={11} /> : <FiArrowDown size={11} />}
                                                    {dist < 0 ? `+${Math.abs(dist)}%` : `${dist}%`}
                                                </span>
                                            </td>

                                            <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                                                <div className="inline-flex items-center gap-1.5">
                                                    {r.activeCrossHigh ? (
                                                        <span className="rounded-md bg-emerald-600 px-2 py-0.5 text-micro font-bold text-white shadow-xs">
                                                            ★ Above {levelHighCode}
                                                        </span>
                                                    ) : r.activeCrossLow ? (
                                                        <span className="rounded-md bg-rose-600 px-2 py-0.5 text-micro font-bold text-white shadow-xs">
                                                            ★ Below {levelLowCode}
                                                        </span>
                                                    ) : r.isNearActive ? (
                                                        <span className="rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 px-2 py-0.5 text-micro font-bold text-amber-700 dark:text-amber-300">
                                                            Near {isHighMode ? levelHighCode : levelLowCode}
                                                        </span>
                                                    ) : (
                                                        <span className="text-micro text-fg-subtle">Inside range</span>
                                                    )}
                                                    <Link
                                                        to={getEquityChartHref(r.symbol, mode)}
                                                        onClick={(e) => e.stopPropagation()}
                                                        aria-label={`Open ${r.symbol} Equity Chart`}
                                                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-micro font-semibold border border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition"
                                                    >
                                                        <span>Chart</span>
                                                        <FiExternalLink size={10} />
                                                    </Link>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {hasMore && <div ref={observerRef} className="h-6" />}

            {/* Detail Modal (Bottom-sheet on mobile) */}
            {selectedStock && (() => {
                const spreadPct = getPrevDaySpreadPct(selectedStock.pdl, selectedStock.pdh);
                const isPos = selectedStock.pChange >= 0;

                return (
                    <div
                        className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 backdrop-blur-xs"
                        onClick={() => setSelectedStock(null)}
                    >
                        <div
                            role="dialog"
                            aria-modal="true"
                            aria-labelledby="pdh-modal-title"
                            onClick={(e) => e.stopPropagation()}
                            className="w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border-t sm:border border-line bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-5 shadow-2xl space-y-4"
                        >
                            <div className="w-10 h-1 rounded-full bg-line mx-auto sm:hidden" />

                            <div className="flex items-start justify-between border-b border-line pb-3 gap-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <SymbolLogo symbol={selectedStock.symbol} size="lg" />
                                    <div className="min-w-0">
                                        <h3 id="pdh-modal-title" className="text-base sm:text-lg font-bold text-fg flex items-center gap-2 flex-wrap">
                                            <span>{selectedStock.symbol}</span>
                                            {selectedStock.crossedAbovePdh && (
                                                <span className="rounded-md bg-emerald-600 px-2 py-0.5 text-micro font-bold text-white">
                                                    Above PDH
                                                </span>
                                            )}
                                            {selectedStock.crossedBelowPdl && (
                                                <span className="rounded-md bg-rose-600 px-2 py-0.5 text-micro font-bold text-white">
                                                    Below PDL
                                                </span>
                                            )}
                                        </h3>
                                        <p className="text-xs text-fg-muted truncate font-mono tabular-nums">
                                            {selectedStock.name} · {selectedStock.sector}
                                        </p>
                                        <p className="text-micro text-fg-muted font-mono tabular-nums mt-0.5">
                                            {selectedStock.prevTradeDate
                                                ? `Prev: ${formatIstDateLabel(selectedStock.prevTradeDate)} (${formatTime12h(selectedStock.prevTradeTime)} IST)`
                                                : ""}
                                            {` · Quote: ${formatIstShortDateTime(selectedStock.lastTradeTime)}`}
                                        </p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setSelectedStock(null)}
                                    aria-label="Close detail modal"
                                    className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer shrink-0"
                                >
                                    <FiX size={18} />
                                </button>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                                <div className="rounded-xl border border-line bg-surface-muted p-3">
                                    <span className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Live LTP</span>
                                    <div className="mt-1 text-sm font-bold font-mono tabular-nums text-fg">
                                        ₹{formatPrice(selectedStock.price)}
                                    </div>
                                    <div className={`text-micro font-semibold font-mono tabular-nums ${isPos ? "text-up" : "text-down"}`}>
                                        {isPos ? "+" : ""}{selectedStock.pChange}% today
                                    </div>
                                </div>
                                <div className="rounded-xl border border-line bg-surface-muted p-3">
                                    <span className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Prev Day High</span>
                                    <div className="mt-1 text-sm font-bold font-mono tabular-nums text-up">
                                        ₹{formatPrice(selectedStock.pdh)}
                                    </div>
                                    <div className="text-micro text-fg-muted font-mono tabular-nums">
                                        Dist: {selectedStock.distFromPdh < 0 ? `+${Math.abs(selectedStock.distFromPdh)}%` : `${selectedStock.distFromPdh}%`}
                                    </div>
                                </div>
                                <div className="col-span-2 sm:col-span-1 rounded-xl border border-line bg-surface-muted p-3">
                                    <span className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Prev Day Low</span>
                                    <div className="mt-1 text-sm font-bold font-mono tabular-nums text-down">
                                        ₹{formatPrice(selectedStock.pdl)}
                                    </div>
                                    <div className="text-micro text-fg-muted font-mono tabular-nums">
                                        Dist: {selectedStock.distFromPdl < 0 ? `-${Math.abs(selectedStock.distFromPdl)}%` : `+${selectedStock.distFromPdl}%`}
                                    </div>
                                </div>
                            </div>

                            <div className="rounded-xl border border-line bg-surface-muted p-3.5 space-y-2">
                                <div className="flex items-center justify-between text-xs">
                                    <span className="font-semibold text-fg">Previous Day Range Position</span>
                                    <span className="font-mono tabular-nums text-fg-muted">
                                        Spread: <strong className="text-fg">{spreadPct}%</strong>
                                        {selectedStock.volume > 0 && ` · Vol: ${formatNumber(selectedStock.volume)}`}
                                    </span>
                                </div>
                                <PrevDayRangeGauge
                                    pdl={selectedStock.pdl}
                                    pdh={selectedStock.pdh}
                                    price={selectedStock.price}
                                />
                            </div>

                            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-line">
                                <Link
                                    to={getEquityChartHref(selectedStock.symbol, mode)}
                                    onClick={() => setSelectedStock(null)}
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition"
                                >
                                    <FiExternalLink size={12} />
                                    Equity Chart
                                </Link>
                                <Link
                                    to="/equity-data/52-week-high-low"
                                    onClick={() => setSelectedStock(null)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover"
                                >
                                    <FiTrendingUp size={13} /> 52W Range
                                </Link>
                                <Link
                                    to="/paper-trade"
                                    onClick={() => setSelectedStock(null)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600 hover:text-white transition"
                                >
                                    <FiZap size={13} /> Paper Trade
                                </Link>
                                <button
                                    type="button"
                                    onClick={() => setSelectedStock(null)}
                                    className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                                >
                                    Close
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}
        </div>
    );
}
