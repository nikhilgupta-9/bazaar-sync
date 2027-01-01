// pages/FootprintConsole.jsx — AI-Chart-matched Order Flow Footprint Console:
//   Left  (~65%): Option Premium Footprint Chart (Clean VolumeLens / Heatmap toggle)
//                 + Bar Flow strip + Numeric Option Delta + Footprint Details & Big Trades
//   Right (~35%): Upgraded Spot/Cash Footprint Console with Live KPI Summary Strip,
//                 View Toggle ("Footprint" numeric delta | "AI Chart" OrderFlowFootprintChart canvas),
//                 and Session Order Flow Stats (Net Δ, CVD, Buy/Sell %, POC)
//   Bottom:       Live Market Status Bar (Market Open/Closed + NIFTY / BANKNIFTY / INDIA VIX + IST Clock)
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
    FiChevronDown,
    FiExternalLink,
    FiLayers,
    FiMaximize2,
    FiMinimize2,
    FiRefreshCw,
    FiSearch,
} from "react-icons/fi";
import {
    fetchContractHistory,
    fetchIndexQuotes,
    fetchOptionChain,
    fetchSymbolList,
} from "../services/optionChainApi";
import { subscribeLiveTicks } from "../services/liveSocket";
import { optionTicker } from "../lib/tvDatafeed";
import { useTheme } from "../context/ThemeContext";
import FootprintCandleChart from "../components/orderFlow/FootprintCandleChart";
import NormalCandleChart from "../components/orderFlow/NormalCandleChart";
import OrderFlowFootprintChart from "../components/OrderFlowFootprintChart";
import TradingViewChart from "../components/TradingViewChart";
import {
    TIMEFRAMES,
    aggregateBars,
    buildFootprintData,
    fmtCompact,
    fmtIstTime,
    fmtIstTimeWithSec,
    fmtPriceVal,
    fmtSignedCompact,
} from "../utils/footprintCalc";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5001";
const IST_OFFSET_SEC = 19800; // 5h 30m — /contract-history returns IST wall-clock digits as UTC

function parseMarketOpen(status) {
    if (status && typeof status === "object") return Boolean(status.isOpen);
    return String(status || "").toUpperCase().includes("OPEN");
}

function toEpochSec(ts) {
    if (typeof ts === "number" && Number.isFinite(ts)) {
        return Math.floor(ts > 1e12 ? ts / 1000 : ts);
    }
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? Math.floor(Date.now() / 1000) : Math.floor(parsed / 1000);
}

const INDEX_LABELS = {
    NIFTY: "Nifty 50",
    BANKNIFTY: "Bank Nifty",
    FINNIFTY: "Fin Nifty",
    MIDCPNIFTY: "Midcap Nifty",
    NIFTYNXT50: "Nifty Next 50",
    SENSEX: "Sensex",
    BANKEX: "Bankex",
    SENSEX50: "Sensex 50",
};

const BSE_INDICES = new Set(["SENSEX", "BANKEX", "SENSEX50"]);
const DEFAULT_INDICES = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50", "SENSEX", "BANKEX", "SENSEX50"];

function getInstrumentMeta(sym, indicesList) {
    const upper = String(sym || "NIFTY").toUpperCase();
    const isIndex = indicesList.includes(upper) || upper in INDEX_LABELS;
    return {
        symbol: upper,
        label: INDEX_LABELS[upper] || upper,
        exchange: BSE_INDICES.has(upper) ? "BSE" : "NSE",
        kind: isIndex ? "Index" : "Stock",
    };
}

