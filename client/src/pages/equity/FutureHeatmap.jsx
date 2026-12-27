// pages/equity/FutureHeatmap.jsx — Real NSE F&O Futures Heatmap with Company Logos & OI Buildup
import { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { Link } from "react-router-dom";
import { fetchFutureHeatmap } from "../../services/equityApi";
import { SymbolLogo } from "../../utils/symbolIcons";
import ThemeSelect from "../../components/ThemeSelect";
import { formatPrice } from "../../utils/format";
import {
    HEATMAP_TABS,
    BUILDUP_LABELS,
    getStockMojoTileColor,
    computeSquarifiedTreemap,
} from "../../utils/heatmapLayout";
import {
    FiRefreshCw,
    FiSearch,
    FiTrendingUp,
    FiTrendingDown,
    FiMaximize2,
    FiMinimize2,
    FiLayers,
    FiList,
    FiArrowUp,
    FiArrowDown,
    FiPause,
    FiPlay,
    FiZap,
    FiExternalLink,
    FiX,
} from "react-icons/fi";

const BUILDUP_BADGE_TONE = {
    long_buildup: "border-emerald-500/30 bg-emerald-500/10 text-up",
    short_buildup: "border-rose-500/30 bg-rose-500/10 text-down",
    short_covering: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400",
    long_unwinding: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
    neutral: "border-line bg-surface-raised text-fg-muted",
};

function formatOiCompact(val) {
    const n = Number(val) || 0;
    if (Math.abs(n) >= 1e7) return `${(n / 1e7).toFixed(2)} Cr`;
    if (Math.abs(n) >= 1e5) return `${(n / 1e5).toFixed(2)} L`;
    return n.toLocaleString("en-IN");
}

function formatExpiryLabel(iso) {
    if (!iso) return "";
    const d = new Date(`${iso}T00:00:00`);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "2-digit" });
}

