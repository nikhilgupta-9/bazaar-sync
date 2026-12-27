// pages/equity/CandlestickScanner.jsx — Multi-Timeframe Candlestick Scanner (1m, 3m, 5m, 15m, 1D)
// Scans F&O stocks by default (or any NSE/BSE Index via shared KeyIndicesDropdown) across 12 core patterns.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { fetchCandlestickScanner } from "../../services/equityApi";
import { formatPrice } from "../../utils/format";
import KeyIndicesDropdown from "../../components/KeyIndicesDropdown";
import {
    FiRefreshCw,
    FiSearch,
    FiTrendingUp,
    FiTrendingDown,
    FiExternalLink,
    FiArrowUp,
    FiArrowDown,
    FiX,
} from "react-icons/fi";

const TIMEFRAME_GROUPS = [
    {
        id: "min",
        items: [
            { id: "1m", label: "1m" },
            { id: "3m", label: "3m" },
            { id: "5m", label: "5m" },
            { id: "15m", label: "15m" },
        ],
    },
    {
        id: "hr",
        items: [
            { id: "1h", label: "1h" },
            { id: "2h", label: "2h" },
            { id: "3h", label: "3h" },
            { id: "4h", label: "4h" },
        ],
    },
    {
        id: "htf",
        items: [
            { id: "1d", label: "1D" },
            { id: "1w", label: "1W" },
            { id: "1mo", label: "1M" },
            { id: "1y", label: "1Y" },
        ],
    },
];

const TIMEFRAME_LABELS = {
    "1m": "1m",
    "3m": "3m",
    "5m": "5m",
    "15m": "15m",
    "1h": "1h",
    "2h": "2h",
    "3h": "3h",
    "4h": "4h",
    "1d": "1D",
    "1w": "1W",
    "1mo": "1M",
    "1y": "1Y",
};

function getEquityChartHref(symbol) {
    const clean = String(symbol || "").trim().toUpperCase();
    return `/equity-data/sector-rotation/chart/${encodeURIComponent(clean)}?label=${encodeURIComponent(clean)}&from=candlestick-scanner`;
}

function formatLatestStamp(stamp, tf) {
    if (!stamp) return "";
    if (tf === "1y" && /^\d{4}$/.test(stamp)) {
        return `Year ${stamp}`;
    }
    if (tf === "1mo" && /^\d{4}-\d{2}$/.test(stamp)) {
        const dt = new Date(`${stamp}-01T00:00:00Z`);
        if (!Number.isNaN(dt.getTime())) {
            return dt.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
        }
        return stamp;
    }
    if (tf === "1w" || tf === "1d" || stamp.length <= 10) {
        const dt = new Date(`${stamp.slice(0, 10)}T00:00:00Z`);
        if (Number.isNaN(dt.getTime())) return stamp;
        const label = dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
        return tf === "1w" ? `Week of ${label}` : label;
    }
    const [ymd, hm] = stamp.split(" ");
    const dt = new Date(`${ymd}T00:00:00Z`);
    const dateLabel = Number.isNaN(dt.getTime())
        ? ymd
        : dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
    return `${dateLabel} · ${hm} IST`;
}

const BIAS_COLORS = {
    bullish: "bg-emerald-500/12 text-up border-emerald-500/25",
    bearish: "bg-rose-500/12 text-down border-rose-500/25",
    neutral: "bg-sky-500/12 text-sky-700 dark:text-sky-400 border-sky-500/25",
};

const BIAS_LABELS = {
    bullish: "Bullish",
    bearish: "Bearish",
    neutral: "Neutral",
};