// Searchable 2-tab picker strictly for Indices & Stock Options (no MCX, no Crypto).
function OptionsSymbolPicker({ value, indices, stocks, onChange }) {
    const [open, setOpen] = useState(false);
    const [tab, setTab] = useState("indices");
    const [search, setSearch] = useState("");
    const wrapRef = useRef(null);

    useEffect(() => {
        if (!open) return undefined;
        const onDoc = (e) => {
            if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
        };
        const onKey = (e) => {
            if (e.key === "Escape") setOpen(false);
        };
        document.addEventListener("mousedown", onDoc);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("mousedown", onDoc);
            document.removeEventListener("keydown", onKey);
        };
    }, [open]);

    const filteredIndices = useMemo(() => {
        const q = search.trim().toUpperCase();
        if (!q) return indices;
        return indices.filter(
            (s) => s.includes(q) || (INDEX_LABELS[s] || "").toUpperCase().includes(q)
        );
    }, [indices, search]);

    const filteredStocks = useMemo(() => {
        const q = search.trim().toUpperCase();
        if (!q) return stocks;
        return stocks.filter((s) => s.includes(q));
    }, [stocks, search]);

    const activeList = search.trim()
        ? [...filteredIndices, ...filteredStocks]
        : tab === "indices"
          ? filteredIndices
          : filteredStocks;

    const currentMeta = getInstrumentMeta(value, indices);

    return (
        <div ref={wrapRef} className="relative">
            <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={open}
                onClick={() => {
                    setTab(indices.includes(value) ? "indices" : "stocks");
                    setOpen((v) => !v);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface-raised px-2.5 text-xs font-bold text-fg transition hover:border-brand-border focus:border-brand focus:outline-none cursor-pointer whitespace-nowrap"
            >
                <span>{value}</span>
                <span className="rounded bg-brand-soft px-1 py-[1px] text-micro font-bold text-brand-text leading-none">
                    {currentMeta.kind === "Index" ? "IDX" : "STK"}
                </span>
                <FiChevronDown size={12} className={`text-fg-subtle transition-transform ${open ? "rotate-180" : ""}`} />
            </button>

            {open && (
                <div className="absolute left-0 top-[calc(100%+6px)] z-50 w-[260px] rounded-xl border border-line bg-surface p-2 shadow-[var(--bs-shadow-lg)]">
                    {/* Search input */}
                    <div className="relative mb-2">
                        <FiSearch className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" size={13} />
                        <input
                            autoFocus
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Search index or stock..."
                            className="h-8 w-full rounded-lg border border-line bg-surface-muted pl-8 pr-2.5 text-xs text-fg placeholder:text-fg-subtle focus:border-brand focus:outline-none"
                        />
                    </div>

                    {/* Strict 2-tab bar: Indices | Stock Options */}
                    {!search.trim() && (
                        <div className="mb-1.5 grid grid-cols-2 gap-1 rounded-lg border border-line bg-surface-muted p-0.5">
                            <button
                                type="button"
                                onClick={() => setTab("indices")}
                                className={`rounded-md py-1 text-label font-bold transition cursor-pointer ${
                                    tab === "indices" ? "bg-brand-soft text-brand-text" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                Indices ({indices.length})
                            </button>
                            <button
                                type="button"
                                onClick={() => setTab("stocks")}
                                className={`rounded-md py-1 text-label font-bold transition cursor-pointer ${
                                    tab === "stocks" ? "bg-brand-soft text-brand-text" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                Stocks ({stocks.length})
                            </button>
                        </div>
                    )}

                    {/* Filtered items */}
                    <div role="listbox" className="max-h-[250px] overflow-y-auto thin-scrollbar">
                        {activeList.length === 0 ? (
                            <div className="py-5 text-center text-xs text-fg-muted">
                                No matching index or stock option.
                            </div>
                        ) : (
                            activeList.slice(0, 120).map((sym) => {
                                const isActive = sym === value;
                                const isIdx = indices.includes(sym);
                                return (
                                    <button
                                        key={sym}
                                        type="button"
                                        role="option"
                                        aria-selected={isActive}
                                        onClick={() => {
                                            onChange(sym);
                                            setOpen(false);
                                            setSearch("");
                                        }}
                                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition cursor-pointer ${
                                            isActive
                                                ? "bg-brand-soft font-bold text-brand-text"
                                                : "text-fg hover:bg-surface-hover"
                                        }`}
                                    >
                                        <span className="truncate font-bold">{sym}</span>
                                        <span className="ml-2 shrink-0 text-micro font-medium text-fg-subtle">
                                            {isIdx ? INDEX_LABELS[sym] || "Index" : "Stock"}
                                        </span>
                                    </button>
                                );
                            })
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

const AI_CHART_LAYERS = {
    showVolume: true,
    showFootprint: true,
    showBigTrades: true,
    showProfile: true,
    showDelta: true,
    showCvd: true,
    showAbsorption: true,
};

function formatClockIst(dateObj) {
    const ist = new Date(dateObj.getTime() + 5.5 * 3600 * 1000);
    const hh = String(ist.getUTCHours()).padStart(2, "0");
    const mm = String(ist.getUTCMinutes()).padStart(2, "0");
    const ss = String(ist.getUTCSeconds()).padStart(2, "0");
    const dd = String(ist.getUTCDate()).padStart(2, "0");
    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][ist.getUTCMonth()];
    return `${hh}:${mm}:${ss} IST  ${dd} ${mon} ${ist.getUTCFullYear()}`;
}

const FOOTPRINT_PREFS_KEY = "bs_options_footprint_prefs_v6";

function OrderFlowTables({ activeBar, bigTrades, showFootprint, showBigTrades, isDaily, isSpot, stacked = false }) {
    if (!showFootprint && !showBigTrades) return null;
    const both = showFootprint && showBigTrades;
    return (
        <div
            className={`grid grid-cols-1 gap-2.5 ${
                both && !stacked ? "lg:grid-cols-[minmax(0,1.95fr)_minmax(240px,1fr)]" : ""
            }`}
        >
            {showFootprint && (
                <div className="bs-card-muted min-w-0 overflow-hidden rounded-xl">
                    <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5">
                        <h3 className="text-xs font-bold text-fg">
                            Footprint Details{" "}
                            <span className="font-mono tabular-nums font-medium text-fg-muted">
                                ({activeBar ? fmtIstTime(activeBar.time, isDaily) : "Last Bar"})
                            </span>
                        </h3>
                        {activeBar && (
                            <span className={`font-mono text-label font-bold tabular-nums ${activeBar.delta >= 0 ? "text-up" : "text-down"}`}>
                                Bar Δ {fmtSignedCompact(activeBar.delta)}
                            </span>
                        )}
                    </div>
                    <div className="bs-table-wrap">
                        <table className="bs-table text-label">
                            <thead>
                                <tr>
                                    <th className="bs-table-th px-2 py-1.5">Price</th>
                                    <th className="bs-table-th px-1.5 py-1.5 text-right">Bid Vol</th>
                                    <th className="bs-table-th px-1.5 py-1.5 text-right">Bid Δ</th>
                                    <th className="bs-table-th px-1.5 py-1.5 text-right">Ask Vol</th>
                                    <th className="bs-table-th px-1.5 py-1.5 text-right">Ask Δ</th>
                                    <th className="bs-table-th px-1.5 py-1.5 text-right">Total</th>
                                    <th className="bs-table-th px-1.5 py-1.5 text-right">Delta</th>
                                    <th className="bs-table-th px-1.5 py-1.5 text-right">Buy%</th>
                                    <th className="bs-table-th px-2 py-1.5 text-right">Sell%</th>
                                </tr>
                            </thead>
                            <tbody>
                                {(activeBar?.cells || []).map((cell, ci) => (
                                    <tr
                                        key={ci}
                                        className={`border-b border-line-subtle last:border-0 font-mono tabular-nums ${
                                            cell.isPoc ? "bg-amber-500/12 font-bold" : "hover:bg-surface-hover/40"
                                        }`}
                                    >
                                        <td className="px-2 py-1.5 font-semibold text-fg whitespace-nowrap">
                                            {cell.isPoc && <span className="mr-1 text-amber-400">▸</span>}
                                            {fmtPriceVal(cell.price, isSpot)}
                                        </td>
                                        <td className="px-1.5 py-1.5 text-right text-fg whitespace-nowrap">{fmtCompact(cell.bidVol)}</td>
                                        <td className="px-1.5 py-1.5 text-right text-up whitespace-nowrap">+{fmtCompact(cell.bidDelta)}</td>
                                        <td className="px-1.5 py-1.5 text-right text-fg whitespace-nowrap">{fmtCompact(cell.askVol)}</td>
                                        <td className="px-1.5 py-1.5 text-right text-down whitespace-nowrap">{fmtCompact(cell.askDelta)}</td>
                                        <td className="px-1.5 py-1.5 text-right text-fg whitespace-nowrap">{fmtCompact(cell.totalVol)}</td>
                                        <td className={`px-1.5 py-1.5 text-right font-bold whitespace-nowrap ${cell.delta >= 0 ? "text-up" : "text-down"}`}>
                                            {fmtSignedCompact(cell.delta)}
                                        </td>
                                        <td className="px-1.5 py-1.5 text-right text-fg-muted whitespace-nowrap">{cell.buyPct.toFixed(1)}%</td>
                                        <td className="px-2 py-1.5 text-right text-fg-muted whitespace-nowrap">{cell.sellPct.toFixed(1)}%</td>
                                    </tr>
                                ))}
                                {(!activeBar || !activeBar.cells.length) && (
                                    <tr>
                                        <td colSpan={9} className="px-3 py-5 text-center text-xs text-fg-muted">
                                            Select a bar to view price-level breakdown.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {showBigTrades && (
                <div className="bs-card-muted min-w-0 overflow-hidden rounded-xl">
                    <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
                        <h3 className="text-xs font-bold text-fg">Big Trades</h3>
                        <span className="text-micro font-semibold text-fg-subtle">
                            {isSpot ? "Activity Clusters" : "Top Clusters"}
                        </span>
                    </div>
                    <div className="bs-table-wrap">
                        <table className="bs-table text-label">
                            <thead>
                                <tr>
                                    <th className="bs-table-th px-2 py-1.5">Time</th>
                                    <th className="bs-table-th px-1.5 py-1.5 text-right">Price</th>
                                    <th className="bs-table-th px-1.5 py-1.5 text-right">Qty</th>
                                    <th className="bs-table-th px-2 py-1.5 text-right">Type</th>
                                </tr>
                            </thead>
                            <tbody>
                                {(bigTrades || []).slice(0, 6).map((tr) => (
                                    <tr
                                        key={tr.id}
                                        className="border-b border-line-subtle last:border-0 font-mono tabular-nums hover:bg-surface-hover/40"
                                    >
                                        <td className={`px-2 py-1.5 whitespace-nowrap ${tr.type === "BUY" ? "text-up" : "text-down"}`}>
                                            {fmtIstTimeWithSec(tr.time)}
                                        </td>
                                        <td className="px-1.5 py-1.5 text-right text-fg whitespace-nowrap">
                                            {fmtPriceVal(tr.price, isSpot)}
                                        </td>
                                        <td className="px-1.5 py-1.5 text-right font-semibold text-fg whitespace-nowrap">
                                            {fmtCompact(tr.qty)}
                                        </td>
                                        <td className="px-2 py-1.5 text-right whitespace-nowrap">
                                            <span
                                                className={`inline-flex rounded px-1.5 py-0.5 text-micro font-bold leading-none ${
                                                    tr.type === "BUY"
                                                        ? "bg-emerald-500/15 text-up"
                                                        : "bg-rose-500/15 text-down"
                                                }`}
                                            >
                                                {tr.type}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                                {(!bigTrades || bigTrades.length === 0) && (
                                    <tr>
                                        <td colSpan={4} className="px-3 py-5 text-center text-xs text-fg-muted">
                                            No large clusters detected.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </div>
    );
}

function loadFootprintPrefs() {
    try {
        const raw = localStorage.getItem(FOOTPRINT_PREFS_KEY);
        const p = raw ? JSON.parse(raw) : null;
        return p && typeof p === "object" ? p : {};
    } catch {
        return {};
    }
}

export default function FootprintConsole() {
    const { isDark } = useTheme();
    const [searchParams] = useSearchParams();
    const [initialPrefs] = useState(loadFootprintPrefs);
    const paramSymbol = searchParams.get("symbol")?.trim().toUpperCase() || "";
    const paramExpiry = searchParams.get("expiry")?.trim().slice(0, 10) || "";
    const paramRight = searchParams.get("right")?.trim().toUpperCase() || "";
    const paramStrikeRaw = searchParams.get("strike");
    const paramStrike = paramStrikeRaw != null && paramStrikeRaw !== "" && Number.isFinite(Number(paramStrikeRaw))
        ? Number(paramStrikeRaw)
        : null;
    const paramView = searchParams.get("view")?.trim().toLowerCase() || "";

    const [indicesList, setIndicesList] = useState(DEFAULT_INDICES);
    const [stocksList, setStocksList] = useState([]);
    const [symbol, setSymbol] = useState(() => paramSymbol || String(initialPrefs.symbol || "NIFTY").toUpperCase());
    const [expiries, setExpiries] = useState([]);
    const [expiry, setExpiry] = useState(() => paramExpiry || String(initialPrefs.expiry || ""));
    const [right] = useState(() => {
        if (paramRight === "PE" || paramRight === "CE") return paramRight;
        return initialPrefs.right === "PE" ? "PE" : "CE";
    });
    const [strikes, setStrikes] = useState([]);
    const [chainRows, setChainRows] = useState([]);
    const [strike, setStrike] = useState(() => {
        if (paramStrike != null) return paramStrike;
        return initialPrefs.strike != null && Number.isFinite(Number(initialPrefs.strike)) ? Number(initialPrefs.strike) : null;
    });
    const [optTimeframe, setOptTimeframe] = useState(() => initialPrefs.optTimeframe || "5m");
    const [optShowFootprint, setOptShowFootprint] = useState(() => {
        if (paramView === "footprint") return true;
        return typeof initialPrefs.optShowFootprint === "boolean" ? initialPrefs.optShowFootprint : false;
    });
    const [optShowBigTrades, setOptShowBigTrades] = useState(() => (typeof initialPrefs.optShowBigTrades === "boolean" ? initialPrefs.optShowBigTrades : false));
    const [optShowDelta, setOptShowDelta] = useState(() => (typeof initialPrefs.optShowDelta === "boolean" ? initialPrefs.optShowDelta : false));
    const [optShowLiquidityWall, setOptShowLiquidityWall] = useState(() => (typeof initialPrefs.optShowLiquidityWall === "boolean" ? initialPrefs.optShowLiquidityWall : false));
    const [optShowPoc, setOptShowPoc] = useState(() => (typeof initialPrefs.optShowPoc === "boolean" ? initialPrefs.optShowPoc : true));
    const [optShowTools, setOptShowTools] = useState(() => (typeof initialPrefs.optShowTools === "boolean" ? initialPrefs.optShowTools : false));
    const [optView, setOptView] = useState(() => (initialPrefs.optView === "tv" ? "tv" : "chart")); // "chart" | "tv"
    const [viewMode, setViewMode] = useState(() => (initialPrefs.viewMode === "heatmap" ? "heatmap" : "clean")); // "clean" (AI Chart style) | "heatmap"
    const [selectedBarIdx, setSelectedBarIdx] = useState(-1);

    // Right Spot Console state
    const [spotTimeframe, setSpotTimeframe] = useState(() => initialPrefs.spotTimeframe || "5m");
    const [spotShowFootprint, setSpotShowFootprint] = useState(() => (typeof initialPrefs.spotShowFootprint === "boolean" ? initialPrefs.spotShowFootprint : false));
    const [spotShowBigTrades, setSpotShowBigTrades] = useState(() => (typeof initialPrefs.spotShowBigTrades === "boolean" ? initialPrefs.spotShowBigTrades : false));
    const [spotShowDelta, setSpotShowDelta] = useState(() => (typeof initialPrefs.spotShowDelta === "boolean" ? initialPrefs.spotShowDelta : false));
    const [spotShowLiquidityWall, setSpotShowLiquidityWall] = useState(() => (typeof initialPrefs.spotShowLiquidityWall === "boolean" ? initialPrefs.spotShowLiquidityWall : false));
    const [spotShowPoc, setSpotShowPoc] = useState(() => (typeof initialPrefs.spotShowPoc === "boolean" ? initialPrefs.spotShowPoc : true));
    const [spotShowTools, setSpotShowTools] = useState(() => (typeof initialPrefs.spotShowTools === "boolean" ? initialPrefs.spotShowTools : false));
    const [spotSelectedBarIdx, setSpotSelectedBarIdx] = useState(-1);
    const [spotView, setSpotView] = useState(() =>
        initialPrefs.spotView === "aichart" || initialPrefs.spotView === "tv" ? initialPrefs.spotView : "footprint"
    ); // "footprint" | "aichart" | "tv"
    const [spotExpanded, setSpotExpanded] = useState(false);

    useEffect(() => {
        try {
            localStorage.setItem(
                FOOTPRINT_PREFS_KEY,
                JSON.stringify({
                    symbol,
                    expiry,
                    right,
                    strike,
                    optTimeframe,
                    optShowFootprint,
                    optShowBigTrades,
                    optShowDelta,
                    optShowLiquidityWall,
                    optShowPoc,
                    optShowTools,
                    optView,
                    viewMode,
                    spotTimeframe,
                    spotShowFootprint,
                    spotShowBigTrades,
                    spotShowDelta,
                    spotShowLiquidityWall,
                    spotShowPoc,
                    spotShowTools,
                    spotView,
                })
            );
        } catch {
            /* ignore storage quota errors */
        }
    }, [symbol, expiry, right, strike, optTimeframe, optShowFootprint, optShowBigTrades, optShowDelta, optShowLiquidityWall, optShowPoc, optShowTools, optView, viewMode, spotTimeframe, spotShowFootprint, spotShowBigTrades, spotShowDelta, spotShowLiquidityWall, spotShowPoc, spotShowTools, spotView]);

    const [marketStatus, setMarketStatus] = useState({ isOpen: false });
    const [spotQuote, setSpotQuote] = useState(null);
    const [spotChange, setSpotChange] = useState(null);
    const [spotChangePct, setSpotChangePct] = useState(null);
    const spotPrevCloseRef = useRef(null);
    const chainReqRef = useRef(0);
    const contractReqRef = useRef(0);
    const spotReqRef = useRef(0);
    const contractInFlightRef = useRef(false);
    const spotInFlightRef = useRef(false);
    const [loadedChainSymbol, setLoadedChainSymbol] = useState("");
    const [optPoints, setOptPoints] = useState([]);
    const [optLoading, setOptLoading] = useState(true);
    const [optError, setOptError] = useState(null);

    const [spotRawBars, setSpotRawBars] = useState([]);
    const [spotLoading, setSpotLoading] = useState(true);
    const [spotError, setSpotError] = useState(null);

    const [quotes, setQuotes] = useState([]);
    const [clock, setClock] = useState(() => new Date());
    const [viewportMode, setViewportMode] = useState(() => {
        if (typeof window === "undefined") return "desktop";
        if (window.innerWidth < 640) return "mobile";
        if (window.innerWidth < 1024) return "tablet";
        return "desktop";
    });
    const [viewportHeight, setViewportHeight] = useState(() =>
        typeof window === "undefined" ? 800 : window.innerHeight
    );
    const prevOptCumVolRef = useRef(null);
    useEffect(() => {
        prevOptCumVolRef.current = null;
    }, [symbol, expiry, strike, right]);

    useEffect(() => {
        const onResize = () => {
            setViewportHeight(window.innerHeight);
            if (window.innerWidth < 640) setViewportMode("mobile");
            else if (window.innerWidth < 1024) setViewportMode("tablet");
            else setViewportMode("desktop");
        };
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
    }, []);

    // Allow exiting fullscreen Spot console with Escape key & lock background scroll
    useEffect(() => {
        if (!spotExpanded) return undefined;
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        const onKey = (e) => {
            if (e.key === "Escape") setSpotExpanded(false);
        };
        window.addEventListener("keydown", onKey);
        return () => {
            document.body.style.overflow = prevOverflow;
            window.removeEventListener("keydown", onKey);
        };
    }, [spotExpanded]);

    const activeMeta = useMemo(
        () => getInstrumentMeta(symbol, indicesList),
        [symbol, indicesList]
    );

    // Load strictly Indices & Stock Options (explicitly excludes MCX & Crypto).
    useEffect(() => {
        fetchSymbolList()
            .then((d) => {
                if (Array.isArray(d?.indices) && d.indices.length > 0) {
                    setIndicesList(d.indices.map((s) => String(s).toUpperCase()));
                }
                if (Array.isArray(d?.stocks)) {
                    setStocksList(d.stocks.map((s) => String(s).toUpperCase()).sort());
                }
            })
            .catch(() => {});
    }, []);

    const activeOptTfObj = useMemo(
        () => TIMEFRAMES.find((t) => t.key === optTimeframe) || TIMEFRAMES[2],
        [optTimeframe]
    );

    const activeSpotTfObj = useMemo(
        () => TIMEFRAMES.find((t) => t.key === spotTimeframe) || TIMEFRAMES[2],
        [spotTimeframe]
    );

    useEffect(() => {
        const id = setInterval(() => setClock(new Date()), 1000);
        return () => clearInterval(id);
    }, []);

    const loadQuotes = useCallback(() => {
        fetchIndexQuotes()
            .then((d) => setQuotes(Array.isArray(d?.indices) ? d.indices : []))
            .catch(() => {});
    }, []);

    useEffect(() => {
        loadQuotes();
        const id = setInterval(loadQuotes, 30000);
        return () => clearInterval(id);
    }, [loadQuotes]);

    const loadChain = useCallback(async (sym, exp) => {
        const reqId = ++chainReqRef.current;
        try {
            const data = await fetchOptionChain(sym, exp || undefined);
            if (reqId !== chainReqRef.current) return;
            const nextExpiries = Array.isArray(data.expiries) ? data.expiries : [];
            const nextRows = Array.isArray(data.rows) ? data.rows : [];
            const strikeList = nextRows
                .map((r) => Number(r.strike))
                .filter((n) => Number.isFinite(n))
                .sort((a, b) => a - b);

            setExpiries(nextExpiries);
            setStrikes(strikeList);
            setChainRows(nextRows);
            setSpotQuote(data.spotPrice ?? null);
            setSpotChange(data.spotChange ?? null);
            setSpotChangePct(data.spotChangePercent ?? null);
            spotPrevCloseRef.current = data.spotPrevClose ?? null;
            setMarketStatus(data.marketStatus || { isOpen: false });
            setLoadedChainSymbol(sym);

            const chosenExp = exp && nextExpiries.includes(exp) ? exp : data.selectedExpiry || nextExpiries[0] || "";
            if (chosenExp && chosenExp !== exp) setExpiry(chosenExp);

            setStrike((prev) => {
                if (prev != null && strikeList.includes(Number(prev))) return prev;
                if (data.atmStrike != null && strikeList.includes(Number(data.atmStrike))) return Number(data.atmStrike);
                return strikeList[Math.floor(strikeList.length / 2)] ?? null;
            });
        } catch (err) {
            if (reqId === chainReqRef.current) setOptError(err.message);
        }
    }, []);

    const prevSymRef = useRef(symbol);
    useEffect(() => {
        const symChanged = prevSymRef.current !== symbol;
        prevSymRef.current = symbol;
        if (symChanged) {
            // Clear previous symbol's quote, prevClose, chain, and bars immediately
            // so switching symbols never shows stale strikes or cross-symbol % change.
            contractReqRef.current++;
            contractInFlightRef.current = false;
            spotPrevCloseRef.current = null;
            setLoadedChainSymbol("");
            setExpiries([]);
            setStrikes([]);
            setChainRows([]);
            setSpotQuote(null);
            setSpotChange(null);
            setSpotChangePct(null);
            setExpiry("");
            setStrike(null);
            setOptPoints([]);
            setOptLoading(true);
            setOptError(null);
            setSpotRawBars([]);
            setSelectedBarIdx(-1);
            setSpotSelectedBarIdx(-1);
            loadChain(symbol, "");
        } else {
            // Initial mount / page refresh: keep saved expiry & strike if still valid in live chain
            loadChain(symbol, expiry || "");
        }
    }, [symbol, loadChain]); // eslint-disable-line react-hooks/exhaustive-deps

    const loadContract = useCallback((silent = false) => {
        if (!symbol || !expiry || strike == null) return;
        // Never fire option history with a previous symbol's stale expiry/strike
        if (loadedChainSymbol !== symbol) return;
        if (expiries.length > 0 && !expiries.includes(expiry)) return;
        if (strikes.length > 0 && !strikes.includes(Number(strike))) return;
        // Avoid piling up duplicate slow background polls
        if (silent && contractInFlightRef.current) return;

        const reqId = ++contractReqRef.current;
        contractInFlightRef.current = true;
        if (!silent) {
            setOptLoading(true);
            setOptError(null);
            setOptPoints([]);
            setSelectedBarIdx(-1);
        }

        const ticker = optionTicker(symbol, expiry, strike, right);
        const toSec = Math.floor(Date.now() / 1000);
        const lookbackDays = activeOptTfObj.key === "D" ? 180 : activeOptTfObj.key === "1h" ? 30 : 12;
        const fromSec = toSec - lookbackDays * 86400;
        const tvUrl = `${API_URL}/api/tv/history?symbol=${encodeURIComponent(ticker)}&resolution=${encodeURIComponent(activeOptTfObj.tvRes)}&from=${fromSec}&to=${toSec}`;

        // Use the EXACT same broker /api/tv/history feed as TradingView ContractChartModal
        // so full multi-day OHLCV candles + real wicks & volume match identically.
        fetch(tvUrl, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) })
            .then((r) => (r.ok ? r.json() : null))
            .then(async (tv) => {
                if (reqId !== contractReqRef.current) return;
                if (tv?.s === "ok" && Array.isArray(tv.t) && tv.t.length > 0) {
                    const brokerBars = tv.t.map((t, i) => ({
                        time: Number(t),
                        open: Number(tv.o[i]),
                        high: Number(tv.h[i]),
                        low: Number(tv.l[i]),
                        close: Number(tv.c[i]),
                        value: Number(tv.c[i]),
                        volume: Number(tv.v?.[i] || 0),
                    }));
                    setOptPoints(brokerBars);
                    if (!silent) setSelectedBarIdx(-1);
                    return;
                }
                // Fallback to multi-day /contract-history if broker/TV feed returns no bars
                const data = await fetchContractHistory(symbol, { strike, expiry, right });
                if (reqId !== contractReqRef.current) return;
                const raw = Array.isArray(data?.points) ? data.points : [];
                const normalized = raw.map((p) => ({
                    ...p,
                    time: Number(p.time) - IST_OFFSET_SEC,
                }));
                setOptPoints(aggregateBars(normalized, activeOptTfObj.key));
                if (!silent) setSelectedBarIdx(-1);
            })
            .catch((err) => {
                if (reqId !== contractReqRef.current) return;
                if (!silent) {
                    setOptPoints([]);
                    setOptError(err.message);
                }
            })
            .finally(() => {
                if (reqId === contractReqRef.current) {
                    contractInFlightRef.current = false;
                    if (!silent) setOptLoading(false);
                }
            });
    }, [symbol, expiry, strike, right, loadedChainSymbol, expiries, strikes, activeOptTfObj]);

    useEffect(() => {
        loadContract(false);
    }, [loadContract]);

    const loadSpotHistory = useCallback((silent = false) => {
        if (silent && spotInFlightRef.current) return;
        const reqId = ++spotReqRef.current;
        spotInFlightRef.current = true;
        if (!silent) {
            setSpotLoading(true);
            setSpotError(null);
            setSpotSelectedBarIdx(-1);
        }
        const toSec = Math.floor(Date.now() / 1000);
        const lookbackDays = activeSpotTfObj.key === "D" ? 90 : activeSpotTfObj.key === "1h" ? 20 : 5;
        const fromSec = toSec - lookbackDays * 86400;
        const url = `${API_URL}/api/tv/history?symbol=${encodeURIComponent(symbol)}&resolution=${encodeURIComponent(activeSpotTfObj.tvRes)}&from=${fromSec}&to=${toSec}`;

        fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) })
            .then((r) => {
                if (!r.ok) throw new Error(`Spot chart failed (${r.status})`);
                return r.json();
            })
            .then((d) => {
                if (reqId !== spotReqRef.current) return;
                if (d?.s !== "ok" || !Array.isArray(d.t)) {
                    if (!silent) setSpotRawBars([]);
                    return;
                }
                const list = d.t.map((t, i) => ({
                    time: Number(t),
                    open: Number(d.o[i]),
                    high: Number(d.h[i]),
                    low: Number(d.l[i]),
                    close: Number(d.c[i]),
                    volume: Number(d.v?.[i] || 0),
                }));
                setSpotRawBars(list);
                setSpotError(null);
            })
            .catch((err) => {
                if (reqId !== spotReqRef.current) return;
                if (!silent) {
                    setSpotRawBars([]);
                    setSpotError(err.message);
                }
            })
            .finally(() => {
                if (reqId === spotReqRef.current) {
                    spotInFlightRef.current = false;
                    if (!silent) setSpotLoading(false);
                }
            });
    }, [symbol, activeSpotTfObj]);

    useEffect(() => {
        loadSpotHistory(false);
    }, [loadSpotHistory]);

    const isMarketOpen = parseMarketOpen(marketStatus);

    // Live socket ticks: update spot quote + latest option/spot candle in real time (~1s)
    useEffect(() => {
        if (!symbol) return undefined;
        const unsubscribe = subscribeLiveTicks(
            symbol,
            (frame) => {
                if (!frame) return;
                const frameSec = toEpochSec(frame.timestamp);
                const spot = frame.spot != null ? Number(frame.spot) : null;
                if (spot != null && Number.isFinite(spot)) {
                    setSpotQuote(spot);
                    const prevClose = spotPrevCloseRef.current;
                    if (prevClose != null && Number(prevClose) > 0) {
                        const diff = spot - Number(prevClose);
                        setSpotChange(diff);
                        setSpotChangePct((diff / Number(prevClose)) * 100);
                    }
                    // Patch latest intraday spot candle live
                    if (activeSpotTfObj.key !== "D") {
                        const bucketSec = activeSpotTfObj.minutes * 60;
                        const barTime = Math.floor(frameSec / bucketSec) * bucketSec;
                        setSpotRawBars((prev) => {
                            if (!prev.length) return prev;
                            const last = prev[prev.length - 1];
                            if (barTime === last.time) {
                                if (last.close === spot && last.high >= spot && last.low <= spot) return prev;
                                const updated = {
                                    ...last,
                                    high: Math.max(last.high, spot),
                                    low: Math.min(last.low, spot),
                                    close: spot,
                                };
                                return [...prev.slice(0, -1), updated];
                            }
                            if (barTime > last.time) {
                                return [...prev, { time: barTime, open: spot, high: spot, low: spot, close: spot, volume: 0 }];
                            }
                            return prev;
                        });
                    }
                }

                // Patch latest option candle live when tick matches selected expiry & strike
                if (expiry && strike != null && Array.isArray(frame.ticks)) {
                    if (frame.expiry && String(frame.expiry).slice(0, 10) !== String(expiry).slice(0, 10)) return;
                    const match = frame.ticks.find((t) => Number(t.strike) === Number(strike));
                    const rawLtp = match ? (right === "CE" ? match.ceLtp : match.peLtp) : null;
                    const rawVol = match ? (right === "CE" ? match.ceVolume : match.peVolume) : null;
                    const cumVol = rawVol != null && Number.isFinite(Number(rawVol)) ? Number(rawVol) : null;
                    let deltaVol = 0;
                    if (cumVol != null) {
                        if (prevOptCumVolRef.current != null && cumVol >= prevOptCumVolRef.current) {
                            deltaVol = cumVol - prevOptCumVolRef.current;
                        }
                        prevOptCumVolRef.current = cumVol;
                    }
                    const ltp = rawLtp != null ? Number(rawLtp) : null;
                    if (ltp != null && Number.isFinite(ltp) && ltp > 0 && activeOptTfObj.key !== "D") {
                        const optBucketSec = activeOptTfObj.minutes * 60;
                        const barTime = Math.floor(frameSec / optBucketSec) * optBucketSec;
                        setOptPoints((prev) => {
                            if (!prev.length) return prev;
                            const last = prev[prev.length - 1];
                            const lastOpen = Number(last.open ?? last.value ?? last.close ?? ltp);
                            const lastHigh = Number(last.high ?? last.value ?? last.close ?? ltp);
                            const lastLow = Number(last.low ?? last.value ?? last.close ?? ltp);
                            if (barTime === last.time) {
                                if (deltaVol === 0 && Number(last.close ?? last.value) === ltp && lastHigh >= ltp && lastLow <= ltp) return prev;
                                return [
                                    ...prev.slice(0, -1),
                                    {
                                        ...last,
                                        open: lastOpen,
                                        high: Math.max(lastHigh, ltp),
                                        low: Math.min(lastLow, ltp),
                                        close: ltp,
                                        value: ltp,
                                        volume: Number(last.volume || 0) + deltaVol,
                                    },
                                ];
                            }
                            if (barTime > last.time) {
                                return [...prev, { time: barTime, open: ltp, high: ltp, low: ltp, close: ltp, value: ltp, volume: deltaVol }];
                            }
                            return prev;
                        });
                    }
                }
            },
            (status) => {
                if (status) {
                    setMarketStatus((prev) => ({
                        ...(prev && typeof prev === "object" ? prev : {}),
                        isOpen: Boolean(status.marketOpen),
                        feedConnected: status.feedConnected,
                    }));
                }
            }
        );
        return unsubscribe;
    }, [symbol, expiry, strike, right, activeSpotTfObj, activeOptTfObj]);

    // Silent background poll every 15s during market hours so volumes/OI/new bars stay fresh
    useEffect(() => {
        if (!isMarketOpen) return undefined;
        const id = setInterval(() => {
            loadContract(true);
            loadSpotHistory(true);
        }, 15000);
        return () => clearInterval(id);
    }, [isMarketOpen, loadContract, loadSpotHistory]);

    const optionFootprint = useMemo(() => {
        // optPoints already arrive at activeOptTfObj resolution from /api/tv/history (or aggregated fallback)
        const count = optShowFootprint ? 120 : 260;
        return buildFootprintData(optPoints.slice(-count), { levels: 6, imbalanceRatio: 1.5 });
    }, [optPoints, optShowFootprint]);

    const spotFootprint = useMemo(() => {
        const count = spotShowFootprint ? 80 : 260;
        return buildFootprintData(spotRawBars.slice(-count), { levels: 5, imbalanceRatio: 1.5 });
    }, [spotRawBars, spotShowFootprint]);

    // Real Liquidity Walls for Spot (top Call OI resistance & Put OI support walls from Option Chain)
    const spotLiquidityWalls = useMemo(() => {
        if (!chainRows.length) return [];
        const refSpot = Number(spotQuote || spotRawBars[spotRawBars.length - 1]?.close || 0);
        const ceRanked = [...chainRows]
            .filter((r) => Number(r.ce?.oi) > 0 && (!refSpot || Number(r.strike) >= refSpot * 0.992))
            .sort((a, b) => Number(b.ce.oi) - Number(a.ce.oi))
            .slice(0, 2);
        const peRanked = [...chainRows]
            .filter((r) => Number(r.pe?.oi) > 0 && (!refSpot || Number(r.strike) <= refSpot * 1.008))
            .sort((a, b) => Number(b.pe.oi) - Number(a.pe.oi))
            .slice(0, 2);
        const maxOi = Math.max(
            1,
            ...ceRanked.map((r) => Number(r.ce.oi)),
            ...peRanked.map((r) => Number(r.pe.oi))
        );
        const fmtOiWall = (v) => {
            const n = Number(v) || 0;
            if (n >= 1e7) return `${(n / 1e7).toFixed(2)}Cr`;
            if (n >= 1e5) return `${(n / 1e5).toFixed(1)}L`;
            return fmtCompact(n);
        };
        return [
            ...ceRanked.map((r) => ({
                price: Number(r.strike),
                side: "resistance",
                strength: Number(r.ce.oi) / maxOi,
                label: `CE WALL ${r.strike} · ${fmtOiWall(r.ce.oi)}`,
            })),
            ...peRanked.map((r) => ({
                price: Number(r.strike),
                side: "support",
                strength: Number(r.pe.oi) / maxOi,
                label: `PE WALL ${r.strike} · ${fmtOiWall(r.pe.oi)}`,
            })),
        ];
    }, [chainRows, spotQuote, spotRawBars]);

    // Real Liquidity Walls for Options (highest-volume price shelves above & below current premium)
    const optLiquidityWalls = useMemo(() => {
        const bars = optionFootprint.bars;
        if (!bars.length) return [];
        const ltp = Number(bars[bars.length - 1]?.close || 0);
        const buckets = new Map();
        for (const b of bars.slice(-80)) {
            for (const c of b.cells || []) {
                const key = Number(c.price);
                buckets.set(key, (buckets.get(key) || 0) + (Number(c.totalVol) || 0));
            }
        }
        const entries = [...buckets.entries()].map(([price, vol]) => ({ price, vol }));
        const res = entries
            .filter((e) => e.price >= ltp)
            .sort((a, b) => b.vol - a.vol)
            .slice(0, 2);
        const sup = entries
            .filter((e) => e.price < ltp)
            .sort((a, b) => b.vol - a.vol)
            .slice(0, 2);
        const maxV = Math.max(1, ...res.map((e) => e.vol), ...sup.map((e) => e.vol));
        return [
            ...res.map((e) => ({
                price: e.price,
                side: "resistance",
                strength: e.vol / maxV,
                label: `RES WALL ${e.price.toFixed(1)} · ${fmtCompact(e.vol)}`,
            })),
            ...sup.map((e) => ({
                price: e.price,
                side: "support",
                strength: e.vol / maxV,
                label: `SUP WALL ${e.price.toFixed(1)} · ${fmtCompact(e.vol)}`,
            })),
        ];
    }, [optionFootprint.bars]);

    // Rich Spot Session Order Flow summary for the upgraded Right panel
    const spotSummary = useMemo(() => {
        const all = buildFootprintData(spotRawBars.slice(-24), { levels: 5, imbalanceRatio: 1.5 }).bars;
        if (!all.length) return null;
        let bid = 0;
        let ask = 0;
        let pocBar = all[0];
        for (const b of all) {
            bid += b.bidVol;
            ask += b.askVol;
            if (b.totalVol > pocBar.totalVol) pocBar = b;
        }
        const total = bid + ask;
        const netDelta = bid - ask;
        const buyPct = total > 0 ? (bid / total) * 100 : 50;
        const lastDelta = all[all.length - 1].delta;
        return { netDelta, lastDelta, buyPct, sellPct: 100 - buyPct, totalVol: total, pocPrice: pocBar.pocPrice };
    }, [spotRawBars]);

    const activeBar = useMemo(() => {
        const bars = optionFootprint.bars;
        if (!bars.length) return null;
        if (selectedBarIdx >= 0 && selectedBarIdx < bars.length) return bars[selectedBarIdx];
        return bars[bars.length - 1];
    }, [optionFootprint.bars, selectedBarIdx]);

    const activeSpotBar = useMemo(() => {
        const bars = spotFootprint.bars;
        if (!bars.length) return null;
        if (spotSelectedBarIdx >= 0 && spotSelectedBarIdx < bars.length) return bars[spotSelectedBarIdx];
        return bars[bars.length - 1];
    }, [spotFootprint.bars, spotSelectedBarIdx]);

    const statusItems = useMemo(() => {
        const want = ["NIFTY", "BANKNIFTY", "INDIAVIX", "INDIA VIX"];
        const picked = quotes.filter((q) => {
            const sym = String(q.symbol || q.name || "").toUpperCase().replace(/\s+/g, "");
            return want.some((w) => sym === w.replace(/\s+/g, ""));
        });
        return picked.slice(0, 3);
    }, [quotes]);

    const handleRefreshAll = () => {
        loadChain(symbol, expiry);
        loadContract(false);
        loadSpotHistory(false);
        loadQuotes();
    };

    const spotUp = Number(spotChange || 0) >= 0;

    const isMobile = viewportMode === "mobile";
    const optHasTables = optView === "chart" && (optShowFootprint || optShowBigTrades);
    const spotHasTables = spotView === "footprint" && (spotShowFootprint || spotShowBigTrades);
    const optChartHeight = optShowFootprint
        ? (isMobile ? 320 : viewportMode === "tablet" ? 380 : 410)
        : optHasTables
          ? (isMobile ? 260 : viewportMode === "tablet" ? 295 : 340)
          : (isMobile ? 320 : viewportMode === "tablet" ? 390 : 458);
    const spotChartHeight = spotExpanded
        ? Math.max(
              isMobile ? 320 : 420,
              viewportHeight - (spotHasTables ? (isMobile ? 360 : 340) : spotShowDelta ? (isMobile ? 340 : 320) : isMobile ? 220 : 210)
          )
        : spotShowFootprint
          ? (isMobile ? 320 : viewportMode === "tablet" ? 380 : 410)
          : spotHasTables
            ? (isMobile ? 260 : viewportMode === "tablet" ? 295 : 340)
            : (isMobile ? 310 : viewportMode === "tablet" ? 370 : 458);

    return (
        <div className="mx-auto flex w-full max-w-[1920px] flex-1 flex-col gap-2.5 sm:gap-3 px-2 py-2 sm:px-4 sm:py-3 overflow-x-clip">
            {/* ───────────────── RESPONSIVE SPLIT CONSOLE GRID ───────────────── */}
            <div
                className={`grid flex-1 grid-cols-1 gap-2.5 sm:gap-3 min-w-0 ${
                    spotExpanded ? "" : "lg:grid-cols-[minmax(0,1.62fr)_minmax(340px,1fr)] xl:grid-cols-[minmax(0,1.78fr)_minmax(470px,1fr)]"
                }`}
            >
                {/* LEFT: OPTIONS PREMIUM FOOTPRINT + DETAILS & BIG TRADES */}
                {!spotExpanded && (
                    <section className="bs-card flex min-w-0 flex-col gap-2.5 p-3">
                        {/* Header & Controls */}
                        <div className="flex flex-col gap-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-fg whitespace-nowrap">
                                        {optShowFootprint ? "Options Footprint" : "Options Chart"}
                                    </h1>
                                    <span className="bs-badge font-medium">
                                        Indices &amp; Stock Options
                                    </span>
                                    <span className="bs-badge bs-badge-brand font-mono tabular-nums">
                                        {symbol} {strike ?? "—"} {right}
                                    </span>
                                    {expiry && (
                                        <span className="bs-badge font-mono tabular-nums text-fg-muted">
                                            Exp {expiry}
                                        </span>
                                    )}
                                </div>

                                <div className="flex items-center gap-1.5">
                                    {/* Clean (AI Chart) vs Heatmap toggle (only in Footprint mode) */}
                                    {optShowFootprint && (
                                        <div className="inline-flex h-7 items-center rounded-lg border border-line bg-surface-raised p-0.5">
                                            {[
                                                { key: "clean", label: "Clean" },
                                                { key: "heatmap", label: "Blocks" },
                                            ].map((m) => (
                                                <button
                                                    key={m.key}
                                                    type="button"
                                                    onClick={() => setViewMode(m.key)}
                                                    className={`rounded-md px-2 py-0.5 text-micro font-bold transition cursor-pointer ${
                                                        viewMode === m.key
                                                            ? "bg-brand-soft text-brand-text ring-1 ring-brand-border"
                                                            : "text-fg-muted hover:text-fg"
                                                    }`}
                                                >
                                                    {m.label}
                                                </button>
                                            ))}
                                        </div>
                                    )}

                                    <Link
                                        to={`/option-chain/${symbol.toLowerCase()}`}
                                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-surface-raised px-2.5 text-label font-semibold text-fg-muted transition hover:border-brand-border hover:text-brand-text whitespace-nowrap"
                                    >
                                        <span>Open Chain</span>
                                        <FiExternalLink size={10} />
                                    </Link>
                                    <button
                                        type="button"
                                        onClick={handleRefreshAll}
                                        title="Refresh live data"
                                        aria-label="Refresh live data"
                                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface-raised text-fg-muted transition hover:border-brand-border hover:text-brand-text cursor-pointer"
                                    >
                                        <FiRefreshCw size={12} className={optLoading || spotLoading ? "animate-spin text-brand-text" : ""} />
                                    </button>
                                </div>
                            </div>

                            {/* Contract Selectors + Timeframes */}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <OptionsSymbolPicker
                                        value={symbol}
                                        indices={indicesList}
                                        stocks={stocksList}
                                        onChange={setSymbol}
                                    />

                                    <div
                                        role="group"
                                        aria-label="Option chart mode"
                                        className="inline-flex h-8 items-center rounded-lg border border-line bg-surface-raised p-0.5"
                                    >
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setOptView("chart");
                                                setOptShowFootprint(false);
                                            }}
                                            aria-pressed={optView === "chart" && !optShowFootprint}
                                            className={`inline-flex h-full items-center rounded-md px-2.5 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                                optView === "chart" && !optShowFootprint
                                                    ? "bg-brand text-white shadow-xs"
                                                    : "text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            Candles
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setOptView("chart");
                                                setOptShowFootprint(true);
                                            }}
                                            aria-pressed={optView === "chart" && optShowFootprint}
                                            className={`inline-flex h-full items-center gap-1 rounded-md px-2.5 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                                optView === "chart" && optShowFootprint
                                                    ? "bg-brand-soft text-brand-text ring-1 ring-brand-border"
                                                    : "text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            <FiLayers size={11} />
                                            <span>Footprint</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setOptView("tv")}
                                            aria-pressed={optView === "tv"}
                                            title="Full AI Chart (TradingView Drawing Tools & Indicators)"
                                            className={`inline-flex h-full items-center rounded-md px-2.5 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                                optView === "tv"
                                                    ? "bg-sky-600 text-white shadow-xs"
                                                    : "text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            AI Chart
                                        </button>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => setOptShowBigTrades((v) => !v)}
                                        aria-pressed={optShowBigTrades}
                                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                            optShowBigTrades
                                                ? "border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                                                : "border-line bg-surface-raised text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        <span className={`h-2 w-2 rounded-full ${optShowBigTrades ? "bg-amber-400" : "bg-fg-subtle"}`} />
                                        <span>Big Trades</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setOptShowDelta((v) => !v)}
                                        aria-pressed={optShowDelta}
                                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                            optShowDelta
                                                ? "border-sky-500/50 bg-sky-500/15 text-sky-600 dark:text-sky-300"
                                                : "border-line bg-surface-raised text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        <span className="font-mono text-xs leading-none">Δ</span>
                                        <span>Delta</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setOptShowLiquidityWall((v) => !v)}
                                        aria-pressed={optShowLiquidityWall}
                                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                            optShowLiquidityWall
                                                ? "border-fuchsia-500/50 bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-300"
                                                : "border-line bg-surface-raised text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        <span className={`h-2 w-2 rounded-xs ${optShowLiquidityWall ? "bg-fuchsia-400" : "bg-fg-subtle"}`} />
                                        <span>Liquidity Wall</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setOptShowPoc((v) => !v)}
                                        aria-pressed={optShowPoc}
                                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                            optShowPoc
                                                ? "border-amber-500/60 bg-amber-500/18 text-amber-600 dark:text-amber-300"
                                                : "border-line bg-surface-raised text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        <span className={`h-2 w-2 rounded-full ${optShowPoc ? "bg-amber-400" : "bg-fg-subtle"}`} />
                                        <span>POC</span>
                                    </button>

                                    {!optShowFootprint && (
                                        <button
                                            type="button"
                                            onClick={() => setOptShowTools((v) => !v)}
                                            aria-pressed={optShowTools}
                                            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                                optShowTools
                                                    ? "border-cyan-500/60 bg-cyan-500/18 text-cyan-600 dark:text-cyan-300"
                                                    : "border-line bg-surface-raised text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            <span className="font-mono text-xs leading-none">╱</span>
                                            <span>Tools</span>
                                        </button>
                                    )}
                                </div>

                                <div className="inline-flex max-w-full overflow-x-auto scrollbar-none items-center rounded-lg border border-line bg-surface-raised p-0.5">
                                    {TIMEFRAMES.map((tf) => (
                                        <button
                                            key={tf.key}
                                            type="button"
                                            onClick={() => setOptTimeframe(tf.key)}
                                            className={`rounded-md px-2.5 py-1 text-label font-bold transition cursor-pointer ${
                                                optTimeframe === tf.key
                                                    ? "bg-brand text-white shadow-xs"
                                                    : "text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            {tf.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>

                        {/* Option Premium Chart (TradingView / Footprint / Normal Candles) */}
                        {optView === "tv" ? (
                            <div className="flex h-[460px] sm:h-[520px] lg:h-[560px] w-full flex-col overflow-hidden rounded-xl border border-line bg-surface">
                                {expiry && strike != null ? (
                                    <TradingViewChart
                                        key={`${optionTicker(symbol, expiry, strike, right)}_${activeOptTfObj.tvRes}_${isDark ? "dark" : "light"}`}
                                        symbol={optionTicker(symbol, expiry, strike, right)}
                                        interval={activeOptTfObj.tvRes}
                                        height="100%"
                                        contextKey="footprint-opt-tv"
                                    />
                                ) : (
                                    <div className="flex h-full items-center justify-center text-xs text-fg-muted">
                                        Loading contract…
                                    </div>
                                )}
                            </div>
                        ) : optLoading && !optionFootprint.bars.length ? (
                            <div className="flex h-[380px] items-center justify-center rounded-xl border border-line bg-surface-muted/40 text-xs text-fg-muted animate-pulse">
                                Loading option premium footprint…
                            </div>
                        ) : optError && !optionFootprint.bars.length ? (
                            <div className="flex h-[320px] items-center justify-center rounded-xl border border-warn/30 bg-warn/10 p-4 text-xs text-fg">
                                {optError}
                            </div>
                        ) : optShowFootprint ? (
                            <FootprintCandleChart
                                bars={optionFootprint.bars}
                                showFootprint={optShowFootprint}
                                showBigTrades={optShowBigTrades}
                                viewMode={viewMode}
                                isDaily={optTimeframe === "D"}
                                isSpot={false}
                                selectedIndex={selectedBarIdx}
                                onSelectBar={setSelectedBarIdx}
                                deltaTitle="Delta Indicator (Option)"
                                showCandleFootprint={optShowFootprint}
                                showDelta={optShowDelta}
                                showLiquidityWall={optShowLiquidityWall}
                                showPocProfile={optShowPoc}
                                liquidityWalls={optLiquidityWalls}
                                chartHeight={optChartHeight}
                                hasRealVolume={optionFootprint.hasRealVolume}
                            />
                        ) : (
                            <NormalCandleChart
                                bars={optionFootprint.bars}
                                showBigTrades={optShowBigTrades}
                                showDelta={optShowDelta}
                                showLiquidityWall={optShowLiquidityWall}
                                showPocProfile={optShowPoc}
                                showTools={optShowTools}
                                liquidityWalls={optLiquidityWalls}
                                isDaily={optTimeframe === "D"}
                                isSpot={false}
                                selectedIndex={selectedBarIdx}
                                onSelectBar={setSelectedBarIdx}
                                deltaTitle="Delta Indicator (Option)"
                                chartHeight={optChartHeight}
                                hasRealVolume={optionFootprint.hasRealVolume}
                            />
                        )}

                        {/* Bottom Left: Footprint Details + Big Trades */}
                        {optView === "chart" && (
                            <OrderFlowTables
                                activeBar={activeBar}
                                bigTrades={optionFootprint.bigTrades}
                                showFootprint={optShowFootprint}
                                showBigTrades={optShowBigTrades}
                                isDaily={optTimeframe === "D"}
                                isSpot={false}
                            />
                        )}
                    </section>
                )}

                {/* RIGHT: UPGRADED SPOT / CASH FOOTPRINT CONSOLE (KPI Strip + AI Chart Canvas Toggle + Stats) */}
                <section
                    className={
                        spotExpanded
                            ? "fixed inset-0 z-[9999] flex h-dvh w-screen flex-col gap-2.5 overflow-y-auto bg-surface p-3 sm:p-4"
                            : "bs-card flex min-w-0 flex-col gap-2.5 p-3"
                    }
                >
                    {/* Header + View Switcher + Expand */}
                    <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                            <div className="flex items-center gap-2">
                                <h2 className="text-sm sm:text-base font-extrabold tracking-tight text-fg truncate">
                                    {activeMeta.label} (Cash)
                                </h2>
                                <span className="bs-badge bs-badge-brand">{activeMeta.exchange}</span>
                            </div>
                            {spotQuote != null && (
                                <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
                                    <span className="font-bold text-fg">
                                        {Number(spotQuote).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                    {spotChange != null && (
                                        <span className={`font-semibold text-label ${spotUp ? "text-up" : "text-down"}`}>
                                            {spotUp ? "+" : ""}{Number(spotChange).toFixed(2)} ({spotUp ? "+" : ""}{Number(spotChangePct || 0).toFixed(2)}%)
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>

                        <div className="flex flex-wrap shrink-0 items-center justify-end gap-1.5">
                            <div className="inline-flex h-8 items-center rounded-lg border border-line bg-surface-raised p-0.5">
                                {[
                                    { key: "candles", label: "Candles" },
                                    { key: "footprint", label: "Footprint" },
                                    { key: "aichart", label: "Order Flow" },
                                    { key: "tv", label: "AI Chart" },
                                ].map((v) => {
                                    const active =
                                        v.key === "tv"
                                            ? spotView === "tv"
                                            : v.key === "aichart"
                                              ? spotView === "aichart"
                                              : v.key === "footprint"
                                                ? spotView === "footprint" && spotShowFootprint
                                                : spotView === "footprint" && !spotShowFootprint;
                                    return (
                                        <button
                                            key={v.key}
                                            type="button"
                                            aria-pressed={active}
                                            title={v.key === "tv" ? "Full AI Chart (TradingView Drawing Tools & Indicators)" : undefined}
                                            onClick={() => {
                                                if (v.key === "tv") {
                                                    setSpotView("tv");
                                                } else if (v.key === "aichart") {
                                                    setSpotView("aichart");
                                                } else if (v.key === "footprint") {
                                                    setSpotView("footprint");
                                                    setSpotShowFootprint(true);
                                                } else {
                                                    setSpotView("footprint");
                                                    setSpotShowFootprint(false);
                                                }
                                            }}
                                            className={`rounded-md px-2 py-1 text-micro font-bold transition cursor-pointer whitespace-nowrap ${
                                                active
                                                    ? v.key === "tv"
                                                        ? "bg-sky-600 text-white shadow-xs"
                                                        : "bg-brand text-white shadow-xs"
                                                    : "text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            {v.label}
                                        </button>
                                    );
                                })}
                            </div>

                            <select
                                aria-label="Spot timeframe"
                                value={spotTimeframe}
                                onChange={(e) => setSpotTimeframe(e.target.value)}
                                className="h-8 rounded-lg border border-line bg-surface-raised px-2 text-label font-bold text-fg focus:border-brand focus:outline-none cursor-pointer"
                            >
                                {TIMEFRAMES.map((tf) => (
                                    <option key={tf.key} value={tf.key}>
                                        {tf.label}
                                    </option>
                                ))}
                            </select>

                            <button
                                type="button"
                                onClick={() => setSpotExpanded((v) => !v)}
                                title={spotExpanded ? "Restore split view" : "Expand Spot console"}
                                aria-label={spotExpanded ? "Restore split view" : "Expand Spot console"}
                                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-raised text-fg-muted transition hover:border-brand-border hover:text-brand-text cursor-pointer"
                            >
                                {spotExpanded ? <FiMinimize2 size={14} /> : <FiMaximize2 size={14} />}
                            </button>
                        </div>
                    </div>

                    {/* Controls + Live Cash Flow KPI Chips */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                            {spotView === "footprint" && (
                                <>
                                    <button
                                        type="button"
                                        onClick={() => setSpotShowBigTrades((v) => !v)}
                                        aria-pressed={spotShowBigTrades}
                                        className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                            spotShowBigTrades
                                                ? "border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                                                : "border-line bg-surface-raised text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        <span className={`h-2 w-2 rounded-full ${spotShowBigTrades ? "bg-amber-400" : "bg-fg-subtle"}`} />
                                        <span>Big Trades</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setSpotShowDelta((v) => !v)}
                                        aria-pressed={spotShowDelta}
                                        className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                            spotShowDelta
                                                ? "border-sky-500/50 bg-sky-500/15 text-sky-600 dark:text-sky-300"
                                                : "border-line bg-surface-raised text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        <span className="font-mono text-xs leading-none">Δ</span>
                                        <span>Delta</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setSpotShowLiquidityWall((v) => !v)}
                                        aria-pressed={spotShowLiquidityWall}
                                        className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                            spotShowLiquidityWall
                                                ? "border-fuchsia-500/50 bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-300"
                                                : "border-line bg-surface-raised text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        <span className={`h-2 w-2 rounded-xs ${spotShowLiquidityWall ? "bg-fuchsia-400" : "bg-fg-subtle"}`} />
                                        <span>Liquidity Wall</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setSpotShowPoc((v) => !v)}
                                        aria-pressed={spotShowPoc}
                                        className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                            spotShowPoc
                                                ? "border-amber-500/60 bg-amber-500/18 text-amber-600 dark:text-amber-300"
                                                : "border-line bg-surface-raised text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        <span className={`h-2 w-2 rounded-full ${spotShowPoc ? "bg-amber-400" : "bg-fg-subtle"}`} />
                                        <span>POC</span>
                                    </button>

                                    {!spotShowFootprint && (
                                        <button
                                            type="button"
                                            onClick={() => setSpotShowTools((v) => !v)}
                                            aria-pressed={spotShowTools}
                                            className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                                spotShowTools
                                                    ? "border-cyan-500/60 bg-cyan-500/18 text-cyan-600 dark:text-cyan-300"
                                                    : "border-line bg-surface-raised text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            <span className="font-mono text-xs leading-none">╱</span>
                                            <span>Tools</span>
                                        </button>
                                    )}
                                </>
                            )}

                            {spotView === "footprint" && spotShowFootprint && (
                                <div className="inline-flex h-7 items-center rounded-lg border border-line bg-surface-raised p-0.5">
                                    {[
                                        { key: "clean", label: "Clean" },
                                        { key: "heatmap", label: "Blocks" },
                                    ].map((m) => (
                                        <button
                                            key={m.key}
                                            type="button"
                                            onClick={() => setViewMode(m.key)}
                                            className={`rounded-md px-1.5 py-0.5 text-micro font-bold transition cursor-pointer ${
                                                viewMode === m.key
                                                    ? "bg-brand-soft text-brand-text ring-1 ring-brand-border"
                                                    : "text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            {m.label}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        {spotSummary && (
                            <div className="flex items-center gap-2 font-mono text-micro tabular-nums">
                                {(spotShowFootprint || spotView === "aichart") && (
                                    <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-bold text-amber-600 dark:text-amber-300">
                                        POC {Number(spotSummary.pocPrice).toFixed(0)}
                                    </span>
                                )}
                                <span
                                    className={`rounded border px-1.5 py-0.5 font-bold ${
                                        spotSummary.netDelta >= 0
                                            ? "border-emerald-500/35 bg-emerald-500/10 text-up"
                                            : "border-rose-500/35 bg-rose-500/10 text-down"
                                    }`}
                                >
                                    Net Δ {fmtSignedCompact(spotSummary.netDelta)}
                                </span>
                            </div>
                        )}
                    </div>

                    {/* Right Main Chart Body: Footprint + Numeric Delta OR Live AI Chart Canvas */}
                    <div
                        className={`flex min-h-[300px] sm:min-h-[360px] lg:min-h-[440px] flex-col ${
                            spotExpanded ? "shrink-0" : "flex-1 overflow-hidden"
                        }`}
                    >
                        {spotView === "tv" ? (
                            <div
                                className={`flex w-full flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface ${
                                    spotExpanded ? "h-[calc(100dvh-190px)] min-h-[460px]" : "h-[460px] sm:h-[500px] lg:h-[540px]"
                                }`}
                            >
                                <TradingViewChart
                                    key={`${symbol}_${activeSpotTfObj.tvRes}_${isDark ? "dark" : "light"}`}
                                    symbol={symbol}
                                    interval={activeSpotTfObj.tvRes}
                                    height="100%"
                                    contextKey="footprint-spot-tv"
                                />
                            </div>
                        ) : spotView === "aichart" ? (
                            <div
                                className={`flex w-full flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface ${
                                    spotExpanded ? "h-[calc(100dvh-210px)] min-h-[420px]" : "h-[420px] sm:h-[480px] lg:h-[540px]"
                                }`}
                            >
                                <OrderFlowFootprintChart
                                    symbol={symbol}
                                    resolution={activeSpotTfObj.tvRes}
                                    layers={AI_CHART_LAYERS}
                                    onClose={() => setSpotView("footprint")}
                                />
                            </div>
                        ) : spotLoading && !spotFootprint.bars.length ? (
                            <div className="flex h-[320px] lg:h-[480px] items-center justify-center rounded-xl border border-line bg-surface-muted/40 text-xs text-fg-muted animate-pulse">
                                Loading {symbol} spot footprint…
                            </div>
                        ) : spotError && !spotFootprint.bars.length ? (
                            <div className="flex h-[280px] lg:h-[320px] items-center justify-center rounded-xl border border-warn/30 bg-warn/10 p-4 text-xs text-fg">
                                {spotError}
                            </div>
                        ) : spotShowFootprint ? (
                            <FootprintCandleChart
                                bars={spotFootprint.bars}
                                showFootprint={spotShowFootprint}
                                showBigTrades={spotShowBigTrades}
                                viewMode={viewMode}
                                isDaily={spotTimeframe === "D"}
                                isSpot={true}
                                selectedIndex={spotSelectedBarIdx}
                                onSelectBar={setSpotSelectedBarIdx}
                                deltaTitle={`Delta (${activeMeta.label} Cash)`}
                                showCandleFootprint={spotShowFootprint}
                                showDelta={spotShowDelta}
                                showLiquidityWall={spotShowLiquidityWall}
                                showPocProfile={spotShowPoc}
                                liquidityWalls={spotLiquidityWalls}
                                chartHeight={spotChartHeight}
                                hasRealVolume={spotFootprint.hasRealVolume}
                            />
                        ) : (
                            <NormalCandleChart
                                bars={spotFootprint.bars}
                                showBigTrades={spotShowBigTrades}
                                showDelta={spotShowDelta}
                                showLiquidityWall={spotShowLiquidityWall}
                                showPocProfile={spotShowPoc}
                                showTools={spotShowTools}
                                liquidityWalls={spotLiquidityWalls}
                                isDaily={spotTimeframe === "D"}
                                isSpot={true}
                                selectedIndex={spotSelectedBarIdx}
                                onSelectBar={setSpotSelectedBarIdx}
                                deltaTitle={`Delta (${activeMeta.label} Cash)`}
                                chartHeight={spotChartHeight}
                                hasRealVolume={spotFootprint.hasRealVolume}
                            />
                        )}
                    </div>

                    {/* Bottom Right: Same Footprint Details + Big Trades tables as Left Option Chart */}
                    {spotView === "footprint" && (
                        <OrderFlowTables
                            activeBar={activeSpotBar}
                            bigTrades={spotFootprint.bigTrades}
                            showFootprint={spotShowFootprint}
                            showBigTrades={spotShowBigTrades}
                            isDaily={spotTimeframe === "D"}
                            isSpot={true}
                            stacked={!spotExpanded}
                        />
                    )}

                    {/* Spot Session Order Flow Summary Strip */}
                    {spotSummary && (
                        <div className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-surface-muted/60 p-2.5">
                            <div className="min-w-0">
                                <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Last Bar Δ</div>
                                <div className={`mt-0.5 font-mono text-xs font-bold tabular-nums ${spotSummary.lastDelta >= 0 ? "text-up" : "text-down"}`}>
                                    {fmtSignedCompact(spotSummary.lastDelta)}
                                </div>
                            </div>
                            <div className="min-w-0">
                                <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Session POC</div>
                                <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-fg">
                                    {Number(spotSummary.pocPrice).toFixed(1)}
                                </div>
                            </div>
                            <div className="min-w-0">
                                <div className="flex items-center justify-between text-micro font-bold uppercase tracking-wider text-fg-subtle">
                                    <span className="text-down">{spotSummary.sellPct.toFixed(0)}%</span>
                                    <span className="text-up">{spotSummary.buyPct.toFixed(0)}%</span>
                                </div>
                                <div className="mt-1.5 flex h-2 w-full overflow-hidden rounded-full bg-surface-raised">
                                    <div style={{ width: `${spotSummary.sellPct}%` }} className="h-full bg-down" />
                                    <div style={{ width: `${spotSummary.buyPct}%` }} className="h-full bg-up" />
                                </div>
                            </div>
                        </div>
                    )}
                </section>
            </div>

            {/* ───────────────── BOTTOM LIVE STATUS BAR ───────────────── */}
            <footer className="bs-card flex flex-wrap items-center justify-between gap-2 sm:gap-3 px-3 sm:px-4 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                    <span className="inline-flex items-center gap-1.5 font-bold">
                        <span
                            className={`h-2 w-2 rounded-full ${
                                isMarketOpen ? "bg-up animate-pulse" : "bg-fg-subtle"
                            }`}
                        />
                        <span className={isMarketOpen ? "text-up" : "text-fg-muted"}>
                            {isMarketOpen ? "Market Open" : "Market Closed"}
                        </span>
                    </span>

                    {statusItems.map((q) => {
                        const pct = Number(q.changePercent || 0);
                        const up = pct >= 0;
                        return (
                            <span key={q.symbol} className="inline-flex items-center gap-1.5 font-mono tabular-nums whitespace-nowrap">
                                <span className="font-bold text-fg-muted">{q.name || q.symbol}</span>
                                <span className="font-bold text-fg">{Number(q.price || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                <span className={up ? "text-up" : "text-down"}>
                                    {up ? "▲" : "▼"} {Math.abs(pct).toFixed(2)}%
                                </span>
                            </span>
                        );
                    })}
                </div>

                <span className="font-mono text-label tabular-nums text-fg-muted whitespace-nowrap">
                    {formatClockIst(clock)}
                </span>
            </footer>
        </div>
    );
}
