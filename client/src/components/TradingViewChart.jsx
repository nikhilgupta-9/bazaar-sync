import { useEffect, useRef, useState, useCallback } from "react";
// components/TradingViewChart.jsx — Standalone TradingView Charting Library
// Powered by local /charting_library/ + Bazaar Sync UDF Datafeed (/api/tv/*)
// Available site-wide with all 100+ built-in studies, PineJS Smart Money studies,
// TradingView intervals dropdown, and full Order Flow Tools (Volume, Per-Candle Delta,
// Big Trades, Footprint POC, Session Profile, MTF Analysis, Fixed Range VP, Hide Candles).
import {
    FiBarChart2,
    FiChevronDown,
    FiChevronUp,
    FiClock,
    FiEye,
    FiEyeOff,
    FiActivity,
    FiLayers,
    FiCheck,
    FiCrosshair,
    FiSearch,
    FiGrid,
    FiRewind,
    FiPlay,
    FiPause,
    FiSkipBack,
    FiSkipForward,
    FiRotateCcw,
    FiRotateCw,
    FiSave,
    FiSettings,
    FiMaximize2,
    FiCamera,
    FiX,
} from "react-icons/fi";
import { useTheme } from "../context/ThemeContext";
import { createBazaarDatafeed, formatReadableContract } from "../lib/tvDatafeed";
import IndicatorsModal from "./indicators/IndicatorsModal";
import SymbolSearchModal from "./SymbolSearchModal";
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
    { id: "of_delta", label: "AI Per-Candle Delta", shortcut: "D", tvName: "AI Order Flow: Per-Candle Delta", forceOverlay: false },
    { id: "of_big_trades", label: "AI Big Trades", shortcut: "B", tvName: "AI Order Flow: Big Trades", forceOverlay: true },
    { id: "of_footprint", label: "AI Footprint", shortcut: "F", tvName: "AI Order Flow: Footprint POC & Imbalance", forceOverlay: true },
    { id: "of_session_vp", label: "AI Session Profile", shortcut: "S", tvName: "AI Order Flow: Session Volume Profile", forceOverlay: true },
    { id: "prev_day_hl", label: "AI Multi-Timeframe Levels", shortcut: "M", tvName: "AI Previous Day High/Low", forceOverlay: true },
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
    const wrapperRef = useRef(null);
    const containerRef = useRef(null);
    const widgetRef = useRef(null);
    const chartReadyRef = useRef(false);
    const [activeChartStyle, setActiveChartStyle] = useState(String(chartStyle || "1"));
    const pendingChartStyleRef = useRef(chartStyle);
    const [localSymbol, setLocalSymbol] = useState(() => String(symbol || "NIFTY").trim().toUpperCase());
    const pendingSymbolRef = useRef(localSymbol);
    const initialRes = normalizeToTvResolution(interval);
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
    const [candlesHidden, setCandlesHidden] = useState(false);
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
    }, [activeStudies]);

    useEffect(() => {
        const up = String(symbol || "NIFTY").trim().toUpperCase();
        setLocalSymbol(up);
    }, [symbol]);

    useEffect(() => {
        setActiveChartStyle(String(chartStyle || "1"));
    }, [chartStyle]);

    useEffect(() => {
        setActiveRes(normalizeToTvResolution(interval));
    }, [interval]);

    // Close toolbar popovers on outside click / Escape
    useEffect(() => {
        if (!orderFlowOpen && !tfOpen && !styleOpen && !layoutOpen) return;
        const onDown = (e) => {
            if (orderFlowRef.current && !orderFlowRef.current.contains(e.target)) setOrderFlowOpen(false);
            if (tfMenuRef.current && !tfMenuRef.current.contains(e.target)) setTfOpen(false);
            if (styleMenuRef.current && !styleMenuRef.current.contains(e.target)) setStyleOpen(false);
            if (layoutMenuRef.current && !layoutMenuRef.current.contains(e.target)) setLayoutOpen(false);
        };
        const onKey = (e) => {
            if (e.key === "Escape") {
                setOrderFlowOpen(false);
                setTfOpen(false);
                setStyleOpen(false);
                setLayoutOpen(false);
            }
        };
        window.addEventListener("mousedown", onDown);
        window.addEventListener("keydown", onKey);
        return () => {
            window.removeEventListener("mousedown", onDown);
            window.removeEventListener("keydown", onKey);
        };
    }, [orderFlowOpen, tfOpen, styleOpen, layoutOpen]);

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
                        (o.id === "of_delta" && lower.includes("delta")) ||
                        (o.id === "of_big_trades" && lower.includes("big trades")) ||
                        (o.id === "of_footprint" && lower.includes("footprint")) ||
                        (o.id === "of_session_vp" && lower.includes("session volume profile")) ||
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
                        (ind.id === "sma" && lower.includes("moving average simple")) ||
                        (ind.id === "ema" && lower.includes("moving average exponential")) ||
                        (ind.id === "rsi" && lower.includes("relative strength index"))
                );
                if (hitInd) mapped[hitInd.id] = st.id;
            }
            setActiveStudies((prev) => ({ ...prev, ...mapped }));
        } catch {
            /* older builds may omit getAllStudies */
        }
    }, []);

    const handleAddIndicator = useCallback(
        (indicator) => {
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

    const activateFixedRangeVp = useCallback(() => {
        const chart = getActiveChart();
        if (!chart) return;
        let activated = false;
        if (typeof chart.selectLineTool === "function") {
            try {
                chart.selectLineTool("LineToolFixedRangeVolumeProfile");
                activated = true;
            } catch {
                activated = false;
            }
        }
        if (!activated) {
            toggleOrderFlowTool({
                id: "of_vr_vp",
                label: "Visible Range VP",
                tvName: "Volume Profile Visible Range",
                forceOverlay: true,
            });
        }
        setOrderFlowOpen(false);
    }, [getActiveChart, toggleOrderFlowTool]);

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
        try {
            if (widgetRef.current && typeof widgetRef.current.setLayout === "function") {
                widgetRef.current.setLayout(layoutId);
            }
        } catch {
            /* safe */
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
                    studies: studies,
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
                        "paneProperties.background": isDark ? "#0b1420" : "#ffffff",
                        "paneProperties.backgroundType": "solid",
                        "paneProperties.vertGridProperties.color": isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(0, 0, 0, 0.04)",
                        "paneProperties.horzGridProperties.color": isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(0, 0, 0, 0.04)",
                        "mainSeriesProperties.candleStyle.upColor": "#059669",
                        "mainSeriesProperties.candleStyle.downColor": "#e11d48",
                        "mainSeriesProperties.candleStyle.borderUpColor": "#059669",
                        "mainSeriesProperties.candleStyle.borderDownColor": "#e11d48",
                        "mainSeriesProperties.candleStyle.wickUpColor": "#059669",
                        "mainSeriesProperties.candleStyle.wickDownColor": "#e11d48",
                        "mainSeriesProperties.hollowCandleStyle.upColor": "#059669",
                        "mainSeriesProperties.hollowCandleStyle.downColor": "#e11d48",
                        "mainSeriesProperties.haStyle.upColor": "#059669",
                        "mainSeriesProperties.haStyle.downColor": "#e11d48",
                        "mainSeriesProperties.barStyle.upColor": "#059669",
                        "mainSeriesProperties.barStyle.downColor": "#e11d48",
                    },
                });

                widget.onChartReady(() => {
                    chartReadyRef.current = true;
                    try {
                        const chart = widget.activeChart();
                        if (chart && typeof chart.applyOverrides === "function") {
                            chart.applyOverrides({
                                "paneProperties.background": isDark ? "#0b1420" : "#ffffff",
                                "paneProperties.backgroundType": "solid",
                                "paneProperties.vertGridProperties.color": isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(0, 0, 0, 0.04)",
                                "paneProperties.horzGridProperties.color": isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(0, 0, 0, 0.04)",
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
                        setTimeout(() => syncStudiesFromChart(chart), 120);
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
            setActiveStudies({});
        };
    }, [libStatus]); // eslint-disable-line react-hooks/exhaustive-deps

    const activeOrderFlowCount = ORDER_FLOW_STUDIES.filter((o) => activeStudies[o.id] != null).length + (activeStudies.of_vr_vp != null ? 1 : 0);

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

            {/* Unified StockMojo-Style TradingView Toolbar */}
            {libStatus.isLocal && (
                <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-line bg-surface px-2 py-1.5 text-xs shrink-0 z-20">
                    {/* Left Group: Timeframes + Candle Style + Indicators + Order Flow */}
                    <div className="flex flex-wrap items-center gap-1">
                        {/* Quick Timeframes + Dropdown */}
                        <div ref={tfMenuRef} className="relative flex items-center gap-1">
                            <div className="hidden xl:inline-flex rounded-lg border border-line bg-surface-muted/70 p-0.5">
                                {PINNED_TV_INTERVALS.map((it) => (
                                    <button
                                        key={it.tv}
                                        type="button"
                                        onClick={() => applyResolution(it.tv)}
                                        className={`px-2 py-0.5 rounded-md text-micro font-mono tabular-nums font-bold transition cursor-pointer ${
                                            normalizedInterval === it.tv
                                                ? "bg-blue-600 text-white"
                                                : "text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        {it.label}
                                    </button>
                                ))}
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
                                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted/60 px-2 py-1 text-micro font-mono tabular-nums font-bold text-fg hover:bg-surface-hover cursor-pointer"
                            >
                                <FiClock size={11} className="text-blue-600 dark:text-blue-400" />
                                <span>{formatTvResLabel(normalizedInterval)}</span>
                                <FiChevronDown size={11} />
                            </button>

                            {tfOpen && (
                                <div className="absolute left-0 top-full mt-1 z-50 w-56 max-h-[70vh] overflow-y-auto rounded-xl border border-line bg-surface shadow-2xl divide-y divide-line">
                                    {TV_INTERVAL_GROUPS.map((grp) => {
                                        const isOpen = openTfGroups[grp.id];
                                        return (
                                            <div key={grp.id} className="py-1">
                                                <button
                                                    type="button"
                                                    onClick={() => setOpenTfGroups((p) => ({ ...p, [grp.id]: !p[grp.id] }))}
                                                    className="flex w-full items-center justify-between px-3 py-1 text-micro font-bold tracking-wider text-fg-subtle hover:bg-surface-hover cursor-pointer"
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
                                                                className={`flex w-full items-center justify-between px-3.5 py-1.5 text-xs transition cursor-pointer ${
                                                                    active ? "bg-fg text-surface font-semibold" : "text-fg hover:bg-surface-hover"
                                                                }`}
                                                            >
                                                                <span>{item.label}</span>
                                                                <span className={`font-mono tabular-nums text-micro ${active ? "opacity-80" : "text-fg-subtle"}`}>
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

                        {/* Candle Style Selector (||) */}
                        <div ref={styleMenuRef} className="relative">
                            <button
                                type="button"
                                onClick={() => {
                                    setStyleOpen((v) => !v);
                                    setTfOpen(false);
                                    setOrderFlowOpen(false);
                                    setLayoutOpen(false);
                                }}
                                title="Candle Style"
                                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted/60 px-2 py-1 text-micro font-bold text-fg hover:bg-surface-hover cursor-pointer"
                            >
                                <FiBarChart2 size={12} />
                                <span className="hidden md:inline">
                                    {CHART_STYLE_OPTIONS.find((s) => s.id === activeChartStyle)?.label || "Candles"}
                                </span>
                                <FiChevronDown size={10} />
                            </button>
                            {styleOpen && (
                                <div className="absolute left-0 top-full mt-1 z-50 w-40 rounded-xl border border-line bg-surface shadow-2xl p-1">
                                    {CHART_STYLE_OPTIONS.map((st) => (
                                        <button
                                            key={st.id}
                                            type="button"
                                            onClick={() => applyChartStyle(st.id)}
                                            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs cursor-pointer ${
                                                activeChartStyle === st.id
                                                    ? "bg-blue-500/15 text-blue-600 dark:text-blue-400 font-bold"
                                                    : "text-fg hover:bg-surface-hover"
                                            }`}
                                        >
                                            <span>{st.label}</span>
                                            {activeChartStyle === st.id && <FiCheck size={12} />}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* fx Indicators (AI Indicators + TV Studies) */}
                        <button
                            type="button"
                            onClick={() => setIndicatorsOpen(true)}
                            className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted/60 px-2 py-1 text-micro font-bold text-fg hover:bg-surface-hover cursor-pointer"
                        >
                            <span className="font-serif italic text-xs font-extrabold text-emerald-600 dark:text-emerald-400">fx</span>
                            <span>Indicators</span>
                            {Object.keys(activeStudies).length > 0 && (
                                <span className="rounded-full bg-emerald-600 px-1.5 py-0.2 text-micro font-mono tabular-nums text-white">
                                    {Object.keys(activeStudies).length}
                                </span>
                            )}
                        </button>

                        {/* Order Flow Tools Dropdown */}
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
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-micro font-bold transition cursor-pointer ${
                                    activeOrderFlowCount > 0 || orderFlowOpen
                                        ? "border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400"
                                        : "border-line bg-surface-muted/60 text-fg hover:bg-surface-hover"
                                }`}
                            >
                                <FiActivity size={12} />
                                <span>Order flow</span>
                                {activeOrderFlowCount > 0 && (
                                    <span className="rounded-full bg-blue-600 px-1.5 py-0.2 text-micro font-mono tabular-nums text-white">
                                        {activeOrderFlowCount}
                                    </span>
                                )}
                                <FiChevronDown size={10} />
                            </button>

                            {orderFlowOpen && (
                                <div className="absolute left-0 top-full mt-1 z-50 w-64 rounded-xl border border-line bg-surface shadow-2xl overflow-hidden divide-y divide-line">
                                    <div className="px-3.5 py-2 text-micro font-bold uppercase tracking-wider text-fg-subtle bg-surface-muted/60">
                                        Order Flow Tools
                                    </div>

                                    <div className="py-1">
                                        {ORDER_FLOW_STUDIES.slice(0, 5).map((tool) => {
                                            const isOn = activeStudies[tool.id] != null;
                                            return (
                                                <button
                                                    key={tool.id}
                                                    type="button"
                                                    onClick={() => toggleOrderFlowTool(tool)}
                                                    className={`flex w-full items-center justify-between px-3.5 py-2 text-xs transition cursor-pointer ${
                                                        isOn
                                                            ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 font-semibold"
                                                            : "text-fg hover:bg-surface-hover"
                                                    }`}
                                                >
                                                    <div className="flex items-center gap-2">
                                                        {isOn ? <FiCheck size={13} className="text-blue-600 dark:text-blue-400" /> : <FiLayers size={13} className="text-fg-subtle" />}
                                                        <span>{tool.label}</span>
                                                    </div>
                                                    <span className="rounded border border-line bg-surface-muted px-1.5 py-0.2 text-micro font-mono tabular-nums text-fg-subtle">
                                                        {tool.shortcut}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>

                                    <div className="py-1">
                                        {(() => {
                                            const mtfTool = ORDER_FLOW_STUDIES[5];
                                            const isOn = activeStudies[mtfTool.id] != null;
                                            return (
                                                <button
                                                    type="button"
                                                    onClick={() => toggleOrderFlowTool(mtfTool)}
                                                    className={`flex w-full items-center justify-between px-3.5 py-2 text-xs transition cursor-pointer ${
                                                        isOn
                                                            ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 font-semibold"
                                                            : "text-fg hover:bg-surface-hover"
                                                    }`}
                                                >
                                                    <div className="flex items-center gap-2">
                                                        {isOn ? <FiCheck size={13} /> : <FiActivity size={13} className="text-fg-subtle" />}
                                                        <span>{mtfTool.label}</span>
                                                    </div>
                                                    <span className="rounded border border-line bg-surface-muted px-1.5 py-0.2 text-micro font-mono tabular-nums text-fg-subtle">
                                                        MTF
                                                    </span>
                                                </button>
                                            );
                                        })()}

                                        <button
                                            type="button"
                                            onClick={activateFixedRangeVp}
                                            className={`flex w-full items-center justify-between px-3.5 py-2 text-xs transition cursor-pointer ${
                                                activeStudies.of_vr_vp != null
                                                    ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 font-semibold"
                                                    : "text-fg hover:bg-surface-hover"
                                            }`}
                                        >
                                            <div className="flex items-center gap-2">
                                                <FiCrosshair size={13} className="text-fg-subtle" />
                                                <span>Fixed Range VP</span>
                                            </div>
                                            <span className="rounded border border-line bg-surface-muted px-1.5 py-0.2 text-micro font-mono tabular-nums text-fg-subtle">
                                                R
                                            </span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={toggleHideCandles}
                                            className={`flex w-full items-center justify-between px-3.5 py-2 text-xs transition cursor-pointer ${
                                                candlesHidden ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 font-semibold" : "text-fg hover:bg-surface-hover"
                                            }`}
                                        >
                                            <div className="flex items-center gap-2">
                                                {candlesHidden ? <FiEye size={13} /> : <FiEyeOff size={13} className="text-fg-subtle" />}
                                                <span>{candlesHidden ? "Show Candles" : "Hide Candles"}</span>
                                            </div>
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Center Highlighted Symbol / Option Chain Pill (StockMojo Style) */}
                    <button
                        type="button"
                        onClick={() => setSymbolSearchOpen(true)}
                        data-testid="tv-symbol-change-pill"
                        className="flex items-center gap-2 rounded-xl border border-blue-500/35 bg-blue-500/10 hover:bg-blue-500/18 px-2.5 py-1 text-left transition cursor-pointer max-w-full"
                    >
                        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-blue-600 text-white shrink-0">
                            <FiSearch size={12} />
                        </span>
                        <span className="leading-tight min-w-0">
                            <span className="block truncate text-label font-extrabold tracking-tight text-fg font-mono tabular-nums">
                                {formatReadableContract(cleanSymbol)}
                            </span>
                            <span className="block text-micro font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                                CLICK TO CHANGE
                            </span>
                        </span>
                    </button>

                    {/* Right Group: Layout + Replay + Undo/Redo + Save + Settings + Fullscreen + Camera */}
                    <div className="flex flex-wrap items-center gap-1">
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
                                title="Chart Layout"
                                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted/60 px-2 py-1 text-micro font-bold text-fg hover:bg-surface-hover cursor-pointer"
                            >
                                <FiGrid size={12} />
                                <span className="hidden sm:inline">Layout</span>
                                <span className="rounded bg-emerald-600 px-1 py-0.2 text-micro font-extrabold text-white">NEW</span>
                            </button>
                            {layoutOpen && (
                                <div className="absolute right-0 top-full mt-1 z-50 w-40 rounded-xl border border-line bg-surface shadow-2xl p-1">
                                    {LAYOUT_OPTIONS.map((lay) => (
                                        <button
                                            key={lay.id}
                                            type="button"
                                            onClick={() => applyLayout(lay.id)}
                                            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs cursor-pointer ${
                                                activeLayout === lay.id
                                                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-bold"
                                                    : "text-fg hover:bg-surface-hover"
                                            }`}
                                        >
                                            <span>{lay.label}</span>
                                            {activeLayout === lay.id && <FiCheck size={12} />}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* Bar Replay */}
                        <button
                            type="button"
                            onClick={toggleReplay}
                            title="Bar Replay"
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-micro font-bold transition cursor-pointer ${
                                replayActive
                                    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                    : "border-line bg-surface-muted/60 text-fg hover:bg-surface-hover"
                            }`}
                        >
                            <FiRewind size={12} />
                            <span className="hidden sm:inline">Replay</span>
                            <span className="rounded bg-emerald-600 px-1 py-0.2 text-micro font-extrabold text-white">NEW</span>
                        </button>

                        {/* Undo / Redo */}
                        <button
                            type="button"
                            onClick={handleUndo}
                            title="Undo"
                            aria-label="Undo"
                            className="rounded-lg border border-line bg-surface-muted/60 p-1.5 text-fg-muted hover:text-fg hover:bg-surface-hover cursor-pointer"
                        >
                            <FiRotateCcw size={12} />
                        </button>
                        <button
                            type="button"
                            onClick={handleRedo}
                            title="Redo"
                            aria-label="Redo"
                            className="rounded-lg border border-line bg-surface-muted/60 p-1.5 text-fg-muted hover:text-fg hover:bg-surface-hover cursor-pointer"
                        >
                            <FiRotateCw size={12} />
                        </button>

                        {/* Save */}
                        <button
                            type="button"
                            onClick={handleSaveChart}
                            title="Save Chart Layout"
                            className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted/60 px-2 py-1 text-micro font-bold text-blue-600 dark:text-blue-400 hover:bg-surface-hover cursor-pointer"
                        >
                            <FiSave size={11} />
                            <span className="hidden md:inline">{saveToast || "Save"}</span>
                        </button>

                        {/* Settings / Fullscreen / Camera */}
                        <button
                            type="button"
                            onClick={handleSettings}
                            title="Chart Settings"
                            aria-label="Chart Settings"
                            className="rounded-lg border border-line bg-surface-muted/60 p-1.5 text-fg-muted hover:text-fg hover:bg-surface-hover cursor-pointer"
                        >
                            <FiSettings size={12} />
                        </button>
                        <button
                            type="button"
                            onClick={handleFullscreen}
                            title="Fullscreen"
                            aria-label="Fullscreen"
                            className="rounded-lg border border-line bg-surface-muted/60 p-1.5 text-fg-muted hover:text-fg hover:bg-surface-hover cursor-pointer"
                        >
                            <FiMaximize2 size={12} />
                        </button>
                        <button
                            type="button"
                            onClick={handleScreenshot}
                            title="Download Chart Snapshot"
                            aria-label="Download Chart Snapshot"
                            className="rounded-lg border border-line bg-surface-muted/60 p-1.5 text-fg-muted hover:text-fg hover:bg-surface-hover cursor-pointer"
                        >
                            <FiCamera size={12} />
                        </button>
                    </div>
                </div>
            )}

            {/* Bar Replay Transport Controls */}
            {libStatus.isLocal && replayActive && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs shrink-0">
                    <div className="flex items-center gap-1.5">
                        <span className="font-bold text-emerald-600 dark:text-emerald-400 uppercase text-micro tracking-wider">Bar Replay</span>
                        <button
                            type="button"
                            onClick={() => applyReplayIndex(replayIdx - 1)}
                            className="rounded border border-line bg-surface px-1.5 py-0.5 text-fg hover:bg-surface-hover cursor-pointer"
                            title="Step Back"
                        >
                            <FiSkipBack size={12} />
                        </button>
                        <button
                            type="button"
                            onClick={() => setReplayPlaying((v) => !v)}
                            className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-0.5 text-white font-bold text-micro cursor-pointer"
                        >
                            {replayPlaying ? <FiPause size={11} /> : <FiPlay size={11} />}
                            <span>{replayPlaying ? "Pause" : "Play"}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => applyReplayIndex(replayIdx + 1)}
                            className="rounded border border-line bg-surface px-1.5 py-0.5 text-fg hover:bg-surface-hover cursor-pointer"
                            title="Step Forward"
                        >
                            <FiSkipForward size={12} />
                        </button>
                    </div>
                    <div className="flex items-center gap-2 font-mono tabular-nums text-micro text-fg-muted">
                        <input
                            type="range"
                            min={5}
                            max={Math.max(6, replayTotal - 1)}
                            value={Math.min(Math.max(5, replayIdx), Math.max(6, replayTotal - 1))}
                            onChange={(e) => applyReplayIndex(Number(e.target.value))}
                            className="w-28 sm:w-44 accent-emerald-600 cursor-pointer"
                        />
                        <span>{replayIdx + 1}/{Math.max(1, replayTotal)}</span>
                        <button
                            type="button"
                            onClick={toggleReplay}
                            className="inline-flex items-center gap-0.5 rounded border border-line bg-surface px-2 py-0.5 text-fg hover:bg-surface-hover cursor-pointer"
                        >
                            <FiX size={11} />
                            <span>Live</span>
                        </button>
                    </div>
                </div>
            )}

            <div className="relative flex-1 flex flex-col min-h-0 w-full overflow-hidden">
                <div id={containerId} ref={containerRef} style={{ height: "100%", width: "100%" }} className="flex-1 h-full w-full" />
            </div>

            <IndicatorsModal
                open={indicatorsOpen}
                onClose={() => setIndicatorsOpen(false)}
                activeIds={Object.keys(activeStudies)}
                onAdd={handleAddIndicator}
                onRemove={handleRemoveIndicator}
            />

            <SymbolSearchModal
                open={symbolSearchOpen}
                currentSymbol={cleanSymbol}
                onClose={() => setSymbolSearchOpen(false)}
                onSelect={handleSelectSymbol}
            />
        </div>
    );
}
