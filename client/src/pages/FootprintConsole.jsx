// pages/FootprintConsole.jsx — Independent Split Footprint Console:
//   Left  (~65%): Independent Option Premium Chart (Candles | Footprint | AI Chart)
//                 + Big Trades, Delta, Liquidity Wall, POC, Footprint Details & Big Trades
//   Right (~35%): Independent Spot/Cash Console (Candles | Footprint | AI Chart)
//                 with its own symbol picker, live quote, view mode, and overlays
//   Bottom:       Live Market Status Bar (Market Open/Closed + NIFTY / BANKNIFTY / INDIA VIX + IST Clock)
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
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
import { computeTickBucketMs, optionTicker } from "../lib/tvDatafeed";
import { useTheme } from "../context/ThemeContext";
import OptionChainPopup from "../components/OptionChainPopup";
import FootprintCandleChart from "../components/orderFlow/FootprintCandleChart";
import NormalCandleChart from "../components/orderFlow/NormalCandleChart";
import InlineOptionChainPanel from "../components/orderFlow/InlineOptionChainPanel";
import TradingViewChart from "../components/TradingViewChart";
import {
    TIMEFRAMES,
    aggregateBars,
    buildFootprintData,
    fmtCompact,
    fmtIstTime,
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

function formatClockIst(dateObj) {
    const ist = new Date(dateObj.getTime() + 5.5 * 3600 * 1000);
    const hh = String(ist.getUTCHours()).padStart(2, "0");
    const mm = String(ist.getUTCMinutes()).padStart(2, "0");
    const ss = String(ist.getUTCSeconds()).padStart(2, "0");
    const dd = String(ist.getUTCDate()).padStart(2, "0");
    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][ist.getUTCMonth()];
    return `${hh}:${mm}:${ss} IST  ${dd} ${mon} ${ist.getUTCFullYear()}`;
}

