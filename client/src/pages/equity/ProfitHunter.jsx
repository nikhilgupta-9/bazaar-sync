import { useEffect, useState, useMemo, useCallback } from "react";
// pages/equity/ProfitHunter.jsx — Profit Hunter (25 Sectors matching Sector Performance)
// Minimal sector scanner on Day (PDH/PDL), Week (PWH/PWL) & Month (PMH/PML) levels.
// Clicking any sector loads its constituent stocks list; clicking "AI Chart" opens the chart in a new tab.
import { Link } from "react-router-dom";
import { fetchProfitHunter, fetchProfitHunterSectorStocks } from "../../services/equityApi";
import { formatPrice } from "../../utils/format";
import ThemeSelect from "../../components/ThemeSelect";
import {
    FiRefreshCw,
    FiSearch,
    FiArrowUp,
    FiArrowDown,
    FiArrowUpRight,
    FiArrowDownRight,
    FiDownload,
    FiList,
    FiGrid,
    FiX,
    FiExternalLink,
    FiColumns,
    FiCheck,
    FiPlus,
    FiTarget,
    FiChevronRight,
} from "react-icons/fi";

function Bone({ className = "" }) {
    return <div className={`animate-pulse rounded-md bg-surface-raised ${className}`} />;
}

export default function ProfitHunter() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    const [horizonScope, setHorizonScope] = useState("day"); // 'day' | 'week' | 'month'
    const [statusTab, setStatusTab] = useState("all"); // 'all' | 'above' | 'near' | 'below' | 'inside'
    const [categoryFilter, setCategoryFilter] = useState("all");
    const [query, setQuery] = useState("");
    const [sortKey, setSortKey] = useState("activeDistHigh");
    const [sortDir, setSortDir] = useState("asc");
    const [viewMode, setViewMode] = useState(() =>
        typeof window !== "undefined" && window.innerWidth < 640 ? "grid" : "table"
    );

    const [compareIds, setCompareIds] = useState([]);

    // Active sector drilldown -> shows constituent stocks for the clicked sector
    const [selectedSector, setSelectedSector] = useState(null);
    const [sectorStocksMap, setSectorStocksMap] = useState({});
    const [stocksLoading, setStocksLoading] = useState(false);
    const [stocksError, setStocksError] = useState(null);
    const [stockStatusFilter, setStockStatusFilter] = useState("all");
    const [stockQuery, setStockQuery] = useState("");

    useEffect(() => {
        if (!selectedSector) return;
        const onKey = (e) => {
            if (e.key === "Escape") setSelectedSector(null);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [selectedSector]);

    const loadData = useCallback(() => {
        setLoading(true);
        setError(null);
        fetchProfitHunter()
            .then((res) => setData(res))
            .catch((err) => setError(err.message || "Failed to load Profit Hunter sector scanner"))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    const openSectorStocks = useCallback(
        (sector) => {
            setSelectedSector(sector);
            setStockStatusFilter("all");
            setStockQuery("");
            setStocksError(null);
            if (sectorStocksMap[sector.id]) return;

            setStocksLoading(true);
            fetchProfitHunterSectorStocks(sector.id)
                .then((res) => {
                    setSectorStocksMap((prev) => ({
                        ...prev,
                        [sector.id]: res?.stocks || [],
                    }));
                })
                .catch((err) => setStocksError(err.message || "Failed to load sector stocks"))
                .finally(() => setStocksLoading(false));
        },
        [sectorStocksMap]
    );

    const enriched = useMemo(() => {
        const list = data?.sectors || [];
        return list.map((s) => {
            const activeHigh = horizonScope === "week" ? s.pwh : horizonScope === "month" ? s.pmh : s.pdh;
            const activeLow = horizonScope === "week" ? s.pwl : horizonScope === "month" ? s.pml : s.pdl;
            const activeDistHigh = horizonScope === "week" ? s.distFromPwh : horizonScope === "month" ? s.distFromPmh : s.distFromPdh;
            const activeDistLow = horizonScope === "week" ? s.distFromPwl : horizonScope === "month" ? s.distFromPml : s.distFromPdl;
            const activeCrossHigh = horizonScope === "week" ? s.crossedAbovePwh : horizonScope === "month" ? s.crossedAbovePmh : s.crossedAbovePdh;
            const activeCrossLow = horizonScope === "week" ? s.crossedBelowPwl : horizonScope === "month" ? s.crossedBelowPml : s.crossedBelowPdl;

            const isNear =
                !activeCrossHigh &&
                !activeCrossLow &&
                ((activeDistHigh >= 0 && activeDistHigh <= 1.0) || (activeDistLow >= 0 && activeDistLow <= 1.0));
            return {
                ...s,
                activeHigh,
                activeLow,
                activeDistHigh,
                activeDistLow,
                activeCrossHigh,
                activeCrossLow,
                isNear,
            };
        });
    }, [data, horizonScope]);

    const categories = useMemo(() => {
        const counts = {};
        for (const s of enriched) {
            counts[s.category] = (counts[s.category] || 0) + 1;
        }
        return Object.entries(counts).sort((a, b) => b[1] - a[1]);
    }, [enriched]);

    const summaryStats = useMemo(() => {
        const total = enriched.length;
        const above = enriched.filter((s) => s.activeCrossHigh).length;
        const below = enriched.filter((s) => s.activeCrossLow).length;
        const near = enriched.filter((s) => s.isNear).length;
        const inside = enriched.filter((s) => !s.activeCrossHigh && !s.activeCrossLow).length;
        return { total, above, below, near, inside };
    }, [enriched]);

    const filtered = useMemo(() => {
        return enriched.filter((s) => {
            if (statusTab === "above" && !s.activeCrossHigh) return false;
            if (statusTab === "below" && !s.activeCrossLow) return false;
            if (statusTab === "near" && !s.isNear) return false;
            if (statusTab === "inside" && (s.activeCrossHigh || s.activeCrossLow)) return false;
            if (categoryFilter !== "all" && s.category !== categoryFilter) return false;
            if (query.trim()) {
                const q = query.trim().toLowerCase();
                if (
                    !s.label.toLowerCase().includes(q) &&
                    !s.shortName.toLowerCase().includes(q) &&
                    !s.category.toLowerCase().includes(q)
                ) {
                    return false;
                }
            }
            return true;
        });
    }, [enriched, statusTab, categoryFilter, query]);

    const sorted = useMemo(() => {
        const list = [...filtered];
        list.sort((a, b) => {
            const av = a[sortKey];
            const bv = b[sortKey];
            if (typeof av === "string") {
                return sortDir === "asc" ? av.localeCompare(bv || "") : (bv || "").localeCompare(av);
            }
            return sortDir === "asc" ? (Number(av) || 0) - (Number(bv) || 0) : (Number(bv) || 0) - (Number(av) || 0);
        });
        return list;
    }, [filtered, sortKey, sortDir]);

    const compareRows = useMemo(() => {
        if (!compareIds.length) return [];
        const byId = new Map(enriched.map((s) => [s.id, s]));
        return compareIds.map((id) => byId.get(id)).filter(Boolean);
    }, [compareIds, enriched]);

    const toggleCompare = (id, e) => {
        if (e) e.stopPropagation();
        setCompareIds((prev) => {
            if (prev.includes(id)) return prev.filter((x) => x !== id);
            if (prev.length >= 4) return [...prev.slice(1), id];
            return [...prev, id];
        });
    };

    const handleSort = (key) => {
        if (sortKey === key) {
            setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
        } else {
            setSortKey(key);
            setSortDir(key === "pChange" || key === "price" ? "desc" : "asc");
        }
    };

    const levelHighCode = horizonScope === "week" ? "PWH" : horizonScope === "month" ? "PMH" : "PDH";
    const levelLowCode = horizonScope === "week" ? "PWL" : horizonScope === "month" ? "PML" : "PDL";

    const sectorModalStocks = useMemo(() => {
        if (!selectedSector) return [];
        const raw = sectorStocksMap[selectedSector.id] || [];
        return raw
            .map((st) => {
                const activeHigh = horizonScope === "week" ? st.pwh : horizonScope === "month" ? st.pmh : st.pdh;
                const activeLow = horizonScope === "week" ? st.pwl : horizonScope === "month" ? st.pml : st.pdl;
                const activeDistHigh =
                    horizonScope === "week" ? st.distFromPwh : horizonScope === "month" ? st.distFromPmh : st.distFromPdh;
                const activeDistLow =
                    horizonScope === "week" ? st.distFromPwl : horizonScope === "month" ? st.distFromPml : st.distFromPdl;
                const activeCrossHigh =
                    horizonScope === "week" ? st.crossedAbovePwh : horizonScope === "month" ? st.crossedAbovePmh : st.crossedAbovePdh;
                const activeCrossLow =
                    horizonScope === "week" ? st.crossedBelowPwl : horizonScope === "month" ? st.crossedBelowPml : st.crossedBelowPdl;
                const isNear =
                    !activeCrossHigh &&
                    !activeCrossLow &&
                    ((activeDistHigh >= 0 && activeDistHigh <= 1.0) || (activeDistLow >= 0 && activeDistLow <= 1.0));
                return {
                    ...st,
                    activeHigh,
                    activeLow,
                    activeDistHigh,
                    activeDistLow,
                    activeCrossHigh,
                    activeCrossLow,
                    isNear,
                };
            })
            .filter((st) => {
                if (stockStatusFilter === "above" && !st.activeCrossHigh) return false;
                if (stockStatusFilter === "below" && !st.activeCrossLow) return false;
                if (stockStatusFilter === "near" && !st.isNear) return false;
                if (stockQuery.trim() && !st.symbol.toLowerCase().includes(stockQuery.trim().toLowerCase())) return false;
                return true;
            })
            .sort((a, b) => (a.activeDistHigh || 0) - (b.activeDistHigh || 0));
    }, [selectedSector, sectorStocksMap, horizonScope, stockStatusFilter, stockQuery]);

    function exportCsv() {
        if (!sorted.length) return;
        const headers = ["Sector", "Category", "LTP", "Chg %", levelHighCode, levelLowCode, `Dist ${levelHighCode} %`, `Dist ${levelLowCode} %`];
        const rowsCsv = sorted.map((s) => [
            `"${s.label}"`,
            `"${s.category}"`,
            s.price,
            s.pChange,
            s.activeHigh,
            s.activeLow,
            s.activeDistHigh,
            s.activeDistLow,
        ]);
        const uri = "data:text/csv;charset=utf-8," + [headers.join(","), ...rowsCsv.map((r) => r.join(","))].join("\n");
        const a = document.createElement("a");
        a.href = encodeURI(uri);
        a.download = `profit_hunter_25_sectors_${horizonScope}_${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    }

    const renderSortBtn = (key, label, align = "left") => {
        const active = sortKey === key;
        return (
            <button
                type="button"
                onClick={() => handleSort(key)}
                className={`flex w-full items-center gap-1 px-3 py-2.5 text-micro font-bold uppercase tracking-wider hover:text-fg transition cursor-pointer select-none ${
                    align === "right" ? "justify-end" : align === "center" ? "justify-center" : "justify-start"
                } ${active ? "text-fg" : "text-fg-subtle"}`}
            >
                <span>{label}</span>
                {active && (sortDir === "asc" ? <FiArrowUp size={11} /> : <FiArrowDown size={11} />)}
            </button>
        );
    };

    const activeFiltersCount = (statusTab !== "all" ? 1 : 0) + (categoryFilter !== "all" ? 1 : 0) + (query.trim() ? 1 : 0);

    return (
        <div className="space-y-3 pb-10">
            {/* Minimal Hero Header (Sector Perf / PDH / PDL links removed) */}
            <header className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2 min-w-0">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                        <FiTarget size={16} />
                    </span>
                    <h1 className="text-xl font-bold tracking-tight text-fg sm:text-2xl truncate">
                        Profit Hunter (Sector)
                    </h1>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <div className="inline-flex rounded-lg border border-line bg-surface-muted p-0.5">
                        <button
                            type="button"
                            onClick={() => setViewMode("table")}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold cursor-pointer ${
                                viewMode === "table" ? "bg-surface text-fg shadow-xs" : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            <FiList size={13} />
                            <span className="hidden sm:inline">Table</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode("grid")}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold cursor-pointer ${
                                viewMode === "grid" ? "bg-surface text-fg shadow-xs" : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            <FiGrid size={13} />
                            <span className="hidden sm:inline">Cards</span>
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={exportCsv}
                        disabled={loading || !sorted.length}
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover disabled:opacity-40 cursor-pointer"
                        title="Export CSV"
                    >
                        <FiDownload size={13} />
                        <span className="hidden sm:inline">CSV</span>
                    </button>

                    <button
                        type="button"
                        onClick={loadData}
                        disabled={loading}
                        aria-label="Refresh Profit Hunter sectors"
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover disabled:opacity-50 cursor-pointer"
                    >
                        <FiRefreshCw size={13} className={loading ? "animate-spin text-emerald-600" : ""} />
                        <span className="hidden sm:inline">Refresh</span>
                    </button>
                </div>
            </header>

            {/* Compact Filter Bar (Skeleton while loading, horizontally scrollable on mobile) */}
            <div className="rounded-xl border border-line bg-surface p-2.5 sm:p-3 shadow-xs space-y-2">
                {loading && !data ? (
                    <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2" aria-busy="true">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <Bone className="h-8 w-44 rounded-lg" />
                            <Bone className="h-8 w-16 rounded-lg" />
                            <Bone className="h-8 w-24 rounded-lg" />
                            <Bone className="h-8 w-20 rounded-lg" />
                            <Bone className="h-8 w-24 rounded-lg" />
                        </div>
                        <div className="flex items-center gap-1.5">
                            <Bone className="h-8 flex-1 sm:w-44 sm:flex-none rounded-lg" />
                            <Bone className="h-8 w-32 rounded-lg" />
                        </div>
                    </div>
                ) : (
                <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2">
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
                            { id: "above", label: `Above ${levelHighCode}`, count: summaryStats.above, tone: "text-up" },
                            { id: "near", label: "Near ≤1%", count: summaryStats.near, tone: "text-amber-600 dark:text-amber-400" },
                            { id: "below", label: `Below ${levelLowCode}`, count: summaryStats.below, tone: "text-down" },
                            { id: "inside", label: "Inside", count: summaryStats.inside },
                        ].map((t) => {
                            const active = statusTab === t.id;
                            return (
                                <button
                                    key={t.id}
                                    type="button"
                                    onClick={() => setStatusTab(t.id)}
                                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                                        active
                                            ? "bg-emerald-600 text-white shadow-xs"
                                            : "border border-line bg-surface-muted text-fg-muted hover:bg-surface-hover hover:text-fg"
                                    }`}
                                >
                                    <span>{t.label}</span>
                                    <span className={`rounded-full px-1.5 py-0.2 text-micro font-mono tabular-nums font-bold ${active ? "bg-white/20 text-white" : `bg-surface ${t.tone || "text-fg"}`}`}>
                                        {t.count}
                                    </span>
                                </button>
                            );
                        })}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                        <div className="relative flex-1 min-w-[140px] sm:w-44 sm:flex-none">
                            <FiSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" size={13} />
                            <input
                                type="text"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Search sector…"
                                className="w-full rounded-lg border border-line bg-surface-muted py-1.5 pl-8 pr-6 text-xs text-fg placeholder-fg-subtle focus:border-emerald-500 focus:outline-hidden"
                            />
                            {query && (
                                <button
                                    type="button"
                                    onClick={() => setQuery("")}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-fg-subtle hover:text-fg cursor-pointer"
                                >
                                    ✕
                                </button>
                            )}
                        </div>

                        <ThemeSelect
                            aria-label="Filter by Sector Category"
                            value={categoryFilter}
                            onChange={(e) => setCategoryFilter(e.target.value)}
                            className="rounded-lg border border-line bg-surface-muted px-2.5 py-1.5 text-xs font-medium text-fg max-w-[180px]"
                        >
                            <option value="all">All Categories</option>
                            {categories.map(([cat, cnt]) => (
                                <option key={cat} value={cat}>
                                    {cat} ({cnt})
                                </option>
                            ))}
                        </ThemeSelect>

                        {activeFiltersCount > 0 && (
                            <button
                                type="button"
                                onClick={() => {
                                    setStatusTab("all");
                                    setCategoryFilter("all");
                                    setQuery("");
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-raised px-2 py-1.5 text-xs font-medium text-fg-muted hover:text-fg cursor-pointer"
                            >
                                <FiX size={12} />
                                Reset
                            </button>
                        )}
                    </div>
                </div>
                )}
            </div>

            {error && !loading && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 p-4 text-xs text-down">
                    Couldn't load Profit Hunter sector data: {error}
                </div>
            )}

            {/* Side-by-Side Sector Compare Strip */}
            {compareRows.length > 0 && (
                <section aria-label="Compare selected sectors" className="rounded-xl border border-line bg-surface p-3 sm:p-3.5 shadow-xs space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <FiColumns size={14} className="text-emerald-600 dark:text-emerald-400" />
                            <h2 className="text-xs sm:text-sm font-bold text-fg">
                                Compare ({compareRows.length}/4)
                            </h2>
                        </div>
                        <button
                            type="button"
                            onClick={() => setCompareIds([])}
                            className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted px-2 py-1 text-micro font-semibold text-fg-muted hover:text-fg cursor-pointer"
                        >
                            <FiX size={11} /> Clear
                        </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                        {compareRows.map((item) => {
                            const isPos = item.pChange >= 0;
                            return (
                                <div key={item.id} className="rounded-lg border border-line bg-surface-muted/60 p-2.5 space-y-1.5 text-xs font-mono tabular-nums">
                                    <div className="flex items-center justify-between gap-2 border-b border-line pb-1.5">
                                        <button
                                            type="button"
                                            onClick={() => openSectorStocks(item)}
                                            className="font-sans font-bold text-fg hover:text-emerald-600 truncate cursor-pointer"
                                        >
                                            {item.label}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={(e) => toggleCompare(item.id, e)}
                                            aria-label={`Remove ${item.label}`}
                                            className="rounded p-0.5 text-fg-muted hover:text-fg cursor-pointer"
                                        >
                                            <FiX size={12} />
                                        </button>
                                    </div>
                                    <div className="flex items-baseline justify-between">
                                        <span className="text-sm font-bold text-fg">₹{formatPrice(item.price)}</span>
                                        <span className={`font-semibold ${isPos ? "text-up" : "text-down"}`}>
                                            {isPos ? "+" : ""}{item.pChange}%
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-1 text-micro">
                                        <div>
                                            <span className="text-fg-subtle block">{levelHighCode}</span>
                                            <strong className="text-up">₹{formatPrice(item.activeHigh)}</strong>
                                        </div>
                                        <div className="text-right">
                                            <span className="text-fg-subtle block">{levelLowCode}</span>
                                            <strong className="text-down">₹{formatPrice(item.activeLow)}</strong>
                                        </div>
                                    </div>
                                    <div className="flex items-center justify-between text-micro text-fg-muted pt-1 border-t border-line">
                                        <button
                                            type="button"
                                            onClick={() => openSectorStocks(item)}
                                            className="font-sans font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                                        >
                                            Stocks ({item.constituents?.total || 0}) →
                                        </button>
                                        <a
                                            href={`/equity-data/sector-rotation/chart/${encodeURIComponent(item.id)}?label=${encodeURIComponent(item.label || item.id)}&from=profit-hunter`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-0.5 text-blue-600 dark:text-blue-400 font-semibold hover:underline"
                                        >
                                            <span>AI Chart</span>
                                            <FiExternalLink size={10} />
                                        </a>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </section>
            )}

            {/* Table vs Cards View (Clean: NO Day Range, NO Session & Time, NO SMC button) */}
            {viewMode === "table" ? (
                <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
                    <div tabIndex={0} role="region" aria-label="Profit Hunter 25 Sector Breakdown" className="overflow-x-auto">
                        <table className="w-full min-w-[680px] text-left text-xs">
                            <thead className="border-b border-line bg-surface-muted">
                                <tr>
                                    <th scope="col" className="sticky left-0 z-10 bg-surface-muted p-0">{renderSortBtn("label", "Sector", "left")}</th>
                                    <th scope="col" className="p-0">{renderSortBtn("price", "LTP", "right")}</th>
                                    <th scope="col" className="p-0">{renderSortBtn("pChange", "Chg %", "right")}</th>
                                    <th scope="col" className="p-0">{renderSortBtn("activeHigh", `${levelHighCode} / ${levelLowCode}`, "right")}</th>
                                    <th scope="col" className="p-0">{renderSortBtn("activeDistHigh", `Dist. ${levelHighCode}`, "right")}</th>
                                    <th scope="col" className="px-3 py-2.5 text-right text-micro font-bold uppercase tracking-wider text-fg-subtle whitespace-nowrap">
                                        Status &amp; AI Chart
                                    </th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {loading && !enriched.length ? (
                                    Array.from({ length: 8 }, (_, i) => (
                                        <tr key={i} aria-busy="true">
                                            <td className="sticky left-0 z-10 bg-surface px-3 py-3">
                                                <div className="flex items-center gap-2">
                                                    <Bone className="h-5 w-5 rounded-full shrink-0" />
                                                    <div className="space-y-1.5">
                                                        <Bone className="h-3.5 w-32" />
                                                        <Bone className="h-2.5 w-20" />
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-3 py-3"><Bone className="ml-auto h-3.5 w-16" /></td>
                                            <td className="px-3 py-3"><Bone className="ml-auto h-3.5 w-14" /></td>
                                            <td className="px-3 py-3">
                                                <div className="space-y-1">
                                                    <Bone className="ml-auto h-3.5 w-16" />
                                                    <Bone className="ml-auto h-2.5 w-14" />
                                                </div>
                                            </td>
                                            <td className="px-3 py-3"><Bone className="ml-auto h-3.5 w-12" /></td>
                                            <td className="px-3 py-3">
                                                <div className="flex items-center justify-end gap-1.5">
                                                    <Bone className="h-5 w-16 rounded-md" />
                                                    <Bone className="h-5 w-16 rounded-md" />
                                                    <Bone className="h-5 w-6 rounded-md" />
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                ) : sorted.length === 0 ? (
                                    <tr>
                                        <td colSpan={6} className="px-4 py-10 text-center text-fg-muted">
                                            No matching sectors found.
                                        </td>
                                    </tr>
                                ) : (
                                    sorted.map((s, idx) => {
                                        const isPos = s.pChange >= 0;
                                        const isSelected = selectedSector?.id === s.id;
                                        const isCompared = compareIds.includes(s.id);
                                        return (
                                            <tr
                                                key={s.id}
                                                onClick={() => openSectorStocks(s)}
                                                className={`group cursor-pointer hover:bg-surface-hover transition ${
                                                    isSelected ? "bg-emerald-500/[0.06]" : ""
                                                }`}
                                            >
                                                <td className={`sticky left-0 z-10 px-3 py-2.5 transition ${
                                                    isSelected
                                                        ? "bg-emerald-50/90 dark:bg-emerald-950/60"
                                                        : "bg-surface group-hover:bg-surface-hover"
                                                }`}>
                                                    <div className="flex items-center gap-2">
                                                        <span className="hidden sm:flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-raised text-micro font-bold text-fg-muted font-mono tabular-nums">
                                                            {idx + 1}
                                                        </span>
                                                        <div className="min-w-0">
                                                            <div className="font-bold text-fg flex items-center gap-1.5 flex-wrap group-hover:text-emerald-600 dark:group-hover:text-emerald-400">
                                                                <span>{s.label}</span>
                                                                <span className="rounded bg-surface-muted border border-line px-1.5 py-0.2 text-micro font-mono tabular-nums font-medium text-fg-muted">
                                                                    {s.constituents?.total || 0} stocks
                                                                </span>
                                                            </div>
                                                            <div className="text-micro text-fg-subtle">{s.category}</div>
                                                        </div>
                                                    </div>
                                                </td>

                                                <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-fg">
                                                    ₹{formatPrice(s.price)}
                                                </td>

                                                <td className={`px-3 py-2.5 text-right font-mono tabular-nums font-semibold ${isPos ? "text-up" : "text-down"}`}>
                                                    <span className="inline-flex items-center gap-0.5 justify-end">
                                                        {isPos ? <FiArrowUpRight size={12} /> : <FiArrowDownRight size={12} />}
                                                        {isPos ? "+" : ""}{s.pChange}%
                                                    </span>
                                                </td>

                                                <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                                                    <div className="font-semibold text-fg">₹{formatPrice(s.activeHigh)}</div>
                                                    <div className="text-micro text-fg-subtle">L: ₹{formatPrice(s.activeLow)}</div>
                                                </td>

                                                <td className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold ${s.activeCrossHigh ? "text-up" : s.activeCrossLow ? "text-down" : "text-fg-muted"}`}>
                                                    {s.activeDistHigh < 0 ? `+${Math.abs(s.activeDistHigh)}%` : `${s.activeDistHigh}%`}
                                                </td>

                                                <td className="px-3 py-2.5 text-right">
                                                    <div className="inline-flex items-center gap-1.5">
                                                        {s.activeCrossHigh ? (
                                                            <span className="rounded-md bg-emerald-600 px-2 py-0.5 text-micro font-bold text-white whitespace-nowrap">
                                                                ★ Above {levelHighCode}
                                                            </span>
                                                        ) : s.activeCrossLow ? (
                                                            <span className="rounded-md bg-rose-600 px-2 py-0.5 text-micro font-bold text-white whitespace-nowrap">
                                                                ★ Below {levelLowCode}
                                                            </span>
                                                        ) : s.isNear ? (
                                                            <span className="rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 px-2 py-0.5 text-micro font-bold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                                                                Near ≤1%
                                                            </span>
                                                        ) : (
                                                            <span className="text-micro text-fg-subtle whitespace-nowrap">Inside</span>
                                                        )}

                                                        <a
                                                            href={`/equity-data/sector-rotation/chart/${encodeURIComponent(s.id)}?label=${encodeURIComponent(s.label || s.id)}&from=profit-hunter`}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            onClick={(e) => e.stopPropagation()}
                                                            aria-label={`Open ${s.label} AI Chart in new tab`}
                                                            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-micro font-semibold border border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition whitespace-nowrap"
                                                        >
                                                            <span>AI Chart</span>
                                                            <FiExternalLink size={10} />
                                                        </a>

                                                        <button
                                                            type="button"
                                                            onClick={(e) => toggleCompare(s.id, e)}
                                                            aria-pressed={isCompared}
                                                            title="Compare sector"
                                                            className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-micro font-semibold border cursor-pointer ${
                                                                isCompared ? "bg-emerald-600 text-white border-emerald-600" : "bg-surface-muted text-fg-muted border-line hover:text-fg"
                                                            }`}
                                                        >
                                                            {isCompared ? <FiCheck size={10} /> : <FiPlus size={10} />}
                                                        </button>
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
            ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {loading && !enriched.length
                        ? Array.from({ length: 6 }, (_, i) => (
                              <div key={i} className="rounded-xl border border-line bg-surface p-3.5 space-y-2.5" aria-busy="true">
                                  <div className="flex items-start justify-between gap-2">
                                      <div className="space-y-1.5 flex-1">
                                          <Bone className="h-4 w-3/4" />
                                          <Bone className="h-2.5 w-1/2" />
                                      </div>
                                      <div className="space-y-1.5 text-right">
                                          <Bone className="ml-auto h-4 w-16" />
                                          <Bone className="ml-auto h-3 w-12" />
                                      </div>
                                  </div>
                                  <div className="grid grid-cols-3 gap-2 rounded-lg border border-line bg-surface-muted p-2">
                                      <Bone className="h-7 w-full" />
                                      <Bone className="h-7 w-full" />
                                      <Bone className="h-7 w-full" />
                                  </div>
                                  <div className="flex items-center justify-between">
                                      <Bone className="h-5 w-20 rounded-md" />
                                      <Bone className="h-5 w-16 rounded-md" />
                                  </div>
                              </div>
                          ))
                        : sorted.map((s) => {
                              const isPos = s.pChange >= 0;
                              const isCompared = compareIds.includes(s.id);
                              return (
                                  <div
                                      key={s.id}
                                      onClick={() => openSectorStocks(s)}
                                      className="rounded-xl border border-line bg-surface p-3.5 shadow-xs hover:border-emerald-500/50 transition cursor-pointer space-y-2.5"
                                  >
                                      <div className="flex items-start justify-between gap-2">
                                          <div className="min-w-0">
                                              <div className="text-sm font-bold text-fg truncate flex items-center gap-1">
                                                  <span className="truncate">{s.label}</span>
                                                  <FiChevronRight size={14} className="text-fg-muted shrink-0" />
                                              </div>
                                              <div className="text-micro text-fg-muted">
                                                  {s.category} · {s.constituents?.total || 0} stocks
                                              </div>
                                          </div>
                                          <div className="text-right font-mono tabular-nums shrink-0">
                                              <div className="text-sm font-bold text-fg">₹{formatPrice(s.price)}</div>
                                              <div className={`text-label font-semibold ${isPos ? "text-up" : "text-down"}`}>
                                                  {isPos ? "+" : ""}{s.pChange}%
                                              </div>
                                          </div>
                                      </div>

                                      <div className="grid grid-cols-3 gap-2 rounded-lg border border-line bg-surface-muted p-2 text-label font-mono tabular-nums">
                                          <div>
                                              <span className="text-micro font-sans font-bold text-fg-subtle block">{levelHighCode}</span>
                                              <span className="font-semibold text-fg">₹{formatPrice(s.activeHigh)}</span>
                                          </div>
                                          <div>
                                              <span className="text-micro font-sans font-bold text-fg-subtle block">{levelLowCode}</span>
                                              <span className="font-semibold text-fg">₹{formatPrice(s.activeLow)}</span>
                                          </div>
                                          <div className="text-right">
                                              <span className="text-micro font-sans font-bold text-fg-subtle block">Dist {levelHighCode}</span>
                                              <span className={`font-bold ${s.activeCrossHigh ? "text-up" : s.activeCrossLow ? "text-down" : "text-fg"}`}>
                                                  {s.activeDistHigh < 0 ? `+${Math.abs(s.activeDistHigh)}%` : `${s.activeDistHigh}%`}
                                              </span>
                                          </div>
                                      </div>

                                      <div className="flex items-center justify-between gap-2 pt-0.5">
                                          {s.activeCrossHigh ? (
                                              <span className="rounded-md bg-emerald-600 px-2 py-0.5 text-micro font-bold text-white">★ Above {levelHighCode}</span>
                                          ) : s.activeCrossLow ? (
                                              <span className="rounded-md bg-rose-600 px-2 py-0.5 text-micro font-bold text-white">★ Below {levelLowCode}</span>
                                          ) : s.isNear ? (
                                              <span className="rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 px-2 py-0.5 text-micro font-bold text-amber-700 dark:text-amber-300">Near ≤1%</span>
                                          ) : (
                                              <span className="text-label text-fg-subtle">Inside</span>
                                          )}

                                          <div className="flex items-center gap-1.5">
                                              <a
                                                  href={`/equity-data/sector-rotation/chart/${encodeURIComponent(s.id)}?label=${encodeURIComponent(s.label || s.id)}&from=profit-hunter`}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  onClick={(e) => e.stopPropagation()}
                                                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-micro font-semibold border border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition"
                                              >
                                                  <span>AI Chart</span>
                                                  <FiExternalLink size={10} />
                                              </a>
                                              <button
                                                  type="button"
                                                  onClick={(e) => toggleCompare(s.id, e)}
                                                  className={`inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 text-micro font-semibold border cursor-pointer ${
                                                      isCompared ? "bg-emerald-600 text-white border-emerald-600" : "bg-surface-muted text-fg-muted border-line"
                                                  }`}
                                              >
                                                  {isCompared ? <FiCheck size={10} /> : <FiPlus size={10} />}
                                              </button>
                                          </div>
                                      </div>
                                  </div>
                              );
                          })}
                </div>
            )}

            {/* Sector Constituent Stocks Drawer / Modal (Mobile Responsive) */}
            {selectedSector && (
                <div
                    className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 backdrop-blur-xs"
                    onClick={() => setSelectedSector(null)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label={`${selectedSector.label} constituent stocks`}
                        onClick={(e) => e.stopPropagation()}
                        className="w-full sm:max-w-3xl max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border-t sm:border border-line bg-surface shadow-2xl overflow-hidden"
                    >
                        {/* Modal Header */}
                        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5">
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h2 className="text-base sm:text-lg font-bold text-fg truncate">
                                        {selectedSector.label} Stocks
                                    </h2>
                                    <span className="rounded-md border border-line bg-surface-muted px-2 py-0.5 text-micro font-mono tabular-nums font-bold text-fg">
                                        ₹{formatPrice(selectedSector.price)}
                                        <span className={`ml-1.5 ${selectedSector.pChange >= 0 ? "text-up" : "text-down"}`}>
                                            {selectedSector.pChange >= 0 ? "+" : ""}{selectedSector.pChange}%
                                        </span>
                                    </span>
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-2 text-micro font-mono tabular-nums text-fg-muted">
                                    <span>{selectedSector.category}</span>
                                    <span>·</span>
                                    <span className="text-up">{levelHighCode}: ₹{formatPrice(selectedSector.activeHigh)}</span>
                                    <span>·</span>
                                    <span className="text-down">{levelLowCode}: ₹{formatPrice(selectedSector.activeLow)}</span>
                                </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                                <a
                                    href={`/equity-data/sector-rotation/chart/${encodeURIComponent(selectedSector.id)}?label=${encodeURIComponent(selectedSector.label || selectedSector.id)}&from=profit-hunter`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition"
                                >
                                    <span>AI Chart</span>
                                    <FiExternalLink size={12} />
                                </a>
                                <button
                                    type="button"
                                    onClick={() => setSelectedSector(null)}
                                    aria-label="Close sector stocks drawer"
                                    className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer"
                                >
                                    <FiX size={18} />
                                </button>
                            </div>
                        </div>

                        {/* Inner Filters */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-muted/50 px-4 py-2.5 sm:px-5">
                            <div className="flex flex-wrap items-center gap-1">
                                {[
                                    { id: "all", label: "All" },
                                    { id: "above", label: `Above ${levelHighCode}` },
                                    { id: "near", label: "Near ≤1%" },
                                    { id: "below", label: `Below ${levelLowCode}` },
                                ].map((f) => (
                                    <button
                                        key={f.id}
                                        type="button"
                                        onClick={() => setStockStatusFilter(f.id)}
                                        className={`rounded-md px-2 py-1 text-micro font-semibold cursor-pointer transition ${
                                            stockStatusFilter === f.id
                                                ? "bg-emerald-600 text-white"
                                                : "bg-surface border border-line text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        {f.label}
                                    </button>
                                ))}
                            </div>

                            <div className="relative w-full sm:w-44">
                                <FiSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" size={12} />
                                <input
                                    type="text"
                                    value={stockQuery}
                                    onChange={(e) => setStockQuery(e.target.value)}
                                    placeholder="Filter stock…"
                                    className="w-full rounded-md border border-line bg-surface py-1 pl-7 pr-2 text-xs text-fg placeholder-fg-subtle focus:border-emerald-500 focus:outline-hidden"
                                />
                            </div>
                        </div>

                        {/* Stock List Body */}
                        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5">
                            {stocksLoading && !sectorStocksMap[selectedSector.id] ? (
                                <div className="space-y-2">
                                    {Array.from({ length: 6 }, (_, i) => (
                                        <div key={i} className="h-11 rounded-lg bg-surface-raised animate-pulse" />
                                    ))}
                                </div>
                            ) : stocksError ? (
                                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-down">
                                    {stocksError}
                                </div>
                            ) : sectorModalStocks.length === 0 ? (
                                <div className="py-10 text-center text-xs text-fg-muted">
                                    No matching stocks in {selectedSector.label}.
                                </div>
                            ) : (
                                <>
                                    {/* Mobile Cards (< sm) */}
                                    <div className="space-y-2 sm:hidden">
                                        {sectorModalStocks.map((st) => {
                                            const isPos = st.pChange >= 0;
                                            return (
                                                <div key={st.symbol} className="rounded-xl border border-line bg-surface-muted/40 p-3 space-y-2">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="text-sm font-bold text-fg">{st.symbol}</span>
                                                        <div className="text-right font-mono tabular-nums">
                                                            <span className="text-sm font-bold text-fg">₹{formatPrice(st.price)}</span>
                                                            <span className={`ml-2 text-xs font-semibold ${isPos ? "text-up" : "text-down"}`}>
                                                                {isPos ? "+" : ""}{st.pChange}%
                                                            </span>
                                                        </div>
                                                    </div>

                                                    <div className="grid grid-cols-3 gap-2 text-micro font-mono tabular-nums rounded-lg bg-surface p-2 border border-line">
                                                        <div>
                                                            <span className="text-fg-subtle block">{levelHighCode}</span>
                                                            <span className="font-semibold text-fg">₹{formatPrice(st.activeHigh)}</span>
                                                        </div>
                                                        <div>
                                                            <span className="text-fg-subtle block">{levelLowCode}</span>
                                                            <span className="font-semibold text-fg">₹{formatPrice(st.activeLow)}</span>
                                                        </div>
                                                        <div className="text-right">
                                                            <span className="text-fg-subtle block">Dist {levelHighCode}</span>
                                                            <span className={`font-bold ${st.activeCrossHigh ? "text-up" : st.activeCrossLow ? "text-down" : "text-fg"}`}>
                                                                {st.activeDistHigh < 0 ? `+${Math.abs(st.activeDistHigh)}%` : `${st.activeDistHigh}%`}
                                                            </span>
                                                        </div>
                                                    </div>

                                                    <div className="flex items-center justify-between gap-2">
                                                        {st.activeCrossHigh ? (
                                                            <span className="rounded bg-emerald-600 px-2 py-0.5 text-micro font-bold text-white">★ Above {levelHighCode}</span>
                                                        ) : st.activeCrossLow ? (
                                                            <span className="rounded bg-rose-600 px-2 py-0.5 text-micro font-bold text-white">★ Below {levelLowCode}</span>
                                                        ) : st.isNear ? (
                                                            <span className="rounded bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 px-2 py-0.5 text-micro font-bold text-amber-700 dark:text-amber-300">Near ≤1%</span>
                                                        ) : (
                                                            <span className="text-micro text-fg-subtle">Inside</span>
                                                        )}

                                                        <a
                                                            href={`/equity-data/sector-rotation/chart/${encodeURIComponent(st.symbol)}?label=${encodeURIComponent(st.symbol)}&from=profit-hunter`}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-micro font-semibold text-white hover:bg-blue-700"
                                                        >
                                                            <span>AI Chart</span>
                                                            <FiExternalLink size={10} />
                                                        </a>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>

                                    {/* Desktop Table (sm+) */}
                                    <div className="hidden sm:block overflow-x-auto rounded-xl border border-line">
                                        <table className="w-full text-left text-xs">
                                            <thead className="border-b border-line bg-surface-muted text-micro font-bold uppercase tracking-wider text-fg-subtle">
                                                <tr>
                                                    <th scope="col" className="px-3 py-2">Stock</th>
                                                    <th scope="col" className="px-3 py-2 text-right">LTP</th>
                                                    <th scope="col" className="px-3 py-2 text-right">Chg %</th>
                                                    <th scope="col" className="px-3 py-2 text-right">{levelHighCode} / {levelLowCode}</th>
                                                    <th scope="col" className="px-3 py-2 text-right">Dist. {levelHighCode}</th>
                                                    <th scope="col" className="px-3 py-2 text-right">Status &amp; AI Chart</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-line">
                                                {sectorModalStocks.map((st) => {
                                                    const isPos = st.pChange >= 0;
                                                    return (
                                                        <tr key={st.symbol} className="hover:bg-surface-hover transition">
                                                            <td className="px-3 py-2 font-bold text-fg">{st.symbol}</td>
                                                            <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-fg">
                                                                ₹{formatPrice(st.price)}
                                                            </td>
                                                            <td className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${isPos ? "text-up" : "text-down"}`}>
                                                                {isPos ? "+" : ""}{st.pChange}%
                                                            </td>
                                                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                                                                <span className="font-semibold text-fg">₹{formatPrice(st.activeHigh)}</span>
                                                                <span className="block text-micro text-fg-subtle">L: ₹{formatPrice(st.activeLow)}</span>
                                                            </td>
                                                            <td className={`px-3 py-2 text-right font-mono tabular-nums font-bold ${st.activeCrossHigh ? "text-up" : st.activeCrossLow ? "text-down" : "text-fg-muted"}`}>
                                                                {st.activeDistHigh < 0 ? `+${Math.abs(st.activeDistHigh)}%` : `${st.activeDistHigh}%`}
                                                            </td>
                                                            <td className="px-3 py-2 text-right">
                                                                <div className="inline-flex items-center gap-2">
                                                                    {st.activeCrossHigh ? (
                                                                        <span className="rounded bg-emerald-600 px-2 py-0.5 text-micro font-bold text-white">★ Above {levelHighCode}</span>
                                                                    ) : st.activeCrossLow ? (
                                                                        <span className="rounded bg-rose-600 px-2 py-0.5 text-micro font-bold text-white">★ Below {levelLowCode}</span>
                                                                    ) : st.isNear ? (
                                                                        <span className="rounded bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 px-2 py-0.5 text-micro font-bold text-amber-700 dark:text-amber-300">Near ≤1%</span>
                                                                    ) : (
                                                                        <span className="text-micro text-fg-subtle">Inside</span>
                                                                    )}
                                                                    <a
                                                                        href={`/equity-data/sector-rotation/chart/${encodeURIComponent(st.symbol)}?label=${encodeURIComponent(st.symbol)}&from=profit-hunter`}
                                                                        target="_blank"
                                                                        rel="noopener noreferrer"
                                                                        className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-micro font-semibold border border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition whitespace-nowrap"
                                                                    >
                                                                        <span>AI Chart</span>
                                                                        <FiExternalLink size={10} />
                                                                    </a>
                                                                </div>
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
                    </div>
                </div>
            )}
        </div>
    );
}
