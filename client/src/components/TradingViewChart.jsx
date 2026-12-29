import { useEffect, useRef, useState, useCallback } from "react";
// components/TradingViewChart.jsx — Standalone TradingView Charting Library
// Powered by local /charting_library/ + Bazaar Sync UDF Datafeed (/api/tv/*)
// Available site-wide with all 100+ built-in studies, PineJS Smart Money studies,
// TradingView intervals dropdown, and full Order Flow Tools (Volume, Per-Candle Delta,
// Big Trades, Footprint POC, Session Profile, MTF Analysis, Fixed Range VP, Hide Candles).
import {
    FiChevronDown,
    FiChevronUp,
    FiPlay,
    FiPause,
    FiScissors,
    FiSkipBack,
    FiSkipForward,
    FiSliders,
    FiSettings,
    FiRotateCcw,
    FiStar,
    FiTrash2,
    FiPlus,
    FiX,
} from "react-icons/fi";
import {
    TvSearchIcon,
    TvChevronDownIcon,
    TvChartStyleIcon,
    TvIndicatorsIcon,
    TvLayersIcon,
    TvReplayIcon,
    TvUndoIcon,
    TvRedoIcon,
    TvCloudSaveIcon,
    TvSettingsIcon,
    TvFullscreenIcon,
    TvCameraIcon,
    TvCheckIcon,
    TvLayoutGridIcon,
} from "./TradingViewIcons";
import { useTheme } from "../context/ThemeContext";
import { createBazaarDatafeed, formatReadableContract } from "../lib/tvDatafeed";
import IndicatorsModal from "./indicators/IndicatorsModal";
import SymbolSearchModal from "./SymbolSearchModal";
import OrderFlowFootprintChart from "./OrderFlowFootprintChart";
import BigTradesOverlay from "./BigTradesOverlay";
import FixedRangeVpOverlay from "./FixedRangeVpOverlay";
import PerCandleDeltaSettingsPopover from "./PerCandleDeltaSettingsPopover";
import FvgOverlay from "./FvgOverlay";
import OrderBlocksOverlay from "./OrderBlocksOverlay";
import PdhPdlOverlay from "./PdhPdlOverlay";
import AutoFibOverlay from "./AutoFibOverlay";
import AnchoredVwapOverlay from "./AnchoredVwapOverlay";
import PrevDayLast15mOverlay from "./PrevDayLast15mOverlay";
import ReplayCutOverlay from "./ReplayCutOverlay";
import MultiTimeframePanel from "./MultiTimeframePanel";
import OrderFlowBadge from "./OrderFlowBadge";
import OptionChainPopup from "./OptionChainPopup";
import { ORDER_FLOW_VISUALS } from "./orderFlowConfig";
import { INDICATORS } from "./indicators/indicatorLibrary";
import { buildCustomIndicators } from "./indicators/customStudies";

const LOCAL_TV_SCRIPT = "/charting_library/charting_library.standalone.js";

const FAV_TIMEFRAMES_KEY = "bs_tv_fav_tfs_v1";
const DEFAULT_FAV_TIMEFRAMES = ["1", "5", "15", "60", "1D"];

const TV_INTERVAL_ORDER = [
    "1", "2", "3", "4", "5", "10", "15", "20", "25", "30", "45", "75", "125",
    "60", "120", "180", "240",
    "1D", "1W", "1M", "3M", "6M", "12M",
];

function readFavTimeframes() {
    try {
        const raw = localStorage.getItem(FAV_TIMEFRAMES_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.filter((t) => TV_INTERVAL_ORDER.includes(t));
        }
    } catch {
        /* ignore */
    }
    return DEFAULT_FAV_TIMEFRAMES;
}

function writeFavTimeframes(list) {
    try {
        localStorage.setItem(FAV_TIMEFRAMES_KEY, JSON.stringify(list));
    } catch {
        /* ignore */
    }
}

function matchStudyIdFromName(rawName) {
    const nm = String(rawName || "").trim();
    if (!nm) return null;
    const lower = nm.toLowerCase();

    // Check specific/custom AI & Order Flow studies FIRST so names like
    // "AI MTF EMA" or "Volume Profile Visible Range" never mis-match generic aliases.
    if (lower.includes("per-candle delta")) return "of_delta";
    if (lower.includes("cumulative volume delta") || lower.includes("(cvd)")) return "of_cvd";
    if (lower.includes("big trades")) return "of_big_trades";
    if (lower.includes("footprint")) return "of_footprint";
    if (lower.includes("session volume profile") || lower.includes("session profile")) return "of_session_vp";
    if (lower.includes("absorption")) return "of_absorption";
    if (lower.includes("volume profile visible range") || lower.includes("vbpvisible") || lower === "vpvr") return "of_vr_vp";
    if (lower.includes("epm band") || lower.includes("expected premium move band")) return "epm_band";
    if (lower.includes("fair value gap") || lower === "ai fvg") return "fvg";
    if (lower.includes("market structure") || lower.includes("bos/choch")) return "structure";
    if (lower.includes("order blocks")) return "order_blocks";
    if (lower.includes("auto fib")) return "auto_fib";
    if (lower.includes("previous day high/low") || lower.includes("prev day high/low") || lower.includes("prev day h/l")) return "prev_day_hl";
    if (lower.includes("mtf ema")) return "mtf_ema";
    if (lower.includes("mtf sma")) return "mtf_sma";

    if (lower === "volume") return "volume_bars";
    if (lower.includes("anchored vwap") || lower === "avwap") return "anchored_vwap";
    if (lower === "vwap") return "vwap";
    if (lower === "moving average exponential" || lower === "ema") return "ema";
    if (lower === "moving average" || lower.includes("moving average simple") || lower === "sma") return "sma";
    if (lower.includes("supertrend")) return "supertrend";
    if (lower.includes("ichimoku")) return "ichimoku";
    if (lower.includes("parabolic sar") || lower === "psar") return "psar";
    if (lower.includes("pivot points")) return "pivots";
    if (lower.includes("relative strength index") || lower === "rsi") return "rsi";
    if (lower === "macd") return "macd";
    if (lower === "stochastic") return "stochastic";
    if (lower.includes("directional movement") || lower === "adx/dmi" || lower === "adx") return "adx";
    if (lower.includes("commodity channel index") || lower === "cci") return "cci";
    if (lower.includes("williams %r")) return "williams_r";
    if (lower.includes("money flow index") || lower === "mfi") return "mfi";
    if (lower.includes("bollinger")) return "bollinger";
    if (lower.includes("average true range") || lower === "atr") return "atr";
    if (lower.includes("on balance volume") || lower === "obv") return "obv";

    const exactInd = INDICATORS.find((ind) => nm === ind.tvName || nm === ind.label || lower === ind.tvName.toLowerCase());
    if (exactInd) return exactInd.id;
    const exactOf = ORDER_FLOW_STUDIES.find((o) => nm === o.tvName || nm === o.label);
    return exactOf ? exactOf.id : null;
}

const TV_INTERVAL_GROUPS = [
    {
        id: "MINUTES",
        title: "MINUTES",
        items: [
            { tv: "1", label: "1 minute", short: "1m" },
            { tv: "2", label: "2 minutes", short: "2m" },
            { tv: "3", label: "3 minutes", short: "3m" },
            { tv: "4", label: "4 minutes", short: "4m" },
            { tv: "5", label: "5 minutes", short: "5m" },
            { tv: "10", label: "10 minutes", short: "10m" },
            { tv: "15", label: "15 minutes", short: "15m" },
            { tv: "20", label: "20 minutes", short: "20m" },
            { tv: "25", label: "25 minutes", short: "25m" },
            { tv: "30", label: "30 minutes", short: "30m" },
            { tv: "45", label: "45 minutes", short: "45m" },
            { tv: "75", label: "75 minutes", short: "75m" },
            { tv: "125", label: "125 minutes", short: "125m" },
        ],
    },
    {
        id: "HOURS",
        title: "HOURS",
        items: [
            { tv: "60", label: "1 hour", short: "1h" },
            { tv: "120", label: "2 hours", short: "2h" },
            { tv: "180", label: "3 hours", short: "3h" },
            { tv: "240", label: "4 hours", short: "4h" },
        ],
    },
    {
        id: "DAYS",
        title: "DAYS",
        items: [
            { tv: "1D", label: "1 day", short: "1D" },
            { tv: "1W", label: "1 week", short: "1W" },
            { tv: "1M", label: "1 month", short: "1M" },
            { tv: "3M", label: "3 months", short: "3M" },
            { tv: "6M", label: "6 months", short: "6M" },
            { tv: "12M", label: "12 months", short: "12M" },
        ],
    },
];

const ORDER_FLOW_STUDIES = [
    { id: "volume_bars", label: "Volume Bars", shortcut: "V", tvName: "Volume", forceOverlay: false },
    { id: "of_delta", label: "Per-Candle Delta", shortcut: "D", tvName: "AI Order Flow: Per-Candle Delta", forceOverlay: false },
    { id: "of_cvd", label: "Cumulative Delta (CVD)", shortcut: "C", tvName: "AI Order Flow: Cumulative Volume Delta (CVD)", forceOverlay: false },
    { id: "of_big_trades", label: "Big Trades", shortcut: "B", tvName: "AI Order Flow: Big Trades", forceOverlay: true },
    { id: "of_footprint", label: "Footprint", shortcut: "F", tvName: "AI Order Flow: Footprint POC & Imbalance", forceOverlay: true },
    { id: "of_session_vp", label: "Session Profile", shortcut: "S", tvName: "AI Order Flow: Session Volume Profile", forceOverlay: true },
    { id: "of_absorption", label: "Absorption & Exhaustion", shortcut: "A", tvName: "AI Order Flow: Absorption & Exhaustion", forceOverlay: true },
    { id: "prev_day_hl", label: "Multi-Timeframe Levels", shortcut: "M", tvName: "AI Previous Day High/Low", forceOverlay: true },
];

const CHART_STYLE_OPTIONS = [
    { id: "1", label: "Candles" },
    { id: "9", label: "Hollow Candles" },
    { id: "0", label: "Bars" },
    { id: "8", label: "Heikin Ashi" },
    { id: "2", label: "Line" },
    { id: "3", label: "Area" },
];

const LAYOUT_OPTIONS = [
    { id: "s", label: "Single Chart" },
    { id: "2v", label: "2 Columns" },
    { id: "2h", label: "2 Rows" },
    { id: "4", label: "4 Grid" },
];

function normalizeToTvResolution(raw) {
    const s = String(raw || "15").trim();
    const lower = s.toLowerCase();
    if (s === "1M" || lower === "1mo") return "1M";
    if (s === "3M" || lower === "3mo") return "3M";
    if (s === "6M" || lower === "6mo") return "6M";
    if (s === "12M" || lower === "12mo") return "12M";
    if (lower === "1d" || lower === "d") return "1D";
    if (lower === "1w" || lower === "w") return "1W";
    if (lower === "m") return "1M";
    const hm = /^(\d+)h$/i.exec(s);
    if (hm) return String(Number(hm[1]) * 60);
    const mm = /^(\d+)m$/.exec(s);
    if (mm) return String(Number(mm[1]));
    return s;
}

function formatTvResLabel(res) {
    const u = String(res || "15");
    if (u === "60") return "1h";
    if (u === "120") return "2h";
    if (u === "180") return "3h";
    if (u === "240") return "4h";
    if (/^\d+$/.test(u)) return `${u}m`;
    return u;
}

let scriptState = "idle";
let scriptWaiters = [];
let isLocalLibrary = false;

function loadTvScript() {
    return new Promise((resolve) => {
        if (typeof window !== "undefined" && window.TradingView && window.TradingView.widget) {
            scriptState = isLocalLibrary ? "ready" : "fallback_ready";
            return resolve({ ok: true, isLocal: isLocalLibrary });
        }
        if (scriptState === "ready" || scriptState === "fallback_ready") {
            return resolve({ ok: true, isLocal: scriptState === "ready" });
        }
        if (scriptState === "error") {
            return resolve({ ok: false, isLocal: false });
        }

        scriptWaiters.push(resolve);
        if (scriptState === "loading") return;

        scriptState = "loading";
        const settle = (ok, isLocal) => {
            scriptState = ok ? (isLocal ? "ready" : "fallback_ready") : "error";
            isLocalLibrary = isLocal;
            const waiters = scriptWaiters;
            scriptWaiters = [];
            waiters.forEach((r) => r({ ok, isLocal }));
        };

        const localScript = document.createElement("script");
        localScript.src = LOCAL_TV_SCRIPT;
        localScript.async = true;

        localScript.onload = () => {
            if (window.TradingView && window.TradingView.widget) {
                settle(true, true);
            } else {
                console.error("[TradingViewChart] Local /charting_library/ loaded without window.TradingView.widget.");
                settle(false, false);
            }
        };
        localScript.onerror = () => {
            console.error("[TradingViewChart] Failed to load local /charting_library/ script.");
            settle(false, false);
        };

        document.head.appendChild(localScript);
    });
}

let containerSeq = 0;

function readPersistedTvState(storageKey) {
    try {
        const raw = localStorage.getItem(storageKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
        return null;
    }
}

function writePersistedTvState(storageKey, data) {
    try {
        localStorage.setItem(storageKey, JSON.stringify(data));
    } catch {
        /* ignore storage quota errors */
    }
}

function readSavedTvLayout(contextKey) {
    try {
        const raw = localStorage.getItem(`bazaar_tv_layout_${contextKey}`);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && Array.isArray(parsed.charts) && parsed.charts.length > 0) {
            return parsed;
        }
        return null;
    } catch {
        return null;
    }
}

function stripAutoFootprintStudies(chart) {
    if (!chart || typeof chart.getAllStudies !== "function" || typeof chart.removeEntity !== "function") {
        return;
    }
    try {
        for (const st of chart.getAllStudies() || []) {
            const mid = matchStudyIdFromName(st?.name);
            // Keep Footprint strictly manual on reload (per user request); all other
            // tools (Big Trades, Absorption, drawings, indicators) persist until removed.
            if (mid === "of_footprint" && st.id != null) {
                chart.removeEntity(st.id);
            }
        }
    } catch {
        /* safe */
    }
}

const CHART_THEME_PALETTES = {
    light: {
        bg: "#ffffff",
        raised: "#f3f4f6",
        hover: "#e5e7eb",
        border: "#e5e7eb",
        grid: "rgba(15, 23, 42, 0.05)",
        text: "#111827",
        muted: "#6b7280",
        up: "#07b36a",
        down: "#e11d48",
        accent: "#07b36a",
        accentBg: "rgba(7, 179, 106, 0.14)",
        crosshair: "#6b7280",
    },
    dark: {
        bg: "#0b1420",
        raised: "#121c2b",
        hover: "#18263a",
        border: "rgba(255, 255, 255, 0.10)",
        grid: "rgba(255, 255, 255, 0.05)",
        text: "#f3f4f6",
        muted: "#9ca3af",
        up: "#2ee08e",
        down: "#fb7185",
        accent: "#2ee08e",
        accentBg: "rgba(46, 224, 142, 0.16)",
        crosshair: "#9ca3af",
    },
    ocean: {
        bg: "#071f26",
        raised: "#0d2a32",
        hover: "#113640",
        border: "rgba(94, 234, 212, 0.14)",
        grid: "rgba(94, 234, 212, 0.06)",
        text: "#e6fbfa",
        muted: "#7dd3c7",
        up: "#2dd4bf",
        down: "#fb7185",
        accent: "#2dd4bf",
        accentBg: "rgba(45, 212, 191, 0.18)",
        crosshair: "#7dd3c7",
    },
};

function getChartPalette(theme) {
    return CHART_THEME_PALETTES[theme] || CHART_THEME_PALETTES.light;
}

function buildPaneOverrides(theme) {
    const p = getChartPalette(theme);
    return {
        "paneProperties.background": p.bg,
        "paneProperties.backgroundType": "solid",
        "paneProperties.vertGridProperties.color": p.grid,
        "paneProperties.horzGridProperties.color": p.grid,
        "paneProperties.crossHairProperties.color": p.crosshair,
        "scalesProperties.backgroundColor": p.bg,
        "scalesProperties.lineColor": p.border,
        "scalesProperties.textColor": p.muted,
        "mainSeriesProperties.candleStyle.upColor": p.up,
        "mainSeriesProperties.candleStyle.downColor": p.down,
        "mainSeriesProperties.candleStyle.borderUpColor": p.up,
        "mainSeriesProperties.candleStyle.borderDownColor": p.down,
        "mainSeriesProperties.candleStyle.wickUpColor": p.up,
        "mainSeriesProperties.candleStyle.wickDownColor": p.down,
        "mainSeriesProperties.hollowCandleStyle.upColor": p.up,
        "mainSeriesProperties.hollowCandleStyle.downColor": p.down,
        "mainSeriesProperties.hollowCandleStyle.borderUpColor": p.up,
        "mainSeriesProperties.hollowCandleStyle.borderDownColor": p.down,
        "mainSeriesProperties.haStyle.upColor": p.up,
        "mainSeriesProperties.haStyle.downColor": p.down,
        "mainSeriesProperties.haStyle.borderUpColor": p.up,
        "mainSeriesProperties.haStyle.borderDownColor": p.down,
        "mainSeriesProperties.haStyle.wickUpColor": p.up,
        "mainSeriesProperties.haStyle.wickDownColor": p.down,
        "mainSeriesProperties.barStyle.upColor": p.up,
        "mainSeriesProperties.barStyle.downColor": p.down,
    };
}

