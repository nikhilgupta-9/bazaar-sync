import { useEffect, useState, useMemo, useRef, useCallback } from "react";
// pages/equity/PrevDayHighLow.jsx — StockMojo-grade Previous Day High (PDH) / Previous Day Low (PDL) Scanner
// Shared by both /equity-data/prev-day-high and /equity-data/prev-day-low via the `mode` prop.
import { Link } from "react-router-dom";
import { fetchPrevDayHighLow, fetchCryptoTickers } from "../../services/equityApi";
import { formatPrice, formatNumber, formatIstShortDateTime, formatIstDateLabel, formatTime12h } from "../../utils/format";
import { SymbolLogo } from "../../utils/symbolIcons";
import ThemeSelect from "../../components/ThemeSelect";
import {
    FiRefreshCw,
    FiSearch,
    FiTrendingUp,
    FiArrowUp,
    FiArrowDown,
    FiArrowUpRight,
    FiArrowDownRight,
    FiDownload,
    FiList,
    FiGrid,
    FiX,
    FiExternalLink,
    FiMaximize2,
    FiZap,
    FiColumns,
    FiCheck,
    FiPlus,
} from "react-icons/fi";

const CRYPTO_COINS = ["BTC", "ETH", "SOL"];
const DEFAULT_BATCH_SIZE = 30;
const SKELETON_ROWS = 8;

function Bone({ className = "" }) {
    return <div className={`animate-pulse rounded-md bg-gray-200/80 dark:bg-gray-800 ${className}`} />;
}

// Position of LTP inside [PDL, PDH] clamped to 0..100 for the bar, with raw % for label.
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

// Delta Exchange's ticker high/low is a rolling 24h window, not a calendar
// "previous day" candle (crypto trades 24/7, so there's no market close to
// anchor a true previous-day candle to) — labelled honestly as 24h H/L.
function buildCryptoRows(tickers) {
    const rows = [];
    for (const coin of CRYPTO_COINS) {
        const spot = tickers.find((t) => t.contract_type === "spot" && (t.symbol === `${coin}_USDT` || t.symbol === `${coin}USDT`));
        const perp = tickers.find((t) => t.contract_type === "perpetual_futures" && (t.symbol === `${coin}USD` || t.symbol === `${coin}USDT`));
        const t = spot || perp;
        if (!t) continue;

        const pdh = Number(t.high || 0);
        const pdl = Number(t.low || 0);
        const price = Number(t.close || t.mark_price || t.spot_price || 0);
        if (!(pdh > 0) || !(pdl > 0) || !(price > 0)) continue;

        rows.push({
            symbol: coin,
            name: `${coin} / USD`,
            type: "crypto",
            sector: "Crypto",
            industry: "Digital Assets",
            mcapTier: "24h Rolling",
            isFno: false,
            prevTradeDate: null,
            prevTradeTime: null,
            lastTradeTime: new Date().toISOString(),
            todayOpen: null,
            todayHigh: pdh,
            todayLow: pdl,
            source: "delta_live",
            pdh: Number(pdh.toFixed(2)),
            pdl: Number(pdl.toFixed(2)),
            price: Number(price.toFixed(2)),
            pChange: Number(Number(t.mark_change_24h || 0).toFixed(2)),
            volume: Number(t.volume || 0),
            distFromPdh: pdh > 0 ? Number((((pdh - price) / pdh) * 100).toFixed(2)) : 0,
            distFromPdl: pdl > 0 ? Number((((price - pdl) / pdl) * 100).toFixed(2)) : 0,
            crossedAbovePdh: price > pdh,
            crossedBelowPdl: price < pdl,
            isCrypto: true,
        });
    }
    return rows;
}

