// pages/SectorPerformance.jsx
// Sector-wise performance board with Live Upstox Real-Time Index Quotes,
// Market Breadth, Visual Diverging Returns Matrix, Heat Shading & Benchmark Outperformance.
// 100% Compliant with Bazaar Sync UI rules (tokens, typography, responsive, dark mode).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
    FiArrowUp,
    FiArrowDown,
    FiArrowUpRight,
    FiArrowDownRight,
    FiRefreshCw,
    FiTrendingUp,
    FiTrendingDown,
    FiActivity,
    FiGrid,
    FiCompass,
    FiSearch,
    FiLayers,
    FiDollarSign,
    FiCpu,
    FiHeart,
    FiShoppingBag,
    FiHome,
    FiZap,
    FiDroplet,
    FiShield,
    FiTv,
    FiPackage,
    FiHelpCircle,
    FiExternalLink,
    FiX,
    FiChevronDown,
    FiChevronLeft,
    FiChevronRight,
    FiCalendar,
} from "react-icons/fi";
import { fetchSectorPerformance, fetchProfitHunterSectorStocks } from "../services/equityApi";
import { formatPercent, formatPrice } from "../utils/format";

const TIMEFRAMES = ["1D", "1W", "1M", "3M", "6M", "1Y", "YTD"];

// Market Map-style NSE | BSE Key Indices selector (live Upstox-backed)
const KEY_INDICES_NSE = [
    { label: "Nifty 50", symbol: "NIFTY", sectorKey: "NIFTY_50" },
    { label: "Nifty Next 50", symbol: "NIFTYNXT50" },
    { label: "Nifty 100", symbol: "NIFTY 100" },
    { label: "Nifty 200", symbol: "NIFTY 200" },
    { label: "Nifty 500", symbol: "NIFTY 500" },
    { label: "NSE Midcap 100", symbol: "NIFTY MIDCAP 100", sectorKey: "NIFTY_MIDCAP" },
    { label: "NSE Smallcap 100", symbol: "NIFTY SMLCAP 100" },
    { label: "Nifty Alpha 50", symbol: "NIFTY ALPHA 50" },
];

const KEY_INDICES_BSE = [
    { label: "Sensex", symbol: "SENSEX", sectorKey: "SENSEX" },
    { label: "BSE 100", symbol: "BSE 100" },
    { label: "BSE 200", symbol: "BSE 200" },
    { label: "BSE 500", symbol: "BSE 500" },
    { label: "BSE Midcap", symbol: "BSE MIDCAP" },
    { label: "BSE SmallCap", symbol: "BSE SMALLCAP" },
    { label: "BSE SNSX50", symbol: "BSE SNSX50" },
    { label: "BSE F&O Stocks", route: "/equity-data/52-week-high-low" },
];

