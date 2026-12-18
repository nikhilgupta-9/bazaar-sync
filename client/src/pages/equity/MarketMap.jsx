// pages/equity/MarketMap.jsx — StockMojo-style Future Heatmap & Market Map with Company Logos
import { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { Link } from "react-router-dom";
import { fetchMarketMap } from "../../services/equityApi";
import { SymbolLogo } from "../../utils/symbolIcons";
import ThemeSelect from "../../components/ThemeSelect";
import { formatPrice } from "../../utils/format";
import { getStockMojoTileColor, computeSquarifiedTreemap } from "../../utils/heatmapLayout";
import {
    FiRefreshCw,
    FiSearch,
    FiTrendingUp,
    FiTrendingDown,
    FiMaximize2,
    FiMinimize2,
    FiLayers,
    FiGrid,
    FiList,
    FiArrowUp,
    FiArrowDown,
    FiPause,
    FiPlay,
    FiZap,
    FiExternalLink,
    FiX,
} from "react-icons/fi";

// StockMojo Future Heatmap Tabs in exact cockpit order
const TABS = [
    { id: "all", label: "All" },
    { id: "price_gainers", label: "Top Gainers" },
    { id: "price_losers", label: "Top Losers" },
    { id: "oi_gainers", label: "OI Gainers" },
    { id: "oi_losers", label: "OI Losers" },
    { id: "long_buildup", label: "Long Buildup" },
    { id: "short_buildup", label: "Short Buildup" },
    { id: "short_covering", label: "Short Covering" },
    { id: "long_unwinding", label: "Long Unwinding" },
    { id: "turnover", label: "Turnover" },
];

export default function MarketMap() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    const [selectedTab, setSelectedTab] = useState("all");
    const [query, setQuery] = useState("");
    const [selectedSector, setSelectedSector] = useState("all");
    const [colorMode, setColorMode] = useState("stockmojo"); // 'stockmojo' | 'pure_rg' | 'buildup'
    const [treemapMode, setTreemapMode] = useState("flat"); // 'flat' (StockMojo Future Heatmap cockpit) | 'grouped'
    const [displayLimit, setDisplayLimit] = useState("all"); // 'all' | 50 | 80 | 120
    const [viewMode, setViewMode] = useState("heatmap"); // 'heatmap' | 'grid' | 'table'
    const [sortKey, setSortKey] = useState("pChange");
    const [sortDir, setSortDir] = useState("desc");
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [autoRefresh, setAutoRefresh] = useState(true);
    const [countdown, setCountdown] = useState(10);

    const [hoveredStock, setHoveredStock] = useState(null);
    const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });
    const [treemapContainerNode, setTreemapContainerNode] = useState(null);
    const treemapContainerRef = useRef(null);
    const [canvasDimensions, setCanvasDimensions] = useState({ width: 1200, height: 640 });
    const [modalStock, setModalStock] = useState(null);
    const [isMobileViewport, setIsMobileViewport] = useState(() =>
        typeof window !== "undefined" ? window.matchMedia("(max-width: 639px)").matches : false
    );

    useEffect(() => {
        if (typeof window === "undefined") return;
        const mq = window.matchMedia("(max-width: 639px)");
        const onChange = (e) => setIsMobileViewport(e.matches);
        setIsMobileViewport(mq.matches);
        mq.addEventListener("change", onChange);
        return () => mq.removeEventListener("change", onChange);
    }, []);

    useEffect(() => {
        if (!modalStock && !isFullscreen) return;
        const onKey = (e) => {
            if (e.key === "Escape") {
                if (modalStock) setModalStock(null);
                else if (isFullscreen) setIsFullscreen(false);
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [modalStock, isFullscreen]);

    useEffect(() => {
        if (!treemapContainerNode) return;
        const ro = new ResizeObserver((entries) => {
            for (const entry of entries) {
                const { width, height } = entry.contentRect;
                if (width > 0 && height > 0) {
                    setCanvasDimensions({
                        width: Math.floor(width),
                        height: Math.floor(height),
                    });
                }
            }
        });
        ro.observe(treemapContainerNode);
        return () => ro.disconnect();
    }, [treemapContainerNode, viewMode, isFullscreen, isMobileViewport]);

    const loadData = useCallback(() => {
        setLoading(true);
        fetchMarketMap()
            .then((res) => {
                setData(res);
                setError(null);
                setCountdown(10);
            })
            .catch((err) => setError(err.message))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    useEffect(() => {
        if (!autoRefresh) return;
        const interval = setInterval(() => {
            setCountdown((prev) => {
                if (prev <= 1) {
                    loadData();
                    return 10;
                }
                return prev - 1;
            });
        }, 1000);
        return () => clearInterval(interval);
    }, [autoRefresh, loadData]);

    const availableSectors = useMemo(() => {
        if (!data?.sectors) return [];
        return data.sectors.map((s) => s.sector);
    }, [data]);

    const filteredStocks = useMemo(() => {
        if (!data?.stocks) return [];
        let list = [...data.stocks];

        if (selectedSector !== "all") {
            list = list.filter((s) => s.sector === selectedSector);
        }

        if (query.trim()) {
            const q = query.toLowerCase().trim();
            list = list.filter(
                (s) =>
                    s.symbol.toLowerCase().includes(q) ||
                    (s.name && s.name.toLowerCase().includes(q)) ||
                    (s.industry && s.industry.toLowerCase().includes(q))
            );
        }

        switch (selectedTab) {
            case "all":
                // First pick top movers if user narrowed displayLimit, then sort signed (+max green -> 0 -> -max red)
                list.sort((a, b) => Math.abs(b.pChange || 0) - Math.abs(a.pChange || 0));
                break;
            case "turnover":
                list.sort((a, b) => (b.turnover || 0) - (a.turnover || 0));
                break;
            case "price_gainers":
                list = list.filter((s) => (s.pChange || 0) >= 0).sort((a, b) => (b.pChange || 0) - (a.pChange || 0));
                break;
            case "price_losers":
                list = list.filter((s) => (s.pChange || 0) < 0).sort((a, b) => (a.pChange || 0) - (b.pChange || 0));
                break;
            case "oi_gainers":
                list = list.filter((s) => (s.oiChangePercent || 0) >= 0).sort((a, b) => (b.oiChangePercent || 0) - (a.oiChangePercent || 0));
                break;
            case "oi_losers":
                list = list.filter((s) => (s.oiChangePercent || 0) < 0).sort((a, b) => (a.oiChangePercent || 0) - (b.oiChangePercent || 0));
                break;
            case "long_buildup":
                list = list.filter((s) => s.sentiment === "long_buildup").sort((a, b) => (b.oiChangePercent || 0) - (a.oiChangePercent || 0));
                break;
            case "short_buildup":
                list = list.filter((s) => s.sentiment === "short_buildup").sort((a, b) => (b.oiChangePercent || 0) - (a.oiChangePercent || 0));
                break;
            case "short_covering":
                list = list.filter((s) => s.sentiment === "short_covering").sort((a, b) => (a.oiChangePercent || 0) - (b.oiChangePercent || 0));
                break;
            case "long_unwinding":
                list = list.filter((s) => s.sentiment === "long_unwinding").sort((a, b) => (a.oiChangePercent || 0) - (b.oiChangePercent || 0));
                break;
            default:
                break;
        }

        if (displayLimit !== "all") {
            const limit = Number(displayLimit);
            if (!isNaN(limit) && limit > 0) {
                list = list.slice(0, limit);
            }
        }

        // Order StockMojo 'All' cleanly from highest profit (deep green) -> neutral -> deepest loss (deep red)
        // so green and red tiles never mix randomly across the canvas.
        if (selectedTab === "all") {
            list.sort((a, b) => (b.pChange || 0) - (a.pChange || 0));
        }

        return list.map((item) => {
            const size =
                selectedTab === "turnover"
                    ? Math.max(1, Math.abs(item.turnover || 0))
                    : selectedTab.includes("oi") ||
                        selectedTab.includes("buildup") ||
                        selectedTab.includes("covering") ||
                        selectedTab.includes("unwinding")
                      ? Math.max(0.55, Math.abs(item.oiChangePercent || 0))
                      : Math.max(0.45, Math.abs(item.pChange || 0));

            const color = getStockMojoTileColor({
                pctChange: item.pChange,
                buildup: item.sentiment,
                tabId: selectedTab,
                colorMode,
            });

            return { ...item, size, color, contrast: "#ffffff" };
        });
    }, [data, selectedSector, query, selectedTab, colorMode, displayLimit]);

    const tableStocks = useMemo(() => {
        const sorted = [...filteredStocks];
        sorted.sort((a, b) => {
            const aVal = a[sortKey];
            const bVal = b[sortKey];
            if (typeof aVal === "string") {
                return sortDir === "asc" ? aVal.localeCompare(bVal || "") : (bVal || "").localeCompare(aVal);
            }
            const numA = Number(aVal) || 0;
            const numB = Number(bVal) || 0;
            return sortDir === "asc" ? numA - numB : numB - numA;
        });
        return sorted;
    }, [filteredStocks, sortKey, sortDir]);

    function handleSort(key) {
        if (sortKey === key) {
            setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
        } else {
            setSortKey(key);
            setSortDir(key === "symbol" ? "asc" : "desc");
        }
    }

    const { treemapGroups, treemapLayout } = useMemo(() => {
        if (!filteredStocks.length) return { treemapGroups: [], treemapLayout: [] };

        const useGrouped = treemapMode === "grouped" && selectedSector === "all" && canvasDimensions.width >= 420;
        if (!useGrouped) {
            return {
                treemapGroups: [],
                treemapLayout: computeSquarifiedTreemap(filteredStocks, canvasDimensions.width, canvasDimensions.height),
            };
        }

        const sectorMetaMap = new Map((data?.sectors || []).map((s) => [s.sector, s]));
        const buckets = new Map();
        for (const stock of filteredStocks) {
            const sec = stock.sector || "Equities";
            if (!buckets.has(sec)) buckets.set(sec, []);
            buckets.get(sec).push(stock);
        }

        const sectorNodes = Array.from(buckets.entries())
            .map(([sector, items]) => {
                const totalSize = items.reduce((sum, it) => sum + (it.size || 1), 0);
                const avgChange =
                    sectorMetaMap.get(sector)?.avgChange ??
                    Number((items.reduce((s, it) => s + (it.pChange || 0), 0) / items.length).toFixed(2));
                return { sector, items, size: totalSize, avgChange };
            })
            .sort((a, b) => b.size - a.size);

        const groupRects = computeSquarifiedTreemap(sectorNodes, canvasDimensions.width, canvasDimensions.height);
        const groups = [];
        const nodes = [];

        for (const g of groupRects) {
            const headerH = g.h >= 44 && g.w >= 64 ? 22 : 0;
            const pad = 2;
            const innerW = Math.max(0, g.w - pad * 2);
            const innerH = Math.max(0, g.h - headerH - pad * 2);

            if (headerH > 0) {
                groups.push({
                    sector: g.sector,
                    avgChange: g.avgChange,
                    x: g.x,
                    y: g.y,
                    w: g.w,
                    h: g.h,
                    headerH,
                });
            }

            const innerNodes = computeSquarifiedTreemap(g.items, innerW, innerH);
            for (const n of innerNodes) {
                nodes.push({
                    ...n,
                    x: g.x + pad + n.x,
                    y: g.y + headerH + pad + n.y,
                });
            }
        }

        return { treemapGroups: groups, treemapLayout: nodes };
    }, [filteredStocks, canvasDimensions, treemapMode, selectedSector, data?.sectors]);

    const handleMouseMove = useCallback((e, stock) => {
        if (!treemapContainerRef.current) return;
        const rect = treemapContainerRef.current.getBoundingClientRect();
        const rawX = e.clientX - rect.left;
        const rawY = e.clientY - rect.top;

        const tooltipW = 270;
        const tooltipH = 160;
        let x = rawX + 14;
        let y = rawY + 14;
        if (x + tooltipW > rect.width) x = rawX - tooltipW - 12;
        if (y + tooltipH > rect.height) y = rawY - tooltipH - 12;

        setTooltipPos({
            x: Math.max(8, Math.min(rect.width - tooltipW - 8, x)),
            y: Math.max(8, Math.min(rect.height - tooltipH - 8, y)),
        });
        setHoveredStock(stock);
    }, []);

    const summary = data?.summary || { totalScanned: 0, advances: 0, declines: 0 };
    const tabCounts = data?.tabCounts || {};

    return (
        <div className="space-y-3 pb-8">
            {/* Compact Header Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                    <h1 className="text-xl font-bold tracking-tight text-fg sm:text-2xl truncate">
                        Future Heatmap
                    </h1>
                    <div className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-micro font-mono tabular-nums font-bold">
                        <span className="inline-flex items-center gap-1 text-up">
                            <FiTrendingUp size={11} />
                            {summary.advances}
                        </span>
                        <span className="text-fg-subtle">/</span>
                        <span className="inline-flex items-center gap-1 text-down">
                            <FiTrendingDown size={11} />
                            {summary.declines}
                        </span>
                    </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                    <div className="inline-flex items-center rounded-xl border border-line bg-surface shadow-xs overflow-hidden">
                        <button
                            type="button"
                            onClick={loadData}
                            disabled={loading}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover disabled:opacity-50 cursor-pointer"
                            title="Refresh live heatmap"
                        >
                            <FiRefreshCw size={12} className={loading ? "animate-spin text-emerald-600" : ""} />
                            <span className="font-mono tabular-nums hidden sm:inline">
                                {autoRefresh ? `${countdown}s` : "Paused"}
                            </span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setAutoRefresh((v) => !v)}
                            aria-label={autoRefresh ? "Pause auto-refresh" : "Resume auto-refresh"}
                            className="border-l border-line px-2 py-1.5 text-fg-muted hover:text-fg hover:bg-surface-hover cursor-pointer"
                        >
                            {autoRefresh ? <FiPause size={12} /> : <FiPlay size={12} />}
                        </button>
                    </div>

                    <div className="flex items-center rounded-xl border border-line bg-surface-raised p-0.5">
                        <button
                            type="button"
                            onClick={() => setViewMode("heatmap")}
                            className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                                viewMode === "heatmap" ? "bg-emerald-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            <FiLayers size={13} />
                            <span className="hidden sm:inline">Heatmap</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode("grid")}
                            className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                                viewMode === "grid" ? "bg-emerald-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            <FiGrid size={13} />
                            <span className="hidden sm:inline">Sectors</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode("table")}
                            className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                                viewMode === "table" ? "bg-emerald-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            <FiList size={13} />
                            <span className="hidden sm:inline">Table</span>
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={() => setIsFullscreen((v) => !v)}
                        aria-label={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
                        className="rounded-xl border border-line bg-surface p-2 text-fg-muted shadow-xs hover:bg-surface-hover hover:text-fg cursor-pointer"
                    >
                        {isFullscreen ? <FiMinimize2 size={14} /> : <FiMaximize2 size={14} />}
                    </button>
                </div>
            </div>

            {/* StockMojo Filter Tabs + Controls */}
            <div className="rounded-xl border border-line bg-surface p-2.5 sm:p-3 shadow-xs space-y-2.5">
                <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 scrollbar-none sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
                    {TABS.map((tab) => {
                        const isActive = selectedTab === tab.id;
                        const count = tabCounts[tab.id];
                        return (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setSelectedTab(tab.id)}
                                className={`inline-flex items-center gap-1.5 shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                                    isActive
                                        ? "bg-emerald-600 text-white shadow-xs"
                                        : "border border-line bg-surface-muted text-fg-muted hover:text-fg hover:bg-surface-hover"
                                }`}
                            >
                                <span>{tab.label}</span>
                                {count != null && (
                                    <span
                                        className={`rounded-full px-1.5 py-0.2 text-micro font-mono tabular-nums font-bold ${
                                            isActive ? "bg-white/20 text-white" : "bg-surface-raised text-fg-subtle"
                                        }`}
                                    >
                                        {count}
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-t border-line pt-2">
                    <div className="relative flex-1 sm:max-w-xs">
                        <FiSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" size={13} />
                        <input
                            type="text"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Search company or symbol…"
                            className="w-full rounded-lg border border-line bg-surface py-1.5 pl-8 pr-3 text-xs text-fg placeholder:text-fg-subtle focus:border-emerald-500 focus:outline-none"
                        />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                        <ThemeSelect
                            value={selectedSector}
                            onChange={(e) => setSelectedSector(e.target.value)}
                            aria-label="Filter by Sector"
                            className="rounded-lg border border-line bg-surface-muted px-2.5 py-1.5 text-xs font-semibold text-fg"
                        >
                            <option value="all">All Sectors</option>
                            {availableSectors.map((sec) => (
                                <option key={sec} value={sec}>
                                    {sec}
                                </option>
                            ))}
                        </ThemeSelect>

                        <ThemeSelect
                            value={colorMode}
                            onChange={(e) => setColorMode(e.target.value)}
                            aria-label="Heatmap Color Metric"
                            className="rounded-lg border border-line bg-surface-muted px-2.5 py-1.5 text-xs font-semibold text-fg"
                        >
                            <option value="stockmojo">StockMojo (Red ↔ Green)</option>
                            <option value="pure_rg">Pure Red ↔ Green</option>
                            <option value="buildup">4-Color Buildup</option>
                        </ThemeSelect>

                        <ThemeSelect
                            value={displayLimit}
                            onChange={(e) => setDisplayLimit(e.target.value)}
                            aria-label="Display Limit"
                            className="rounded-lg border border-line bg-surface-muted px-2.5 py-1.5 text-xs font-semibold text-fg"
                        >
                            <option value="50">Top 50</option>
                            <option value="80">Top 80</option>
                            <option value="120">Top 120</option>
                            <option value="all">All ({summary.totalScanned || 217})</option>
                        </ThemeSelect>

                        {viewMode === "heatmap" && selectedSector === "all" && (
                            <div className="hidden sm:inline-flex items-center rounded-lg border border-line bg-surface-muted p-0.5 text-micro font-semibold">
                                <button
                                    type="button"
                                    onClick={() => setTreemapMode("flat")}
                                    className={`rounded-md px-2 py-1 transition cursor-pointer ${
                                        treemapMode === "flat" ? "bg-surface text-fg shadow-xs" : "text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    Heatmap
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setTreemapMode("grouped")}
                                    className={`rounded-md px-2 py-1 transition cursor-pointer ${
                                        treemapMode === "grouped" ? "bg-surface text-fg shadow-xs" : "text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    By Sector
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {error && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs font-medium text-down">
                    Failed to load market map: {error}
                </div>
            )}

            {/* Main Content */}
            {viewMode === "heatmap" ? (
                <div
                    className={`relative rounded-xl border border-line bg-surface shadow-xs overflow-hidden ${
                        isFullscreen ? "fixed inset-0 z-50 rounded-none p-3 bg-page flex flex-col" : ""
                    }`}
                >
                    {/* Heatmap Legend & Active Breadcrumb */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-muted px-3 py-2 text-label">
                        <div className="flex items-center gap-2 flex-wrap">
                            {selectedSector !== "all" && (
                                <button
                                    type="button"
                                    onClick={() => setSelectedSector("all")}
                                    className="rounded-md bg-emerald-600 px-2 py-0.5 text-micro font-bold text-white hover:bg-emerald-700 cursor-pointer"
                                >
                                    ← All Sectors
                                </button>
                            )}
                            <span className="font-bold text-fg">
                                {selectedSector !== "all"
                                    ? selectedSector
                                    : TABS.find((t) => t.id === selectedTab)?.label || "All"}
                            </span>
                            <span className="text-fg-subtle font-mono tabular-nums">({filteredStocks.length} stocks)</span>
                        </div>

                        <div className="flex items-center gap-2.5 flex-wrap">
                            {colorMode === "buildup" ? (
                                <div className="flex items-center gap-2.5 flex-wrap text-micro font-semibold text-fg-muted">
                                    <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-emerald-700" /> Long Buildup</span>
                                    <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-rose-700" /> Short Buildup</span>
                                    <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-sky-600" /> Short Cover</span>
                                    <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-xs bg-amber-600" /> Long Unwind</span>
                                </div>
                            ) : colorMode === "stockmojo" && selectedTab === "short_covering" ? (
                                <div className="flex items-center gap-1.5 text-micro font-mono tabular-nums font-semibold text-fg-muted">
                                    <span>0%</span>
                                    <span
                                        className="h-2.5 w-24 rounded-full"
                                        style={{ background: "linear-gradient(to right, #58bbec, #0284c7)" }}
                                    />
                                    <span className="text-sky-600 dark:text-sky-400 font-bold">+3%+ Short Cover</span>
                                </div>
                            ) : colorMode === "stockmojo" && selectedTab === "long_unwinding" ? (
                                <div className="flex items-center gap-1.5 text-micro font-mono tabular-nums font-semibold text-fg-muted">
                                    <span>0%</span>
                                    <span
                                        className="h-2.5 w-24 rounded-full"
                                        style={{ background: "linear-gradient(to right, #f0b234, #d97706)" }}
                                    />
                                    <span className="text-amber-600 dark:text-amber-400 font-bold">-2%+ Long Unwind</span>
                                </div>
                            ) : (
                                <div className="flex items-center gap-1.5 text-micro font-mono tabular-nums font-semibold text-fg-muted">
                                    <span className="font-bold text-down">-2.0%+</span>
                                    <span
                                        className="h-2.5 w-28 rounded-full"
                                        style={{
                                            background:
                                                "linear-gradient(to right, #b30015 0%, #e38f93 45%, #707070 50%, #30b95b 55%, #005e2a 100%)",
                                        }}
                                    />
                                    <span className="font-bold text-up">+3.0%+</span>
                                </div>
                            )}
                            {isFullscreen && (
                                <button
                                    type="button"
                                    onClick={() => setIsFullscreen(false)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-fg hover:bg-surface-hover cursor-pointer"
                                >
                                    <FiX size={13} />
                                    <span>Exit</span>
                                </button>
                            )}
                        </div>
                    </div>

                    {isMobileViewport ? (
                        /* Mobile Mosaic Grid (< sm) — single active mount prevents double-fetching 226 logos */
                        <div className="p-2 bg-page">
                            {loading && !data ? (
                                <div className="grid grid-cols-3 gap-1.5">
                                    {Array.from({ length: 18 }, (_, i) => (
                                        <div key={i} className="h-20 rounded-lg bg-surface-raised animate-pulse" />
                                    ))}
                                </div>
                            ) : filteredStocks.length === 0 ? (
                                <div className="py-12 text-center text-xs text-fg-muted">No stocks match the selected filter.</div>
                            ) : (
                                <div className="grid grid-cols-3 gap-1.5">
                                    {filteredStocks.map((st) => (
                                        <button
                                            key={st.symbol}
                                            type="button"
                                            onClick={() => setModalStock(st)}
                                            style={{ backgroundColor: st.color, color: st.contrast }}
                                            className="min-h-[82px] rounded-lg p-2 flex flex-col justify-between text-left transition active:scale-[0.98] cursor-pointer"
                                        >
                                            <div className="flex items-center justify-between gap-1">
                                                <SymbolLogo symbol={st.symbol} size="xs" />
                                                <span className="font-mono tabular-nums text-micro font-bold drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                    {st.pChange >= 0 ? "+" : ""}{st.pChange.toFixed(2)}%
                                                </span>
                                            </div>
                                            <div className="mt-1.5 min-w-0 drop-shadow-[0_1px_1px_rgba(0,0,0,0.28)]">
                                                <div className="text-micro font-bold truncate leading-tight">{st.symbol}</div>
                                                <div className="text-micro font-mono tabular-nums opacity-90 truncate">
                                                    OI {(st.oiChangePercent || 0) >= 0 ? "+" : ""}{(st.oiChangePercent || 0).toFixed(1)}%
                                                </div>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    ) : (
                        /* Desktop/Tablet Squarified Future Heatmap Treemap (sm+) */
                        <div
                            ref={(el) => {
                                treemapContainerRef.current = el;
                                setTreemapContainerNode((prev) => (prev === el ? prev : el));
                            }}
                            onMouseLeave={() => setHoveredStock(null)}
                            className={`relative w-full select-none overflow-hidden bg-page p-1.5 ${
                                isFullscreen ? "flex-1 min-h-[480px]" : "h-[600px] lg:h-[680px]"
                            }`}
                        >
                        {treemapLayout.length > 0 ? (
                            <div className="relative w-full h-full">
                                {/* Optional Sector Group Headers */}
                                {treemapGroups.map((g) => (
                                    <div
                                        key={`group-${g.sector}`}
                                        style={{ left: g.x, top: g.y, width: g.w, height: g.h }}
                                        className="absolute rounded-md border border-line bg-surface-muted/70 overflow-hidden pointer-events-none"
                                    >
                                        <button
                                            type="button"
                                            onClick={() => setSelectedSector(g.sector)}
                                            style={{ height: g.headerH }}
                                            className="pointer-events-auto w-full flex items-center justify-between gap-1 px-1.5 bg-surface-raised border-b border-line text-micro font-bold text-fg hover:bg-surface-hover cursor-pointer text-left"
                                        >
                                            <span className="truncate uppercase tracking-wider">{g.sector}</span>
                                            {g.w >= 115 && (
                                                <span className={`font-mono tabular-nums shrink-0 ${g.avgChange >= 0 ? "text-up" : "text-down"}`}>
                                                    {g.avgChange >= 0 ? "+" : ""}{g.avgChange}%
                                                </span>
                                            )}
                                        </button>
                                    </div>
                                ))}

                                {/* Stock Heatmap Tiles with Company Logos */}
                                {treemapLayout.map((node) => {
                                    const { x, y, w, h, symbol, pChange, oiChangePercent, color, contrast } = node;
                                    const isHovered = hoveredStock?.symbol === symbol;
                                    const showFull = w >= 78 && h >= 72;
                                    const showMedium = !showFull && w >= 46 && h >= 44;
                                    const showLogoOnly = !showFull && !showMedium && w >= 20 && h >= 20;
                                    const showCompactText = !showFull && !showMedium && !showLogoOnly && w >= 28 && h >= 16;

                                    return (
                                        <button
                                            key={symbol}
                                            type="button"
                                            onClick={() => setModalStock(node)}
                                            onMouseMove={(e) => handleMouseMove(e, node)}
                                            style={{
                                                left: x + 1,
                                                top: y + 1,
                                                width: Math.max(0, w - 2),
                                                height: Math.max(0, h - 2),
                                                backgroundColor: color,
                                                color: contrast,
                                            }}
                                            className={`absolute rounded-[3px] flex flex-col items-center justify-center p-1 text-center overflow-hidden transition-all cursor-pointer ${
                                                isHovered ? "z-20 ring-2 ring-white brightness-110 shadow-md" : "z-10"
                                            }`}
                                        >
                                            {showFull && (
                                                <>
                                                    <div className="mb-1 shrink-0 shadow-2xs">
                                                        <SymbolLogo symbol={symbol} size="sm" />
                                                    </div>
                                                    <span className="text-xs font-bold leading-tight truncate max-w-full drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                        {symbol}
                                                    </span>
                                                    <span className="text-micro font-mono tabular-nums font-bold leading-tight drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                        {pChange >= 0 ? "+" : ""}{pChange.toFixed(2)}%
                                                    </span>
                                                    {h >= 102 && (
                                                        <span className="text-micro font-mono tabular-nums opacity-90 leading-tight drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                            OI {(oiChangePercent || 0) >= 0 ? "+" : ""}{(oiChangePercent || 0).toFixed(1)}%
                                                        </span>
                                                    )}
                                                </>
                                            )}

                                            {showMedium && (
                                                <>
                                                    <div className="mb-0.5 shrink-0 shadow-2xs">
                                                        <SymbolLogo symbol={symbol} size="xs" />
                                                    </div>
                                                    {w >= 64 && h >= 60 && (
                                                        <span className="text-micro font-bold leading-none truncate max-w-full drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                            {symbol}
                                                        </span>
                                                    )}
                                                    <span className="text-micro font-mono tabular-nums font-bold leading-tight drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                        {pChange >= 0 ? "+" : ""}{pChange.toFixed(2)}%
                                                    </span>
                                                </>
                                            )}

                                            {showLogoOnly && (
                                                <SymbolLogo symbol={symbol} size="xs" />
                                            )}

                                            {showCompactText && (
                                                <span className="text-micro font-bold leading-none truncate max-w-full drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                    {symbol}
                                                </span>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        ) : (
                            <div className="flex h-full w-full items-center justify-center text-xs text-fg-muted">
                                {loading ? "Loading live future heatmap…" : "No stocks match the selected filter."}
                            </div>
                        )}

                        {/* Hover Tooltip */}
                        {hoveredStock && (
                            <div
                                style={{ left: `${tooltipPos.x}px`, top: `${tooltipPos.y}px` }}
                                className="pointer-events-none absolute z-40 w-64 rounded-xl border border-line bg-surface/95 p-3 shadow-xl backdrop-blur-md text-xs text-fg"
                            >
                                <div className="flex items-start gap-2 border-b border-line pb-2">
                                    <SymbolLogo symbol={hoveredStock.symbol} size="md" />
                                    <div className="min-w-0 flex-1">
                                        <div className="font-bold text-fg truncate">{hoveredStock.symbol}</div>
                                        <div className="text-micro text-fg-subtle truncate">{hoveredStock.sector}</div>
                                    </div>
                                    <span className={`font-mono tabular-nums font-bold ${hoveredStock.pChange >= 0 ? "text-up" : "text-down"}`}>
                                        {hoveredStock.pChange >= 0 ? "+" : ""}{hoveredStock.pChange.toFixed(2)}%
                                    </span>
                                </div>
                                <div className="mt-2 space-y-1 font-mono tabular-nums text-label">
                                    <div className="flex justify-between">
                                        <span className="text-fg-muted font-sans">LTP</span>
                                        <span className="font-bold text-fg">₹{formatPrice(hoveredStock.price)}</span>
                                    </div>
                                    <div className="flex justify-between">
                                        <span className="text-fg-muted font-sans">OI Chg</span>
                                        <span className={hoveredStock.oiChangePercent >= 0 ? "text-up font-semibold" : "text-down font-semibold"}>
                                            {hoveredStock.oiChangePercent >= 0 ? "+" : ""}{(hoveredStock.oiChangePercent || 0).toFixed(2)}%
                                        </span>
                                    </div>
                                    <div className="flex justify-between">
                                        <span className="text-fg-muted font-sans">Turnover</span>
                                        <span className="font-semibold text-fg">₹{(hoveredStock.turnover || 0).toFixed(2)} Cr</span>
                                    </div>
                                </div>
                            </div>
                        )}
                        </div>
                    )}
                </div>
            ) : viewMode === "grid" ? (
                /* Sector Cards Grid View */
                <div className="space-y-3">
                    {data?.sectors?.map((s) => {
                        if (selectedSector !== "all" && s.sector !== selectedSector) return null;
                        const sStocks = s.stocks.filter(
                            (st) =>
                                !query.trim() ||
                                st.symbol.toLowerCase().includes(query.toLowerCase()) ||
                                st.industry.toLowerCase().includes(query.toLowerCase())
                        );
                        if (sStocks.length === 0) return null;

                        return (
                            <div key={s.sector} className="rounded-xl border border-line bg-surface p-3 sm:p-4 shadow-xs">
                                <div className="mb-2.5 flex items-center justify-between border-b border-line pb-2 gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <span className="text-sm font-bold text-fg truncate">{s.sector}</span>
                                        <span
                                            className={`rounded-md px-1.5 py-0.5 text-micro font-bold font-mono tabular-nums shrink-0 ${
                                                s.avgChange >= 0
                                                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400"
                                                    : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400"
                                            }`}
                                        >
                                            {s.avgChange >= 0 ? "+" : ""}{s.avgChange}%
                                        </span>
                                    </div>
                                    <span className="text-micro text-fg-muted shrink-0 font-mono tabular-nums">
                                        {sStocks.length} stocks
                                    </span>
                                </div>

                                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
                                    {sStocks.map((st) => {
                                        const color = getStockMojoTileColor({
                                            pctChange: st.pChange,
                                            buildup: st.sentiment,
                                            tabId: selectedTab,
                                            colorMode,
                                        });
                                        return (
                                            <button
                                                key={st.symbol}
                                                type="button"
                                                onClick={() => setModalStock(st)}
                                                style={{ backgroundColor: color, color: "#ffffff" }}
                                                className="flex flex-col justify-between rounded-lg p-2.5 text-left transition hover:scale-[1.02] cursor-pointer border border-line/30"
                                            >
                                                <div className="flex items-center justify-between gap-1.5">
                                                    <span className="flex items-center gap-1.5 font-bold text-xs min-w-0 truncate">
                                                        <SymbolLogo symbol={st.symbol} size="xs" />
                                                        <span className="truncate">{st.symbol}</span>
                                                    </span>
                                                    <span className="text-micro font-mono tabular-nums font-bold shrink-0">
                                                        {st.pChange >= 0 ? "+" : ""}{st.pChange.toFixed(2)}%
                                                    </span>
                                                </div>
                                                <div className="mt-2 flex items-baseline justify-between text-micro font-mono tabular-nums">
                                                    <span className="font-semibold">₹{formatPrice(st.price)}</span>
                                                    <span className="opacity-80">
                                                        OI {(st.oiChangePercent || 0) >= 0 ? "+" : ""}{(st.oiChangePercent || 0).toFixed(1)}%
                                                    </span>
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : (
                /* Responsive Table View: Mobile Cards + Desktop Table */
                <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
                    {/* Mobile Cards (< sm) */}
                    <div className="sm:hidden p-2.5 space-y-2">
                        {tableStocks.map((st) => (
                            <button
                                key={st.symbol}
                                type="button"
                                onClick={() => setModalStock(st)}
                                className="w-full text-left rounded-xl border border-line bg-surface-muted/40 hover:bg-surface-hover p-3 transition flex items-center justify-between gap-2 cursor-pointer"
                            >
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <SymbolLogo symbol={st.symbol} size="sm" />
                                    <div className="min-w-0">
                                        <div className="text-xs font-bold text-fg truncate">{st.symbol}</div>
                                        <div className="text-micro text-fg-subtle truncate">{st.sector}</div>
                                    </div>
                                </div>
                                <div className="text-right font-mono tabular-nums shrink-0">
                                    <div className="text-xs font-bold text-fg">₹{formatPrice(st.price)}</div>
                                    <div className={`text-micro font-bold ${st.pChange >= 0 ? "text-up" : "text-down"}`}>
                                        {st.pChange >= 0 ? "+" : ""}{(st.pChange || 0).toFixed(2)}%
                                    </div>
                                </div>
                            </button>
                        ))}
                    </div>

                    {/* Desktop Table (sm+) */}
                    <div className="hidden sm:block overflow-x-auto">
                        <table className="w-full min-w-[720px] text-left text-xs">
                            <thead className="border-b border-line bg-surface-muted">
                                <tr>
                                    {[
                                        { key: "symbol", label: "Symbol & Sector", align: "left" },
                                        { key: "price", label: "LTP (₹)", align: "right" },
                                        { key: "pChange", label: "Price Chg %", align: "right" },
                                        { key: "oi", label: "Open Interest", align: "right" },
                                        { key: "oiChangePercent", label: "OI Chg %", align: "right" },
                                        { key: "turnover", label: "Turnover", align: "right" },
                                    ].map((col) => {
                                        const active = sortKey === col.key;
                                        return (
                                            <th key={col.key} scope="col" className="p-0">
                                                <button
                                                    type="button"
                                                    onClick={() => handleSort(col.key)}
                                                    className={`flex w-full items-center gap-1 px-3.5 py-2.5 text-micro font-bold uppercase tracking-wider hover:text-fg transition cursor-pointer ${
                                                        col.align === "right" ? "justify-end" : "justify-start"
                                                    } ${active ? "text-fg" : "text-fg-subtle"}`}
                                                >
                                                    <span>{col.label}</span>
                                                    {active && (sortDir === "asc" ? <FiArrowUp size={11} /> : <FiArrowDown size={11} />)}
                                                </button>
                                            </th>
                                        );
                                    })}
                                    <th scope="col" className="px-3.5 py-2.5 text-right text-micro font-bold uppercase tracking-wider text-fg-subtle">
                                        Buildup
                                    </th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {tableStocks.map((st) => (
                                    <tr key={st.symbol} onClick={() => setModalStock(st)} className="cursor-pointer hover:bg-surface-hover transition">
                                        <td className="px-3.5 py-2.5">
                                            <div className="flex items-center gap-2.5">
                                                <SymbolLogo symbol={st.symbol} size="sm" />
                                                <div className="min-w-0">
                                                    <div className="font-bold text-fg">{st.symbol}</div>
                                                    <div className="text-micro text-fg-subtle truncate max-w-[180px]">{st.sector}</div>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-bold text-fg">
                                            ₹{formatPrice(st.price)}
                                        </td>
                                        <td className={`px-3.5 py-2.5 text-right font-mono tabular-nums font-bold ${st.pChange >= 0 ? "text-up" : "text-down"}`}>
                                            {st.pChange >= 0 ? "+" : ""}{(st.pChange || 0).toFixed(2)}%
                                        </td>
                                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-fg-muted">
                                            {st.oi ? `${(st.oi / 100000).toFixed(2)} L` : "—"}
                                        </td>
                                        <td className={`px-3.5 py-2.5 text-right font-mono tabular-nums font-semibold ${(st.oiChangePercent || 0) >= 0 ? "text-up" : "text-down"}`}>
                                            {(st.oiChangePercent || 0) >= 0 ? "+" : ""}{(st.oiChangePercent || 0).toFixed(2)}%
                                        </td>
                                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-semibold text-fg">
                                            ₹{(st.turnover || 0).toFixed(2)} Cr
                                        </td>
                                        <td className="px-3.5 py-2.5 text-right">
                                            <span className="rounded-md bg-surface-raised px-2 py-0.5 text-micro font-bold uppercase tracking-wider text-fg-muted">
                                                {st.sentiment?.replace("_", " ")}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Clicked Stock Detail Modal */}
            {modalStock && (
                <div
                    className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 backdrop-blur-xs"
                    onClick={() => setModalStock(null)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="marketmap-modal-title"
                        onClick={(e) => e.stopPropagation()}
                        className="w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border-t sm:border border-line bg-surface p-5 shadow-2xl space-y-4"
                    >
                        <div className="flex items-start justify-between border-b border-line pb-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                                <SymbolLogo symbol={modalStock.symbol} size="lg" />
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <h3 id="marketmap-modal-title" className="text-lg font-bold text-fg">
                                            {modalStock.symbol}
                                        </h3>
                                        <span className="rounded-md bg-surface-raised px-2 py-0.5 text-micro font-bold uppercase tracking-wider text-fg-muted">
                                            {modalStock.sentiment?.replace("_", " ")}
                                        </span>
                                    </div>
                                    <p className="text-xs text-fg-muted truncate">
                                        {modalStock.name} • {modalStock.sector}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setModalStock(null)}
                                aria-label="Close modal"
                                className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer"
                            >
                                <FiX size={18} />
                            </button>
                        </div>

                        <div className="grid grid-cols-3 gap-2.5">
                            <div className="rounded-xl border border-line bg-surface-muted p-2.5">
                                <span className="text-micro font-bold uppercase tracking-wider text-fg-subtle">LTP</span>
                                <div className="mt-1 text-sm font-bold text-fg font-mono tabular-nums">
                                    ₹{formatPrice(modalStock.price)}
                                </div>
                                <div className={`text-micro font-semibold font-mono tabular-nums ${modalStock.pChange >= 0 ? "text-up" : "text-down"}`}>
                                    {modalStock.pChange >= 0 ? "+" : ""}{modalStock.pChange.toFixed(2)}%
                                </div>
                            </div>

                            <div className="rounded-xl border border-line bg-surface-muted p-2.5">
                                <span className="text-micro font-bold uppercase tracking-wider text-fg-subtle">OI</span>
                                <div className="mt-1 text-sm font-bold text-fg font-mono tabular-nums">
                                    {modalStock.oi ? `${(modalStock.oi / 100000).toFixed(1)} L` : "—"}
                                </div>
                                <div className={`text-micro font-semibold font-mono tabular-nums ${modalStock.oiChangePercent >= 0 ? "text-up" : "text-down"}`}>
                                    {modalStock.oiChangePercent >= 0 ? "+" : ""}{(modalStock.oiChangePercent || 0).toFixed(2)}%
                                </div>
                            </div>

                            <div className="rounded-xl border border-line bg-surface-muted p-2.5">
                                <span className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Turnover</span>
                                <div className="mt-1 text-sm font-bold text-fg font-mono tabular-nums">
                                    ₹{(modalStock.turnover || 0).toFixed(1)} Cr
                                </div>
                                <div className="text-micro text-fg-muted font-mono tabular-nums">
                                    {modalStock.volume ? `${(modalStock.volume / 100000).toFixed(1)} L` : "—"}
                                </div>
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-line">
                            <a
                                href={`/equity-data/chart/${encodeURIComponent(modalStock.symbol)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition"
                            >
                                <span>AI Chart</span>
                                <FiExternalLink size={12} />
                            </a>
                            <Link
                                to="/paper-trade"
                                onClick={() => setModalStock(null)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600 hover:text-white transition"
                            >
                                <FiZap size={12} />
                                <span>Paper Trade</span>
                            </Link>
                            <button
                                type="button"
                                onClick={() => setModalStock(null)}
                                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