function applyIframeThemeCss(containerEl, theme) {
    try {
        const iframe = containerEl?.querySelector("iframe");
        const doc = iframe?.contentDocument;
        if (!doc?.head) return;
        const p = getChartPalette(theme);
        let styleEl = doc.getElementById("bs-tv-iframe-theme");
        if (!styleEl) {
            styleEl = doc.createElement("style");
            styleEl.id = "bs-tv-iframe-theme";
            doc.head.appendChild(styleEl);
        }
        styleEl.textContent = `
            html, body, .layout__area--center, .chart-container, .chart-widget, .chart-controls-bar,
            .layout__area--left, .drawingToolbar-BfVZxb4b, [class*="drawingToolbar-"],
            [class*="inner-"], [class*="fill-"], [class*="separator-"] {
                --tv-color-platform-background: ${p.bg};
                --tv-color-pane-background: ${p.bg};
                --tv-color-toolbar-button-background-hover: ${p.hover};
                --tv-color-toolbar-button-background-active: ${p.accentBg};
                --tv-color-toolbar-button-text: ${p.text};
                --tv-color-toolbar-button-text-hover: ${p.text};
                --tv-color-toolbar-button-text-active: ${p.accent};
                --tv-color-toolbar-divider-background: ${p.border};
                --tv-color-popup-background: ${p.raised};
                --tv-color-popup-element-text: ${p.text};
                --tv-color-popup-element-text-hover: ${p.text};
                --tv-color-popup-element-background-hover: ${p.hover};
                --tv-color-popup-element-divider-background: ${p.border};
                --tv-color-item-active-text: ${p.accent};
            }
            html, body, .chart-page, .layout__area--left, .layout__area--bottom,
            .chart-controls-bar, [class*="drawingToolbar-"], [class*="chart-toolbar-"] {
                background-color: ${p.bg} !important;
                border-color: ${p.border} !important;
                color: ${p.text} !important;
            }
            .layout__area--left [class*="button-"]:hover,
            .chart-controls-bar [class*="button-"]:hover {
                background-color: ${p.hover} !important;
            }
            [class*="isActive-"], [aria-pressed="true"] {
                color: ${p.accent} !important;
            }
            .chart-controls-bar, [class*="resizer-"] {
                border-color: ${p.border} !important;
            }
        `;
    } catch {
        /* ignore cross-origin or unmounted iframe */
    }
}