const POPULAR_PATTERNS = [
    {
        id: "doji",
        label: "Doji",
        bias: "neutral",
        candlesUsed: 1,
        sampleCandles: [{ open: 100, high: 112, low: 88, close: 100.3 }],
    },
    {
        id: "bullish_engulfing",
        label: "Bullish Engulfing",
        bias: "bullish",
        candlesUsed: 2,
        sampleCandles: [
            { open: 106, high: 108, low: 97, close: 99 },
            { open: 97, high: 112, low: 95, close: 110 },
        ],
    },
    {
        id: "bearish_engulfing",
        label: "Bearish Engulfing",
        bias: "bearish",
        candlesUsed: 2,
        sampleCandles: [
            { open: 99, high: 108, low: 97, close: 106 },
            { open: 109, high: 111, low: 95, close: 96 },
        ],
    },
    {
        id: "hammer",
        label: "Hammer",
        bias: "bullish",
        candlesUsed: 1,
        sampleCandles: [{ open: 106, high: 111, low: 90, close: 110 }],
    },
    {
        id: "shooting_star",
        label: "Shooting Star",
        bias: "bearish",
        candlesUsed: 1,
        sampleCandles: [{ open: 95, high: 114, low: 90, close: 91 }],
    },
    {
        id: "morning_star",
        label: "Morning Star",
        bias: "bullish",
        candlesUsed: 3,
        sampleCandles: [
            { open: 112, high: 114, low: 98, close: 100 },
            { open: 97, high: 99, low: 93, close: 95.5 },
            { open: 97, high: 111, low: 96, close: 109 },
        ],
    },
    {
        id: "evening_star",
        label: "Evening Star",
        bias: "bearish",
        candlesUsed: 3,
        sampleCandles: [
            { open: 98, high: 112, low: 96, close: 110 },
            { open: 112, high: 116, low: 110, close: 113 },
            { open: 111, high: 112, low: 97, close: 99 },
        ],
    },
    {
        id: "dragonfly_doji",
        label: "Dragonfly Doji",
        bias: "bullish",
        candlesUsed: 1,
        sampleCandles: [{ open: 110, high: 111, low: 90, close: 110.2 }],
    },
    {
        id: "gravestone_doji",
        label: "Gravestone Doji",
        bias: "bearish",
        candlesUsed: 1,
        sampleCandles: [{ open: 91, high: 112, low: 90, close: 91.2 }],
    },
    {
        id: "inverted_hammer",
        label: "Inverted Hammer",
        bias: "bullish",
        candlesUsed: 1,
        sampleCandles: [{ open: 91, high: 113, low: 90, close: 95 }],
    },
    {
        id: "bullish_marubozu",
        label: "Bullish Marubozu",
        bias: "bullish",
        candlesUsed: 1,
        sampleCandles: [{ open: 92, high: 110, low: 91.5, close: 109.5 }],
    },
    {
        id: "bearish_marubozu",
        label: "Bearish Marubozu",
        bias: "bearish",
        candlesUsed: 1,
        sampleCandles: [{ open: 109.5, high: 110, low: 91.5, close: 92 }],
    },
];

// Draws the exact 1, 2, or 3 trailing daily candles scaled to a shared High/Low frame
function PatternCandleGlyph({ candles = [], candlesUsed = 1 }) {
    const slice = candles.slice(-Math.max(1, Math.min(3, candlesUsed || 1)));
    if (!slice.length) return null;

    let minLow = Infinity;
    let maxHigh = -Infinity;
    for (const c of slice) {
        if (c.low < minLow) minLow = c.low;
        if (c.high > maxHigh) maxHigh = c.high;
    }
    const range = maxHigh - minLow;
    if (!(range > 0)) return null;

    const colWidth = 14;
    const width = slice.length * colWidth + 2;
    const height = 30;
    const toY = (v) => 2 + (1 - (v - minLow) / range) * (height - 4);

    return (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="shrink-0">
            {slice.map((c, idx) => {
                const cx = 1 + idx * colWidth + colWidth / 2;
                const bodyTop = toY(Math.max(c.open, c.close));
                const bodyBottom = toY(Math.min(c.open, c.close));
                const bodyH = Math.max(1.5, bodyBottom - bodyTop);
                const isUp = c.close >= c.open;
                return (
                    <g key={c.date || idx}>
                        <line
                            x1={cx}
                            y1={toY(c.high)}
                            x2={cx}
                            y2={toY(c.low)}
                            stroke="currentColor"
                            strokeWidth="1.2"
                            className="text-fg-subtle"
                        />
                        <rect
                            x={cx - 4}
                            y={bodyTop}
                            width="8"
                            height={bodyH}
                            rx="0.6"
                            className={isUp ? "fill-up" : "fill-down"}
                        />
                    </g>
                );
            })}
        </svg>
    );
}

const PAGE_BATCH = 60;