const FOOTPRINT_PREFS_KEY = "bs_options_footprint_prefs_v8";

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
                                        <td className={`px-2 py-1.5 font-semibold whitespace-nowrap ${tr.type === "BUY" ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                            {fmtIstTime(tr.time, isDaily)}
                                        </td>
                                        <td className="px-1.5 py-1.5 text-right text-fg whitespace-nowrap">
                                            {fmtPriceVal(tr.price, isSpot)}
                                        </td>
                                        <td className="px-1.5 py-1.5 text-right font-semibold text-fg whitespace-nowrap">
                                            {fmtCompact(tr.qty)}
                                        </td>
                                        <td className="px-2 py-1.5 text-right whitespace-nowrap">
                                            <span
                                                className={`inline-flex rounded px-1.5 py-0.5 text-micro font-extrabold leading-none text-white ${
                                                    tr.type === "BUY"
                                                        ? "bg-emerald-600"
                                                        : "bg-rose-600"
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
    const [right, setRight] = useState(() => {
        if (paramRight === "PE" || paramRight === "CE") return paramRight;
        return initialPrefs.right === "PE" ? "PE" : "CE";
    });
    const [chainRows, setChainRows] = useState([]);
    const [chainAtmStrike, setChainAtmStrike] = useState(null);
    const [chainLoading, setChainLoading] = useState(true);
    const [chainPopupOpen, setChainPopupOpen] = useState(false);
    const [optLiveLtp, setOptLiveLtp] = useState(null);
    const [strikes, setStrikes] = useState([]);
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
    const [optView, setOptView] = useState("chain"); // "chain" (default) | "chart" | "tv"
    const [selectedBarIdx, setSelectedBarIdx] = useState(-1);

    // Right Spot Console state — interlinked to Left Option's underlying symbol
    const [spotSymbol, setSpotSymbol] = useState(() => paramSymbol || String(initialPrefs.symbol || "NIFTY").toUpperCase());
    const [spotChainRows, setSpotChainRows] = useState([]);
    const [spotTimeframe, setSpotTimeframe] = useState(() => initialPrefs.spotTimeframe || "5m");
    const [spotShowFootprint, setSpotShowFootprint] = useState(() => (typeof initialPrefs.spotShowFootprint === "boolean" ? initialPrefs.spotShowFootprint : false));
    const [spotShowBigTrades, setSpotShowBigTrades] = useState(() => (typeof initialPrefs.spotShowBigTrades === "boolean" ? initialPrefs.spotShowBigTrades : false));
    const [spotShowDelta, setSpotShowDelta] = useState(() => (typeof initialPrefs.spotShowDelta === "boolean" ? initialPrefs.spotShowDelta : false));
    const [spotShowLiquidityWall, setSpotShowLiquidityWall] = useState(() => (typeof initialPrefs.spotShowLiquidityWall === "boolean" ? initialPrefs.spotShowLiquidityWall : false));
    const [spotShowPoc, setSpotShowPoc] = useState(() => (typeof initialPrefs.spotShowPoc === "boolean" ? initialPrefs.spotShowPoc : true));
    const [spotSelectedBarIdx, setSpotSelectedBarIdx] = useState(-1);
    // Right card defaults to Candles (Spot/Cash or clicked Option strike)
    const [spotView, setSpotView] = useState("footprint"); // "footprint" | "tv" | "chain"
    const [rightShowsOption, setRightShowsOption] = useState(false);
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
                    optView,
                    spotSymbol,
                    spotTimeframe,
                    spotShowFootprint,
                    spotShowBigTrades,
                    spotShowDelta,
                    spotShowLiquidityWall,
                    spotShowPoc,
                    spotView,
                })
            );
        } catch {
            /* ignore storage quota errors */
        }
    }, [symbol, expiry, right, strike, optTimeframe, optShowFootprint, optShowBigTrades, optShowDelta, optShowLiquidityWall, optShowPoc, optView, spotSymbol, spotTimeframe, spotShowFootprint, spotShowBigTrades, spotShowDelta, spotShowLiquidityWall, spotShowPoc, spotView]);

    const [marketStatus, setMarketStatus] = useState({ isOpen: false });
    const [spotMarketStatus, setSpotMarketStatus] = useState({ isOpen: false });
    const [spotQuote, setSpotQuote] = useState(null);
    const [spotChange, setSpotChange] = useState(null);
    const [spotChangePct, setSpotChangePct] = useState(null);
    const spotPrevCloseRef = useRef(null);
    const chainReqRef = useRef(0);
    const spotChainReqRef = useRef(0);
    const contractReqRef = useRef(0);
    const spotReqRef = useRef(0);
    const contractInFlightRef = useRef(false);
    const spotInFlightRef = useRef(false);
    const expiriesRef = useRef(expiries);
    const strikesRef = useRef(strikes);
    useEffect(() => {
        expiriesRef.current = expiries;
    }, [expiries]);
    useEffect(() => {
        strikesRef.current = strikes;
    }, [strikes]);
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

    const spotActiveMeta = useMemo(
        () => getInstrumentMeta(spotSymbol, indicesList),
        [spotSymbol, indicesList]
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
        setChainLoading(true);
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
            setChainAtmStrike(data.atmStrike != null ? Number(data.atmStrike) : null);
            setMarketStatus(data.marketStatus || { isOpen: false });
            setLoadedChainSymbol(sym);

            const chosenExp = exp && nextExpiries.includes(exp) ? exp : data.selectedExpiry || nextExpiries[0] || "";
            if (chosenExp && chosenExp !== exp) setExpiry(chosenExp);

            if (!nextExpiries.length || !strikeList.length) {
                setOptLoading(false);
            }

            setStrike((prev) => {
                if (prev != null && strikeList.includes(Number(prev))) return prev;
                if (data.atmStrike != null && strikeList.includes(Number(data.atmStrike))) return Number(data.atmStrike);
                return strikeList[Math.floor(strikeList.length / 2)] ?? null;
            });
        } catch (err) {
            if (reqId === chainReqRef.current) {
                setOptError(err.message);
                setOptLoading(false);
            }
        } finally {
            if (reqId === chainReqRef.current) setChainLoading(false);
        }
    }, []);

    // Independent chain fetch for Right Spot panel (quote + prevClose + OI liquidity walls)
    const loadSpotChain = useCallback(async (sym) => {
        const reqId = ++spotChainReqRef.current;
        try {
            const data = await fetchOptionChain(sym);
            if (reqId !== spotChainReqRef.current) return;
            const nextRows = Array.isArray(data.rows) ? data.rows : [];
            setSpotChainRows(nextRows);
            setSpotQuote(data.spotPrice ?? null);
            setSpotChange(data.spotChange ?? null);
            setSpotChangePct(data.spotChangePercent ?? null);
            spotPrevCloseRef.current = data.spotPrevClose ?? null;
            setSpotMarketStatus(data.marketStatus || { isOpen: false });
        } catch {
            /* Keep existing spot candles visible if OI chain request fails transiently */
        }
    }, []);

    const prevSymRef = useRef(symbol);
    useEffect(() => {
        const symChanged = prevSymRef.current !== symbol;
        prevSymRef.current = symbol;
        if (symChanged) {
            // Interlink Right Spot chart to match Left Option's underlying symbol
            setSpotSymbol(symbol);
            // Reset Left Option state for the new symbol
            contractReqRef.current++;
            contractInFlightRef.current = false;
            setLoadedChainSymbol("");
            setExpiries([]);
            setStrikes([]);
            setChainRows([]);
            setOptLiveLtp(null);
            setExpiry("");
            setStrike(null);
            setOptPoints([]);
            setOptLoading(true);
            setOptError(null);
            setSelectedBarIdx(-1);
            loadChain(symbol, "");
        } else {
            // Initial mount / page refresh: keep saved expiry & strike if still valid in live chain
            loadChain(symbol, expiry || "");
        }
    }, [symbol, loadChain]); // eslint-disable-line react-hooks/exhaustive-deps

    const prevSpotSymRef = useRef(spotSymbol);
    useEffect(() => {
        const symChanged = prevSpotSymRef.current !== spotSymbol;
        prevSpotSymRef.current = spotSymbol;
        if (symChanged) {
            // Clear ONLY Right Spot state so switching Right symbol never touches Left Option panel.
            spotReqRef.current++;
            spotInFlightRef.current = false;
            spotPrevCloseRef.current = null;
            setSpotChainRows([]);
            setSpotQuote(null);
            setSpotChange(null);
            setSpotChangePct(null);
            setSpotRawBars([]);
            setSpotLoading(true);
            setSpotError(null);
            setSpotSelectedBarIdx(-1);
        }
        loadSpotChain(spotSymbol);
    }, [spotSymbol, loadSpotChain]);

    const loadContract = useCallback((silent = false) => {
        if (!symbol || !expiry || strike == null) return;
        // Never fire option history with a previous symbol's stale expiry/strike
        if (loadedChainSymbol !== symbol) return;
        const knownExpiries = expiriesRef.current;
        const knownStrikes = strikesRef.current;
        if (knownExpiries.length > 0 && !knownExpiries.includes(expiry)) return;
        if (knownStrikes.length > 0 && !knownStrikes.includes(Number(strike))) return;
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
    }, [symbol, expiry, strike, right, loadedChainSymbol, activeOptTfObj]);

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
        const url = `${API_URL}/api/tv/history?symbol=${encodeURIComponent(spotSymbol)}&resolution=${encodeURIComponent(activeSpotTfObj.tvRes)}&from=${fromSec}&to=${toSec}`;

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
    }, [spotSymbol, activeSpotTfObj]);

    useEffect(() => {
        loadSpotHistory(false);
    }, [loadSpotHistory]);

    const isMarketOpen = parseMarketOpen(marketStatus) || parseMarketOpen(spotMarketStatus);

    // Independent live socket for LEFT Option Premium chart only
    useEffect(() => {
        if (!symbol) return undefined;
        const unsubscribe = subscribeLiveTicks(
            symbol,
            (frame) => {
                if (!frame || !expiry || strike == null || !Array.isArray(frame.ticks)) return;
                if (frame.expiry && String(frame.expiry).slice(0, 10) !== String(expiry).slice(0, 10)) return;
                const frameSec = toEpochSec(frame.timestamp);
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
                if (ltp != null && Number.isFinite(ltp) && ltp > 0) {
                    setOptLiveLtp(ltp);
                }
                if (ltp != null && Number.isFinite(ltp) && ltp > 0 && activeOptTfObj.key !== "D") {
                    const bucketMs = computeTickBucketMs(frameSec * 1000, activeOptTfObj.tvRes, { isOption: true });
                    if (bucketMs == null) return;
                    const barTime = Math.floor(bucketMs / 1000);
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
    }, [symbol, expiry, strike, right, activeOptTfObj]);

    // Independent live socket for RIGHT Spot/Cash chart only
    useEffect(() => {
        if (!spotSymbol) return undefined;
        const unsubscribe = subscribeLiveTicks(
            spotSymbol,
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
                    // Patch latest intraday spot candle live (anchored strictly to 09:15 IST)
                    if (activeSpotTfObj.key !== "D") {
                        const bucketMs = computeTickBucketMs(frameSec * 1000, activeSpotTfObj.tvRes, { isOption: false });
                        if (bucketMs == null) return;
                        const barTime = Math.floor(bucketMs / 1000);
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
            },
            (status) => {
                if (status) {
                    setSpotMarketStatus((prev) => ({
                        ...(prev && typeof prev === "object" ? prev : {}),
                        isOpen: Boolean(status.marketOpen),
                        feedConnected: status.feedConnected,
                    }));
                }
            }
        );
        return unsubscribe;
    }, [spotSymbol, activeSpotTfObj]);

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

    // Real Liquidity Walls for Spot (top Call OI resistance & Put OI support walls from Spot's Option Chain)
    const spotLiquidityWalls = useMemo(() => {
        if (!spotChainRows.length) return [];
        const refSpot = Number(spotQuote || spotRawBars[spotRawBars.length - 1]?.close || 0);
        const ceRanked = [...spotChainRows]
            .filter((r) => Number(r.ce?.oi) > 0 && (!refSpot || Number(r.strike) >= refSpot * 0.992))
            .sort((a, b) => Number(b.ce.oi) - Number(a.ce.oi))
            .slice(0, 2);
        const peRanked = [...spotChainRows]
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
    }, [spotChainRows, spotQuote, spotRawBars]);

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
        loadSpotChain(spotSymbol);
        loadSpotHistory(false);
        loadQuotes();
    };

    const activeOptMeta = useMemo(() => {
        if (strike == null || !chainRows.length) return null;
        const row = chainRows.find((r) => Number(r.strike) === Number(strike));
        if (!row) return null;
        return right === "PE" ? row.pe : row.ce;
    }, [chainRows, strike, right]);

    const displayOptLtp =
        optLiveLtp ??
        (activeOptMeta?.ltp != null ? Number(activeOptMeta.ltp) : null) ??
        (optPoints.length ? Number(optPoints[optPoints.length - 1].close ?? optPoints[optPoints.length - 1].value) : null);
    const optChangePct = activeOptMeta?.changePercent != null ? Number(activeOptMeta.changePercent) : null;
    const optUp = optChangePct != null
        ? optChangePct >= 0
        : optPoints.length
          ? Number(optPoints[optPoints.length - 1].close ?? 0) >= Number(optPoints[optPoints.length - 1].open ?? 0)
          : true;

    const handleSelectContractFromChain = useCallback(
        ({ symbol: nextSym, expiry: nextExp, strike: nextStrike, right: nextRight }) => {
            if (nextSym && nextSym.toUpperCase() !== symbol) {
                setSymbol(nextSym.toUpperCase());
            }
            if (nextExp) {
                const cleanExp = String(nextExp).slice(0, 10);
                setExpiry(cleanExp);
                if (nextSym?.toUpperCase() === symbol) {
                    loadChain(symbol, cleanExp);
                }
            }
            if (nextRight === "CE" || nextRight === "PE") setRight(nextRight);
            if (nextStrike != null && Number.isFinite(Number(nextStrike))) setStrike(Number(nextStrike));
            // Keep Option Chain visible on Left, show clicked strike's Candles on Right!
            setRightShowsOption(true);
            setSpotView("footprint");
            setSpotShowFootprint(false);
            setOptLiveLtp(null);
            setOptPoints([]);
            setSelectedBarIdx(-1);
            setChainPopupOpen(false);
        },
        [symbol, loadChain]
    );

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
              viewportHeight - (spotHasTables ? (isMobile ? 320 : 300) : spotShowDelta ? (isMobile ? 300 : 280) : isMobile ? 195 : 185)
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
                    spotExpanded
                        ? ""
                        : "lg:grid-cols-[minmax(0,1.62fr)_minmax(340px,1fr)] xl:grid-cols-[minmax(0,1.78fr)_minmax(470px,1fr)]"
                }`}
            >
                {/* LEFT: OPTIONS CHART SECTION (stays Left! Body defaults to Option Chain) */}
                {!spotExpanded && (
                    <section className="bs-card flex min-w-0 flex-col gap-2.5 p-3">
                        {/* Header & Controls — exact layout from screenshot */}
                        <div className="flex flex-col gap-2">
                            {/* Row 1: Title + Badges + Live LTP (left) | Open Chain + Refresh (right) */}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2 min-w-0">
                                    <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-fg whitespace-nowrap">
                                        {optView === "tv"
                                            ? "Options AI Chart"
                                            : optShowFootprint
                                              ? "Options Footprint"
                                              : "Options Chart"}
                                    </h1>
                                    <span className="bs-badge font-medium hidden sm:inline-flex">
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
                                    {displayOptLtp != null && Number.isFinite(displayOptLtp) && (
                                        <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface-raised px-2 py-0.5 font-mono text-xs tabular-nums whitespace-nowrap">
                                            <span className="text-micro font-bold uppercase text-fg-subtle">LTP</span>
                                            <span className="font-extrabold text-fg">
                                                ₹{displayOptLtp.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                            {optChangePct != null && Number.isFinite(optChangePct) && (
                                                <span className={`text-label font-bold ${optUp ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                                    {optUp ? "+" : ""}{optChangePct.toFixed(2)}%
                                                </span>
                                            )}
                                        </span>
                                    )}
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => setChainPopupOpen(true)}
                                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-surface-raised px-2.5 text-label font-semibold text-fg-muted transition hover:border-brand-border hover:text-brand-text whitespace-nowrap cursor-pointer"
                                        title="Open Option Chain popup and click any strike to load chart"
                                    >
                                        <span>Open Chain</span>
                                        <FiExternalLink size={10} />
                                    </button>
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

                            {/* Row 2: Single clean horizontal bar matching screenshot */}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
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
                                            onClick={() => setOptView("chain")}
                                            aria-pressed={optView === "chain"}
                                            className={`inline-flex h-full items-center rounded-md px-2.5 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                                optView === "chain"
                                                    ? "bg-brand text-white shadow-xs"
                                                    : "text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            Option Chain
                                        </button>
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

                                    {optView === "chart" && (
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => setOptShowBigTrades((v) => !v)}
                                                aria-pressed={optShowBigTrades}
                                                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                                    optShowBigTrades
                                                        ? "border-emerald-500/50 bg-emerald-500/12 text-emerald-600 dark:text-emerald-300"
                                                        : "border-line bg-surface-raised text-fg-muted hover:text-fg"
                                                }`}
                                            >
                                                <span className={`inline-flex h-2 w-2 rounded-full overflow-hidden ${optShowBigTrades ? "" : "opacity-50"}`}>
                                                    <span className="h-full w-1/2 bg-emerald-500" />
                                                    <span className="h-full w-1/2 bg-rose-500" />
                                                </span>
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
                                        </>
                                    )}
                                </div>

                                <select
                                    aria-label="Option timeframe"
                                    value={optTimeframe}
                                    onChange={(e) => setOptTimeframe(e.target.value)}
                                    className="h-8 shrink-0 rounded-lg border border-line bg-surface-raised px-2.5 text-label font-bold text-fg focus:border-brand focus:outline-none cursor-pointer"
                                >
                                    {TIMEFRAMES.map((tf) => (
                                        <option key={tf.key} value={tf.key}>
                                            {tf.label}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        {/* Left Body: Option Chain (default) OR Option Premium Chart */}
                        {optView === "chain" ? (
                            <InlineOptionChainPanel
                                symbol={symbol}
                                rows={chainRows}
                                expiries={expiries}
                                expiry={expiry}
                                onExpiryChange={(nextExp) => {
                                    setExpiry(nextExp);
                                    loadChain(symbol, nextExp);
                                }}
                                spotPrice={spotQuote}
                                atmStrike={chainAtmStrike}
                                activeStrike={strike}
                                activeRight={right}
                                onSelectContract={handleSelectContractFromChain}
                                loading={chainLoading}
                                height={Math.max(520, viewportHeight - 260)}
                            />
                        ) : optView === "tv" ? (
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
                                viewMode="clean"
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

                {/* RIGHT: SPOT CASH SECTION (stays Right! Body defaults to Candles / clicked Option strike) */}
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
                                    {rightShowsOption && strike != null
                                        ? `${symbol} ${strike} ${right}`
                                        : `${spotActiveMeta.label} (Cash)`}
                                </h2>
                                <span className="bs-badge bs-badge-brand">
                                    {rightShowsOption ? "OPT" : spotActiveMeta.exchange}
                                </span>
                                {rightShowsOption && displayOptLtp != null && Number.isFinite(displayOptLtp) && (
                                    <span className="font-mono text-xs font-extrabold tabular-nums text-fg">
                                        ₹{displayOptLtp.toFixed(2)}
                                    </span>
                                )}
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
                            <button
                                type="button"
                                aria-pressed={spotView === "tv"}
                                title="Full AI Chart (TradingView Drawing Tools & Indicators)"
                                onClick={() => setSpotView("tv")}
                                className={`inline-flex h-8 items-center rounded-lg border px-2.5 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                    spotView === "tv"
                                        ? "border-sky-500 bg-sky-600 text-white shadow-xs"
                                        : "border-line bg-surface-raised text-fg-muted hover:border-sky-500/50 hover:text-fg"
                                }`}
                            >
                                AI Chart
                            </button>

                            <select
                                aria-label="Right chart timeframe"
                                value={rightShowsOption ? optTimeframe : spotTimeframe}
                                onChange={(e) => {
                                    const nextTf = e.target.value;
                                    setSpotTimeframe(nextTf);
                                    if (rightShowsOption) setOptTimeframe(nextTf);
                                }}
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

                    {/* Controls (symbol interlinked to Left Options chart) */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <div
                                role="group"
                                aria-label="Right chart mode"
                                className="inline-flex h-8 items-center rounded-lg border border-line bg-surface-raised p-0.5"
                            >
                                {[
                                    { key: "candles", label: "Candles" },
                                    { key: "footprint", label: "Footprint" },
                                    ...(rightShowsOption ? [{ key: "cash", label: "Cash" }] : []),
                                ].map((v) => {
                                    const active =
                                        v.key === "cash"
                                            ? false
                                            : v.key === "footprint"
                                              ? spotView === "footprint" && spotShowFootprint
                                              : spotView === "footprint" && !spotShowFootprint;
                                    return (
                                        <button
                                            key={v.key}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => {
                                                if (v.key === "cash") {
                                                    setRightShowsOption(false);
                                                    setSpotView("footprint");
                                                } else {
                                                    setSpotView("footprint");
                                                    setSpotShowFootprint(v.key === "footprint");
                                                }
                                            }}
                                            className={`inline-flex h-full items-center gap-1 rounded-md px-2.5 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                                active
                                                    ? v.key === "footprint"
                                                        ? "bg-brand-soft text-brand-text ring-1 ring-brand-border"
                                                        : "bg-brand text-white shadow-xs"
                                                    : "text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            {v.key === "footprint" && <FiLayers size={11} />}
                                            <span>{v.label}</span>
                                        </button>
                                    );
                                })}
                            </div>

                            {spotView === "footprint" && (
                                <>
                                    <button
                                        type="button"
                                        onClick={() => setSpotShowBigTrades((v) => !v)}
                                        aria-pressed={spotShowBigTrades}
                                        className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                            spotShowBigTrades
                                                ? "border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                                                : "border-line bg-surface-raised text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        <span className={`inline-flex h-2 w-2 rounded-full overflow-hidden ${spotShowBigTrades ? "" : "opacity-50"}`}>
                                            <span className="h-full w-1/2 bg-emerald-500" />
                                            <span className="h-full w-1/2 bg-rose-500" />
                                        </span>
                                        <span>Big Trades</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setSpotShowDelta((v) => !v)}
                                        aria-pressed={spotShowDelta}
                                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-label font-bold transition cursor-pointer whitespace-nowrap ${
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
                                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-label font-bold transition cursor-pointer whitespace-nowrap ${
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
                                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-label font-bold transition cursor-pointer whitespace-nowrap ${
                                            spotShowPoc
                                                ? "border-amber-500/60 bg-amber-500/18 text-amber-600 dark:text-amber-300"
                                                : "border-line bg-surface-raised text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        <span className={`h-2 w-2 rounded-full ${spotShowPoc ? "bg-amber-400" : "bg-fg-subtle"}`} />
                                        <span>POC</span>
                                    </button>
                                </>
                            )}
                        </div>
                    </div>

                    {/* Right Main Chart Body: Footprint + Numeric Delta OR Live AI Chart Canvas */}
                    <div
                        className={`flex min-h-[300px] sm:min-h-[360px] lg:min-h-[440px] flex-col ${
                            spotExpanded ? "shrink-0" : "flex-1 overflow-hidden"
                        }`}
                    >
                        {/* Right Body: Option Candles (when a strike is clicked) OR Spot Cash Candles / Footprint / AI Chart */}
                        {spotView === "tv" ? (
                            <div
                                className={`flex w-full flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface ${
                                    spotExpanded ? "h-[calc(100dvh-190px)] min-h-[460px]" : "h-[460px] sm:h-[500px] lg:h-[540px]"
                                }`}
                            >
                                <TradingViewChart
                                    key={`${rightShowsOption && expiry && strike != null ? optionTicker(symbol, expiry, strike, right) : spotSymbol}_${rightShowsOption ? activeOptTfObj.tvRes : activeSpotTfObj.tvRes}_${isDark ? "dark" : "light"}`}
                                    symbol={rightShowsOption && expiry && strike != null ? optionTicker(symbol, expiry, strike, right) : spotSymbol}
                                    interval={rightShowsOption ? activeOptTfObj.tvRes : activeSpotTfObj.tvRes}
                                    height="100%"
                                    contextKey="footprint-spot-tv"
                                />
                            </div>
                        ) : (rightShowsOption ? optLoading && !optionFootprint.bars.length : spotLoading && !spotFootprint.bars.length) ? (
                            <div className="flex h-[320px] lg:h-[480px] items-center justify-center rounded-xl border border-line bg-surface-muted/40 text-xs text-fg-muted animate-pulse">
                                {rightShowsOption ? `Loading ${symbol} ${strike ?? ""} ${right} candles…` : `Loading ${spotSymbol} spot candles…`}
                            </div>
                        ) : (rightShowsOption ? optError && !optionFootprint.bars.length : spotError && !spotFootprint.bars.length) ? (
                            <div className="flex h-[280px] lg:h-[320px] items-center justify-center rounded-xl border border-warn/30 bg-warn/10 p-4 text-xs text-fg">
                                {rightShowsOption ? optError : spotError}
                            </div>
                        ) : spotShowFootprint ? (
                            <FootprintCandleChart
                                bars={rightShowsOption ? optionFootprint.bars : spotFootprint.bars}
                                showFootprint={spotShowFootprint}
                                showBigTrades={spotShowBigTrades}
                                viewMode="clean"
                                isDaily={(rightShowsOption ? optTimeframe : spotTimeframe) === "D"}
                                isSpot={!rightShowsOption}
                                selectedIndex={rightShowsOption ? selectedBarIdx : spotSelectedBarIdx}
                                onSelectBar={rightShowsOption ? setSelectedBarIdx : setSpotSelectedBarIdx}
                                deltaTitle={rightShowsOption ? `Delta (${symbol} ${strike ?? ""} ${right})` : `Delta (${spotActiveMeta.label} Cash)`}
                                showCandleFootprint={spotShowFootprint}
                                showDelta={spotShowDelta}
                                showLiquidityWall={spotShowLiquidityWall}
                                showPocProfile={spotShowPoc}
                                liquidityWalls={rightShowsOption ? optLiquidityWalls : spotLiquidityWalls}
                                chartHeight={spotChartHeight}
                                hasRealVolume={rightShowsOption ? optionFootprint.hasRealVolume : spotFootprint.hasRealVolume}
                            />
                        ) : (
                            <NormalCandleChart
                                bars={rightShowsOption ? optionFootprint.bars : spotFootprint.bars}
                                showBigTrades={spotShowBigTrades}
                                showDelta={spotShowDelta}
                                showLiquidityWall={spotShowLiquidityWall}
                                showPocProfile={spotShowPoc}
                                liquidityWalls={rightShowsOption ? optLiquidityWalls : spotLiquidityWalls}
                                isDaily={(rightShowsOption ? optTimeframe : spotTimeframe) === "D"}
                                isSpot={!rightShowsOption}
                                selectedIndex={rightShowsOption ? selectedBarIdx : spotSelectedBarIdx}
                                onSelectBar={rightShowsOption ? setSelectedBarIdx : setSpotSelectedBarIdx}
                                deltaTitle={rightShowsOption ? `Delta (${symbol} ${strike ?? ""} ${right})` : `Delta (${spotActiveMeta.label} Cash)`}
                                chartHeight={spotChartHeight}
                                hasRealVolume={rightShowsOption ? optionFootprint.hasRealVolume : spotFootprint.hasRealVolume}
                            />
                        )}
                    </div>

                    {/* Bottom Right: Footprint Details + Big Trades */}
                    {spotView === "footprint" && (
                        <OrderFlowTables
                            activeBar={rightShowsOption ? activeBar : activeSpotBar}
                            bigTrades={rightShowsOption ? optionFootprint.bigTrades : spotFootprint.bigTrades}
                            showFootprint={spotShowFootprint}
                            showBigTrades={spotShowBigTrades}
                            isDaily={(rightShowsOption ? optTimeframe : spotTimeframe) === "D"}
                            isSpot={!rightShowsOption}
                            stacked={!spotExpanded}
                        />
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

            {/* Same-page Option Chain Popup — click any CE/PE LTP or Strike to load directly on Left Chart */}
            <OptionChainPopup
                open={chainPopupOpen}
                symbol={symbol}
                onClose={() => setChainPopupOpen(false)}
                onSelectContract={handleSelectContractFromChain}
                activeStrike={strike}
                activeRight={right}
            />
        </div>
    );
}
