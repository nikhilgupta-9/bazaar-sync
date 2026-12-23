import React, { useMemo, useState, useRef, useEffect, useCallback, useLayoutEffect } from "react";
// pages/OptionChain.jsx — StockMojo Parity High-Performance Option Chain
//
// Full feature parity with https://stockmojo.in/option-chain:
//  • Top Bar: Quick symbol cyclist (‹ SYMBOL ›), searchable select with Indices & F&O stocks, Lot Size badge
//  • Expiry selector with Days-To-Expiry (DTE) tags
//  • Real-time Market Strips: Spot (with +/- pts & %), Future (with basis pts & %), India VIX, PCR, Max Pain
//  • Responsive View Switcher: All | Calls (CE) | Puts (PE) for phone/tablet ergonomics
//  • Option Chain Data Table:
//     - CE (Calls) left, Strike center, PE (Puts) right
//     - Real-time proportional OI bars (OiBar) anchored toward center spine
//     - Change in OI, Volume, Implied Volatility (IV), Greeks (Delta, Theta, Vega, Gamma)
//     - Strike sorting (asc/desc), ATM highlight with glowing badge, ATM distance tag
//     - In-The-Money (ITM) amber tint for Calls (< spot) and Puts (> spot)
//     - LTP quick actions: [B]uy, [S]ell buttons, and a chart-icon TradingView ContractChartModal trigger
//     - Summary / Totals row with aggregate OI, Volume, and PCR
//  • Floating "Go to ATM" action pill with smooth centering
//  • Quick Leg Selection basket bottom drawer linking directly into Strategy Builder & Simulator
//  • Settings drawer for column customisation, strikes range (±10, ±20, ±30, All), and quick presets
//  • Complete Dark / Light / Ocean theme support

import { useParams, useNavigate, Navigate } from "react-router-dom";
import { useOptionChain } from "../hooks/useOptionChain";
import { useCryptoOptionChain } from "../hooks/useCryptoOptionChain";
import { CRYPTO_COINS } from "../services/cryptoOptionChainApi";
import { formatPrice, formatOi, formatPercent } from "../utils/format";
import { computeExpectedMove } from "../utils/payoff";
import { yearsToExpiry } from "../utils/blackScholes";
import { fetchSymbolList } from "../services/optionChainApi";
import { downloadCsv } from "../utils/csv";
import ContractChartModal from "../components/ContractChartModal";
import OptionChainSettingsDrawer from "../components/OptionChainSettingsDrawer";
import DayTraderDeskModal from "../components/daytrader/DayTraderDeskModal";
import OiBar from "../components/OiBar";
import BuildupBadge from "../components/BuildupBadge";
import { useAuth } from "../context/AuthContext";
import OptionChainContent from "../components/OptionChainContent";
import { fetchSimulatorDates, fetchSimulatorChain } from "../services/simulatorApi";

// Icons
import {
    TbReload,
    TbTarget,
    TbAdjustmentsHorizontal,
    TbChevronLeft,
    TbChevronRight,
    TbArrowUpRight,
    TbArrowDownRight,
    TbTrendingUp,
    TbTrendingDown,
} from "react-icons/tb";
import { FiMaximize2, FiTrash2, FiExternalLink, FiX, FiZap, FiBarChart2, FiStar, FiTrendingUp, FiDroplet, FiBriefcase, FiDownload, FiChevronDown, FiAlertTriangle } from "react-icons/fi";
import { SymbolLogo, getSymbolMeta, MCX_SYMBOLS } from "../utils/symbolIcons";
import ThemeSelect from "../components/ThemeSelect";

const FAVORITE_INDICES = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"];
const FALLBACK_SYMBOLS = {
    indices: ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX"],
    stocks: [],
    liveSymbols: ["NIFTY", "BANKNIFTY", "FINNIFTY"],
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const FAVORITES_KEY = "bazaarSync.optionChain.favorites";
function loadFavorites() {
    try {
        const raw = localStorage.getItem(FAVORITES_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return Array.isArray(parsed) && parsed.length ? parsed : FAVORITE_INDICES;
    } catch {
        return FAVORITE_INDICES;
    }
}

// Same Index/MCX/Stocks categorized symbol picker used on Strategy Builder /
// Paper Trade / Simulator — ported here for consistency across the app.
function SymbolOption({ sym, active, isFav, onPick, onToggleFav, disabled = false }) {
    const meta = getSymbolMeta(sym);
    return (
        <div
            onClick={() => !disabled && onPick(sym)}
            title={disabled ? "No live/historical data yet — coming soon" : undefined}
            className={`flex items-center justify-between px-3 py-2 transition rounded-[5px] mx-1 my-0.5 ${
                disabled
                    ? "opacity-50 cursor-not-allowed"
                    : active
                    ? "bg-emerald-50/80 text-emerald-900 font-bold dark:bg-emerald-950/50 dark:text-emerald-300 cursor-pointer"
                    : "hover:bg-surface-hover text-fg cursor-pointer"
            }`}
        >
            <div className="flex items-center gap-2.5 min-w-0">
                <SymbolLogo symbol={sym} size="sm" />
                <div className="truncate">
                    <div className="text-xs font-bold leading-tight">{sym}</div>
                    <div className="text-micro text-fg-subtle truncate max-w-[140px]">{meta.name || sym}</div>
                </div>
            </div>
            {disabled ? (
                <span className="px-1.5 py-0.5 text-[0.5625rem] font-bold uppercase text-fg-subtle border border-line rounded shrink-0">
                    Soon
                </span>
            ) : (
                <button
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        onToggleFav(sym);
                    }}
                    className={`px-1.5 py-0.5 text-xs transition ${
                        isFav ? "text-amber-500 hover:text-amber-600 scale-110" : "text-fg-subtle hover:text-fg-muted"
                    }`}
                    title={isFav ? "Remove from favorites" : "Add to favorites"}
                >
                    <FiStar className={isFav ? "fill-current" : ""} size={13} />
                </button>
            )}
        </div>
    );
}

// Index / MCX / Stocks in one tab row — same pattern as StrategyBuilder.jsx,
// Simulator.jsx and PaperTrade.jsx's symbol picker (swapped in for the old
// vertically stacked accordion).
function SymbolTab({ icon: Icon, label, count, active, onClick }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-bold border-b-2 transition cursor-pointer ${
                active
                    ? "border-emerald-600 text-emerald-700 dark:text-emerald-400"
                    : "border-transparent text-fg-muted hover:text-fg"
            }`}
        >
            <Icon size={13} className="shrink-0" />
            <span>{label}</span>
            <span className="text-micro font-normal text-fg-subtle">({count})</span>
        </button>
    );
}

// Labelled group header used only while a search query is active (spans
// every category at once, so tabs don't apply).
function SymbolCategoryGroup({ icon: Icon, label, children }) {
    return (
        <div className="border-b border-line last:border-b-0">
            <div className="flex items-center gap-2 px-3 py-1.5 text-label font-extrabold text-fg-muted">
                <Icon size={12} className="shrink-0" />
                <span>{label}</span>
            </div>
            <div className="pb-1">{children}</div>
        </div>
    );
}

// Shared IV matching StockMojo: OTM side (less noisy than deep ITM), averaged at ATM.
function getSharedIv(row, atmStrike) {
    const ceIv = row?.ce?.iv != null && Number(row.ce.iv) > 0 ? Number(row.ce.iv) : null;
    const peIv = row?.pe?.iv != null && Number(row.pe.iv) > 0 ? Number(row.pe.iv) : null;
    if (ceIv == null && peIv == null) return null;
    if (atmStrike != null) {
        if (row.strike < atmStrike) return peIv ?? ceIv;
        if (row.strike > atmStrike) return ceIv ?? peIv;
    }
    if (ceIv != null && peIv != null) return (ceIv + peIv) / 2;
    return ceIv ?? peIv;
}

// Detect deep ITM / illiquid options with stale LTP (0 volume, below intrinsic, or flat tiny vol).
function getStaleLtpReason(side, strike, right, spot) {
    if (!side || side.ltp == null || !(Number(side.ltp) > 0)) return null;
    const ltp = Number(side.ltp);
    const vol = side.volume != null ? Number(side.volume) : null;
    const chgPct = side.changePercent != null ? Number(side.changePercent) : null;
    const intrinsic = spot > 0 ? Math.max(0, right === "CE" ? spot - Number(strike) : Number(strike) - spot) : 0;
    if (vol === 0) return "Stale / illiquid LTP — no trades today (Vol: 0)";
    if (intrinsic > 0 && ltp < intrinsic * 0.985) {
        return `Stale LTP — trading below intrinsic value (~${intrinsic.toFixed(2)})`;
    }
    if (vol != null && vol < 200 && chgPct === 0) {
        return "Illiquid strike — very low volume with unchanged LTP";
    }
    return null;
}

// Small visible #1/#2/#3 rank badge (StockMojo-style) shown next to the
// value in a ranked cell — "side" picks the green (CE) or red (PE) tint,
// independent of the cell's own background shade class.
function RankBadge({ rank, side }) {
    if (!rank) return null;
    const tone =
        side === "ce"
            ? rank === 1
                ? "bg-emerald-600 text-white"
                : "bg-emerald-500/70 text-white"
            : rank === 1
            ? "bg-rose-600 text-white"
            : "bg-rose-500/70 text-white";
    return (
        <span
            className={`inline-flex items-center justify-center h-3.5 w-3.5 rounded-full text-[0.5rem] font-black leading-none shrink-0 ${tone}`}
            title={`#${rank} ${side === "ce" ? "Highest Call" : "Highest Put"}`}
        >
            {rank}
        </span>
    );
}

function formatExpiryLabel(exp) {
    const [y, m, d] = String(exp || "").slice(0, 10).split("-").map(Number);
    if (!y || !m || !d) return exp;
    return `${d} ${MONTHS[m - 1]}`;
}