function formatSessionDate(ymd) {
    if (!ymd) return "";
    const dt = new Date(`${ymd}T00:00:00Z`);
    if (Number.isNaN(dt.getTime())) return ymd;
    return dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

// Crisp PDH / PDL icon badge derived strictly from real previous-day High/Low values.
function PdhPdlBadge({ item }) {
    if (!item) return null;
    const pdh = Number(item.pdh);
    const pdl = Number(item.pdl);
    const hasLevels = pdh > 0 && pdl > 0;
    if (!hasLevels) return null;

    if (item.crossedAbovePdh) {
        return (
            <span
                title={`Above PDH ₹${formatPrice(pdh)}`}
                className="inline-flex items-center gap-0.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold leading-none text-emerald-700 dark:text-emerald-300 whitespace-nowrap shrink-0"
            >
                <FiArrowUpRight size={11} aria-hidden="true" />
                <span>PDH</span>
            </span>
        );
    }

    if (item.crossedBelowPdl) {
        return (
            <span
                title={`Below PDL ₹${formatPrice(pdl)}`}
                className="inline-flex items-center gap-0.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold leading-none text-rose-700 dark:text-rose-300 whitespace-nowrap shrink-0"
            >
                <FiArrowDownRight size={11} aria-hidden="true" />
                <span>PDL</span>
            </span>
        );
    }

    const dHigh = item.distFromPdh != null ? Number(item.distFromPdh) : null;
    const dLow = item.distFromPdl != null ? Number(item.distFromPdl) : null;

    if (dHigh != null && dHigh >= 0 && dHigh <= 0.75) {
        return (
            <span
                title={`Near PDH ₹${formatPrice(pdh)} (${dHigh.toFixed(2)}% below)`}
                className="inline-flex items-center gap-0.5 rounded-md border border-emerald-500/30 bg-emerald-500/5 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-emerald-600 dark:text-emerald-400 whitespace-nowrap shrink-0"
            >
                <FiTrendingUp size={10} aria-hidden="true" />
                <span>PDH</span>
            </span>
        );
    }

    if (dLow != null && dLow >= 0 && dLow <= 0.75) {
        return (
            <span
                title={`Near PDL ₹${formatPrice(pdl)} (${dLow.toFixed(2)}% above)`}
                className="inline-flex items-center gap-0.5 rounded-md border border-rose-500/30 bg-rose-500/5 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-rose-600 dark:text-rose-400 whitespace-nowrap shrink-0"
            >
                <FiTrendingDown size={10} aria-hidden="true" />
                <span>PDL</span>
            </span>
        );
    }

    return null;
}

function getEquityChartHref(symbol, label) {
    const cleanSym = encodeURIComponent(String(symbol || "").trim());
    const cleanLabel = encodeURIComponent(String(label || symbol || "").trim());
    return `/equity-data/sector-rotation/chart/${cleanSym}?label=${cleanLabel}&from=sector-performance`;
}

// Visual Icon helper for each sector index matching StockMojo & Bazaar Sync UI
function SectorIcon({ label, className = "w-4 h-4 shrink-0" }) {
    const clean = (label || "").toUpperCase();
    if (clean.includes("NIFTY 50") || clean === "NIFTY") {
        return (
            <span className="w-5 h-5 rounded-full bg-blue-900 text-white text-micro font-bold flex items-center justify-center shrink-0">
                50
            </span>
        );
    }
    if (clean.includes("SENSEX")) {
        return (
            <span className="w-5 h-5 rounded-full bg-sky-600 text-white text-micro font-bold flex items-center justify-center shrink-0 tracking-tighter">
                BSE
            </span>
        );
    }
    if (clean.includes("MIDCAP")) {
        return (
            <span className="w-5 h-5 rounded-full overflow-hidden flex flex-col shrink-0 border border-line shadow-xs">
                <span className="h-1/3 bg-amber-500 w-full" />
                <span className="h-1/3 bg-white dark:bg-gray-100 w-full flex items-center justify-center">
                    <span className="w-1 h-1 rounded-full bg-blue-900" />
                </span>
                <span className="h-1/3 bg-emerald-600 w-full" />
            </span>
        );
    }
    if (clean.includes("BANK") && !clean.includes("PSU") && !clean.includes("PVT")) {
        return (
            <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <FiDollarSign className="w-3 h-3 text-white" />
            </span>
        );
    }
    if (clean.includes("FIN SERVICE") || clean.includes("FINANCIAL")) {
        return (
            <span className="w-5 h-5 rounded-full bg-purple-600 text-white flex items-center justify-center shrink-0">
                <FiTrendingUp className="w-3 h-3 text-white" />
            </span>
        );
    }
    if (clean.includes("AUTO")) {
        return (
            <svg className="w-4 h-4 text-orange-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 17a2 2 0 11-4 0 2 2 0 014 0zM19 17a2 2 0 11-4 0 2 2 0 014 0z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M13 16V6a1 1 0 00-1-1H4a1 1 0 00-1 1v10a1 1 0 001 1h1m8-1a1 1 0 01-1 1H9m4-1V8a1 1 0 011-1h2.586a1 1 0 01.707.293l3.414 3.414a1 1 0 01.293.707V16a1 1 0 01-1 1h-1m-6-1a1 1 0 001 1h1M5 17a2 2 0 104 0m-4 0a2 2 0 114 0m6 0a2 2 0 104 0m-4 0a2 2 0 114 0" />
            </svg>
        );
    }
    if (clean.includes("CAPITAL MRKT")) return <FiHelpCircle className="w-4 h-4 text-gray-500 shrink-0" />;
    if (clean.includes("CHEMICALS")) {
        return (
            <svg className="w-4 h-4 text-gray-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" />
            </svg>
        );
    }
    if (clean.includes("COMMODITIES")) return <FiGrid className="w-4 h-4 text-gray-500 shrink-0" />;
    if (clean.includes("CONSR") || clean.includes("DURBL")) return <FiPackage className="w-4 h-4 text-amber-500 shrink-0" />;
    if (clean.includes("PSU BANK")) return <FiDollarSign className="w-4 h-4 text-cyan-600 shrink-0" />;
    if (clean.includes("PVT BANK")) return <FiDollarSign className="w-4 h-4 text-indigo-500 shrink-0" />;
    if (clean.includes("IT")) return <FiCpu className="w-4 h-4 text-blue-500 shrink-0" />;
    if (clean.includes("PHARMA") || clean.includes("HEALTHCARE")) return <FiHeart className="w-4 h-4 text-emerald-500 shrink-0" />;
    if (clean.includes("FMCG") || clean.includes("CONSUMPTION")) return <FiShoppingBag className="w-4 h-4 text-lime-500 shrink-0" />;
    if (clean.includes("METAL")) return <FiLayers className="w-4 h-4 text-gray-500 shrink-0" />;
    if (clean.includes("REALTY") || clean.includes("INFRA")) return <FiHome className="w-4 h-4 text-purple-500 shrink-0" />;
    if (clean.includes("ENERGY")) return <FiZap className="w-4 h-4 text-rose-500 shrink-0" />;
    if (clean.includes("OIL")) return <FiDroplet className="w-4 h-4 text-rose-600 shrink-0" />;
    if (clean.includes("DEFENCE")) return <FiShield className="w-4 h-4 text-violet-600 shrink-0" />;
    if (clean.includes("MEDIA")) return <FiTv className="w-4 h-4 text-pink-500 shrink-0" />;
    if (clean.includes("SERVICES")) return <FiActivity className="w-4 h-4 text-sky-500 shrink-0" />;
    return <FiCompass className={`${className} text-purple-600`} />;
}

// Heat shading class helper for return cells
function heatCellClass(v, isSelectedColumn = false) {
    const selectedRing = isSelectedColumn ? "ring-1 ring-inset ring-line" : "";
    if (v == null || !Number.isFinite(v)) {
        return `text-fg-subtle ${selectedRing}`;
    }
    let bg = "";
    if (v > 4.0) bg = "bg-emerald-500/20";
    else if (v > 1.5) bg = "bg-emerald-500/12";
    else if (v > 0) bg = "bg-emerald-500/6";
    else if (v < -4.0) bg = "bg-rose-500/20";
    else if (v < -1.5) bg = "bg-rose-500/12";
    else if (v < 0) bg = "bg-rose-500/6";

    const text = v > 0 ? "text-up" : v < 0 ? "text-down" : "text-fg-subtle";
    return `${bg} ${text} ${selectedRing}`;
}

export default function SectorPerformance() {
    const navigate = useNavigate();
    const [keyIndicesOpen, setKeyIndicesOpen] = useState(false);
    const [selectedKeyIndex, setSelectedKeyIndex] = useState("Nifty 50");
    const keyIndicesRef = useRef(null);

    const [dataMode, setDataMode] = useState("live"); // 'live' | 'historical'
    const [historicalDateInput, setHistoricalDateInput] = useState("");
    const [appliedHistoricalDate, setAppliedHistoricalDate] = useState("");
    const [availableDates, setAvailableDates] = useState([]);
    const [resolvedDate, setResolvedDate] = useState("");
    const [dataView, setDataView] = useState("returns"); // 'returns' | 'ohlc'

    const [tf, setTf] = useState("1D");
    const [searchQuery, setSearchQuery] = useState("");
    const [sortKey, setSortKey] = useState("1D");
    const [sortDir, setSortDir] = useState("desc");
    const [viewMode, setViewMode] = useState("split"); // 'split' | 'table' | 'chart'
    const [sectorRows, setSectorRows] = useState([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(null);

    // Right-side constituent stocks drawer state
    const [selectedSectorKey, setSelectedSectorKey] = useState(null);
    const [sectorStocksMap, setSectorStocksMap] = useState({});
    const [stocksLoading, setStocksLoading] = useState(false);
    const [stocksError, setStocksError] = useState(null);
    const [stockFilter, setStockFilter] = useState("all"); // 'all' | 'gainers' | 'losers'
    const [stockSortKey, setStockSortKey] = useState("pChange"); // 'pChange' | 'price' | 'symbol'
    const [stockSortDir, setStockSortDir] = useState("desc"); // 'desc' | 'asc'
    const [stockQuery, setStockQuery] = useState("");

    const loadSectorData = useCallback(
        (overrideMode = dataMode, overrideDate = appliedHistoricalDate) => {
            setLoading(true);
            setLoadError(null);
            fetchSectorPerformance({
                mode: overrideMode,
                date: overrideMode === "historical" ? overrideDate : "",
            })
                .then((res) => {
                    setSectorRows(res?.sectors || []);
                    if (Array.isArray(res?.availableDates) && res.availableDates.length) {
                        setAvailableDates(res.availableDates);
                        setHistoricalDateInput((prev) => prev || res.availableDates[0]);
                    }
                    setResolvedDate(res?.resolvedDate || "");
                    if (overrideMode === "historical" && !overrideDate && res?.resolvedDate) {
                        setHistoricalDateInput(res.resolvedDate);
                        setAppliedHistoricalDate(res.resolvedDate);
                    }
                })
                .catch((err) => {
                    console.error("[SectorPerformance] Failed to load sector performance:", err);
                    setLoadError(err.message || "Failed to load sector performance");
                })
                .finally(() => setLoading(false));
        },
        [dataMode, appliedHistoricalDate]
    );

    useEffect(() => {
        loadSectorData(dataMode, appliedHistoricalDate);
        if (dataMode !== "live") return undefined;
        const interval = setInterval(() => loadSectorData("live", ""), 60000);
        return () => clearInterval(interval);
    }, [dataMode, appliedHistoricalDate, loadSectorData]);

    const activeDateParam = dataMode === "historical" ? resolvedDate || appliedHistoricalDate : "";

    const getStocksCacheKey = useCallback(
        (sectorKey) => (dataMode === "historical" && activeDateParam ? `${sectorKey}@${activeDateParam}` : sectorKey),
        [dataMode, activeDateParam]
    );

    useEffect(() => {
        if (!selectedSectorKey) return;
        const onKey = (e) => {
            if (e.key === "Escape") setSelectedSectorKey(null);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [selectedSectorKey]);

    const openSectorStocks = useCallback(
        (sector) => {
            if (!sector) return;
            setSelectedSectorKey(sector.key);
            setStockFilter("all");
            setStockQuery("");
            setStocksError(null);
            const cacheKey = getStocksCacheKey(sector.key);
            if (sectorStocksMap[cacheKey]) return;

            setStocksLoading(true);
            fetchProfitHunterSectorStocks(sector.key, { date: activeDateParam })
                .then((res) => {
                    setSectorStocksMap((prev) => ({
                        ...prev,
                        [cacheKey]: res?.stocks || [],
                    }));
                })
                .catch((err) => setStocksError(err.message || "Failed to load sector stocks"))
                .finally(() => setStocksLoading(false));
        },
        [sectorStocksMap, getStocksCacheKey, activeDateParam]
    );

    // Reload open drawer automatically when mode/date changes
    useEffect(() => {
        if (!selectedSectorKey) return;
        const cacheKey = getStocksCacheKey(selectedSectorKey);
        if (sectorStocksMap[cacheKey]) return;
        setStocksLoading(true);
        setStocksError(null);
        fetchProfitHunterSectorStocks(selectedSectorKey, { date: activeDateParam })
            .then((res) => {
                setSectorStocksMap((prev) => ({
                    ...prev,
                    [cacheKey]: res?.stocks || [],
                }));
            })
            .catch((err) => setStocksError(err.message || "Failed to load sector stocks"))
            .finally(() => setStocksLoading(false));
    }, [selectedSectorKey, activeDateParam, getStocksCacheKey, sectorStocksMap]);

    const refreshActiveSectorStocks = useCallback(() => {
        if (!selectedSectorKey) return;
        const cacheKey = getStocksCacheKey(selectedSectorKey);
        setStocksLoading(true);
        setStocksError(null);
        fetchProfitHunterSectorStocks(selectedSectorKey, { date: activeDateParam })
            .then((res) => {
                setSectorStocksMap((prev) => ({
                    ...prev,
                    [cacheKey]: res?.stocks || [],
                }));
            })
            .catch((err) => setStocksError(err.message || "Failed to load sector stocks"))
            .finally(() => setStocksLoading(false));
    }, [selectedSectorKey, getStocksCacheKey, activeDateParam]);

    const rows = sectorRows;
    const selectedSector = useMemo(
        () => rows.find((r) => r.key === selectedSectorKey) || null,
        [rows, selectedSectorKey]
    );

    // Close Key Indices dropdown on outside click or Escape
    useEffect(() => {
        if (!keyIndicesOpen) return undefined;
        function handleClickOutside(e) {
            if (keyIndicesRef.current && !keyIndicesRef.current.contains(e.target)) {
                setKeyIndicesOpen(false);
            }
        }
        function handleEsc(e) {
            if (e.key === "Escape") setKeyIndicesOpen(false);
        }
        document.addEventListener("mousedown", handleClickOutside);
        window.addEventListener("keydown", handleEsc);
        return () => {
            document.removeEventListener("mousedown", handleClickOutside);
            window.removeEventListener("keydown", handleEsc);
        };
    }, [keyIndicesOpen]);

    function handleSelectKeyIndex(item) {
        setSelectedKeyIndex(item.label);
        setKeyIndicesOpen(false);
        if (item.route) {
            navigate(item.route);
            return;
        }
        if (item.sectorKey) {
            const match = sectorRows.find((r) => r.key === item.sectorKey);
            if (match) {
                openSectorStocks(match);
                return;
            }
        }
        if (item.symbol) {
            navigate(getEquityChartHref(item.symbol, item.label));
        }
    }

    function switchMode(nextMode) {
        if (nextMode === dataMode) return;
        if (nextMode === "historical") {
            const defaultHistDate = historicalDateInput || availableDates[1] || availableDates[0] || "";
            setHistoricalDateInput(defaultHistDate);
            setAppliedHistoricalDate(defaultHistDate);
        }
        setDataMode(nextMode);
    }

    function applyHistoricalDate(nextDate) {
        const target = nextDate || historicalDateInput;
        if (!target) return;
        setHistoricalDateInput(target);
        setAppliedHistoricalDate(target);
        if (dataMode !== "historical") {
            setDataMode("historical");
        } else if (target === appliedHistoricalDate) {
            loadSectorData("historical", target);
        }
    }

    // Previous / Next trading session navigation for Historical mode (availableDates is newest-first)
    const { prevSessionDate, nextSessionDate } = useMemo(() => {
        if (!availableDates.length) return { prevSessionDate: null, nextSessionDate: null };
        const anchor = resolvedDate || appliedHistoricalDate || historicalDateInput;
        let idx = availableDates.indexOf(anchor);
        if (idx === -1 && anchor) {
            idx = availableDates.findIndex((d) => d <= anchor);
        }
        if (idx === -1) return { prevSessionDate: null, nextSessionDate: null };
        return {
            prevSessionDate: idx + 1 < availableDates.length ? availableDates[idx + 1] : null,
            nextSessionDate: idx > 0 ? availableDates[idx - 1] : null,
        };
    }, [availableDates, resolvedDate, appliedHistoricalDate, historicalDateInput]);

    // Benchmark (Nifty 50) return for the selected timeframe
    const niftyBenchmark = useMemo(() => {
        const nifty = rows.find((r) => r.key === "NIFTY_50" || r.label.includes("NIFTY 50"));
        return nifty && nifty.returns?.[tf] != null ? nifty.returns[tf] : 0;
    }, [rows, tf]);

    function selectTimeframe(next) {
        setTf(next);
        setSortKey(next);
        setSortDir("desc");
    }

    function toggleSort(key) {
        if (sortKey === key) {
            setSortDir((d) => (d === "desc" ? "asc" : "desc"));
        } else {
            setSortKey(key);
            setSortDir(key === "name" || key === "category" ? "asc" : "desc");
        }
    }

    // Filter by search query
    const filteredRows = useMemo(() => {
        return rows.filter((r) => {
            return (
                !searchQuery.trim() ||
                r.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
                r.category.toLowerCase().includes(searchQuery.toLowerCase()) ||
                (r.short && r.short.toLowerCase().includes(searchQuery.toLowerCase()))
            );
        });
    }, [rows, searchQuery]);

    // Sorted rows for table
    const sortedRows = useMemo(() => {
        const list = [...filteredRows];
        list.sort((a, b) => {
            let cmp;
            if (sortKey === "name") {
                cmp = a.label.localeCompare(b.label);
            } else if (sortKey === "category") {
                cmp = a.category.localeCompare(b.category);
            } else if (sortKey === "price" || sortKey === "open" || sortKey === "high" || sortKey === "low" || sortKey === "prevClose" || sortKey === "change") {
                cmp = (Number(a[sortKey]) || 0) - (Number(b[sortKey]) || 0);
            } else if (sortKey === "vsNifty") {
                const diffA = (a.returns?.[tf] ?? -9999) - niftyBenchmark;
                const diffB = (b.returns?.[tf] ?? -9999) - niftyBenchmark;
                cmp = diffA - diffB;
            } else {
                const va = a.returns?.[sortKey];
                const vb = b.returns?.[sortKey];
                if (va == null && vb == null) return 0;
                if (va == null) return 1;
                if (vb == null) return -1;
                cmp = va - vb;
            }
            return sortDir === "asc" ? cmp : -cmp;
        });
        return list;
    }, [filteredRows, sortKey, sortDir, tf, niftyBenchmark]);

    // Bar chart is ordered by the selected timeframe, best → worst
    const barRows = useMemo(() => {
        return [...filteredRows].sort((a, b) => {
            const va = a.returns?.[tf];
            const vb = b.returns?.[tf];
            if (va == null && vb == null) return 0;
            if (va == null) return 1;
            if (vb == null) return -1;
            return vb - va;
        });
    }, [filteredRows, tf]);

    const maxAbs = useMemo(() => {
        const vals = filteredRows.map((r) => Math.abs(r.returns?.[tf] ?? 0));
        return Math.max(...vals, Math.abs(niftyBenchmark), 0.5);
    }, [filteredRows, tf, niftyBenchmark]);

    // Market Breadth metrics
    const advancing = useMemo(() => rows.filter((r) => (r.returns?.[tf] ?? 0) > 0).length, [rows, tf]);
    const declining = useMemo(() => rows.filter((r) => (r.returns?.[tf] ?? 0) < 0).length, [rows, tf]);
    const breadthRatio = useMemo(() => {
        const total = advancing + declining;
        return total > 0 ? Math.round((advancing / total) * 100) : 50;
    }, [advancing, declining]);

    const best = barRows[0];
    const worst = barRows[barRows.length - 1];
    const beatingNiftyCount = useMemo(() => {
        return rows.filter((r) => (r.returns?.[tf] ?? -9999) > niftyBenchmark).length;
    }, [rows, tf, niftyBenchmark]);

    const activeStocksCacheKey = selectedSector ? getStocksCacheKey(selectedSector.key) : null;
    const rawActiveSectorStocks = useMemo(
        () => (activeStocksCacheKey ? sectorStocksMap[activeStocksCacheKey] || [] : []),
        [activeStocksCacheKey, sectorStocksMap]
    );
    const activeStocksPdhCount = useMemo(
        () => rawActiveSectorStocks.filter((st) => st.crossedAbovePdh).length,
        [rawActiveSectorStocks]
    );
    const activeStocksPdlCount = useMemo(
        () => rawActiveSectorStocks.filter((st) => st.crossedBelowPdl).length,
        [rawActiveSectorStocks]
    );
    const activeSectorStocks = useMemo(() => {
        if (!activeStocksCacheKey) return [];
        return rawActiveSectorStocks
            .filter((st) => {
                if (stockFilter === "gainers" && !(st.pChange > 0)) return false;
                if (stockFilter === "losers" && !(st.pChange < 0)) return false;
                if (stockFilter === "pdh" && !st.crossedAbovePdh) return false;
                if (stockFilter === "pdl" && !st.crossedBelowPdl) return false;
                if (stockQuery.trim() && !st.symbol.toLowerCase().includes(stockQuery.trim().toLowerCase())) {
                    return false;
                }
                return true;
            })
            .slice()
            .sort((a, b) => {
                let cmp;
                if (stockSortKey === "symbol") {
                    cmp = String(a.symbol || "").localeCompare(String(b.symbol || ""));
                } else if (stockSortKey === "price") {
                    cmp = (Number(a.price) || 0) - (Number(b.price) || 0);
                } else {
                    cmp = (Number(a.pChange) || 0) - (Number(b.pChange) || 0);
                }
                return stockSortDir === "asc" ? cmp : -cmp;
            });
    }, [activeStocksCacheKey, sectorStocksMap, stockFilter, stockSortKey, stockSortDir, stockQuery]);

    function sortIcon(key) {
        if (sortKey !== key) return null;
        return sortDir === "desc" ? <FiArrowDown size={11} className="shrink-0" /> : <FiArrowUp size={11} className="shrink-0" />;
    }

    return (
        <div className="mx-auto w-full max-w-[1440px] px-3 py-3 sm:px-6 sm:py-5 space-y-3.5 sm:space-y-4">
            {/* Market Breadth & Summary KPIs (Starts Directly at Cards) */}
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
                {/* KPI 1: Market Breadth */}
                <div className="rounded-xl border border-line bg-surface p-3 sm:p-4 shadow-xs min-w-0">
                    <div className="flex items-center justify-between gap-1 text-micro sm:text-xs text-fg-muted mb-1">
                        <span className="truncate">Breadth ({tf})</span>
                        <span className="font-mono tabular-nums text-micro sm:text-label text-fg-subtle shrink-0">
                            {breadthRatio}% Bull
                        </span>
                    </div>
                    <div className="flex items-baseline flex-wrap gap-x-1.5 gap-y-0.5">
                        <span className="text-sm sm:text-lg font-bold text-up font-mono tabular-nums">
                            {advancing}
                        </span>
                        <span className="text-micro sm:text-xs text-fg-subtle">Up</span>
                        <span className="text-fg-subtle text-xs">/</span>
                        <span className="text-sm sm:text-lg font-bold text-down font-mono tabular-nums">
                            {declining}
                        </span>
                        <span className="text-micro sm:text-xs text-fg-subtle">Down</span>
                    </div>
                    {/* Visual Segmented Breadth Bar */}
                    <div className="mt-2.5 h-1.5 w-full rounded-full bg-surface-raised overflow-hidden flex">
                        <div className="h-full bg-emerald-500 transition-all duration-300" style={{ width: `${breadthRatio}%` }} />
                        <div className="h-full bg-rose-500 transition-all duration-300" style={{ width: `${100 - breadthRatio}%` }} />
                    </div>
                </div>

                {/* KPI 2: Top Gainer (clickable to open stocks drawer) */}
                <button
                    type="button"
                    onClick={() => best && openSectorStocks(best)}
                    className="text-left rounded-xl border border-line bg-surface p-3 sm:p-4 shadow-xs hover:border-emerald-500/40 hover:bg-surface-hover transition cursor-pointer min-w-0"
                >
                    <div className="text-micro sm:text-xs text-fg-muted mb-1 truncate">Top Outperformer ({tf})</div>
                    {best ? (
                        <div>
                            <div className="flex items-center justify-between gap-1">
                                <span className="truncate text-xs sm:text-sm font-bold text-fg flex items-center gap-1.5 min-w-0" title={best.label}>
                                    <SectorIcon label={best.label} />
                                    <span className="truncate">{best.short || best.label}</span>
                                </span>
                                <span className="text-sm sm:text-lg font-bold text-up font-mono tabular-nums shrink-0">
                                    {best.returns?.[tf] == null ? "—" : formatPercent(best.returns[tf])}
                                </span>
                            </div>
                            <div className="mt-1 text-micro sm:text-label text-fg-subtle font-mono tabular-nums flex items-center justify-between gap-1">
                                <span className="truncate">₹{best.price ? Number(best.price).toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}</span>
                                <span className="text-micro text-emerald-600 dark:text-emerald-400 font-semibold inline-flex items-center gap-0.5 shrink-0">
                                    <span>Stocks</span>
                                    <FiChevronRight size={11} />
                                </span>
                            </div>
                        </div>
                    ) : (
                        <div className="text-sm font-bold text-fg-subtle">—</div>
                    )}
                </button>

                {/* KPI 3: Top Drag (clickable to open stocks drawer) */}
                <button
                    type="button"
                    onClick={() => worst && openSectorStocks(worst)}
                    className="text-left rounded-xl border border-line bg-surface p-3 sm:p-4 shadow-xs hover:border-rose-500/40 hover:bg-surface-hover transition cursor-pointer min-w-0"
                >
                    <div className="text-micro sm:text-xs text-fg-muted mb-1 truncate">Top Laggard ({tf})</div>
                    {worst ? (
                        <div>
                            <div className="flex items-center justify-between gap-1">
                                <span className="truncate text-xs sm:text-sm font-bold text-fg flex items-center gap-1.5 min-w-0" title={worst.label}>
                                    <SectorIcon label={worst.label} />
                                    <span className="truncate">{worst.short || worst.label}</span>
                                </span>
                                <span className="text-sm sm:text-lg font-bold text-down font-mono tabular-nums shrink-0">
                                    {worst.returns?.[tf] == null ? "—" : formatPercent(worst.returns[tf])}
                                </span>
                            </div>
                            <div className="mt-1 text-micro sm:text-label text-fg-subtle font-mono tabular-nums flex items-center justify-between gap-1">
                                <span className="truncate">₹{worst.price ? Number(worst.price).toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}</span>
                                <span className="text-micro text-rose-600 dark:text-rose-400 font-semibold inline-flex items-center gap-0.5 shrink-0">
                                    <span>Stocks</span>
                                    <FiChevronRight size={11} />
                                </span>
                            </div>
                        </div>
                    ) : (
                        <div className="text-sm font-bold text-fg-subtle">—</div>
                    )}
                </button>

                {/* KPI 4: Benchmark Nifty 50 */}
                <div className="rounded-xl border border-line bg-surface p-3 sm:p-4 shadow-xs min-w-0">
                    <div className="flex items-center justify-between gap-1 text-micro sm:text-xs text-fg-muted mb-1">
                        <span className="truncate">Nifty 50 ({tf})</span>
                        <span className="text-micro px-1.5 py-0.2 rounded-md bg-surface-raised font-bold text-fg-muted shrink-0">
                            Benchmark
                        </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-1">
                        <span className={`text-sm sm:text-lg font-bold font-mono tabular-nums ${niftyBenchmark >= 0 ? "text-up" : "text-down"}`}>
                            {formatPercent(niftyBenchmark)}
                        </span>
                        <span className="text-micro sm:text-label text-fg-muted truncate">
                            <strong className="text-fg font-mono tabular-nums">{beatingNiftyCount}</strong>/{rows.length} Beat
                        </span>
                    </div>
                    <div className="mt-2 text-micro text-fg-subtle flex items-center justify-between gap-1">
                        <span className="hidden sm:inline truncate">Reference anchor (100)</span>
                        <NavLink to="/equity-data/sector-rotation" className="text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1 shrink-0">
                            <span>RRG Cycles</span>
                            <FiArrowUp className="rotate-45" size={10} />
                        </NavLink>
                    </div>
                </div>
            </div>

            {/* Compact Controls Bar Below KPI Cards: Live/Historical + Date + Show Data Options */}
            <div className="rounded-xl border border-line bg-surface p-2.5 sm:p-3 shadow-xs space-y-2.5">
                <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
                    {/* Left: Live vs Historical Switch + Historical Date & Show Data */}
                    <div className="flex flex-wrap items-center gap-2">
                        {/* NSE | BSE Key Indices Dropdown (Market Map-style) */}
                        <div className="relative" ref={keyIndicesRef}>
                            <button
                                type="button"
                                onClick={() => setKeyIndicesOpen((o) => !o)}
                                aria-haspopup="menu"
                                aria-expanded={keyIndicesOpen}
                                className="inline-flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-muted px-3 py-1.5 text-xs font-bold text-fg hover:bg-surface-hover transition cursor-pointer min-w-[145px]"
                            >
                                <span className="truncate">{selectedKeyIndex}</span>
                                <FiChevronDown
                                    size={13}
                                    className={`text-amber-500 transition-transform shrink-0 ${keyIndicesOpen ? "rotate-180" : ""}`}
                                />
                            </button>

                            {keyIndicesOpen && (
                                <div
                                    role="menu"
                                    aria-label="Key Indices selector"
                                    className="absolute left-0 top-full mt-1.5 z-[65] w-[296px] sm:w-[330px] overflow-hidden rounded-xl border border-line bg-surface shadow-2xl"
                                >
                                    {/* Top 2-column NSE | BSE header */}
                                    <div className="grid grid-cols-2 border-b border-line bg-surface-muted text-center text-[11px] font-bold tracking-wide text-fg-muted">
                                        <div className="border-r border-line py-1.5">NSE</div>
                                        <div className="py-1.5">BSE</div>
                                    </div>
                                    {/* KEY INDICES sub-banner */}
                                    <div className="border-b border-line bg-surface-raised/60 py-1 text-center text-[10px] font-bold tracking-widest text-fg-subtle uppercase">
                                        KEY INDICES
                                    </div>
                                    {/* Two-column index list */}
                                    <div className="grid grid-cols-2 divide-x divide-line">
                                        <div className="py-1">
                                            {KEY_INDICES_NSE.map((item) => {
                                                const active = selectedKeyIndex === item.label;
                                                return (
                                                    <button
                                                        key={item.label}
                                                        type="button"
                                                        role="menuitem"
                                                        onClick={() => handleSelectKeyIndex(item)}
                                                        className={`w-full px-3 py-1.5 text-left text-xs font-semibold transition cursor-pointer truncate ${
                                                            active
                                                                ? "bg-surface-raised text-fg font-bold"
                                                                : "text-fg-muted hover:bg-surface-hover hover:text-fg"
                                                        }`}
                                                    >
                                                        {item.label}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                        <div className="py-1">
                                            {KEY_INDICES_BSE.map((item) => {
                                                const active = selectedKeyIndex === item.label;
                                                return (
                                                    <button
                                                        key={item.label}
                                                        type="button"
                                                        role="menuitem"
                                                        onClick={() => handleSelectKeyIndex(item)}
                                                        className={`w-full px-3 py-1.5 text-left text-xs font-semibold transition cursor-pointer truncate ${
                                                            active
                                                                ? "bg-surface-raised text-fg font-bold"
                                                                : "text-fg-muted hover:bg-surface-hover hover:text-fg"
                                                        }`}
                                                    >
                                                        {item.label}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="inline-flex rounded-xl border border-line bg-surface-muted p-0.5 shrink-0">
                            <button
                                type="button"
                                onClick={() => switchMode("live")}
                                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                                    dataMode === "live"
                                        ? "bg-emerald-600 text-white shadow-xs"
                                        : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                <span className={`w-1.5 h-1.5 rounded-full ${dataMode === "live" ? "bg-white animate-pulse" : "bg-emerald-500"}`} />
                                <span>Live</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => switchMode("historical")}
                                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                                    dataMode === "historical"
                                        ? "bg-blue-600 text-white shadow-xs"
                                        : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                <FiCalendar size={12} />
                                <span>Historical</span>
                            </button>
                        </div>

                        {dataMode === "historical" ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                                <div className="inline-flex items-center rounded-xl border border-line bg-surface p-0.5">
                                    <button
                                        type="button"
                                        onClick={() => prevSessionDate && applyHistoricalDate(prevSessionDate)}
                                        disabled={loading || !prevSessionDate}
                                        title={prevSessionDate ? `Previous session: ${formatSessionDate(prevSessionDate)}` : "No earlier session"}
                                        aria-label="Previous trading session"
                                        className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed transition"
                                    >
                                        <FiChevronLeft size={14} />
                                    </button>
                                    <input
                                        type="date"
                                        value={historicalDateInput}
                                        min={availableDates[availableDates.length - 1] || undefined}
                                        max={availableDates[0] || undefined}
                                        onChange={(e) => {
                                            if (e.target.value) applyHistoricalDate(e.target.value);
                                        }}
                                        aria-label="Select historical date"
                                        className="bg-transparent px-1.5 py-0.5 text-xs font-mono tabular-nums text-fg outline-none cursor-pointer"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => nextSessionDate && applyHistoricalDate(nextSessionDate)}
                                        disabled={loading || !nextSessionDate}
                                        title={nextSessionDate ? `Next session: ${formatSessionDate(nextSessionDate)}` : "Already on latest session"}
                                        aria-label="Next trading session"
                                        className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed transition"
                                    >
                                        <FiChevronRight size={14} />
                                    </button>
                                </div>
                                {loading && (
                                    <span className="text-micro font-semibold text-blue-600 dark:text-blue-400">
                                        Loading…
                                    </span>
                                )}
                                {!loading && resolvedDate && historicalDateInput && resolvedDate !== historicalDateInput && (
                                    <span
                                        className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-micro font-semibold text-amber-700 dark:text-amber-300"
                                        title="Selected date was a holiday/weekend; showing nearest prior trading session"
                                    >
                                        Showing {formatSessionDate(resolvedDate)}
                                    </span>
                                )}
                            </div>
                        ) : (
                            resolvedDate && (
                                <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-micro font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                                    Live · {formatSessionDate(resolvedDate)}
                                </span>
                            )
                        )}
                    </div>

                    {/* Right: Data Display Mode (Returns % vs OHLC) + View Layout + Search + Refresh */}
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex items-center rounded-xl border border-line bg-surface-raised p-0.5">
                            <button
                                type="button"
                                onClick={() => setDataView("returns")}
                                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                                    dataView === "returns" ? "bg-surface text-fg shadow-xs" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                Returns %
                            </button>
                            <button
                                type="button"
                                onClick={() => setDataView("ohlc")}
                                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                                    dataView === "ohlc" ? "bg-surface text-fg shadow-xs" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                OHLC &amp; Price
                            </button>
                        </div>

                        <div className="inline-flex items-center rounded-xl border border-line bg-surface-raised p-0.5">
                            <button
                                type="button"
                                onClick={() => setViewMode("split")}
                                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                                    viewMode === "split" ? "bg-surface text-fg shadow-xs" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                Split
                            </button>
                            <button
                                type="button"
                                onClick={() => setViewMode("table")}
                                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                                    viewMode === "table" ? "bg-surface text-fg shadow-xs" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                Table
                            </button>
                            <button
                                type="button"
                                onClick={() => setViewMode("chart")}
                                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                                    viewMode === "chart" ? "bg-surface text-fg shadow-xs" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                Bars
                            </button>
                        </div>

                        <button
                            type="button"
                            onClick={() => loadSectorData(dataMode, appliedHistoricalDate)}
                            disabled={loading}
                            aria-label="Refresh sector performance data"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover cursor-pointer shadow-xs disabled:opacity-50"
                        >
                            <FiRefreshCw size={13} className={loading ? "animate-spin text-emerald-600" : ""} />
                            <span className="hidden md:inline">Refresh</span>
                        </button>
                    </div>
                </div>

                {/* Second Slim Row: Timeframe Window + Search */}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-t border-line pt-2">
                    <div className="-mx-1 flex items-center gap-1 overflow-x-auto px-1 scrollbar-none">
                        {TIMEFRAMES.map((t) => (
                            <button
                                key={t}
                                type="button"
                                onClick={() => selectTimeframe(t)}
                                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition shrink-0 cursor-pointer ${
                                    tf === t
                                        ? "bg-emerald-600 text-white shadow-xs"
                                        : "border border-line bg-surface text-fg-muted hover:bg-surface-hover hover:text-fg"
                                }`}
                            >
                                {t}
                            </button>
                        ))}
                    </div>

                    <div className="relative flex-1 sm:flex-none sm:w-60">
                        <FiSearch size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle pointer-events-none" />
                        <input
                            type="text"
                            placeholder="Filter by sector..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full rounded-xl border border-line bg-surface pl-8 pr-7 py-1.5 text-xs text-fg placeholder:text-fg-subtle outline-none focus:border-emerald-500"
                        />
                        {searchQuery && (
                            <button
                                type="button"
                                onClick={() => setSearchQuery("")}
                                aria-label="Clear sector search"
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg text-micro cursor-pointer"
                            >
                                ✕
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {loadError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-down flex items-center justify-between gap-2">
                    <span>{loadError}</span>
                    <button
                        type="button"
                        onClick={() => loadSectorData(dataMode, appliedHistoricalDate)}
                        className="rounded-md border border-line bg-surface px-2.5 py-1 text-micro font-semibold text-fg hover:bg-surface-hover cursor-pointer"
                    >
                        Retry
                    </button>
                </div>
            )}

            {/* Main Content Area: Diverging Returns Bar Chart + Sortable Table */}
            <div className={`grid grid-cols-1 gap-4 sm:gap-5 items-start ${viewMode === "split" ? "lg:grid-cols-12" : ""}`}>
                {/* Diverging Bar Chart (Best to Worst — shows all sectors without bottom clipping) */}
                {(viewMode === "split" || viewMode === "chart") && (
                    <div className={`rounded-2xl border border-line bg-surface p-3 sm:p-4 shadow-xs ${viewMode === "split" ? "lg:col-span-5" : ""}`}>
                        <div className="flex items-center justify-between gap-2 mb-3 border-b border-line pb-2.5">
                            <div className="min-w-0">
                                <h2 className="text-sm font-bold text-fg flex items-center gap-2 flex-wrap">
                                    <span>Sector Ranking — {tf}</span>
                                    <span className="text-micro font-normal text-fg-muted">
                                        ({barRows.length} sectors)
                                    </span>
                                </h2>
                                <p className="text-label text-fg-muted truncate">
                                    Ordered highest outperformer to deepest drag
                                </p>
                            </div>
                            <span className="text-micro font-mono tabular-nums text-fg-subtle shrink-0">
                                ±{maxAbs.toFixed(1)}%
                            </span>
                        </div>

                        <div className="space-y-1.5">
                            {loading && barRows.length === 0 ? (
                                Array.from({ length: 10 }, (_, i) => (
                                    <div key={i} className="h-7 rounded-lg bg-surface-raised animate-pulse" />
                                ))
                            ) : (
                                barRows.map((r, rankIdx) => {
                                    const v = r.returns?.[tf];
                                    const numV = v == null ? 0 : v;
                                    const isPos = numV >= 0;
                                    const barWidthPct = v == null ? 0 : Math.min(50, (Math.abs(numV) / maxAbs) * 50);
                                    const beatsNifty = v != null && numV > niftyBenchmark;
                                    const benchLeftPct = Math.max(2, Math.min(98, 50 + (niftyBenchmark / maxAbs) * 50));

                                    const isSelected = selectedSector?.key === r.key;

                                    return (
                                        <button
                                            key={r.key}
                                            type="button"
                                            onClick={() => openSectorStocks(r)}
                                            className={`w-full flex items-center gap-1.5 sm:gap-2 text-xs px-1.5 py-1.5 rounded-lg transition cursor-pointer text-left ${
                                                isSelected
                                                    ? "bg-emerald-500/12 ring-1 ring-emerald-500/30"
                                                    : "hover:bg-surface-hover"
                                            }`}
                                        >
                                            {/* Rank & Sector Name */}
                                            <div className="w-24 sm:w-32 shrink-0 flex items-center gap-1.5 min-w-0" title={`${r.label} (${r.category})`}>
                                                <span className="text-micro font-mono tabular-nums text-fg-subtle w-4 text-right shrink-0">
                                                    {rankIdx + 1}
                                                </span>
                                                <SectorIcon label={r.label} />
                                                <span className="truncate font-semibold text-fg">
                                                    {r.short || r.label}
                                                </span>
                                            </div>

                                            {/* Diverging Horizontal Bar */}
                                            <div className="relative h-4 flex-1 min-w-[60px] rounded-sm bg-surface-muted border border-line overflow-hidden">
                                                {/* Center Zero Axis */}
                                                <span className="absolute left-1/2 top-0 h-full w-px bg-line z-10" />

                                                {/* Nifty Benchmark Dashed Indicator */}
                                                {niftyBenchmark !== 0 && (
                                                    <span
                                                        className="absolute top-0 h-full w-0.5 bg-blue-500/70 z-20 pointer-events-none"
                                                        style={{ left: `${benchLeftPct}%` }}
                                                        title={`Nifty 50: ${formatPercent(niftyBenchmark)}`}
                                                    />
                                                )}

                                                {/* Colored Diverging Fill */}
                                                <span
                                                    className={`absolute top-0 h-full transition-all duration-300 ${
                                                        isPos ? "bg-emerald-500 dark:bg-emerald-400" : "bg-rose-500 dark:bg-rose-400"
                                                    }`}
                                                    style={
                                                        isPos
                                                            ? { left: "50%", width: `${barWidthPct}%` }
                                                            : { right: "50%", width: `${barWidthPct}%` }
                                                    }
                                                />
                                            </div>

                                            {/* Return Value */}
                                            <div className="w-16 sm:w-18 shrink-0 text-right flex items-center justify-end gap-0.5 sm:gap-1">
                                                <span className={`font-mono tabular-nums font-bold text-micro sm:text-xs ${v == null ? "text-fg-subtle" : isPos ? "text-up" : "text-down"}`}>
                                                    {v == null ? "—" : formatPercent(v)}
                                                </span>
                                                {beatsNifty && (
                                                    <span className="text-micro text-emerald-600 dark:text-emerald-400" title="Outperforming Nifty 50">
                                                        ★
                                                    </span>
                                                )}
                                                <FiChevronRight size={12} className="text-fg-subtle shrink-0" />
                                            </div>
                                        </button>
                                    );
                                })
                            )}
                        </div>
                    </div>
                )}

                {/* Comprehensive Sector Performance Matrix (Mobile Cards + Desktop Table) */}
                {(viewMode === "split" || viewMode === "table") && (
                    <div className={`rounded-2xl border border-line bg-surface shadow-xs overflow-hidden flex flex-col ${viewMode === "split" ? "lg:col-span-7" : ""}`}>
                        <div className="p-3 sm:p-3.5 border-b border-line flex items-center justify-between gap-2 flex-wrap">
                            <div className="min-w-0">
                                <h2 className="text-sm font-bold text-fg flex items-center gap-2 flex-wrap">
                                    <span>Sector Performance Matrix</span>
                                    <span className="text-micro px-2 py-0.5 rounded-full bg-surface-raised font-bold text-fg-muted">
                                        {sortedRows.length} indices
                                    </span>
                                </h2>
                                <p className="text-label text-fg-muted truncate">
                                    Tap any sector to open stocks on the right
                                </p>
                            </div>

                            <div className="flex items-center gap-1 text-label text-fg-subtle shrink-0">
                                <span className="inline-block w-2.5 h-2.5 rounded-xs bg-emerald-500/20 mr-1" />
                                <span>Gain</span>
                                <span className="inline-block w-2.5 h-2.5 rounded-xs bg-rose-500/20 ml-2 mr-1" />
                                <span>Loss</span>
                            </div>
                        </div>

                        {/* Mobile Card List (< sm) */}
                        <div className="sm:hidden p-2.5 space-y-2">
                            {loading && sortedRows.length === 0 ? (
                                Array.from({ length: 6 }, (_, idx) => (
                                    <div key={idx} className="h-24 rounded-xl bg-surface-raised animate-pulse" />
                                ))
                            ) : sortedRows.length === 0 ? (
                                <div className="py-8 text-center text-xs text-fg-subtle italic">
                                    No sectors match your search or filter.
                                </div>
                            ) : (
                                sortedRows.map((r) => {
                                    const activeVal = r.returns?.[tf];
                                    const diffVsNifty = activeVal != null ? activeVal - niftyBenchmark : null;
                                    const isNiftyItself = r.key === "NIFTY_50" || r.label === "NIFTY 50";
                                    const isSelected = selectedSector?.key === r.key;

                                    return (
                                        <button
                                            key={r.key}
                                            type="button"
                                            onClick={() => openSectorStocks(r)}
                                            className={`w-full text-left rounded-xl border p-3 transition cursor-pointer space-y-2 ${
                                                isSelected
                                                    ? "border-emerald-500 bg-emerald-500/10"
                                                    : "border-line bg-surface-muted/40 hover:bg-surface-hover"
                                            }`}
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-2 min-w-0">
                                                    <SectorIcon label={r.label} />
                                                    <div className="min-w-0">
                                                        <div className="text-xs font-bold text-fg truncate">{r.label}</div>
                                                        <div className="text-micro text-fg-subtle truncate">{r.category}</div>
                                                    </div>
                                                </div>

                                                <div className="flex items-center gap-2 shrink-0">
                                                    <div className="text-right font-mono tabular-nums">
                                                        <div className="text-xs font-bold text-fg">
                                                            ₹{r.price ? Number(r.price).toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}
                                                        </div>
                                                        <div className={`text-micro font-bold ${activeVal == null ? "text-fg-subtle" : activeVal >= 0 ? "text-up" : "text-down"}`}>
                                                            {tf}: {activeVal == null ? "—" : formatPercent(activeVal)}
                                                        </div>
                                                    </div>
                                                    <FiChevronRight size={14} className="text-fg-subtle" />
                                                </div>
                                            </div>

                                            {dataView === "ohlc" ? (
                                                <div className="grid grid-cols-4 gap-1.5 rounded-lg border border-line bg-surface p-2 text-micro font-mono tabular-nums">
                                                    <div>
                                                        <span className="block text-fg-subtle">O</span>
                                                        <span className="font-semibold text-fg">{r.open != null ? formatPrice(r.open) : "—"}</span>
                                                    </div>
                                                    <div>
                                                        <span className="block text-fg-subtle">H</span>
                                                        <span className="font-semibold text-up">{r.high != null ? formatPrice(r.high) : "—"}</span>
                                                    </div>
                                                    <div>
                                                        <span className="block text-fg-subtle">L</span>
                                                        <span className="font-semibold text-down">{r.low != null ? formatPrice(r.low) : "—"}</span>
                                                    </div>
                                                    <div className="text-right">
                                                        <span className="block text-fg-subtle">Prev</span>
                                                        <span className="font-semibold text-fg">{r.prevClose != null ? formatPrice(r.prevClose) : "—"}</span>
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="grid grid-cols-5 gap-1 text-center font-mono tabular-nums text-micro">
                                                    {["1D", "1W", "1M", "1Y"].map((k) => {
                                                        const v = r.returns?.[k];
                                                        return (
                                                            <div key={k} className={`rounded-md py-1 px-1 border border-line ${heatCellClass(v, tf === k)}`}>
                                                                <span className="block text-fg-subtle font-sans text-micro">{k}</span>
                                                                <span className="font-bold">{v == null ? "—" : formatPercent(v)}</span>
                                                            </div>
                                                        );
                                                    })}
                                                    <div className="rounded-md py-1 px-1 border border-line bg-surface">
                                                        <span className="block text-fg-subtle font-sans text-micro">vs N50</span>
                                                        <span className={`font-bold ${isNiftyItself || diffVsNifty == null ? "text-fg-subtle" : diffVsNifty >= 0 ? "text-up" : "text-down"}`}>
                                                            {isNiftyItself ? "Ref" : diffVsNifty == null ? "—" : `${diffVsNifty >= 0 ? "+" : ""}${diffVsNifty.toFixed(1)}%`}
                                                        </span>
                                                    </div>
                                                </div>
                                            )}
                                        </button>
                                    );
                                })
                            )}
                        </div>

                        {/* Desktop Table (sm+) */}
                        <div className="hidden sm:block overflow-x-auto">
                            <table className="w-full text-left text-xs">
                                <thead className="border-b border-line bg-surface-muted text-fg-muted">
                                    <tr>
                                        <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">
                                            <button
                                                type="button"
                                                onClick={() => toggleSort("name")}
                                                className="inline-flex items-center gap-1 hover:text-fg cursor-pointer"
                                            >
                                                <span>Sector Index</span>
                                                {sortIcon("name")}
                                            </button>
                                        </th>
                                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">
                                            <button
                                                type="button"
                                                onClick={() => toggleSort("price")}
                                                className="inline-flex items-center gap-1 hover:text-fg cursor-pointer ml-auto"
                                            >
                                                <span>{dataMode === "historical" ? "Close (₹)" : "LTP (₹)"}</span>
                                                {sortIcon("price")}
                                            </button>
                                        </th>
                                        {dataView === "ohlc" ? (
                                            <>
                                                <th className="px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                                                    <button type="button" onClick={() => toggleSort("open")} className="inline-flex items-center gap-0.5 hover:text-fg cursor-pointer ml-auto">
                                                        <span>Open</span>
                                                        {sortIcon("open")}
                                                    </button>
                                                </th>
                                                <th className="px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                                                    <button type="button" onClick={() => toggleSort("high")} className="inline-flex items-center gap-0.5 hover:text-fg cursor-pointer ml-auto">
                                                        <span>High</span>
                                                        {sortIcon("high")}
                                                    </button>
                                                </th>
                                                <th className="px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                                                    <button type="button" onClick={() => toggleSort("low")} className="inline-flex items-center gap-0.5 hover:text-fg cursor-pointer ml-auto">
                                                        <span>Low</span>
                                                        {sortIcon("low")}
                                                    </button>
                                                </th>
                                                <th className="px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                                                    <button type="button" onClick={() => toggleSort("prevClose")} className="inline-flex items-center gap-0.5 hover:text-fg cursor-pointer ml-auto">
                                                        <span>Prev Close</span>
                                                        {sortIcon("prevClose")}
                                                    </button>
                                                </th>
                                                <th className="px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                                                    <button type="button" onClick={() => toggleSort("change")} className="inline-flex items-center gap-0.5 hover:text-fg cursor-pointer ml-auto">
                                                        <span>Chg (₹)</span>
                                                        {sortIcon("change")}
                                                    </button>
                                                </th>
                                                <th className="px-2.5 py-2.5 text-right font-semibold whitespace-nowrap text-emerald-600 dark:text-emerald-400">
                                                    <button type="button" onClick={() => toggleSort("1D")} className="inline-flex items-center gap-0.5 hover:text-fg cursor-pointer ml-auto">
                                                        <span>Chg %</span>
                                                        {sortIcon("1D")}
                                                    </button>
                                                </th>
                                            </>
                                        ) : (
                                            TIMEFRAMES.map((t) => (
                                                <th
                                                    key={t}
                                                    className={`px-2.5 py-2.5 text-right font-semibold whitespace-nowrap ${
                                                        tf === t ? "text-emerald-600 dark:text-emerald-400 font-bold bg-surface-raised/80" : ""
                                                    }`}
                                                >
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleSort(t)}
                                                        className="inline-flex items-center gap-0.5 hover:text-fg cursor-pointer ml-auto"
                                                    >
                                                        <span>{t}</span>
                                                        {sortIcon(t)}
                                                    </button>
                                                </th>
                                            ))
                                        )}
                                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap" title={`Outperformance vs Nifty 50 over ${tf}`}>
                                            <button
                                                type="button"
                                                onClick={() => toggleSort("vsNifty")}
                                                className="inline-flex items-center gap-1 hover:text-fg cursor-pointer ml-auto"
                                            >
                                                <span>vs Nifty</span>
                                                {sortIcon("vsNifty")}
                                            </button>
                                        </th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-line">
                                    {loading && sortedRows.length === 0 ? (
                                        Array.from({ length: 8 }, (_, idx) => (
                                            <tr key={idx}>
                                                <td colSpan={10} className="px-3.5 py-2.5">
                                                    <div className="h-6 rounded bg-surface-raised animate-pulse" />
                                                </td>
                                            </tr>
                                        ))
                                    ) : sortedRows.length === 0 ? (
                                        <tr>
                                            <td colSpan={10} className="px-4 py-8 text-center text-xs text-fg-subtle italic">
                                                No sectors match your search or filter.
                                            </td>
                                        </tr>
                                    ) : (
                                        sortedRows.map((r) => {
                                            const activeVal = r.returns?.[tf];
                                            const diffVsNifty = activeVal != null ? activeVal - niftyBenchmark : null;
                                            const isNiftyItself = r.key === "NIFTY_50" || r.label === "NIFTY 50";
                                            const isSelected = selectedSector?.key === r.key;

                                            return (
                                                <tr
                                                    key={r.key}
                                                    onClick={() => openSectorStocks(r)}
                                                    className={`transition group cursor-pointer ${
                                                        isSelected ? "bg-emerald-500/10" : "hover:bg-surface-hover"
                                                    }`}
                                                    title={`Click to open ${r.label} stocks on right`}
                                                >
                                                    {/* Sector Name & Icon */}
                                                    <td className="px-3.5 py-2.5">
                                                        <div className="flex items-center gap-2 min-w-0">
                                                            <SectorIcon label={r.label} />
                                                            <div className="min-w-0 flex-1 truncate">
                                                                <div className="font-bold text-fg group-hover:text-emerald-600 transition flex items-center gap-1.5">
                                                                    <span className="truncate">{r.label}</span>
                                                                    {r.isLive && (
                                                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" title="Live market quote" />
                                                                    )}
                                                                </div>
                                                                <div className="text-micro text-fg-subtle truncate">
                                                                    {r.category}
                                                                </div>
                                                            </div>
                                                            <FiChevronRight size={13} className="text-fg-subtle opacity-0 group-hover:opacity-100 transition shrink-0" />
                                                        </div>
                                                    </td>

                                                    {/* LTP / Close */}
                                                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-fg font-medium">
                                                        {r.price ? Number(r.price).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}
                                                    </td>

                                                    {dataView === "ohlc" ? (
                                                        <>
                                                            <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-fg-muted">
                                                                {r.open != null ? formatPrice(r.open) : "—"}
                                                            </td>
                                                            <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-up">
                                                                {r.high != null ? formatPrice(r.high) : "—"}
                                                            </td>
                                                            <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-down">
                                                                {r.low != null ? formatPrice(r.low) : "—"}
                                                            </td>
                                                            <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-fg-muted">
                                                                {r.prevClose != null ? formatPrice(r.prevClose) : "—"}
                                                            </td>
                                                            <td className={`px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold ${(r.change ?? 0) >= 0 ? "text-up" : "text-down"}`}>
                                                                {r.change != null ? `${r.change >= 0 ? "+" : ""}${r.change.toFixed(2)}` : "—"}
                                                            </td>
                                                            <td className={`px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold ${heatCellClass(r.returns?.["1D"], true)}`}>
                                                                {r.returns?.["1D"] == null ? "—" : formatPercent(r.returns["1D"])}
                                                            </td>
                                                        </>
                                                    ) : (
                                                        TIMEFRAMES.map((t) => {
                                                            const val = r.returns?.[t];
                                                            const isSelectedTf = tf === t;
                                                            return (
                                                                <td
                                                                    key={t}
                                                                    className={`px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold ${heatCellClass(
                                                                        val,
                                                                        isSelectedTf
                                                                    )}`}
                                                                >
                                                                    {val == null ? "—" : formatPercent(val)}
                                                                </td>
                                                            );
                                                        })
                                                    )}

                                                    {/* Relative vs Nifty 50 */}
                                                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">
                                                        {isNiftyItself ? (
                                                            <span className="text-fg-subtle text-micro font-medium">Benchmark</span>
                                                        ) : diffVsNifty == null ? (
                                                            <span className="text-fg-subtle">—</span>
                                                        ) : (
                                                            <span className={diffVsNifty >= 0 ? "text-up font-bold" : "text-down"}>
                                                                {diffVsNifty >= 0 ? `+${diffVsNifty.toFixed(2)}%` : `${diffVsNifty.toFixed(2)}%`}
                                                            </span>
                                                        )}
                                                    </td>
                                                </tr>
                                            );
                                        })
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
            </div>

            {/* Right-Side Sector Constituent Stocks Drawer */}
            {selectedSector && (
                <div
                    className="fixed inset-0 z-[80] flex justify-end bg-black/45 backdrop-blur-xs"
                    onClick={() => setSelectedSectorKey(null)}
                >
                    <aside
                        role="dialog"
                        aria-modal="true"
                        aria-label={`${selectedSector.label} constituent stocks`}
                        onClick={(e) => e.stopPropagation()}
                        className="h-full w-full sm:w-[460px] lg:w-[540px] flex flex-col border-l border-line bg-surface shadow-2xl overflow-hidden"
                    >
                        {/* Drawer Header */}
                        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5 shrink-0">
                            <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                    <SectorIcon label={selectedSector.label} />
                                    <h2 className="text-base sm:text-lg font-bold text-fg truncate">
                                        {selectedSector.label}
                                    </h2>
                                    <PdhPdlBadge item={selectedSector} />
                                    <span className="rounded-md border border-line bg-surface-muted px-2 py-0.5 text-micro font-mono tabular-nums font-bold text-fg">
                                        ₹{selectedSector.price ? formatPrice(selectedSector.price) : "—"}
                                        <span className={`ml-1.5 ${(selectedSector.returns?.[tf] ?? 0) >= 0 ? "text-up" : "text-down"}`}>
                                            {selectedSector.returns?.[tf] == null ? "—" : formatPercent(selectedSector.returns[tf])}
                                        </span>
                                    </span>
                                </div>
                                <p className="mt-0.5 text-micro text-fg-muted">
                                    {selectedSector.category} · {rawActiveSectorStocks.length || "Constituent"} Stocks
                                    {dataMode === "historical" && resolvedDate ? ` · ${formatSessionDate(resolvedDate)}` : " · Live"}
                                    {selectedSector.pdh > 0 && selectedSector.pdl > 0 && (
                                        <span className="ml-1.5 font-mono tabular-nums text-fg-subtle">
                                            · PDH ₹{formatPrice(selectedSector.pdh)} / PDL ₹{formatPrice(selectedSector.pdl)}
                                        </span>
                                    )}
                                </p>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                    type="button"
                                    onClick={refreshActiveSectorStocks}
                                    disabled={stocksLoading}
                                    aria-label="Refresh sector stocks"
                                    className="rounded-lg border border-line bg-surface p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg disabled:opacity-50 cursor-pointer"
                                    title="Refresh stocks"
                                >
                                    <FiRefreshCw size={14} className={stocksLoading ? "animate-spin text-emerald-600" : ""} />
                                </button>
                                <a
                                    href={getEquityChartHref(selectedSector.key, selectedSector.label)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition whitespace-nowrap"
                                    title="Open full-screen Equity chart with PDH & PDL"
                                >
                                    <span>Chart</span>
                                    <FiExternalLink size={12} />
                                </a>
                                <button
                                    type="button"
                                    onClick={() => setSelectedSectorKey(null)}
                                    aria-label="Close sector stocks drawer"
                                    className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer"
                                >
                                    <FiX size={18} />
                                </button>
                            </div>
                        </div>

                        {/* Inner Filter, Sort (Asc/Desc) & Search */}
                        <div className="space-y-2 border-b border-line bg-surface-muted/50 px-4 py-2.5 sm:px-5 shrink-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1">
                                    {[
                                        { id: "all", label: "All" },
                                        { id: "gainers", label: "Gainers" },
                                        { id: "losers", label: "Losers" },
                                        { id: "pdh", label: `PDH (${activeStocksPdhCount})`, tone: "emerald" },
                                        { id: "pdl", label: `PDL (${activeStocksPdlCount})`, tone: "rose" },
                                    ].map((f) => {
                                        const isActive = stockFilter === f.id;
                                        const activeClass =
                                            f.tone === "rose"
                                                ? "bg-rose-600 text-white"
                                                : "bg-emerald-600 text-white";
                                        const idleClass =
                                            f.tone === "emerald"
                                                ? "bg-surface border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
                                                : f.tone === "rose"
                                                    ? "bg-surface border border-rose-500/30 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10"
                                                    : "bg-surface border border-line text-fg-muted hover:text-fg";
                                        return (
                                            <button
                                                key={f.id}
                                                type="button"
                                                onClick={() => setStockFilter(f.id)}
                                                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-micro font-semibold cursor-pointer transition whitespace-nowrap ${
                                                    isActive ? activeClass : idleClass
                                                }`}
                                            >
                                                {f.id === "pdh" && <FiArrowUpRight size={11} aria-hidden="true" />}
                                                {f.id === "pdl" && <FiArrowDownRight size={11} aria-hidden="true" />}
                                                <span>{f.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>

                                <div className="relative flex-1 sm:flex-none sm:w-44">
                                    <FiSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" size={12} />
                                    <input
                                        type="text"
                                        value={stockQuery}
                                        onChange={(e) => setStockQuery(e.target.value)}
                                        placeholder="Search stock…"
                                        className="w-full rounded-md border border-line bg-surface py-1 pl-7 pr-2 text-xs text-fg placeholder:text-fg-subtle focus:border-emerald-500 focus:outline-none"
                                    />
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-1">
                                    <span className="text-micro font-semibold text-fg-subtle mr-1">Sort:</span>
                                    {[
                                        { id: "pChange", label: "% Chg" },
                                        { id: "price", label: "LTP" },
                                        { id: "symbol", label: "Name" },
                                    ].map((s) => {
                                        const isActive = stockSortKey === s.id;
                                        return (
                                            <button
                                                key={s.id}
                                                type="button"
                                                onClick={() => {
                                                    if (isActive) {
                                                        setStockSortDir((d) => (d === "desc" ? "asc" : "desc"));
                                                    } else {
                                                        setStockSortKey(s.id);
                                                        setStockSortDir(s.id === "symbol" ? "asc" : "desc");
                                                    }
                                                }}
                                                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-micro font-semibold cursor-pointer transition ${
                                                    isActive
                                                        ? "bg-surface-raised border border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                                                        : "bg-surface border border-line text-fg-muted hover:text-fg"
                                                }`}
                                            >
                                                <span>{s.label}</span>
                                                {isActive && (stockSortDir === "asc" ? <FiArrowUp size={10} /> : <FiArrowDown size={10} />)}
                                            </button>
                                        );
                                    })}
                                </div>

                                <button
                                    type="button"
                                    onClick={() => setStockSortDir((d) => (d === "desc" ? "asc" : "desc"))}
                                    aria-label={stockSortDir === "desc" ? "Switch to Ascending order" : "Switch to Descending order"}
                                    className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1 text-micro font-semibold text-fg hover:bg-surface-hover cursor-pointer transition"
                                >
                                    {stockSortDir === "asc" ? <FiArrowUp size={11} className="text-emerald-600 dark:text-emerald-400" /> : <FiArrowDown size={11} className="text-emerald-600 dark:text-emerald-400" />}
                                    <span>{stockSortDir === "asc" ? "Ascending" : "Descending"}</span>
                                </button>
                            </div>
                        </div>

                        {/* Constituent Stocks List */}
                        <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-2">
                            {stocksLoading && !sectorStocksMap[activeStocksCacheKey] ? (
                                <div className="space-y-2">
                                    {Array.from({ length: 8 }, (_, i) => (
                                        <div key={i} className="h-14 rounded-xl bg-surface-raised animate-pulse" />
                                    ))}
                                </div>
                            ) : stocksError ? (
                                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-down flex items-center justify-between gap-2">
                                    <span>{stocksError}</span>
                                    <button
                                        type="button"
                                        onClick={refreshActiveSectorStocks}
                                        className="rounded-md border border-line bg-surface px-2.5 py-1 text-micro font-semibold text-fg hover:bg-surface-hover cursor-pointer"
                                    >
                                        Retry
                                    </button>
                                </div>
                            ) : activeSectorStocks.length === 0 ? (
                                <div className="py-12 text-center text-xs text-fg-muted">
                                    No matching stocks in {selectedSector.label}.
                                </div>
                            ) : (
                                activeSectorStocks.map((st) => {
                                    const isPos = (st.pChange || 0) >= 0;
                                    const chgVal = Number(st.change || 0);
                                    return (
                                        <div
                                            key={st.symbol}
                                            className="rounded-xl border border-line bg-surface-muted/40 hover:bg-surface-hover p-3 transition flex items-center justify-between gap-3"
                                        >
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="text-sm font-bold text-fg truncate">
                                                        {st.symbol}
                                                    </span>
                                                    <PdhPdlBadge item={st} />
                                                </div>
                                                <div className={`mt-0.5 text-micro font-mono tabular-nums font-semibold ${chgVal >= 0 ? "text-up" : "text-down"}`}>
                                                    {chgVal >= 0 ? "+" : "-"}₹{formatPrice(Math.abs(chgVal))} {dataMode === "historical" ? `on ${formatSessionDate(st.prevTradeDate || resolvedDate)}` : "today"}
                                                </div>
                                                {st.pdh > 0 && st.pdl > 0 && (
                                                    <div className="mt-0.5 text-[10px] font-mono tabular-nums text-fg-subtle flex items-center gap-1.5">
                                                        <span>PDH ₹{formatPrice(st.pdh)}</span>
                                                        <span className="opacity-40">·</span>
                                                        <span>PDL ₹{formatPrice(st.pdl)}</span>
                                                    </div>
                                                )}
                                            </div>

                                            <div className="flex items-center gap-3 shrink-0">
                                                <div className="text-right font-mono tabular-nums">
                                                    <div className="text-sm font-bold text-fg">
                                                        ₹{formatPrice(st.price)}
                                                    </div>
                                                    <div className={`text-xs font-bold ${isPos ? "text-up" : "text-down"}`}>
                                                        {isPos ? "+" : ""}
                                                        {Number(st.pChange || 0).toFixed(2)}%
                                                    </div>
                                                </div>

                                                <a
                                                    href={getEquityChartHref(st.symbol, st.symbol)}
                                                    title={`Open ${st.symbol} Equity chart with PDH & PDL`}
                                                    className="inline-flex items-center gap-1 rounded-lg border border-blue-500/30 bg-blue-500/10 px-2.5 py-1.5 text-micro font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition whitespace-nowrap"
                                                >
                                                    <span>Chart</span>
                                                    <FiExternalLink size={11} />
                                                </a>
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </aside>
                </div>
            )}
        </div>
    );
}