export default function FutureHeatmap() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    const [selectedExpiry, setSelectedExpiry] = useState("");
    const [selectedTab, setSelectedTab] = useState("all");
    const [query, setQuery] = useState("");
    const [selectedSector, setSelectedSector] = useState("all");
    const [colorMode, setColorMode] = useState("stockmojo"); // 'stockmojo' | 'pure_rg' | 'buildup'
    const [treemapMode, setTreemapMode] = useState("flat"); // 'flat' | 'grouped'
    const [displayLimit, setDisplayLimit] = useState("all");
    const [viewMode, setViewMode] = useState("heatmap"); // 'heatmap' | 'table'
    const [sortKey, setSortKey] = useState("priceChangePercent");
    const [sortDir, setSortDir] = useState("desc");
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [autoRefresh, setAutoRefresh] = useState(true);
    const [countdown, setCountdown] = useState(15);

    const [hoveredRow, setHoveredRow] = useState(null);
    const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });
    const [modalRow, setModalRow] = useState(null);
    const [treemapNode, setTreemapNode] = useState(null);
    const treemapRef = useRef(null);
    const [canvasDimensions, setCanvasDimensions] = useState({ width: 1200, height: 640 });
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
        if (!modalRow && !isFullscreen) return;
        const onKey = (e) => {
            if (e.key === "Escape") {
                if (modalRow) setModalRow(null);
                else if (isFullscreen) setIsFullscreen(false);
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [modalRow, isFullscreen]);

    useEffect(() => {
        if (!treemapNode) return;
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
        ro.observe(treemapNode);
        return () => ro.disconnect();
    }, [treemapNode, viewMode, isFullscreen, isMobileViewport]);

    const loadData = useCallback(
        (expOverride = selectedExpiry) => {
            setLoading(true);
            fetchFutureHeatmap(expOverride)
                .then((res) => {
                    setData(res);
                    if (!expOverride && res?.expiry) {
                        setSelectedExpiry(res.expiry);
                    }
                    setError(null);
                    setCountdown(15);
                })
                .catch((err) => setError(err.message || "Failed to load futures heatmap"))
                .finally(() => setLoading(false));
        },
        [selectedExpiry]
    );

    useEffect(() => {
        loadData(selectedExpiry);
    }, [selectedExpiry, loadData]);

    useEffect(() => {
        if (!autoRefresh) return;
        const interval = setInterval(() => {
            setCountdown((prev) => {
                if (prev <= 1) {
                    loadData(selectedExpiry);
                    return 15;
                }
                return prev - 1;
            });
        }, 1000);
        return () => clearInterval(interval);
    }, [autoRefresh, loadData, selectedExpiry]);

    const rawRows = useMemo(() => data?.results || [], [data]);
    const availableExpiries = useMemo(() => data?.availableExpiries || [], [data]);
    const availableSectors = useMemo(() => {
        const set = new Set(rawRows.map((r) => r.sector || "Equities"));
        return Array.from(set).sort();
    }, [rawRows]);

    const filteredRows = useMemo(() => {
        let list = [...rawRows];

        if (selectedSector !== "all") {
            list = list.filter((r) => r.sector === selectedSector);
        }

        if (query.trim()) {
            const q = query.toLowerCase().trim();
            list = list.filter(
                (r) =>
                    r.symbol.toLowerCase().includes(q) ||
                    (r.tradingSymbol && r.tradingSymbol.toLowerCase().includes(q)) ||
                    (r.name && r.name.toLowerCase().includes(q))
            );
        }

        switch (selectedTab) {
            case "all":
                list.sort((a, b) => Math.abs(b.priceChangePercent || 0) - Math.abs(a.priceChangePercent || 0));
                break;
            case "turnover":
                list.sort((a, b) => (b.turnover || 0) - (a.turnover || 0));
                break;
            case "top_gainers":
                list = list
                    .filter((r) => (r.priceChangePercent || 0) >= 0)
                    .sort((a, b) => (b.priceChangePercent || 0) - (a.priceChangePercent || 0));
                break;
            case "top_losers":
                list = list
                    .filter((r) => (r.priceChangePercent || 0) < 0)
                    .sort((a, b) => (a.priceChangePercent || 0) - (b.priceChangePercent || 0));
                break;
            case "oi_gainers":
                list = list
                    .filter((r) => (r.oiChangePercent || 0) >= 0)
                    .sort((a, b) => (b.oiChangePercent || 0) - (a.oiChangePercent || 0));
                break;
            case "oi_losers":
                list = list
                    .filter((r) => (r.oiChangePercent || 0) < 0)
                    .sort((a, b) => (a.oiChangePercent || 0) - (b.oiChangePercent || 0));
                break;
            case "long_buildup":
                list = list
                    .filter((r) => r.buildup === "long_buildup")
                    .sort((a, b) => (b.oiChangePercent || 0) - (a.oiChangePercent || 0));
                break;
            case "short_buildup":
                list = list
                    .filter((r) => r.buildup === "short_buildup")
                    .sort((a, b) => (b.oiChangePercent || 0) - (a.oiChangePercent || 0));
                break;
            case "short_covering":
                list = list
                    .filter((r) => r.buildup === "short_covering")
                    .sort((a, b) => (a.oiChangePercent || 0) - (b.oiChangePercent || 0));
                break;
            case "long_unwinding":
                list = list
                    .filter((r) => r.buildup === "long_unwinding")
                    .sort((a, b) => (a.oiChangePercent || 0) - (b.oiChangePercent || 0));
                break;
            default:
                break;
        }

        if (displayLimit !== "all") {
            const limit = Number(displayLimit);
            if (!Number.isNaN(limit) && limit > 0) {
                list = list.slice(0, limit);
            }
        }

        // Strict green -> neutral -> red ordering on 'all' view
        if (selectedTab === "all") {
            list.sort((a, b) => (b.priceChangePercent || 0) - (a.priceChangePercent || 0));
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
                      : Math.max(0.45, Math.abs(item.priceChangePercent || 0));

            const color = getStockMojoTileColor({
                pctChange: item.priceChangePercent,
                buildup: item.buildup,
                tabId: selectedTab,
                colorMode,
            });

            return { ...item, size, color, contrast: "#ffffff" };
        });
    }, [rawRows, selectedSector, query, selectedTab, colorMode, displayLimit]);

    const tableRows = useMemo(() => {
        const sorted = [...filteredRows];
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
    }, [filteredRows, sortKey, sortDir]);

    function handleSort(key) {
        if (sortKey === key) {
            setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
        } else {
            setSortKey(key);
            setSortDir(key === "symbol" ? "asc" : "desc");
        }
    }

    const { treemapGroups, treemapLayout } = useMemo(() => {
        if (!filteredRows.length) return { treemapGroups: [], treemapLayout: [] };

        const useGrouped = treemapMode === "grouped" && selectedSector === "all" && canvasDimensions.width >= 420;
        if (!useGrouped) {
            return {
                treemapGroups: [],
                treemapLayout: computeSquarifiedTreemap(filteredRows, canvasDimensions.width, canvasDimensions.height),
            };
        }

        const sectorAvgMap = new Map((data?.sectors || []).map((s) => [s.sector, s.avgChange]));
        const buckets = new Map();
        for (const row of filteredRows) {
            const sec = row.sector || "Equities";
            if (!buckets.has(sec)) buckets.set(sec, []);
            buckets.get(sec).push(row);
        }

        const sectorNodes = Array.from(buckets.entries())
            .map(([sector, items]) => {
                const totalSize = items.reduce((sum, it) => sum + (it.size || 1), 0);
                const avgChange =
                    sectorAvgMap.get(sector) ??
                    Number((items.reduce((s, it) => s + (it.priceChangePercent || 0), 0) / items.length).toFixed(2));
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
                groups.push({ sector: g.sector, avgChange: g.avgChange, x: g.x, y: g.y, w: g.w, h: g.h, headerH });
            }

            const innerNodes = computeSquarifiedTreemap(g.items, innerW, innerH);
            for (const n of innerNodes) {
                nodes.push({ ...n, x: g.x + pad + n.x, y: g.y + headerH + pad + n.y });
            }
        }

        return { treemapGroups: groups, treemapLayout: nodes };
    }, [filteredRows, canvasDimensions, treemapMode, selectedSector, data?.sectors]);

    const handleMouseMove = useCallback((e, row) => {
        if (!treemapRef.current) return;
        const rect = treemapRef.current.getBoundingClientRect();
        const rawX = e.clientX - rect.left;
        const rawY = e.clientY - rect.top;

        const tooltipW = 270;
        const tooltipH = 175;
        let x = rawX + 14;
        let y = rawY + 14;
        if (x + tooltipW > rect.width) x = rawX - tooltipW - 12;
        if (y + tooltipH > rect.height) y = rawY - tooltipH - 12;

        setTooltipPos({
            x: Math.max(8, Math.min(rect.width - tooltipW - 8, x)),
            y: Math.max(8, Math.min(rect.height - tooltipH - 8, y)),
        });
        setHoveredRow(row);
    }, []);

    const summary = data?.summary || { totalContracts: rawRows.length, advances: 0, declines: 0 };
    const tabCounts = data?.tabCounts || {};

    return (
        <div className="w-full space-y-3 px-2 py-3 sm:px-4 sm:py-4 pb-8">
            {/* Compact Futures Header */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <h1 className="text-2xl font-semibold tracking-tight text-fg sm:text-3xl truncate">
                        NSE Futures Heatmap
                    </h1>
                    <div className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-micro font-mono tabular-nums font-semibold">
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
                    {data?.tradeDate && (
                        <span className="rounded-lg border border-line bg-surface-muted px-2 py-1 text-micro font-mono tabular-nums font-semibold text-fg-muted">
                            {data.tradeDate}
                        </span>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {availableExpiries.length > 0 && (
                        <ThemeSelect
                            value={selectedExpiry || data?.expiry || ""}
                            onChange={(e) => setSelectedExpiry(e.target.value)}
                            aria-label="Futures Expiry"
                            className="rounded-xl border border-line bg-surface px-2.5 py-1.5 text-xs font-mono tabular-nums font-semibold text-fg shadow-xs"
                        >
                            {availableExpiries.map((exp) => (
                                <option key={exp} value={exp}>
                                    Exp: {formatExpiryLabel(exp)}
                                </option>
                            ))}
                        </ThemeSelect>
                    )}

                    <div className="inline-flex items-center rounded-xl border border-line bg-surface shadow-xs overflow-hidden">
                        <button
                            type="button"
                            onClick={() => loadData(selectedExpiry)}
                            disabled={loading}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover disabled:opacity-50 cursor-pointer"
                            title="Refresh futures quotes"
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

            {/* Filter Tabs & Controls */}
            <div className="rounded-xl border border-line bg-surface p-2.5 sm:p-3 shadow-xs space-y-2.5">
                <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 scrollbar-none sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
                    {HEATMAP_TABS.map((tab) => {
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
                                        className={`rounded-full px-1.5 py-0.5 text-micro font-mono tabular-nums font-semibold ${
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
                            placeholder="Search futures contract or symbol…"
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
                            <option value="stockmojo">Red ↔ Green</option>
                            <option value="pure_rg">Pure Red ↔ Green</option>
                            <option value="buildup">4-Color Buildup</option>
                        </ThemeSelect>

                        <ThemeSelect
                            value={displayLimit}
                            onChange={(e) => setDisplayLimit(e.target.value)}
                            aria-label="Display Limit"
                            className="rounded-lg border border-line bg-surface-muted px-2.5 py-1.5 text-xs font-semibold text-fg"
                        >
                            <option value="all">All ({summary.totalContracts || rawRows.length || 218})</option>
                            <option value="50">Top 50</option>
                            <option value="80">Top 80</option>
                            <option value="120">Top 120</option>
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
                    Failed to load futures heatmap: {error}
                </div>
            )}

            {/* Main View */}
            {viewMode === "heatmap" ? (
                <div
                    className={`relative rounded-xl border border-line bg-surface shadow-xs overflow-hidden ${
                        isFullscreen ? "fixed inset-0 z-50 rounded-none p-3 bg-page flex flex-col" : ""
                    }`}
                >
                    {/* Legend & Active Label */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-muted px-3 py-2 text-label">
                        <div className="flex items-center gap-2 flex-wrap">
                            {selectedSector !== "all" && (
                                <button
                                    type="button"
                                    onClick={() => setSelectedSector("all")}
                                    className="rounded-md bg-emerald-600 px-2 py-0.5 text-micro font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                                >
                                    ← All Sectors
                                </button>
                            )}
                            <span className="font-semibold text-fg">
                                {selectedSector !== "all"
                                    ? selectedSector
                                    : HEATMAP_TABS.find((t) => t.id === selectedTab)?.label || "All"}
                            </span>
                            <span className="text-fg-subtle font-mono tabular-nums">({filteredRows.length} contracts)</span>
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
                                    <span className="text-sky-600 dark:text-sky-400 font-semibold">+3%+ Short Cover</span>
                                </div>
                            ) : colorMode === "stockmojo" && selectedTab === "long_unwinding" ? (
                                <div className="flex items-center gap-1.5 text-micro font-mono tabular-nums font-semibold text-fg-muted">
                                    <span>0%</span>
                                    <span
                                        className="h-2.5 w-24 rounded-full"
                                        style={{ background: "linear-gradient(to right, #f0b234, #d97706)" }}
                                    />
                                    <span className="text-amber-600 dark:text-amber-400 font-semibold">-2%+ Long Unwind</span>
                                </div>
                            ) : (
                                <div className="flex items-center gap-1.5 text-micro font-mono tabular-nums font-semibold text-fg-muted">
                                    <span className="font-semibold text-down">-2.0%+</span>
                                    <span
                                        className="h-2.5 w-28 rounded-full"
                                        style={{
                                            background:
                                                "linear-gradient(to right, #b30015 0%, #e38f93 45%, #707070 50%, #30b95b 55%, #005e2a 100%)",
                                        }}
                                    />
                                    <span className="font-semibold text-up">+3.0%+</span>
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
                        <div className="p-2 bg-page">
                            {loading && !data ? (
                                <div className="grid grid-cols-3 gap-1.5">
                                    {Array.from({ length: 18 }, (_, i) => (
                                        <div key={i} className="h-20 rounded-lg bg-surface-raised animate-pulse" />
                                    ))}
                                </div>
                            ) : filteredRows.length === 0 ? (
                                <div className="py-12 text-center text-xs text-fg-muted">No futures contracts match the selected filter.</div>
                            ) : (
                                <div className="grid grid-cols-3 gap-1.5">
                                    {filteredRows.map((row) => (
                                        <button
                                            key={row.symbol}
                                            type="button"
                                            onClick={() => setModalRow(row)}
                                            style={{ backgroundColor: row.color, color: row.contrast }}
                                            className="min-h-[84px] rounded-lg p-2 flex flex-col justify-between text-left transition active:scale-[0.98] cursor-pointer"
                                        >
                                            <div className="flex items-center justify-between gap-1">
                                                <SymbolLogo symbol={row.symbol} size="xs" />
                                                <span className="font-mono tabular-nums text-micro font-semibold drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                    {row.priceChangePercent >= 0 ? "+" : ""}{row.priceChangePercent.toFixed(2)}%
                                                </span>
                                            </div>
                                            <div className="mt-1.5 min-w-0 drop-shadow-[0_1px_1px_rgba(0,0,0,0.28)]">
                                                <div className="text-micro font-semibold truncate leading-tight">{row.symbol}</div>
                                                <div className="text-micro font-mono tabular-nums opacity-90 truncate">
                                                    OI {row.oiChangePercent >= 0 ? "+" : ""}{row.oiChangePercent.toFixed(1)}%
                                                </div>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    ) : (
                        <div
                            ref={(el) => {
                                treemapRef.current = el;
                                setTreemapNode((prev) => (prev === el ? prev : el));
                            }}
                            onMouseLeave={() => setHoveredRow(null)}
                            className={`relative w-full select-none overflow-hidden bg-page p-1.5 ${
                                isFullscreen ? "flex-1 min-h-[480px]" : "h-[600px] lg:h-[78vh] xl:h-[85vh] 2xl:h-[88vh]"
                            }`}
                        >
                            {treemapLayout.length > 0 ? (
                                <div className="relative w-full h-full">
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
                                                className="pointer-events-auto w-full flex items-center justify-between gap-1 px-1.5 bg-surface-raised border-b border-line text-micro font-semibold text-fg hover:bg-surface-hover cursor-pointer text-left"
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

                                    {treemapLayout.map((node) => {
                                        const { x, y, w, h, symbol, priceChangePercent, oiChangePercent, color, contrast } = node;
                                        const isHovered = hoveredRow?.symbol === symbol;
                                        const showFull = w >= 78 && h >= 72;
                                        const showMedium = !showFull && w >= 46 && h >= 44;
                                        const showLogoOnly = !showFull && !showMedium && w >= 20 && h >= 20;
                                        const showCompactText = !showFull && !showMedium && !showLogoOnly && w >= 28 && h >= 16;

                                        return (
                                            <button
                                                key={symbol}
                                                type="button"
                                                onClick={() => setModalRow(node)}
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
                                                        <span className="text-base font-medium leading-tight truncate max-w-full drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                            {symbol}
                                                        </span>
                                                        <span className="text-sm font-mono tabular-nums font-medium leading-tight drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                            {priceChangePercent >= 0 ? "+" : ""}{priceChangePercent.toFixed(2)}%
                                                        </span>
                                                        {h >= 102 && (
                                                            <span className="text-label font-mono tabular-nums opacity-90 leading-tight drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                                OI {oiChangePercent >= 0 ? "+" : ""}{oiChangePercent.toFixed(1)}%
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
                                                            <span className="text-xs font-medium leading-none truncate max-w-full drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                                {symbol}
                                                            </span>
                                                        )}
                                                        <span className="text-xs font-mono tabular-nums font-medium leading-tight drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                            {priceChangePercent >= 0 ? "+" : ""}{priceChangePercent.toFixed(2)}%
                                                        </span>
                                                    </>
                                                )}

                                                {showLogoOnly && <SymbolLogo symbol={symbol} size="xs" />}

                                                {showCompactText && (
                                                    <span className="text-label font-medium leading-none truncate max-w-full drop-shadow-[0_1px_1px_rgba(0,0,0,0.3)]">
                                                        {symbol}
                                                    </span>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="flex h-full w-full items-center justify-center text-xs text-fg-muted">
                                    {loading ? "Loading NSE futures contracts…" : "No futures contracts match the selected filter."}
                                </div>
                            )}

                            {/* Hover Tooltip */}
                            {hoveredRow && (
                                <div
                                    style={{ left: `${tooltipPos.x}px`, top: `${tooltipPos.y}px` }}
                                    className="pointer-events-none absolute z-40 w-64 rounded-xl border border-line bg-surface/95 p-3 shadow-xl backdrop-blur-md text-xs text-fg"
                                >
                                    <div className="flex items-start gap-2 border-b border-line pb-2">
                                        <SymbolLogo symbol={hoveredRow.symbol} size="md" />
                                        <div className="min-w-0 flex-1">
                                            <div className="font-semibold text-fg truncate">{hoveredRow.tradingSymbol || hoveredRow.symbol}</div>
                                            <div className="text-micro text-fg-subtle truncate">{hoveredRow.sector}</div>
                                        </div>
                                        <span className={`font-mono tabular-nums font-semibold ${hoveredRow.priceChangePercent >= 0 ? "text-up" : "text-down"}`}>
                                            {hoveredRow.priceChangePercent >= 0 ? "+" : ""}{hoveredRow.priceChangePercent.toFixed(2)}%
                                        </span>
                                    </div>
                                    <div className="mt-2 space-y-1 font-mono tabular-nums text-label">
                                        <div className="flex justify-between">
                                            <span className="text-fg-muted font-sans">Futures Price</span>
                                            <span className="font-semibold text-fg">₹{formatPrice(hoveredRow.price)}</span>
                                        </div>
                                        <div className="flex justify-between">
                                            <span className="text-fg-muted font-sans">Open Interest</span>
                                            <span className="font-semibold text-fg">{formatOiCompact(hoveredRow.oi)}</span>
                                        </div>
                                        <div className="flex justify-between">
                                            <span className="text-fg-muted font-sans">OI Chg %</span>
                                            <span className={hoveredRow.oiChangePercent >= 0 ? "text-up font-semibold" : "text-down font-semibold"}>
                                                {hoveredRow.oiChangePercent >= 0 ? "+" : ""}{hoveredRow.oiChangePercent.toFixed(2)}%
                                            </span>
                                        </div>
                                        <div className="flex justify-between">
                                            <span className="text-fg-muted font-sans">Buildup</span>
                                            <span className="font-sans font-semibold text-fg">
                                                {BUILDUP_LABELS[hoveredRow.buildup] || "Neutral"}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            ) : (
                /* Responsive Futures Table + Mobile Cards */
                <div className="rounded-xl border border-line bg-surface shadow-xs overflow-hidden">
                    <div className="sm:hidden divide-y divide-line">
                        {tableRows.map((row) => (
                            <button
                                key={row.symbol}
                                type="button"
                                onClick={() => setModalRow(row)}
                                className="w-full p-3 text-left flex items-center justify-between gap-3 hover:bg-surface-hover cursor-pointer"
                            >
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <SymbolLogo symbol={row.symbol} size="sm" />
                                    <div className="min-w-0">
                                        <div className="font-semibold text-xs text-fg truncate">{row.tradingSymbol || row.symbol}</div>
                                        <div className="text-micro text-fg-subtle truncate">
                                            {BUILDUP_LABELS[row.buildup] || "Neutral"} · Lot {row.lotSize}
                                        </div>
                                    </div>
                                </div>
                                <div className="text-right font-mono tabular-nums shrink-0">
                                    <div className="text-xs font-semibold text-fg">₹{formatPrice(row.price)}</div>
                                    <div className="text-micro flex items-center justify-end gap-1.5">
                                        <span className={row.priceChangePercent >= 0 ? "text-up font-semibold" : "text-down font-semibold"}>
                                            {row.priceChangePercent >= 0 ? "+" : ""}{row.priceChangePercent.toFixed(2)}%
                                        </span>
                                        <span className="text-fg-subtle">
                                            OI {row.oiChangePercent >= 0 ? "+" : ""}{row.oiChangePercent.toFixed(1)}%
                                        </span>
                                    </div>
                                </div>
                            </button>
                        ))}
                    </div>

                    <div className="hidden sm:block overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="border-b border-line bg-surface-muted text-micro font-semibold uppercase tracking-wider text-fg-subtle">
                                    {[
                                        { key: "symbol", label: "Contract" },
                                        { key: "price", label: "Fut Price", align: "right" },
                                        { key: "priceChangePercent", label: "Chg %", align: "right" },
                                        { key: "oi", label: "Open Interest", align: "right" },
                                        { key: "oiChangePercent", label: "OI Chg %", align: "right" },
                                        { key: "turnover", label: "Turnover", align: "right" },
                                    ].map((col) => (
                                        <th
                                            key={col.key}
                                            onClick={() => handleSort(col.key)}
                                            className={`px-3 py-2.5 cursor-pointer hover:text-fg select-none ${
                                                col.align === "right" ? "text-right" : ""
                                            }`}
                                        >
                                            <span className="inline-flex items-center gap-1">
                                                {col.label}
                                                {sortKey === col.key && (sortDir === "asc" ? <FiArrowUp size={10} /> : <FiArrowDown size={10} />)}
                                            </span>
                                        </th>
                                    ))}
                                    <th className="px-3 py-2.5">Buildup</th>
                                    <th className="px-3 py-2.5 text-right">AI Chart</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line text-xs">
                                {tableRows.map((row) => (
                                    <tr
                                        key={row.symbol}
                                        onClick={() => setModalRow(row)}
                                        className="hover:bg-surface-hover cursor-pointer transition-colors"
                                    >
                                        <td className="px-3 py-2">
                                            <div className="flex items-center gap-2">
                                                <SymbolLogo symbol={row.symbol} size="sm" />
                                                <div className="min-w-0">
                                                    <div className="font-semibold text-fg">{row.symbol}</div>
                                                    <div className="text-micro font-mono tabular-nums text-fg-subtle">
                                                        {row.tradingSymbol} · Lot {row.lotSize}
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-fg">
                                            ₹{formatPrice(row.price)}
                                        </td>
                                        <td
                                            className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${
                                                row.priceChangePercent >= 0 ? "text-up" : "text-down"
                                            }`}
                                        >
                                            {row.priceChangePercent >= 0 ? "+" : ""}{row.priceChangePercent.toFixed(2)}%
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono tabular-nums text-fg-muted">
                                            {formatOiCompact(row.oi)}
                                        </td>
                                        <td
                                            className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${
                                                row.oiChangePercent >= 0 ? "text-up" : "text-down"
                                            }`}
                                        >
                                            {row.oiChangePercent >= 0 ? "+" : ""}{row.oiChangePercent.toFixed(2)}%
                                        </td>
                                        <td className="px-3 py-2 text-right font-mono tabular-nums text-fg-muted">
                                            ₹{(row.turnover || 0).toFixed(2)} Cr
                                        </td>
                                        <td className="px-3 py-2">
                                            <span
                                                className={`inline-flex rounded-md border px-2 py-0.5 text-micro font-semibold ${
                                                    BUILDUP_BADGE_TONE[row.buildup] || BUILDUP_BADGE_TONE.neutral
                                                }`}
                                            >
                                                {BUILDUP_LABELS[row.buildup] || "Neutral"}
                                            </span>
                                        </td>
                                        <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                                            <Link
                                                to={`/equity-data/sector-rotation/chart/${encodeURIComponent(row.symbol)}?label=${encodeURIComponent(row.symbol)}&from=future-heatmap`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-muted px-2 py-1 text-micro font-semibold text-fg hover:border-emerald-500 hover:text-emerald-600"
                                            >
                                                AI Chart <FiExternalLink size={10} />
                                            </Link>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Futures Contract Detail Modal */}
            {modalRow && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
                    onClick={() => setModalRow(null)}
                >
                    <div
                        className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-4"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
                            <div className="flex items-center gap-3 min-w-0">
                                <SymbolLogo symbol={modalRow.symbol} size="lg" />
                                <div className="min-w-0">
                                    <h3 className="text-base font-semibold text-fg truncate">
                                        {modalRow.tradingSymbol || modalRow.symbol}
                                    </h3>
                                    <p className="text-label text-fg-subtle truncate">
                                        {modalRow.name} · Exp {formatExpiryLabel(modalRow.expiry)}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setModalRow(null)}
                                aria-label="Close"
                                className="rounded-lg p-1 text-fg-subtle hover:bg-surface-hover hover:text-fg cursor-pointer"
                            >
                                <FiX size={16} />
                            </button>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5 text-xs">
                            <div className="rounded-xl border border-line bg-surface-muted p-3">
                                <div className="text-micro text-fg-subtle">Futures Price</div>
                                <div className="mt-0.5 text-base font-semibold font-mono tabular-nums text-fg">
                                    ₹{formatPrice(modalRow.price)}
                                </div>
                                <div
                                    className={`text-label font-mono tabular-nums font-semibold ${
                                        modalRow.priceChangePercent >= 0 ? "text-up" : "text-down"
                                    }`}
                                >
                                    {modalRow.priceChangePercent >= 0 ? "+" : ""}{modalRow.priceChangePercent.toFixed(2)}% (Prev ₹{formatPrice(modalRow.prevClose)})
                                </div>
                            </div>
                            <div className="rounded-xl border border-line bg-surface-muted p-3">
                                <div className="text-micro text-fg-subtle">Open Interest</div>
                                <div className="mt-0.5 text-base font-semibold font-mono tabular-nums text-fg">
                                    {formatOiCompact(modalRow.oi)}
                                </div>
                                <div
                                    className={`text-label font-mono tabular-nums font-semibold ${
                                        modalRow.oiChangePercent >= 0 ? "text-up" : "text-down"
                                    }`}
                                >
                                    {modalRow.oiChangePercent >= 0 ? "+" : ""}{modalRow.oiChangePercent.toFixed(2)}% OI Chg
                                </div>
                            </div>
                            <div className="rounded-xl border border-line bg-surface-muted p-3">
                                <div className="text-micro text-fg-subtle">Turnover</div>
                                <div className="mt-0.5 font-mono tabular-nums font-semibold text-fg">
                                    ₹{(modalRow.turnover || 0).toFixed(2)} Cr
                                </div>
                                <div className="text-micro text-fg-subtle">Lot Size: {modalRow.lotSize}</div>
                            </div>
                            <div className="rounded-xl border border-line bg-surface-muted p-3">
                                <div className="text-micro text-fg-subtle">F&amp;O Buildup</div>
                                <span
                                    className={`mt-1 inline-flex rounded-md border px-2 py-0.5 text-micro font-semibold ${
                                        BUILDUP_BADGE_TONE[modalRow.buildup] || BUILDUP_BADGE_TONE.neutral
                                    }`}
                                >
                                    {BUILDUP_LABELS[modalRow.buildup] || "Neutral"}
                                </span>
                            </div>
                        </div>

                        <div className="flex gap-2">
                            <Link
                                to={`/equity-data/sector-rotation/chart/${encodeURIComponent(modalRow.symbol)}?label=${encodeURIComponent(modalRow.symbol)}&from=future-heatmap`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700"
                            >
                                <FiExternalLink size={13} />
                                Open AI Chart
                            </Link>
                            <Link
                                to={`/paper-trade?symbol=${encodeURIComponent(modalRow.symbol)}`}
                                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-muted py-2.5 text-xs font-semibold text-fg hover:bg-surface-hover"
                            >
                                <FiZap size={13} />
                                Paper Trade
                            </Link>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