function calculateDte(expiryStr) {
    if (!expiryStr) return null;
    const parts = String(expiryStr).slice(0, 10).split("-").map(Number);
    if (parts.length < 3) return null;
    const expDate = new Date(parts[0], parts[1] - 1, parts[2], 15, 30, 0);
    const now = new Date();
    const diffMs = expDate.getTime() - now.getTime();
    if (diffMs < 0) return 0;
    return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

const DEFAULT_COLUMNS = {
    epm: false,
    buildup: true,
    oi: true,
    oiBars: true,
    oiChange: true,
    volume: true,
    buyersSellers: false,
    iv: true,
    callDelta: false,
    putDelta: false,
    theta: false,
    vega: false,
    gamma: false,
    showAtmDistance: false,
    showLots: false,
};

const PRESET_CONFIGS = {
    default: {
        epm: false,
        buildup: true,
        oi: true,
        oiBars: true,
        oiChange: true,
        volume: true,
        buyersSellers: false,
        iv: true,
        callDelta: false,
        putDelta: false,
        theta: false,
        vega: false,
        gamma: false,
        showAtmDistance: false,
        showLots: false,
    },
    greeks: {
        epm: true,
        buildup: true,
        oi: false,
        oiBars: false,
        oiChange: false,
        volume: false,
        buyersSellers: false,
        iv: true,
        callDelta: true,
        putDelta: true,
        theta: true,
        vega: true,
        gamma: true,
        showAtmDistance: false,
        showLots: false,
    },
    oiAnalysis: {
        epm: true,
        buildup: true,
        oi: true,
        oiBars: true,
        oiChange: true,
        volume: true,
        buyersSellers: true,
        iv: false,
        callDelta: false,
        putDelta: false,
        theta: false,
        vega: false,
        gamma: false,
        showAtmDistance: false,
        showLots: false,
    },
    all: {
        epm: true,
        buildup: true,
        oi: true,
        oiBars: true,
        oiChange: true,
        volume: true,
        buyersSellers: true,
        iv: true,
        callDelta: true,
        putDelta: true,
        theta: true,
        vega: true,
        gamma: true,
        showAtmDistance: true,
        showLots: false,
    },
};

// Main Entry Point
export default function OptionChain() {
    const { symbol: urlSymbol, coin } = useParams();
    if (coin !== undefined) {
        const c = coin.toUpperCase();
        if (!CRYPTO_COINS.some((x) => x.symbol === c)) return <Navigate to="/option-chain/crypto/btc" replace />;
        return <CryptoOptionChainPage key={c} coin={c} />;
    }
    const sym = (urlSymbol || "NIFTY").toUpperCase();
    return <IndianOptionChainPage key={sym} urlSymbol={sym.toLowerCase()} />;
}

function IndianOptionChainPage({ urlSymbol }) {
    const navigate = useNavigate();
    const chain = useOptionChain(urlSymbol ? urlSymbol.toUpperCase() : "NIFTY");
    const { symbol } = chain;

    useEffect(() => {
        if (symbol && symbol.toLowerCase() !== urlSymbol) {
            navigate(`/option-chain/${symbol.toLowerCase()}`);
        }
    }, [symbol, urlSymbol, navigate]);

    return <OptionChainView market="indian" {...chain} />;
}

function CryptoOptionChainPage({ coin }) {
    const navigate = useNavigate();
    const chain = useCryptoOptionChain(coin);
    const setSymbol = useCallback((c) => navigate(`/option-chain/crypto/${c.toLowerCase()}`), [navigate]);
    return <OptionChainView market="crypto" {...chain} setSymbol={setSymbol} />;
}

function OptionChainView({ market, symbol, data: liveData, loading, error, isLive, lastUpdated, setSymbol, load, refresh }) {
    const navigate = useNavigate();
    const isCrypto = market === "crypto";
    const { user, isPro, canUseDayTrader } = useAuth();

    // Symbol master
    const [symbolList, setSymbolList] = useState(FALLBACK_SYMBOLS);
    useEffect(() => {
        let cancelled = false;
        fetchSymbolList()
            .then((list) => {
                if (!cancelled) setSymbolList(list);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, []);

    // Categorized symbol picker (Index / MCX / Stocks) — same pattern as
    // StrategyBuilder.jsx/PaperTrade.jsx/Simulator.jsx.
    const [favorites, setFavorites] = useState(loadFavorites);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [pickerQuery, setPickerQuery] = useState("");
    const [expandedCategory, setExpandedCategory] = useState("index"); // 'index' | 'mcx' | 'stocks' | null
    // Pill-tabs + "More" dropdown for expiry selection — same pattern as
    // Simulator.jsx/PaperTrade.jsx's expiry picker, swapped in for the plain
    // <select> this page used to have.
    const [expiryDropdownOpen, setExpiryDropdownOpen] = useState(false);
    useEffect(() => {
        try {
            localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
        } catch { /* localStorage unavailable — favorites just won't persist */ }
    }, [favorites]);
    function toggleFavorite(sym) {
        setFavorites((prev) => (prev.includes(sym) ? prev.filter((s) => s !== sym) : [...prev, sym]));
    }
    function toggleCategory(key) {
        setExpandedCategory((prev) => (prev === key ? null : key));
    }
    function pickSymbol(sym) {
        setSymbol(sym);
        setPickerOpen(false);
        setPickerQuery("");
    }
    const filteredIndices = useMemo(
        () => (symbolList.indices || []).filter((s) => s.toLowerCase().includes(pickerQuery.toLowerCase())),
        [symbolList, pickerQuery]
    );
    const filteredStocks = useMemo(
        () => (symbolList.stocks || []).filter((s) => s.toLowerCase().includes(pickerQuery.toLowerCase())),
        [symbolList, pickerQuery]
    );
    const filteredMcx = useMemo(
        () => (symbolList.mcx?.length ? symbolList.mcx : MCX_SYMBOLS).filter((s) => s.toLowerCase().includes(pickerQuery.toLowerCase())),
        [symbolList, pickerQuery]
    );

    // Column Settings state
    const [columns, setColumns] = useState(() => {
        try {
            const saved = localStorage.getItem("bazaar_oc_columns");
            if (saved) return { ...DEFAULT_COLUMNS, ...JSON.parse(saved) };
        } catch { /* localStorage unavailable */ }
        return DEFAULT_COLUMNS;
    });

    const [strikesAroundAtm, setStrikesAroundAtm] = useState(() => {
        try {
            const saved = localStorage.getItem("bazaar_oc_strike_range");
            if (saved !== null) return JSON.parse(saved);
        } catch { /* localStorage unavailable */ }
        return 20; // default ±20 strikes
    });

    const [strikeSort, setStrikeSort] = useState("asc"); // "asc" | "desc"
    const [mobileView, setMobileView] = useState("all"); // "all" | "ce" | "pe"

    // Live/Historical view toggle (stockmojo.in parity, 2026-12-13 request).
    // Historical is a Pro-only feature — the toggle itself always switches,
    // but what renders in its place depends on auth/tier (see `data` below
    // and the gated panel in the JSX). "Historical" shows the SAME chain
    // table/columns as Live, just fed from a real past trading day's stored
    // snapshot (option_chain_history, via the same backend Simulator already
    // reads) instead of the live feed — deliberately no different-looking
    // UI, just a date to pick. Indices/stocks only — crypto has its own
    // historical builder, not this one.
    const [viewMode, setViewMode] = useState(() => {
        try {
            return localStorage.getItem("bazaar_oc_view_mode") === "historical" ? "historical" : "live";
        } catch {
            return "live";
        }
    });
    useEffect(() => {
        try {
            localStorage.setItem("bazaar_oc_view_mode", viewMode);
        } catch { /* localStorage unavailable */ }
    }, [viewMode]);

    const historicalAllowed = Boolean(user) && isPro;
    const [histDates, setHistDates] = useState([]);
    const [histDate, setHistDate] = useState("");
    const [histExpiry, setHistExpiry] = useState("");
    const [histData, setHistData] = useState(null);
    const [histLoading, setHistLoading] = useState(false);
    const [histError, setHistError] = useState(null);
    const [histRefreshKey, setHistRefreshKey] = useState(0);

    // Load the available historical dates for this symbol once Historical
    // mode is actually reachable (logged in + Pro) — default to the most
    // recent one.
    useEffect(() => {
        if (viewMode !== "historical" || !historicalAllowed || isCrypto) return;
        let cancelled = false;
        setHistError(null);
        fetchSimulatorDates(symbol)
            .then((res) => {
                if (cancelled) return;
                const dates = res?.dates || [];
                setHistDates(dates);
                setHistDate(dates[0] || "");
                setHistExpiry("");
                if (!dates.length) setHistError(`No stored historical data for ${symbol} yet.`);
            })
            .catch((err) => {
                if (!cancelled) setHistError(err.message || "Failed to load historical dates");
            });
        return () => {
            cancelled = true;
        };
    }, [viewMode, historicalAllowed, isCrypto, symbol]);

    // Load that date's chain — same field names the live endpoint uses
    // (mapped below). No `time` is passed, so the backend defaults to that
    // day's EARLIEST stored minute (its own `times[0]` fallback) — a
    // representative snapshot of that trading day, not a scrub/replay.
    useEffect(() => {
        if (viewMode !== "historical" || !historicalAllowed || isCrypto || !histDate) {
            setHistData(null);
            return;
        }
        let cancelled = false;
        setHistLoading(true);
        setHistError(null);
        fetchSimulatorChain(symbol, { date: histDate, expiry: histExpiry || undefined })
            .then((res) => {
                if (cancelled) return;
                setHistExpiry(res.selectedExpiry || "");
                setHistData({
                    rows: res.rows || [],
                    expiries: res.expiries || [],
                    selectedExpiry: res.selectedExpiry,
                    atmStrike: res.atmStrike,
                    maxPainStrike: res.maxPainStrike,
                    pcr: res.pcr,
                    spotPrice: res.spotPrice,
                    spotChange: res.spotChange,
                    spotChangePercent: res.spotChangePct,
                    futurePrice: res.futPrice,
                    futureExpiry: res.futExpiry,
                    vix: res.vix,
                    vixChangePercent: res.vixChangePct,
                    lotSize: res.lotSize,
                });
            })
            .catch((err) => {
                if (!cancelled) setHistError(err.message || "Failed to load historical chain");
            })
            .finally(() => {
                if (!cancelled) setHistLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [viewMode, historicalAllowed, isCrypto, symbol, histDate, histExpiry, histRefreshKey]);

    // The one swap point: every column/cell below keeps reading plain `data`
    // exactly as it always did for Live — only this line decides whether
    // that's the live feed or a historical snapshot, in the identical shape.
    const data = viewMode === "historical" && historicalAllowed && !isCrypto ? histData : liveData;
    const tableLoading = viewMode === "historical" && historicalAllowed && !isCrypto ? histLoading : loading;
    const [settingsOpen, setSettingsOpen] = useState(false);

    // Table min-width — was a flat hardcoded 700px regardless of which
    // optional Greek/OI/volume columns were toggled on in Settings, so the
    // table stayed just as wide (lots of empty stretch) even with almost
    // everything turned off. Now computed from what's ACTUALLY enabled: a
    // tight core (Strike + both LTP columns) plus each side's own set of
    // active optional columns, so the chart only widens as columns are
    // actually added via Settings — narrower by default, exactly the
    // 2026-11-10 request.
    const tableMinWidth = useMemo(() => {
        const CORE = 310; // Strike spine + CE/PE LTP with % & chart icon + table borders
        const PX = {
            epm: 52,
            buildup: 56,
            oi: 90,
            oiChange: 62,
            volume: 66,
            buyersSellers: 102,
            theta: 46,
            vega: 46,
            gamma: 46,
        };
        const showCe = mobileView === "all" || mobileView === "ce";
        const showPe = mobileView === "all" || mobileView === "pe";
        let w = CORE;
        for (const key of Object.keys(PX)) {
            if (!columns[key]) continue;
            if (showCe) w += PX[key];
            if (showPe) w += PX[key];
        }
        if (columns.iv) w += 48; // single shared IV column next to Strike
        if (columns.callDelta && showCe) w += 58;
        if (columns.putDelta && showPe) w += 58;
        return Math.max(420, w);
    }, [columns, mobileView]);

    // Save preferences
    const handleToggleColumn = useCallback((key) => {
        setColumns((prev) => {
            const next = { ...prev, [key]: !prev[key] };
            try {
                localStorage.setItem("bazaar_oc_columns", JSON.stringify(next));
            } catch { /* ignore */ }
            return next;
        });
    }, []);

    const handleApplyPreset = useCallback((presetId) => {
        const next = PRESET_CONFIGS[presetId] || DEFAULT_COLUMNS;
        setColumns(next);
        try {
            localStorage.setItem("bazaar_oc_columns", JSON.stringify(next));
        } catch { /* ignore */ }
    }, []);

    const handleStrikesAroundAtmChange = useCallback((val) => {
        setStrikesAroundAtm(val);
        try {
            localStorage.setItem("bazaar_oc_strike_range", JSON.stringify(val));
        } catch { /* ignore */ }
    }, []);

    const handleResetSettings = useCallback(() => {
        setColumns(DEFAULT_COLUMNS);
        setStrikesAroundAtm(20);
        try {
            localStorage.removeItem("bazaar_oc_columns");
            localStorage.removeItem("bazaar_oc_strike_range");
        } catch { /* ignore */ }
    }, []);

    // Contract Chart Modal
    const [chartTarget, setChartTarget] = useState(null); // { symbol, strike, expiry, right }

    // Day Trader AI Desk Modal (11 Indian Market Skills) — admin-granted
    // permission (server already enforces this on every API call the modal
    // makes; this just controls whether the button is shown, 2026-11-10 fix).
    const [dayTraderOpen, setDayTraderOpen] = useState(false);

    // Quick Order Basket
    const [selectedLegs, setSelectedLegs] = useState([]);

    const toggleLeg = useCallback(
        (strike, right, type, ltp) => {
            setSelectedLegs((prev) => {
                const legId = `${symbol}_${data?.selectedExpiry}_${strike}_${right}_${type}`;
                const exists = prev.some((l) => l.id === legId);
                if (exists) {
                    return prev.filter((l) => l.id !== legId);
                }
                const newLeg = {
                    id: legId,
                    symbol,
                    strike: Number(strike),
                    right, // "CE" or "PE"
                    type, // "BUY" or "SELL"
                    position: type === "BUY" ? 1 : 2,
                    price: Number(ltp) || 0,
                    expiry: data?.selectedExpiry || "",
                    lotSize: data?.lotSize || (isCrypto ? 1 : 75),
                    lots: 1,
                    active: true,
                };
                return [...prev, newLeg];
            });
        },
        [symbol, data?.selectedExpiry, data?.lotSize, isCrypto]
    );

    const removeLeg = useCallback((id) => {
        setSelectedLegs((prev) => prev.filter((l) => l.id !== id));
    }, []);

    const clearSelectedLegs = useCallback(() => {
        setSelectedLegs([]);
    }, []);

    // Send selected legs to Strategy Builder
    const handleSendToStrategyBuilder = useCallback(() => {
        if (!selectedLegs.length) return;
        try {
            localStorage.setItem(`saved_legs_${symbol.toUpperCase()}`, JSON.stringify(selectedLegs));
        } catch { /* ignore */ }
        navigate("/strategy-builder");
    }, [selectedLegs, symbol, navigate]);

    // Send selected legs to Simulator
    const handleSendToSimulator = useCallback(() => {
        if (!selectedLegs.length) return;
        try {
            localStorage.setItem(`simulator_legs_${symbol.toUpperCase()}`, JSON.stringify(selectedLegs));
        } catch { /* ignore */ }
        navigate("/simulator");
    }, [selectedLegs, symbol, navigate]);

    // Formatter helpers
    const fmtPrice = useCallback(
        (v) => {
            if (v == null || Number.isNaN(Number(v))) return "-";
            return isCrypto
                ? `$${Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                : formatPrice(Number(v));
        },
        [isCrypto]
    );

    const fmtQty = useCallback(
        (v) => {
            if (v == null || Number.isNaN(Number(v))) return "-";
            if (columns.showLots && data?.lotSize && data.lotSize > 0) {
                const lots = Number(v) / data.lotSize;
                return `${lots.toFixed(1)} Lts`;
            }
            return isCrypto ? Number(v).toLocaleString("en-US") : formatOi(Number(v));
        },
        [isCrypto, columns.showLots, data?.lotSize]
    );

    const fmtStrike = useCallback(
        (v) => {
            const num = Number(v);
            if (!Number.isFinite(num)) return "-";
            return isCrypto
                ? num.toLocaleString("en-US", { maximumFractionDigits: 2 })
                : String(Number(num.toFixed(2)));
        },
        [isCrypto]
    );

    // Refs for scrolling to ATM
    // Refs for scrolling to ATM (vertical + mobile horizontal centering on Strike spine)
    const tableContainerRef = useRef(null);
    const atmRowRef = useRef(null);
    const strikeHeaderRef = useRef(null);

    const effectiveAtmStrike = data?.atmStrike ?? null;
    const rawRows = useMemo(() => data?.rows || [], [data]);

    // Compute max OI, and top-3 ranks (StockMojo-style) for both Volume and
    // OI Change% — same ranking treatment on both: #1/#2/#3 badges, purely
    // by value (volume) / percent (OI change), no liquidity filter.
    const { maxCeOi, maxPeOi, ceVolRankMap, peVolRankMap, ceOiChgRankMap, peOiChgRankMap, filteredRows, totals, summaryRows, pcrChangePercent } = useMemo(() => {
        if (!rawRows.length) {
            return {
                maxCeOi: 1,
                maxPeOi: 1,
                ceVolRankMap: new Map(),
                peVolRankMap: new Map(),
                ceOiChgRankMap: new Map(),
                peOiChgRankMap: new Map(),
                filteredRows: [],
                totals: null,
                summaryRows: [],
                pcrChangePercent: null,
            };
        }

        // Compute true PCR day change % across the full chain so it aligns with data.pcr.
        let fullCeOiForPrev = 0;
        let fullPeOiForPrev = 0;
        let fullCeOiChgForPrev = 0;
        let fullPeOiChgForPrev = 0;
        for (const r of rawRows) {
            if (r.ce?.oiChange != null && r.ce?.oi != null) {
                fullCeOiForPrev += Number(r.ce.oi) || 0;
                fullCeOiChgForPrev += Number(r.ce.oiChange) || 0;
            }
            if (r.pe?.oiChange != null && r.pe?.oi != null) {
                fullPeOiForPrev += Number(r.pe.oi) || 0;
                fullPeOiChgForPrev += Number(r.pe.oiChange) || 0;
            }
        }
        const prevFullCeOi = fullCeOiForPrev - fullCeOiChgForPrev;
        const prevFullPeOi = fullPeOiForPrev - fullPeOiChgForPrev;
        const curFullPcr = fullCeOiForPrev > 0 ? fullPeOiForPrev / fullCeOiForPrev : null;
        const prevFullPcr = prevFullCeOi > 0 ? prevFullPeOi / prevFullCeOi : null;
        const computedPcrChangePct =
            curFullPcr != null && prevFullPcr != null && prevFullPcr > 0
                ? ((curFullPcr - prevFullPcr) / prevFullPcr) * 100
                : null;

        let rows = [...rawRows];

        // Filter strikes around ATM if requested
        if (strikesAroundAtm != null && effectiveAtmStrike != null) {
            const atmIndex = rows.findIndex((r) => r.strike === effectiveAtmStrike);
            if (atmIndex !== -1) {
                const start = Math.max(0, atmIndex - strikesAroundAtm);
                const end = Math.min(rows.length, atmIndex + strikesAroundAtm + 1);
                rows = rows.slice(start, end);
            }
        }

        // Strike sort
        if (strikeSort === "desc") {
            rows.reverse();
        }

        let maxCe = 0;
        let maxPe = 0;
        let totCeOi = 0;
        let totPeOi = 0;
        let totCeOiChg = 0;
        let totPeOiChg = 0;
        let totCeVol = 0;
        let totPeVol = 0;
        const ceVols = [];
        const peVols = [];

        const makeBucket = (key, label) => ({
            key,
            label,
            ceOi: 0,
            peOi: 0,
            ceOiChg: 0,
            peOiChg: 0,
            ceOiForPct: 0,
            peOiForPct: 0,
            ceVol: 0,
            peVol: 0,
            sharedIv: null,
        });
        const itmBucket = makeBucket("itm", "ITM Total");
        const atmBucket = makeBucket("atm", "ATM");
        const otmBucket = makeBucket("otm", "OTM Total");
        const totBucket = makeBucket("total", "Total");
        const addSide = (bucket, side, oi, oiChg, vol) => {
            if (side === "ce") {
                bucket.ceOi += oi;
                bucket.ceVol += vol;
                if (oiChg != null) {
                    bucket.ceOiChg += oiChg;
                    bucket.ceOiForPct += oi;
                }
            } else {
                bucket.peOi += oi;
                bucket.peVol += vol;
                if (oiChg != null) {
                    bucket.peOiChg += oiChg;
                    bucket.peOiForPct += oi;
                }
            }
        };

        for (const r of rows) {
            const ceOi = Number(r.ce?.oi) || 0;
            const peOi = Number(r.pe?.oi) || 0;
            const ceOiChg = r.ce?.oiChange != null ? Number(r.ce.oiChange) : null;
            const peOiChg = r.pe?.oiChange != null ? Number(r.pe.oiChange) : null;
            const ceVol = Number(r.ce?.volume) || 0;
            const peVol = Number(r.pe?.volume) || 0;

            if (ceOi > maxCe) maxCe = ceOi;
            if (peOi > maxPe) maxPe = peOi;
            if (ceVol > 0) ceVols.push({ strike: r.strike, vol: ceVol });
            if (peVol > 0) peVols.push({ strike: r.strike, vol: peVol });

            totCeOi += ceOi;
            totPeOi += peOi;
            totCeOiChg += ceOiChg || 0;
            totPeOiChg += peOiChg || 0;
            totCeVol += ceVol;
            totPeVol += peVol;

            addSide(totBucket, "ce", ceOi, ceOiChg, ceVol);
            addSide(totBucket, "pe", peOi, peOiChg, peVol);
            if (effectiveAtmStrike != null) {
                if (r.strike === effectiveAtmStrike) {
                    addSide(atmBucket, "ce", ceOi, ceOiChg, ceVol);
                    addSide(atmBucket, "pe", peOi, peOiChg, peVol);
                    atmBucket.sharedIv = getSharedIv(r, effectiveAtmStrike);
                } else if (r.strike < effectiveAtmStrike) {
                    addSide(itmBucket, "ce", ceOi, ceOiChg, ceVol);
                    addSide(otmBucket, "pe", peOi, peOiChg, peVol);
                } else {
                    addSide(otmBucket, "ce", ceOi, ceOiChg, ceVol);
                    addSide(itmBucket, "pe", peOi, peOiChg, peVol);
                }
            }
        }

        const finalizeBucket = (b) => {
            const cePrev = b.ceOiForPct - b.ceOiChg;
            const pePrev = b.peOiForPct - b.peOiChg;
            return {
                ...b,
                ceOiChgPct: cePrev > 0 ? (b.ceOiChg / cePrev) * 100 : null,
                peOiChgPct: pePrev > 0 ? (b.peOiChg / pePrev) * 100 : null,
            };
        };
        const computedSummaryRows = (
            effectiveAtmStrike != null ? [itmBucket, atmBucket, otmBucket, totBucket] : [totBucket]
        ).map(finalizeBucket);

        // Percent-only: the SINGLE strike with the highest positive OI Chg%
        // on each side — no liquidity/absolute-ΔOI filter, purely by percent.
        // Shown only on hover (not a permanent badge like Volume's top-3).
        const ceOiChgPcts = [];
        const peOiChgPcts = [];
        for (const r of rows) {
            const cePct = r.ce?.oiChangePercent != null ? Number(r.ce.oiChangePercent) : null;
            const pePct = r.pe?.oiChangePercent != null ? Number(r.pe.oiChangePercent) : null;
            if (cePct != null && cePct > 0) ceOiChgPcts.push({ strike: r.strike, val: cePct });
            if (pePct != null && pePct > 0) peOiChgPcts.push({ strike: r.strike, val: pePct });
        }

        const buildTop3 = (list, valKey) => {
            const top = [...list].sort((a, b) => b[valKey] - a[valKey]).slice(0, 3);
            const map = new Map();
            top.forEach((item, idx) => map.set(item.strike, idx + 1));
            return map;
        };
        const buildTop1 = (list, valKey) => {
            const top = [...list].sort((a, b) => b[valKey] - a[valKey]).slice(0, 1);
            const map = new Map();
            top.forEach((item, idx) => map.set(item.strike, idx + 1));
            return map;
        };

        const ceVolRankMap = buildTop3(ceVols, "vol");
        const peVolRankMap = buildTop3(peVols, "vol");
        const ceOiChgRankMap = buildTop1(ceOiChgPcts, "val");
        const peOiChgRankMap = buildTop1(peOiChgPcts, "val");

        const calculatedPcr = totCeOi > 0 ? (totPeOi / totCeOi).toFixed(2) : "-";

        return {
            maxCeOi: maxCe || 1,
            maxPeOi: maxPe || 1,
            ceVolRankMap,
            peVolRankMap,
            ceOiChgRankMap,
            peOiChgRankMap,
            filteredRows: rows,
            totals: {
                ceOi: totCeOi,
                peOi: totPeOi,
                ceOiChg: totCeOiChg,
                peOiChg: totPeOiChg,
                ceVol: totCeVol,
                peVol: totPeVol,
                pcr: calculatedPcr,
            },
            summaryRows: computedSummaryRows,
            pcrChangePercent: computedPcrChangePct,
        };
    }, [rawRows, strikesAroundAtm, effectiveAtmStrike, strikeSort]);

    // EPM — "Expected Market Move": a sentiment-skewed expected-move band for
    // the underlying by expiry. Two honestly-separate pieces, each labelled
    // for what it actually is, never presented as a single precise number:
    //   1. Magnitude — the standard IV-based ±1SD move (same formula/
    //      convention as Strategy Builder's ±1SD/±2SD payoff-chart lines,
    //      computeExpectedMove in utils/payoff.js) — spot × ATM IV × √T.
    //   2. Direction skew — this chain's own PCR + today's OI-change
    //      direction (Call vs Put), the same two signals already shown raw
    //      in this strip, combined into a single ±50 sentiment score that
    //      leans the symmetric IV band up or down. This is a real, derived-
    //      from-this-chain's-own-data indicator, not a prediction — labelled
    //      "sentiment-derived, not a forecast" in the UI.
    const epm = useMemo(() => {
        if (!data?.spotPrice || !data?.selectedExpiry || !totals) return null;
        const atmRow = rawRows.find((r) => r.strike === effectiveAtmStrike);
        const atmIv = atmRow
            ? [atmRow.ce?.iv, atmRow.pe?.iv].filter((v) => v != null && v > 0).reduce((sum, v, _i, arr) => sum + v / arr.length, 0)
            : null;
        const iv = atmIv && atmIv > 0 ? atmIv : (data?.vix != null ? Number(data.vix) : null);
        if (!iv) return null;
        const t = yearsToExpiry(data.selectedExpiry);
        const move = computeExpectedMove(data.spotPrice, iv, t);
        const sigma = (move.plus1sd - data.spotPrice);

        // Same PCR resolution as displayPcr below (live data.pcr, falling back
        // to the locally-computed totals.pcr) — computed inline here since this
        // memo runs before displayPcr is declared later in the component.
        const pcrNum = data?.pcr != null && data.pcr > 0 ? Number(data.pcr) : Number(totals.pcr);
        const pcrBias = Number.isFinite(pcrNum) ? Math.max(-30, Math.min(30, (pcrNum - 1) * 40)) : 0;
        const oiTotal = totals.ceOiChg + totals.peOiChg;
        const oiBias = oiTotal !== 0 ? Math.max(-30, Math.min(30, ((totals.peOiChg - totals.ceOiChg) / Math.abs(oiTotal)) * 30)) : 0;
        const score = Math.max(-50, Math.min(50, pcrBias * 0.5 + oiBias * 0.5));

        const label = score > 15 ? "Bullish" : score < -15 ? "Bearish" : "Neutral";
        const upFactor = 1 + score / 200;
        const downFactor = Math.max(0.4, 1 - score / 200);

        return {
            score: Math.round(score),
            label,
            upperBound: data.spotPrice + sigma * upFactor,
            lowerBound: data.spotPrice - sigma * downFactor,
            daysRemaining: Math.max(0, Math.round(t * 365)),
            sigma, // expected underlying move magnitude (points) — reused by the per-row EPM column below
            t, // years to expiry (DTE/365) — reused by the per-row EPM column below
        };
    }, [data?.spotPrice, data?.selectedExpiry, data?.vix, data?.pcr, rawRows, effectiveAtmStrike, totals]);

    // Per-contract EPM ("Expected Move") column — standard options-desk
    // formula per the user's own reference (2026-11-11):
    //   Expected Move ≈ S × IV × √(DTE/365)
    // Applied per contract using THAT contract's own IV (not the chain's
    // averaged ATM IV), so strikes naturally vary with their own IV smile —
    // S and DTE are the same chain-wide spot/time already computed above
    // (`data.spotPrice`, `epm.t`).
    function contractEpm(contractIvPercent) {
        if (contractIvPercent == null || contractIvPercent <= 0 || !epm?.t || !data?.spotPrice) return null;
        return Math.round(data.spotPrice * (contractIvPercent / 100) * Math.sqrt(epm.t));
    }

    // Nearest real strikes to the EPM band's lower/upper bound, so the band
    // can be marked directly on the strike column (2026-11-10 request) —
    // the actual boundary price rarely lands exactly on a listed strike, so
    // this picks whichever row is closest on each side.
    const epmBoundStrikes = useMemo(() => {
        if (!epm || !filteredRows.length) return { lower: null, upper: null };
        const nearest = (target) =>
            filteredRows.reduce((best, r) => (Math.abs(r.strike - target) < Math.abs(best.strike - target) ? r : best), filteredRows[0]).strike;
        return { lower: nearest(epm.lowerBound), upper: nearest(epm.upperBound) };
    }, [epm, filteredRows]);

    // Center ATM helper
    // Center ATM helper (also centers Strike spine horizontally on mobile)
    const centerAtm = useCallback((behavior = "smooth") => {
        const box = tableContainerRef.current;
        const row = atmRowRef.current;
        if (!box || !row || box.clientHeight === 0) return false;
        const headH = box.querySelector("thead")?.offsetHeight || 0;
        const delta = row.getBoundingClientRect().top - box.getBoundingClientRect().top;
        let targetLeft = box.scrollLeft;
        if (
            typeof window !== "undefined" &&
            window.innerWidth < 768 &&
            box.scrollWidth > box.clientWidth &&
            strikeHeaderRef.current
        ) {
            const hdrRect = strikeHeaderRef.current.getBoundingClientRect();
            const boxRect = box.getBoundingClientRect();
            const hdrCenterInScroll = box.scrollLeft + (hdrRect.left - boxRect.left) + hdrRect.width / 2;
            targetLeft = Math.max(0, hdrCenterInScroll - box.clientWidth / 2);
        }
        box.scrollTo({
            top: Math.max(0, box.scrollTop + delta - headH - box.clientHeight / 2 + row.offsetHeight / 2),
            left: targetLeft,
            behavior,
        });
        return true;
    }, []);

    // Auto-center ATM — re-runs whenever the ATM strike itself changes too
    // (not just on symbol/expiry/range load), so the view keeps following
    // ATM as spot drifts intraday during a live session, per the "ATM should
    // always stay centered" request. Still only fires once per distinct key
    // (not on every tick) so it doesn't fight a user who's deliberately
    // scrolled away to look at other strikes.
    const centeredKeyRef = useRef(null);
    const centerKey = `${market}|${symbol}|${data?.selectedExpiry ?? ""}|${strikesAroundAtm ?? "all"}|${effectiveAtmStrike ?? ""}`;
    useEffect(() => {
        if (!filteredRows.length || centeredKeyRef.current === centerKey) return;
        const raf = requestAnimationFrame(() => {
            if (centerAtm("auto")) centeredKeyRef.current = centerKey;
        });
        return () => cancelAnimationFrame(raf);
    }, [centerKey, filteredRows, centerAtm]);

    // Max height adjustment — genuinely dynamic (2026-11-10 fix), not a
    // guessed constant. The old version subtracted a hardcoded "220px" for
    // "everything above the table" (control bar, bottom strip, page
    // padding) — wrong whenever those sections' real height differs (more
    // wrapped control-bar rows on a narrow screen, the EPM/PCR/Max Pain
    // strip wrapping to 2 lines, etc.), leaving the table short of the
    // actual available space or overflowing the viewport. Measuring the
    // table's own top via getBoundingClientRect() and subtracting a small
    // fixed bottom gap is accurate regardless of how tall everything above
    // it actually is.
    useLayoutEffect(() => {
        const fit = () => {
            const box = tableContainerRef.current;
            if (!box) return;
            const top = box.getBoundingClientRect().top;
            const BOTTOM_GAP = 6; // page's own bottom padding is pb-1 (4px) — a small cushion on top of that
            box.style.maxHeight = `${Math.max(460, window.innerHeight - top - BOTTOM_GAP)}px`;
        };
        fit();
        window.addEventListener("resize", fit);
        return () => window.removeEventListener("resize", fit);
    }, [data]);

    // Symbol cyclist
    const handleCycleSymbol = (direction) => {
        const activeList = isCrypto
            ? CRYPTO_COINS.map((c) => c.symbol)
            : FAVORITE_INDICES;
        const currentIndex = activeList.indexOf(symbol.toUpperCase());
        if (currentIndex === -1) {
            setSymbol(activeList[0]);
            return;
        }
        const nextIndex =
            direction === "next"
                ? (currentIndex + 1) % activeList.length
                : (currentIndex - 1 + activeList.length) % activeList.length;
        setSymbol(activeList[nextIndex]);
    };


    // Exports exactly the strikes currently visible (same ±N / All strike
    // filter the table itself uses) — never a silent fabricated superset.
    const handleExportCsv = useCallback(() => {
        if (!filteredRows.length) return;
        const rows = filteredRows.map((r) => ({
            strike: r.strike,
            ce_ltp: r.ce?.ltp ?? "",
            ce_oi: r.ce?.oi ?? "",
            ce_oi_change: r.ce?.oiChange ?? "",
            ce_oi_change_pct: r.ce?.oiChangePercent ?? "",
            ce_volume: r.ce?.volume ?? "",
            ce_iv: r.ce?.iv ?? "",
            ce_buildup: r.ce?.buildup ?? "",
            pe_ltp: r.pe?.ltp ?? "",
            pe_oi: r.pe?.oi ?? "",
            pe_oi_change: r.pe?.oiChange ?? "",
            pe_oi_change_pct: r.pe?.oiChangePercent ?? "",
            pe_volume: r.pe?.volume ?? "",
            pe_iv: r.pe?.iv ?? "",
            pe_buildup: r.pe?.buildup ?? "",
        }));
        const expiryTag = (data?.selectedExpiry || "").slice(0, 10);
        downloadCsv(`${symbol.toUpperCase()}_${expiryTag}_option_chain.csv`, rows);
    }, [filteredRows, symbol, data?.selectedExpiry]);

    // Futures Basis
    const futureBasis = useMemo(() => {
        if (!data?.futurePrice || !data?.spotPrice) return null;
        const diff = data.futurePrice - data.spotPrice;
        const pct = (diff / data.spotPrice) * 100;
        return {
            diff,
            pct,
            label: `${diff >= 0 ? "+" : ""}${diff.toFixed(2)} pts (${diff >= 0 ? "+" : ""}${pct.toFixed(2)}%)`,
            isPremium: diff >= 0,
        };
    }, [data?.futurePrice, data?.spotPrice]);

    // Spot Change indicator
    const spotChange = data?.spotChange ?? null;
    const spotChangePct = data?.spotChangePercent ?? null;
    const spotIsUp = spotChange > 0;
    const spotIsDown = spotChange < 0;

    // PCR value
    const displayPcr = data?.pcr != null && data.pcr > 0 ? Number(data.pcr).toFixed(2) : totals?.pcr || "-";

    return (
        <div className="min-h-screen bg-page text-fg flex flex-col antialiased selection:bg-emerald-500/20 selection:text-emerald-500">
            <div className="mx-auto w-full max-w-[1720px] px-2.5 sm:px-4 pt-1 pb-1 space-y-3 flex-1 flex flex-col">
                {/* TOP CONTROL BAR */}
                <div className="rounded-[5px] border border-line bg-surface p-2.5 sm:p-3 shadow-xs flex flex-col gap-2">
                    {/* Top Row: Market switch, Symbol with Prev/Next, Expiry, Live, Refresh, Settings */}
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                            {/* Market Toggle */}
                            <div className="inline-flex h-8 items-center rounded-[5px] border border-line bg-surface-raised p-0.5 shadow-2xs shrink-0">
                                <button
                                    type="button"
                                    onClick={() => isCrypto && navigate("/option-chain/nifty")}
                                    className={`h-full rounded-[5px] px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                                        !isCrypto
                                            ? "bg-emerald-600 text-white shadow-2xs"
                                            : "text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    Indian
                                </button>
                                <button
                                    type="button"
                                    onClick={() => !isCrypto && navigate("/option-chain/crypto/btc")}
                                    className={`h-full rounded-[5px] px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                                        isCrypto
                                            ? "bg-amber-500 text-white shadow-2xs"
                                            : "text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    Crypto
                                </button>
                            </div>

                            {/* Symbol Selector with ‹ › Fast Cycle */}
                            {isCrypto ? (
                                <div className="inline-flex h-8 items-center rounded-[5px] border border-line bg-surface-raised shadow-2xs shrink-0 px-1">
                                    <button
                                        type="button"
                                        onClick={() => handleCycleSymbol("prev")}
                                        className="flex h-full items-center px-1 text-fg-subtle hover:text-fg transition-colors cursor-pointer"
                                        title="Previous favorite symbol"
                                        aria-label="Previous symbol"
                                    >
                                        <TbChevronLeft size={14} strokeWidth={1.5} />
                                    </button>
                                    <ThemeSelect
                                        value={symbol.toUpperCase()}
                                        onChange={(e) => setSymbol(e.target.value)}
                                        className="h-full bg-transparent px-1.5 text-xs font-bold text-fg border-none"
                                        aria-label="Select symbol"
                                    >
                                        {CRYPTO_COINS.map((c) => (
                                            <option key={c.symbol} value={c.symbol}>
                                                {c.symbol} ({c.name})
                                            </option>
                                        ))}
                                    </ThemeSelect>
                                    <button
                                        type="button"
                                        onClick={() => handleCycleSymbol("next")}
                                        className="flex h-full items-center px-1 text-fg-subtle hover:text-fg transition-colors cursor-pointer"
                                        title="Next favorite symbol"
                                        aria-label="Next symbol"
                                    >
                                        <TbChevronRight size={14} strokeWidth={1.5} />
                                    </button>
                                </div>
                            ) : (
                                <div className="relative">
                                    {/* Unified Symbol Pill — StockMojo style (single blue index badge + name + thin borderless chevrons). */}
                                    <div className="flex items-center h-8 rounded-[5px] border border-line bg-surface-raised px-2 shadow-2xs gap-1">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setPickerOpen((v) => {
                                                    const opening = !v;
                                                    if (opening) {
                                                        // Open on whichever tab the currently selected
                                                        // symbol actually belongs to — see StrategyBuilder.jsx's
                                                        // identical fix for why this matters.
                                                        if (MCX_SYMBOLS.includes(symbol)) setExpandedCategory("mcx");
                                                        else if ((symbolList.stocks || []).includes(symbol)) setExpandedCategory("stocks");
                                                        else setExpandedCategory("index");
                                                    }
                                                    return opening;
                                                });
                                            }}
                                            className="font-bold text-xs text-fg flex items-center gap-1.5 cursor-pointer pr-0.5 transition hover:text-emerald-600 dark:hover:text-emerald-400"
                                        >
                                            <SymbolLogo symbol={symbol} size="xs" />
                                            <span>{symbol}</span>
                                        </button>
                                        <div className="flex items-center gap-0.5 pl-1">
                                            <button
                                                type="button"
                                                onClick={() => handleCycleSymbol("prev")}
                                                className="flex items-center justify-center p-0.5 text-fg-subtle hover:text-fg transition-colors cursor-pointer"
                                                title="Previous favorite symbol"
                                                aria-label="Previous symbol"
                                            >
                                                <TbChevronLeft size={14} strokeWidth={1.5} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleCycleSymbol("next")}
                                                className="flex items-center justify-center p-0.5 text-fg-subtle hover:text-fg transition-colors cursor-pointer"
                                                title="Next favorite symbol"
                                                aria-label="Next symbol"
                                            >
                                                <TbChevronRight size={14} strokeWidth={1.5} />
                                            </button>
                                        </div>
                                    </div>

                                    {pickerOpen && (
                                        <>
                                            <div className="fixed inset-0 z-40" onClick={() => setPickerOpen(false)} />
                                            <div className="absolute left-0 top-full z-50 mt-1 max-h-[420px] w-96 overflow-y-auto rounded-[5px] border border-line bg-surface shadow-lg">
                                                <div className="sticky top-0 z-20 border-b border-line bg-surface p-2">
                                                    <input
                                                        autoFocus
                                                        value={pickerQuery}
                                                        onChange={(e) => setPickerQuery(e.target.value)}
                                                        placeholder="Search symbol…"
                                                        className="w-full rounded-[5px] border border-line bg-surface-muted text-fg px-2.5 py-1.5 text-xs outline-none focus:border-emerald-500"
                                                    />
                                                </div>
                                                {pickerQuery ? (
                                                    <>
                                                        {filteredIndices.length > 0 && (
                                                            <SymbolCategoryGroup icon={FiTrendingUp} label="Index">
                                                                {filteredIndices.map((s) => (
                                                                    <SymbolOption key={s} sym={s} active={s === symbol.toUpperCase()} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                                                                ))}
                                                            </SymbolCategoryGroup>
                                                        )}
                                                        {filteredMcx.length > 0 && (
                                                            <SymbolCategoryGroup icon={FiDroplet} label="MCX">
                                                                {filteredMcx.map((s) => (
                                                                    <SymbolOption key={s} sym={s} active={s === symbol.toUpperCase()} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                                                                ))}
                                                            </SymbolCategoryGroup>
                                                        )}
                                                        {filteredStocks.length > 0 && (
                                                            <SymbolCategoryGroup icon={FiBriefcase} label="Stocks">
                                                                {filteredStocks.map((s) => (
                                                                    <SymbolOption key={s} sym={s} active={s === symbol.toUpperCase()} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                                                                ))}
                                                            </SymbolCategoryGroup>
                                                        )}
                                                        {!filteredIndices.length && !filteredMcx.length && !filteredStocks.length && (
                                                            <div className="px-3 py-6 text-center text-fg-subtle">No matches</div>
                                                        )}
                                                    </>
                                                ) : (
                                                    <>
                                                        <div className="sticky top-[41px] z-10 flex border-b border-line bg-surface">
                                                            <SymbolTab icon={FiTrendingUp} label="Index" count={filteredIndices.length} active={expandedCategory === "index"} onClick={() => toggleCategory("index")} />
                                                            <SymbolTab icon={FiDroplet} label="MCX" count={filteredMcx.length} active={expandedCategory === "mcx"} onClick={() => toggleCategory("mcx")} />
                                                            <SymbolTab icon={FiBriefcase} label="Stocks" count={filteredStocks.length} active={expandedCategory === "stocks"} onClick={() => toggleCategory("stocks")} />
                                                        </div>
                                                        <div className="py-1">
                                                            {expandedCategory === "index" &&
                                                                filteredIndices.map((s) => (
                                                                    <SymbolOption key={s} sym={s} active={s === symbol.toUpperCase()} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                                                                ))}
                                                            {expandedCategory === "mcx" &&
                                                                filteredMcx.map((s) => (
                                                                    <SymbolOption key={s} sym={s} active={s === symbol.toUpperCase()} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                                                                ))}
                                                            {expandedCategory === "stocks" &&
                                                                filteredStocks.map((s) => (
                                                                    <SymbolOption key={s} sym={s} active={s === symbol.toUpperCase()} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                                                                ))}
                                                        </div>
                                                    </>
                                                )}
                                            </div>
                                        </>
                                    )}
                                </div>
                            )}

                            {/* Historical Date picker — only when Historical mode is actually
                                granted; sourced from real stored trading dates for this symbol
                                (same /simulator/dates endpoint, just a date picker here, not
                                Simulator's full scrub UI). */}
                            {viewMode === "historical" && historicalAllowed && !isCrypto && histDates.length > 0 && (
                                <ThemeSelect
                                    value={histDate}
                                    onChange={(e) => setHistDate(e.target.value)}
                                    className="h-8 rounded-[5px] border border-line bg-surface-raised px-2.5 text-xs font-bold text-fg shadow-2xs hover:bg-surface-hover"
                                    aria-label="Select historical date"
                                >
                                    {histDates.map((d) => (
                                        <option key={d} value={d}>
                                            {d}
                                        </option>
                                    ))}
                                </ThemeSelect>
                            )}

                            {/* Expiry pill-tabs + "More" dropdown with DTE — same pattern as
                                Simulator.jsx/PaperTrade.jsx's expiry picker. */}
                            {data?.expiries?.length > 0 && (() => {
                                const selectExpiry = viewMode === "historical" && historicalAllowed && !isCrypto
                                    ? (exp) => setHistExpiry(exp)
                                    : (exp) => load(symbol, exp);
                                const expiryLabel = (exp) => {
                                    const dte = calculateDte(exp);
                                    const label = isCrypto ? data.expiryMeta?.[exp]?.label || exp : formatExpiryLabel(exp);
                                    return dte != null ? `${label} (${dte}d)` : label;
                                };
                                const nearest = data.expiries.slice(0, 3);
                                const rest = data.expiries.slice(3);
                                const selectedInNearest = nearest.includes(data.selectedExpiry);
                                return (
                                    <div className="flex items-center gap-1.5">
                                        {nearest.map((exp) => {
                                            const isSelected = data.selectedExpiry === exp;
                                            return (
                                                <button
                                                    key={exp}
                                                    type="button"
                                                    onClick={() => selectExpiry(exp)}
                                                    className={`shrink-0 h-8 rounded-[5px] px-2.5 text-xs font-bold transition-all cursor-pointer ${
                                                        isSelected
                                                            ? "border-2 border-emerald-600 dark:border-emerald-400 bg-surface text-emerald-700 dark:text-emerald-400"
                                                            : "border border-line bg-surface-raised text-fg-muted hover:bg-surface-hover"
                                                    }`}
                                                >
                                                    {expiryLabel(exp)}
                                                </button>
                                            );
                                        })}

                                        {rest.length > 0 && (
                                            <div className="relative shrink-0">
                                                <button
                                                    type="button"
                                                    onClick={() => setExpiryDropdownOpen((v) => !v)}
                                                    className={`shrink-0 h-8 rounded-[5px] px-2.5 text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5 border ${
                                                        !selectedInNearest
                                                            ? "border-emerald-600 dark:border-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400"
                                                            : "border-line bg-surface-raised text-fg-muted hover:bg-surface-hover"
                                                    }`}
                                                    title="More expiry dates"
                                                    aria-label="Select expiry"
                                                >
                                                    <span>{!selectedInNearest ? expiryLabel(data.selectedExpiry) : `More (${rest.length})`}</span>
                                                    <span className={`text-micro transition-transform ${expiryDropdownOpen ? "rotate-180" : ""}`}>▾</span>
                                                </button>

                                                {expiryDropdownOpen && (
                                                    <>
                                                        <div className="fixed inset-0 z-40" onClick={() => setExpiryDropdownOpen(false)} />
                                                        <div className="absolute left-0 top-full z-50 mt-1.5 min-w-[170px] max-h-72 overflow-y-auto rounded-[5px] border border-line bg-surface py-1.5 shadow-2xl text-xs">
                                                            {rest.map((exp) => (
                                                                <button
                                                                    key={exp}
                                                                    type="button"
                                                                    onClick={() => { selectExpiry(exp); setExpiryDropdownOpen(false); }}
                                                                    className={`block w-full px-4 py-2 text-left font-semibold transition-colors ${
                                                                        exp === data.selectedExpiry
                                                                            ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                                                                            : "text-fg-muted hover:bg-surface-hover"
                                                                    }`}
                                                                >
                                                                    {expiryLabel(exp)}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    </>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                );
                            })()}

                            {/* Strikes Filter (Desktop / Tablet) */}
                            <div className="hidden lg:inline-flex h-8 items-center rounded-[5px] border border-line bg-surface-raised p-0.5 shadow-2xs text-label font-bold">
                                <span className="px-2 text-fg-subtle font-semibold">Strikes</span>
                                {[10, 20, 30, null].map((val) => {
                                    const active = strikesAroundAtm === val;
                                    const label = val ? `±${val}` : "All";
                                    return (
                                        <button
                                            key={label}
                                            type="button"
                                            onClick={() => handleStrikesAroundAtmChange(val)}
                                            className={`h-full rounded-[5px] px-2 transition-colors cursor-pointer ${
                                                active
                                                    ? "bg-emerald-600 text-white shadow-2xs"
                                                    : "text-fg-muted hover:text-fg hover:bg-surface-hover"
                                            }`}
                                        >
                                            {label}
                                        </button>
                                    );
                                })}
                            </div>

                        {/* Right side controls: Live, Day Trader, Download, Settings, Refresh —
                            same flex-wrap row as the symbol/expiry controls (ml-auto pushes this
                            group to the right while staying on one line whenever there's room;
                            previously its own stacked row below, per 2026-12-13 request). */}
                        <div className="flex items-center gap-1.5 sm:gap-2 ml-auto">
                            {/* Live / Historical toggle (stockmojo.in parity) — Historical
                                swaps the table below for Simulator's real stored-data replay
                                of this symbol; indices/stocks only, not crypto. */}
                            {!isCrypto && (
                                <div className="inline-flex h-8 items-center rounded-[5px] border border-line bg-surface-raised p-0.5 text-label font-bold shadow-2xs">
                                    <button
                                        type="button"
                                        onClick={() => setViewMode("live")}
                                        className={`h-full rounded-[5px] px-2.5 transition-colors cursor-pointer ${
                                            viewMode === "live" ? "bg-emerald-600 text-white shadow-2xs" : "text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        Live
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setViewMode("historical")}
                                        className={`h-full rounded-[5px] px-2.5 transition-colors cursor-pointer inline-flex items-center gap-1 ${
                                            viewMode === "historical" ? "bg-emerald-600 text-white shadow-2xs" : "text-fg-muted hover:text-fg"
                                        }`}
                                        title={historicalAllowed ? undefined : "Pro feature — log in and upgrade to view"}
                                    >
                                        Historical
                                        {!historicalAllowed && (
                                            <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[0.5rem] font-black leading-none text-amber-700 dark:text-amber-300">
                                                PRO
                                            </span>
                                        )}
                                    </button>
                                </div>
                            )}

                            {/* Live Badge */}
                            {isLive && viewMode === "live" && (
                                <span className="hidden sm:inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-emerald-500/30 bg-emerald-500/10 px-2.5 text-label font-bold text-emerald-600 dark:text-emerald-400">
                                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                    {isCrypto ? "24/7 LIVE" : "LIVE"}
                                </span>
                            )}

                            {/* Day Trader AI Desk Button (11 Skills) — only shown to
                                users the admin has granted access to (or admins
                                themselves); the backend already 403s the API calls
                                either way, this just keeps the button from appearing
                                to people who can't use it. */}
                            {!isCrypto && canUseDayTrader && (
                                <button
                                    type="button"
                                    onClick={() => setDayTraderOpen(true)}
                                    className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-line bg-surface-raised hover:bg-surface-hover px-2.5 text-xs font-bold text-fg shadow-2xs transition-colors cursor-pointer"
                                    title="Open Day Trader AI Desk (11 Indian Market Skills)"
                                >
                                    <FiZap size={14} className="text-cyan-500 dark:text-cyan-400 animate-pulse" />
                                    <span className="rounded-full bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 px-1.5 py-0.5 text-micro font-black leading-none">
                                        11
                                    </span>
                                </button>
                            )}

                            {/* Export CSV Button — exports exactly what's on screen (current strike filter) */}
                            <button
                                type="button"
                                onClick={handleExportCsv}
                                disabled={!filteredRows.length}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-[5px] border border-line bg-surface-raised text-fg-muted hover:text-fg hover:bg-surface-hover shadow-2xs disabled:opacity-40 transition-colors cursor-pointer"
                                title="Download visible option chain as CSV"
                                aria-label="Download CSV"
                            >
                                <FiDownload size={15} />
                            </button>

                            {/* Settings Drawer Button */}
                            <button
                                type="button"
                                onClick={() => setSettingsOpen(true)}
                                className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-line bg-surface-raised px-2.5 text-xs font-bold text-fg-muted hover:text-fg hover:bg-surface-hover shadow-2xs transition-colors cursor-pointer"
                                title="Configure visible columns & layout"
                            >
                                <TbAdjustmentsHorizontal size={15} />
                                <span className="hidden sm:inline">Settings</span>
                            </button>

                            {/* Refresh Button — re-runs the live fetch in Live mode, or
                                re-fetches the same historical date/expiry in Historical mode. */}
                            <button
                                type="button"
                                onClick={viewMode === "historical" && historicalAllowed && !isCrypto ? () => setHistRefreshKey((k) => k + 1) : refresh}
                                disabled={tableLoading}
                                aria-label="Refresh option chain"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-[5px] border border-line bg-surface-raised text-fg-muted hover:text-fg hover:bg-surface-hover shadow-2xs disabled:opacity-50 transition-colors cursor-pointer"
                                title={viewMode === "historical" ? "Reload this historical snapshot" : lastUpdated ? `Last updated: ${new Date(lastUpdated).toLocaleTimeString()}` : "Refresh"}
                            >
                                <TbReload size={15} className={tableLoading ? "animate-spin text-emerald-600" : ""} />
                            </button>
                        </div>
                        </div>

                    {/* Bottom Strip: SPOT, FUT, PCR, VIX, MAX PAIN, EPM — plain
                        label + value + colored %-change, stockmojo-style
                        (2026-12-13 reference), not boxed chips. */}
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 border-t border-line text-xs font-mono tabular-nums">
                        {/* Spot Price */}
                        <div className="flex items-center gap-1.5 shrink-0">
                            <span className="font-sans text-fg-subtle font-bold">Spot</span>
                            <span className="font-extrabold text-fg">{fmtPrice(data?.spotPrice)}</span>
                            {spotChange != null && (
                                <span className={`font-bold ${spotIsUp ? "text-up" : spotIsDown ? "text-down" : "text-fg-muted"}`}>
                                    {formatPercent(spotChangePct)}
                                </span>
                            )}
                        </div>

                        {/* Future Price & Basis */}
                        {!isCrypto && data?.futurePrice != null && (
                            <div className="flex items-center gap-1.5 shrink-0 sm:border-l sm:border-line sm:pl-4">
                                <span className="font-sans text-fg-subtle font-bold">
                                    Fut {data.futureExpiry ? `(${formatExpiryLabel(data.futureExpiry)})` : ""}
                                </span>
                                <span className="font-extrabold text-fg">{fmtPrice(data.futurePrice)}</span>
                                {futureBasis && (
                                    <span className={`font-bold ${futureBasis.isPremium ? "text-up" : "text-down"}`}>
                                        {futureBasis.isPremium ? "+" : ""}
                                        {futureBasis.pct.toFixed(2)}%
                                    </span>
                                )}
                            </div>
                        )}

                        {/* PCR */}
                        <div className="flex items-center gap-1.5 shrink-0 sm:border-l sm:border-line sm:pl-4">
                            <span className="font-sans text-fg-subtle font-bold">PCR</span>
                            <span
                                className={`font-extrabold ${
                                    Number(displayPcr) >= 1.0
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : Number(displayPcr) <= 0.8
                                        ? "text-rose-600 dark:text-rose-400"
                                        : "text-amber-600 dark:text-amber-400"
                                }`}
                            >
                                {displayPcr}
                            </span>
                            {pcrChangePercent != null && Number.isFinite(pcrChangePercent) && (
                                <span
                                    className={`font-bold ${
                                        pcrChangePercent > 0
                                            ? "text-up"
                                            : pcrChangePercent < 0
                                            ? "text-down"
                                            : "text-fg-muted"
                                    }`}
                                    title="PCR day change vs previous day OI ratio"
                                >
                                    {formatPercent(pcrChangePercent)}
                                </span>
                            )}
                        </div>

                        {/* India VIX */}
                        {!isCrypto && data?.vix != null && (
                            <div className="flex items-center gap-1.5 shrink-0 sm:border-l sm:border-line sm:pl-4">
                                <span className="font-sans text-fg-subtle font-bold">VIX</span>
                                <span className="font-extrabold text-fg">{Number(data.vix).toFixed(2)}</span>
                                {data.vixChangePercent != null && (
                                    <span className={`font-bold ${data.vixChangePercent > 0 ? "text-up" : data.vixChangePercent < 0 ? "text-down" : "text-fg-muted"}`}>
                                        {formatPercent(data.vixChangePercent)}
                                    </span>
                                )}
                            </div>
                        )}

                        {/* Max Pain */}
                        {data?.maxPainStrike != null && (
                            <div className="flex items-center gap-1.5 shrink-0 sm:border-l sm:border-line sm:pl-4">
                                <span className="font-sans text-fg-subtle font-bold">Max Pain</span>
                                <span className="font-extrabold text-fg">{fmtStrike(data.maxPainStrike)}</span>
                            </div>
                        )}

                        {/* EPM — sentiment-skewed expected move */}
                        {epm && (
                            <div className="flex items-center gap-1.5 shrink-0 sm:border-l sm:border-line sm:pl-4" title="Expected move by expiry (IV-based ±1SD), skewed up/down by this chain's own PCR + OI-change sentiment. A derived indicator, not a forecast.">
                                <span
                                    className={`font-bold px-1.5 py-0.5 rounded-[5px] text-label ${
                                        epm.label === "Bullish"
                                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                            : epm.label === "Bearish"
                                            ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                                            : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                                    }`}
                                >
                                    {epm.label}
                                </span>
                                <span className="font-semibold text-fg-muted">
                                    {fmtStrike(Math.round(epm.lowerBound))}–{fmtStrike(Math.round(epm.upperBound))}
                                </span>
                            </div>
                        )}
                    </div>

                    {/* Dedicated Mobile Controls Row (View Switcher + Strikes) */}
                    <div className="md:hidden flex items-center gap-2 pt-1.5">
                        <div className="inline-flex h-8 items-center rounded-[5px] border border-line bg-surface-raised p-0.5 text-label font-bold">
                            {[10, 20, null].map((val) => {
                                const active = strikesAroundAtm === val;
                                const label = val ? `±${val}` : "All";
                                return (
                                    <button
                                        key={label}
                                        type="button"
                                        onClick={() => handleStrikesAroundAtmChange(val)}
                                        className={`h-full rounded-[5px] px-2 transition-colors cursor-pointer ${
                                            active ? "bg-emerald-600 text-white" : "text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        {label}
                                    </button>
                                );
                            })}
                        </div>

                        <div className="inline-flex h-8 items-center rounded-[5px] border border-line bg-surface-raised p-0.5 text-label font-bold">
                            <button
                                type="button"
                                onClick={() => setMobileView("all")}
                                className={`h-full rounded-[5px] px-2.5 transition-colors cursor-pointer ${
                                    mobileView === "all" ? "bg-emerald-600 text-white shadow-2xs" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                All
                            </button>
                            <button
                                type="button"
                                onClick={() => setMobileView("ce")}
                                className={`h-full rounded-[5px] px-2.5 transition-colors cursor-pointer ${
                                    mobileView === "ce" ? "bg-emerald-600 text-white shadow-2xs" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                Calls
                            </button>
                            <button
                                type="button"
                                onClick={() => setMobileView("pe")}
                                className={`h-full rounded-[5px] px-2.5 transition-colors cursor-pointer ${
                                    mobileView === "pe" ? "bg-rose-600 text-white shadow-2xs" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                Puts
                            </button>
                        </div>
                    </div>
                </div>

                {/* HISTORICAL MODE gate — Pro-only, same chain table/columns as
                    Live underneath (see the `data` swap above), just a login or
                    upgrade prompt in place of it when not allowed. Nothing
                    different-looking is shown once allowed — same table. */}
                {viewMode === "historical" && !isCrypto && !historicalAllowed ? (
                    <div className="rounded-[5px] border border-line bg-surface shadow-xs flex-1 flex flex-col items-center justify-center gap-3 py-20 text-center px-4">
                        {!user ? (
                            <>
                                <p className="text-sm font-bold text-fg">Log in to view historical option chain data</p>
                                <p className="text-xs text-fg-subtle max-w-sm">
                                    Historical option chain — past trading days, same table you see live — is a Pro feature. Log in first, then upgrade if you're not on Pro yet.
                                </p>
                                <button
                                    type="button"
                                    onClick={() => navigate("/login")}
                                    className="rounded-[5px] bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 text-xs font-bold shadow-xs transition cursor-pointer"
                                >
                                    Log in
                                </button>
                            </>
                        ) : (
                            <>
                                <p className="text-sm font-bold text-fg">Historical option chain is a Pro feature</p>
                                <p className="text-xs text-fg-subtle max-w-sm">
                                    Upgrade to Pro to view this symbol's option chain for any past trading day, in the same table you see live.
                                </p>
                                <button
                                    type="button"
                                    onClick={() => navigate("/pricing")}
                                    className="rounded-[5px] bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 text-xs font-bold shadow-xs transition cursor-pointer"
                                >
                                    Upgrade to Pro
                                </button>
                            </>
                        )}
                    </div>
                ) : (
                    <>
                {/* Error Banner */}
                {(error || (viewMode === "historical" && histError)) && (
                    <div className="rounded-[5px] border border-rose-300 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400 shadow-2xs">
                        {viewMode === "historical" ? histError : error}
                    </div>
                )}

                {/* OPTION CHAIN DATA TABLE */}
                <div className="oc-table-wrap rounded-[5px] border border-line bg-surface shadow-xs overflow-hidden flex-1 flex flex-col relative">
                    <style>{`
                        .oc-table-wrap tbody tr td {
                            transition: background-color 110ms ease;
                        }
                        .oc-table-wrap tbody tr:not(.oc-atm-row):hover td {
                            background-color: var(--bs-surface-hover) !important;
                        }
                        .oc-table-wrap tbody tr.oc-atm-row:hover td {
                            background-color: rgba(16, 185, 129, 0.16) !important;
                        }
                        /* Full row/column grid of thin hairlines — every cell gets a
                           1px divider on all 4 sides, on top of whatever heavier
                           border-r/border-y-2 a cell already sets for group
                           boundaries (ATM highlight, CE/PE block edges, etc.), which
                           still render as the visibly thicker lines they're meant to
                           be. Blended toward --bs-fg (darker/sharper than the plain
                           theme line color, which is quite faint in dark/ocean) so the
                           grid itself stays clearly visible rather than nearly flat. */
                        .oc-table-wrap table th,
                        .oc-table-wrap table td {
                            border: 1px solid color-mix(in srgb, var(--bs-line) 35%, var(--bs-fg) 25%);
                        }
                    `}</style>
                    <div className="overflow-auto flex-1 select-text scroll-smooth" ref={tableContainerRef}>
                        <table className="w-full border-separate border-spacing-0 text-xs" style={{ minWidth: `${tableMinWidth}px` }}>
                            {/* Super Header & Column Headers */}
                            <thead className="sticky top-0 z-30 bg-surface shadow-xs text-xs">
                                {/* Super Header Row: EPM | CALLS (CE) | STRIKE | PUTS (PE) | EPM */}
                                <tr className="border-b border-line font-bold">
                                    {/* EPM (Expected Premium Move) — its own column outside the
                                        green/red CALLS/PUTS bands, rowSpan across both header
                                        rows since it has no per-metric sub-columns (matches the
                                        2026-11-10 reference screenshot's layout). */}
                                    {columns.epm && (mobileView === "all" || mobileView === "ce") && (
                                        <th rowSpan={2} className="px-2.5 py-2 text-center bg-surface-raised border-r border-line w-14 text-label font-bold text-fg-muted uppercase tracking-wider" title="Expected Premium Move — see column header tooltip in the sub-row for the full explanation">
                                            EPM
                                        </th>
                                    )}
                                    {(mobileView === "all" || mobileView === "ce") && (
                                        <th
                                            colSpan={
                                                (columns.buildup ? 1 : 0) +
                                                (columns.theta ? 1 : 0) +
                                                (columns.vega ? 1 : 0) +
                                                (columns.gamma ? 1 : 0) +
                                                (columns.callDelta ? 1 : 0) +
                                                (columns.volume ? 1 : 0) +
                                                (columns.buyersSellers ? 1 : 0) +
                                                (columns.oiChange ? 1 : 0) +
                                                (columns.oi ? 1 : 0) +
                                                1 // LTP
                                            }
                                            className="bg-emerald-500/10 border-t-2 border-t-emerald-500/70 text-emerald-700 dark:text-emerald-400 text-center py-2 text-label font-extrabold tracking-wider border-r border-line"
                                        >
                                            CALLS (CE)
                                        </th>
                                    )}

                                    <th
                                        ref={strikeHeaderRef}
                                        className={`bg-surface-raised text-fg text-center py-2 text-label font-extrabold tracking-wider border-r border-line w-[88px] sm:w-28 cursor-pointer select-none hover:bg-surface-hover transition-colors ${
                                            mobileView === "ce" ? "sticky right-0 z-20" : mobileView === "pe" ? "sticky left-0 z-20" : ""
                                        }`}
                                        onClick={() => setStrikeSort((s) => (s === "asc" ? "desc" : "asc"))}
                                        title="Click to toggle strike sorting"
                                    >
                                        <div className="flex items-center justify-center gap-1">
                                            <span className="text-micro text-fg-subtle">{strikeSort === "asc" ? "↑" : "↓"}</span>
                                        </div>
                                    </th>

                                    {columns.iv && (
                                        <th
                                            rowSpan={2}
                                            className="px-1.5 py-2 text-center bg-surface-raised border-r border-line w-12 text-label font-extrabold text-fg-muted uppercase tracking-wider"
                                            title="Shared implied volatility (OTM side; averaged at ATM). Hover a cell for CE & PE IV."
                                        >
                                            IV
                                        </th>
                                    )}

                                    {(mobileView === "all" || mobileView === "pe") && (
                                        <th
                                            colSpan={
                                                1 + // LTP
                                                (columns.oi ? 1 : 0) +
                                                (columns.oiChange ? 1 : 0) +
                                                (columns.volume ? 1 : 0) +
                                                (columns.buyersSellers ? 1 : 0) +
                                                (columns.putDelta ? 1 : 0) +
                                                (columns.gamma ? 1 : 0) +
                                                (columns.vega ? 1 : 0) +
                                                (columns.theta ? 1 : 0) +
                                                (columns.buildup ? 1 : 0)
                                            }
                                            className="bg-rose-500/10 border-t-2 border-t-rose-500/70 text-rose-700 dark:text-rose-400 text-center py-2 text-label font-extrabold tracking-wider"
                                        >
                                            PUTS (PE)
                                        </th>
                                    )}
                                    {columns.epm && (mobileView === "all" || mobileView === "pe") && (
                                        <th rowSpan={2} className="px-2.5 py-2 text-center bg-surface-raised border-l border-line w-14 text-label font-bold text-fg-muted uppercase tracking-wider" title="Expected Premium Move — see column header tooltip in the sub-row for the full explanation">
                                            EPM
                                        </th>
                                    )}
                                </tr>

                                {/* Sub Header Row: Specific Column Titles */}
                                <tr className="border-b border-line bg-surface-muted text-label font-bold text-fg-muted uppercase tracking-wider whitespace-nowrap">
                                    {/* CE Side Columns */}
                                    {(mobileView === "all" || mobileView === "ce") && (
                                        <>
                                            {columns.buildup && <th className="px-1.5 py-1.5 text-center w-14">Buildup</th>}
                                            {columns.theta && <th className="px-1.5 py-1.5 text-center w-12">Theta</th>}
                                            {columns.vega && <th className="px-1.5 py-1.5 text-center w-12">Vega</th>}
                                            {columns.gamma && <th className="px-1.5 py-1.5 text-center w-12">Gamma</th>}
                                            {columns.callDelta && <th className="px-1.5 py-1.5 text-center w-12">CallΔ</th>}
                                            {columns.volume && <th className="px-1.5 py-1.5 text-right w-16">Vol</th>}
                                            {columns.buyersSellers && <th className="px-1.5 py-1.5 text-right min-w-[96px]">Buy / Sell Qty</th>}
                                            {columns.oiChange && <th className="px-1.5 py-1.5 text-right w-16">OI Chg%</th>}
                                            {columns.oi && <th className="px-1.5 py-1.5 text-right min-w-[88px]">OI</th>}
                                            <th className="px-1.5 sm:px-2 py-1.5 text-right text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 min-w-[110px] sm:min-w-[122px] border-r border-line">
                                                LTP
                                            </th>
                                        </>
                                    )}

                                    {/* Strike Center Column */}
                                    <th
                                        className={`px-2.5 py-2 text-center bg-surface-raised border-r border-line font-black text-fg ${
                                            mobileView === "ce" ? "sticky right-0 z-20" : mobileView === "pe" ? "sticky left-0 z-20" : ""
                                        }`}
                                    >
                                        Strike
                                    </th>

                                    {/* PE Side Columns */}
                                    {(mobileView === "all" || mobileView === "pe") && (
                                        <>
                                            <th className="px-1.5 sm:px-2 py-1.5 text-left text-rose-700 dark:text-rose-400 bg-rose-500/10 min-w-[110px] sm:min-w-[122px] border-r border-line">
                                                LTP
                                            </th>
                                            {columns.oi && <th className="px-1.5 py-1.5 text-left min-w-[88px]">OI</th>}
                                            {columns.oiChange && <th className="px-1.5 py-1.5 text-left w-16">OI Chg%</th>}
                                            {columns.buyersSellers && <th className="px-1.5 py-1.5 text-left min-w-[96px]">Buy / Sell Qty</th>}
                                            {columns.volume && <th className="px-1.5 py-1.5 text-left w-16">Vol</th>}
                                            {columns.putDelta && <th className="px-1.5 py-1.5 text-center w-12">PutΔ</th>}
                                            {columns.gamma && <th className="px-1.5 py-1.5 text-center w-12">Gamma</th>}
                                            {columns.vega && <th className="px-1.5 py-1.5 text-center w-12">Vega</th>}
                                            {columns.theta && <th className="px-1.5 py-1.5 text-center w-12">Theta</th>}
                                            {columns.buildup && <th className="px-1.5 py-1.5 text-center w-14">Buildup</th>}
                                        </>
                                    )}
                                </tr>

                                {/* Sticky top summary rows (StockMojo parity): ITM Total, ATM, OTM Total, Total */}
                                {summaryRows.map((s) => {
                                    const isTotalRow = s.key === "total";
                                    const isAtmSummary = s.key === "atm";
                                    const fmtChgPct = (pct) => {
                                        if (pct == null || !Number.isFinite(pct)) return "-";
                                        const sign = pct > 0 ? "+" : "";
                                        const abs = Math.abs(pct);
                                        if (abs > 0 && abs < 1) return `${sign}${pct.toFixed(2)}%`;
                                        if (abs >= 1 && abs < 10) return `${sign}${pct.toFixed(1)}%`;
                                        return `${sign}${Math.round(pct)}%`;
                                    };
                                    const pctClass = (pct) =>
                                        pct > 0 ? "text-up" : pct < 0 ? "text-down" : "text-fg-muted";
                                    const cellBg = isTotalRow
                                        ? "bg-surface-muted border-b-2 border-line"
                                        : "bg-surface-raised border-b border-line";
                                    return (
                                        <tr
                                            key={s.key}
                                            className={`font-mono tabular-nums text-[0.6875rem] ${
                                                isTotalRow ? "font-bold" : "font-semibold"
                                            }`}
                                        >
                                            {columns.epm && (mobileView === "all" || mobileView === "ce") && (
                                                <td className={`px-1.5 py-1 text-center text-fg-subtle font-normal ${cellBg}`}>-</td>
                                            )}
                                            {(mobileView === "all" || mobileView === "ce") && (
                                                <>
                                                    {columns.buildup && <td className={`px-1.5 py-1 text-center text-fg-subtle font-normal ${cellBg}`}>-</td>}
                                                    {columns.theta && <td className={`px-1.5 py-1 text-center text-fg-subtle font-normal ${cellBg}`}>-</td>}
                                                    {columns.vega && <td className={`px-1.5 py-1 text-center text-fg-subtle font-normal ${cellBg}`}>-</td>}
                                                    {columns.gamma && <td className={`px-1.5 py-1 text-center text-fg-subtle font-normal ${cellBg}`}>-</td>}
                                                    {columns.callDelta && <td className={`px-1.5 py-1 text-center text-fg-subtle font-normal ${cellBg}`}>-</td>}
                                                    {columns.volume && (
                                                        <td className={`px-1.5 py-1 text-right text-fg whitespace-nowrap ${cellBg}`}>{fmtQty(s.ceVol)}</td>
                                                    )}
                                                    {columns.buyersSellers && <td className={`px-1.5 py-1 text-right text-fg-subtle font-normal ${cellBg}`}>-</td>}
                                                    {columns.oiChange && (
                                                        <td
                                                            className={`px-1.5 py-1 text-right whitespace-nowrap ${pctClass(s.ceOiChgPct)} ${cellBg}`}
                                                            title={`Call OI Chg: ${s.ceOiChg > 0 ? "+" : ""}${fmtQty(s.ceOiChg)}`}
                                                        >
                                                            {fmtChgPct(s.ceOiChgPct)}
                                                        </td>
                                                    )}
                                                    {columns.oi && (
                                                        <td className={`px-1.5 py-1 text-right text-emerald-600 dark:text-emerald-400 whitespace-nowrap ${cellBg}`}>
                                                            {fmtQty(s.ceOi)}
                                                        </td>
                                                    )}
                                                    <td className={`px-1.5 py-1 text-right border-r border-line text-fg-subtle font-normal ${cellBg}`}>-</td>
                                                </>
                                            )}

                                            <td
                                                className={`px-1.5 py-1 text-center border-r border-line whitespace-nowrap ${cellBg} ${
                                                    mobileView === "ce" ? "sticky right-0 z-20" : mobileView === "pe" ? "sticky left-0 z-20" : ""
                                                }`}
                                            >
                                                <span
                                                    className={`inline-block rounded-[4px] border border-line px-1.5 py-0.5 text-[0.625rem] font-sans leading-none ${
                                                        isTotalRow
                                                            ? "bg-surface font-extrabold text-fg"
                                                            : isAtmSummary
                                                            ? "bg-gray-500/20 font-bold text-fg"
                                                            : "bg-surface font-semibold text-fg-muted"
                                                    }`}
                                                >
                                                    {s.label}
                                                </span>
                                            </td>

                                            {columns.iv && (
                                                <td className={`px-1.5 py-1 text-center border-r border-line text-fg-muted whitespace-nowrap ${cellBg}`}>
                                                    {isAtmSummary && s.sharedIv != null ? s.sharedIv.toFixed(1) : "-"}
                                                </td>
                                            )}

                                            {(mobileView === "all" || mobileView === "pe") && (
                                                <>
                                                    <td className={`px-1.5 py-1 text-left border-r border-line text-fg-subtle font-normal ${cellBg}`}>-</td>
                                                    {columns.oi && (
                                                        <td className={`px-1.5 py-1 text-left text-rose-600 dark:text-rose-400 whitespace-nowrap ${cellBg}`}>
                                                            {fmtQty(s.peOi)}
                                                        </td>
                                                    )}
                                                    {columns.oiChange && (
                                                        <td
                                                            className={`px-1.5 py-1 text-left whitespace-nowrap ${pctClass(s.peOiChgPct)} ${cellBg}`}
                                                            title={`Put OI Chg: ${s.peOiChg > 0 ? "+" : ""}${fmtQty(s.peOiChg)}`}
                                                        >
                                                            {fmtChgPct(s.peOiChgPct)}
                                                        </td>
                                                    )}
                                                    {columns.buyersSellers && <td className={`px-1.5 py-1 text-left text-fg-subtle font-normal ${cellBg}`}>-</td>}
                                                    {columns.volume && (
                                                        <td className={`px-1.5 py-1 text-left text-fg whitespace-nowrap ${cellBg}`}>{fmtQty(s.peVol)}</td>
                                                    )}
                                                    {columns.putDelta && <td className={`px-1.5 py-1 text-center text-fg-subtle font-normal ${cellBg}`}>-</td>}
                                                    {columns.gamma && <td className={`px-1.5 py-1 text-center text-fg-subtle font-normal ${cellBg}`}>-</td>}
                                                    {columns.vega && <td className={`px-1.5 py-1 text-center text-fg-subtle font-normal ${cellBg}`}>-</td>}
                                                    {columns.theta && <td className={`px-1.5 py-1 text-center text-fg-subtle font-normal ${cellBg}`}>-</td>}
                                                    {columns.buildup && <td className={`px-1.5 py-1 text-center text-fg-subtle font-normal ${cellBg}`}>-</td>}
                                                </>
                                            )}
                                            {columns.epm && (mobileView === "all" || mobileView === "pe") && (
                                                <td className={`px-1.5 py-1 text-center text-fg-subtle font-normal ${cellBg}`}>-</td>
                                            )}
                                        </tr>
                                    );
                                })}
                            </thead>

                            {/* Table Body */}
                            <tbody className="text-xs font-mono tabular-nums [&_td]:border-b [&_td]:border-line">
                                {tableLoading && !data && (
                                    <tr>
                                        <td colSpan={25} className="py-20 text-center text-fg-subtle font-semibold font-sans">
                                            <div className="flex flex-col items-center justify-center gap-2">
                                                <TbReload className="animate-spin text-emerald-600" size={24} />
                                                <span>Loading option chain data…</span>
                                            </div>
                                        </td>
                                    </tr>
                                )}

                                {!tableLoading && data && filteredRows.length === 0 && (
                                    <tr>
                                        <td colSpan={25} className="py-20 text-center text-fg-subtle font-semibold font-sans">
                                            No option contracts found for this expiry.
                                        </td>
                                    </tr>
                                )}

                                {filteredRows.map((row) => {
                                    const strike = row.strike;
                                    const isAtm = strike === effectiveAtmStrike;
                                    const isMaxPain = data?.maxPainStrike != null && strike === data.maxPainStrike;
                                    const isEpmLower = epmBoundStrikes.lower === strike;
                                    const isEpmUpper = epmBoundStrikes.upper === strike;
                                    const spot = data?.spotPrice || 0;

                                    // ITM definition: Calls are ITM when strike < spot; Puts are ITM when strike > spot
                                    const ceItm = spot > 0 && strike < spot;
                                    const peItm = spot > 0 && strike > spot;

                                    // ATM offset
                                    const atmOffset = effectiveAtmStrike != null ? strike - effectiveAtmStrike : 0;
                                    const atmPct = effectiveAtmStrike ? ((atmOffset / effectiveAtmStrike) * 100).toFixed(1) : 0;

                                    // Top-3 ranks (green/red gradient + visible #1/#2/#3 badge) for
                                    // both Volume and OI Change% — same StockMojo-style treatment.
                                    const ceVolRank = ceVolRankMap.get(strike) || 0;
                                    const peVolRank = peVolRankMap.get(strike) || 0;
                                    const ceOiChgRank = ceOiChgRankMap.get(strike) || 0;
                                    const peOiChgRank = peOiChgRankMap.get(strike) || 0;
                                    const greenRankClass = (rank, isItm) =>
                                        rank === 1
                                            ? "bg-emerald-600/35 dark:bg-emerald-500/40 text-emerald-950 dark:text-emerald-50 font-black ring-1 ring-inset ring-emerald-500/55"
                                            : rank === 2
                                            ? "bg-emerald-500/22 dark:bg-emerald-500/25 text-emerald-900 dark:text-emerald-200 font-bold"
                                            : rank === 3
                                            ? "bg-emerald-500/12 dark:bg-emerald-500/14 text-emerald-800 dark:text-emerald-300 font-bold"
                                            : isItm
                                            ? "font-bold text-fg-muted bg-amber-500/[0.045] dark:bg-amber-400/[0.06]"
                                            : "font-bold text-fg-muted";
                                    const redRankClass = (rank, isItm) =>
                                        rank === 1
                                            ? "bg-rose-600/35 dark:bg-rose-500/40 text-rose-950 dark:text-rose-50 font-black ring-1 ring-inset ring-rose-500/55"
                                            : rank === 2
                                            ? "bg-rose-500/22 dark:bg-rose-500/25 text-rose-900 dark:text-rose-200 font-bold"
                                            : rank === 3
                                            ? "bg-rose-500/12 dark:bg-rose-500/14 text-rose-800 dark:text-rose-300 font-bold"
                                            : isItm
                                            ? "font-bold text-fg-muted bg-amber-500/[0.045] dark:bg-amber-400/[0.06]"
                                            : "font-bold text-fg-muted";
                                    const ceVolShade = greenRankClass(ceVolRank, ceItm);
                                    const peVolShade = redRankClass(peVolRank, peItm);
                                    const isTopCeOiChg = ceOiChgRank === 1;
                                    const isTopPeOiChg = peOiChgRank === 1;
                                    const sharedIv = getSharedIv(row, effectiveAtmStrike);
                                    const ceStaleReason = !isCrypto ? getStaleLtpReason(row.ce, strike, "CE", spot) : null;
                                    const peStaleReason = !isCrypto ? getStaleLtpReason(row.pe, strike, "PE", spot) : null;

                                    return (
                                        <tr
                                            key={strike}
                                            id={`oc-strike-${strike}`}
                                            ref={isAtm ? atmRowRef : null}
                                            className={`group ${
                                                isAtm
                                                    ? "oc-atm-row bg-gray-400/25 dark:bg-gray-400/20 font-semibold border-y-2 border-gray-400/75 dark:border-gray-500/70"
                                                    : isEpmLower || isEpmUpper
                                                    ? "border-y border-dashed border-purple-400/70 dark:border-purple-500/60"
                                                    : ""
                                            }`}
                                        >
                                            {columns.epm && (mobileView === "all" || mobileView === "ce") && (
                                                <td className="px-2.5 py-2 text-center font-bold text-fg-muted whitespace-nowrap">
                                                    {contractEpm(row.ce?.iv) ?? "-"}
                                                </td>
                                            )}
                                            {/* CALLS (CE) SIDE */}
                                            {(mobileView === "all" || mobileView === "ce") && (
                                                <>
                                                    {columns.buildup && (
                                                        <td className={`px-2.5 py-2 text-center whitespace-nowrap ${ceItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""}`}>
                                                            <BuildupBadge code={row.ce?.buildup} />
                                                        </td>
                                                    )}
                                                    {columns.theta && (
                                                        <td
                                                            className={`px-2.5 py-2 text-center font-bold text-fg-muted whitespace-nowrap ${
                                                                ceItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""
                                                            }`}
                                                        >
                                                            {row.ce?.theta != null ? Number(row.ce.theta).toFixed(1) : "-"}
                                                        </td>
                                                    )}
                                                    {columns.vega && (
                                                        <td
                                                            className={`px-2.5 py-2 text-center font-bold text-fg-muted whitespace-nowrap ${
                                                                ceItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""
                                                            }`}
                                                        >
                                                            {row.ce?.vega != null ? Number(row.ce.vega).toFixed(1) : "-"}
                                                        </td>
                                                    )}
                                                    {columns.gamma && (
                                                        <td
                                                            className={`px-2.5 py-2 text-center font-bold text-fg-muted whitespace-nowrap ${
                                                                ceItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""
                                                            }`}
                                                        >
                                                            {row.ce?.gamma != null ? Number(row.ce.gamma).toFixed(3) : "-"}
                                                        </td>
                                                    )}
                                                    {columns.callDelta && (
                                                        <td
                                                            className={`px-2.5 py-2 text-center font-bold whitespace-nowrap ${
                                                                row.ce?.delta > 0 ? "text-up" : "text-fg-muted"
                                                            } ${ceItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""}`}
                                                        >
                                                            {row.ce?.delta != null ? Number(row.ce.delta).toFixed(2) : "-"}
                                                        </td>
                                                    )}
                                                    {columns.volume && (
                                                        <td
                                                            className={`relative px-2.5 py-2 whitespace-nowrap ${ceVolRank ? "group/vol cursor-default" : ""} ${ceVolShade}`}
                                                        >
                                                            <div className="flex items-center justify-end gap-1">
                                                                <RankBadge rank={ceVolRank} side="ce" />
                                                                <span>{row.ce?.volume != null ? fmtQty(row.ce.volume) : "-"}</span>
                                                            </div>
                                                            {ceVolRank > 0 && (
                                                                <span className="pointer-events-none absolute left-1/2 bottom-full z-30 mb-1 -translate-x-1/2 whitespace-nowrap rounded bg-black px-2 py-1 text-xs font-semibold text-white opacity-0 shadow-lg transition-opacity group-hover/vol:opacity-100">
                                                                    #{ceVolRank} Highest Call Volume
                                                                </span>
                                                            )}
                                                        </td>
                                                    )}
                                                    {columns.buyersSellers && (
                                                        <td
                                                            className={`px-2.5 py-2 text-right text-micro leading-none whitespace-nowrap ${
                                                                ceItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""
                                                            }`}
                                                            title="Pending quantity at best bid (buyers) / best ask (sellers) — real exchange data, not a headcount"
                                                        >
                                                            {row.ce?.buyQty != null || row.ce?.sellQty != null ? (
                                                                <>
                                                                    <span className="text-up">{row.ce?.buyQty != null ? fmtQty(row.ce.buyQty) : "-"}</span>
                                                                    {" / "}
                                                                    <span className="text-down">{row.ce?.sellQty != null ? fmtQty(row.ce.sellQty) : "-"}</span>
                                                                </>
                                                            ) : (
                                                                <span className="text-fg-subtle">-</span>
                                                            )}
                                                        </td>
                                                    )}
                                                    {columns.oiChange && (
                                                        <td
                                                            className={`relative px-1.5 sm:px-2 py-1 text-right font-bold whitespace-nowrap ${
                                                                isTopCeOiChg
                                                                    ? "group/oichg cursor-default bg-emerald-600/35 dark:bg-emerald-500/40 text-emerald-950 dark:text-emerald-50 ring-1 ring-inset ring-emerald-500/55"
                                                                    : row.ce?.oiChangePercent > 0
                                                                    ? "text-up"
                                                                    : row.ce?.oiChangePercent < 0
                                                                    ? "text-down"
                                                                    : "text-fg-muted"
                                                            }`}
                                                        >
                                                            {row.ce?.oiChangePercent != null
                                                                ? `${row.ce.oiChangePercent > 0 ? "+" : ""}${Math.round(row.ce.oiChangePercent)}%`
                                                                : "-"}
                                                            {isTopCeOiChg && (
                                                                <span className="pointer-events-none absolute left-1/2 bottom-full z-30 mb-1 -translate-x-1/2 whitespace-nowrap rounded bg-black px-2 py-1 text-xs font-semibold text-white opacity-0 shadow-lg transition-opacity group-hover/oichg:opacity-100">
                                                                    Highest Call OI Chg% — {row.ce.oiChange > 0 ? "+" : ""}
                                                                    {fmtQty(row.ce.oiChange)} contracts
                                                                </span>
                                                            )}
                                                        </td>
                                                    )}
                                                    {columns.oi && (
                                                        <td
                                                            className={`p-0 whitespace-nowrap ${
                                                                ceItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""
                                                            }`}
                                                        >
                                                            {columns.oiBars ? (
                                                                <OiBar
                                                                    value={row.ce?.oi}
                                                                    max={maxCeOi}
                                                                    side="ce"
                                                                    format={fmtQty}
                                                                />
                                                            ) : (
                                                                <div className="px-2.5 py-2 text-right font-bold">
                                                                    {fmtQty(row.ce?.oi)}
                                                                </div>
                                                            )}
                                                        </td>
                                                    )}

                                                    {/* CE LTP with day % change & dark/white Chart icon */}
                                                    <td
                                                        className={`relative px-1.5 sm:px-2 py-1 text-right font-bold border-r border-line whitespace-nowrap ${
                                                            ceItm ? "bg-amber-500/[0.08] dark:bg-amber-400/[0.09]" : "bg-emerald-500/[0.04]"
                                                        }`}
                                                    >
                                                        <div className="flex items-center justify-end gap-1.5">
                                                            {/* Chart action icon — dark high-contrast badge with bright white icon */}
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setChartTarget({
                                                                        symbol,
                                                                        strike,
                                                                        expiry: data?.selectedExpiry,
                                                                        right: "CE",
                                                                        ceBuildup: row.ce?.buildup,
                                                                        peBuildup: row.pe?.buildup,
                                                                    });
                                                                }}
                                                                className="h-[18px] w-[18px] rounded-[4px] shrink-0 flex items-center justify-center bg-slate-900 text-white border border-slate-600 hover:bg-emerald-600 dark:bg-slate-950 dark:text-white dark:border-white/35 dark:hover:bg-emerald-500 shadow-xs transition-colors cursor-pointer"
                                                                title="Open Contract Chart"
                                                                aria-label={`Chart ${strike} CE`}
                                                            >
                                                                <FiBarChart2 size={11} strokeWidth={2.5} />
                                                            </button>
                                                            <span className="inline-flex items-center gap-1 tabular-nums">
                                                                {ceStaleReason && (
                                                                    <span
                                                                        className="inline-flex items-center text-amber-500 dark:text-amber-400 shrink-0 cursor-help"
                                                                        title={ceStaleReason}
                                                                        aria-label={ceStaleReason}
                                                                    >
                                                                        <FiAlertTriangle size={12} />
                                                                    </span>
                                                                )}
                                                                <span className="text-fg font-bold">{fmtPrice(row.ce?.ltp)}</span>
                                                                {row.ce?.changePercent != null && (
                                                                    <span
                                                                        className={`text-[0.625rem] font-semibold ${
                                                                            row.ce.changePercent > 0
                                                                                ? "text-up"
                                                                                : row.ce.changePercent < 0
                                                                                ? "text-down"
                                                                                : "text-fg-subtle"
                                                                        }`}
                                                                    >
                                                                        {row.ce.changePercent > 0 ? "+" : ""}
                                                                        {Math.round(row.ce.changePercent)}%
                                                                    </span>
                                                                )}
                                                            </span>
                                                        </div>
                                                    </td>
                                                </>
                                            )}

                                            {/* STRIKE CENTER COLUMN */}
                                            <td
                                                className={`px-2.5 py-2 text-center font-black border-r border-line whitespace-nowrap ${
                                                    isAtm
                                                        ? "bg-gray-400/30 dark:bg-gray-400/25"
                                                        : isMaxPain
                                                        ? "bg-blue-500/10 dark:bg-blue-500/15"
                                                        : "bg-surface-raised/85"
                                                } ${
                                                    mobileView === "ce" ? "sticky right-0 z-10" : mobileView === "pe" ? "sticky left-0 z-10" : ""
                                                }`}
                                            >
                                                <div className="flex flex-col items-center">
                                                    <div className="flex items-center gap-1">
                                                        <span className="text-xs sm:text-[0.8125rem] font-semibold text-fg">{fmtStrike(strike)}</span>
                                                        {isAtm && (
                                                            <span className="rounded bg-gray-500/30 px-1.5 py-0.5 text-[0.5625rem] font-black text-gray-700 dark:text-gray-200 leading-none">
                                                                ATM
                                                            </span>
                                                        )}
                                                        {isMaxPain && (
                                                            <span className="rounded bg-blue-500/20 px-1.5 py-0.5 text-[0.5625rem] font-black leading-[1.05] text-blue-700 dark:text-blue-300" title="Max Pain strike">
                                                                Max<br />Pain
                                                            </span>
                                                        )}
                                                    </div>
                                                    {columns.showAtmDistance && !isAtm && (
                                                        <span className="text-micro font-mono text-fg-subtle mt-0.5">
                                                            {atmOffset > 0 ? `+${atmOffset}` : atmOffset} ({atmPct}%)
                                                        </span>
                                                    )}
                                                </div>
                                            </td>

                                            {/* SHARED IV COLUMN (StockMojo parity — single column next to Strike) */}
                                            {columns.iv && (
                                                <td
                                                    className={`px-1.5 py-2 text-center font-bold border-r border-line whitespace-nowrap ${
                                                        isAtm
                                                            ? "bg-gray-400/20 dark:bg-gray-400/15 text-fg"
                                                            : "bg-surface text-fg-muted"
                                                    }`}
                                                    title={`CE IV: ${row.ce?.iv != null ? Number(row.ce.iv).toFixed(1) : "-"} · PE IV: ${row.pe?.iv != null ? Number(row.pe.iv).toFixed(1) : "-"}`}
                                                >
                                                    {sharedIv != null ? sharedIv.toFixed(1) : "-"}
                                                </td>
                                            )}

                                            {/* PUTS (PE) SIDE */}
                                            {(mobileView === "all" || mobileView === "pe") && (
                                                <>
                                                    {/* PE LTP with day % change & dark/white Chart icon */}
                                                    <td
                                                        className={`relative px-1.5 sm:px-2 py-1 text-left font-bold border-r border-line whitespace-nowrap ${
                                                            peItm ? "bg-amber-500/[0.08] dark:bg-amber-400/[0.09]" : "bg-rose-500/[0.04]"
                                                        }`}
                                                    >
                                                        <div className="flex items-center justify-between gap-1.5">
                                                            <span className="inline-flex items-center gap-1 tabular-nums">
                                                                {peStaleReason && (
                                                                    <span
                                                                        className="inline-flex items-center text-amber-500 dark:text-amber-400 shrink-0 cursor-help"
                                                                        title={peStaleReason}
                                                                        aria-label={peStaleReason}
                                                                    >
                                                                        <FiAlertTriangle size={12} />
                                                                    </span>
                                                                )}
                                                                <span className="text-fg font-bold">{fmtPrice(row.pe?.ltp)}</span>
                                                                {row.pe?.changePercent != null && (
                                                                    <span
                                                                        className={`text-[0.625rem] font-semibold ${
                                                                            row.pe.changePercent > 0
                                                                                ? "text-up"
                                                                                : row.pe.changePercent < 0
                                                                                ? "text-down"
                                                                                : "text-fg-subtle"
                                                                        }`}
                                                                    >
                                                                        {row.pe.changePercent > 0 ? "+" : ""}
                                                                        {Math.round(row.pe.changePercent)}%
                                                                    </span>
                                                                )}
                                                            </span>
                                                            {/* Chart action icon — dark high-contrast badge with bright white icon */}
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setChartTarget({
                                                                        symbol,
                                                                        strike,
                                                                        expiry: data?.selectedExpiry,
                                                                        right: "PE",
                                                                        ceBuildup: row.ce?.buildup,
                                                                        peBuildup: row.pe?.buildup,
                                                                    });
                                                                }}
                                                                className="h-[18px] w-[18px] rounded-[4px] shrink-0 flex items-center justify-center bg-slate-900 text-white border border-slate-600 hover:bg-rose-600 dark:bg-slate-950 dark:text-white dark:border-white/35 dark:hover:bg-rose-500 shadow-xs transition-colors cursor-pointer"
                                                                title="Open Contract Chart"
                                                                aria-label={`Chart ${strike} PE`}
                                                            >
                                                                <FiBarChart2 size={11} strokeWidth={2.5} />
                                                            </button>
                                                        </div>
                                                    </td>

                                                    {columns.oi && (
                                                        <td
                                                            className={`p-0 whitespace-nowrap ${
                                                                peItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""
                                                            }`}
                                                        >
                                                            {columns.oiBars ? (
                                                                <OiBar
                                                                    value={row.pe?.oi}
                                                                    max={maxPeOi}
                                                                    side="pe"
                                                                    format={fmtQty}
                                                                />
                                                            ) : (
                                                                <div className="px-2.5 py-2 text-left font-bold">
                                                                    {fmtQty(row.pe?.oi)}
                                                                </div>
                                                            )}
                                                        </td>
                                                    )}
                                                    {columns.oiChange && (
                                                        <td
                                                            className={`relative px-1.5 sm:px-2 py-1 text-left font-bold whitespace-nowrap ${
                                                                isTopPeOiChg
                                                                    ? "group/oichg cursor-default bg-rose-600/35 dark:bg-rose-500/40 text-rose-950 dark:text-rose-50 ring-1 ring-inset ring-rose-500/55"
                                                                    : row.pe?.oiChangePercent > 0
                                                                    ? "text-up"
                                                                    : row.pe?.oiChangePercent < 0
                                                                    ? "text-down"
                                                                    : "text-fg-muted"
                                                            }`}
                                                        >
                                                            {row.pe?.oiChangePercent != null
                                                                ? `${row.pe.oiChangePercent > 0 ? "+" : ""}${Math.round(row.pe.oiChangePercent)}%`
                                                                : "-"}
                                                            {isTopPeOiChg && (
                                                                <span className="pointer-events-none absolute left-1/2 bottom-full z-30 mb-1 -translate-x-1/2 whitespace-nowrap rounded bg-black px-2 py-1 text-xs font-semibold text-white opacity-0 shadow-lg transition-opacity group-hover/oichg:opacity-100">
                                                                    Highest Put OI Chg% — {row.pe.oiChange > 0 ? "+" : ""}
                                                                    {fmtQty(row.pe.oiChange)} contracts
                                                                </span>
                                                            )}
                                                        </td>
                                                    )}
                                                    {columns.buyersSellers && (
                                                        <td
                                                            className={`px-2.5 py-2 text-left text-micro leading-none whitespace-nowrap ${
                                                                peItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""
                                                            }`}
                                                            title="Pending quantity at best bid (buyers) / best ask (sellers) — real exchange data, not a headcount"
                                                        >
                                                            {row.pe?.buyQty != null || row.pe?.sellQty != null ? (
                                                                <>
                                                                    <span className="text-up">{row.pe?.buyQty != null ? fmtQty(row.pe.buyQty) : "-"}</span>
                                                                    {" / "}
                                                                    <span className="text-down">{row.pe?.sellQty != null ? fmtQty(row.pe.sellQty) : "-"}</span>
                                                                </>
                                                            ) : (
                                                                <span className="text-fg-subtle">-</span>
                                                            )}
                                                        </td>
                                                    )}
                                                    {columns.volume && (
                                                        <td
                                                            className={`relative px-2.5 py-2 whitespace-nowrap ${peVolRank ? "group/vol cursor-default" : ""} ${peVolShade}`}
                                                        >
                                                            <div className="flex items-center gap-1">
                                                                <RankBadge rank={peVolRank} side="pe" />
                                                                <span>{row.pe?.volume != null ? fmtQty(row.pe.volume) : "-"}</span>
                                                            </div>
                                                            {peVolRank > 0 && (
                                                                <span className="pointer-events-none absolute left-1/2 bottom-full z-30 mb-1 -translate-x-1/2 whitespace-nowrap rounded bg-black px-2 py-1 text-xs font-semibold text-white opacity-0 shadow-lg transition-opacity group-hover/vol:opacity-100">
                                                                    #{peVolRank} Highest Put Volume
                                                                </span>
                                                            )}
                                                        </td>
                                                    )}
                                                    {columns.putDelta && (
                                                        <td
                                                            className={`px-2.5 py-2 text-center font-bold whitespace-nowrap ${
                                                                row.pe?.delta < 0 ? "text-down" : "text-fg-muted"
                                                            } ${peItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""}`}
                                                        >
                                                            {row.pe?.delta != null ? Number(row.pe.delta).toFixed(2) : "-"}
                                                        </td>
                                                    )}
                                                    {columns.gamma && (
                                                        <td
                                                            className={`px-2.5 py-2 text-center font-bold text-fg-muted whitespace-nowrap ${
                                                                peItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""
                                                            }`}
                                                        >
                                                            {row.pe?.gamma != null ? Number(row.pe.gamma).toFixed(3) : "-"}
                                                        </td>
                                                    )}
                                                    {columns.vega && (
                                                        <td
                                                            className={`px-2.5 py-2 text-center font-bold text-fg-muted whitespace-nowrap ${
                                                                peItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""
                                                            }`}
                                                        >
                                                            {row.pe?.vega != null ? Number(row.pe.vega).toFixed(1) : "-"}
                                                        </td>
                                                    )}
                                                    {columns.theta && (
                                                        <td
                                                            className={`px-2.5 py-2 text-center font-bold text-fg-muted whitespace-nowrap ${
                                                                peItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""
                                                            }`}
                                                        >
                                                            {row.pe?.theta != null ? Number(row.pe.theta).toFixed(1) : "-"}
                                                        </td>
                                                    )}
                                                    {columns.buildup && (
                                                        <td className={`px-2.5 py-2 text-center whitespace-nowrap ${peItm ? "bg-amber-500/[0.045] dark:bg-amber-400/[0.06]" : ""}`}>
                                                            <BuildupBadge code={row.pe?.buildup} />
                                                        </td>
                                                    )}
                                                </>
                                            )}
                                            {columns.epm && (mobileView === "all" || mobileView === "pe") && (
                                                <td className="px-2.5 py-2 text-center font-bold text-fg-muted whitespace-nowrap">
                                                    {contractEpm(row.pe?.iv) ?? "-"}
                                                </td>
                                            )}
                                        </tr>
                                    );
                                })}
                            </tbody>

                            {/* Summary / Totals Row */}
                            {totals && (
                                <tfoot className="sticky bottom-0 z-10 bg-surface-raised font-bold border-t-2 border-line text-xs font-mono tabular-nums">
                                    <tr className="py-2">
                                        {columns.epm && (mobileView === "all" || mobileView === "ce") && (
                                            <td className="px-2 py-2 text-center text-fg-subtle">-</td>
                                        )}
                                        {(mobileView === "all" || mobileView === "ce") && (
                                            <>
                                                {columns.buildup && <td className="px-2 py-2 text-center text-fg-subtle">-</td>}
                                                {columns.theta && <td className="px-2 py-2 text-center text-fg-subtle">-</td>}
                                                {columns.vega && <td className="px-2 py-2 text-center text-fg-subtle">-</td>}
                                                {columns.gamma && <td className="px-2 py-2 text-center text-fg-subtle">-</td>}
                                                {columns.callDelta && <td className="px-2 py-2 text-center text-fg-subtle">-</td>}
                                                {columns.volume && (
                                                    <td className="px-2 py-2 text-right text-fg-muted whitespace-nowrap">{fmtQty(totals.ceVol)}</td>
                                                )}
                                                {columns.buyersSellers && <td className="px-2 py-2 text-right text-fg-subtle">-</td>}
                                                {columns.oiChange && (
                                                    <td
                                                        className={`px-2 py-2 text-right whitespace-nowrap ${
                                                            totals.ceOiChg > 0
                                                                ? "text-up"
                                                                : totals.ceOiChg < 0
                                                                ? "text-down"
                                                                : "text-fg-muted"
                                                        }`}
                                                    >
                                                        {totals.ceOiChg > 0 ? "+" : ""}
                                                        {fmtQty(totals.ceOiChg)}
                                                    </td>
                                                )}
                                                {columns.oi && (
                                                    <td className="px-2 py-2 text-right text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                                                        {fmtQty(totals.ceOi)}
                                                    </td>
                                                )}
                                                <td className="px-2.5 py-2 text-right border-r border-line text-fg-subtle">-</td>
                                            </>
                                        )}

                                        <td
                                            className={`px-2.5 py-2 text-center border-r border-line font-black bg-surface-muted text-fg ${
                                                mobileView === "ce" ? "sticky right-0 z-10" : mobileView === "pe" ? "sticky left-0 z-10" : ""
                                            }`}
                                        >
                                            Total
                                        </td>

                                        {columns.iv && <td className="px-1.5 py-2 text-center border-r border-line text-fg-subtle">-</td>}

                                        {(mobileView === "all" || mobileView === "pe") && (
                                            <>
                                                <td className="px-2.5 py-2 text-left border-r border-line text-fg-subtle">-</td>
                                                {columns.oi && (
                                                    <td className="px-2 py-2 text-left text-rose-600 dark:text-rose-400 whitespace-nowrap">
                                                        {fmtQty(totals.peOi)}
                                                    </td>
                                                )}
                                                {columns.oiChange && (
                                                    <td
                                                        className={`px-2 py-2 text-left whitespace-nowrap ${
                                                            totals.peOiChg > 0
                                                                ? "text-up"
                                                                : totals.peOiChg < 0
                                                                ? "text-down"
                                                                : "text-fg-muted"
                                                        }`}
                                                    >
                                                        {totals.peOiChg > 0 ? "+" : ""}
                                                        {fmtQty(totals.peOiChg)}
                                                    </td>
                                                )}
                                                {columns.buyersSellers && <td className="px-2 py-2 text-left text-fg-subtle">-</td>}
                                                {columns.volume && (
                                                    <td className="px-2 py-2 text-left text-fg-muted whitespace-nowrap">{fmtQty(totals.peVol)}</td>
                                                )}
                                                {columns.putDelta && <td className="px-2 py-2 text-center text-fg-subtle">-</td>}
                                                {columns.gamma && <td className="px-2 py-2 text-center text-fg-subtle">-</td>}
                                                {columns.vega && <td className="px-2 py-2 text-center text-fg-subtle">-</td>}
                                                {columns.theta && <td className="px-2 py-2 text-center text-fg-subtle">-</td>}
                                                {columns.buildup && <td className="px-2 py-2 text-center text-fg-subtle">-</td>}
                                            </>
                                        )}
                                        {columns.epm && (mobileView === "all" || mobileView === "pe") && (
                                            <td className="px-2 py-2 text-center text-fg-subtle">-</td>
                                        )}
                                    </tr>
                                </tfoot>
                            )}
                        </table>
                    </div>

                    {/* FLOATING "GO TO ATM" BUTTON (StockMojo Parity) */}
                    {/* FLOATING "GO TO ATM" BUTTON — sits cleanly above sticky Totals footer */}
                    {effectiveAtmStrike != null && (
                        <div className="pointer-events-none absolute bottom-12 inset-x-0 z-20 flex justify-center">
                            <button
                                type="button"
                                onClick={() => centerAtm("smooth")}
                                className="pointer-events-auto flex items-center gap-1.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 py-1.5 text-xs font-bold shadow-lg hover:shadow-xl hover:-translate-y-0.5 transition-all cursor-pointer border border-emerald-400/30"
                                title="Center view on At-The-Money strike"
                            >
                                <TbTarget size={15} />
                                <span>Go to ATM</span>
                            </button>
                        </div>
                    )}
                </div>

                {/* BOTTOM FLOATING BASKET / LEG ACTION BAR */}
                {selectedLegs.length > 0 && (
                    <div className="fixed bottom-0 inset-x-0 z-30 border-t border-line bg-surface shadow-lg px-3 py-2 flex items-center gap-3">
                            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
                                <span className="flex items-center gap-1 text-micro font-bold text-fg-muted shrink-0">
                                    <span className="h-2 w-2 rounded-full bg-emerald-500 animate-ping" />
                                    Selected ({selectedLegs.length}):
                                </span>
                                {selectedLegs.map((l) => (
                                    <span
                                        key={l.id}
                                        className={`inline-flex items-center gap-1.5 rounded-[5px] px-2 py-1 text-micro font-bold shrink-0 border ${
                                            l.type === "BUY"
                                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                                : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400"
                                        }`}
                                    >
                                        <span>
                                            {l.type === "BUY" ? "+1" : "-1"} {fmtStrike(l.strike)} {l.right} @ {fmtPrice(l.price)}
                                        </span>
                                        <button
                                            onClick={() => removeLeg(l.id)}
                                            className="text-fg-subtle hover:text-fg ml-0.5 cursor-pointer"
                                            title="Remove leg"
                                        >
                                            <FiX size={12} />
                                        </button>
                                    </span>
                                ))}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                                <button
                                    onClick={clearSelectedLegs}
                                    className="rounded-[5px] border border-line bg-surface-raised px-2.5 py-1.5 text-xs font-semibold text-fg-muted hover:text-fg hover:bg-surface-hover shadow-2xs transition cursor-pointer"
                                    title="Clear selected legs"
                                >
                                    Clear
                                </button>
                                <button
                                    onClick={handleSendToSimulator}
                                    className="rounded-[5px] border border-line bg-surface-raised px-3 py-1.5 text-xs font-bold text-fg hover:bg-surface-hover shadow-2xs transition cursor-pointer"
                                >
                                    Simulator
                                </button>
                                <button
                                    onClick={handleSendToStrategyBuilder}
                                    className="rounded-[5px] bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 py-1.5 text-xs font-bold shadow-xs hover:shadow-md transition cursor-pointer flex items-center gap-1"
                                >
                                    <span>Strategy Builder</span>
                                    <FiExternalLink size={13} />
                                </button>
                            </div>
                        </div>
                )}
                    </>
                )}

                {/* SETTINGS DRAWER */}
                <OptionChainSettingsDrawer
                    open={settingsOpen}
                    onClose={() => setSettingsOpen(false)}
                    market={market}
                    columns={columns}
                    onToggleColumn={handleToggleColumn}
                    onApplyPreset={handleApplyPreset}
                    strikesAroundAtm={strikesAroundAtm}
                    onStrikesAroundAtmChange={handleStrikesAroundAtmChange}
                    onReset={handleResetSettings}
                />

                {/* CONTRACT CHART MODAL (TradingView Integration) */}
                {chartTarget && (
                    <ContractChartModal
                        symbol={chartTarget.symbol}
                        strike={chartTarget.strike}
                        expiry={chartTarget.expiry}
                        right={chartTarget.right}
                        ceBuildup={chartTarget.ceBuildup}
                        peBuildup={chartTarget.peBuildup}
                        onClose={() => setChartTarget(null)}
                        onAddLeg={(right, type) => {
                            toggleLeg(chartTarget.strike, right, type);
                            setChartTarget(null);
                        }}
                    />
                )}

                {/* DAY TRADER AI DESK MODAL (11 Indian Market Skills) */}
                <DayTraderDeskModal
                    isOpen={dayTraderOpen}
                    onClose={() => setDayTraderOpen(false)}
                    symbol={symbol}
                    onSelectStrike={(strike, right, side) => {
                        toggleLeg(strike, right, side);
                        setDayTraderOpen(false);
                    }}
                />

                {/* Educational/SEO content below the chain (2026-11-10) — moved
                    inside this same max-width/padded container so it lines up
                    exactly with the chain table above it, instead of living
                    outside as its own separately-wrapped section. Not shown for
                    crypto chains (no real educational hook written for those yet). */}
                {!isCrypto && <OptionChainContent symbol={symbol} />}
            </div>
        </div>
    );
}