export default function CandlestickScanner() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    const [timeframe, setTimeframe] = useState("1d"); // '1m' | '3m' | '5m' | '15m' | '1d'
    const [selectedKeyIndex, setSelectedKeyIndex] = useState("F&O STOCKS"); // default F&O
    const [activeIndexSymbol, setActiveIndexSymbol] = useState(null);
    const [fnoOnly, setFnoOnly] = useState(true);
    const [patternsExpanded, setPatternsExpanded] = useState(true);

    const [scope, setScope] = useState("matched"); // 'matched' | 'all'
    const [biasFilter, setBiasFilter] = useState("all"); // 'all' | 'bullish' | 'bearish' | 'neutral'
    const [patternFilter, setPatternFilter] = useState("all");
    const [query, setQuery] = useState("");
    const [sortKey, setSortKey] = useState("conviction"); // 'conviction' | 'pChange' | 'price' | 'symbol'
    const [sortDir, setSortDir] = useState("desc");
    const [visibleCount, setVisibleCount] = useState(PAGE_BATCH);

    const loadData = useCallback((tf, refresh = false) => {
        setLoading(true);
        setError(null);
        fetchCandlestickScanner({ refresh, timeframe: tf })
            .then((res) => setData(res))
            .catch((err) => setError(err.message || "Failed to load Candlestick Scanner"))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        loadData(timeframe, false);
    }, [timeframe, loadData]);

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

    // Selected index metadata for the Spotlight Card
    const activeIndexRecord = useMemo(() => {
        if (!activeIndexSymbol || !data?.indices) return null;
        return data.indices.find((idx) => idx.symbol?.toUpperCase() === activeIndexSymbol) || null;
    }, [activeIndexSymbol, data]);

    const activeIndexConstituents = useMemo(() => {
        if (!activeIndexSymbol || !data?.constituentsByIndex) return null;
        const list = data.constituentsByIndex[activeIndexSymbol];
        return Array.isArray(list) && list.length ? new Set(list.map((s) => String(s).toUpperCase())) : null;
    }, [activeIndexSymbol, data]);

    // Scope rows to F&O (default) or selected Index first so ALL card/bias/pattern counts match!
    const scopedList = useMemo(() => {
        const list = data?.results || [];
        const hasAnyFnoFlag = list.some((r) => Boolean(r.isFno));
        return list.filter((r) => {
            if (activeIndexConstituents) {
                return activeIndexConstituents.has(r.symbol.toUpperCase());
            }
            if (fnoOnly && hasAnyFnoFlag) {
                return Boolean(r.isFno);
            }
            return true;
        });
    }, [data, fnoOnly, activeIndexConstituents]);

    const scopedSummary = useMemo(() => {
        const counts = {};
        let matched = 0;
        let bullish = 0;
        let bearish = 0;
        let neutral = 0;
        for (const r of scopedList) {
            if (r.pattern) {
                matched++;
                if (r.bias === "bullish") bullish++;
                else if (r.bias === "bearish") bearish++;
                else neutral++;
            }
            for (const p of r.patterns || []) {
                counts[p.id] = (counts[p.id] || 0) + 1;
            }
        }
        return {
            totalScanned: scopedList.length,
            totalMatched: matched,
            bullish,
            bearish,
            neutral,
            patternCounts: counts,
        };
    }, [scopedList]);

    const patternCards = useMemo(() => {
        const counts = scopedSummary.patternCounts;
        return POPULAR_PATTERNS.map((p) => ({
            ...p,
            count: counts[p.id] || 0,
        })).sort((a, b) => b.count - a.count);
    }, [scopedSummary]);

    const activePatternMeta = useMemo(
        () => patternCards.find((p) => p.id === patternFilter) || null,
        [patternCards, patternFilter]
    );

    const selectPatternCard = (patternId) => {
        if (patternFilter === patternId) {
            setPatternFilter("all");
        } else {
            setPatternFilter(patternId);
            setBiasFilter("all");
            setScope("matched");
        }
    };

    const filteredResults = useMemo(() => {
        return scopedList
            .filter((r) => {
                if (scope === "matched" && !r.pattern) return false;
                if (biasFilter !== "all" && r.bias !== biasFilter) return false;
                if (patternFilter !== "all" && !(r.patterns || []).some((p) => p.id === patternFilter)) {
                    return false;
                }
                if (query.trim()) {
                    const q = query.trim().toLowerCase();
                    if (
                        !r.symbol.toLowerCase().includes(q) &&
                        !r.name?.toLowerCase().includes(q) &&
                        !r.sector?.toLowerCase().includes(q) &&
                        !r.patternLabel?.toLowerCase().includes(q)
                    ) {
                        return false;
                    }
                }
                return true;
            })
            .slice()
            .sort((a, b) => {
                let cmp;
                if (sortKey === "symbol") {
                    cmp = a.symbol.localeCompare(b.symbol);
                } else if (sortKey === "price") {
                    cmp = (a.price || 0) - (b.price || 0);
                } else if (sortKey === "pChange") {
                    cmp = (a.pChange || 0) - (b.pChange || 0);
                } else {
                    const sa = a.patterns?.[0]?.strength || 0;
                    const sb = b.patterns?.[0]?.strength || 0;
                    cmp = sa !== sb ? sa - sb : Math.abs(a.pChange || 0) - Math.abs(b.pChange || 0);
                }
                return sortDir === "asc" ? cmp : -cmp;
            });
    }, [scopedList, scope, biasFilter, patternFilter, query, sortKey, sortDir]);

    useEffect(() => {
        setVisibleCount(PAGE_BATCH);
    }, [timeframe, selectedKeyIndex, scope, biasFilter, patternFilter, query, sortKey, sortDir]);

    const visibleRows = useMemo(() => filteredResults.slice(0, visibleCount), [filteredResults, visibleCount]);
    const hasMore = visibleCount < filteredResults.length;

    const toggleSort = (nextKey) => {
        if (sortKey === nextKey) {
            setSortDir((d) => (d === "desc" ? "asc" : "desc"));
        } else {
            setSortKey(nextKey);
            setSortDir(nextKey === "symbol" ? "asc" : "desc");
        }
    };

    const summary = scopedSummary;
    const isTfLoading = loading && data?.timeframe !== timeframe;
    const isInitialOrTfLoading = (loading && !data) || isTfLoading;

    return (
        <div className="space-y-3.5 pb-8">
            {/* Hero Header + Timeframe Selector + Index Dropdown + Refresh */}
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="text-xl font-bold tracking-tight text-fg sm:text-2xl truncate">
                            Candlestick Scanner
                        </h1>
                        <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-micro font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300">
                            {TIMEFRAME_LABELS[timeframe] || timeframe.toUpperCase()} · {summary.totalScanned} Stocks
                        </span>
                    </div>
                    {data?.latestDate && (
                        <p className="mt-0.5 text-xs text-fg-muted">
                            {selectedKeyIndex} patterns · As of {formatLatestStamp(data.latestDate, data.timeframe || timeframe)}
                            {loading && <span className="ml-2 text-emerald-600 dark:text-emerald-400 font-semibold">Updating {TIMEFRAME_LABELS[timeframe] || timeframe}…</span>}
                        </p>
                    )}
                </div>

                <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-between lg:w-auto lg:justify-end shrink-0">
                    {/* Progressive Grouped Timeframe Switcher: Min | Hr | 1D–1Y */}
                    <div
                        className="flex max-w-full items-center gap-1 overflow-x-auto scrollbar-none rounded-xl border border-line bg-surface p-1 shadow-xs"
                        role="group"
                        aria-label="Candlestick timeframe"
                    >
                        {TIMEFRAME_GROUPS.map((grp, gIdx) => (
                            <div key={grp.id} className="flex shrink-0 items-center gap-0.5">
                                {gIdx > 0 && <span className="mx-1 h-4 w-px bg-line shrink-0" aria-hidden="true" />}
                                {grp.items.map((tf) => {
                                    const active = timeframe === tf.id;
                                    return (
                                        <button
                                            key={tf.id}
                                            type="button"
                                            onClick={() => {
                                                if (tf.id !== timeframe) {
                                                    setPatternFilter("all");
                                                    setBiasFilter("all");
                                                    setTimeframe(tf.id);
                                                }
                                            }}
                                            aria-pressed={active}
                                            className={`shrink-0 rounded-lg px-2.5 py-1.5 sm:py-1 text-xs font-bold transition cursor-pointer whitespace-nowrap text-center ${
                                                active
                                                    ? "bg-emerald-600 text-white shadow-xs"
                                                    : "text-fg-muted hover:text-fg hover:bg-surface-hover"
                                            }`}
                                        >
                                            {tf.label}
                                        </button>
                                    );
                                })}
                            </div>
                        ))}
                    </div>

                    {/* Shared NSE | BSE Key Indices Dropdown (Default: F&O STOCKS) */}
                    <div className="flex items-center justify-between sm:justify-start gap-2">
                        <KeyIndicesDropdown
                            selectedLabel={selectedKeyIndex}
                            onSelect={handleSelectKeyIndex}
                            align="right"
                        />

                        <button
                            type="button"
                            onClick={() => loadData(timeframe, true)}
                            disabled={loading}
                            aria-label="Refresh candlestick scan"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-fg shadow-xs transition hover:bg-surface-hover disabled:opacity-50 cursor-pointer shrink-0"
                        >
                            <FiRefreshCw size={13} className={loading ? "animate-spin text-emerald-600" : ""} />
                            <span>Refresh</span>
                        </button>
                    </div>
                </div>
            </div>

            {/* Pinned Selected Index Spotlight Card (same UX as 52-Week High/Low Scanner) */}
            {activeIndexRecord && (
                <div className="rounded-2xl border border-blue-500/40 bg-blue-500/5 p-4 shadow-sm space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-base sm:text-lg font-bold text-fg">
                                    {activeIndexRecord.name}
                                </h3>
                                <span className="rounded-md bg-blue-500/15 border border-blue-500/30 px-1.5 py-0.5 text-[10px] font-bold text-blue-600 dark:text-blue-400">
                                    {activeIndexRecord.exchange} · INDEX
                                </span>
                            </div>
                            <p className="text-xs text-fg-muted mt-0.5">
                                Scanning {summary.totalScanned} {summary.totalScanned === 1 ? "stock" : "stocks"} inside {activeIndexRecord.name} on {timeframe.toUpperCase()} candles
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
                                to={getEquityChartHref(activeIndexRecord.symbol)}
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

            {/* Popular Candlestick Patterns (Top Interactive Cards with Live Stock Counts) */}
            <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-fg-subtle">
                        Popular Candlestick Patterns ({patternCards.length})
                    </div>
                    <div className="flex items-center gap-2.5">
                        {patternFilter !== "all" && (
                            <button
                                type="button"
                                onClick={() => setPatternFilter("all")}
                                className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                            >
                                Show All ({summary?.totalMatched ?? 0})
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => setPatternsExpanded((v) => !v)}
                            className="sm:hidden rounded-lg border border-line bg-surface px-2 py-0.5 text-[11px] font-semibold text-fg-muted hover:text-fg cursor-pointer"
                        >
                            {patternsExpanded ? "Hide" : "Show"}
                        </button>
                    </div>
                </div>

                {!patternsExpanded && (
                    <div className="sm:hidden text-[11px] text-fg-muted">
                        Patterns collapsed — tap <strong>Show</strong> to filter by pattern.
                    </div>
                )}

                <div className={patternsExpanded ? "block" : "hidden sm:block"}>

                {isInitialOrTfLoading ? (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6" aria-busy="true">
                        {Array.from({ length: 12 }, (_, i) => (
                            <div key={i} className="flex items-center gap-2.5 rounded-xl border border-line bg-surface p-2.5">
                                <div className="h-9 w-9 shrink-0 animate-pulse rounded-lg bg-surface-raised" />
                                <div className="min-w-0 flex-1 space-y-1.5">
                                    <div className="h-3 w-4/5 animate-pulse rounded bg-surface-raised" />
                                    <div className="flex items-center justify-between gap-1">
                                        <div className="h-2.5 w-10 animate-pulse rounded bg-surface-raised" />
                                        <div className="h-2.5 w-6 animate-pulse rounded bg-surface-raised" />
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                    {patternCards.map((p) => {
                        const isSelected = patternFilter === p.id;
                        return (
                            <button
                                key={p.id}
                                type="button"
                                onClick={() => selectPatternCard(p.id)}
                                className={`flex items-center gap-2 rounded-xl border p-2 sm:p-2.5 text-left transition cursor-pointer ${
                                    isSelected
                                        ? "border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/40 shadow-xs"
                                        : "border-line bg-surface hover:bg-surface-hover"
                                }`}
                            >
                                <div className="flex h-9 w-8 sm:w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-muted/60 px-0.5 sm:px-1">
                                    <PatternCandleGlyph candles={p.sampleCandles} candlesUsed={p.candlesUsed} />
                                </div>
                                <div className="min-w-0 flex-1">
                                    <div className="truncate text-[11px] sm:text-xs font-bold text-fg" title={p.label}>
                                        {p.label}
                                    </div>
                                    <div className="mt-0.5 flex items-center justify-between gap-1">
                                        <span className="font-mono tabular-nums text-[11px] sm:text-xs font-bold text-fg">
                                            {p.count} <span className="hidden xs:inline font-normal text-micro text-fg-subtle">stocks</span>
                                        </span>
                                        <span
                                            className={`text-[10px] sm:text-micro font-bold ${
                                                p.bias === "bullish" ? "text-up" : p.bias === "bearish" ? "text-down" : "text-sky-600 dark:text-sky-400"
                                            }`}
                                        >
                                            {p.bias === "bullish" ? "Bull" : p.bias === "bearish" ? "Bear" : "Neut"}
                                        </span>
                                    </div>
                                </div>
                            </button>
                        );
                    })}
                </div>
                )}
                </div>
            </div>

            {/* Mobile-Friendly Filter & Active Pattern Bar */}
            <div className="rounded-xl border border-line bg-surface p-2.5 sm:p-3 space-y-2.5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-fg">
                            {activePatternMeta
                                ? `${activePatternMeta.label} (${filteredResults.length} stocks)`
                                : scope === "all"
                                  ? `All ${selectedKeyIndex} (${filteredResults.length} stocks)`
                                  : `Matched Patterns (${filteredResults.length} stocks)`}
                        </span>
                        {activePatternMeta && (
                            <span className={`rounded-md border px-2 py-0.5 text-micro font-bold ${BIAS_COLORS[activePatternMeta.bias]}`}>
                                {BIAS_LABELS[activePatternMeta.bias]}
                            </span>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <div className="relative flex-1 sm:w-52">
                            <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" size={13} />
                            <input
                                type="text"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Search stocks…"
                                className="w-full rounded-lg border border-line bg-surface py-1.5 pl-8 pr-3 text-xs text-fg placeholder:text-fg-subtle focus:border-emerald-500 focus:outline-none"
                            />
                        </div>

                        <button
                            type="button"
                            onClick={() => toggleSort("pChange")}
                            className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover cursor-pointer"
                        >
                            {sortDir === "asc" ? <FiArrowUp size={12} /> : <FiArrowDown size={12} />}
                            <span>{sortKey === "pChange" ? (sortDir === "asc" ? "Chg% Asc" : "Chg% Desc") : "Sort Chg%"}</span>
                        </button>
                    </div>
                </div>

                {/* Bias & Scope Chips */}
                <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 scrollbar-none">
                    {[
                        { id: "all", label: "All" },
                        { id: "bullish", label: `Bullish (${summary?.bullish ?? 0})` },
                        { id: "bearish", label: `Bearish (${summary?.bearish ?? 0})` },
                        { id: "neutral", label: `Neutral (${summary?.neutral ?? 0})` },
                    ].map((b) => (
                        <button
                            key={b.id}
                            type="button"
                            onClick={() => {
                                setBiasFilter(b.id);
                                if (b.id !== "all") setPatternFilter("all");
                            }}
                            className={`rounded-lg px-2.5 py-1 text-micro font-semibold shrink-0 cursor-pointer transition ${
                                biasFilter === b.id
                                    ? "bg-emerald-600 text-white"
                                    : "border border-line bg-surface-muted text-fg-muted hover:text-fg"
                            }`}
                        >
                            {b.label}
                        </button>
                    ))}

                    <span className="h-4 w-px bg-line mx-0.5 shrink-0" />

                    <button
                        type="button"
                        onClick={() => setScope("matched")}
                        className={`rounded-lg px-2.5 py-1 text-micro font-semibold shrink-0 cursor-pointer transition ${
                            scope === "matched"
                                ? "bg-blue-600 text-white"
                                : "border border-line bg-surface-muted text-fg-muted hover:text-fg"
                        }`}
                    >
                        Matched ({summary?.totalMatched ?? 0})
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setScope("all");
                            setPatternFilter("all");
                            setBiasFilter("all");
                        }}
                        className={`rounded-lg px-2.5 py-1 text-micro font-semibold shrink-0 cursor-pointer transition ${
                            scope === "all"
                                ? "bg-blue-600 text-white"
                                : "border border-line bg-surface-muted text-fg-muted hover:text-fg"
                        }`}
                    >
                        All {summary?.totalScanned ?? 500}
                    </button>
                </div>
            </div>

            {isInitialOrTfLoading && (
                <>
                    {/* Mobile Card Skeletons (< sm) */}
                    <div className="space-y-2 sm:hidden" aria-busy="true">
                        {Array.from({ length: 6 }, (_, i) => (
                            <div key={i} className="rounded-xl border border-line bg-surface p-3 space-y-2.5">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-center gap-2.5">
                                        <div className="h-7 w-7 animate-pulse rounded bg-surface-raised" />
                                        <div className="space-y-1.5">
                                            <div className="h-3.5 w-24 animate-pulse rounded bg-surface-raised" />
                                            <div className="h-2.5 w-16 animate-pulse rounded bg-surface-raised" />
                                        </div>
                                    </div>
                                    <div className="space-y-1.5 text-right">
                                        <div className="ml-auto h-3.5 w-16 animate-pulse rounded bg-surface-raised" />
                                        <div className="ml-auto h-3 w-12 animate-pulse rounded bg-surface-raised" />
                                    </div>
                                </div>
                                <div className="flex items-center justify-between">
                                    <div className="h-5 w-24 animate-pulse rounded-md bg-surface-raised" />
                                    <div className="h-6 w-14 animate-pulse rounded-lg bg-surface-raised" />
                                </div>
                                <div className="grid grid-cols-4 gap-1.5 rounded-lg border border-line bg-surface-muted/50 px-2.5 py-2">
                                    {[0, 1, 2, 3].map((j) => (
                                        <div key={j} className="h-5 animate-pulse rounded bg-surface-raised" />
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* Desktop Table Skeletons (sm+) */}
                    <div className="hidden sm:block overflow-x-auto rounded-xl border border-line bg-surface" aria-busy="true">
                        <table className="w-full min-w-[820px]">
                            <thead className="border-b border-line bg-surface-muted">
                                <tr>
                                    {Array.from({ length: 11 }, (_, i) => (
                                        <th key={i} className="px-3 py-2.5">
                                            <div className={`h-3 animate-pulse rounded bg-surface-raised ${i === 0 ? "w-20" : i === 2 ? "w-24" : "ml-auto w-12"}`} />
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {Array.from({ length: 10 }, (_, r) => (
                                    <tr key={r}>
                                        <td className="px-3.5 py-3">
                                            <div className="space-y-1">
                                                <div className="h-3.5 w-20 animate-pulse rounded bg-surface-raised" />
                                                <div className="h-2.5 w-16 animate-pulse rounded bg-surface-raised" />
                                            </div>
                                        </td>
                                        <td className="px-3 py-3"><div className="h-7 w-10 animate-pulse rounded bg-surface-raised" /></td>
                                        <td className="px-3 py-3"><div className="h-5 w-24 animate-pulse rounded-md bg-surface-raised" /></td>
                                        <td className="px-3 py-3"><div className="h-3.5 w-12 animate-pulse rounded bg-surface-raised" /></td>
                                        <td className="px-3 py-3"><div className="ml-auto h-3.5 w-12 animate-pulse rounded bg-surface-raised" /></td>
                                        <td className="px-3 py-3"><div className="ml-auto h-3.5 w-12 animate-pulse rounded bg-surface-raised" /></td>
                                        <td className="px-3 py-3"><div className="ml-auto h-3.5 w-12 animate-pulse rounded bg-surface-raised" /></td>
                                        <td className="px-3 py-3"><div className="ml-auto h-3.5 w-12 animate-pulse rounded bg-surface-raised" /></td>
                                        <td className="px-3 py-3"><div className="ml-auto h-3.5 w-14 animate-pulse rounded bg-surface-raised" /></td>
                                        <td className="px-3 py-3"><div className="ml-auto h-3.5 w-12 animate-pulse rounded bg-surface-raised" /></td>
                                        <td className="px-3 py-3"><div className="ml-auto h-6 w-14 animate-pulse rounded-md bg-surface-raised" /></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </>
            )}

            {error && !loading && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-down flex items-center justify-between gap-2">
                    <span>{error}</span>
                    <button
                        type="button"
                        onClick={() => loadData(timeframe, true)}
                        className="rounded-lg border border-line bg-surface px-3 py-1 text-micro font-semibold text-fg hover:bg-surface-hover cursor-pointer"
                    >
                        Retry
                    </button>
                </div>
            )}

            {!loading && !error && filteredResults.length === 0 && (
                <div className="rounded-xl border border-line bg-surface p-8 text-center text-xs text-fg-muted space-y-2.5">
                    <p className="font-semibold text-fg">
                        No matching stocks found on {TIMEFRAME_LABELS[timeframe] || timeframe.toUpperCase()} for {selectedKeyIndex}.
                    </p>
                    <button
                        type="button"
                        onClick={() => {
                            setPatternFilter("all");
                            setBiasFilter("all");
                            setScope("all");
                            setQuery("");
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer transition"
                    >
                        Show All {selectedKeyIndex} Stocks
                    </button>
                </div>
            )}

            {/* Mobile Cards (< sm) */}
            {!isTfLoading && visibleRows.length > 0 && (
                <div className="space-y-2 sm:hidden">
                    {visibleRows.map((r) => {
                        const isPos = (r.pChange || 0) >= 0;
                        return (
                            <div
                                key={r.symbol}
                                className="rounded-xl border border-line bg-surface p-3 space-y-2.5 shadow-xs"
                            >
                                <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                        <PatternCandleGlyph candles={r.candles} candlesUsed={r.candlesUsed} />
                                        <div className="min-w-0">
                                            <div className="text-sm font-bold text-fg truncate">{r.symbol}</div>
                                            <div className="text-micro text-fg-subtle truncate">{r.sector}</div>
                                        </div>
                                    </div>

                                    <div className="text-right font-mono tabular-nums shrink-0">
                                        <div className="text-sm font-bold text-fg">₹{formatPrice(r.price)}</div>
                                        <div className={`text-xs font-bold ${isPos ? "text-up" : "text-down"}`}>
                                            {isPos ? "+" : ""}
                                            {r.pChange}%
                                        </div>
                                    </div>
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        {r.patternLabel ? (
                                            <span
                                                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-micro font-bold ${BIAS_COLORS[r.bias] || BIAS_COLORS.neutral}`}
                                            >
                                                {r.patternLabel}
                                            </span>
                                        ) : (
                                            <span className="text-micro text-fg-subtle">No active pattern</span>
                                        )}
                                        {r.patterns?.length > 1 && (
                                            <span className="rounded bg-surface-muted px-1.5 py-0.5 text-micro font-mono tabular-nums text-fg-subtle">
                                                +{r.patterns.length - 1}
                                            </span>
                                        )}
                                    </div>

                                    <Link
                                        to={getEquityChartHref(r.symbol)}
                                        className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-micro font-semibold text-white hover:bg-blue-700"
                                    >
                                        <span>AI Chart</span>
                                        <FiExternalLink size={10} />
                                    </Link>
                                </div>

                                <div className="grid grid-cols-4 gap-1.5 rounded-lg border border-line bg-surface-muted/50 px-2.5 py-1.5 text-micro font-mono tabular-nums">
                                    <div>
                                        <span className="block text-fg-subtle">O</span>
                                        <span className="font-semibold text-fg">{formatPrice(r.open)}</span>
                                    </div>
                                    <div>
                                        <span className="block text-fg-subtle">H</span>
                                        <span className="font-semibold text-fg">{formatPrice(r.high)}</span>
                                    </div>
                                    <div>
                                        <span className="block text-fg-subtle">L</span>
                                        <span className="font-semibold text-fg">{formatPrice(r.low)}</span>
                                    </div>
                                    <div className="text-right">
                                        <span className="block text-fg-subtle">C</span>
                                        <span className="font-semibold text-fg">{formatPrice(r.close)}</span>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Desktop Table (sm+) */}
            {!isTfLoading && visibleRows.length > 0 && (
                <div className="hidden sm:block overflow-x-auto rounded-xl border border-line bg-surface shadow-xs">
                    <table className="w-full text-left text-xs min-w-[820px]">
                        <thead>
                            <tr className="border-b border-line bg-surface-muted text-micro font-bold uppercase tracking-wider text-fg-subtle">
                                <th className="sticky left-0 z-10 bg-surface-muted px-3.5 py-2.5">
                                    <button type="button" onClick={() => toggleSort("symbol")} className="inline-flex items-center gap-1 hover:text-fg cursor-pointer">
                                        <span>Symbol</span>
                                    </button>
                                </th>
                                <th className="px-3 py-2.5">Candles</th>
                                <th className="px-3 py-2.5">Pattern</th>
                                <th className="px-3 py-2.5">Bias</th>
                                <th className="px-3 py-2.5 text-right">Open</th>
                                <th className="px-3 py-2.5 text-right">High</th>
                                <th className="px-3 py-2.5 text-right">Low</th>
                                <th className="px-3 py-2.5 text-right">Close</th>
                                <th className="px-3 py-2.5 text-right">
                                    <button type="button" onClick={() => toggleSort("price")} className="inline-flex items-center gap-1 hover:text-fg cursor-pointer ml-auto">
                                        <span>LTP</span>
                                    </button>
                                </th>
                                <th className="px-3 py-2.5 text-right">
                                    <button type="button" onClick={() => toggleSort("pChange")} className="inline-flex items-center gap-1 hover:text-fg cursor-pointer ml-auto">
                                        <span>Chg %</span>
                                    </button>
                                </th>
                                <th className="px-3 py-2.5 text-right">AI Chart</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                            {visibleRows.map((r) => {
                                const isPos = (r.pChange || 0) >= 0;
                                return (
                                    <tr key={r.symbol} className="group hover:bg-surface-hover transition">
                                        <td className="sticky left-0 z-10 bg-surface group-hover:bg-surface-hover px-3.5 py-2.5 transition">
                                            <div className="font-bold text-fg">{r.symbol}</div>
                                            <div className="text-micro text-fg-subtle truncate max-w-[160px]">{r.sector}</div>
                                        </td>
                                        <td className="px-3 py-2.5">
                                            <PatternCandleGlyph candles={r.candles} candlesUsed={r.candlesUsed} />
                                        </td>
                                        <td className="px-3 py-2.5">
                                            <div className="flex flex-wrap items-center gap-1">
                                                {r.patternLabel ? (
                                                    <span className={`inline-block rounded-md border px-2 py-0.5 text-micro font-bold ${BIAS_COLORS[r.bias] || BIAS_COLORS.neutral}`}>
                                                        {r.patternLabel}
                                                    </span>
                                                ) : (
                                                    <span className="text-fg-subtle">—</span>
                                                )}
                                                {r.patterns?.length > 1 && (
                                                    <span
                                                        className="rounded bg-surface-muted px-1.5 py-0.5 text-micro font-mono tabular-nums text-fg-subtle"
                                                        title={r.patterns.slice(1).map((p) => p.label).join(", ")}
                                                    >
                                                        +{r.patterns.length - 1}
                                                    </span>
                                                )}
                                            </div>
                                        </td>
                                        <td className="px-3 py-2.5">
                                            <span className={`text-micro font-bold ${r.bias === "bullish" ? "text-up" : r.bias === "bearish" ? "text-down" : "text-fg-subtle"}`}>
                                                {r.patternLabel ? BIAS_LABELS[r.bias] || "Neutral" : "—"}
                                            </span>
                                        </td>
                                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-fg-muted">{formatPrice(r.open)}</td>
                                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-fg-muted">{formatPrice(r.high)}</td>
                                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-fg-muted">{formatPrice(r.low)}</td>
                                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-fg-muted">{formatPrice(r.close)}</td>
                                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-fg">{formatPrice(r.price)}</td>
                                        <td className={`px-3 py-2.5 text-right font-mono tabular-nums font-semibold ${isPos ? "text-up" : "text-down"}`}>
                                            <span className="inline-flex items-center gap-1 justify-end">
                                                {isPos ? <FiTrendingUp size={11} /> : <FiTrendingDown size={11} />}
                                                {isPos ? "+" : ""}
                                                {r.pChange}%
                                            </span>
                                        </td>
                                        <td className="px-3 py-2.5 text-right">
                                            <Link
                                                to={getEquityChartHref(r.symbol)}
                                                className="inline-flex items-center gap-1 rounded-md border border-blue-500/30 bg-blue-500/10 px-2 py-1 text-micro font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition whitespace-nowrap"
                                            >
                                                <span>AI Chart</span>
                                                <FiExternalLink size={10} />
                                            </Link>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            {/* Show More pagination for 500-stock list */}
            {hasMore && (
                <div className="flex justify-center pt-1">
                    <button
                        type="button"
                        onClick={() => setVisibleCount((prev) => prev + PAGE_BATCH)}
                        className="rounded-xl border border-line bg-surface px-4 py-2 text-xs font-semibold text-fg hover:bg-surface-hover cursor-pointer shadow-xs"
                    >
                        Show More ({filteredResults.length - visibleRows.length} remaining)
                    </button>
                </div>
            )}
        </div>
    );
}
