import { useEffect, useRef, useState, useCallback } from "react";
// components/TradingViewChart.jsx — Standalone TradingView Charting Library
// Powered by local /charting_library/ + Bazaar Sync UDF Datafeed (/api/tv/*)
// Available site-wide with all 100+ built-in studies, PineJS Smart Money studies,
// TradingView intervals dropdown, and full Order Flow Tools (Volume, Per-Candle Delta,
// Big Trades, Footprint POC, Session Profile, MTF Analysis, Fixed Range VP, Hide Candles).
import {
    FiCalendar,
    FiChevronDown,
    FiChevronLeft,
    FiChevronRight,
    FiChevronUp,
    FiPlay,
    FiPause,
    FiSkipBack,
    FiSkipForward,
    FiSliders,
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
import OrderFlowBadge from "./OrderFlowBadge";
import OptionChainPopup from "./OptionChainPopup";
import { ORDER_FLOW_VISUALS } from "./orderFlowConfig";
import { INDICATORS } from "./indicators/indicatorLibrary";
import { buildCustomIndicators } from "./indicators/customStudies";

const LOCAL_TV_SCRIPT = "/charting_library/charting_library.standalone.js";
const FALLBACK_TV_SCRIPT = "https://s3.tradingview.com/tv.js";

const PINNED_TV_INTERVALS = [
    { tv: "1", label: "1m" },
    { tv: "5", label: "5m" },
    { tv: "15", label: "15m" },
    { tv: "60", label: "1h" },
    { tv: "1D", label: "1D" },
];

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
                tryFallback();
            }
        };
        localScript.onerror = () => tryFallback();

        function tryFallback() {
            console.warn("[TradingViewChart] Local library unavailable, falling back to CDN widget.");
            const cdnScript = document.createElement("script");
            cdnScript.src = FALLBACK_TV_SCRIPT;
            cdnScript.async = true;
            cdnScript.onload = () => settle(!!(window.TradingView && window.TradingView.widget), false);
            cdnScript.onerror = () => settle(false, false);
            document.head.appendChild(cdnScript);
        }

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
}) {
    const { isDark } = useTheme();
    const storageKey = `bs_tv_persist_v1_${contextKey}`;
    const [persisted] = useState(() => readPersistedTvState(storageKey));
    const persistedRef = useRef(persisted);

    const wrapperRef = useRef(null);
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
    const [activeLayout, setActiveLayout] = useState("s");
    const [openTfGroups, setOpenTfGroups] = useState({ MINUTES: true, HOURS: true, DAYS: true });
    const [candlesHidden, setCandlesHidden] = useState(() => !!persisted?.candlesHidden);
    const [footprintViewOpen, setFootprintViewOpen] = useState(() => !!persisted?.footprintViewOpen);
    const [optionChainOpen, setOptionChainOpen] = useState(false);
    const [selectedDate, setSelectedDate] = useState("");
    const [ofUserVolume, setOfUserVolume] = useState(() => !!persisted?.ofUserVolume);
    const [activeStudies, setActiveStudies] = useState({});
    const [saveToast, setSaveToast] = useState("");
    const activeStudiesRef = useRef(activeStudies);
    const orderFlowRef = useRef(null);
    const tfMenuRef = useRef(null);
    const styleMenuRef = useRef(null);
    const layoutMenuRef = useRef(null);

    // Bar Replay state
    const loadedBarsRef = useRef([]);
    const replayCutoffSecRef = useRef(null);
    const [replayActive, setReplayActive] = useState(false);
    const [replayPlaying, setReplayPlaying] = useState(false);
    const [replayIdx, setReplayIdx] = useState(0);
    const [replayTotal, setReplayTotal] = useState(0);

    useEffect(() => {
        activeStudiesRef.current = activeStudies;
        if (!studiesRestoredRef.current) return;
        writePersistedTvState(storageKey, {
            hasSaved: true,
            indicatorIds: Object.keys(activeStudies),
            ofUserVolume,
            footprintViewOpen,
            resolution: activeRes,
            chartStyle: activeChartStyle,
            candlesHidden,
        });
    }, [storageKey, activeStudies, ofUserVolume, footprintViewOpen, activeRes, activeChartStyle, candlesHidden]);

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
        if (!chart || typeof chart.getAllStudies !== "function") return;
        try {
            const list = chart.getAllStudies() || [];
            const mapped = {};
            for (const st of list) {
                const nm = String(st.name || "");
                const lower = nm.toLowerCase();
                const hitOrderFlow = ORDER_FLOW_STUDIES.find(
                    (o) =>
                        nm === o.label ||
                        nm === o.tvName ||
                        (o.id === "volume_bars" && lower === "volume") ||
                        (o.id === "of_delta" && lower.includes("per-candle delta")) ||
                        (o.id === "of_cvd" && (lower.includes("cumulative volume delta") || lower.includes("cvd"))) ||
                        (o.id === "of_big_trades" && lower.includes("big trades")) ||
                        (o.id === "of_footprint" && lower.includes("footprint")) ||
                        (o.id === "of_session_vp" && lower.includes("session volume profile")) ||
                        (o.id === "of_absorption" && lower.includes("absorption")) ||
                        (o.id === "prev_day_hl" && (lower.includes("prev day") || lower.includes("previous day")))
                );
                if (hitOrderFlow) {
                    mapped[hitOrderFlow.id] = st.id;
                    continue;
                }
                const hitInd = INDICATORS.find(
                    (ind) =>
                        nm === ind.tvName ||
                        nm === ind.label ||
                        lower === ind.tvName.toLowerCase() ||
                        (ind.id === "vwap" && lower === "vwap") ||
                        (ind.id === "sma" && (lower === "moving average" || lower.includes("moving average simple"))) ||
                        (ind.id === "ema" && lower.includes("moving average exponential")) ||
                        (ind.id === "rsi" && lower.includes("relative strength index")) ||
                        (ind.id === "adx" && (lower === "directional movement" || lower.includes("directional movement")))
                );
                if (hitInd) mapped[hitInd.id] = st.id;
            }
            setActiveStudies((prev) => ({ ...prev, ...mapped }));
            return mapped;
        } catch {
            /* older builds may omit getAllStudies */
            return {};
        }
    }, []);

    const handleAddIndicator = useCallback(
        (indicator) => {
            if (indicator?.id === "of_footprint" || indicator?.id === "of_big_trades") {
                setFootprintViewOpen(true);
            }
            if (indicator?.id === "volume_bars") {
                setOfUserVolume(true);
            }
            const chart = getActiveChart();
            if (!chart || typeof chart.createStudy !== "function") return;
            try {
                const result = chart.createStudy(indicator.tvName, !!indicator.forceOverlay, false, {});
                if (result && typeof result.then === "function") {
                    result
                        .then((id) => setActiveStudies((prev) => ({ ...prev, [indicator.id]: id })))
                        .catch((e) => console.warn(`[TradingViewChart] createStudy(${indicator.tvName}) failed:`, e));
                } else if (result != null) {
                    setActiveStudies((prev) => ({ ...prev, [indicator.id]: result }));
                }
            } catch (e) {
                console.warn(`[TradingViewChart] createStudy(${indicator.tvName}) failed:`, e);
            }
        },
        [getActiveChart]
    );

    const handleRemoveIndicator = useCallback(
        (id) => {
            if (id === "of_footprint" || id === "of_big_trades") {
                const otherKey = id === "of_footprint" ? "of_big_trades" : "of_footprint";
                if (activeStudiesRef.current[otherKey] == null) {
                    setFootprintViewOpen(false);
                }
            }
            if (id === "volume_bars") {
                setOfUserVolume(false);
            }
            const entityId = activeStudiesRef.current[id];
            const chart = getActiveChart();
            if (chart && entityId != null && typeof chart.removeEntity === "function") {
                try {
                    chart.removeEntity(entityId);
                } catch (e) {
                    console.warn("[TradingViewChart] removeEntity failed:", e);
                }
            }
            setActiveStudies((prev) => {
                const next = { ...prev };
                delete next[id];
                return next;
            });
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
        [getActiveChart]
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

    const activateFixedRangeVp = useCallback(() => {
        toggleOrderFlowTool({
            id: "of_vr_vp",
            label: "Fixed Range VP",
            tvName: "Volume Profile Visible Range",
            forceOverlay: true,
        });
        setOrderFlowOpen(false);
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
            const hit = ORDER_FLOW_STUDIES.find((o) => o.shortcut === k);
            if (hit) {
                e.preventDefault();
                toggleOrderFlowTool(hit);
            }
        };
        window.addEventListener("keydown", onOrderFlowShortcut);
        return () => window.removeEventListener("keydown", onOrderFlowShortcut);
    }, [activateFixedRangeVp, toggleHideCandles, toggleOrderFlowTool, indicatorsOpen, symbolSearchOpen, footprintViewOpen]);

    const applyResolution = useCallback(
        (res) => {
            const normalized = normalizeToTvResolution(res);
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
        [getActiveChart]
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
            replayCutoffSecRef.current = null;
            setReplayActive(false);
            setReplayPlaying(false);
            setLocalSymbol(up);
            if (typeof onSymbolChange === "function") {
                onSymbolChange(up);
            }
        },
        [onSymbolChange]
    );

    const applyChartStyle = useCallback(
        (styleId) => {
            setActiveChartStyle(String(styleId));
            setStyleOpen(false);
            const chart = getActiveChart();
            if (chart && typeof chart.setChartType === "function") {
                try {
                    chart.setChartType(Number(styleId));
                } catch {
                    /* safe */
                }
            }
        },
        [getActiveChart]
    );

    const applyLayout = useCallback((layoutId) => {
        setActiveLayout(layoutId);
        setLayoutOpen(false);
        // Must gate on chartReadyRef, not just widgetRef — widgetRef.current is
        // set synchronously right after `new TradingView.widget(...)` returns,
        // well before its iframe has actually finished loading. Calling
        // setLayout() before then throws inside the widget's _innerAPI(), which
        // the catch below swallowed silently — this was why the Select Layout
        // button looked like it did nothing.
        if (!widgetRef.current || !chartReadyRef.current) return;
        try {
            if (typeof widgetRef.current.setLayout === "function") {
                widgetRef.current.setLayout(layoutId);
            }
        } catch (e) {
            console.warn("[TradingViewChart] setLayout error:", e);
        }
    }, []);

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
        try {
            if (widgetRef.current && typeof widgetRef.current.save === "function") {
                widgetRef.current.save((state) => {
                    try {
                        localStorage.setItem(`bazaar_tv_layout_${contextKey}`, JSON.stringify(state));
                    } catch {
                        /* safe */
                    }
                });
            }
            setSaveToast("Saved");
            setTimeout(() => setSaveToast(""), 1800);
        } catch {
            /* safe */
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
        const el = wrapperRef.current;
        if (!el) return;
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
        } else if (el.requestFullscreen) {
            el.requestFullscreen().catch(() => {});
        }
    }, []);

    // Bar Replay controls
    const applyReplayIndex = useCallback(
        (idx) => {
            const bars = loadedBarsRef.current;
            if (!bars.length) return;
            const clamped = Math.max(5, Math.min(bars.length - 1, idx));
            setReplayIdx(clamped);
            setReplayTotal(bars.length);
            replayCutoffSecRef.current = Math.floor(bars[clamped].time / 1000);
            try {
                getActiveChart()?.resetData?.();
            } catch {
                /* safe */
            }
        },
        [getActiveChart]
    );

    const toggleReplay = useCallback(() => {
        if (replayActive) {
            replayCutoffSecRef.current = null;
            setReplayPlaying(false);
            setReplayActive(false);
            try {
                getActiveChart()?.resetData?.();
            } catch {
                /* safe */
            }
            return;
        }
        const bars = loadedBarsRef.current;
        const startIdx = bars.length > 25 ? Math.max(5, bars.length - 25) : Math.max(1, Math.floor(bars.length / 2));
        setReplayActive(true);
        setReplayPlaying(false);
        if (bars.length > 5) {
            applyReplayIndex(startIdx);
        }
    }, [replayActive, applyReplayIndex, getActiveChart]);

    useEffect(() => {
        if (!replayActive || !replayPlaying) return;
        const id = setInterval(() => {
            setReplayIdx((prev) => {
                const total = loadedBarsRef.current.length;
                if (prev + 1 >= total) {
                    setReplayPlaying(false);
                    return prev;
                }
                const next = prev + 1;
                replayCutoffSecRef.current = Math.floor(loadedBarsRef.current[next].time / 1000);
                try {
                    getActiveChart()?.resetData?.();
                } catch {
                    /* safe */
                }
                return next;
            });
        }, 700);
        return () => clearInterval(id);
    }, [replayActive, replayPlaying, getActiveChart]);

    useEffect(() => {
        pendingChartStyleRef.current = chartStyle;
        pendingSymbolRef.current = cleanSymbol;
        pendingIntervalRef.current = normalizedInterval;
        compareSymbolRef.current = compareSymbol;
    }, [chartStyle, cleanSymbol, normalizedInterval, compareSymbol]);

    // 1. IN-PLACE CHART STYLE SWITCHER
    useEffect(() => {
        if (!widgetRef.current || !chartReadyRef.current) return;
        try {
            const chart =
                typeof widgetRef.current.activeChart === "function"
                    ? widgetRef.current.activeChart()
                    : typeof widgetRef.current.chart === "function"
                      ? widgetRef.current.chart()
                      : null;
            if (chart && typeof chart.setChartType === "function") {
                chart.setChartType(Number(chartStyle || 1));
            }
        } catch (e) {
            console.warn("[TradingViewChart] setChartType error:", e);
        }
    }, [chartStyle]);

    // 2. IN-PLACE SYMBOL SWITCHER
    useEffect(() => {
        if (!widgetRef.current || !chartReadyRef.current) return;
        try {
            if (typeof widgetRef.current.setSymbol === "function") {
                widgetRef.current.setSymbol(cleanSymbol, normalizedInterval);
            } else {
                const chart = typeof widgetRef.current.activeChart === "function" ? widgetRef.current.activeChart() : null;
                if (chart && typeof chart.setSymbol === "function") {
                    chart.setSymbol(cleanSymbol);
                }
            }
        } catch (e) {
            console.warn("[TradingViewChart] setSymbol error:", e);
        }
    }, [cleanSymbol, normalizedInterval]);

    // 3. IN-PLACE RESOLUTION SWITCHER WHEN PARENT PROP CHANGES
    useEffect(() => {
        if (!widgetRef.current || !chartReadyRef.current) return;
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

    // 4. IN-PLACE THEME SWITCHER
    useEffect(() => {
        if (!widgetRef.current || !chartReadyRef.current) return;
        try {
            const applyPaneOverrides = () => {
                try {
                    const chart = typeof widgetRef.current.activeChart === "function" ? widgetRef.current.activeChart() : null;
                    if (chart && typeof chart.applyOverrides === "function") {
                        chart.applyOverrides({
                            "paneProperties.background": isDark ? "#0b1420" : "#ffffff",
                            "paneProperties.backgroundType": "solid",
                            "paneProperties.vertGridProperties.color": isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(0, 0, 0, 0.04)",
                            "paneProperties.horzGridProperties.color": isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(0, 0, 0, 0.04)",
                        });
                    }
                } catch (e) {
                    console.warn("[TradingViewChart] applyOverrides error:", e);
                }
            };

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
    }, [isDark]);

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
            if (isLocal) {
                const datafeed = createBazaarDatafeed({
                    getReplayCutoff: () => replayCutoffSecRef.current,
                    onBarsLoaded: (bars) => {
                        if (replayCutoffSecRef.current == null && Array.isArray(bars) && bars.length) {
                            const merged = new Map(loadedBarsRef.current.map((b) => [b.time, b]));
                            bars.forEach((b) => merged.set(b.time, b));
                            loadedBarsRef.current = [...merged.values()].sort((a, b) => a.time - b.time);
                            setReplayTotal(loadedBarsRef.current.length);
                        }
                    },
                });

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
                    studies: persistedRef.current?.hasSaved ? [] : studies,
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
                        "paneProperties.background": isDark ? "#080c14" : "#ffffff",
                        "paneProperties.backgroundType": "solid",
                        "paneProperties.vertGridProperties.color": isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.05)",
                        "paneProperties.horzGridProperties.color": isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.05)",
                        "scalesProperties.fontSize": window.innerWidth >= 2200 ? 13 : window.innerWidth >= 1600 ? 12 : 11,
                        "mainSeriesProperties.candleStyle.upColor": "#00c853",
                        "mainSeriesProperties.candleStyle.downColor": "#ff1744",
                        "mainSeriesProperties.candleStyle.borderUpColor": "#00c853",
                        "mainSeriesProperties.candleStyle.borderDownColor": "#ff1744",
                        "mainSeriesProperties.candleStyle.wickUpColor": "#00c853",
                        "mainSeriesProperties.candleStyle.wickDownColor": "#ff1744",
                        "mainSeriesProperties.hollowCandleStyle.upColor": "#00c853",
                        "mainSeriesProperties.hollowCandleStyle.downColor": "#ff1744",
                        "mainSeriesProperties.hollowCandleStyle.borderUpColor": "#00c853",
                        "mainSeriesProperties.hollowCandleStyle.borderDownColor": "#ff1744",
                        "mainSeriesProperties.haStyle.upColor": "#00c853",
                        "mainSeriesProperties.haStyle.downColor": "#ff1744",
                        "mainSeriesProperties.haStyle.borderUpColor": "#00c853",
                        "mainSeriesProperties.haStyle.borderDownColor": "#ff1744",
                        "mainSeriesProperties.haStyle.wickUpColor": "#00c853",
                        "mainSeriesProperties.haStyle.wickDownColor": "#ff1744",
                        "mainSeriesProperties.barStyle.upColor": "#00c853",
                        "mainSeriesProperties.barStyle.downColor": "#ff1744",
                    },
                    studies_overrides: {
                        "volume.volume.color.0": "#ff1744",
                        "volume.volume.color.1": "#00c853",
                        "volume.volume.transparency": 25,
                        "volume profile visible range.volume profile.upVolumeColor": "rgba(0, 200, 83, 0.55)",
                        "volume profile visible range.volume profile.downVolumeColor": "rgba(255, 23, 68, 0.55)",
                        "volume profile visible range.volume profile.valueAreaUpVolumeColor": "rgba(0, 230, 118, 0.78)",
                        "volume profile visible range.volume profile.valueAreaDownVolumeColor": "rgba(255, 23, 68, 0.78)",
                        "volume profile visible range.volume profile.pocColor": "#ffb300",
                    },
                });

                widget.onChartReady(() => {
                    chartReadyRef.current = true;
                    try {
                        const chart = widget.activeChart();
                        if (chart && typeof chart.applyOverrides === "function") {
                            chart.applyOverrides({
                                "paneProperties.background": isDark ? "#080c14" : "#ffffff",
                                "paneProperties.backgroundType": "solid",
                                "paneProperties.vertGridProperties.color": isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.05)",
                                "paneProperties.horzGridProperties.color": isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.05)",
                                "scalesProperties.fontSize": window.innerWidth >= 2200 ? 13 : window.innerWidth >= 1600 ? 12 : 11,
                            });
                        }
                        try {
                            const priceScale = chart?.getPanes?.()[0]?.getMainSourcePriceScale?.();
                            if (priceScale && typeof priceScale.setMode === "function") {
                                priceScale.setMode(0);
                            }
                        } catch {
                            /* safe */
                        }
                        if (chart && pendingChartStyleRef.current) {
                            chart.setChartType(Number(pendingChartStyleRef.current));
                        }
                        if (pendingSymbolRef.current && pendingSymbolRef.current !== cleanSymbol) {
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
                            const existing = syncStudiesFromChart(chart) || {};
                            const savedIds = persistedRef.current?.hasSaved && Array.isArray(persistedRef.current.indicatorIds)
                                ? persistedRef.current.indicatorIds
                                : null;
                            if (!savedIds) {
                                studiesRestoredRef.current = true;
                                return;
                            }
                            const pending = savedIds.filter((id) => existing[id] == null);
                            if (!pending.length) {
                                studiesRestoredRef.current = true;
                                return;
                            }
                            const restoredMap = { ...existing };
                            const promises = pending.map((id) => {
                                const spec =
                                    ORDER_FLOW_STUDIES.find((o) => o.id === id) ||
                                    INDICATORS.find((i) => i.id === id) ||
                                    (id === "of_vr_vp"
                                        ? { id: "of_vr_vp", tvName: "Volume Profile Visible Range", forceOverlay: true }
                                        : null);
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
                if (widgetRef.current && typeof widgetRef.current.remove === "function") {
                    widgetRef.current.remove();
                }
            } catch {
                /* safe */
            }
            widgetRef.current = null;
            chartReadyRef.current = false;
            studiesRestoredRef.current = false;
            setActiveStudies({});
        };
    }, [libStatus]); // eslint-disable-line react-hooks/exhaustive-deps

    const jumpToDate = useCallback(
        (dateStr) => {
            setSelectedDate(dateStr);
            const chart = getActiveChart();
            if (!chart || typeof chart.setVisibleRange !== "function") return;
            if (!dateStr) {
                if (typeof chart.resetData === "function") {
                    try {
                        chart.executeActionById?.("chartReset");
                    } catch {
                        /* safe */
                    }
                }
                return;
            }
            const [yy, mm, dd] = dateStr.split("-").map(Number);
            if (!yy || !mm || !dd) return;
            const isDaily = /^(1D|1W|1M|3M|6M|12M)$/i.test(normalizedInterval);
            let from;
            let to;
            if (isDaily) {
                const endUtc = Math.floor(Date.UTC(yy, mm - 1, dd, 23, 59, 59) / 1000);
                from = endUtc - 60 * 86400;
                to = endUtc + 2 * 86400;
            } else {
                // Full IST trading session for chosen date (padded ±15m)
                const istOffset = 19800;
                from = Math.floor(Date.UTC(yy, mm - 1, dd, 9, 0, 0) / 1000) - istOffset;
                to = Math.floor(Date.UTC(yy, mm - 1, dd, 15, 45, 0) / 1000) - istOffset;
            }
            try {
                Promise.resolve(chart.setVisibleRange({ from, to })).catch(() => {});
            } catch {
                /* safe */
            }
        },
        [getActiveChart, normalizedInterval]
    );

    const shiftSelectedDate = useCallback(
        (deltaDays) => {
            const base = selectedDate && /^\d{4}-\d{2}-\d{2}$/.test(selectedDate)
                ? new Date(`${selectedDate}T00:00:00Z`)
                : new Date();
            base.setUTCDate(base.getUTCDate() + deltaDays);
            const next = base.toISOString().slice(0, 10);
            const todayIso = new Date(Date.now() + 19800 * 1000).toISOString().slice(0, 10);
            jumpToDate(next > todayIso ? todayIso : next);
        },
        [selectedDate, jumpToDate]
    );

    const [todayIstIso] = useState(() => new Date(Date.now() + 19800 * 1000).toISOString().slice(0, 10));

    const activeOrderFlowCount = ORDER_FLOW_STUDIES.filter((o) => activeStudies[o.id] != null).length + (activeStudies.of_vr_vp != null ? 1 : 0);
    const enableAllOrderFlow = () => {
        for (const tool of ORDER_FLOW_STUDIES) {
            if (tool.id !== "prev_day_hl" && activeStudiesRef.current[tool.id] == null) {
                handleAddIndicator(tool);
            }
        }
        setOfUserVolume(true);
        setFootprintViewOpen(true);
        setOrderFlowOpen(false);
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
            className={`relative flex flex-col flex-1 w-full h-full bg-surface ${className}`}
            style={{ height: height || "100%", width: "100%" }}
        >
            <style>{`
                .tradingview-widget-copyright { display: none !important; }
                .tv-embed-widget-wrapper__header { display: none !important; }
                #${containerId}, #${containerId} > div, #${containerId} iframe {
                    height: 100% !important;
                    min-height: 100% !important;
                    width: 100% !important;
                }
            `}</style>

            {/* Transparent click/tap-away backdrop so clicking inside the TradingView iframe
                or anywhere outside closes Order flow / Timeframes / Candles / Layout menus immediately */}
            {libStatus.isLocal && (orderFlowOpen || tfOpen || styleOpen || layoutOpen) && (
                <div
                    className="fixed inset-0 z-40"
                    onMouseDown={closeAllMenus}
                    onTouchStart={closeAllMenus}
                    aria-hidden="true"
                />
            )}

            {/* Native TradingView Header Toolbar */}
            {libStatus.isLocal && (
                <div
                    className="font-tv relative flex items-center justify-between gap-1 px-1.5 sm:px-2 py-1 min-h-[38px] border-b shrink-0 z-50 overflow-x-auto no-scrollbar sm:overflow-visible"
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
                            className="tv-btn gap-1 sm:gap-1.5 px-1.5 sm:px-2 max-w-[125px] sm:max-w-[200px]"
                        >
                            <TvSearchIcon size={15} className="shrink-0 opacity-85" />
                            <span className="truncate text-xs sm:text-sm font-semibold leading-none tracking-tight">
                                {formatReadableContract(cleanSymbol)}
                            </span>
                        </button>

                        <span className="tv-sep" aria-hidden="true" />

                        {/* Quick Timeframes + Dropdown */}
                        <div ref={tfMenuRef} className="relative flex items-center">
                            <div className="hidden xl:inline-flex items-center">
                                {PINNED_TV_INTERVALS.map((it) => {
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
                                <span className="xl:hidden">{formatTvResLabel(normalizedInterval)}</span>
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
                                                        return (
                                                            <button
                                                                key={item.tv}
                                                                type="button"
                                                                onClick={() => applyResolution(item.tv)}
                                                                className={`flex w-full items-center justify-between px-3 py-1.5 text-sm leading-5 cursor-pointer ${
                                                                    active ? "tv-popup-item-active font-medium" : "tv-popup-item font-normal"
                                                                }`}
                                                            >
                                                                <span>{item.label}</span>
                                                                <span
                                                                    className="tabular-nums text-xs"
                                                                    style={{ color: active ? "currentColor" : "var(--tv-tb-text-muted)" }}
                                                                >
                                                                    {item.short}
                                                                </span>
                                                            </button>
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
                            <span className="hidden sm:inline">Indicators</span>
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
                                        background: "linear-gradient(135deg, rgba(0,200,83,0.22), rgba(41,121,255,0.25), rgba(255,179,0,0.24))",
                                        border: "1px solid rgba(41,121,255,0.4)",
                                        color: isDark ? "#60a5fa" : "#2563eb",
                                    }}
                                >
                                    <TvLayersIcon size={13} className="shrink-0" />
                                </span>
                                <span>Order flow</span>
                                {activeOrderFlowCount > 0 && (
                                    <span
                                        className="inline-flex min-w-[18px] items-center justify-center rounded-full px-1 text-micro font-bold leading-4 tabular-nums text-white"
                                        style={{
                                            background: "linear-gradient(135deg, #2979ff, #00c853)",
                                        }}
                                    >
                                        {activeOrderFlowCount}
                                    </span>
                                )}
                                <TvChevronDownIcon size={14} className="opacity-75" />
                            </button>

                            {orderFlowOpen && (
                                <div className="tv-popup font-tv fixed left-2 right-2 top-[112px] sm:absolute sm:left-0 sm:right-auto sm:top-full sm:mt-1 z-50 sm:w-80 max-h-[75dvh] overflow-y-auto py-1.5 divide-y divide-[var(--tv-tb-divider)]">
                                    <div className="pb-1">
                                        <div className="flex items-center justify-between px-3 py-1">
                                            <span
                                                className="text-label font-semibold uppercase leading-4 tracking-[0.5px]"
                                                style={{ color: "var(--tv-tb-text-muted)" }}
                                            >
                                                Order flow tools
                                            </span>
                                            <button
                                                type="button"
                                                onClick={enableAllOrderFlow}
                                                className="rounded-[4px] px-1.5 py-0.5 text-[0.625rem] font-bold uppercase tracking-[0.3px] cursor-pointer hover:opacity-90"
                                                style={{
                                                    background: "linear-gradient(135deg, rgba(0,200,83,0.2), rgba(41,121,255,0.22))",
                                                    color: isDark ? "#69f0ae" : "#00702e",
                                                    border: "1px solid rgba(0,200,83,0.38)",
                                                }}
                                            >
                                                Enable all
                                            </button>
                                        </div>
                                        {ORDER_FLOW_STUDIES.slice(0, 7).map((tool) => {
                                            const isOn = activeStudies[tool.id] != null;
                                            const vis = ORDER_FLOW_VISUALS[tool.id];
                                            return (
                                                <div
                                                    key={tool.id}
                                                    className={`flex w-full items-center justify-between px-2.5 py-1.5 text-sm leading-5 ${
                                                        isOn ? "font-semibold" : "tv-popup-item font-normal"
                                                    }`}
                                                    style={
                                                        isOn
                                                            ? {
                                                                  backgroundColor: vis?.bg || "var(--tv-tb-active-bg)",
                                                                  color: isDark ? "#f8fafc" : "#0f172a",
                                                              }
                                                            : undefined
                                                    }
                                                >
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleOrderFlowTool(tool)}
                                                        className="flex flex-1 items-center gap-2.5 min-w-0 text-left cursor-pointer"
                                                    >
                                                        <OrderFlowBadge id={tool.id} active={isOn} isDark={isDark} />
                                                        <span className="truncate">{tool.label}</span>
                                                        {isOn && (
                                                            <TvCheckIcon
                                                                size={13}
                                                                className="shrink-0"
                                                                style={{ color: isDark ? vis?.color : vis?.lightColor }}
                                                            />
                                                        )}
                                                    </button>
                                                    <span className="flex items-center gap-1.5 shrink-0 ml-2">
                                                        <span
                                                            className="text-micro font-semibold tabular-nums rounded px-1.5 py-0.5 border"
                                                            style={{
                                                                borderColor: isOn ? vis?.border : "var(--tv-tb-divider)",
                                                                color: isOn ? (isDark ? vis?.color : vis?.lightColor) : "var(--tv-tb-text-muted)",
                                                            }}
                                                        >
                                                            {tool.shortcut}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setOrderFlowOpen(false);
                                                                handleOpenStudySettings(tool.id);
                                                            }}
                                                            title={`${tool.label} Settings`}
                                                            aria-label={`${tool.label} Settings`}
                                                            className="tv-btn h-6 w-6 opacity-75 hover:opacity-100"
                                                        >
                                                            <FiSliders size={12} />
                                                        </button>
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>

                                    <div className="pt-1 space-y-0.5">
                                        {(() => {
                                            const mtfTool = ORDER_FLOW_STUDIES[7];
                                            const isOn = activeStudies[mtfTool.id] != null;
                                            const vis = ORDER_FLOW_VISUALS[mtfTool.id];
                                            return (
                                                <button
                                                    type="button"
                                                    onClick={() => toggleOrderFlowTool(mtfTool)}
                                                    className={`flex w-full items-center justify-between px-2.5 py-1.5 text-sm leading-5 cursor-pointer ${
                                                        isOn ? "font-semibold" : "tv-popup-item font-normal"
                                                    }`}
                                                    style={isOn ? { backgroundColor: vis?.bg } : undefined}
                                                >
                                                    <span className="flex items-center gap-2.5 min-w-0">
                                                        <OrderFlowBadge id={mtfTool.id} active={isOn} isDark={isDark} />
                                                        <span className="truncate">Multi-Timeframe Analysis</span>
                                                    </span>
                                                    <span
                                                        className="ml-2 text-micro font-semibold tabular-nums rounded px-1.5 py-0.5 border shrink-0"
                                                        style={{
                                                            borderColor: isOn ? vis?.border : "var(--tv-tb-divider)",
                                                            color: isOn ? (isDark ? vis?.color : vis?.lightColor) : "var(--tv-tb-text-muted)",
                                                        }}
                                                    >
                                                        M
                                                    </span>
                                                </button>
                                            );
                                        })()}

                                        <button
                                            type="button"
                                            onClick={() => {
                                                setOrderFlowOpen(false);
                                                setOptionChainOpen(true);
                                            }}
                                            className="tv-popup-item flex w-full items-center justify-between px-2.5 py-1.5 text-sm leading-5 cursor-pointer"
                                        >
                                            <span className="flex items-center gap-2.5 min-w-0">
                                                <OrderFlowBadge id="option_chain" isDark={isDark} />
                                                <span className="truncate">Option Chain</span>
                                            </span>
                                            <span
                                                className="ml-2 text-micro font-semibold rounded px-1.5 py-0.5 border shrink-0"
                                                style={{
                                                    borderColor: ORDER_FLOW_VISUALS.option_chain.border,
                                                    color: isDark ? "#c084fc" : "#7e22ce",
                                                }}
                                            >
                                                Popup
                                            </span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={activateFixedRangeVp}
                                            className={`flex w-full items-center justify-between px-2.5 py-1.5 text-sm leading-5 cursor-pointer ${
                                                activeStudies.of_vr_vp != null
                                                    ? "font-semibold"
                                                    : "tv-popup-item font-normal"
                                            }`}
                                            style={activeStudies.of_vr_vp != null ? { backgroundColor: ORDER_FLOW_VISUALS.of_vr_vp.bg } : undefined}
                                        >
                                            <span className="flex items-center gap-2.5 min-w-0">
                                                <OrderFlowBadge id="of_vr_vp" active={activeStudies.of_vr_vp != null} isDark={isDark} />
                                                <span className="truncate">Fixed Range VP</span>
                                            </span>
                                            <span
                                                className="ml-2 text-micro font-semibold tabular-nums rounded px-1.5 py-0.5 border shrink-0"
                                                style={{
                                                    borderColor: activeStudies.of_vr_vp != null ? ORDER_FLOW_VISUALS.of_vr_vp.border : "var(--tv-tb-divider)",
                                                    color: activeStudies.of_vr_vp != null ? (isDark ? "#fbbf24" : "#b45309") : "var(--tv-tb-text-muted)",
                                                }}
                                            >
                                                R
                                            </span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={toggleHideCandles}
                                            className={`flex w-full items-center justify-between px-2.5 py-1.5 text-sm leading-5 cursor-pointer ${
                                                candlesHidden ? "font-semibold" : "tv-popup-item font-normal"
                                            }`}
                                            style={candlesHidden ? { backgroundColor: ORDER_FLOW_VISUALS.hide_candles.bg } : undefined}
                                        >
                                            <span className="flex items-center gap-2.5 min-w-0">
                                                <OrderFlowBadge id="hide_candles" active={candlesHidden} isDark={isDark} eyeState={candlesHidden} />
                                                <span className="truncate">{candlesHidden ? "Show Candles" : "Hide Candles"}</span>
                                            </span>
                                            <span
                                                className="ml-2 text-micro font-semibold tabular-nums rounded px-1.5 py-0.5 border shrink-0"
                                                style={{
                                                    borderColor: candlesHidden ? ORDER_FLOW_VISUALS.hide_candles.border : "var(--tv-tb-divider)",
                                                    color: candlesHidden ? (isDark ? "#fb923c" : "#ea580c") : "var(--tv-tb-text-muted)",
                                                }}
                                            >
                                                H
                                            </span>
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>

                        <span className="tv-sep hidden sm:inline-block" aria-hidden="true" />

                        {/* Bar Replay */}
                        <button
                            type="button"
                            onClick={toggleReplay}
                            title="Bar Replay"
                            className={`tv-btn gap-1 px-2 text-sm font-normal leading-none ${replayActive ? "tv-btn-active font-medium" : ""}`}
                        >
                            <TvReplayIcon size={22} className="shrink-0" />
                            <span className="hidden sm:inline">Replay</span>
                        </button>
                    </div>

                    {/* Right Group: Layout | Undo/Redo | Save | Settings / Fullscreen / Camera */}
                    <div className="flex items-center gap-0.5 ml-auto shrink-0">
                        {/* Layout Selector */}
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

                        {/* Undo / Redo */}
                        <button
                            type="button"
                            onClick={handleUndo}
                            title="Undo"
                            aria-label="Undo"
                            className="tv-btn w-[30px]"
                        >
                            <TvUndoIcon size={22} />
                        </button>
                        <button
                            type="button"
                            onClick={handleRedo}
                            title="Redo"
                            aria-label="Redo"
                            className="tv-btn w-[30px]"
                        >
                            <TvRedoIcon size={22} />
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
                            <span className="hidden md:inline">{saveToast || "Save"}</span>
                        </button>

                        <span className="tv-sep" aria-hidden="true" />

                        {/* Settings / Fullscreen / Camera */}
                        <button
                            type="button"
                            onClick={handleSettings}
                            title="Chart Settings"
                            aria-label="Chart Settings"
                            className="tv-btn w-[30px]"
                        >
                            <TvSettingsIcon size={22} />
                        </button>
                        <button
                            type="button"
                            onClick={handleFullscreen}
                            title="Fullscreen Mode"
                            aria-label="Fullscreen"
                            className="tv-btn w-[30px]"
                        >
                            <TvFullscreenIcon size={22} />
                        </button>
                        <button
                            type="button"
                            onClick={handleScreenshot}
                            title="Take a Snapshot"
                            aria-label="Download Chart Snapshot"
                            className="tv-btn w-[30px]"
                        >
                            <TvCameraIcon size={22} />
                        </button>
                    </div>
                </div>
            )}

            {/* Bar Replay Transport Controls (TradingView-styled) */}
            {libStatus.isLocal && replayActive && (
                <div
                    className="font-tv flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-sm shrink-0"
                    style={{
                        backgroundColor: "var(--tv-tb-popup-bg)",
                        borderColor: "var(--tv-tb-divider)",
                        color: "var(--tv-tb-text)",
                    }}
                >
                    <div className="flex items-center gap-1">
                        <span
                            className="mr-1.5 text-label uppercase tracking-[0.4px]"
                            style={{ color: "var(--tv-tb-active-text)" }}
                        >
                            Replay
                        </span>
                        <button
                            type="button"
                            onClick={() => applyReplayIndex(replayIdx - 1)}
                            className="tv-btn w-7 h-7"
                            title="Step Back"
                        >
                            <FiSkipBack size={13} />
                        </button>
                        <button
                            type="button"
                            onClick={() => setReplayPlaying((v) => !v)}
                            className="inline-flex h-7 items-center gap-1.5 rounded-[4px] bg-[#2962ff] px-3 text-xs font-medium text-white hover:bg-[#1e53e5] cursor-pointer"
                        >
                            {replayPlaying ? <FiPause size={12} /> : <FiPlay size={12} />}
                            <span>{replayPlaying ? "Pause" : "Play"}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => applyReplayIndex(replayIdx + 1)}
                            className="tv-btn w-7 h-7"
                            title="Step Forward"
                        >
                            <FiSkipForward size={13} />
                        </button>
                    </div>
                    <div className="flex items-center gap-2.5 tabular-nums text-xs" style={{ color: "var(--tv-tb-text-muted)" }}>
                        <input
                            type="range"
                            min={5}
                            max={Math.max(6, replayTotal - 1)}
                            value={Math.min(Math.max(5, replayIdx), Math.max(6, replayTotal - 1))}
                            onChange={(e) => applyReplayIndex(Number(e.target.value))}
                            className="w-28 sm:w-44 accent-[#2962ff] cursor-pointer"
                        />
                        <span>
                            {replayIdx + 1}/{Math.max(1, replayTotal)}
                        </span>
                        <button
                            type="button"
                            onClick={toggleReplay}
                            className="tv-btn gap-1 px-2 h-7 text-xs font-normal"
                        >
                            <FiX size={13} />
                            <span>Live</span>
                        </button>
                    </div>
                </div>
            )}

            <div className="relative flex-1 flex flex-col min-h-0 w-full overflow-hidden">
                <div id={containerId} ref={containerRef} style={{ height: "100%", width: "100%" }} className="flex-1 h-full w-full" />
                {footprintViewOpen && (
                    /* Full takeover — the native TradingView chart (candles, its own
                       left drawing toolbar, bottom range bar) must not show through
                       around the edges while the order-flow/footprint view is open. */
                    <div className="absolute inset-0 z-10">
                        <OrderFlowFootprintChart
                            symbol={cleanSymbol}
                            resolution={normalizedInterval}
                            selectedDate={selectedDate}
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
                            }}
                            onClose={() => setFootprintViewOpen(false)}
                        />
                    </div>
                )}
            </div>

            {/* Bottom Date / Calendar Selector Bar — visible on BOTH TradingView & Order Flow / Footprint */}
            <div
                className="font-tv flex flex-wrap items-center justify-between gap-2 border-t px-2.5 sm:px-3 py-1.5 text-xs shrink-0 z-20"
                style={{
                    backgroundColor: "var(--tv-tb-popup-bg)",
                    borderColor: "var(--tv-tb-divider)",
                    color: "var(--tv-tb-text)",
                }}
            >
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide shrink-0" style={{ color: "var(--tv-tb-text-muted)" }}>
                        <FiCalendar size={12} className="text-emerald-500" />
                        <span className="hidden sm:inline">Go to date</span>
                    </span>
                    <button
                        type="button"
                        onClick={() => shiftSelectedDate(-1)}
                        title="Previous day"
                        aria-label="Previous day"
                        className="tv-btn h-6 w-6 shrink-0"
                    >
                        <FiChevronLeft size={14} />
                    </button>
                    <input
                        type="date"
                        value={selectedDate}
                        max={todayIstIso}
                        onChange={(e) => jumpToDate(e.target.value)}
                        aria-label="Select chart date"
                        className="h-6 rounded-[4px] border px-2 text-xs font-medium tabular-nums cursor-pointer focus:outline-none focus:border-emerald-500"
                        style={{
                            backgroundColor: "var(--tv-tb-bg)",
                            borderColor: "var(--tv-tb-divider)",
                            color: "var(--tv-tb-text)",
                            colorScheme: isDark ? "dark" : "light",
                        }}
                    />
                    <button
                        type="button"
                        onClick={() => shiftSelectedDate(1)}
                        title="Next day"
                        aria-label="Next day"
                        className="tv-btn h-6 w-6 shrink-0"
                    >
                        <FiChevronRight size={14} />
                    </button>
                    {[
                        { label: "1D", days: 0 },
                        { label: "1W", days: -7 },
                        { label: "1M", days: -30 },
                    ].map((preset) => (
                        <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                                const d = new Date(Date.now() + 19800 * 1000);
                                d.setUTCDate(d.getUTCDate() + preset.days);
                                jumpToDate(d.toISOString().slice(0, 10));
                            }}
                            className="tv-btn h-6 px-2 text-[11px] font-medium shrink-0"
                        >
                            {preset.label}
                        </button>
                    ))}
                    {selectedDate && (
                        <button
                            type="button"
                            onClick={() => jumpToDate("")}
                            className="inline-flex h-6 items-center gap-1 rounded-[4px] border px-2 text-[11px] font-semibold shrink-0 cursor-pointer"
                            style={{
                                borderColor: "rgba(0, 200, 83, 0.45)",
                                backgroundColor: "rgba(0, 200, 83, 0.14)",
                                color: isDark ? "#69f0ae" : "#00702e",
                            }}
                        >
                            <FiX size={11} />
                            Latest
                        </button>
                    )}
                </div>
                <div className="hidden md:flex items-center gap-2 text-[11px] tabular-nums" style={{ color: "var(--tv-tb-text-muted)" }}>
                    <span>{footprintViewOpen ? "Order Flow Mode" : "Candlestick Mode"}</span>
                    <span>•</span>
                    <span>{selectedDate ? `Showing up to ${selectedDate}` : "Live / Latest bars"}</span>
                </div>
            </div>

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
