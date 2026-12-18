// pages/equity/CandlestickScanner.jsx — 500-Stock Candlestick Scanner (12 Core Patterns)
// Scans Nifty 500 constituents across 12 key single-, two-, and three-candle patterns.
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchCandlestickScanner } from "../../services/equityApi";
import { formatPrice } from "../../utils/format";
import {
    FiRefreshCw,
    FiSearch,
    FiTrendingUp,
    FiTrendingDown,
    FiExternalLink,
    FiArrowUp,
    FiArrowDown,
} from "react-icons/fi";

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

    const [scope, setScope] = useState("matched"); // 'matched' | 'all'
    const [biasFilter, setBiasFilter] = useState("all"); // 'all' | 'bullish' | 'bearish' | 'neutral'
    const [patternFilter, setPatternFilter] = useState("all");
    const [query, setQuery] = useState("");
    const [sortKey, setSortKey] = useState("conviction"); // 'conviction' | 'pChange' | 'price' | 'symbol'
    const [sortDir, setSortDir] = useState("desc");
    const [visibleCount, setVisibleCount] = useState(PAGE_BATCH);

    const loadData = useCallback((refresh = false) => {
        setLoading(true);
        setError(null);
        fetchCandlestickScanner({ refresh })
            .then((res) => setData(res))
            .catch((err) => setError(err.message || "Failed to load Candlestick Scanner"))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        loadData(false);
    }, [loadData]);

    const patternCards = useMemo(() => {
        const counts = data?.patternCounts || {};
        return POPULAR_PATTERNS.map((p) => ({
            ...p,
            count: counts[p.id] || 0,
        })).sort((a, b) => b.count - a.count);
    }, [data]);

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
        const list = data?.results || [];
        return list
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
    }, [data, scope, biasFilter, patternFilter, query, sortKey, sortDir]);

    useEffect(() => {
        setVisibleCount(PAGE_BATCH);
    }, [scope, biasFilter, patternFilter, query, sortKey, sortDir]);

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

    const summary = data?.summary;

    return (
        <div className="space-y-3.5 pb-8">
            {/* Minimal Hero Header */}
            <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                    <h1 className="text-xl font-bold tracking-tight text-fg sm:text-2xl truncate">
                        Candlestick Scanner
                    </h1>
                    <span className="shrink-0 rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-micro font-mono tabular-nums font-semibold text-fg-muted">
                        {summary?.totalScanned ?? 500} Stocks
                    </span>
                </div>

                <button
                    type="button"
                    onClick={() => loadData(true)}
                    disabled={loading}
                    aria-label="Refresh candlestick scan"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-fg shadow-xs transition hover:bg-surface-hover disabled:opacity-50 cursor-pointer shrink-0"
                >
                    <FiRefreshCw size={13} className={loading ? "animate-spin text-emerald-600" : ""} />
                    <span>Refresh</span>
                </button>
            </div>

            {/* Popular Candlestick Patterns (Top Interactive Cards with Live Stock Counts) */}
            <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-fg-subtle">
                        Popular Candlestick Patterns ({patternCards.length})
                    </div>
                    {patternFilter !== "all" && (
                        <button
                            type="button"
                            onClick={() => setPatternFilter("all")}
                            className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                            Show All Matched ({summary?.totalMatched ?? 0})
                        </button>
                    )}
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                    {patternCards.map((p) => {
                        const isSelected = patternFilter === p.id;
                        return (
                            <button
                                key={p.id}
                                type="button"
                                onClick={() => selectPatternCard(p.id)}
                                className={`flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition cursor-pointer ${
                                    isSelected
                                        ? "border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/40 shadow-xs"
                                        : "border-line bg-surface hover:bg-surface-hover"
                                }`}
                            >
                                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-muted/60 px-1">
                                    <PatternCandleGlyph candles={p.sampleCandles} candlesUsed={p.candlesUsed} />
                                </div>
                                <div className="min-w-0 flex-1">
                                    <div className="truncate text-xs font-bold text-fg" title={p.label}>
                                        {p.label}
                                    </div>
                                    <div className="mt-0.5 flex items-center justify-between gap-1">
                                        <span className="font-mono tabular-nums text-xs font-bold text-fg">
                                            {p.count} <span className="font-normal text-micro text-fg-subtle">stocks</span>
                                        </span>
                                        <span
                                            className={`text-micro font-bold ${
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
            </div>

            {/* Mobile-Friendly Filter & Active Pattern Bar */}
            <div className="rounded-xl border border-line bg-surface p-2.5 sm:p-3 space-y-2.5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-fg">
                            {activePatternMeta
                                ? `${activePatternMeta.label} (${filteredResults.length} stocks)`
                                : scope === "all"
                                  ? `All Universe (${filteredResults.length} stocks)`
                                  : `All Patterns (${filteredResults.length} stocks)`}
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
                                placeholder="Search 500 stocks…"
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

            {loading && !data && (
                <div className="space-y-2">
                    {Array.from({ length: 8 }, (_, i) => (
                        <div key={i} className="h-14 animate-pulse rounded-xl border border-line bg-surface-muted" />
                    ))}
                </div>
            )}

            {error && !loading && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-down flex items-center justify-between gap-2">
                    <span>{error}</span>
                    <button
                        type="button"
                        onClick={() => loadData(true)}
                        className="rounded-lg border border-line bg-surface px-3 py-1 text-micro font-semibold text-fg hover:bg-surface-hover cursor-pointer"
                    >
                        Retry
                    </button>
                </div>
            )}

            {!loading && !error && filteredResults.length === 0 && (
                <div className="rounded-xl border border-line bg-surface p-8 text-center text-xs text-fg-muted">
                    No matching stocks found.
                </div>
            )}

            {/* Mobile Cards (< sm) */}
            {visibleRows.length > 0 && (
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

                                    <a
                                        href={`/equity-data/chart/${encodeURIComponent(r.symbol)}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-micro font-semibold text-white hover:bg-blue-700"
                                    >
                                        <span>AI Chart</span>
                                        <FiExternalLink size={10} />
                                    </a>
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
            {visibleRows.length > 0 && (
                <div className="hidden sm:block overflow-x-auto rounded-xl border border-line bg-surface shadow-xs">
                    <table className="w-full text-left text-xs">
                        <thead>
                            <tr className="border-b border-line bg-surface-muted text-micro font-bold uppercase tracking-wider text-fg-subtle">
                                <th className="px-3.5 py-2.5">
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
                                <th className="px-3 py-2.5 text-right">Chart</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                            {visibleRows.map((r) => {
                                const isPos = (r.pChange || 0) >= 0;
                                return (
                                    <tr key={r.symbol} className="hover:bg-surface-hover transition">
                                        <td className="px-3.5 py-2.5">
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
                                            <a
                                                href={`/equity-data/chart/${encodeURIComponent(r.symbol)}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1 rounded-md border border-blue-500/30 bg-blue-500/10 px-2 py-1 text-micro font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition whitespace-nowrap"
                                            >
                                                <span>AI Chart</span>
                                                <FiExternalLink size={10} />
                                            </a>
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