function PrevDayRangeGauge({ pdl, pdh, price, isCrypto = false }) {
    const { clamped, raw } = getPrevDayRangePosition(price, pdl, pdh);
    const isBreakout = raw > 100;
    const isBreakdown = raw < 0;
    const prefix = isCrypto ? "$" : "₹";

    return (
        <div className="flex flex-col gap-1 w-full max-w-[230px]">
            <div className="flex items-center justify-between gap-2 text-micro text-fg-subtle font-mono tabular-nums whitespace-nowrap">
                <span>{prefix}{formatPrice(pdl)}</span>
                <span className={`font-semibold ${isBreakout ? "text-up" : isBreakdown ? "text-down" : "text-fg-muted"}`}>
                    {raw}%
                </span>
                <span>{prefix}{formatPrice(pdh)}</span>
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
    const [market, setMarket] = useState("indian"); // 'indian' | 'crypto'
    const [indianData, setIndianData] = useState(null);
    const [cryptoRows, setCryptoRows] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    // StockMojo cockpit filters & sorting
    const [statusTab, setStatusTab] = useState("all"); // 'all' | 'above_pdh' | 'below_pdl' | 'near' | 'inside'
    const [horizonScope, setHorizonScope] = useState("day"); // 'day' | 'week' | 'month'
    const [categoryFilter, setCategoryFilter] = useState("all"); // 'all' | 'fno' | 'indices' | 'Large Cap' | 'Mid Cap'
    const [sectorFilter, setSectorFilter] = useState("all");
    const [proximityFilter, setProximityFilter] = useState("all"); // 'all' | '0.5' | '1' | '2' | '5'
    const [query, setQuery] = useState("");
    const [sortKey, setSortKey] = useState(isHighMode ? "distFromPdh" : "distFromPdl");
    const [sortDir, setSortDir] = useState("asc");
    const [viewMode, setViewMode] = useState(() =>
        typeof window !== "undefined" && window.innerWidth < 640 ? "grid" : "table"
    );
    const [visibleCount, setVisibleCount] = useState(DEFAULT_BATCH_SIZE);
    const [selectedStock, setSelectedStock] = useState(null);
    const [compareSymbols, setCompareSymbols] = useState([]);
    const observerRef = useRef(null);

    const toggleCompare = (sym, e) => {
        if (e) e.stopPropagation();
        setCompareSymbols((prev) => {
            if (prev.includes(sym)) return prev.filter((s) => s !== sym);
            if (prev.length >= 4) return [...prev.slice(1), sym];
            return [...prev, sym];
        });
    };

    // Sync default sort column when switching between PDH and PDL routes
    useEffect(() => {
        setSortKey(isHighMode ? "distFromPdh" : "distFromPdl");
        setSortDir("asc");
        setStatusTab("all");
    }, [isHighMode]);

    // Esc closes telemetry modal
    useEffect(() => {
        if (!selectedStock) return;
        const onKey = (e) => {
            if (e.key === "Escape") setSelectedStock(null);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [selectedStock]);

    const loadData = useCallback(() => {
        setLoading(true);
        setError(null);
        Promise.allSettled([fetchPrevDayHighLow(), fetchCryptoTickers()])
            .then(([indianRes, cryptoRes]) => {
                if (indianRes.status === "fulfilled") {
                    setIndianData(indianRes.value);
                } else {
                    setError(indianRes.reason?.message || "Failed to load Indian market data.");
                }
                if (cryptoRes.status === "fulfilled") {
                    setCryptoRows(buildCryptoRows(cryptoRes.value || []));
                }
            })
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    const rows = useMemo(
        () => (market === "crypto" ? cryptoRows : (indianData?.results || [])),
        [market, cryptoRows, indianData]
    );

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

    const sectorsList = useMemo(() => {
        const counts = {};
        enrichedRows.forEach((r) => {
            if (r.sector) counts[r.sector] = (counts[r.sector] || 0) + 1;
        });
        return Object.entries(counts).sort((a, b) => b[1] - a[1]);
    }, [enrichedRows]);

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

            if (market === "indian") {
                if (categoryFilter === "fno" && !r.isFno) return false;
                if (categoryFilter === "indices" && r.type !== "index") return false;
                if (categoryFilter === "Large Cap" && r.mcapTier !== "Large Cap") return false;
                if (categoryFilter === "Mid Cap" && r.mcapTier !== "Mid Cap") return false;
            }

            if (sectorFilter !== "all" && r.sector !== sectorFilter) return false;

            if (proximityFilter !== "all") {
                const thresh = Number(proximityFilter);
                if (Math.abs(r.activeDist) > thresh) return false;
            }

            if (query.trim()) {
                const q = query.trim().toLowerCase();
                const match =
                    r.symbol.toLowerCase().includes(q) ||
                    r.name?.toLowerCase().includes(q) ||
                    r.sector?.toLowerCase().includes(q) ||
                    r.industry?.toLowerCase().includes(q);
                if (!match) return false;
            }

            return true;
        });
    }, [enrichedRows, statusTab, market, categoryFilter, sectorFilter, proximityFilter, query]);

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
        setVisibleCount(DEFAULT_BATCH_SIZE);
    }, [market, statusTab, categoryFilter, sectorFilter, proximityFilter, query, sortKey, sortDir, viewMode]);

    const visibleItems = useMemo(() => sortedResults.slice(0, visibleCount), [sortedResults, visibleCount]);
    const hasMore = visibleCount < sortedResults.length;

    const compareRows = useMemo(() => {
        if (!compareSymbols.length) return [];
        const bySym = new Map(enrichedRows.map((r) => [r.symbol, r]));
        return compareSymbols.map((s) => bySym.get(s)).filter(Boolean);
    }, [compareSymbols, enrichedRows]);

    useEffect(() => {
        const el = observerRef.current;
        if (!el || !hasMore) return;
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

    const activeFiltersCount =
        (statusTab !== "all" ? 1 : 0) +
        (categoryFilter !== "all" ? 1 : 0) +
        (sectorFilter !== "all" ? 1 : 0) +
        (proximityFilter !== "all" ? 1 : 0) +
        (query.trim() ? 1 : 0);

    function resetFilters() {
        setStatusTab("all");
        setCategoryFilter("all");
        setSectorFilter("all");
        setProximityFilter("all");
        setQuery("");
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

    const renderSortButton = (colKey, label, align = "left") => {
        const isSorted = sortKey === colKey;
        return (
            <button
                type="button"
                onClick={() => handleSort(colKey)}
                aria-description="Sortable"
                className={`flex w-full items-center gap-1 px-3.5 py-2.5 text-micro font-bold uppercase tracking-wider hover:text-fg transition cursor-pointer select-none ${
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
            {/* Minimal Hero Header */}
            <header className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0">
                    <h1 className="text-xl font-bold tracking-tight text-fg sm:text-2xl truncate">{title}</h1>
                </div>

                {/* Essential Controls */}
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <div className="flex rounded-lg border border-line bg-surface-muted p-0.5">
                        <button
                            type="button"
                            onClick={() => setMarket("indian")}
                            className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                                market === "indian" ? "bg-emerald-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            Indian
                        </button>
                        <button
                            type="button"
                            onClick={() => setMarket("crypto")}
                            className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                                market === "crypto" ? "bg-sky-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            Crypto
                        </button>
                    </div>

                    <div className="inline-flex rounded-lg border border-line bg-surface-muted p-0.5">
                        <Link
                            to="/equity-data/prev-day-high"
                            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                                isHighMode ? "bg-emerald-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            <FiArrowUpRight size={12} />
                            <span>PDH</span>
                        </Link>
                        <Link
                            to="/equity-data/prev-day-low"
                            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                                !isHighMode ? "bg-rose-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            <FiArrowDownRight size={12} />
                            <span>PDL</span>
                        </Link>
                        <Link
                            to="/equity-data/profit-hunter"
                            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold text-fg-muted hover:text-fg transition"
                            title="Open 25-Sector Profit Hunter (PDH/PDL)"
                        >
                            <FiTrendingUp size={12} />
                            <span>Sectors</span>
                        </Link>
                    </div>

                    <div className="inline-flex rounded-lg border border-line bg-surface-muted p-0.5">
                        <button
                            type="button"
                            onClick={() => setViewMode("table")}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition cursor-pointer ${
                                viewMode === "table" ? "bg-surface text-fg shadow-xs" : "text-fg-muted hover:text-fg"
                            }`}
                            title="Table View"
                        >
                            <FiList size={13} />
                            <span className="hidden sm:inline">Table</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode("grid")}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition cursor-pointer ${
                                viewMode === "grid" ? "bg-surface text-fg shadow-xs" : "text-fg-muted hover:text-fg"
                            }`}
                            title="Cards View"
                        >
                            <FiGrid size={13} />
                            <span className="hidden sm:inline">Cards</span>
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={exportToCsv}
                        disabled={loading || !sortedResults.length}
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
                        aria-label="Refresh scanner"
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover disabled:opacity-50 cursor-pointer"
                    >
                        <FiRefreshCw size={13} className={loading ? "animate-spin text-emerald-600" : ""} />
                        <span className="hidden sm:inline">Refresh</span>
                    </button>
                </div>
            </header>

            {/* Compact Single-Strip Status Tabs + Horizon (Day/Week/Month) + Filters */}
            <div className="rounded-xl border border-line bg-surface p-2.5 sm:p-3 shadow-xs space-y-2.5">
                <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2">
                    {/* Level Horizon (Day / Week / Month) + Status Pills */}
                    <div className="flex flex-wrap items-center gap-1.5">
                        {market === "indian" && (
                            <div className="inline-flex shrink-0 rounded-lg border border-line bg-surface-muted p-0.5">
                                {[
                                    { key: "day", label: "Day (PDH/L)", shortLabel: "Day (D)" },
                                    { key: "week", label: "Week (PWH/L)", shortLabel: "Week (W)" },
                                    { key: "month", label: "Month (PMH/L)", shortLabel: "Month (M)" },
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
                        )}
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
                                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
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

                    {/* Compact Search + Dropdown Filters */}
                    <div className="flex flex-wrap items-center gap-1.5">
                        <div className="relative flex-1 min-w-[150px] sm:w-44 sm:flex-none">
                            <FiSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" size={13} />
                            <input
                                type="text"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Search symbol…"
                                className="w-full rounded-lg border border-line bg-surface-muted py-1.5 pl-8 pr-6 text-xs text-fg placeholder-fg-subtle focus:border-emerald-500 focus:outline-hidden"
                            />
                            {query && (
                                <button
                                    type="button"
                                    onClick={() => setQuery("")}
                                    aria-label="Clear search"
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-fg-subtle hover:text-fg cursor-pointer"
                                >
                                    ✕
                                </button>
                            )}
                        </div>

                        {market === "indian" && (
                            <>
                                <ThemeSelect
                                    value={categoryFilter}
                                    onChange={(e) => setCategoryFilter(e.target.value)}
                                    aria-label="Filter by Universe"
                                    className="rounded-lg border border-line bg-surface-muted px-2.5 py-1.5 text-xs font-medium text-fg"
                                >
                                    <option value="all">All Universe</option>
                                    <option value="fno">F&amp;O</option>
                                    <option value="indices">Indices</option>
                                    <option value="Large Cap">Large Cap</option>
                                    <option value="Mid Cap">Mid Cap</option>
                                </ThemeSelect>

                                <ThemeSelect
                                    value={sectorFilter}
                                    onChange={(e) => setSectorFilter(e.target.value)}
                                    aria-label="Filter by Sector"
                                    className="rounded-lg border border-line bg-surface-muted px-2.5 py-1.5 text-xs font-medium text-fg max-w-[165px]"
                                >
                                    <option value="all">All Sectors</option>
                                    {sectorsList.map(([sec, count]) => (
                                        <option key={sec} value={sec}>
                                            {sec} ({count})
                                        </option>
                                    ))}
                                </ThemeSelect>
                            </>
                        )}

                        <ThemeSelect
                            value={proximityFilter}
                            onChange={(e) => setProximityFilter(e.target.value)}
                            aria-label="Filter by Proximity"
                            className="rounded-lg border border-line bg-surface-muted px-2.5 py-1.5 text-xs font-medium text-fg"
                        >
                            <option value="all">Any Distance</option>
                            <option value="0.5">≤ 0.5%</option>
                            <option value="1">≤ 1%</option>
                            <option value="2">≤ 2%</option>
                            <option value="5">≤ 5%</option>
                        </ThemeSelect>

                        {activeFiltersCount > 0 && (
                            <button
                                type="button"
                                onClick={resetFilters}
                                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-raised px-2 py-1.5 text-xs font-medium text-fg-muted hover:text-fg cursor-pointer"
                                title="Reset filters"
                            >
                                <FiX size={12} />
                                <span>Reset</span>
                            </button>
                        )}

                        <span className="ml-auto lg:ml-1 text-label text-fg-muted font-mono tabular-nums whitespace-nowrap">
                            {visibleItems.length}/{sortedResults.length}
                        </span>
                    </div>
                </div>
            </div>

            {error && !loading && market === "indian" && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 p-4 text-xs text-down">
                    Couldn't load the Indian market scanner: {error}
                </div>
            )}

            {/* Side-by-Side Compare Strip */}
            {compareRows.length > 0 && (
                <section
                    aria-label="Compare selected securities"
                    className="rounded-xl border border-line bg-surface p-3 sm:p-3.5 shadow-xs space-y-2.5"
                >
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <FiColumns size={14} className="text-emerald-600 dark:text-emerald-400" />
                            <h2 className="text-xs sm:text-sm font-bold text-fg">
                                Side-by-Side Compare ({compareRows.length}/4)
                            </h2>
                            <span className="text-micro text-fg-muted hidden sm:inline">
                                Prev session vs latest quote date/time &amp; breakout levels
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={() => setCompareSymbols([])}
                            className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted px-2 py-1 text-micro font-semibold text-fg-muted hover:text-fg cursor-pointer"
                        >
                            <FiX size={11} />
                            Clear
                        </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                        {compareRows.map((item) => {
                            const prefix = item.isCrypto ? "$" : "₹";
                            const isPos = item.pChange >= 0;
                            const spreadPct = getPrevDaySpreadPct(item.pdl, item.pdh);
                            return (
                                <div
                                    key={item.symbol}
                                    className="rounded-lg border border-line bg-surface-muted/60 p-2.5 space-y-2 text-xs font-mono tabular-nums"
                                >
                                    <div className="flex items-center justify-between gap-2 border-b border-line pb-1.5">
                                        <button
                                            type="button"
                                            onClick={() => setSelectedStock(item)}
                                            className="flex items-center gap-1.5 font-sans font-bold text-fg hover:text-emerald-600 cursor-pointer truncate"
                                        >
                                            <SymbolLogo symbol={item.symbol} size="sm" />
                                            <span className="truncate">{item.symbol}</span>
                                        </button>
                                        <div className="flex items-center gap-1 shrink-0">
                                            {!item.isCrypto && (
                                                <a
                                                    href={`/equity-data/chart/${encodeURIComponent(item.symbol)}?mode=${mode}`}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    title={`Open ${item.symbol} SMC Pro chart in new tab`}
                                                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-micro font-semibold border border-line bg-surface text-fg-muted hover:text-blue-600 dark:hover:text-blue-400 transition"
                                                >
                                                    <FiExternalLink size={10} />
                                                    <span>AI Chart</span>
                                                </a>
                                            )}
                                            <button
                                                type="button"
                                                onClick={(e) => toggleCompare(item.symbol, e)}
                                                aria-label={`Remove ${item.symbol} from compare`}
                                                className="rounded p-0.5 text-fg-muted hover:text-fg cursor-pointer shrink-0"
                                            >
                                                <FiX size={12} />
                                            </button>
                                        </div>
                                    </div>

                                    <div className="flex items-baseline justify-between">
                                        <span className="text-sm font-bold text-fg">
                                            {prefix}{formatPrice(item.price)}
                                        </span>
                                        <span className={`font-semibold ${isPos ? "text-up" : "text-down"}`}>
                                            {isPos ? "+" : ""}{item.pChange}%
                                        </span>
                                    </div>

                                    <div className="grid grid-cols-2 gap-1.5 text-micro">
                                        <div>
                                            <span className="text-fg-subtle block">PDH ({item.distFromPdh < 0 ? `+${Math.abs(item.distFromPdh)}%` : `${item.distFromPdh}%`})</span>
                                            <strong className="text-up">{prefix}{formatPrice(item.pdh)}</strong>
                                        </div>
                                        <div className="text-right">
                                            <span className="text-fg-subtle block">PDL ({item.distFromPdl < 0 ? `-${Math.abs(item.distFromPdl)}%` : `+${item.distFromPdl}%`})</span>
                                            <strong className="text-down">{prefix}{formatPrice(item.pdl)}</strong>
                                        </div>
                                    </div>

                                    <div className="flex items-center justify-between text-micro text-fg-muted border-t border-line pt-1.5">
                                        <span>Pos {item.rangePos}%</span>
                                        <span>Spread {spreadPct}%</span>
                                    </div>

                                    <div className="text-micro text-fg-muted leading-snug space-y-0.5">
                                        <div>
                                            Prev: {item.prevTradeDate ? `${formatIstDateLabel(item.prevTradeDate)} ${formatTime12h(item.prevTradeTime)}` : "24h Rolling"}
                                        </div>
                                        <div className={item.source === "upstox_live" || item.source === "delta_live" ? "text-up" : ""}>
                                            Quote: {formatIstShortDateTime(item.lastTradeTime)}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </section>
            )}

            {/* Table View */}
            {viewMode === "table" ? (
                <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
                    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={title}>
                        <table className="w-full min-w-[680px] text-left text-xs">
                            <thead className="border-b border-line bg-surface-muted">
                                <tr>
                                    <th scope="col" aria-sort={sortKey === "symbol" ? (sortDir === "asc" ? "ascending" : "descending") : undefined} className="p-0">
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
                                    <th scope="col" className="px-3.5 py-2.5 text-right text-micro font-bold uppercase tracking-wider text-fg-subtle">
                                        Status &amp; AI Chart
                                    </th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {loading && !rows.length ? (
                                    Array.from({ length: SKELETON_ROWS }, (_, i) => (
                                        <tr key={i}>
                                            <td className="px-3.5 py-3"><Bone className="h-6 w-36" /></td>
                                            <td className="px-3.5 py-3"><Bone className="ml-auto h-4 w-16" /></td>
                                            <td className="px-3.5 py-3"><Bone className="ml-auto h-4 w-14" /></td>
                                            <td className="px-3.5 py-3"><Bone className="ml-auto h-5 w-20" /></td>
                                            <td className="px-3.5 py-3"><Bone className="ml-auto h-4 w-14" /></td>
                                            <td className="px-3.5 py-3"><Bone className="ml-auto h-5 w-20" /></td>
                                        </tr>
                                    ))
                                ) : visibleItems.length === 0 ? (
                                    <tr>
                                        <td colSpan={6} className="px-4 py-10 text-center text-fg-muted">
                                            <p className="text-sm font-semibold text-fg">No matching securities found</p>
                                            <p className="text-label text-fg-subtle mt-1">Try adjusting proximity, sector, or search filters.</p>
                                            {activeFiltersCount > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={resetFilters}
                                                    className="mt-3 inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                                                >
                                                    Reset All Filters
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                ) : (
                                    visibleItems.map((r, idx) => {
                                        const isPos = r.pChange >= 0;
                                        const crossed = isHighMode ? r.activeCrossHigh : r.activeCrossLow;
                                        const dist = isHighMode ? r.activeDistHigh : r.activeDistLow;
                                        const prefix = r.isCrypto ? "$" : "₹";
                                        const isCompared = compareSymbols.includes(r.symbol);

                                        return (
                                            <tr
                                                key={r.symbol}
                                                onClick={() => setSelectedStock(r)}
                                                className={`group cursor-pointer hover:bg-surface-hover transition ${
                                                    r.type === "index" ? "bg-blue-50/20 dark:bg-blue-950/10" : ""
                                                }`}
                                            >
                                                <td className="px-3.5 py-2.5">
                                                    <div className="flex items-center gap-2.5">
                                                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-raised text-micro font-bold text-fg-muted font-mono tabular-nums">
                                                            {idx + 1}
                                                        </span>
                                                        <SymbolLogo symbol={r.symbol} size="sm" />
                                                        <div className="min-w-0">
                                                            <div className="font-bold text-fg flex items-center gap-1.5 flex-wrap group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors">
                                                                <span>{r.symbol}</span>
                                                                {r.isCrypto && (
                                                                    <span className="rounded-sm bg-sky-100 px-1 py-0.2 text-micro font-semibold text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                                                                        CRYPTO
                                                                    </span>
                                                                )}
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
                                                            <div className="text-micro text-fg-subtle truncate max-w-[190px]">
                                                                {r.type === "index" ? r.name : r.sector}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </td>

                                                <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-bold text-fg">
                                                    {prefix}{formatPrice(r.price)}
                                                </td>

                                                <td className={`px-3.5 py-2.5 text-right font-mono tabular-nums font-semibold ${isPos ? "text-up" : "text-down"}`}>
                                                    <span className="inline-flex items-center gap-0.5 justify-end">
                                                        {isPos ? <FiArrowUpRight size={12} /> : <FiArrowDownRight size={12} />}
                                                        {isPos ? "+" : ""}{r.pChange}%
                                                    </span>
                                                </td>

                                                <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                                                    <div className="font-semibold text-fg">{prefix}{formatPrice(r.activeHigh)}</div>
                                                    <div className="text-micro text-fg-subtle">L: {prefix}{formatPrice(r.activeLow)}</div>
                                                </td>

                                                <td className={`px-3.5 py-2.5 text-right font-mono tabular-nums font-bold ${crossed ? (isHighMode ? "text-up" : "text-down") : "text-fg-muted"}`}>
                                                    <span className="inline-flex items-center gap-1 justify-end">
                                                        {isHighMode ? <FiArrowUp size={11} /> : <FiArrowDown size={11} />}
                                                        {dist < 0 ? `+${Math.abs(dist)}%` : `${dist}%`}
                                                    </span>
                                                </td>

                                                <td className="px-3.5 py-2.5 text-right">
                                                    <div className="inline-flex items-center gap-1.5">
                                                        {r.activeCrossHigh ? (
                                                            <span className="rounded-md bg-emerald-600 px-2 py-0.5 text-micro font-bold text-white shadow-xs whitespace-nowrap">
                                                                ★ Above {levelHighCode}
                                                            </span>
                                                        ) : r.activeCrossLow ? (
                                                            <span className="rounded-md bg-rose-600 px-2 py-0.5 text-micro font-bold text-white shadow-xs whitespace-nowrap">
                                                                ★ Below {levelLowCode}
                                                            </span>
                                                        ) : r.isNearActive ? (
                                                            <span className="rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 px-2 py-0.5 text-micro font-bold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                                                                Near {isHighMode ? levelHighCode : levelLowCode}
                                                            </span>
                                                        ) : (
                                                            <span className="text-micro text-fg-subtle whitespace-nowrap">Inside range</span>
                                                        )}
                                                        {!r.isCrypto && (
                                                            <a
                                                                href={`/equity-data/chart/${encodeURIComponent(r.symbol)}?mode=${mode}`}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                onClick={(e) => e.stopPropagation()}
                                                                aria-label={`Open ${r.symbol} AI Chart in new tab`}
                                                                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-micro font-semibold border border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition whitespace-nowrap"
                                                            >
                                                                <span>AI Chart</span>
                                                                <FiExternalLink size={10} />
                                                            </a>
                                                        )}
                                                        <button
                                                            type="button"
                                                            onClick={(e) => toggleCompare(r.symbol, e)}
                                                            aria-pressed={isCompared}
                                                            aria-label={`${isCompared ? "Remove" : "Add"} ${r.symbol} compare`}
                                                            className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-micro font-semibold border cursor-pointer transition ${
                                                                isCompared
                                                                    ? "bg-emerald-600 text-white border-emerald-600"
                                                                    : "bg-surface-muted text-fg-muted border-line hover:text-fg"
                                                            }`}
                                                        >
                                                            {isCompared ? <FiCheck size={10} /> : <FiPlus size={10} />}
                                                            <span>Cmp</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setSelectedStock(r);
                                                            }}
                                                            aria-label={`Inspect ${r.symbol}`}
                                                            className="rounded-md p-1 text-fg-subtle opacity-0 group-hover:opacity-100 hover:text-fg hover:bg-surface-raised transition cursor-pointer"
                                                        >
                                                            <FiMaximize2 size={13} />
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
                /* Visual Cards Grid View (Mobile-First StockMojo Cards) */
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {loading && !rows.length ? (
                        Array.from({ length: 6 }, (_, i) => (
                            <div key={i} className="rounded-xl border border-line bg-surface p-4 shadow-xs space-y-3">
                                <Bone className="h-6 w-36" />
                                <Bone className="h-2 w-full rounded-full" />
                                <Bone className="h-10 w-full" />
                            </div>
                        ))
                    ) : visibleItems.length === 0 ? (
                        <div className="col-span-full rounded-xl border border-line bg-surface p-10 text-center text-fg-muted">
                            <p className="text-sm font-semibold text-fg">No matching securities found</p>
                            <p className="text-label text-fg-subtle mt-1">Try clearing active filters.</p>
                            {activeFiltersCount > 0 && (
                                <button
                                    type="button"
                                    onClick={resetFilters}
                                    className="mt-3 inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                                >
                                    Reset All Filters
                                </button>
                            )}
                        </div>
                    ) : (
                        visibleItems.map((r) => {
                            const isPos = r.pChange >= 0;
                            const prefix = r.isCrypto ? "$" : "₹";
                            const isCompared = compareSymbols.includes(r.symbol);

                            return (
                                <div
                                    key={r.symbol}
                                    onClick={() => setSelectedStock(r)}
                                    className="rounded-xl border border-line bg-surface p-3.5 shadow-xs hover:border-emerald-500/50 hover:shadow-md transition cursor-pointer space-y-2.5"
                                >
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="flex items-center gap-2.5 min-w-0">
                                            <SymbolLogo symbol={r.symbol} size="md" />
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                    <span className="text-sm font-bold text-fg">{r.symbol}</span>
                                                    {r.type === "index" && (
                                                        <span className="rounded-sm bg-blue-100 px-1 py-0.2 text-micro font-semibold text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                                                            INDEX
                                                        </span>
                                                    )}
                                                    {r.isFno && (
                                                        <span className="rounded-sm bg-emerald-100 px-1 py-0.2 text-micro font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                                            F&amp;O
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="text-label text-fg-subtle truncate">
                                                    {r.type === "index" ? r.name : r.sector}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="text-right shrink-0">
                                            <div className="text-sm font-bold font-mono tabular-nums text-fg">
                                                {prefix}{formatPrice(r.price)}
                                            </div>
                                            <div className={`text-label font-semibold font-mono tabular-nums ${isPos ? "text-up" : "text-down"}`}>
                                                {isPos ? "+" : ""}{r.pChange}%
                                            </div>
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-3 gap-2 rounded-lg border border-line bg-surface-muted p-2 text-label font-mono tabular-nums">
                                        <div>
                                            <span className="text-micro font-sans font-bold uppercase text-fg-subtle block">{levelHighCode}</span>
                                            <span className="font-semibold text-fg">{prefix}{formatPrice(r.activeHigh)}</span>
                                        </div>
                                        <div>
                                            <span className="text-micro font-sans font-bold uppercase text-fg-subtle block">{levelLowCode}</span>
                                            <span className="font-semibold text-fg">{prefix}{formatPrice(r.activeLow)}</span>
                                        </div>
                                        <div className="text-right">
                                            <span className="text-micro font-sans font-bold uppercase text-fg-subtle block">
                                                Dist {isHighMode ? levelHighCode : levelLowCode}
                                            </span>
                                            <span className={`font-bold ${r.activeCrossHigh ? "text-up" : r.activeCrossLow ? "text-down" : "text-fg"}`}>
                                                {(isHighMode ? r.activeDistHigh : r.activeDistLow) < 0
                                                    ? `+${Math.abs(isHighMode ? r.activeDistHigh : r.activeDistLow)}%`
                                                    : `${isHighMode ? r.activeDistHigh : r.activeDistLow}%`}
                                            </span>
                                        </div>
                                    </div>

                                    <div className="flex items-center justify-between pt-0.5">
                                        {r.activeCrossHigh ? (
                                            <span className="rounded-md bg-emerald-600 px-2 py-0.5 text-micro font-bold text-white">
                                                ★ Above {levelHighCode} Breakout
                                            </span>
                                        ) : r.activeCrossLow ? (
                                            <span className="rounded-md bg-rose-600 px-2 py-0.5 text-micro font-bold text-white">
                                                ★ Below {levelLowCode} Breakdown
                                            </span>
                                        ) : r.isNearActive ? (
                                            <span className="rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 px-2 py-0.5 text-micro font-bold text-amber-700 dark:text-amber-300">
                                                Near {isHighMode ? levelHighCode : levelLowCode} (≤1%)
                                            </span>
                                        ) : (
                                            <span className="text-label text-fg-subtle">Inside previous {horizonScope} range</span>
                                        )}
                                        <div className="flex items-center gap-2">
                                            {!r.isCrypto && (
                                                <a
                                                    href={`/equity-data/chart/${encodeURIComponent(r.symbol)}?mode=${mode}`}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    onClick={(e) => e.stopPropagation()}
                                                    title={`Open ${r.symbol} chart in new tab`}
                                                    className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-micro font-semibold border border-line bg-surface-muted text-fg-muted hover:text-blue-600 dark:hover:text-blue-400 transition"
                                                >
                                                    <FiExternalLink size={10} />
                                                    <span>AI Chart</span>
                                                </a>
                                            )}
                                            <button
                                                type="button"
                                                onClick={(e) => toggleCompare(r.symbol, e)}
                                                aria-pressed={isCompared}
                                                className={`inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 text-micro font-semibold border cursor-pointer ${
                                                    isCompared
                                                        ? "bg-emerald-600 text-white border-emerald-600"
                                                        : "bg-surface-muted text-fg-muted border-line"
                                                }`}
                                            >
                                                {isCompared ? <FiCheck size={10} /> : <FiPlus size={10} />}
                                                <span>Compare</span>
                                            </button>
                                            <span className="text-micro font-semibold text-emerald-600 dark:text-emerald-400">
                                                Inspect →
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>
            )}

            {/* Infinite scroll sentinel */}
            {hasMore && <div ref={observerRef} className="h-6" />}

            <p className="text-micro text-fg-subtle">
                Indian figures use each symbol's latest fully-stored trading day's high/low against the live
                quote — not a buy/sell signal by itself. Crypto figures are a rolling 24h high/low from Delta
                Exchange (crypto trades 24/7, so there is no market close to anchor a calendar "previous day" to).
            </p>

            {/* Telemetry Detail Modal (Bottom-sheet on mobile) */}
            {selectedStock && (() => {
                const prefix = selectedStock.isCrypto ? "$" : "₹";
                const spreadPct = getPrevDaySpreadPct(selectedStock.pdl, selectedStock.pdh);
                const isPos = selectedStock.pChange >= 0;

                return (
                    <div
                        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 backdrop-blur-xs"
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
                                                ? `Prev Session: ${formatIstDateLabel(selectedStock.prevTradeDate)} (${formatTime12h(selectedStock.prevTradeTime)} IST)`
                                                : "24h Rolling"}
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
                                        {prefix}{formatPrice(selectedStock.price)}
                                    </div>
                                    <div className={`text-micro font-semibold font-mono tabular-nums ${isPos ? "text-up" : "text-down"}`}>
                                        {isPos ? "+" : ""}{selectedStock.pChange}% today
                                    </div>
                                </div>

                                <div className="rounded-xl border border-line bg-surface-muted p-3">
                                    <span className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Prev Day High</span>
                                    <div className="mt-1 text-sm font-bold font-mono tabular-nums text-up">
                                        {prefix}{formatPrice(selectedStock.pdh)}
                                    </div>
                                    <div className="text-micro text-fg-muted font-mono tabular-nums">
                                        Dist: {selectedStock.distFromPdh < 0 ? `+${Math.abs(selectedStock.distFromPdh)}%` : `${selectedStock.distFromPdh}%`}
                                    </div>
                                </div>

                                <div className="col-span-2 sm:col-span-1 rounded-xl border border-line bg-surface-muted p-3">
                                    <span className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Prev Day Low</span>
                                    <div className="mt-1 text-sm font-bold font-mono tabular-nums text-down">
                                        {prefix}{formatPrice(selectedStock.pdl)}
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
                                        Range Spread: <strong className="text-fg">{spreadPct}%</strong>
                                        {selectedStock.volume > 0 && ` · Vol: ${formatNumber(selectedStock.volume)}`}
                                    </span>
                                </div>
                                <PrevDayRangeGauge
                                    pdl={selectedStock.pdl}
                                    pdh={selectedStock.pdh}
                                    price={selectedStock.price}
                                    isCrypto={selectedStock.isCrypto}
                                />
                                {selectedStock.todayHigh != null && selectedStock.todayLow != null && (
                                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-micro font-mono tabular-nums text-fg-muted pt-1.5 border-t border-line">
                                        <span>Today Range: {prefix}{formatPrice(selectedStock.todayLow)} – {prefix}{formatPrice(selectedStock.todayHigh)}</span>
                                        <span>Prev Range: {prefix}{formatPrice(selectedStock.pdl)} – {prefix}{formatPrice(selectedStock.pdh)}</span>
                                    </div>
                                )}
                            </div>

                            {!selectedStock.isCrypto && (selectedStock.pwh || selectedStock.pmh) && (
                                <div className="grid grid-cols-3 gap-2 text-micro font-mono tabular-nums">
                                    <div className="rounded-lg border border-blue-500/25 bg-blue-500/[0.04] p-2">
                                        <span className="font-sans font-bold text-blue-600 dark:text-blue-400 block">DAY (PDH/L)</span>
                                        <span className="text-up font-semibold block mt-0.5">H {prefix}{formatPrice(selectedStock.pdh)}</span>
                                        <span className="text-down font-semibold block">L {prefix}{formatPrice(selectedStock.pdl)}</span>
                                    </div>
                                    <div className="rounded-lg border border-purple-500/25 bg-purple-500/[0.04] p-2">
                                        <span className="font-sans font-bold text-purple-600 dark:text-purple-400 block">WEEK (PWH/L)</span>
                                        <span className="text-up font-semibold block mt-0.5">H {prefix}{formatPrice(selectedStock.pwh)}</span>
                                        <span className="text-down font-semibold block">L {prefix}{formatPrice(selectedStock.pwl)}</span>
                                    </div>
                                    <div className="rounded-lg border border-amber-500/25 bg-amber-500/[0.04] p-2">
                                        <span className="font-sans font-bold text-amber-600 dark:text-amber-400 block">MONTH (PMH/L)</span>
                                        <span className="text-up font-semibold block mt-0.5">H {prefix}{formatPrice(selectedStock.pmh)}</span>
                                        <span className="text-down font-semibold block">L {prefix}{formatPrice(selectedStock.pml)}</span>
                                    </div>
                                </div>
                            )}

                            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-line">
                                {!selectedStock.isCrypto && (
                                    <>
                                        <a
                                            href={`/equity-data/chart/${encodeURIComponent(selectedStock.symbol)}?mode=${mode}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition"
                                        >
                                            <FiExternalLink size={12} />
                                            Open AI Chart
                                        </a>
                                        <Link
                                            to="/option-chain"
                                            onClick={() => setSelectedStock(null)}
                                            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover"
                                        >
                                            <FiExternalLink size={13} /> Option Chain
                                        </Link>
                                        <Link
                                            to="/equity-data/52-week-high-low"
                                            onClick={() => setSelectedStock(null)}
                                            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover"
                                        >
                                            <FiTrendingUp size={13} /> 52W Range
                                        </Link>
                                    </>
                                )}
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