export default function TradingViewChart({
    symbol = "NIFTY",
    interval = "D",
    chartStyle = "1",
    studies = ["Volume@tv-basicstudies", "MASimple@tv-basicstudies", "RSI@tv-basicstudies"],
    height = "100%",
    className = "",
    compareSymbol = null,
    contextKey = "default",
    onSymbolChange = null,
    layout = null,
    onLayoutChange = null,
    showLayoutSelector = undefined,
    restoreSavedLayout = false,
    compactToolbar = false,
    onFullscreenChange = null,
    defaultExtraIndicators = null,
    enablePrev15mCloseOverlay = false,
    prev15mLatestOnly = false,
    prev15mOpen = undefined,
    onPrev15mClose = null,
    fvgLastOnly = false,
    fvgOpenOverride = undefined,
    onFvgClose = null,
    pdhOpenOverride = undefined,
    onPdhClose = null,
    toolbarEndSlot = null,
}) {
    const { theme, isDark } = useTheme();
    const storageKey = `bs_tv_persist_v1_${contextKey}`;
    const [persisted] = useState(() => readPersistedTvState(storageKey));
    const persistedRef = useRef(persisted);

    const wrapperRef = useRef(null);
    const chartHostRef = useRef(null);
    const containerRef = useRef(null);
    const widgetRef = useRef(null);
    const chartReadyRef = useRef(false);
    const studiesRestoredRef = useRef(false);
    const [activeChartStyle, setActiveChartStyle] = useState(() => String(persisted?.chartStyle || chartStyle || "1"));
    const pendingChartStyleRef = useRef(activeChartStyle);
    const [localSymbol, setLocalSymbol] = useState(() => String(symbol || "NIFTY").trim().toUpperCase());
    const pendingSymbolRef = useRef(localSymbol);
    const initialRes = persisted?.resolution ? normalizeToTvResolution(persisted.resolution) : normalizeToTvResolution(interval);
    const [activeRes, setActiveRes] = useState(initialRes);
    const pendingIntervalRef = useRef(initialRes);
    const compareSymbolRef = useRef(compareSymbol);
    const [containerId] = useState(() => `tv_chart_${++containerSeq}`);
    const [libStatus, setLibStatus] = useState(null);

    const [indicatorsOpen, setIndicatorsOpen] = useState(false);
    const [symbolSearchOpen, setSymbolSearchOpen] = useState(false);
    const [orderFlowOpen, setOrderFlowOpen] = useState(false);
    const [tfOpen, setTfOpen] = useState(false);
    const [styleOpen, setStyleOpen] = useState(false);
    const [layoutOpen, setLayoutOpen] = useState(false);
    const [internalLayout, setInternalLayout] = useState("s");
    const activeLayout = layout || internalLayout;
    const canShowLayoutSelector = showLayoutSelector ?? typeof onLayoutChange === "function";
    const [isCssFullscreen, setIsCssFullscreen] = useState(false);
    const [openTfGroups, setOpenTfGroups] = useState({ MINUTES: true, HOURS: true, DAYS: true });
    const [candlesHidden, setCandlesHidden] = useState(() => !!persisted?.candlesHidden);
    const [footprintViewOpen, setFootprintViewOpen] = useState(false);
    const [footprintSettingsOpen, setFootprintSettingsOpen] = useState(false);
    const [bigTradesSettingsOpen, setBigTradesSettingsOpen] = useState(false);
    const [deltaSettingsOpen, setDeltaSettingsOpen] = useState(false);
    const [bigTradeMult, setBigTradeMult] = useState(() => {
        try {
            const raw = Number(localStorage.getItem("bs_big_trades_mult_v1"));
            return Number.isFinite(raw) && raw >= 1.1 && raw <= 4.0 ? raw : 1.35;
        } catch {
            return 1.35;
        }
    });
    const [ofMoreOpen, setOfMoreOpen] = useState(false);
    const [fvgSettingsOpen, setFvgSettingsOpen] = useState(false);
    const [obSettingsOpen, setObSettingsOpen] = useState(false);
    const [pdhSettingsOpen, setPdhSettingsOpen] = useState(false);
    const [fibSettingsOpen, setFibSettingsOpen] = useState(false);
    const [avwapSettingsOpen, setAvwapSettingsOpen] = useState(false);
    const [prev15mOverlayVisible, setPrev15mOverlayVisible] = useState(Boolean(enablePrev15mCloseOverlay));
    const [mtfPanelOpen, setMtfPanelOpen] = useState(() => !!persisted?.mtfPanelOpen);
    const [optionChainOpen, setOptionChainOpen] = useState(false);
    const [ctxMenu, setCtxMenu] = useState(null); // { x, y, items: [{ key, label, onRemove }] }
    const [ofUserVolume, setOfUserVolume] = useState(() => !!persisted?.ofUserVolume);
    const [activeStudies, setActiveStudies] = useState({});
    const [saveToast, setSaveToast] = useState("");
    const [favTimeframes, setFavTimeframes] = useState(readFavTimeframes);
    const activeStudiesRef = useRef(activeStudies);
    const pendingAddsRef = useRef(new Set());
    const pendingRemovesRef = useRef(new Set());
    const lastAppliedSymbolRef = useRef(null);
    const lastAppliedResRef = useRef(null);
    const lastAppliedStyleRef = useRef(null);
    const autoSaveTimerRef = useRef(null);
    const onSymbolChangeRef = useRef(onSymbolChange);
    const orderFlowRef = useRef(null);
    const tfMenuRef = useRef(null);
    const styleMenuRef = useRef(null);
    const layoutMenuRef = useRef(null);

    useEffect(() => {
        onSymbolChangeRef.current = onSymbolChange;
    }, [onSymbolChange]);

    useEffect(() => {
        if (typeof onFullscreenChange === "function") {
            onFullscreenChange(isCssFullscreen);
        }
    }, [isCssFullscreen, onFullscreenChange]);

    useEffect(() => {
        return () => {
            if (typeof onFullscreenChange === "function") {
                onFullscreenChange(false);
            }
        };
    }, [onFullscreenChange]);

    useEffect(() => {
        if (!isCssFullscreen) return;
        const onKey = (e) => {
            if (e.key === "Escape") setIsCssFullscreen(false);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [isCssFullscreen]);

    // Bar Replay & overlay exact-bar cache (keyed per symbol|resolution so switching back never wipes overlays!)
    const loadedBarsRef = useRef([]);
    const loadedBarsKeyRef = useRef("");
    const barsBySeriesRef = useRef(new Map());
    const datafeedRef = useRef(null);
    const replayCutoffSecRef = useRef(null);
    const replayBarsRef = useRef([]);
    const replayIdxRef = useRef(0);
    const replayPrevIdxRef = useRef(null); // remembers prior cut point when re-cutting
    const replaySpeedMenuRef = useRef(null);
    const replayHintTimerRef = useRef(null);
    const [replayActive, setReplayActive] = useState(false);
    const [replaySelecting, setReplaySelecting] = useState(false);
    const [replayPlaying, setReplayPlaying] = useState(false);
    const [replayIdx, setReplayIdx] = useState(0);
    const [replayTotal, setReplayTotal] = useState(0);
    const [replaySpeed, setReplaySpeed] = useState(5);
    const [replaySpeedMenuOpen, setReplaySpeedMenuOpen] = useState(false);
    const [replayHint, setReplayHint] = useState("");

    const savePersistedNow = useCallback(
        (studiesObj) => {
            writePersistedTvState(storageKey, {
                hasSaved: true,
                indicatorIds: Object.keys(studiesObj).filter((id) => id !== "of_footprint"),
                ofUserVolume,
                footprintViewOpen: false,
                mtfPanelOpen,
                resolution: activeRes,
                chartStyle: activeChartStyle,
                candlesHidden,
            });
        },
        [storageKey, ofUserVolume, mtfPanelOpen, activeRes, activeChartStyle, candlesHidden]
    );

    useEffect(() => {
        activeStudiesRef.current = activeStudies;
        if (!studiesRestoredRef.current) return;
        savePersistedNow(activeStudies);
    }, [activeStudies, savePersistedNow]);

    const autoSaveLayoutNow = useCallback(() => {
        if (!restoreSavedLayout) return;
        if (!widgetRef.current || !chartReadyRef.current || !studiesRestoredRef.current) return;
        if (typeof widgetRef.current.save !== "function") return;
        try {
            widgetRef.current.save((state) => {
                try {
                    if (state && typeof state === "object") {
                        localStorage.setItem(`bazaar_tv_layout_${contextKey}`, JSON.stringify(state));
                    }
                } catch {
                    /* ignore storage quota errors */
                }
            });
        } catch {
            /* safe */
        }
    }, [contextKey, restoreSavedLayout]);

    const scheduleAutoSave = useCallback(() => {
        if (!restoreSavedLayout) return;
        if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = setTimeout(() => {
            autoSaveTimerRef.current = null;
            autoSaveLayoutNow();
        }, 250);
    }, [autoSaveLayoutNow, restoreSavedLayout]);

    useEffect(() => {
        if (!restoreSavedLayout) return;
        const onUnload = () => autoSaveLayoutNow();
        window.addEventListener("pagehide", onUnload);
        window.addEventListener("beforeunload", onUnload);
        return () => {
            window.removeEventListener("pagehide", onUnload);
            window.removeEventListener("beforeunload", onUnload);
            if (autoSaveTimerRef.current) {
                clearTimeout(autoSaveTimerRef.current);
                autoSaveTimerRef.current = null;
            }
        };
    }, [autoSaveLayoutNow, restoreSavedLayout]);

    const prevIntervalPropRef = useRef(interval);
    const prevChartStylePropRef = useRef(chartStyle);

    useEffect(() => {
        const up = String(symbol || "NIFTY").trim().toUpperCase();
        setLocalSymbol(up);
    }, [symbol]);

    useEffect(() => {
        if (prevChartStylePropRef.current === chartStyle) return;
        prevChartStylePropRef.current = chartStyle;
        setActiveChartStyle(String(chartStyle || "1"));
    }, [chartStyle]);

    useEffect(() => {
        if (prevIntervalPropRef.current === interval) return;
        prevIntervalPropRef.current = interval;
        setActiveRes(normalizeToTvResolution(interval));
    }, [interval]);

    // Close toolbar popovers on outside click / Escape / iframe focus (blur)
    const closeAllMenus = useCallback(() => {
        setOrderFlowOpen(false);
        setTfOpen(false);
        setStyleOpen(false);
        setLayoutOpen(false);
    }, []);

    useEffect(() => {
        if (!orderFlowOpen && !tfOpen && !styleOpen && !layoutOpen) return;
        const onDown = (e) => {
            if (orderFlowRef.current?.contains(e.target)) return;
            if (tfMenuRef.current?.contains(e.target)) return;
            if (styleMenuRef.current?.contains(e.target)) return;
            if (layoutMenuRef.current?.contains(e.target)) return;
            closeAllMenus();
        };
        const onKey = (e) => {
            if (e.key === "Escape") closeAllMenus();
        };
        window.addEventListener("mousedown", onDown);
        window.addEventListener("touchstart", onDown, { passive: true });
        window.addEventListener("blur", closeAllMenus);
        window.addEventListener("keydown", onKey);
        return () => {
            window.removeEventListener("mousedown", onDown);
            window.removeEventListener("touchstart", onDown);
            window.removeEventListener("blur", closeAllMenus);
            window.removeEventListener("keydown", onKey);
        };
    }, [orderFlowOpen, tfOpen, styleOpen, layoutOpen, closeAllMenus]);

    const getActiveChart = useCallback(() => {
        if (!widgetRef.current || !chartReadyRef.current) return null;
        try {
            return typeof widgetRef.current.activeChart === "function" ? widgetRef.current.activeChart() : null;
        } catch {
            return null;
        }
    }, []);

    const syncStudiesFromChart = useCallback((chart) => {
        if (!chart || typeof chart.getAllStudies !== "function") return {};
        try {
            const list = chart.getAllStudies() || [];
            const entityIds = new Set(list.map((s) => s?.id).filter((x) => x != null));
            const mapped = {};

            // 1) Preserve already-tracked studies whose exact TradingView entity ID still exists
            //    so toggle ON/OFF state NEVER drifts even if TradingView formats a study name differently.
            for (const [id, eid] of Object.entries(activeStudiesRef.current || {})) {
                if (id === "fvg") {
                    mapped.fvg = "bs_fvg_overlay";
                    continue;
                }
                if (id === "order_blocks") {
                    mapped.order_blocks = "bs_ob_overlay";
                    continue;
                }
                if (id === "prev_day_hl") {
                    mapped.prev_day_hl = "bs_pdh_overlay";
                    continue;
                }
                if (id === "auto_fib") {
                    mapped.auto_fib = "bs_fib_overlay";
                    continue;
                }
                if (id === "anchored_vwap") {
                    mapped.anchored_vwap = "bs_avwap_overlay";
                    continue;
                }
                if (id === "of_vr_vp") {
                    mapped.of_vr_vp = "bs_frvp_overlay";
                    continue;
                }
                if (pendingRemovesRef.current.has(id)) continue;
                if (eid != null && entityIds.has(eid)) {
                    mapped[id] = eid;
                }
            }

            // 2) Match any studies added directly from chart / saved layout by name.
            for (const st of list) {
                const matchedId = matchStudyIdFromName(st?.name);
                if (matchedId === "fvg" || matchedId === "order_blocks" || matchedId === "prev_day_hl" || matchedId === "auto_fib" || matchedId === "anchored_vwap") {
                    // Remove legacy native line-plot studies; custom 60fps overlays render TradingView-style visuals.
                    if (st.id != null && typeof chart.removeEntity === "function") {
                        try { chart.removeEntity(st.id); } catch { /* safe */ }
                    }
                    continue;
                }
                if (matchedId && !pendingRemovesRef.current.has(matchedId) && mapped[matchedId] == null) {
                    mapped[matchedId] = st.id;
                }
            }

            activeStudiesRef.current = mapped;
            setActiveStudies(mapped);
            return mapped;
        } catch {
            /* older builds may omit getAllStudies */
            return {};
        }
    }, []);

    useEffect(() => {
        if (!indicatorsOpen) return;
        const chart = getActiveChart();
        if (chart) syncStudiesFromChart(chart);
    }, [indicatorsOpen, getActiveChart, syncStudiesFromChart]);

    const handleAddIndicator = useCallback(
        (indicator) => {
            if (!indicator?.id) return;
            pendingRemovesRef.current.delete(indicator.id);
            if (activeStudiesRef.current[indicator.id] != null || pendingAddsRef.current.has(indicator.id)) {
                return;
            }
            // Render FVG, Order Blocks, PDH/PDL, Auto Fib, Anchored VWAP & Fixed Range VP as crisp 60fps overlays
            if (indicator.id === "fvg" || indicator.id === "order_blocks" || indicator.id === "prev_day_hl" || indicator.id === "auto_fib" || indicator.id === "anchored_vwap" || indicator.id === "of_vr_vp") {
                const sentinel =
                    indicator.id === "fvg"
                        ? "bs_fvg_overlay"
                        : indicator.id === "order_blocks"
                        ? "bs_ob_overlay"
                        : indicator.id === "prev_day_hl"
                        ? "bs_pdh_overlay"
                        : indicator.id === "auto_fib"
                        ? "bs_fib_overlay"
                        : indicator.id === "of_vr_vp"
                        ? "bs_frvp_overlay"
                        : "bs_avwap_overlay";
                const next = { ...activeStudiesRef.current, [indicator.id]: sentinel };
                activeStudiesRef.current = next;
                setActiveStudies(next);
                savePersistedNow(next);
                return;
            }
            const chart = getActiveChart();
            if (!chart || typeof chart.createStudy !== "function") return;

            pendingAddsRef.current.add(indicator.id);
            const commitStudy = (createdId) => {
                pendingAddsRef.current.delete(indicator.id);
                if (pendingRemovesRef.current.has(indicator.id)) {
                    pendingRemovesRef.current.delete(indicator.id);
                    if (createdId != null && typeof chart.removeEntity === "function") {
                        try {
                            chart.removeEntity(createdId);
                        } catch {
                            /* safe */
                        }
                    }
                    return;
                }
                if (createdId == null) return;
                // Only Footprint (Bid x Ask matrix) needs the separate canvas takeover;
                // Big Trades renders directly over the real TradingView chart via BigTradesOverlay.
                if (indicator.id === "of_footprint") {
                    setFootprintViewOpen(true);
                }
                if (indicator.id === "volume_bars") {
                    setOfUserVolume(true);
                }
                const next = { ...activeStudiesRef.current, [indicator.id]: createdId };
                activeStudiesRef.current = next;
                setActiveStudies(next);
                savePersistedNow(next);
            };
            const handleFail = (err) => {
                pendingAddsRef.current.delete(indicator.id);
                console.warn(`[TradingViewChart] createStudy(${indicator.tvName}) failed:`, err);
            };

            try {
                const result = chart.createStudy(indicator.tvName, !!indicator.forceOverlay, false, {});
                if (result && typeof result.then === "function") {
                    result.then(commitStudy).catch(handleFail);
                } else {
                    commitStudy(result);
                }
            } catch (e) {
                handleFail(e);
            }
        },
        [getActiveChart]
    );

    const handleRemoveIndicator = useCallback(
        (id) => {
            if (!id) return;
            pendingRemovesRef.current.add(id);
            pendingAddsRef.current.delete(id);

            const chart = getActiveChart();
            if (chart && typeof chart.removeEntity === "function") {
                const idsToRemove = new Set();
                const trackedId = activeStudiesRef.current[id];
                if (trackedId != null && trackedId !== "bs_fvg_overlay" && trackedId !== "bs_ob_overlay" && trackedId !== "bs_pdh_overlay" && trackedId !== "bs_fib_overlay" && trackedId !== "bs_avwap_overlay" && trackedId !== "bs_frvp_overlay") idsToRemove.add(trackedId);
                if (typeof chart.getAllStudies === "function") {
                    try {
                        for (const st of chart.getAllStudies() || []) {
                            if (matchStudyIdFromName(st?.name) === id && st.id != null) {
                                idsToRemove.add(st.id);
                            }
                        }
                    } catch {
                        /* safe */
                    }
                }
                for (const eid of idsToRemove) {
                    try {
                        chart.removeEntity(eid);
                    } catch (e) {
                        console.warn("[TradingViewChart] removeEntity failed:", e);
                    }
                }
            }

            const next = { ...activeStudiesRef.current };
            delete next[id];
            activeStudiesRef.current = next;
            setActiveStudies(next);
            savePersistedNow(next);

            if (id === "of_footprint") {
                setFootprintViewOpen(false);
                setFootprintSettingsOpen(false);
            }
            if (id === "of_big_trades") {
                setBigTradesSettingsOpen(false);
            }
            if (id === "of_delta") {
                setDeltaSettingsOpen(false);
            }
            if (id === "fvg") {
                setFvgSettingsOpen(false);
            }
            if (id === "order_blocks") {
                setObSettingsOpen(false);
            }
            if (id === "prev_day_hl") {
                setPdhSettingsOpen(false);
            }
            if (id === "auto_fib") {
                setFibSettingsOpen(false);
            }
            if (id === "anchored_vwap") {
                setAvwapSettingsOpen(false);
            }
            if (id === "volume_bars") {
                setOfUserVolume(false);
            }
            // Release remove tombstone shortly after so re-enabling works cleanly.
            setTimeout(() => pendingRemovesRef.current.delete(id), 150);
        },
        [getActiveChart]
    );

    const toggleOrderFlowTool = useCallback(
        (tool) => {
            if (activeStudiesRef.current[tool.id] != null) {
                handleRemoveIndicator(tool.id);
            } else {
                handleAddIndicator(tool);
            }
        },
        [handleAddIndicator, handleRemoveIndicator]
    );

    const handleOpenStudySettings = useCallback(
        (id) => {
            if (id === "fvg") {
                if (activeStudiesRef.current.fvg == null) {
                    const next = { ...activeStudiesRef.current, fvg: "bs_fvg_overlay" };
                    activeStudiesRef.current = next;
                    setActiveStudies(next);
                    savePersistedNow(next);
                }
                setIndicatorsOpen(false);
                setFvgSettingsOpen(true);
                return;
            }
            if (id === "order_blocks") {
                if (activeStudiesRef.current.order_blocks == null) {
                    const next = { ...activeStudiesRef.current, order_blocks: "bs_ob_overlay" };
                    activeStudiesRef.current = next;
                    setActiveStudies(next);
                    savePersistedNow(next);
                }
                setIndicatorsOpen(false);
                setObSettingsOpen(true);
                return;
            }
            if (id === "prev_day_hl") {
                if (activeStudiesRef.current.prev_day_hl == null) {
                    const next = { ...activeStudiesRef.current, prev_day_hl: "bs_pdh_overlay" };
                    activeStudiesRef.current = next;
                    setActiveStudies(next);
                    savePersistedNow(next);
                }
                setIndicatorsOpen(false);
                setPdhSettingsOpen(true);
                return;
            }
            if (id === "auto_fib") {
                if (activeStudiesRef.current.auto_fib == null) {
                    const next = { ...activeStudiesRef.current, auto_fib: "bs_fib_overlay" };
                    activeStudiesRef.current = next;
                    setActiveStudies(next);
                    savePersistedNow(next);
                }
                setIndicatorsOpen(false);
                setFibSettingsOpen(true);
                return;
            }
            if (id === "anchored_vwap") {
                if (activeStudiesRef.current.anchored_vwap == null) {
                    const next = { ...activeStudiesRef.current, anchored_vwap: "bs_avwap_overlay" };
                    activeStudiesRef.current = next;
                    setActiveStudies(next);
                    savePersistedNow(next);
                }
                setIndicatorsOpen(false);
                setAvwapSettingsOpen(true);
                return;
            }
            if (id === "of_footprint") {
                if (activeStudiesRef.current.of_footprint == null) {
                    const spec = ORDER_FLOW_STUDIES.find((o) => o.id === "of_footprint");
                    if (spec) handleAddIndicator(spec);
                }
                setFootprintViewOpen(true);
                setFootprintSettingsOpen(true);
                setIndicatorsOpen(false);
                return;
            }
            if (id === "of_big_trades") {
                if (activeStudiesRef.current.of_big_trades == null) {
                    const spec = ORDER_FLOW_STUDIES.find((o) => o.id === "of_big_trades");
                    if (spec) handleAddIndicator(spec);
                }
                setBigTradesSettingsOpen(true);
                setDeltaSettingsOpen(false);
                setIndicatorsOpen(false);
                return;
            }
            if (id === "of_delta") {
                if (activeStudiesRef.current.of_delta == null) {
                    const spec = ORDER_FLOW_STUDIES.find((o) => o.id === "of_delta");
                    if (spec) handleAddIndicator(spec);
                }
                setDeltaSettingsOpen(true);
                setBigTradesSettingsOpen(false);
                setIndicatorsOpen(false);
                return;
            }
            const chart = getActiveChart();
            const entityId = activeStudiesRef.current[id];
            if (!chart) return;
            const openDialog = (eid) => {
                if (eid != null && typeof chart.showPropertiesDialog === "function") {
                    try {
                        chart.showPropertiesDialog(eid);
                    } catch (e) {
                        console.warn("[TradingViewChart] showPropertiesDialog failed:", e);
                    }
                }
            };
            if (entityId != null) {
                openDialog(entityId);
                return;
            }
            const spec = ORDER_FLOW_STUDIES.find((o) => o.id === id) || INDICATORS.find((i) => i.id === id);
            if (!spec || typeof chart.createStudy !== "function") return;
            try {
                const res = chart.createStudy(spec.tvName, !!spec.forceOverlay, false, {});
                if (res && typeof res.then === "function") {
                    res.then((newId) => {
                        setActiveStudies((prev) => ({ ...prev, [spec.id]: newId }));
                        setTimeout(() => openDialog(newId), 80);
                    }).catch(() => {});
                } else if (res != null) {
                    setActiveStudies((prev) => ({ ...prev, [spec.id]: res }));
                    setTimeout(() => openDialog(res), 80);
                }
            } catch {
                /* safe */
            }
        },
        [getActiveChart, handleAddIndicator]
    );

    const handleApplyTemplate = useCallback(
        (tpl) => {
            if (!tpl?.ids?.length) return;
            for (const id of tpl.ids) {
                if (activeStudiesRef.current[id] != null) continue;
                const spec = INDICATORS.find((i) => i.id === id) || ORDER_FLOW_STUDIES.find((o) => o.id === id);
                if (spec) handleAddIndicator(spec);
            }
            setIndicatorsOpen(false);
        },
        [handleAddIndicator]
    );

    const handleClearAllIndicators = useCallback(() => {
        const ids = Object.keys(activeStudiesRef.current);
        for (const id of ids) {
            handleRemoveIndicator(id);
        }
    }, [handleRemoveIndicator]);

    // Build live list of every currently removable indicator/overlay on the chart (for right-click menu)
    const getRemovableIndicators = useCallback(() => {
        const items = [];
        const fvgActive = fvgOpenOverride !== undefined ? fvgOpenOverride : activeStudiesRef.current.fvg != null;
        const obActive = activeStudiesRef.current.order_blocks != null;
        const pdhActive = pdhOpenOverride !== undefined ? pdhOpenOverride : activeStudiesRef.current.prev_day_hl != null;
        const fibActive = activeStudiesRef.current.auto_fib != null;
        const avwapActive = activeStudiesRef.current.anchored_vwap != null;
        const prev15mActive = enablePrev15mCloseOverlay && (prev15mOpen !== undefined ? prev15mOpen : prev15mOverlayVisible);

        if (pdhActive) {
            items.push({
                key: "overlay:pdh",
                label: "PDH / PDL",
                isCustomOverlay: true,
                onRemove: () => {
                    if (onPdhClose) onPdhClose();
                    if (activeStudiesRef.current.prev_day_hl != null) handleRemoveIndicator("prev_day_hl");
                },
            });
        }
        if (prev15mActive) {
            items.push({
                key: "overlay:prev15m",
                label: "Prev 15m Close",
                isCustomOverlay: true,
                onRemove: () => {
                    if (onPrev15mClose) onPrev15mClose();
                    else setPrev15mOverlayVisible(false);
                },
            });
        }
        if (fvgActive) {
            items.push({
                key: "overlay:fvg",
                label: "FVG",
                isCustomOverlay: true,
                onRemove: () => {
                    if (onFvgClose) onFvgClose();
                    if (activeStudiesRef.current.fvg != null) handleRemoveIndicator("fvg");
                },
            });
        }
        if (obActive) {
            items.push({
                key: "overlay:ob",
                label: "Order Blocks",
                isCustomOverlay: true,
                onRemove: () => handleRemoveIndicator("order_blocks"),
            });
        }
        if (fibActive) {
            items.push({
                key: "overlay:fib",
                label: "Auto Fib Retracement",
                isCustomOverlay: true,
                onRemove: () => handleRemoveIndicator("auto_fib"),
            });
        }
        if (avwapActive) {
            items.push({
                key: "overlay:avwap",
                label: "Anchored VWAP",
                isCustomOverlay: true,
                onRemove: () => handleRemoveIndicator("anchored_vwap"),
            });
        }

        // Also include every live native TradingView study (Volume, RSI, MACD, EMA, etc.)
        const chart = getActiveChart();
        if (chart && typeof chart.getAllStudies === "function") {
            try {
                const seen = new Set();
                for (const st of chart.getAllStudies() || []) {
                    if (!st || st.id == null || seen.has(st.id)) continue;
                    seen.add(st.id);
                    const matchedId = matchStudyIdFromName(st.name);
                    if (["fvg", "order_blocks", "prev_day_hl", "auto_fib", "anchored_vwap"].includes(matchedId)) continue;
                    const label = String(st.name || matchedId || "Indicator").replace(/^STD;/i, "");
                    const entityId = st.id;
                    items.push({
                        key: `tv:${entityId}`,
                        label,
                        isCustomOverlay: false,
                        onRemove: () => {
                            try {
                                chart.removeEntity?.(entityId);
                            } catch { /* ignore */ }
                            if (matchedId) handleRemoveIndicator(matchedId);
                        },
                    });
                }
            } catch { /* ignore */ }
        }
        return items;
    }, [
        fvgOpenOverride,
        pdhOpenOverride,
        prev15mOpen,
        prev15mOverlayVisible,
        enablePrev15mCloseOverlay,
        onFvgClose,
        onPdhClose,
        onPrev15mClose,
        handleRemoveIndicator,
        getActiveChart,
    ]);

    const getRemovableIndicatorsRef = useRef(getRemovableIndicators);
    getRemovableIndicatorsRef.current = getRemovableIndicators;

    const syncStudiesFromChartRef = useRef(syncStudiesFromChart);
    syncStudiesFromChartRef.current = syncStudiesFromChart;

    // Right-click listener ONLY on custom React legend pills outside the TradingView iframe.
    // The main chart canvas uses TradingView's official `context_menu.items_processor` below
    // so native options (Copy price, Paste, Lock cursor, Settings...) stay intact.
    useEffect(() => {
        const host = chartHostRef.current;
        if (!host) return undefined;

        const openMenuAt = (clientX, clientY) => {
            const items = getRemovableIndicatorsRef.current();
            const menuW = 228;
            const estH = Math.min(320, 96 + items.length * 32);
            const x = Math.max(8, Math.min(window.innerWidth - menuW - 8, clientX));
            const y = Math.max(8, Math.min(window.innerHeight - estH - 8, clientY));
            setCtxMenu({ x, y, items });
        };

        const onHostCtx = (e) => {
            // Only intercept clicks on our custom overlay legend pills (not inside the TV iframe)
            if (e.target && String(e.target.tagName || "").toUpperCase() === "IFRAME") return;
            e.preventDefault();
            e.stopPropagation();
            openMenuAt(e.clientX, e.clientY);
        };
        host.addEventListener("contextmenu", onHostCtx);

        const closeMenu = () => setCtxMenu(null);
        const onKey = (e) => {
            if (e.key === "Escape") setCtxMenu(null);
        };
        window.addEventListener("keydown", onKey);
        window.addEventListener("resize", closeMenu);

        return () => {
            host.removeEventListener("contextmenu", onHostCtx);
            window.removeEventListener("keydown", onKey);
            window.removeEventListener("resize", closeMenu);
        };
    }, []);

    const activateFixedRangeVp = useCallback(() => {
        toggleOrderFlowTool({
            id: "of_vr_vp",
            label: "Fixed Range VP",
            tvName: "Volume Profile Visible Range",
            forceOverlay: true,
        });
    }, [toggleOrderFlowTool]);

    const toggleHideCandles = useCallback(() => {
        const chart = getActiveChart();
        const nextHidden = !candlesHidden;
        setCandlesHidden(nextHidden);
        if (!chart) return;
        try {
            if (typeof chart.getSeries === "function") {
                const mainSeries = chart.getSeries();
                if (mainSeries && typeof mainSeries.setVisible === "function") {
                    mainSeries.setVisible(!nextHidden);
                    return;
                }
            }
            if (typeof chart.applyOverrides === "function") {
                chart.applyOverrides({
                    "mainSeriesProperties.visible": !nextHidden,
                });
            }
        } catch (e) {
            console.warn("[TradingViewChart] toggleHideCandles failed:", e);
        }
    }, [candlesHidden, getActiveChart]);

    // Single-key VolumeLens-style Order Flow shortcuts (V/D/C/B/F/S/A/M/R/H)
    useEffect(() => {
        const onOrderFlowShortcut = (e) => {
            if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
            const el = e.target;
            const tag = el?.tagName?.toLowerCase();
            if (tag === "input" || tag === "textarea" || tag === "select" || el?.isContentEditable) return;
            if (indicatorsOpen || symbolSearchOpen || footprintViewOpen) return;
            const k = e.key.toUpperCase();
            if (k === "R") {
                e.preventDefault();
                activateFixedRangeVp();
                return;
            }
            if (k === "H") {
                e.preventDefault();
                toggleHideCandles();
                return;
            }
            if (k === "M") {
                e.preventDefault();
                setMtfPanelOpen((v) => !v);
                return;
            }
            const hit = ORDER_FLOW_STUDIES.find((o) => o.shortcut === k);
            if (hit) {
                e.preventDefault();
                toggleOrderFlowTool(hit);
            }
        };
        window.addEventListener("keydown", onOrderFlowShortcut);
        return () => window.removeEventListener("keydown", onOrderFlowShortcut);
    }, [activateFixedRangeVp, toggleHideCandles, toggleOrderFlowTool, indicatorsOpen, symbolSearchOpen, footprintViewOpen]);

    const toggleFavoriteTimeframe = useCallback((tv) => {
        setFavTimeframes((prev) => {
            const exists = prev.includes(tv);
            const next = exists ? prev.filter((t) => t !== tv) : [...prev, tv];
            next.sort((a, b) => TV_INTERVAL_ORDER.indexOf(a) - TV_INTERVAL_ORDER.indexOf(b));
            writeFavTimeframes(next);
            return next;
        });
    }, []);

    const pinnedIntervals = favTimeframes.map((tv) => ({ tv, label: formatTvResLabel(tv) }));

    const exitReplay = useCallback(
        (resetChart = true) => {
            replayCutoffSecRef.current = null;
            replayBarsRef.current = [];
            replayIdxRef.current = 0;
            replayPrevIdxRef.current = null;
            setReplayPlaying(false);
            setReplaySpeedMenuOpen(false);
            setReplaySelecting(false);
            setReplayActive(false);
            if (resetChart) {
                try {
                    datafeedRef.current?.resetCache?.();
                    getActiveChart()?.resetData?.();
                } catch {
                    /* safe */
                }
            }
        },
        [getActiveChart]
    );

    const applyResolution = useCallback(
        (res) => {
            const normalized = normalizeToTvResolution(res);
            if (replayCutoffSecRef.current != null) exitReplay(false);
            lastAppliedResRef.current = normalized;
            setActiveRes(normalized);
            setTfOpen(false);
            const chart = getActiveChart();
            if (chart && typeof chart.setResolution === "function") {
                try {
                    chart.setResolution(normalized);
                } catch (e) {
                    console.warn("[TradingViewChart] setResolution failed:", e);
                }
            }
        },
        [getActiveChart, exitReplay]
    );

    useEffect(() => {
        let cancelled = false;
        loadTvScript().then((res) => {
            if (!cancelled) setLibStatus(res);
        });
        return () => {
            cancelled = true;
        };
    }, []);

    const cleanSymbol = (localSymbol || symbol || "NIFTY").trim().toUpperCase();
    const normalizedInterval = normalizeToTvResolution(activeRes);

    const handleSelectSymbol = useCallback(
        (nextSym) => {
            const up = String(nextSym || "").trim().toUpperCase();
            if (!up) return;
            if (replayCutoffSecRef.current != null) exitReplay(false);
            setLocalSymbol(up);
            if (typeof onSymbolChange === "function") {
                onSymbolChange(up);
            }
        },
        [onSymbolChange, exitReplay]
    );

    const applyChartStyle = useCallback(
        (styleId) => {
            const nextStyle = String(styleId);
            lastAppliedStyleRef.current = nextStyle;
            setActiveChartStyle(nextStyle);
            setStyleOpen(false);
            const chart = getActiveChart();
            if (chart && typeof chart.setChartType === "function") {
                try {
                    chart.setChartType(Number(nextStyle));
                } catch {
                    /* safe */
                }
            }
        },
        [getActiveChart]
    );

    const applyLayout = useCallback(
        (layoutId) => {
            setInternalLayout(layoutId);
            setLayoutOpen(false);
            if (typeof onLayoutChange === "function") {
                onLayoutChange(layoutId);
                return;
            }
            if (!widgetRef.current || !chartReadyRef.current) return;
            try {
                if (typeof widgetRef.current.setLayout === "function") {
                    widgetRef.current.setLayout(layoutId);
                }
            } catch (e) {
                console.warn("[TradingViewChart] setLayout error:", e);
            }
        },
        [onLayoutChange]
    );

    const handleUndo = useCallback(() => {
        try {
            getActiveChart()?.executeActionById?.("undo");
        } catch {
            /* safe */
        }
    }, [getActiveChart]);

    const handleRedo = useCallback(() => {
        try {
            getActiveChart()?.executeActionById?.("redo");
        } catch {
            /* safe */
        }
    }, [getActiveChart]);

    const handleSettings = useCallback(() => {
        try {
            getActiveChart()?.executeActionById?.("chartProperties");
        } catch {
            /* safe */
        }
    }, [getActiveChart]);

    const handleSaveChart = useCallback(() => {
        if (!widgetRef.current || !chartReadyRef.current || typeof widgetRef.current.save !== "function") {
            return;
        }
        try {
            widgetRef.current.save((state) => {
                try {
                    localStorage.setItem(`bazaar_tv_layout_${contextKey}`, JSON.stringify(state));
                    setSaveToast("Saved");
                } catch {
                    setSaveToast("Failed");
                }
                setTimeout(() => setSaveToast(""), 1800);
            });
        } catch {
            setSaveToast("Failed");
            setTimeout(() => setSaveToast(""), 1800);
        }
    }, [contextKey]);

    const handleScreenshot = useCallback(async () => {
        try {
            if (widgetRef.current && typeof widgetRef.current.takeClientScreenshot === "function") {
                const canvas = await widgetRef.current.takeClientScreenshot();
                if (canvas) {
                    const url = canvas.toDataURL("image/png");
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = `${cleanSymbol}_${normalizedInterval}.png`;
                    a.click();
                }
            }
        } catch {
            /* safe */
        }
    }, [cleanSymbol, normalizedInterval]);

    const handleFullscreen = useCallback(() => {
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
            setIsCssFullscreen(false);
            return;
        }
        setIsCssFullscreen((prev) => {
            const next = !prev;
            setTimeout(() => window.dispatchEvent(new Event("resize")), 60);
            return next;
        });
    }, []);

    // Zero-flicker Bar Replay controls (StockMojo-style inline toolbar mode)
    const REPLAY_SPEEDS = [
        { mult: 1, ms: 1000, desc: "1 bar/sec" },
        { mult: 2, ms: 500, desc: "2 bars/sec" },
        { mult: 3, ms: 330, desc: "3 bars/sec" },
        { mult: 5, ms: 200, desc: "5 bars/sec" },
        { mult: 10, ms: 100, desc: "10 bars/sec" },
    ];

    const showReplayHint = useCallback((msg) => {
        setReplayHint(msg);
        if (replayHintTimerRef.current) clearTimeout(replayHintTimerRef.current);
        replayHintTimerRef.current = setTimeout(() => setReplayHint(""), 2200);
    }, []);

    useEffect(() => () => {
        if (replayHintTimerRef.current) clearTimeout(replayHintTimerRef.current);
    }, []);

    // Close speed dropdown on outside click
    useEffect(() => {
        if (!replaySpeedMenuOpen) return;
        const onDown = (e) => {
            if (replaySpeedMenuRef.current?.contains(e.target)) return;
            setReplaySpeedMenuOpen(false);
        };
        document.addEventListener("mousedown", onDown);
        return () => document.removeEventListener("mousedown", onDown);
    }, [replaySpeedMenuOpen]);

    // Apply replay index: pushes forward bars live with ZERO resetData() flicker;
    // only resets (from in-memory snapshot!) when jumping backward or entering Replay.
    const applyReplayIndex = useCallback(
        (idx, forceReset = false) => {
            const bars = replayBarsRef.current.length ? replayBarsRef.current : loadedBarsRef.current;
            if (!bars.length) return;
            const prevIdx = replayIdxRef.current;
            const clamped = Math.max(5, Math.min(bars.length - 1, idx));
            replayIdxRef.current = clamped;
            setReplayIdx(clamped);
            setReplayTotal(bars.length);
            replayCutoffSecRef.current = Math.floor(bars[clamped].time / 1000);

            if (!forceReset && clamped > prevIdx && clamped - prevIdx <= 40 && datafeedRef.current?.pushReplayBar) {
                let allPushed = true;
                for (let k = prevIdx + 1; k <= clamped; k++) {
                    if (!datafeedRef.current.pushReplayBar(bars[k])) {
                        allPushed = false;
                        break;
                    }
                }
                if (allPushed) return;
            }
            try {
                datafeedRef.current?.resetCache?.();
                getActiveChart()?.resetData?.();
            } catch {
                /* safe */
            }
        },
        [getActiveChart]
    );

    const stepReplayNext = useCallback(() => {
        const bars = replayBarsRef.current;
        if (!bars.length) return;
        if (replayIdxRef.current + 1 >= bars.length) {
            setReplayPlaying(false);
            showReplayHint("End of replay");
            return;
        }
        applyReplayIndex(replayIdxRef.current + 1, false);
    }, [applyReplayIndex, showReplayHint]);

    const stepReplayPrev = useCallback(() => {
        if (replayIdxRef.current <= 5) return;
        setReplayPlaying(false);
        applyReplayIndex(replayIdxRef.current - 1, true);
    }, [applyReplayIndex]);

    // Enter TradingView-style Cut Mode: shows full chart + draggable scissors vertical line
    const enterReplayCutMode = useCallback(
        (fromActiveReplay = false) => {
            if (fromActiveReplay && replayBarsRef.current.length >= 6) {
                replayPrevIdxRef.current = replayIdxRef.current;
                setReplayPlaying(false);
                setReplaySpeedMenuOpen(false);
                setReplaySelecting(true);
                replayCutoffSecRef.current = null;
                try {
                    datafeedRef.current?.resetCache?.();
                    getActiveChart()?.resetData?.();
                } catch {
                    /* safe */
                }
                return;
            }
            const seriesKey = `${cleanSymbol}|${normalizedInterval}`;
            const rawBars = barsBySeriesRef.current.get(seriesKey) || loadedBarsRef.current;
            if (!Array.isArray(rawBars) || rawBars.length < 6) {
                showReplayHint("Wait for chart bars to load...");
                return;
            }
            replayBarsRef.current = [...rawBars].sort((a, b) => a.time - b.time);
            replayPrevIdxRef.current = null;
            setReplayTotal(replayBarsRef.current.length);
            setReplayPlaying(false);
            setReplaySpeedMenuOpen(false);
            setReplaySelecting(true);
        },
        [cleanSymbol, normalizedInterval, getActiveChart, showReplayHint]
    );

    // Commit chosen candle index from Cut Mode overlay -> immediately slice chart & start Replay!
    const commitReplayCut = useCallback(
        (idx) => {
            const bars = replayBarsRef.current;
            if (!bars.length) return;
            const clamped = Math.max(5, Math.min(bars.length - 1, idx));
            replayPrevIdxRef.current = null;
            setReplaySelecting(false);
            setReplayActive(true);
            setReplayPlaying(false);
            applyReplayIndex(clamped, true);
        },
        [applyReplayIndex]
    );

    const cancelReplayCut = useCallback(() => {
        if (replayPrevIdxRef.current != null && replayBarsRef.current.length >= 6) {
            const restoreIdx = replayPrevIdxRef.current;
            replayPrevIdxRef.current = null;
            setReplaySelecting(false);
            applyReplayIndex(restoreIdx, true);
            return;
        }
        exitReplay(false);
    }, [applyReplayIndex, exitReplay]);

    const toggleReplay = useCallback(() => {
        if (replaySelecting) {
            cancelReplayCut();
            return;
        }
        if (replayActive) {
            exitReplay(true);
            return;
        }
        enterReplayCutMode(false);
    }, [replaySelecting, replayActive, cancelReplayCut, exitReplay, enterReplayCutMode]);

    // Auto-play interval synced to chosen speed multiplier (zero HTTP, zero flicker!)
    useEffect(() => {
        if (!replayActive || !replayPlaying || replaySelecting) return;
        const speedObj = REPLAY_SPEEDS.find((s) => s.mult === replaySpeed) || REPLAY_SPEEDS[3];
        const id = setInterval(() => {
            const bars = replayBarsRef.current;
            const next = replayIdxRef.current + 1;
            if (!bars.length || next >= bars.length) {
                setReplayPlaying(false);
                showReplayHint("Replay finished");
                return;
            }
            applyReplayIndex(next, false);
        }, speedObj.ms);
        return () => clearInterval(id);
    }, [replayActive, replayPlaying, replaySelecting, replaySpeed, applyReplayIndex, showReplayHint]);

    // Pro keyboard shortcuts during Replay / Cut Mode: Space = Play/Pause, ←/→ = Step, Esc = Cancel/Exit
    useEffect(() => {
        if (!replayActive && !replaySelecting) return;
        const onKey = (e) => {
            const tag = e.target?.tagName;
            if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
            if (e.key === "Escape") {
                if (replaySelecting) cancelReplayCut();
                else if (replaySpeedMenuOpen) setReplaySpeedMenuOpen(false);
                else exitReplay(true);
            } else if (replaySelecting) {
                return;
            } else if (e.key === " ") {
                e.preventDefault();
                setReplayPlaying((v) => {
                    if (!v && replayIdxRef.current >= replayBarsRef.current.length - 1) {
                        const startIdx = Math.max(5, replayBarsRef.current.length - 30);
                        applyReplayIndex(startIdx, true);
                    }
                    return !v;
                });
            } else if (e.key === "ArrowRight") {
                e.preventDefault();
                setReplayPlaying(false);
                stepReplayNext();
            } else if (e.key === "ArrowLeft") {
                e.preventDefault();
                stepReplayPrev();
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [replayActive, replaySelecting, replaySpeedMenuOpen, cancelReplayCut, exitReplay, stepReplayNext, stepReplayPrev, applyReplayIndex]);

    // Single helper giving ALL custom overlays (FVG, OB, PDH/PDL, Auto Fib, AVWAP, Big Trades)
    // zero-future-leak bars during Replay!
    const getVisibleSeriesBars = useCallback(() => {
        if (replayActive && !replaySelecting && replayBarsRef.current.length > 0) {
            return replayBarsRef.current.slice(0, replayIdxRef.current + 1);
        }
        return barsBySeriesRef.current.get(`${cleanSymbol}|${normalizedInterval}`) || loadedBarsRef.current;
    }, [replayActive, replaySelecting, cleanSymbol, normalizedInterval]);

    useEffect(() => {
        pendingChartStyleRef.current = chartStyle;
        pendingSymbolRef.current = cleanSymbol;
        pendingIntervalRef.current = normalizedInterval;
        compareSymbolRef.current = compareSymbol;
        const barKey = `${cleanSymbol}|${normalizedInterval}`;
        if (loadedBarsKeyRef.current !== barKey) {
            loadedBarsKeyRef.current = barKey;
            loadedBarsRef.current = [];
        }
    }, [chartStyle, cleanSymbol, normalizedInterval, compareSymbol]);

    // 1. IN-PLACE CHART STYLE SWITCHER
    useEffect(() => {
        if (!widgetRef.current || !chartReadyRef.current) return;
        const nextStyle = String(chartStyle || 1);
        if (lastAppliedStyleRef.current === nextStyle) return;
        lastAppliedStyleRef.current = nextStyle;
        try {
            const chart =
                typeof widgetRef.current.activeChart === "function"
                    ? widgetRef.current.activeChart()
                    : typeof widgetRef.current.chart === "function"
                      ? widgetRef.current.chart()
                      : null;
            if (chart && typeof chart.setChartType === "function") {
                chart.setChartType(Number(nextStyle));
            }
        } catch (e) {
            console.warn("[TradingViewChart] setChartType error:", e);
        }
    }, [chartStyle]);

    // 2. IN-PLACE SYMBOL SWITCHER (only fires when symbol itself actually changed)
    useEffect(() => {
        if (!widgetRef.current || !chartReadyRef.current) return;
        if (lastAppliedSymbolRef.current === cleanSymbol) return;
        lastAppliedSymbolRef.current = cleanSymbol;
        const targetRes = lastAppliedResRef.current || normalizedInterval;
        try {
            if (typeof widgetRef.current.setSymbol === "function") {
                widgetRef.current.setSymbol(cleanSymbol, targetRes);
            } else {
                const chart = typeof widgetRef.current.activeChart === "function" ? widgetRef.current.activeChart() : null;
                if (chart && typeof chart.setSymbol === "function") {
                    chart.setSymbol(cleanSymbol);
                }
            }
        } catch (e) {
            console.warn("[TradingViewChart] setSymbol error:", e);
        }
    }, [cleanSymbol]); // eslint-disable-line react-hooks/exhaustive-deps

    // 3. IN-PLACE RESOLUTION SWITCHER (only fires when resolution wasn't already applied)
    useEffect(() => {
        if (!widgetRef.current || !chartReadyRef.current) return;
        if (lastAppliedResRef.current === normalizedInterval) return;
        lastAppliedResRef.current = normalizedInterval;
        try {
            const chart =
                typeof widgetRef.current.activeChart === "function"
                    ? widgetRef.current.activeChart()
                    : typeof widgetRef.current.chart === "function"
                      ? widgetRef.current.chart()
                      : null;
            if (chart && typeof chart.setResolution === "function") {
                chart.setResolution(normalizedInterval);
            }
        } catch (e) {
            console.warn("[TradingViewChart] setResolution error:", e);
        }
    }, [normalizedInterval]);

    // 4. IN-PLACE THEME SWITCHER (Light / Dark / Ocean)
    useEffect(() => {
        if (!widgetRef.current || !chartReadyRef.current) return;
        try {
            const applyPaneOverrides = () => {
                try {
                    const chart = typeof widgetRef.current.activeChart === "function" ? widgetRef.current.activeChart() : null;
                    if (chart && typeof chart.applyOverrides === "function") {
                        chart.applyOverrides({
                            ...buildPaneOverrides(theme),
                            "scalesProperties.fontSize": window.innerWidth >= 2200 ? 13 : window.innerWidth >= 1600 ? 12 : 11,
                        });
                    }
                    applyIframeThemeCss(containerRef.current, theme);
                } catch (e) {
                    console.warn("[TradingViewChart] applyOverrides error:", e);
                }
            };

            applyIframeThemeCss(containerRef.current, theme);
            if (typeof widgetRef.current.changeTheme === "function") {
                const result = widgetRef.current.changeTheme(isDark ? "dark" : "light");
                if (result && typeof result.then === "function") {
                    result.then(applyPaneOverrides).catch(applyPaneOverrides);
                } else {
                    applyPaneOverrides();
                }
            } else {
                applyPaneOverrides();
            }
        } catch (e) {
            console.warn("[TradingViewChart] changeTheme error:", e);
        }
    }, [theme, isDark]);

    // 5. MOUNT TRADINGVIEW WIDGET ONCE
    useEffect(() => {
        if (!libStatus?.ok || !containerRef.current || !window.TradingView) return;
        if (widgetRef.current) return;

        chartReadyRef.current = false;
        if (containerRef.current) {
            containerRef.current.innerHTML = "";
            containerRef.current.id = containerId;
        }

        const isLocal = libStatus.isLocal;

        try {
            let widget;
            // Guard: remember that library is loaded strictly from local /charting_library/
            if (isLocal) {
                const datafeed = createBazaarDatafeed({
                    getReplayCutoff: () => replayCutoffSecRef.current,
                    getReplayBars: () => replayBarsRef.current,
                    onBarsLoaded: (bars, sym, res) => {
                        if (replayCutoffSecRef.current != null || !Array.isArray(bars) || !bars.length) return;
                        const activeKey = `${pendingSymbolRef.current}|${pendingIntervalRef.current}`;
                        const incomingKey =
                            sym && res
                                ? `${String(sym).trim().toUpperCase()}|${normalizeToTvResolution(res)}`
                                : activeKey;
                        // Always store bars under their own symbol|resolution key so switching
                        // BANKNIFTY -> NIFTY never loses NIFTY's cached overlay bars!
                        const prevSeries = barsBySeriesRef.current.get(incomingKey) || [];
                        const merged = new Map(prevSeries.map((b) => [b.time, b]));
                        bars.forEach((b) => merged.set(b.time, b));
                        const sorted = [...merged.values()].sort((a, b) => a.time - b.time);
                        barsBySeriesRef.current.set(incomingKey, sorted);
                        if (barsBySeriesRef.current.size > 12) {
                            const oldest = barsBySeriesRef.current.keys().next().value;
                            barsBySeriesRef.current.delete(oldest);
                        }
                        if (incomingKey === activeKey) {
                            loadedBarsKeyRef.current = activeKey;
                            loadedBarsRef.current = sorted;
                            setReplayTotal(sorted.length);
                        }
                    },
                });
                datafeedRef.current = datafeed;

                const savedLayout = restoreSavedLayout ? readSavedTvLayout(contextKey) : null;
                lastAppliedSymbolRef.current = cleanSymbol;
                lastAppliedResRef.current = normalizedInterval;
                lastAppliedStyleRef.current = String(pendingChartStyleRef.current || "1");

                widget = new window.TradingView.widget({
                    autosize: true,
                    symbol: cleanSymbol,
                    interval: normalizedInterval,
                    container: containerId,
                    datafeed: datafeed,
                    library_path: "/charting_library/",
                    locale: "en",
                    timezone: "Asia/Kolkata",
                    theme: isDark ? "dark" : "light",
                    fullscreen: false,
                    ...(savedLayout ? { saved_data: savedLayout } : {}),
                    studies: savedLayout || persistedRef.current?.hasSaved ? [] : studies,
                    custom_indicators_getter: (PineJS) => Promise.resolve(buildCustomIndicators(PineJS)),
                    client_id: "bazaar_sync",
                    user_id: `public_trader_${contextKey}`,
                    auto_save_delay: 1,
                    symbol_search_request_delay: 150,
                    disabled_features: [
                        "header_widget",
                        "header_saveload",
                        "display_market_status",
                        "widget_logo",
                        "show_animated_logo",
                        "link_to_tradingview",
                    ],
                    enabled_features: [
                        "study_dialog_search_control",
                        "use_localstorage_for_settings",
                        "items_favoriting",
                        "header_in_fullscreen_mode",
                        "side_toolbar_in_fullscreen_mode",
                    ],
                    overrides: {
                        ...buildPaneOverrides(theme),
                        "scalesProperties.fontSize": window.innerWidth >= 2200 ? 13 : window.innerWidth >= 1600 ? 12 : 11,
                    },
                    context_menu: {
                        items_processor: (items, actionsFactory) => {
                            try {
                                const list = Array.isArray(items) ? [...items] : [];
                                const allRemovable = getRemovableIndicatorsRef.current?.() || [];
                                const removeIdx = list.findIndex((item) => {
                                    if (!item || typeof item.getState !== "function") return false;
                                    const st = item.getState();
                                    const label = String(st?.label || "").trim();
                                    const actionId = String(st?.actionId || "");
                                    if (/drawing/i.test(label) || /drawing/i.test(actionId)) return false;
                                    return (
                                        /^remove\s+(\d+\s+)?indicators?$/i.test(label) ||
                                        /removeallindicators|removeallstudies/i.test(actionId)
                                    );
                                });
                                if (removeIdx === -1) return Promise.resolve(list);

                                const origItem = list[removeIdx];
                                const origState = origItem.getState?.() || {};
                                const origDisabled = Boolean(origState.disabled);
                                const origLabel = String(origState.label || "Remove indicators").trim() || "Remove indicators";

                                if (allRemovable.length === 0 && origDisabled) {
                                    return Promise.resolve(list);
                                }

                                const removeAllAction = actionsFactory.createAction({
                                    actionId: "BazaarSync.RemoveAllIndicators",
                                    label: origLabel,
                                    disabled: false,
                                    onExecute: () => {
                                        // 1. Remove all custom Bazaar Sync overlays (PDH/PDL, Prev 15m Close, FVG, Order Blocks, Auto Fib, Anchored VWAP)
                                        const latestItems = getRemovableIndicatorsRef.current?.() || [];
                                        for (const entry of latestItems) {
                                            if (entry.isCustomOverlay) {
                                                try { entry.onRemove?.(); } catch { /* ignore */ }
                                            }
                                        }
                                        // 2. Remove all native TradingView studies (Volume, RSI, MACD, EMA, etc.)
                                        if (!origDisabled && typeof origItem.execute === "function") {
                                            try { origItem.execute(); } catch { /* ignore */ }
                                        } else {
                                            for (const entry of latestItems) {
                                                if (!entry.isCustomOverlay) {
                                                    try { entry.onRemove?.(); } catch { /* ignore */ }
                                                }
                                            }
                                        }
                                        // 3. Sweep & sync React badge counts shortly after
                                        setTimeout(() => {
                                            try {
                                                const ch = widgetRef.current?.activeChart?.();
                                                if (ch) syncStudiesFromChartRef.current?.(ch);
                                            } catch { /* ignore */ }
                                        }, 80);
                                    },
                                });

                                const nextList = [...list];
                                const replacement = [removeAllAction];
                                // Add compact single-indicator submenu when >= 2 indicators/overlays are active
                                if (allRemovable.length >= 2) {
                                    const subItems = allRemovable.map((entry) =>
                                        actionsFactory.createAction({
                                            actionId: `BazaarSync.Remove.${entry.key}`,
                                            label: entry.label,
                                            disabled: false,
                                            onExecute: () => {
                                                try { entry.onRemove?.(); } catch { /* ignore */ }
                                                setTimeout(() => {
                                                    try {
                                                        const ch = widgetRef.current?.activeChart?.();
                                                        if (ch) syncStudiesFromChartRef.current?.(ch);
                                                    } catch { /* ignore */ }
                                                }, 80);
                                            },
                                        })
                                    );
                                    replacement.push(
                                        actionsFactory.createAction({
                                            actionId: "BazaarSync.RemoveSingleIndicator",
                                            label: "Remove single indicator",
                                            disabled: false,
                                            subItems,
                                        })
                                    );
                                }
                                nextList.splice(removeIdx, 1, ...replacement);
                                return Promise.resolve(nextList);
                            } catch (err) {
                                console.warn("[TradingViewChart] context_menu items_processor error:", err);
                                return Promise.resolve(items);
                            }
                        },
                    },
                    studies_overrides: {
                        "volume.volume.color.0": "#ff1744",
                        "volume.volume.color.1": "#00c853",
                        "volume.volume.transparency": 25,
                        "volume profile visible range.developing poc.color": "#ffb300",
                        "volume profile visible range.developing va high.color": "#2979ff",
                        "volume profile visible range.developing va low.color": "#c084fc",
                    },
                });

                widget.onChartReady(() => {
                    chartReadyRef.current = true;
                    try {
                        const chart = widget.activeChart();
                        stripAutoFootprintStudies(chart);
                        setFootprintViewOpen(false);
                        if (savedLayout && chart) {
                            try {
                                const restoredSym = typeof chart.symbol === "function" ? String(chart.symbol() || "").trim().toUpperCase() : "";
                                if (restoredSym) {
                                    lastAppliedSymbolRef.current = restoredSym;
                                    setLocalSymbol(restoredSym);
                                    if (typeof onSymbolChangeRef.current === "function") {
                                        onSymbolChangeRef.current(restoredSym);
                                    }
                                }
                                const restoredRes = typeof chart.resolution === "function" ? normalizeToTvResolution(chart.resolution()) : "";
                                if (restoredRes) {
                                    lastAppliedResRef.current = restoredRes;
                                    setActiveRes(restoredRes);
                                }
                            } catch {
                                /* safe */
                            }
                        }
                        try {
                            if (typeof widget.subscribe === "function") {
                                widget.subscribe("onAutoSaveNeeded", () => {
                                    scheduleAutoSave();
                                });
                                widget.subscribe("study_event", (_entityId, eventType) => {
                                    if (eventType === "create" || eventType === "remove") {
                                        setTimeout(() => {
                                            if (studiesRestoredRef.current) {
                                                syncStudiesFromChart(chart);
                                                scheduleAutoSave();
                                            }
                                        }, 40);
                                    }
                                });
                            }
                            if (chart && typeof chart.onIntervalChanged === "function") {
                                chart.onIntervalChanged().subscribe(null, (nextInterval) => {
                                    const norm = normalizeToTvResolution(nextInterval);
                                    if (norm && norm !== lastAppliedResRef.current) {
                                        lastAppliedResRef.current = norm;
                                        setActiveRes(norm);
                                    }
                                });
                            }
                            if (chart && typeof chart.onSymbolChanged === "function") {
                                chart.onSymbolChanged().subscribe(null, () => {
                                    try {
                                        const nextSym = String(chart.symbol?.() || "").trim().toUpperCase();
                                        if (nextSym && nextSym !== lastAppliedSymbolRef.current) {
                                            lastAppliedSymbolRef.current = nextSym;
                                            setLocalSymbol(nextSym);
                                            if (typeof onSymbolChangeRef.current === "function") {
                                                onSymbolChangeRef.current(nextSym);
                                            }
                                        }
                                    } catch {
                                        /* safe */
                                    }
                                });
                            }
                        } catch {
                            /* safe */
                        }
                        if (chart && typeof chart.applyOverrides === "function") {
                            chart.applyOverrides({
                                ...buildPaneOverrides(theme),
                                "scalesProperties.fontSize": window.innerWidth >= 2200 ? 13 : window.innerWidth >= 1600 ? 12 : 11,
                            });
                        }
                        applyIframeThemeCss(containerRef.current, theme);
                        try {
                            const priceScale = chart?.getPanes?.()[0]?.getMainSourcePriceScale?.();
                            if (priceScale && typeof priceScale.setMode === "function") {
                                priceScale.setMode(0);
                            }
                        } catch {
                            /* safe */
                        }
                        if (chart && pendingChartStyleRef.current && !savedLayout) {
                            lastAppliedStyleRef.current = String(pendingChartStyleRef.current);
                            chart.setChartType(Number(pendingChartStyleRef.current));
                        }
                        if (pendingSymbolRef.current && pendingSymbolRef.current !== lastAppliedSymbolRef.current && !savedLayout) {
                            lastAppliedSymbolRef.current = pendingSymbolRef.current;
                            if (typeof widget.setSymbol === "function") {
                                widget.setSymbol(pendingSymbolRef.current, pendingIntervalRef.current);
                            }
                        }
                        if (chart && compareSymbolRef.current) {
                            Promise.resolve(chart.createStudy("Overlay", false, false, { symbol: compareSymbolRef.current })).catch((e) =>
                                console.warn("[TradingViewChart] compare overlay failed:", e)
                            );
                        }
                        if (persistedRef.current?.candlesHidden && typeof chart.getSeries === "function") {
                            try {
                                chart.getSeries()?.setVisible?.(false);
                            } catch {
                                /* safe */
                            }
                        }
                        setTimeout(() => {
                            stripAutoFootprintStudies(chart);
                            setFootprintViewOpen(false);
                            const existing = syncStudiesFromChart(chart) || {};
                            // ALWAYS restore persisted indicatorIds (including custom overlays like FVG & Order Blocks
                            // AND any native indicator missing from TradingView's savedLayout snapshot!).
                            const savedIds = persistedRef.current?.hasSaved && Array.isArray(persistedRef.current.indicatorIds)
                                ? persistedRef.current.indicatorIds
                                : Array.isArray(defaultExtraIndicators) && defaultExtraIndicators.length
                                  ? defaultExtraIndicators
                                  : null;
                            if (!savedIds || !savedIds.length) {
                                studiesRestoredRef.current = true;
                                return;
                            }
                            const pending = savedIds.filter(
                                (id) => existing[id] == null && id !== "of_footprint"
                            );
                            if (!pending.length) {
                                studiesRestoredRef.current = true;
                                return;
                            }
                            const restoredMap = { ...existing };
                            const promises = pending.map((id) => {
                                if (id === "fvg") {
                                    restoredMap.fvg = "bs_fvg_overlay";
                                    return Promise.resolve();
                                }
                                if (id === "order_blocks") {
                                    restoredMap.order_blocks = "bs_ob_overlay";
                                    return Promise.resolve();
                                }
                                if (id === "prev_day_hl") {
                                    restoredMap.prev_day_hl = "bs_pdh_overlay";
                                    return Promise.resolve();
                                }
                                if (id === "auto_fib") {
                                    restoredMap.auto_fib = "bs_fib_overlay";
                                    return Promise.resolve();
                                }
                                if (id === "anchored_vwap") {
                                    restoredMap.anchored_vwap = "bs_avwap_overlay";
                                    return Promise.resolve();
                                }
                                if (id === "of_vr_vp") {
                                    restoredMap.of_vr_vp = "bs_frvp_overlay";
                                    return Promise.resolve();
                                }
                                const spec =
                                    ORDER_FLOW_STUDIES.find((o) => o.id === id) ||
                                    INDICATORS.find((i) => i.id === id);
                                if (!spec || typeof chart.createStudy !== "function") return Promise.resolve();
                                try {
                                    const res = chart.createStudy(spec.tvName, !!spec.forceOverlay, false, {});
                                    if (res && typeof res.then === "function") {
                                        return res
                                            .then((eid) => {
                                                if (eid != null) restoredMap[spec.id] = eid;
                                            })
                                            .catch(() => {});
                                    }
                                    if (res != null) restoredMap[spec.id] = res;
                                } catch {
                                    /* safe */
                                }
                                return Promise.resolve();
                            });
                            Promise.all(promises).finally(() => {
                                setActiveStudies((prev) => ({ ...prev, ...restoredMap }));
                                studiesRestoredRef.current = true;
                            });
                        }, 160);
                    } catch {
                        /* safe */
                    }
                });
            } else {
                const isCrypto = ["BTC", "ETH", "SOL", "BTCUSDT", "ETHUSDT", "SOLUSDT"].includes(cleanSymbol);
                const tvSymbol = isCrypto
                    ? `BINANCE:${cleanSymbol.replace("USDT", "")}USDT`
                    : cleanSymbol.startsWith("NSE:")
                      ? cleanSymbol
                      : `NSE:${cleanSymbol}`;
                widget = new window.TradingView.widget({
                    autosize: true,
                    symbol: tvSymbol,
                    interval: normalizedInterval,
                    timezone: "Asia/Kolkata",
                    theme: isDark ? "dark" : "light",
                    style: String(chartStyle || "1"),
                    locale: "in",
                    toolbar_bg: isDark ? "#0b1420" : "#ffffff",
                    enable_publishing: false,
                    allow_symbol_change: true,
                    container_id: containerId,
                    hide_side_toolbar: false,
                    hide_legend: false,
                    save_image: true,
                    withdateranges: false,
                    details: false,
                    hotlist: false,
                    calendar: false,
                    show_popup_button: false,
                    disabled_features: ["widget_logo", "show_animated_logo", "link_to_tradingview"],
                    studies: studies,
                });
            }

            widgetRef.current = widget;
        } catch (err) {
            console.error("[TradingViewChart] Widget init error:", err);
        }

        return () => {
            try {
                datafeedRef.current?.cleanup?.();
            } catch {
                /* safe */
            }
            try {
                if (widgetRef.current && typeof widgetRef.current.remove === "function") {
                    widgetRef.current.remove();
                }
            } catch {
                /* safe */
            }
            widgetRef.current = null;
            chartReadyRef.current = false;
            studiesRestoredRef.current = false;
            lastAppliedSymbolRef.current = null;
            lastAppliedResRef.current = null;
            lastAppliedStyleRef.current = null;
            setActiveStudies({});
        };
    }, [libStatus]); // eslint-disable-line react-hooks/exhaustive-deps

    const activeOrderFlowCount =
        ORDER_FLOW_STUDIES.slice(0, 7).filter((o) => activeStudies[o.id] != null).length +
        (activeStudies.of_vr_vp != null ? 1 : 0) +
        (mtfPanelOpen ? 1 : 0);
    const enableAllOrderFlow = () => {
        for (const tool of ORDER_FLOW_STUDIES) {
            if (tool.id !== "prev_day_hl" && activeStudiesRef.current[tool.id] == null) {
                handleAddIndicator(tool);
            }
        }
        setOfUserVolume(true);
        setFootprintViewOpen(true);
    };

    if (libStatus && !libStatus.ok) {
        return (
            <div className="flex h-full min-h-[300px] flex-col items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50/50 p-6 text-center text-xs text-down">
                <span className="font-bold text-sm">Unable to connect to Chart Server</span>
                <span className="text-fg-muted">Please check your internet connection or local library files.</span>
            </div>
        );
    }

    if (!libStatus) {
        return (
            <div className="flex h-full min-h-[300px] flex-col items-center justify-center gap-3 bg-surface text-xs text-fg-muted">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" />
                <span className="font-semibold text-up">Loading Pro Chart Terminal…</span>
            </div>
        );
    }

    return (
        <div
            ref={wrapperRef}
            className={`flex flex-col flex-1 w-full bg-surface ${
                isCssFullscreen ? "fixed inset-0 z-[9999] !h-dvh !w-screen" : `relative z-0 isolate h-full ${className}`
            }`}
            style={{
                height: isCssFullscreen ? "100dvh" : height || "100%",
                width: isCssFullscreen ? "100vw" : "100%",
            }}
        >
            <style>{`
                .tradingview-widget-copyright { display: none !important; }
                .tv-embed-widget-wrapper__header { display: none !important; }
                #${containerId}, #${containerId} > div, #${containerId} iframe {
                    height: 100% !important;
                    min-height: 120px !important;
                    width: 100% !important;
                    min-width: 120px !important;
                }
            `}</style>

            {/* Transparent click/tap-away backdrop so clicking inside the TradingView iframe
                or anywhere outside closes Order flow / Timeframes / Candles / Layout menus immediately */}
            {libStatus.isLocal && (orderFlowOpen || tfOpen || styleOpen || layoutOpen || bigTradesSettingsOpen || deltaSettingsOpen) && (
                <div
                    className={`fixed inset-0 z-40 ${orderFlowOpen ? "bg-black/45 backdrop-blur-[1px] sm:bg-transparent sm:backdrop-blur-none" : ""}`}
                    onMouseDown={() => {
                        closeAllMenus();
                        setBigTradesSettingsOpen(false);
                        setDeltaSettingsOpen(false);
                    }}
                    onTouchStart={() => {
                        closeAllMenus();
                        setBigTradesSettingsOpen(false);
                        setDeltaSettingsOpen(false);
                    }}
                    aria-hidden="true"
                />
            )}

            {/* Native TradingView Header Toolbar */}
            {libStatus.isLocal && (
                <div
                    className={`font-tv relative flex items-center justify-between gap-1 px-1.5 sm:px-2 py-1 min-h-[38px] border-b shrink-0 z-50 overflow-x-auto no-scrollbar sm:overflow-visible ${
                        compactToolbar ? "tv-tb-compact !px-1 !gap-0.5" : ""
                    }`}
                    style={{
                        backgroundColor: "var(--tv-tb-bg)",
                        borderColor: "var(--tv-tb-divider)",
                        color: "var(--tv-tb-text)",
                    }}
                >
                    {/* Left Group: Symbol Search | Timeframes | Chart Style | Indicators | Order flow | Replay */}
                    <div className="flex shrink-0 items-center gap-0.5 min-w-0">
                        {/* Symbol Search (Native TradingView Left Slot) */}
                        <button
                            type="button"
                            onClick={() => setSymbolSearchOpen(true)}
                            data-testid="tv-symbol-change-pill"
                            title="Symbol Search"
                            className={`tv-btn gap-1 sm:gap-1.5 px-1.5 sm:px-2 ${
                                compactToolbar ? "max-w-[96px]" : "max-w-[125px] sm:max-w-[200px]"
                            }`}
                        >
                            <TvSearchIcon size={compactToolbar ? 13 : 15} className="shrink-0 opacity-85" />
                            <span
                                className={`truncate font-semibold leading-none tracking-tight ${
                                    compactToolbar ? "text-xs" : "text-xs sm:text-sm"
                                }`}
                            >
                                {formatReadableContract(cleanSymbol)}
                            </span>
                        </button>

                        <span className="tv-sep" aria-hidden="true" />

                        {/* Quick Timeframes + Dropdown */}
                        <div ref={tfMenuRef} className="relative flex items-center">
                            {!compactToolbar && (
                                <div className="hidden xl:inline-flex items-center">
                                    {pinnedIntervals.map((it) => {
                                        const isActive = normalizedInterval === it.tv;
                                        return (
                                            <button
                                                key={it.tv}
                                                type="button"
                                                onClick={() => applyResolution(it.tv)}
                                                className={`tv-btn px-2 text-sm leading-none tabular-nums ${
                                                    isActive ? "tv-btn-active font-medium" : "font-normal"
                                                }`}
                                            >
                                                {it.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}

                            <button
                                type="button"
                                onClick={() => {
                                    setTfOpen((v) => !v);
                                    setOrderFlowOpen(false);
                                    setStyleOpen(false);
                                    setLayoutOpen(false);
                                }}
                                aria-expanded={tfOpen}
                                title="Timeframe Interval"
                                className={`tv-btn gap-0.5 px-1.5 text-sm font-normal leading-none tabular-nums ${
                                    tfOpen ? "tv-btn-active" : ""
                                }`}
                            >
                                <span
                                    className={
                                        compactToolbar || !pinnedIntervals.some((it) => it.tv === normalizedInterval)
                                            ? "inline"
                                            : "xl:hidden"
                                    }
                                >
                                    {formatTvResLabel(normalizedInterval)}
                                </span>
                                <TvChevronDownIcon size={14} className="opacity-75" />
                            </button>

                            {tfOpen && (
                                <div className="tv-popup font-tv fixed left-2 right-2 top-[112px] sm:absolute sm:left-0 sm:right-auto sm:top-full sm:mt-1 z-50 sm:w-52 max-h-[70dvh] overflow-y-auto py-1.5 divide-y divide-[var(--tv-tb-divider)]">
                                    {TV_INTERVAL_GROUPS.map((grp) => {
                                        const isOpen = openTfGroups[grp.id];
                                        return (
                                            <div key={grp.id} className="py-1 first:pt-0 last:pb-0">
                                                <button
                                                    type="button"
                                                    onClick={() => setOpenTfGroups((p) => ({ ...p, [grp.id]: !p[grp.id] }))}
                                                    className="flex w-full items-center justify-between px-3 py-1 text-label font-normal uppercase leading-4 tracking-[0.4px] cursor-pointer"
                                                    style={{ color: "var(--tv-tb-text-muted)" }}
                                                >
                                                    <span>{grp.title}</span>
                                                    {isOpen ? <FiChevronUp size={12} /> : <FiChevronDown size={12} />}
                                                </button>
                                                {isOpen &&
                                                    grp.items.map((item) => {
                                                        const active = normalizedInterval === item.tv;
                                                        const isFav = favTimeframes.includes(item.tv);
                                                        return (
                                                            <div
                                                                key={item.tv}
                                                                className={`flex w-full items-center justify-between px-2 py-1 text-sm leading-5 ${
                                                                    active ? "tv-popup-item-active font-medium" : "tv-popup-item font-normal"
                                                                }`}
                                                            >
                                                                <button
                                                                    type="button"
                                                                    onClick={() => applyResolution(item.tv)}
                                                                    className="flex flex-1 items-center justify-between gap-2 px-1 py-0.5 text-left cursor-pointer"
                                                                >
                                                                    <span>{item.label}</span>
                                                                    <span
                                                                        className="tabular-nums text-xs"
                                                                        style={{ color: active ? "currentColor" : "var(--tv-tb-text-muted)" }}
                                                                    >
                                                                        {item.short}
                                                                    </span>
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        toggleFavoriteTimeframe(item.tv);
                                                                    }}
                                                                    title={isFav ? `Remove ${item.short} from favorites` : `Favorite ${item.short}`}
                                                                    aria-label={isFav ? `Unfavorite ${item.label}` : `Favorite ${item.label}`}
                                                                    aria-pressed={isFav}
                                                                    className="tv-btn ml-1 h-6 w-6 shrink-0 hover:text-amber-500"
                                                                >
                                                                    <FiStar
                                                                        size={12}
                                                                        className={isFav ? "fill-amber-400 text-amber-400" : "opacity-50 hover:opacity-100"}
                                                                    />
                                                                </button>
                                                            </div>
                                                        );
                                                    })}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        <span className="tv-sep" aria-hidden="true" />

                        {/* Chart Style / Candles Selector */}
                        <div ref={styleMenuRef} className="relative">
                            <button
                                type="button"
                                onClick={() => {
                                    setStyleOpen((v) => !v);
                                    setTfOpen(false);
                                    setOrderFlowOpen(false);
                                    setLayoutOpen(false);
                                }}
                                aria-expanded={styleOpen}
                                title={CHART_STYLE_OPTIONS.find((s) => s.id === activeChartStyle)?.label || "Candles"}
                                className={`tv-btn gap-0.5 px-1.5 ${styleOpen ? "tv-btn-active" : ""}`}
                            >
                                <TvChartStyleIcon styleId={activeChartStyle} size={22} />
                                <TvChevronDownIcon size={14} className="opacity-75" />
                            </button>
                            {styleOpen && (
                                <div className="tv-popup font-tv fixed left-2 right-2 top-[112px] sm:absolute sm:left-0 sm:right-auto sm:top-full sm:mt-1 z-50 sm:w-48 py-1.5">
                                    {CHART_STYLE_OPTIONS.map((st) => {
                                        const active = activeChartStyle === st.id;
                                        return (
                                            <button
                                                key={st.id}
                                                type="button"
                                                onClick={() => applyChartStyle(st.id)}
                                                className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-sm leading-5 cursor-pointer ${
                                                    active ? "tv-popup-item-active font-medium" : "tv-popup-item font-normal"
                                                }`}
                                            >
                                                <TvChartStyleIcon styleId={st.id} size={22} className="shrink-0" />
                                                <span className="flex-1 text-left">{st.label}</span>
                                                {active && <TvCheckIcon size={15} className="shrink-0" />}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        <span className="tv-sep" aria-hidden="true" />

                        {/* Indicators (Native TradingView fx Icon + Label) */}
                        <button
                            type="button"
                            onClick={() => setIndicatorsOpen(true)}
                            title="Indicators & Strategies"
                            className={`tv-btn gap-1 px-1.5 sm:px-2 text-xs sm:text-sm font-normal leading-none ${indicatorsOpen ? "tv-btn-active" : ""}`}
                        >
                            <TvIndicatorsIcon size={20} className="shrink-0" />
                            {!compactToolbar && <span className="hidden sm:inline">Indicators</span>}
                            {Object.keys(activeStudies).length > 0 && (
                                <span
                                    className="ml-0.5 inline-flex min-w-[16px] items-center justify-center rounded-full px-1 text-micro font-medium leading-4 tabular-nums"
                                    style={{
                                        backgroundColor: "var(--tv-tb-active-bg)",
                                        color: "var(--tv-tb-active-text)",
                                    }}
                                >
                                    {Object.keys(activeStudies).length}
                                </span>
                            )}
                        </button>

                        <span className="tv-sep" aria-hidden="true" />

                        {/* Order Flow Dropdown */}
                        <div ref={orderFlowRef} className="relative">
                            <button
                                type="button"
                                onClick={() => {
                                    setOrderFlowOpen((v) => !v);
                                    setTfOpen(false);
                                    setStyleOpen(false);
                                    setLayoutOpen(false);
                                }}
                                aria-expanded={orderFlowOpen}
                                title="Order Flow Tools"
                                className={`tv-btn gap-1.5 px-2 text-sm font-normal leading-none ${
                                    activeOrderFlowCount > 0 || orderFlowOpen ? "tv-btn-active" : ""
                                }`}
                            >
                                <span
                                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px]"
                                    style={{
                                        background: "var(--tv-tb-active-bg)",
                                        border: "1px solid var(--tv-tb-active-text)",
                                        color: "var(--tv-tb-active-text)",
                                    }}
                                >
                                    <TvLayersIcon size={13} className="shrink-0" />
                                </span>
                                {!compactToolbar && <span className={replayActive ? "hidden 2xl:inline" : ""}>Order flow</span>}
                                {activeOrderFlowCount > 0 && (
                                    <span
                                        className="inline-flex min-w-[18px] items-center justify-center rounded-full px-1 text-micro font-bold leading-4 tabular-nums text-white"
                                        style={{
                                            backgroundColor: "var(--tv-accent-solid)",
                                        }}
                                    >
                                        {activeOrderFlowCount}
                                    </span>
                                )}
                                <TvChevronDownIcon size={14} className="opacity-75" />
                            </button>

                            {orderFlowOpen && (
                                <div
                                    role="dialog"
                                    aria-label="Order flow indicators"
                                    className="tv-popup font-tv fixed left-3 right-3 top-1/2 -translate-y-1/2 sm:translate-y-0 sm:absolute sm:left-0 sm:right-auto sm:top-full sm:mt-1.5 z-[70] sm:w-[348px] max-h-[82dvh] overflow-y-auto rounded-2xl sm:rounded-xl shadow-2xl"
                                >
                                    {/* VolumeLens-style Header */}
                                    <div
                                        className="flex items-center justify-between px-4 py-3 border-b"
                                        style={{ borderColor: "var(--tv-tb-divider)" }}
                                    >
                                        <span className="text-base font-semibold tracking-tight" style={{ color: "var(--tv-tb-text)" }}>
                                            Order flow
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setOrderFlowOpen(false)}
                                            aria-label="Close Order flow panel"
                                            className="tv-btn h-8 w-8 rounded-lg"
                                            style={{ color: "var(--tv-tb-text-muted)" }}
                                        >
                                            <FiX size={18} />
                                        </button>
                                    </div>

                                    {/* 6 Primary VolumeLens-matched Indicator Rows */}
                                    <div className="divide-y" style={{ borderColor: "var(--tv-tb-divider)" }}>
                                        {[
                                            { id: "volume_bars", tool: ORDER_FLOW_STUDIES.find((o) => o.id === "volume_bars") },
                                            { id: "of_delta", tool: ORDER_FLOW_STUDIES.find((o) => o.id === "of_delta") },
                                            { id: "of_big_trades", tool: ORDER_FLOW_STUDIES.find((o) => o.id === "of_big_trades") },
                                            { id: "of_footprint", tool: ORDER_FLOW_STUDIES.find((o) => o.id === "of_footprint") },
                                            { id: "of_session_vp", tool: ORDER_FLOW_STUDIES.find((o) => o.id === "of_session_vp") },
                                            { id: "of_vr_vp", tool: { id: "of_vr_vp", label: "Fixed Range VP", tvName: "Fixed Range VP", forceOverlay: true } },
                                        ].map(({ id, tool }) => {
                                            if (!tool) return null;
                                            const isOn = activeStudies[id] != null;
                                            const vis = ORDER_FLOW_VISUALS[id] || {};
                                            const dotCol = vis.dotColor || (isDark ? vis.color : vis.lightColor) || "#14b8a6";
                                            const hasSettings = vis.hasSettings !== false && id !== "of_vr_vp";
                                            const handleToggle = () => {
                                                if (id === "of_vr_vp") activateFixedRangeVp();
                                                else toggleOrderFlowTool(tool);
                                            };
                                            return (
                                                <div
                                                    key={id}
                                                    className="flex min-h-[58px] items-center gap-3 px-4 py-2.5 transition-colors"
                                                    style={{
                                                        backgroundColor: isOn ? (isDark ? "rgba(255,255,255,0.035)" : "rgba(15,23,42,0.025)") : "transparent",
                                                        borderColor: "var(--tv-tb-divider)",
                                                    }}
                                                >
                                                    <button
                                                        type="button"
                                                        onClick={handleToggle}
                                                        className="flex flex-1 min-w-0 items-center gap-3 text-left cursor-pointer"
                                                    >
                                                        <span
                                                            className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                                                            style={{ backgroundColor: dotCol }}
                                                            aria-hidden="true"
                                                        />
                                                        <span className="min-w-0 flex-1">
                                                            <span
                                                                className="block text-sm font-semibold leading-snug"
                                                                style={{ color: "var(--tv-tb-text)" }}
                                                            >
                                                                {vis.label || tool.label}
                                                            </span>
                                                            <span
                                                                className="block text-xs leading-snug mt-0.5"
                                                                style={{ color: "var(--tv-tb-text-muted)" }}
                                                            >
                                                                {vis.subtitle}
                                                            </span>
                                                        </span>
                                                    </button>

                                                    <div className="flex items-center gap-2.5 shrink-0">
                                                        {hasSettings && (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setOrderFlowOpen(false);
                                                                    handleOpenStudySettings(id);
                                                                }}
                                                                title={`${vis.label || tool.label} Settings`}
                                                                aria-label={`${vis.label || tool.label} Settings`}
                                                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--tv-tb-hover)] transition-colors cursor-pointer"
                                                                style={{ color: "var(--tv-tb-text-muted)" }}
                                                            >
                                                                <FiSettings size={17} />
                                                            </button>
                                                        )}

                                                        <button
                                                            type="button"
                                                            role="switch"
                                                            aria-checked={isOn}
                                                            aria-label={`Toggle ${vis.label || tool.label}`}
                                                            onClick={handleToggle}
                                                            className="relative inline-flex h-[26px] w-[46px] shrink-0 cursor-pointer items-center rounded-full p-[3px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tv-accent-solid)]"
                                                            style={{
                                                                backgroundColor: isOn
                                                                    ? "var(--tv-accent-solid)"
                                                                    : isDark
                                                                      ? "rgba(148,163,184,0.28)"
                                                                      : "rgba(100,116,139,0.28)",
                                                            }}
                                                        >
                                                            <span
                                                                className={`pointer-events-none block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-150 ${
                                                                    isOn ? "translate-x-5" : "translate-x-0"
                                                                }`}
                                                            />
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>

                                    {/* Collapsible More Tools Section (CVD, Absorption, MTF, Option Chain, Hide Candles, Enable All) */}
                                    <div className="border-t" style={{ borderColor: "var(--tv-tb-divider)" }}>
                                        <button
                                            type="button"
                                            onClick={() => setOfMoreOpen((v) => !v)}
                                            aria-expanded={ofMoreOpen}
                                            className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-medium cursor-pointer hover:bg-[var(--tv-tb-hover)] transition-colors"
                                            style={{ color: "var(--tv-tb-text-muted)" }}
                                        >
                                            <span>More tools (CVD, Absorption, MTF, Option Chain)</span>
                                            {ofMoreOpen ? <FiChevronUp size={14} /> : <FiChevronDown size={14} />}
                                        </button>

                                        {ofMoreOpen && (
                                            <div className="px-2 pb-2.5 pt-0.5 space-y-0.5">
                                                <div className="flex items-center justify-end px-2 pb-1">
                                                    <button
                                                        type="button"
                                                        onClick={enableAllOrderFlow}
                                                        className="rounded-md px-2 py-0.5 text-micro font-semibold cursor-pointer hover:opacity-90"
                                                        style={{
                                                            backgroundColor: "var(--tv-tb-active-bg)",
                                                            color: "var(--tv-tb-active-text)",
                                                        }}
                                                    >
                                                        Enable all
                                                    </button>
                                                </div>

                                                {["of_cvd", "of_absorption"].map((id) => {
                                                    const tool = ORDER_FLOW_STUDIES.find((o) => o.id === id);
                                                    if (!tool) return null;
                                                    const isOn = activeStudies[id] != null;
                                                    const vis = ORDER_FLOW_VISUALS[id];
                                                    return (
                                                        <div
                                                            key={id}
                                                            className="flex items-center justify-between rounded-lg px-2 py-1.5 text-xs hover:bg-[var(--tv-tb-hover)]"
                                                            style={isOn ? { backgroundColor: vis?.bg } : undefined}
                                                        >
                                                            <button
                                                                type="button"
                                                                onClick={() => toggleOrderFlowTool(tool)}
                                                                className="flex flex-1 min-w-0 items-center gap-2.5 text-left cursor-pointer"
                                                            >
                                                                <OrderFlowBadge id={id} active={isOn} isDark={isDark} size="sm" />
                                                                <span className="truncate font-medium">{tool.label}</span>
                                                            </button>
                                                            <span className="flex items-center gap-1.5 shrink-0 ml-2">
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        setOrderFlowOpen(false);
                                                                        handleOpenStudySettings(id);
                                                                    }}
                                                                    aria-label={`${tool.label} Settings`}
                                                                    className="tv-btn h-6 w-6 opacity-75 hover:opacity-100"
                                                                >
                                                                    <FiSliders size={12} />
                                                                </button>
                                                                <span
                                                                    className="text-micro font-semibold rounded px-1.5 py-0.5 border tabular-nums"
                                                                    style={{ borderColor: "var(--tv-tb-divider)", color: "var(--tv-tb-text-muted)" }}
                                                                >
                                                                    {tool.shortcut}
                                                                </span>
                                                            </span>
                                                        </div>
                                                    );
                                                })}

                                                <button
                                                    type="button"
                                                    onClick={() => setMtfPanelOpen((v) => !v)}
                                                    className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs hover:bg-[var(--tv-tb-hover)] cursor-pointer"
                                                    style={mtfPanelOpen ? { backgroundColor: ORDER_FLOW_VISUALS.prev_day_hl.bg } : undefined}
                                                >
                                                    <span className="flex items-center gap-2.5 min-w-0">
                                                        <OrderFlowBadge id="prev_day_hl" active={mtfPanelOpen} isDark={isDark} size="sm" />
                                                        <span className="truncate font-medium">Multi-Timeframe Analysis</span>
                                                    </span>
                                                    <span
                                                        className="text-micro font-semibold rounded px-1.5 py-0.5 border tabular-nums shrink-0"
                                                        style={{ borderColor: "var(--tv-tb-divider)", color: "var(--tv-tb-text-muted)" }}
                                                    >
                                                        M
                                                    </span>
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setOrderFlowOpen(false);
                                                        setOptionChainOpen(true);
                                                    }}
                                                    className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs hover:bg-[var(--tv-tb-hover)] cursor-pointer"
                                                >
                                                    <span className="flex items-center gap-2.5 min-w-0">
                                                        <OrderFlowBadge id="option_chain" isDark={isDark} size="sm" />
                                                        <span className="truncate font-medium">Option Chain</span>
                                                    </span>
                                                    <span
                                                        className="text-micro font-semibold rounded px-1.5 py-0.5 border shrink-0"
                                                        style={{ borderColor: ORDER_FLOW_VISUALS.option_chain.border, color: isDark ? "#c084fc" : "#7e22ce" }}
                                                    >
                                                        Popup
                                                    </span>
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={toggleHideCandles}
                                                    className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs hover:bg-[var(--tv-tb-hover)] cursor-pointer"
                                                    style={candlesHidden ? { backgroundColor: ORDER_FLOW_VISUALS.hide_candles.bg } : undefined}
                                                >
                                                    <span className="flex items-center gap-2.5 min-w-0">
                                                        <OrderFlowBadge id="hide_candles" active={candlesHidden} isDark={isDark} size="sm" eyeState={candlesHidden} />
                                                        <span className="truncate font-medium">{candlesHidden ? "Show Candles" : "Hide Candles"}</span>
                                                    </span>
                                                    <span
                                                        className="text-micro font-semibold rounded px-1.5 py-0.5 border tabular-nums shrink-0"
                                                        style={{ borderColor: "var(--tv-tb-divider)", color: "var(--tv-tb-text-muted)" }}
                                                    >
                                                        H
                                                    </span>
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>

                        <span className="tv-sep hidden sm:inline-block" aria-hidden="true" />

                        {/* Bar Replay — transforms inline into Cut Mode selector or StockMojo-style green Replay Mode pill */}
                        {!replayActive && !replaySelecting ? (
                            <div className="relative flex items-center">
                                <button
                                    type="button"
                                    onClick={toggleReplay}
                                    title="Bar Replay — Click any candle to cut & replay"
                                    className="tv-btn gap-1 px-2 text-sm font-normal leading-none"
                                >
                                    <TvReplayIcon size={22} className="shrink-0" />
                                    {!compactToolbar && <span className="hidden sm:inline">Replay</span>}
                                </button>
                                {replayHint && (
                                    <span
                                        className="pointer-events-none absolute left-0 top-full mt-1.5 z-50 whitespace-nowrap rounded border px-2 py-1 text-[11px] font-medium shadow-md"
                                        style={{
                                            backgroundColor: "var(--tv-tb-popup-bg)",
                                            borderColor: "var(--tv-tb-divider)",
                                            color: "var(--tv-tb-text)",
                                        }}
                                    >
                                        {replayHint}
                                    </span>
                                )}
                            </div>
                        ) : replaySelecting ? (
                            <div
                                className="relative flex h-[28px] shrink-0 items-center rounded-[5px] border border-emerald-500/80 text-xs select-none"
                                style={{
                                    backgroundColor:
                                        theme === "ocean"
                                            ? "rgba(6, 78, 59, 0.25)"
                                            : isDark
                                              ? "rgba(16, 185, 129, 0.12)"
                                              : "rgba(16, 185, 129, 0.10)",
                                    color: isDark ? "#34d399" : "#047857",
                                }}
                            >
                                <div className="flex h-full items-center gap-1.5 px-2 font-semibold whitespace-nowrap">
                                    <FiScissors size={12} className="shrink-0" />
                                    <span className="hidden sm:inline">
                                        Select bar ({formatTvResLabel(normalizedInterval)})
                                    </span>
                                    <span className="sm:hidden">Cut</span>
                                </div>
                                <button
                                    type="button"
                                    onClick={cancelReplayCut}
                                    className="flex h-full items-center gap-1 px-2 font-medium border-l border-emerald-500/40 hover:bg-rose-500/15 hover:text-rose-400 transition-colors cursor-pointer"
                                    style={{ color: isDark ? "#e2e8f0" : "#0f172a" }}
                                    title="Cancel Cut Mode (Esc)"
                                >
                                    <FiX size={13} />
                                    <span className="hidden sm:inline">Cancel</span>
                                </button>
                            </div>
                        ) : (
                            <div
                                className="relative flex h-[28px] shrink-0 items-center rounded-[5px] border border-emerald-500/80 text-xs select-none"
                                style={{
                                    backgroundColor:
                                        theme === "ocean"
                                            ? "rgba(6, 78, 59, 0.25)"
                                            : isDark
                                              ? "rgba(16, 185, 129, 0.08)"
                                              : "rgba(16, 185, 129, 0.07)",
                                    color: isDark ? "#e2e8f0" : "#0f172a",
                                }}
                                title={`Bar ${replayIdx + 1} / ${Math.max(1, replayTotal)} • Space: Play/Pause • ←/→: Step • Esc: Exit`}
                            >
                                {/* ● Replay Mode (5m) — compact on < 2xl so all right toolbar icons fit inside 1280px */}
                                <div
                                    className="flex h-full items-center gap-1.5 px-1.5 2xl:px-2 font-semibold whitespace-nowrap border-r border-emerald-500/40"
                                    style={{
                                        backgroundColor: isDark ? "rgba(16, 185, 129, 0.16)" : "rgba(16, 185, 129, 0.14)",
                                        color: isDark ? "#34d399" : "#047857",
                                    }}
                                >
                                    <span
                                        className={`h-2 w-2 rounded-full bg-emerald-500 shrink-0 ${
                                            replayPlaying ? "animate-pulse" : ""
                                        }`}
                                    />
                                    <span className="hidden md:inline">
                                        Replay<span className="hidden 2xl:inline"> Mode</span> ({formatTvResLabel(normalizedInterval)})
                                    </span>
                                    <span className="md:hidden">
                                        {formatTvResLabel(normalizedInterval)}
                                    </span>
                                </div>

                                {/* ✂ Re-cut / Jump to bar */}
                                <button
                                    type="button"
                                    onClick={() => enterReplayCutMode(true)}
                                    className="flex h-full items-center justify-center px-1.5 hover:bg-emerald-500/15 transition-colors cursor-pointer"
                                    title="Jump to bar / Cut new start point"
                                    aria-label="Jump to bar"
                                >
                                    <FiScissors size={12} />
                                </button>

                                {/* Speed selector (1x / 2x / 3x / 5x / 10x) */}
                                <div ref={replaySpeedMenuRef} className="relative h-full">
                                    <button
                                        type="button"
                                        onClick={() => setReplaySpeedMenuOpen((v) => !v)}
                                        className="flex h-full items-center gap-1 px-1.5 2xl:px-2 font-mono font-semibold tabular-nums hover:bg-emerald-500/15 transition-colors cursor-pointer"
                                        title="Replay Speed"
                                    >
                                        <span>{replaySpeed}x</span>
                                    </button>
                                    {replaySpeedMenuOpen && (
                                        <div
                                            className="tv-popup font-tv absolute left-0 top-full mt-1 z-50 w-32 rounded-md border p-1 shadow-xl"
                                            style={{
                                                backgroundColor: "var(--tv-tb-popup-bg)",
                                                borderColor: "var(--tv-tb-divider)",
                                            }}
                                        >
                                            {REPLAY_SPEEDS.map((s) => (
                                                <button
                                                    key={s.mult}
                                                    type="button"
                                                    onClick={() => {
                                                        setReplaySpeed(s.mult);
                                                        setReplaySpeedMenuOpen(false);
                                                    }}
                                                    className={`flex w-full items-center justify-between rounded px-2 py-1 text-xs cursor-pointer ${
                                                        replaySpeed === s.mult
                                                            ? "bg-emerald-500/15 text-emerald-500 font-semibold"
                                                            : "tv-popup-item"
                                                    }`}
                                                >
                                                    <span className="font-mono">{s.mult}x</span>
                                                    <span className="text-[10px] opacity-70">{s.desc}</span>
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                {/* Play / Pause */}
                                <button
                                    type="button"
                                    onClick={() => {
                                        setReplayPlaying((v) => {
                                            if (!v && replayIdxRef.current >= replayBarsRef.current.length - 1) {
                                                const restartIdx = Math.max(5, replayBarsRef.current.length - 30);
                                                applyReplayIndex(restartIdx, true);
                                            }
                                            return !v;
                                        });
                                    }}
                                    className="flex h-full items-center gap-1 px-1.5 2xl:px-2 font-medium hover:bg-emerald-500/15 transition-colors cursor-pointer"
                                    title={replayPlaying ? "Pause (Space)" : "Play (Space)"}
                                >
                                    {replayPlaying ? <FiPause size={12} /> : <FiPlay size={12} />}
                                    <span className="hidden sm:inline">{replayPlaying ? "Pause" : "Play"}</span>
                                </button>

                                {/* Next */}
                                <button
                                    type="button"
                                    onClick={() => {
                                        setReplayPlaying(false);
                                        stepReplayNext();
                                    }}
                                    disabled={replayIdx >= Math.max(0, replayTotal - 1)}
                                    className="flex h-full items-center gap-1 px-1.5 2xl:px-2 font-medium hover:bg-emerald-500/15 disabled:opacity-40 transition-colors cursor-pointer"
                                    title="Next Candle (→)"
                                >
                                    <FiSkipForward size={12} />
                                    <span className="hidden sm:inline">Next</span>
                                </button>

                                {/* Exit */}
                                <button
                                    type="button"
                                    onClick={() => exitReplay(true)}
                                    className="flex h-full items-center gap-1 px-1.5 2xl:px-2 font-medium border-l border-emerald-500/40 hover:bg-rose-500/15 hover:text-rose-400 transition-colors cursor-pointer"
                                    title="Exit Replay Mode (Esc)"
                                >
                                    <FiX size={13} />
                                    <span className="hidden sm:inline">Exit</span>
                                </button>

                                {/* Tiny toast hint (e.g. "Replay finished") */}
                                {replayHint && (
                                    <span
                                        className="pointer-events-none absolute right-0 top-full mt-1.5 z-50 whitespace-nowrap rounded border border-emerald-500/50 px-2 py-0.5 text-[11px] font-medium shadow-md"
                                        style={{
                                            backgroundColor: "var(--tv-tb-popup-bg)",
                                            color: isDark ? "#34d399" : "#047857",
                                        }}
                                    >
                                        {replayHint}
                                    </span>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Right Group: Layout | Undo/Redo | Save | Settings / Fullscreen / Camera */}
                    <div className="flex items-center gap-0.5 ml-auto shrink-0">
                        {/* Layout Selector — shown only when host supports multi-chart grid (local CL v27.004 is single-chart only) */}
                        {canShowLayoutSelector && (
                        <>
                        <div ref={layoutMenuRef} className="relative">
                            <button
                                type="button"
                                onClick={() => {
                                    setLayoutOpen((v) => !v);
                                    setTfOpen(false);
                                    setStyleOpen(false);
                                    setOrderFlowOpen(false);
                                }}
                                aria-expanded={layoutOpen}
                                title="Select Layout"
                                className={`tv-btn gap-0.5 px-1.5 ${layoutOpen ? "tv-btn-active" : ""}`}
                            >
                                <TvLayoutGridIcon layoutId={activeLayout} size={18} />
                                <TvChevronDownIcon size={14} className="opacity-75" />
                            </button>
                            {layoutOpen && (
                                <div className="tv-popup font-tv fixed left-2 right-2 top-[112px] sm:absolute sm:right-0 sm:left-auto sm:top-full sm:mt-1 z-50 sm:w-56 p-2.5">
                                    <div
                                        className="mb-2 text-label font-normal uppercase leading-4 tracking-[0.4px]"
                                        style={{ color: "var(--tv-tb-text-muted)" }}
                                    >
                                        Select layout
                                    </div>
                                    <div className="grid grid-cols-4 gap-1.5">
                                        {LAYOUT_OPTIONS.map((lay) => {
                                            const active = activeLayout === lay.id;
                                            return (
                                                <button
                                                    key={lay.id}
                                                    type="button"
                                                    onClick={() => applyLayout(lay.id)}
                                                    title={lay.label}
                                                    aria-label={lay.label}
                                                    className={`flex flex-col items-center justify-center gap-1 rounded-[4px] py-2 px-1 cursor-pointer ${
                                                        active ? "tv-popup-item-active" : "tv-popup-item"
                                                    }`}
                                                >
                                                    <TvLayoutGridIcon layoutId={lay.id} size={24} />
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <div className="mt-2 pt-1.5 border-t border-[var(--tv-tb-divider)]">
                                        {LAYOUT_OPTIONS.map((lay) => {
                                            const active = activeLayout === lay.id;
                                            return (
                                                <button
                                                    key={`row-${lay.id}`}
                                                    type="button"
                                                    onClick={() => applyLayout(lay.id)}
                                                    className={`flex w-full items-center justify-between rounded-[4px] px-2 py-1.5 text-sm leading-5 cursor-pointer ${
                                                        active ? "tv-popup-item-active font-medium" : "tv-popup-item font-normal"
                                                    }`}
                                                >
                                                    <span className="flex items-center gap-2">
                                                        <TvLayoutGridIcon layoutId={lay.id} size={16} />
                                                        <span>{lay.label}</span>
                                                    </span>
                                                    {active && <TvCheckIcon size={14} />}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>

                        <span className="tv-sep" aria-hidden="true" />
                        </>
                        )}

                        {/* Undo / Redo */}
                        <button
                            type="button"
                            onClick={handleUndo}
                            title="Undo"
                            aria-label="Undo"
                            className={`tv-btn ${compactToolbar ? "w-[26px]" : "w-[30px]"}`}
                        >
                            <TvUndoIcon size={compactToolbar ? 19 : 22} />
                        </button>
                        <button
                            type="button"
                            onClick={handleRedo}
                            title="Redo"
                            aria-label="Redo"
                            className={`tv-btn ${compactToolbar ? "w-[26px]" : "w-[30px]"}`}
                        >
                            <TvRedoIcon size={compactToolbar ? 19 : 22} />
                        </button>

                        <span className="tv-sep" aria-hidden="true" />

                        {/* Save */}
                        <button
                            type="button"
                            onClick={handleSaveChart}
                            title="Save Chart Layout"
                            className="tv-btn gap-1 px-2 text-sm font-normal leading-none"
                        >
                            <TvCloudSaveIcon size={22} className="shrink-0" />
                            {(!compactToolbar || saveToast) && (
                                <span className={replayActive && !saveToast ? "hidden 2xl:inline" : "hidden md:inline"}>
                                    {saveToast || "Save"}
                                </span>
                            )}
                        </button>

                        <span className="tv-sep" aria-hidden="true" />

                        {/* Settings / Fullscreen / Camera */}
                        <button
                            type="button"
                            onClick={handleSettings}
                            title="Chart Settings"
                            aria-label="Chart Settings"
                            className={`tv-btn ${compactToolbar ? "w-[26px]" : "w-[30px]"}`}
                        >
                            <TvSettingsIcon size={compactToolbar ? 19 : 22} />
                        </button>
                        <button
                            type="button"
                            onClick={handleFullscreen}
                            title={isCssFullscreen ? "Exit Fullscreen" : "Fullscreen Mode"}
                            aria-label={isCssFullscreen ? "Exit Fullscreen" : "Fullscreen"}
                            className={`tv-btn ${compactToolbar ? "w-[26px]" : "w-[30px]"} ${isCssFullscreen ? "tv-btn-active" : ""}`}
                        >
                            <TvFullscreenIcon size={compactToolbar ? 19 : 22} />
                        </button>
                        <button
                            type="button"
                            onClick={handleScreenshot}
                            title="Take a Snapshot"
                            aria-label="Download Chart Snapshot"
                            className={`tv-btn ${compactToolbar ? "w-[26px]" : "w-[30px]"}`}
                        >
                            <TvCameraIcon size={compactToolbar ? 19 : 22} />
                        </button>
                        {toolbarEndSlot}
                    </div>
                </div>
            )}

            {/* Razor-thin clickable Replay progress scrubber right on toolbar bottom edge */}
            {libStatus.isLocal && replayActive && !replaySelecting && replayTotal > 6 && (
                <div
                    className="relative h-[4px] w-full shrink-0 cursor-pointer group"
                    style={{ backgroundColor: isDark ? "rgba(16, 185, 129, 0.14)" : "rgba(16, 185, 129, 0.18)" }}
                    title={`Replay Progress: ${replayIdx + 1} / ${replayTotal} — click anywhere to jump`}
                    onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                        const target = Math.round(5 + pct * (replayTotal - 6));
                        setReplayPlaying(false);
                        applyReplayIndex(target, target < replayIdxRef.current);
                    }}
                >
                    <div
                        className="h-full bg-emerald-500 transition-[width] duration-100"
                        style={{
                            width: `${Math.max(0, Math.min(100, ((replayIdx + 1) / Math.max(1, replayTotal)) * 100))}%`,
                        }}
                    />
                </div>
            )}

            <div ref={chartHostRef} className="relative flex-1 flex flex-col min-h-0 w-full overflow-hidden">
                <div id={containerId} ref={containerRef} style={{ height: "100%", width: "100%" }} className="flex-1 h-full w-full" />
                <ReplayCutOverlay
                    open={libStatus.isLocal && replaySelecting}
                    hostRef={chartHostRef}
                    containerRef={containerRef}
                    getActiveChart={getActiveChart}
                    getBars={() => replayBarsRef.current}
                    resolution={normalizedInterval}
                    isDark={isDark}
                    theme={theme}
                    onSelectIndex={commitReplayCut}
                />
                <BigTradesOverlay
                    open={activeStudies.of_big_trades != null && !footprintViewOpen}
                    hostRef={chartHostRef}
                    containerRef={containerRef}
                    getActiveChart={getActiveChart}
                    getLoadedBars={getVisibleSeriesBars}
                    symbol={cleanSymbol}
                    resolution={normalizedInterval}
                    isDark={isDark}
                    theme={theme}
                    multiplier={bigTradeMult}
                />
                {!footprintViewOpen &&
                    activeStudies.of_delta != null &&
                    !activeStudies.of_big_trades &&
                    (() => {
                        const bars = getVisibleSeriesBars?.() || [];
                        const hasAnyBar = bars.length > 0;
                        const hasVol = bars.some((b) => Number(b?.volume) > 0);
                        if (!hasAnyBar || hasVol) return null;
                        return (
                            <div className="tv-popup pointer-events-auto absolute left-1/2 top-3 z-[8] flex max-w-[calc(100%-24px)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-xl border-amber-500/40 px-3 py-1.5 text-xs shadow-lg">
                                <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                                <span>
                                    <strong>Per-Candle Delta</strong> requires traded volume — <strong>{formatReadableContract(cleanSymbol)}</strong> spot reports 0.
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setSymbolSearchOpen(true)}
                                    className="rounded-md border px-2 py-0.5 text-micro font-semibold cursor-pointer hover:opacity-90"
                                    style={{ borderColor: "var(--tv-tb-divider)", color: "var(--tv-tb-active-text)" }}
                                >
                                    Pick Stock / Future
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setOptionChainOpen(true)}
                                    className="rounded-md border px-2 py-0.5 text-micro font-semibold cursor-pointer hover:opacity-90"
                                    style={{ borderColor: "var(--tv-tb-divider)", color: "var(--tv-tb-text)" }}
                                >
                                    Option Chain
                                </button>
                            </div>
                        );
                    })()}
                <FixedRangeVpOverlay
                    open={activeStudies.of_vr_vp != null && !footprintViewOpen}
                    hostRef={chartHostRef}
                    containerRef={containerRef}
                    getActiveChart={getActiveChart}
                    getLoadedBars={getVisibleSeriesBars}
                    symbol={cleanSymbol}
                    resolution={normalizedInterval}
                    isDark={isDark}
                    theme={theme}
                    onClose={() => handleRemoveIndicator("of_vr_vp")}
                />
                <PerCandleDeltaSettingsPopover
                    open={deltaSettingsOpen && !footprintViewOpen}
                    symbol={cleanSymbol}
                    resolution={normalizedInterval}
                    onClose={() => setDeltaSettingsOpen(false)}
                    onOpenTvProperties={() => {
                        const chart = getActiveChart();
                        const eid = activeStudiesRef.current.of_delta;
                        if (chart && eid != null && typeof chart.showPropertiesDialog === "function") {
                            try { chart.showPropertiesDialog(eid); } catch { /* safe */ }
                        }
                    }}
                />
                {bigTradesSettingsOpen && !footprintViewOpen && (
                    <div
                        role="dialog"
                        aria-label="Big Trades Settings"
                        className="tv-popup font-tv fixed left-3 right-3 top-1/2 -translate-y-1/2 sm:translate-y-0 sm:absolute sm:left-3 sm:right-auto sm:top-3 z-[75] sm:w-72 rounded-xl p-3.5 shadow-2xl space-y-3 text-xs"
                    >
                        <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: "var(--tv-tb-divider)" }}>
                            <span className="inline-flex items-center gap-2 text-sm font-semibold">
                                <span className="h-2.5 w-2.5 rounded-[3px] bg-cyan-500" />
                                <span>Big Trades Settings</span>
                            </span>
                            <div className="flex items-center gap-1">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setBigTradeMult(1.35);
                                        try { localStorage.setItem("bs_big_trades_mult_v1", "1.35"); } catch { /* ignore */ }
                                    }}
                                    className="tv-btn h-6 gap-1 px-1.5 text-micro"
                                >
                                    <FiRotateCcw size={11} />
                                    Reset
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setBigTradesSettingsOpen(false)}
                                    aria-label="Close Big Trades Settings"
                                    className="tv-btn h-6 w-6"
                                >
                                    <FiX size={14} />
                                </button>
                            </div>
                        </div>
                        <label className="flex items-center justify-between gap-3">
                            <span style={{ color: "var(--tv-tb-text-muted)" }}>Volume Spike ×</span>
                            <span className="flex items-center gap-2">
                                <input
                                    type="range"
                                    min="1.1"
                                    max="4.0"
                                    step="0.05"
                                    value={bigTradeMult}
                                    onChange={(e) => {
                                        const val = Number(e.target.value);
                                        setBigTradeMult(val);
                                        try { localStorage.setItem("bs_big_trades_mult_v1", String(val)); } catch { /* ignore */ }
                                    }}
                                    className="w-24 accent-[var(--tv-accent-solid)]"
                                />
                                <span className="w-8 text-right font-semibold tabular-nums">{bigTradeMult.toFixed(2)}</span>
                            </span>
                        </label>
                        <p className="text-micro leading-relaxed" style={{ color: "var(--tv-tb-text-muted)" }}>
                            Lower multiplier shows more bubbles; higher shows only the largest volume spikes.
                        </p>
                    </div>
                )}
                {(() => {
                    const isFvgOpen = (fvgOpenOverride !== undefined ? fvgOpenOverride : activeStudies.fvg != null) && !footprintViewOpen;
                    const isObOpen = activeStudies.order_blocks != null && !footprintViewOpen;
                    const isPdhOpen = (pdhOpenOverride !== undefined ? pdhOpenOverride : activeStudies.prev_day_hl != null) && !footprintViewOpen;
                    const isFibOpen = activeStudies.auto_fib != null && !footprintViewOpen;
                    const isAvwapOpen = activeStudies.anchored_vwap != null && !footprintViewOpen;
                    const isPrev15mOpen = enablePrev15mCloseOverlay && (prev15mOpen !== undefined ? prev15mOpen : prev15mOverlayVisible) && !footprintViewOpen;

                    const fvgSlot = 0;
                    const obSlot = isFvgOpen ? 1 : 0;
                    const pdhSlot = obSlot + (isObOpen ? 1 : 0);
                    const fibSlot = pdhSlot + (isPdhOpen ? 1 : 0);
                    const avwapSlot = fibSlot + (isFibOpen ? 1 : 0);
                    const prev15mSlot = avwapSlot + (isAvwapOpen ? 1 : 0);

                    return (
                        <>
                            <FvgOverlay
                                open={isFvgOpen}
                                hostRef={chartHostRef}
                                containerRef={containerRef}
                                getActiveChart={getActiveChart}
                                getLoadedBars={getVisibleSeriesBars}
                                symbol={cleanSymbol}
                                resolution={normalizedInterval}
                                isDark={isDark}
                                theme={theme}
                                stackIndex={fvgSlot}
                                lastDayOnly={fvgLastOnly}
                                maxZonesOverride={fvgLastOnly ? 1 : null}
                                settingsOpenExternal={fvgSettingsOpen}
                                onSettingsOpenChange={setFvgSettingsOpen}
                                onClose={() => {
                                    if (onFvgClose) onFvgClose();
                                    else handleRemoveIndicator("fvg");
                                }}
                            />
                            <OrderBlocksOverlay
                                open={isObOpen}
                                hostRef={chartHostRef}
                                containerRef={containerRef}
                                getActiveChart={getActiveChart}
                                getLoadedBars={getVisibleSeriesBars}
                                symbol={cleanSymbol}
                                resolution={normalizedInterval}
                                isDark={isDark}
                                theme={theme}
                                stackIndex={obSlot}
                                settingsOpenExternal={obSettingsOpen}
                                onSettingsOpenChange={setObSettingsOpen}
                                onClose={() => handleRemoveIndicator("order_blocks")}
                            />
                            <PdhPdlOverlay
                                open={isPdhOpen}
                                hostRef={chartHostRef}
                                containerRef={containerRef}
                                getActiveChart={getActiveChart}
                                getLoadedBars={getVisibleSeriesBars}
                                symbol={cleanSymbol}
                                resolution={normalizedInterval}
                                isDark={isDark}
                                theme={theme}
                                stackIndex={pdhSlot}
                                settingsOpenExternal={pdhSettingsOpen}
                                onSettingsOpenChange={setPdhSettingsOpen}
                                onClose={() => {
                                    if (onPdhClose) onPdhClose();
                                    else handleRemoveIndicator("prev_day_hl");
                                }}
                            />
                            <AutoFibOverlay
                                open={isFibOpen}
                                hostRef={chartHostRef}
                                containerRef={containerRef}
                                getActiveChart={getActiveChart}
                                getLoadedBars={getVisibleSeriesBars}
                                symbol={cleanSymbol}
                                resolution={normalizedInterval}
                                isDark={isDark}
                                theme={theme}
                                stackIndex={fibSlot}
                                settingsOpenExternal={fibSettingsOpen}
                                onSettingsOpenChange={setFibSettingsOpen}
                                onClose={() => handleRemoveIndicator("auto_fib")}
                            />
                            <AnchoredVwapOverlay
                                open={isAvwapOpen}
                                hostRef={chartHostRef}
                                containerRef={containerRef}
                                getActiveChart={getActiveChart}
                                getLoadedBars={getVisibleSeriesBars}
                                symbol={cleanSymbol}
                                resolution={normalizedInterval}
                                isDark={isDark}
                                theme={theme}
                                stackIndex={avwapSlot}
                                settingsOpenExternal={avwapSettingsOpen}
                                onSettingsOpenChange={setAvwapSettingsOpen}
                                onClose={() => handleRemoveIndicator("anchored_vwap")}
                            />
                            {enablePrev15mCloseOverlay && (
                                <PrevDayLast15mOverlay
                                    open={isPrev15mOpen}
                                    hostRef={chartHostRef}
                                    containerRef={containerRef}
                                    getActiveChart={getActiveChart}
                                    getLoadedBars={getVisibleSeriesBars}
                                    symbol={cleanSymbol}
                                    resolution={normalizedInterval}
                                    isDark={isDark}
                                    theme={theme}
                                    latestOnly={prev15mLatestOnly}
                                    stackIndex={prev15mSlot}
                                    onClose={() => {
                                        if (onPrev15mClose) onPrev15mClose();
                                        else setPrev15mOverlayVisible(false);
                                    }}
                                />
                            )}
                        </>
                    );
                })()}
                {footprintViewOpen && (
                    /* Full takeover — the native TradingView chart (candles, its own
                       left drawing toolbar, bottom range bar) must not show through
                       around the edges while the order-flow/footprint view is open. */
                    <div className="absolute inset-0 z-10">
                        <OrderFlowFootprintChart
                            symbol={cleanSymbol}
                            resolution={normalizedInterval}
                            layers={{
                                showVolume:
                                    (ofUserVolume || (activeStudies.of_big_trades != null && activeStudies.of_footprint == null)) &&
                                    activeStudies.volume_bars != null,
                                showFootprint: activeStudies.of_footprint != null,
                                showBigTrades: activeStudies.of_big_trades != null,
                                showProfile: activeStudies.of_session_vp != null,
                                showDelta: activeStudies.of_delta != null,
                                showCvd: activeStudies.of_cvd != null,
                                showAbsorption: activeStudies.of_absorption != null,
                                showFixedRangeVp: activeStudies.of_vr_vp != null,
                            }}
                            settingsOpenExternal={footprintSettingsOpen}
                            onSettingsOpenChange={setFootprintSettingsOpen}
                            onCloseFixedRangeVp={() => handleRemoveIndicator("of_vr_vp")}
                            onClose={() => {
                                setFootprintViewOpen(false);
                                setFootprintSettingsOpen(false);
                                handleRemoveIndicator("of_footprint");
                            }}
                        />
                    </div>
                )}
                <MultiTimeframePanel
                    open={mtfPanelOpen}
                    symbol={cleanSymbol}
                    activeResolution={normalizedInterval}
                    onSelectResolution={applyResolution}
                    onClose={() => setMtfPanelOpen(false)}
                />
            </div>

            {/* Right-click Remove Indicator Context Menu */}
            {ctxMenu && (
                <div
                    className="fixed inset-0 z-[120]"
                    onMouseDown={() => setCtxMenu(null)}
                    onContextMenu={(e) => {
                        e.preventDefault();
                        setCtxMenu(null);
                    }}
                >
                    <div
                        role="menu"
                        aria-label="Chart indicator actions"
                        onMouseDown={(e) => e.stopPropagation()}
                        style={{ left: `${ctxMenu.x}px`, top: `${ctxMenu.y}px` }}
                        className="fixed w-[228px] overflow-hidden rounded-xl border border-line bg-surface shadow-2xl text-xs"
                    >
                        <div className="border-b border-line bg-surface-muted px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-fg-subtle">
                            Remove Indicator
                        </div>

                        {ctxMenu.items.length === 0 ? (
                            <div className="px-3 py-2.5 text-xs text-fg-muted">No active indicators</div>
                        ) : (
                            <div className="max-h-[210px] overflow-y-auto py-1">
                                {ctxMenu.items.map((item) => (
                                    <button
                                        key={item.key}
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                            item.onRemove();
                                            setCtxMenu(null);
                                        }}
                                        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs font-medium text-fg hover:bg-rose-500/12 hover:text-rose-500 transition cursor-pointer"
                                    >
                                        <span className="truncate">{item.label}</span>
                                        <FiTrash2 size={12} className="shrink-0 opacity-75" />
                                    </button>
                                ))}
                            </div>
                        )}

                        <div className="border-t border-line py-1">
                            {ctxMenu.items.length > 0 && (
                                <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                        for (const item of ctxMenu.items) {
                                            item.onRemove();
                                        }
                                        setCtxMenu(null);
                                    }}
                                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-bold text-rose-500 hover:bg-rose-500/15 transition cursor-pointer"
                                >
                                    <FiTrash2 size={12} className="shrink-0" />
                                    <span>Remove All Indicators</span>
                                </button>
                            )}
                            <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                    setCtxMenu(null);
                                    setIndicatorsOpen(true);
                                }}
                                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 transition cursor-pointer"
                            >
                                <FiPlus size={12} className="shrink-0" />
                                <span>Add Indicator…</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <IndicatorsModal
                open={indicatorsOpen}
                onClose={() => setIndicatorsOpen(false)}
                activeIds={Object.keys(activeStudies)}
                onAdd={handleAddIndicator}
                onRemove={handleRemoveIndicator}
                onOpenSettings={handleOpenStudySettings}
                onApplyTemplate={handleApplyTemplate}
                onClearAll={handleClearAllIndicators}
            />

            <SymbolSearchModal
                open={symbolSearchOpen}
                currentSymbol={cleanSymbol}
                onClose={() => setSymbolSearchOpen(false)}
                onSelect={handleSelectSymbol}
            />

            <OptionChainPopup
                open={optionChainOpen}
                symbol={cleanSymbol}
                onClose={() => setOptionChainOpen(false)}
            />
        </div>
    );
}
