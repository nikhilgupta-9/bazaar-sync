// pages/SectorRotation.jsx — Relative Rotation Graph (RRG)
// Clean StockMojo-style RRG workstation: non-overlapping pill labels, directional tail
// arrowheads, hover/pin spotlighting, fullscreen mode, playback scrubber & quadrant cards.

import { useEffect, useMemo, useState, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
    FiCompass,
    FiPlay,
    FiPause,
    FiZoomIn,
    FiZoomOut,
    FiMaximize2,
    FiMinimize2,
    FiRefreshCw,
    FiChevronDown,
    FiGrid,
    FiActivity,
    FiTrendingUp,
    FiShield,
    FiCpu,
    FiDollarSign,
    FiHeart,
    FiTv,
    FiZap,
    FiDroplet,
    FiLayers,
    FiHome,
    FiShoppingBag,
    FiHelpCircle,
    FiPackage,
    FiEye,
    FiEyeOff,
    FiTag,
    FiRotateCcw,
} from "react-icons/fi";
import ThemeSelect from "../components/ThemeSelect";
import {
    RRG_CONFIG,
    ALL_SECTORS,
    QUADRANT_CONFIG,
    QUADRANT_DISPLAY_ORDER,
    cleanSymbol,
    getSymbolMeta,
    getQuadrant,
    sortIndices,
    buildRrgSnapshot,
    getCatmullRomSplinePath,
} from "../utils/rrgData";
import { fetchRrgSnapshot } from "../services/equityApi";

// Visual Icon helper for each sector index
function SectorIcon({ name, className = "w-4 h-4" }) {
    const clean = cleanSymbol(name).toUpperCase();
    if (clean === "NIFTY") {
        return (
            <span className="w-5 h-5 rounded-full bg-blue-900 text-white text-micro font-bold flex items-center justify-center shrink-0">
                50
            </span>
        );
    }
    if (clean === "SENSEX") {
        return (
            <span className="w-5 h-5 rounded-full bg-sky-600 text-white text-micro font-bold flex items-center justify-center shrink-0 tracking-tighter">
                BSE
            </span>
        );
    }
    if (clean === "MIDCAP") {
        return (
            <span className="w-5 h-5 rounded-full overflow-hidden flex flex-col shrink-0 border border-line shadow-2xs">
                <span className="h-1/3 bg-amber-500 w-full" />
                <span className="h-1/3 bg-white dark:bg-gray-100 w-full flex items-center justify-center">
                    <span className="w-1 h-1 rounded-full bg-blue-900" />
                </span>
                <span className="h-1/3 bg-emerald-600 w-full" />
            </span>
        );
    }
    if (clean === "BANKNIFTY") {
        return (
            <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <FiDollarSign className="w-3 h-3 text-white" />
            </span>
        );
    }
    if (clean === "FINNIFTY") {
        return (
            <span className="w-5 h-5 rounded-full bg-purple-600 text-white flex items-center justify-center shrink-0">
                <FiTrendingUp className="w-3 h-3 text-white" />
            </span>
        );
    }
    if (clean === "AUTO") {
        return (
            <svg className="w-4 h-4 text-orange-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 17a2 2 0 11-4 0 2 2 0 014 0zM19 17a2 2 0 11-4 0 2 2 0 014 0z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M13 16V6a1 1 0 00-1-1H4a1 1 0 00-1 1v10a1 1 0 001 1h1m8-1a1 1 0 01-1 1H9m4-1V8a1 1 0 011-1h2.586a1 1 0 01.707.293l3.414 3.414a1 1 0 01.293.707V16a1 1 0 01-1 1h-1m-6-1a1 1 0 001 1h1M5 17a2 2 0 104 0m-4 0a2 2 0 114 0m6 0a2 2 0 104 0m-4 0a2 2 0 114 0" />
            </svg>
        );
    }
    if (clean.includes("CAPITAL MRKT")) return <FiHelpCircle className="w-4 h-4 text-fg-muted shrink-0" />;
    if (clean.includes("CHEMICALS")) {
        return (
            <svg className="w-4 h-4 text-fg-muted shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" />
            </svg>
        );
    }
    if (clean.includes("COMMODITIES")) return <FiGrid className="w-4 h-4 text-fg-muted shrink-0" />;
    if (clean.includes("CONSR") || clean.includes("DURBL")) return <FiPackage className="w-4 h-4 text-amber-500 shrink-0" />;
    if (clean.includes("PSU BANK")) return <FiDollarSign className="w-4 h-4 text-cyan-600 shrink-0" />;
    if (clean.includes("PVT BANK")) return <FiDollarSign className="w-4 h-4 text-indigo-500 shrink-0" />;
    if (clean.includes("IT")) return <FiCpu className="w-4 h-4 text-blue-500 shrink-0" />;
    if (clean.includes("PHARMA") || clean.includes("HEALTHCARE")) return <FiHeart className="w-4 h-4 text-emerald-500 shrink-0" />;
    if (clean.includes("FMCG") || clean.includes("CONSUMPTION")) return <FiShoppingBag className="w-4 h-4 text-lime-500 shrink-0" />;
    if (clean.includes("METAL")) return <FiLayers className="w-4 h-4 text-fg-muted shrink-0" />;
    if (clean.includes("REALTY") || clean.includes("INFRA")) return <FiHome className="w-4 h-4 text-purple-500 shrink-0" />;
    if (clean.includes("ENERGY")) return <FiZap className="w-4 h-4 text-rose-500 shrink-0" />;
    if (clean.includes("OIL")) return <FiDroplet className="w-4 h-4 text-rose-600 shrink-0" />;
    if (clean.includes("DEFENCE")) return <FiShield className="w-4 h-4 text-violet-600 shrink-0" />;
    if (clean.includes("MEDIA")) return <FiTv className="w-4 h-4 text-pink-500 shrink-0" />;
    if (clean.includes("SERVICES")) return <FiActivity className="w-4 h-4 text-sky-500 shrink-0" />;
    return <FiCompass className={`${className} text-emerald-600 dark:text-emerald-400 shrink-0`} />;
}

const RRG_TIMEFRAMES = [
    { value: "1m", label: "1m" },
    { value: "3m", label: "3m" },
    { value: "5m", label: "5m" },
    { value: "daily", label: "Daily" },
    { value: "weekly", label: "Weekly" },
];

function formatPeriodDate(dateStr, format = "short") {
    if (!dateStr) return "—";
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(dateStr)) {
        const isoDate = dateStr.slice(0, 10);
        const hm = dateStr.slice(11, 16);
        const d = new Date(`${isoDate}T00:00:00Z`);
        if (!isNaN(d.getTime())) {
            const dayMon = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
            return `${dayMon}, ${hm}`;
        }
    }
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    if (format === "full") {
        return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
    }
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit" });
}

// Greedy bounding-box label placement solver so dense sector labels never pile onto each other
const CANDIDATE_ANGLES = [0, -32, 32, 180, -148, 148, -90, 90];
const CANDIDATE_RADII = [14, 24, 36];

function boxesOverlapArea(a, b) {
    const ox = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1));
    const oy = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
    return ox * oy;
}

function computeLabelLayout(heads, bounds, focusSym) {
    const placedBoxes = [];
    const layout = new Map();

    // Place focused symbol first, then outer extreme symbols so outer edges stabilize early
    const ordered = [...heads].sort((a, b) => {
        if (a.sym === focusSym) return -1;
        if (b.sym === focusSym) return 1;
        return b.extremity - a.extremity;
    });

    for (const item of ordered) {
        const pillW = Math.max(38, item.short.length * 6.5 + 14);
        const pillH = 18;
        let best = null;

        for (const rad of CANDIDATE_RADII) {
            for (const deg of CANDIDATE_ANGLES) {
                const radAngle = (deg * Math.PI) / 180;
                const dx = Math.cos(radAngle);
                const dy = Math.sin(radAngle);
                const cx = item.cx + dx * (rad + pillW * 0.42);
                const cy = item.cy + dy * (rad + pillH * 0.35);

                const box = {
                    x1: cx - pillW / 2,
                    y1: cy - pillH / 2,
                    x2: cx + pillW / 2,
                    y2: cy + pillH / 2,
                    cx,
                    cy,
                    w: pillW,
                    h: pillH,
                };

                let penalty = rad * 1.4;
                if (box.x1 < bounds.x1 || box.x2 > bounds.x2 || box.y1 < bounds.y1 || box.y2 > bounds.y2) {
                    penalty += 25000;
                }
                for (const pb of placedBoxes) {
                    const area = boxesOverlapArea(box, pb);
                    if (area > 0) penalty += 1500 + area * 8;
                }
                for (const h of heads) {
                    const padBox = { x1: h.cx - 9, y1: h.cy - 9, x2: h.cx + 9, y2: h.cy + 9 };
                    const dotArea = boxesOverlapArea(box, padBox);
                    if (dotArea > 0) penalty += 800 + dotArea * 6;
                }

                if (!best || penalty < best.penalty) {
                    best = { ...box, penalty, dist: Math.hypot(cx - item.cx, cy - item.cy) };
                }
            }
        }

        placedBoxes.push(best);
        layout.set(item.sym, best);
    }

    return layout;
}

// Maps RRG sector keys (e.g. "AUTO-INDEX") to real TradingView / Upstox symbols that /api/tv/history serves.
const RRG_TO_CHART_SYMBOL = {
    "NIFTY-INDEX": "NIFTY",
    "BANKNIFTY-INDEX": "BANKNIFTY",
    "FINNIFTY-INDEX": "FINNIFTY",
    "MIDCAP-INDEX": "MIDCPNIFTY",
    "SENSEX-INDEX": "SENSEX",
    "NIFTY 500-INDEX": "NIFTY 500",
    "AUTO-INDEX": "NIFTY AUTO",
    "IT-INDEX": "NIFTY IT",
    "FMCG-INDEX": "NIFTY FMCG",
    "PHARMA-INDEX": "NIFTY PHARMA",
    "METAL-INDEX": "NIFTY METAL",
    "REALTY-INDEX": "NIFTY REALTY",
    "ENERGY-INDEX": "NIFTY ENERGY",
    "OIL & GAS-INDEX": "NIFTY OIL & GAS",
    "INFRA-INDEX": "NIFTY INFRA",
    "COMMODITIES-INDEX": "NIFTY COMMODITIES",
    "CONSUMPTION-INDEX": "NIFTY CONSUMPTION",
    "CHEMICALS-INDEX": "NIFTY CHEMICALS",
    "DEFENCE-INDEX": "NIFTY DEFENCE",
    "CAPITAL MRKT-INDEX": "NIFTY CAPITAL MRKT",
    "SERVICES-INDEX": "NIFTY SERVICES",
    "MEDIA-INDEX": "NIFTY MEDIA",
    "PSU BANK-INDEX": "NIFTY PSU BANK",
    "PVT BANK-INDEX": "NIFTY PVT BANK",
    "HEALTHCARE-INDEX": "NIFTY HEALTHCARE",
    "CONSR DURBL-INDEX": "NIFTY CONSR DURBL",
};

function resolveRrgChartSymbol(sym) {
    const up = String(sym || "").trim().toUpperCase();
    if (RRG_TO_CHART_SYMBOL[up]) return RRG_TO_CHART_SYMBOL[up];
    return up.replace(/-INDEX$/i, "").trim();
}

export default function SectorRotation() {
    const navigate = useNavigate();
    const [loading, setLoading] = useState(false);

    const openSymbolChart = useCallback(
        (sym) => {
            const chartSym = resolveRrgChartSymbol(sym);
            const label = cleanSymbol(sym);
            navigate(`/equity-data/sector-rotation/chart/${encodeURIComponent(chartSym)}?label=${encodeURIComponent(label)}`);
        },
        [navigate]
    );

    // Core RRG State
    const [timeframe, setTimeframe] = useState("weekly"); // 'daily' | 'weekly'
    const [benchmark, setBenchmark] = useState("NIFTY-INDEX");
    const [selectedIndex, setSelectedIndex] = useState(null);
    const [tailLength, setTailLength] = useState(RRG_CONFIG.DEFAULT_TAIL);
    const [frameIndex, setFrameIndex] = useState(0);
    const [isPlaying, setIsPlaying] = useState(false);
    const [hiddenSymbols, setHiddenSymbols] = useState(() => new Set());
    const [pinnedSymbol, setPinnedSymbol] = useState(null);
    const [hoveredSymbol, setHoveredSymbol] = useState(null);
    const [showLabels, setShowLabels] = useState(true);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [viewport, setViewport] = useState(null);
    const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
    const [rrgReloadNonce, setRrgReloadNonce] = useState(0);

    // Floating Hover Tooltip
    const [tooltip, setTooltip] = useState({ open: false, sym: null, x: 0, y: 0, w: 600 });

    const chartSvgRef = useRef(null);
    const chartContainerRef = useRef(null);
    const isDraggingRef = useRef(false);
    const dragStartRef = useRef({ x: 0, y: 0 });

    const loadLiveData = useCallback(() => {
        setLoading(true);
        setRrgReloadNonce((n) => n + 1);
        setTimeout(() => setLoading(false), 450);
    }, []);

    const [realSnapshot, setRealSnapshot] = useState(null);
    const [realLoading, setRealLoading] = useState(false);
    const [realError, setRealError] = useState(null);

    useEffect(() => {
        if (selectedIndex !== null) return;
        let cancelled = false;
        setRealLoading(true);
        setRealError(null);
        fetchRrgSnapshot({ timeframe, benchmark })
            .then((res) => {
                if (!cancelled) setRealSnapshot(res);
            })
            .catch((err) => {
                if (!cancelled) setRealError(err.message || "Failed to load RRG data");
            })
            .finally(() => {
                if (!cancelled) setRealLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [timeframe, benchmark, selectedIndex, rrgReloadNonce]);

    useEffect(() => {
        if (!isFullscreen) return;
        const onKey = (e) => {
            if (e.key === "Escape") setIsFullscreen(false);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [isFullscreen]);

    const snapshot = useMemo(() => {
        if (selectedIndex === null) {
            if (realSnapshot?.periods?.length) {
                return {
                    mode: "sectors",
                    periods: realSnapshot.periods,
                    symbols: realSnapshot.symbols,
                    unavailable: realSnapshot.unavailable || [],
                    maxts: realSnapshot.maxts || null,
                };
            }
            return { mode: "sectors", periods: [], symbols: {}, unavailable: [] };
        }
        return buildRrgSnapshot({
            timeframe: timeframe === "weekly" ? "weekly" : "daily",
            index: selectedIndex,
            benchmark,
        });
    }, [timeframe, selectedIndex, benchmark, realSnapshot]);

    const periods = useMemo(() => snapshot?.periods || [], [snapshot]);
    const maxFrameIndex = Math.max(0, periods.length - 1);
    const safeFrameIndex = Math.min(frameIndex, maxFrameIndex);

    useEffect(() => {
        if (periods.length > 0) {
            setFrameIndex(periods.length - 1);
            setIsPlaying(false);
            setPinnedSymbol(null);
            setHoveredSymbol(null);
            setHiddenSymbols(new Set());
            setViewport(null);
            setTooltip({ open: false, sym: null, x: 0, y: 0, w: 600 });
        }
    }, [periods.length, selectedIndex, timeframe, benchmark]);

    useEffect(() => {
        if (!isPlaying) return;
        const intervalMs = Math.round(1000 / RRG_CONFIG.PLAY_FPS);
        const timer = setInterval(() => {
            setFrameIndex((prev) => {
                if (prev >= maxFrameIndex) {
                    setIsPlaying(false);
                    return maxFrameIndex;
                }
                return prev + 1;
            });
        }, intervalMs);
        return () => clearInterval(timer);
    }, [isPlaying, maxFrameIndex]);

    const togglePlay = useCallback(() => {
        setIsPlaying((prev) => {
            if (!prev && frameIndex >= maxFrameIndex) {
                setFrameIndex(0);
                return true;
            }
            return !prev;
        });
    }, [frameIndex, maxFrameIndex]);

    const toggleSymbolVisibility = useCallback((sym) => {
        setHiddenSymbols((prev) => {
            const next = new Set(prev);
            if (next.has(sym)) next.delete(sym);
            else next.add(sym);
            return next;
        });
        setPinnedSymbol((prev) => (prev === sym ? null : prev));
    }, []);

    const focusSymbol = useCallback((sym) => {
        setHiddenSymbols((prev) => {
            if (!prev.has(sym)) return prev;
            const next = new Set(prev);
            next.delete(sym);
            return next;
        });
        setPinnedSymbol((prev) => (prev === sym ? null : sym));
    }, []);

    const showAll = useCallback(() => {
        setHiddenSymbols(new Set());
        setPinnedSymbol(null);
    }, []);

    const hideAll = useCallback(() => {
        if (!snapshot?.symbols) return;
        setHiddenSymbols(new Set(Object.keys(snapshot.symbols)));
        setPinnedSymbol(null);
    }, [snapshot]);

    const activeSymbolsList = useMemo(() => {
        if (!snapshot?.symbols) return [];
        return Object.keys(snapshot.symbols).sort(sortIndices);
    }, [snapshot]);

    const benchmarkOptions = useMemo(() => {
        return [
            { value: "NIFTY-INDEX", label: "Nifty 50" },
            { value: "NIFTY 500-INDEX", label: "NIFTY 500" },
            ...[...ALL_SECTORS]
                .filter((s) => s !== "NIFTY-INDEX")
                .sort(sortIndices)
                .map((s) => ({
                    value: s,
                    label: cleanSymbol(s),
                })),
        ];
    }, []);

    const naturalDomain = useMemo(() => {
        let xMin = RRG_CONFIG.CENTER - RRG_CONFIG.MIN_AXIS_HALF_SPAN;
        let xMax = RRG_CONFIG.CENTER + RRG_CONFIG.MIN_AXIS_HALF_SPAN;
        let yMin = RRG_CONFIG.CENTER - RRG_CONFIG.MIN_AXIS_HALF_SPAN;
        let yMax = RRG_CONFIG.CENTER + RRG_CONFIG.MIN_AXIS_HALF_SPAN;

        if (!snapshot?.symbols) return { xMin, xMax, yMin, yMax };

        const startIdx = Math.max(0, safeFrameIndex - tailLength);
        const endIdx = safeFrameIndex;
        let foundPoints = false;

        Object.keys(snapshot.symbols).forEach((sym) => {
            if (hiddenSymbols.has(sym)) return;
            const { rs_ratio, rs_momentum } = snapshot.symbols[sym];
            for (let i = startIdx; i <= endIdx; i++) {
                const x = rs_ratio[i];
                const y = rs_momentum[i];
                if (Number.isFinite(x) && Number.isFinite(y)) {
                    if (!foundPoints) {
                        xMin = x;
                        xMax = x;
                        yMin = y;
                        yMax = y;
                        foundPoints = true;
                    } else {
                        xMin = Math.min(xMin, x);
                        xMax = Math.max(xMax, x);
                        yMin = Math.min(yMin, y);
                        yMax = Math.max(yMax, y);
                    }
                }
            }
        });

        xMin = Math.min(xMin, RRG_CONFIG.CENTER);
        xMax = Math.max(xMax, RRG_CONFIG.CENTER);
        yMin = Math.min(yMin, RRG_CONFIG.CENTER);
        yMax = Math.max(yMax, RRG_CONFIG.CENTER);

        const padX = Math.max((xMax - xMin) * 0.16, 0.55);
        const padY = Math.max((yMax - yMin) * 0.15, 0.45);
        xMin -= padX;
        xMax += padX * 1.25;
        yMin -= padY;
        yMax += padY;

        const minSpan = 2.4;
        if (xMax - xMin < minSpan) {
            const mid = (xMin + xMax) / 2;
            xMin = mid - minSpan / 2;
            xMax = mid + minSpan / 2;
        }
        if (yMax - yMin < minSpan) {
            const mid = (yMin + yMax) / 2;
            yMin = mid - minSpan / 2;
            yMax = mid + minSpan / 2;
        }

        return { xMin, xMax, yMin, yMax };
    }, [snapshot, safeFrameIndex, tailLength, hiddenSymbols]);

    const activeDomain = useMemo(() => {
        if (!viewport) return naturalDomain;
        return {
            xMin: viewport.cx - viewport.xHalfSpan,
            xMax: viewport.cx + viewport.xHalfSpan,
            yMin: viewport.cy - viewport.yHalfSpan,
            yMax: viewport.cy + viewport.yHalfSpan,
        };
    }, [naturalDomain, viewport]);

    const xTicks = useMemo(() => {
        const min = Math.ceil(activeDomain.xMin);
        const max = Math.floor(activeDomain.xMax);
        const list = [];
        for (let i = min; i <= max; i++) list.push(i);
        return list;
    }, [activeDomain.xMin, activeDomain.xMax]);

    const yTicks = useMemo(() => {
        const min = Math.ceil(activeDomain.yMin);
        const max = Math.floor(activeDomain.yMax);
        const list = [];
        for (let i = min; i <= max; i++) list.push(i);
        return list;
    }, [activeDomain.yMin, activeDomain.yMax]);

    // SVG Canvas Geometry
    const W = 980;
    const H = 560;
    const padLeft = 56;
    const padRight = 18;
    const padTop = 16;
    const padBottom = 42;
    const innerW = W - padLeft - padRight;
    const innerH = H - padTop - padBottom;

    const MIN_X_HALF_SPAN = 1.6;
    const MIN_Y_HALF_SPAN = 1.1;
    const MAX_X_HALF_SPAN = 14.0;
    const MAX_Y_HALF_SPAN = 9.5;

    const getCurViewport = useCallback(
        () =>
            viewport || {
                cx: (naturalDomain.xMin + naturalDomain.xMax) / 2,
                cy: (naturalDomain.yMin + naturalDomain.yMax) / 2,
                xHalfSpan: (naturalDomain.xMax - naturalDomain.xMin) / 2,
                yHalfSpan: (naturalDomain.yMax - naturalDomain.yMin) / 2,
            },
        [viewport, naturalDomain]
    );

    const handleZoomIn = () => {
        const cur = getCurViewport();
        setViewport({
            ...cur,
            xHalfSpan: Math.max(MIN_X_HALF_SPAN, cur.xHalfSpan * 0.85),
            yHalfSpan: Math.max(MIN_Y_HALF_SPAN, cur.yHalfSpan * 0.85),
        });
    };

    const handleZoomOut = () => {
        const cur = getCurViewport();
        setViewport({
            ...cur,
            xHalfSpan: Math.min(MAX_X_HALF_SPAN, cur.xHalfSpan * 1.18),
            yHalfSpan: Math.min(MAX_Y_HALF_SPAN, cur.yHalfSpan * 1.18),
        });
    };

    const handleZoomReset = () => setViewport(null);

    const onMouseDown = (e) => {
        if (e.button !== 0) return;
        isDraggingRef.current = true;
        dragStartRef.current = { x: e.clientX, y: e.clientY };
    };

    const onMouseMove = (e) => {
        if (!isDraggingRef.current) return;
        const dx = e.clientX - dragStartRef.current.x;
        const dy = e.clientY - dragStartRef.current.y;
        if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
        dragStartRef.current = { x: e.clientX, y: e.clientY };

        const cur = getCurViewport();
        const rect = chartContainerRef.current?.getBoundingClientRect();
        if (!rect) return;
        setViewport({
            ...cur,
            cx: cur.cx - (dx / rect.width) * (cur.xHalfSpan * 2),
            cy: cur.cy + (dy / rect.height) * (cur.yHalfSpan * 2),
        });
    };

    const onMouseUp = () => {
        isDraggingRef.current = false;
    };

    useEffect(() => {
        const el = chartContainerRef.current;
        if (!el) return;

        const handleWheel = (e) => {
            e.preventDefault();
            e.stopPropagation();
            const rect = el.getBoundingClientRect();
            if (!rect) return;

            const clampedDelta = Math.max(-40, Math.min(40, e.deltaY));
            const factor = 1 + clampedDelta * 0.0012;

            setViewport((prev) => {
                const cur = prev || {
                    cx: (naturalDomain.xMin + naturalDomain.xMax) / 2,
                    cy: (naturalDomain.yMin + naturalDomain.yMax) / 2,
                    xHalfSpan: (naturalDomain.xMax - naturalDomain.xMin) / 2,
                    yHalfSpan: (naturalDomain.yMax - naturalDomain.yMin) / 2,
                };
                const nextXHalfSpan = Math.max(MIN_X_HALF_SPAN, Math.min(MAX_X_HALF_SPAN, cur.xHalfSpan * factor));
                const nextYHalfSpan = Math.max(MIN_Y_HALF_SPAN, Math.min(MAX_Y_HALF_SPAN, cur.yHalfSpan * factor));
                if (Math.abs(nextXHalfSpan - cur.xHalfSpan) < 0.0005) return prev;

                const normX = Math.max(0, Math.min(1, (e.clientX - rect.left - padLeft) / innerW));
                const normY = Math.max(0, Math.min(1, (e.clientY - rect.top - padTop) / innerH));
                const curDataX = cur.cx - cur.xHalfSpan + normX * (cur.xHalfSpan * 2);
                const curDataY = cur.cy + cur.yHalfSpan - normY * (cur.yHalfSpan * 2);
                return {
                    cx: curDataX + (0.5 - normX) * (nextXHalfSpan * 2),
                    cy: curDataY - (0.5 - normY) * (nextYHalfSpan * 2),
                    xHalfSpan: nextXHalfSpan,
                    yHalfSpan: nextYHalfSpan,
                };
            });
        };

        el.addEventListener("wheel", handleWheel, { passive: false });
        return () => el.removeEventListener("wheel", handleWheel);
    }, [naturalDomain, padLeft, innerW, padTop, innerH]);

    const scaleX = useCallback(
        (val) => padLeft + ((val - activeDomain.xMin) / (activeDomain.xMax - activeDomain.xMin)) * innerW,
        [activeDomain, innerW, padLeft]
    );

    const scaleY = useCallback(
        (val) => padTop + innerH - ((val - activeDomain.yMin) / (activeDomain.yMax - activeDomain.yMin)) * innerH,
        [activeDomain, innerH, padTop]
    );

    const midX = scaleX(RRG_CONFIG.CENTER);
    const midY = scaleY(RRG_CONFIG.CENTER);
    const activeFocusSymbol = hoveredSymbol || pinnedSymbol;

    // Precompute trajectories + heads + de-overlapped pill label positions
    const chartSeries = useMemo(() => {
        if (!snapshot?.symbols) return [];
        const startIdx = Math.max(0, safeFrameIndex - tailLength);
        const list = [];

        for (const sym of activeSymbolsList) {
            if (hiddenSymbols.has(sym)) continue;
            const { rs_ratio, rs_momentum } = snapshot.symbols[sym];
            const pts = [];
            for (let i = startIdx; i <= safeFrameIndex; i++) {
                const rx = rs_ratio[i];
                const my = rs_momentum[i];
                if (Number.isFinite(rx) && Number.isFinite(my)) {
                    pts.push({ cx: scaleX(rx), cy: scaleY(my), idx: i, rx, my });
                }
            }
            if (!pts.length) continue;
            const head = pts[pts.length - 1];
            const prevPt = pts.length >= 2 ? pts[pts.length - 2] : null;
            const meta = getSymbolMeta(sym, snapshot.mode);
            const extremity = Math.abs(head.rx - 100) + Math.abs(head.my - 100);
            let angleDeg = 0;
            if (prevPt && (head.cx !== prevPt.cx || head.cy !== prevPt.cy)) {
                angleDeg = (Math.atan2(head.cy - prevPt.cy, head.cx - prevPt.cx) * 180) / Math.PI;
            }
            list.push({ sym, pts, head, prevPt, meta, extremity, angleDeg, short: meta.short });
        }

        // Draw dimmed symbols first, highlighted symbol on top
        list.sort((a, b) => {
            if (a.sym === activeFocusSymbol) return 1;
            if (b.sym === activeFocusSymbol) return -1;
            return 0;
        });

        return list;
    }, [snapshot, activeSymbolsList, hiddenSymbols, safeFrameIndex, tailLength, scaleX, scaleY, activeFocusSymbol]);

    const labelLayout = useMemo(() => {
        if (!showLabels || !chartSeries.length) return new Map();
        const heads = chartSeries.map((s) => ({
            sym: s.sym,
            cx: s.head.cx,
            cy: s.head.cy,
            short: s.short,
            extremity: s.extremity,
        }));
        return computeLabelLayout(
            heads,
            { x1: padLeft + 6, y1: padTop + 28, x2: padLeft + innerW - 6, y2: padTop + innerH - 22 },
            activeFocusSymbol
        );
    }, [showLabels, chartSeries, padLeft, padTop, innerW, innerH, activeFocusSymbol]);

    // Quadrant breakdown lists (with delta vs previous bar)
    const { quadrantGroups, sectorQuadrantMap } = useMemo(() => {
        const groups = { Leading: [], Weakening: [], Lagging: [], Improving: [] };
        const qMap = new Map();
        if (!snapshot?.symbols) return { quadrantGroups: groups, sectorQuadrantMap: qMap };

        const prevIdx = Math.max(0, safeFrameIndex - 1);
        Object.keys(snapshot.symbols).forEach((sym) => {
            const { rs_ratio, rs_momentum } = snapshot.symbols[sym];
            const r = rs_ratio[safeFrameIndex];
            const m = rs_momentum[safeFrameIndex];
            const prevR = rs_ratio[prevIdx];
            const prevM = rs_momentum[prevIdx];
            if (Number.isFinite(r) && Number.isFinite(m)) {
                const q = getQuadrant(r, m);
                const dR = Number.isFinite(prevR) ? r - prevR : 0;
                const dM = Number.isFinite(prevM) ? m - prevM : 0;
                groups[q].push({
                    sym,
                    rsRatio: r,
                    rsMomentum: m,
                    dR,
                    dM,
                    isHidden: hiddenSymbols.has(sym),
                });
                qMap.set(sym, q);
            }
        });

        Object.keys(groups).forEach((q) => {
            groups[q].sort((a, b) => b.rsRatio - a.rsRatio);
        });

        return { quadrantGroups: groups, sectorQuadrantMap: qMap };
    }, [snapshot, safeFrameIndex, hiddenSymbols]);

    const hoveredData = useMemo(() => {
        if (!tooltip.open || !tooltip.sym || !snapshot?.symbols?.[tooltip.sym]) return null;
        const sym = tooltip.sym;
        const { rs_ratio, rs_momentum } = snapshot.symbols[sym];
        const r = rs_ratio[safeFrameIndex];
        const m = rs_momentum[safeFrameIndex];
        const meta = getSymbolMeta(sym, snapshot.mode);
        const dateStr = periods[safeFrameIndex];
        return {
            sym,
            label: meta.label,
            color: meta.color,
            date: formatPeriodDate(dateStr, "full"),
            rsRatio: Number.isFinite(r) ? r.toFixed(2) : "—",
            rsMomentum: Number.isFinite(m) ? m.toFixed(2) : "—",
            quadrant: Number.isFinite(r) && Number.isFinite(m) ? getQuadrant(r, m) : "—",
        };
    }, [tooltip, snapshot, safeFrameIndex, periods]);

    const lastUpdatedFormatted = useMemo(() => {
        if (!snapshot?.maxts) return null;
        const d = new Date(snapshot.maxts);
        return d.toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
        });
    }, [snapshot?.maxts]);

    return (
        <div className="mx-auto w-full max-w-[1440px] px-3 py-4 sm:px-6 sm:py-6 text-fg">
            <div className="space-y-4">
                {/* Clean Workstation Header */}
                <header className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                        <div className="flex items-center gap-2">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                                <FiCompass size={18} />
                            </span>
                            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-fg truncate">
                                Sector Rotation (RRG)
                            </h1>
                        </div>

                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 text-micro font-bold text-emerald-700 dark:text-emerald-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                            <span>{selectedIndex ? `${cleanSymbol(selectedIndex)} Drilldown` : `vs ${cleanSymbol(benchmark)}`}</span>
                        </span>

                        {lastUpdatedFormatted && (
                            <span className="hidden sm:inline text-micro font-mono tabular-nums text-fg-subtle">
                                Updated {lastUpdatedFormatted}
                            </span>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        {/* Smooth Timeframe Switcher (replaces Sector Performance button) */}
                        <div
                            role="tablist"
                            aria-label="RRG Timeframe"
                            className="inline-flex items-center rounded-full border border-line bg-surface p-1 shadow-xs"
                        >
                            {RRG_TIMEFRAMES.map((tf) => {
                                const active = timeframe === tf.value;
                                return (
                                    <button
                                        key={tf.value}
                                        type="button"
                                        role="tab"
                                        aria-selected={active}
                                        onClick={() => setTimeframe(tf.value)}
                                        className={`rounded-full px-3 py-1 text-xs font-bold transition-all duration-200 cursor-pointer whitespace-nowrap ${
                                            active
                                                ? "bg-emerald-600 text-white shadow-sm"
                                                : "text-fg-muted hover:text-fg hover:bg-surface-hover"
                                        }`}
                                    >
                                        {tf.label}
                                    </button>
                                );
                            })}
                        </div>

                        <button
                            type="button"
                            onClick={loadLiveData}
                            disabled={loading || realLoading}
                            aria-label="Refresh RRG data"
                            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover cursor-pointer shadow-xs transition-all duration-200 disabled:opacity-50"
                        >
                            <FiRefreshCw size={13} className={loading || realLoading ? "animate-spin text-emerald-600" : ""} />
                            <span className="hidden sm:inline">Refresh</span>
                        </button>
                    </div>
                </header>

                {/* Mobile Index Selector & Quick Controls (< lg) */}
                <div className="lg:hidden space-y-2 rounded-2xl border border-line bg-surface p-3 shadow-xs">
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setMobileDrawerOpen(true)}
                            className="flex-1 min-w-0 flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-muted px-3 py-1.5 text-left cursor-pointer transition-all duration-200"
                        >
                            <div className="flex items-center gap-2 truncate">
                                <FiCompass size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                                <span className="truncate text-xs font-bold text-fg">
                                    {selectedIndex ? cleanSymbol(selectedIndex) : "All Sectors (24)"}
                                </span>
                            </div>
                            <FiChevronDown size={14} className="text-fg-subtle shrink-0" />
                        </button>
                    </div>

                    <div className="flex items-center gap-2">
                        <ThemeSelect
                            value={benchmark || "NIFTY-INDEX"}
                            onChange={(e) => setBenchmark(e.target.value)}
                            aria-label="Benchmark index"
                            className="text-xs font-semibold px-2.5 py-1 rounded-lg border border-line bg-surface text-fg max-w-[140px]"
                        >
                            {benchmarkOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                        </ThemeSelect>

                        <div className="flex flex-1 items-center gap-2">
                            <span className="text-micro font-bold text-fg-subtle shrink-0">Tail</span>
                            <input
                                type="range"
                                min={RRG_CONFIG.TAIL_MIN}
                                max={RRG_CONFIG.TAIL_MAX}
                                value={tailLength}
                                onChange={(e) => setTailLength(Number(e.target.value))}
                                className="flex-1 accent-emerald-600 h-1.5 bg-surface-raised rounded-lg cursor-pointer"
                            />
                            <span className="text-micro font-mono tabular-nums font-bold text-fg w-8 text-right">
                                {tailLength}
                            </span>
                        </div>
                    </div>
                </div>

                {/* Main Workstation 2-Column Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-3 items-start">
                    {/* Left Desktop Settings & Index Picker */}
                    <aside className="hidden lg:flex lg:sticky lg:top-20 lg:self-start lg:max-h-[calc(100vh-5.5rem)] bg-surface rounded-2xl border border-line shadow-xs flex-col overflow-hidden">
                        <div className="px-4 py-3 border-b border-line flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <FiCompass size={16} className="text-emerald-600 dark:text-emerald-400" />
                                <h2 className="text-sm font-bold text-fg">RRG Settings</h2>
                            </div>
                            {selectedIndex && (
                                <button
                                    type="button"
                                    onClick={() => setSelectedIndex(null)}
                                    className="text-micro font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                                >
                                    All Sectors
                                </button>
                            )}
                        </div>

                        <div className="p-3.5 border-b border-line space-y-3">
                            {/* Benchmark */}
                            <div className="flex items-center justify-between gap-2">
                                <label className="text-xs font-semibold text-fg-muted shrink-0">Benchmark</label>
                                <ThemeSelect
                                    value={benchmark || "NIFTY-INDEX"}
                                    onChange={(e) => setBenchmark(e.target.value)}
                                    aria-label="Benchmark index"
                                    className="text-xs font-semibold px-3 py-1.5 rounded-xl border border-line bg-surface-muted text-fg max-w-[145px] transition-all duration-200"
                                >
                                    {benchmarkOptions.map((opt) => (
                                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                                    ))}
                                </ThemeSelect>
                            </div>

                            {/* Tail Length */}
                            <div className="space-y-1.5">
                                <div className="flex items-center justify-between text-xs">
                                    <span className="font-semibold text-fg-muted">Tail Length</span>
                                    <div className="flex items-center gap-1">
                                        {[2, 4, 6, 10, 15].map((preset) => (
                                            <button
                                                key={preset}
                                                type="button"
                                                onClick={() => setTailLength(preset)}
                                                className={`px-1.5 py-0.2 rounded text-micro font-mono tabular-nums font-bold cursor-pointer ${
                                                    tailLength === preset
                                                        ? "bg-emerald-600 text-white"
                                                        : "bg-surface-muted text-fg-muted hover:text-fg"
                                                }`}
                                            >
                                                {preset}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                <input
                                    type="range"
                                    min={RRG_CONFIG.TAIL_MIN}
                                    max={RRG_CONFIG.TAIL_MAX}
                                    value={tailLength}
                                    onChange={(e) => setTailLength(Number(e.target.value))}
                                    className="w-full accent-emerald-600 h-1.5 bg-surface-raised rounded-lg cursor-pointer"
                                />
                            </div>
                        </div>

                        <div className="px-3.5 py-1.5 border-b border-line text-micro font-bold uppercase tracking-wider text-fg-subtle bg-surface-muted/60">
                            Indices ({ALL_SECTORS.length})
                        </div>

                        <div className="custom-scrollbar overflow-y-auto flex-1 min-h-0 divide-y divide-line/60">
                            <button
                                type="button"
                                onClick={() => setSelectedIndex(null)}
                                className={`w-full flex items-center justify-between py-2 px-3 text-left text-xs transition-colors cursor-pointer border-l-[3px] ${
                                    selectedIndex === null
                                        ? "bg-emerald-50 dark:bg-emerald-950/50 border-l-emerald-600 text-emerald-700 dark:text-emerald-300 font-bold"
                                        : "hover:bg-surface-hover border-l-transparent text-fg font-semibold"
                                }`}
                            >
                                <div className="flex items-center gap-2 truncate">
                                    <FiGrid className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                    <span className="truncate">All Sectors</span>
                                </div>
                                <span className="text-micro font-mono tabular-nums text-fg-subtle">24</span>
                            </button>

                            {[...ALL_SECTORS].sort(sortIndices).map((secKey) => {
                                const isSelected = selectedIndex === secKey;
                                const clean = cleanSymbol(secKey);
                                const qName = sectorQuadrantMap.get(secKey);
                                const qCfg = qName ? QUADRANT_CONFIG[qName] : null;
                                return (
                                    <button
                                        key={secKey}
                                        type="button"
                                        onClick={() => setSelectedIndex(secKey)}
                                        onMouseEnter={() => selectedIndex === null && setHoveredSymbol(secKey)}
                                        onMouseLeave={() => setHoveredSymbol(null)}
                                        className={`w-full flex items-center justify-between py-2 px-3 text-left text-xs transition-colors cursor-pointer border-l-[3px] ${
                                            isSelected
                                                ? "bg-emerald-50 dark:bg-emerald-950/50 border-l-emerald-600 text-emerald-700 dark:text-emerald-300 font-bold"
                                                : "hover:bg-surface-hover border-l-transparent text-fg font-semibold"
                                        }`}
                                    >
                                        <div className="flex items-center gap-2 truncate min-w-0">
                                            <SectorIcon name={secKey} className="w-4 h-4 shrink-0" />
                                            <span className="truncate">{clean}</span>
                                        </div>
                                        {qCfg && selectedIndex === null && (
                                            <span
                                                className="w-2 h-2 rounded-full shrink-0 ml-1"
                                                style={{ backgroundColor: qCfg.color }}
                                                title={qName}
                                            />
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    </aside>

                    {/* Right Main Column: Chart + Scrubber + Interactive Legend + Quadrant Cards */}
                    <main
                        className={`bg-surface rounded-2xl border border-line shadow-xs overflow-hidden flex flex-col min-w-0 ${
                            isFullscreen ? "fixed inset-2 z-50 rounded-2xl shadow-2xl" : ""
                        }`}
                    >
                        {/* Top Bar: Playback Scrubber + Current Date + Latest Reset */}
                        <div className="px-3 sm:px-4 py-2 border-b border-line bg-surface-muted/60 flex items-center gap-2 sm:gap-3">
                            <button
                                type="button"
                                onClick={togglePlay}
                                className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition cursor-pointer"
                                title={isPlaying ? "Pause playback" : "Play rotation history"}
                            >
                                {isPlaying ? <FiPause size={13} /> : <FiPlay size={13} className="ml-0.5" />}
                            </button>

                            <span className="hidden sm:inline text-micro font-mono tabular-nums font-bold text-fg-subtle whitespace-nowrap shrink-0">
                                {formatPeriodDate(periods[0])}
                            </span>

                            <div className="flex-1 min-w-0">
                                <input
                                    type="range"
                                    min={0}
                                    max={maxFrameIndex}
                                    value={safeFrameIndex}
                                    onChange={(e) => {
                                        setIsPlaying(false);
                                        setFrameIndex(Number(e.target.value));
                                    }}
                                    aria-label="Timeline playback scrubber"
                                    className="w-full accent-emerald-600 h-1.5 bg-surface-raised rounded-lg cursor-pointer"
                                />
                            </div>

                            <div className="text-xs font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap shrink-0">
                                {formatPeriodDate(periods[safeFrameIndex], "full")}
                            </div>

                            {safeFrameIndex < maxFrameIndex && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setIsPlaying(false);
                                        setFrameIndex(maxFrameIndex);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-micro font-bold text-fg hover:bg-surface-hover cursor-pointer shrink-0"
                                >
                                    <FiRotateCcw size={10} />
                                    <span>Latest</span>
                                </button>
                            )}
                        </div>

                        {/* Interactive Sectors / Stocks Legend Bar */}
                        <div className="px-3 sm:px-4 py-2 border-b border-line space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-bold text-fg">
                                        {snapshot.mode === "stocks" ? `${cleanSymbol(selectedIndex)} Stocks` : "Sectors"}
                                    </span>
                                    <span className="text-micro font-mono tabular-nums text-fg-subtle">
                                        ({activeSymbolsList.length - hiddenSymbols.size}/{activeSymbolsList.length} shown)
                                    </span>
                                    {pinnedSymbol && (
                                        <button
                                            type="button"
                                            onClick={() => setPinnedSymbol(null)}
                                            className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-500/30 px-2 py-0.5 text-micro font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 cursor-pointer"
                                        >
                                            <span>Focused: {cleanSymbol(pinnedSymbol)}</span>
                                            <span>✕</span>
                                        </button>
                                    )}
                                    {selectedIndex !== null && (
                                        <span className="rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-500/25 px-2 py-0.5 text-micro font-semibold text-amber-700 dark:text-amber-300">
                                            Illustrative Drilldown
                                        </span>
                                    )}
                                </div>

                                <div className="flex items-center gap-2 text-micro font-bold">
                                    <span className="hidden md:inline text-fg-subtle font-normal">Click chip to focus • Eye toggles visibility</span>
                                    <button type="button" onClick={showAll} className="text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer">
                                        Show all
                                    </button>
                                    <span className="text-fg-subtle">·</span>
                                    <button type="button" onClick={hideAll} className="text-fg-muted hover:text-fg cursor-pointer">
                                        Hide all
                                    </button>
                                </div>
                            </div>

                            <div className="flex flex-wrap gap-1 max-h-[4.4rem] overflow-y-auto lg:max-h-none lg:overflow-visible custom-scrollbar">
                                {activeSymbolsList.map((sym) => {
                                    const meta = getSymbolMeta(sym, snapshot.mode);
                                    const isHidden = hiddenSymbols.has(sym);
                                    const isPinned = pinnedSymbol === sym;
                                    return (
                                        <div
                                            key={sym}
                                            onMouseEnter={() => !isHidden && setHoveredSymbol(sym)}
                                            onMouseLeave={() => setHoveredSymbol(null)}
                                            className={`inline-flex items-center rounded-lg border text-micro transition ${
                                                isPinned
                                                    ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50 text-fg font-bold ring-1 ring-emerald-500/30"
                                                    : isHidden
                                                      ? "border-line/60 bg-surface-muted/40 text-fg-subtle opacity-45"
                                                      : "border-line bg-surface-muted/60 text-fg font-semibold hover:bg-surface-hover"
                                            }`}
                                        >
                                            <button
                                                type="button"
                                                onClick={() => focusSymbol(sym)}
                                                className={`inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 cursor-pointer ${isHidden ? "line-through" : ""}`}
                                                title={`Focus ${meta.label} on chart`}
                                            >
                                                <span
                                                    className="w-2 h-2 rounded-full shrink-0"
                                                    style={{
                                                        backgroundColor: isHidden ? "transparent" : meta.color,
                                                        boxShadow: isHidden ? `inset 0 0 0 1.5px ${meta.color}` : "none",
                                                    }}
                                                />
                                                <span>{meta.short}</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    toggleSymbolVisibility(sym);
                                                }}
                                                aria-label={isHidden ? `Show ${meta.label}` : `Hide ${meta.label}`}
                                                className="pr-1.5 pl-0.5 py-0.5 text-fg-subtle hover:text-fg cursor-pointer"
                                                title={isHidden ? "Show on chart" : "Hide from chart"}
                                            >
                                                {isHidden ? <FiEyeOff size={10} /> : <FiEye size={10} />}
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Interactive RRG SVG Plot Canvas */}
                        <div
                            ref={chartContainerRef}
                            className={`w-full relative select-none cursor-grab active:cursor-grabbing overflow-hidden bg-surface overscroll-contain ${
                                isFullscreen ? "flex-1 min-h-0" : "aspect-[4/4.2] sm:aspect-[16/9] min-h-[340px] max-h-[72vh] lg:max-h-[650px]"
                            }`}
                            style={{ overscrollBehavior: "contain", touchAction: "none" }}
                            onMouseDown={onMouseDown}
                            onMouseMove={onMouseMove}
                            onMouseUp={onMouseUp}
                        >
                            {/* Top-Right Floating Chart Tools */}
                            <div className="absolute top-3 right-3 z-20 flex flex-col gap-1 p-1 rounded-xl border border-line bg-surface/90 backdrop-blur-sm shadow-md">
                                <button
                                    type="button"
                                    onClick={handleZoomIn}
                                    className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-surface-hover text-fg cursor-pointer"
                                    title="Zoom in"
                                >
                                    <FiZoomIn size={14} />
                                </button>
                                <button
                                    type="button"
                                    onClick={handleZoomOut}
                                    className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-surface-hover text-fg cursor-pointer"
                                    title="Zoom out"
                                >
                                    <FiZoomOut size={14} />
                                </button>
                                <button
                                    type="button"
                                    onClick={handleZoomReset}
                                    className={`w-7 h-7 flex items-center justify-center rounded-lg cursor-pointer ${
                                        viewport ? "text-blue-600 dark:text-blue-400 bg-blue-500/10" : "text-fg-muted hover:bg-surface-hover"
                                    }`}
                                    title="Auto-fit zoom"
                                >
                                    <FiRotateCcw size={13} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowLabels((v) => !v)}
                                    className={`w-7 h-7 flex items-center justify-center rounded-lg cursor-pointer ${
                                        showLabels ? "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10" : "text-fg-muted hover:bg-surface-hover"
                                    }`}
                                    title={showLabels ? "Hide labels" : "Show labels"}
                                >
                                    <FiTag size={13} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsFullscreen((f) => !f)}
                                    className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-surface-hover text-fg cursor-pointer"
                                    title={isFullscreen ? "Exit fullscreen" : "Fullscreen chart"}
                                >
                                    {isFullscreen ? <FiMinimize2 size={13} /> : <FiMaximize2 size={13} />}
                                </button>
                            </div>

                            {/* Loading / Error State */}
                            {selectedIndex === null && activeSymbolsList.length === 0 && (realLoading || realError) && (
                                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-surface/85 backdrop-blur-xs p-4 text-center">
                                    {realLoading ? (
                                        <>
                                            <FiRefreshCw size={22} className="animate-spin text-emerald-600" />
                                            <p className="text-xs font-semibold text-fg">Loading RRG trajectories…</p>
                                        </>
                                    ) : (
                                        <>
                                            <p className="text-xs font-semibold text-down">Failed to load RRG data: {realError}</p>
                                            <button
                                                type="button"
                                                onClick={() => setRrgReloadNonce((n) => n + 1)}
                                                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                                            >
                                                Retry
                                            </button>
                                        </>
                                    )}
                                </div>
                            )}

                            {/* Smooth loading overlay chip while switching timeframes without wiping current chart */}
                            {selectedIndex === null && realLoading && periods.length > 0 && (
                                <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-surface/90 backdrop-blur-md px-3 py-1 text-micro font-semibold text-emerald-600 dark:text-emerald-400 shadow-sm">
                                    <FiRefreshCw size={11} className="animate-spin" />
                                    <span>Updating {RRG_TIMEFRAMES.find((t) => t.value === timeframe)?.label || timeframe}…</span>
                                </div>
                            )}

                            {/* RRG Vector Plot */}
                            <svg
                                ref={chartSvgRef}
                                viewBox={`0 0 ${W} ${H}`}
                                className={`w-full h-full transition-opacity duration-300 ${selectedIndex === null && realLoading && periods.length > 0 ? "opacity-60" : "opacity-100"}`}
                                onClick={() => {
                                    setPinnedSymbol(null);
                                    setTooltip({ open: false, sym: null, x: 0, y: 0, w: 600 });
                                }}
                            >
                                <defs>
                                    <clipPath id="rrg-plot-clip">
                                        <rect x={padLeft} y={padTop} width={innerW} height={innerH} />
                                    </clipPath>
                                </defs>

                                <g clipPath="url(#rrg-plot-clip)">
                                    {/* 4 Soft Quadrant Background Zones */}
                                    <rect
                                        x={padLeft}
                                        y={padTop}
                                        width={Math.max(0, midX - padLeft)}
                                        height={Math.max(0, midY - padTop)}
                                        className="fill-blue-50/75 dark:fill-blue-950/25"
                                    />
                                    <rect
                                        x={midX}
                                        y={padTop}
                                        width={Math.max(0, padLeft + innerW - midX)}
                                        height={Math.max(0, midY - padTop)}
                                        className="fill-emerald-50/80 dark:fill-emerald-950/25"
                                    />
                                    <rect
                                        x={padLeft}
                                        y={midY}
                                        width={Math.max(0, midX - padLeft)}
                                        height={Math.max(0, padTop + innerH - midY)}
                                        className="fill-rose-50/75 dark:fill-rose-950/25"
                                    />
                                    <rect
                                        x={midX}
                                        y={midY}
                                        width={Math.max(0, padLeft + innerW - midX)}
                                        height={Math.max(0, padTop + innerH - midY)}
                                        className="fill-amber-50/75 dark:fill-amber-950/25"
                                    />

                                    {/* Grid Lines */}
                                    {xTicks.map((val) => {
                                        const x = scaleX(val);
                                        const isCenter = val === 100;
                                        return (
                                            <line
                                                key={`grid-x-${val}`}
                                                x1={x}
                                                x2={x}
                                                y1={padTop}
                                                y2={padTop + innerH}
                                                strokeOpacity={isCenter ? 0.75 : 0.45}
                                                strokeWidth={isCenter ? 1.6 : 0.75}
                                                strokeDasharray={isCenter ? "5 4" : undefined}
                                                className={isCenter ? "stroke-gray-500 dark:stroke-gray-400" : "stroke-gray-300 dark:stroke-gray-800"}
                                            />
                                        );
                                    })}
                                    {yTicks.map((val) => {
                                        const y = scaleY(val);
                                        const isCenter = val === 100;
                                        return (
                                            <line
                                                key={`grid-y-${val}`}
                                                x1={padLeft}
                                                x2={padLeft + innerW}
                                                y1={y}
                                                y2={y}
                                                strokeOpacity={isCenter ? 0.75 : 0.45}
                                                strokeWidth={isCenter ? 1.6 : 0.75}
                                                strokeDasharray={isCenter ? "5 4" : undefined}
                                                className={isCenter ? "stroke-gray-500 dark:stroke-gray-400" : "stroke-gray-300 dark:stroke-gray-800"}
                                            />
                                        );
                                    })}

                                    {/* Quadrant Corner Badge Pills (smooth rounded-full pills) */}
                                    <g transform={`translate(${padLeft + 10}, ${padTop + 10})`}>
                                        <rect width="102" height="22" rx="11" fill="var(--bs-surface)" fillOpacity="0.92" stroke="#3b82f6" strokeOpacity="0.35" />
                                        <text x="51" y="15" textAnchor="middle" fill="#2563eb" fontSize="10.5" fontWeight="800">
                                            Improving ({quadrantGroups.Improving.length})
                                        </text>
                                    </g>
                                    <g transform={`translate(${padLeft + innerW - 156}, ${padTop + 10})`}>
                                        <rect width="100" height="22" rx="11" fill="var(--bs-surface)" fillOpacity="0.92" stroke="#16a34a" strokeOpacity="0.35" />
                                        <text x="50" y="15" textAnchor="middle" fill="#16a34a" fontSize="10.5" fontWeight="800">
                                            Leading ({quadrantGroups.Leading.length})
                                        </text>
                                    </g>
                                    <g transform={`translate(${padLeft + 10}, ${padTop + innerH - 32})`}>
                                        <rect width="98" height="22" rx="11" fill="var(--bs-surface)" fillOpacity="0.92" stroke="#dc2626" strokeOpacity="0.35" />
                                        <text x="49" y="15" textAnchor="middle" fill="#dc2626" fontSize="10.5" fontWeight="800">
                                            Lagging ({quadrantGroups.Lagging.length})
                                        </text>
                                    </g>
                                    <g transform={`translate(${padLeft + innerW - 120}, ${padTop + innerH - 32})`}>
                                        <rect width="110" height="22" rx="11" fill="var(--bs-surface)" fillOpacity="0.92" stroke="#d97706" strokeOpacity="0.35" />
                                        <text x="55" y="15" textAnchor="middle" fill="#d97706" fontSize="10.5" fontWeight="800">
                                            Weakening ({quadrantGroups.Weakening.length})
                                        </text>
                                    </g>

                                    {/* Trajectory Curves + Directional Arrowheads */}
                                    {chartSeries.map(({ sym, pts, head, prevPt, meta, angleDeg, short }) => {
                                        const isFocused = activeFocusSymbol === sym;
                                        const isDimmed = activeFocusSymbol !== null && activeFocusSymbol !== sym;
                                        const gradId = `tail-grad-${sym.replace(/[^a-zA-Z0-9]/g, "")}`;
                                        const pillBox = labelLayout.get(sym);

                                        return (
                                            <g
                                                key={sym}
                                                style={{
                                                    opacity: isDimmed ? 0.16 : 1,
                                                    transition: "opacity 160ms ease-out",
                                                }}
                                            >
                                                {pts.length >= 2 && (
                                                    <defs>
                                                        <linearGradient
                                                            id={gradId}
                                                            x1={pts[0].cx}
                                                            y1={pts[0].cy}
                                                            x2={head.cx}
                                                            y2={head.cy}
                                                            gradientUnits="userSpaceOnUse"
                                                        >
                                                            <stop offset="0%" stopColor={meta.color} stopOpacity={0.18} />
                                                            <stop offset="100%" stopColor={meta.color} stopOpacity={1} />
                                                        </linearGradient>
                                                    </defs>
                                                )}

                                                {pts.length >= 2 && (
                                                    <g
                                                        className="cursor-pointer"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            openSymbolChart(sym);
                                                        }}
                                                    >
                                                        {/* Generous invisible hit path so thin tail curves are effortless to click */}
                                                        <path
                                                            d={getCatmullRomSplinePath(pts, 1.0)}
                                                            fill="none"
                                                            stroke="transparent"
                                                            strokeWidth={14}
                                                            strokeLinecap="round"
                                                            strokeLinejoin="round"
                                                        />
                                                        <path
                                                            d={getCatmullRomSplinePath(pts, 1.0)}
                                                            fill="none"
                                                            stroke={`url(#${gradId})`}
                                                            strokeWidth={isFocused ? 3.2 : 2.1}
                                                            strokeLinecap="round"
                                                            strokeLinejoin="round"
                                                        />
                                                    </g>
                                                )}

                                                {pts.slice(0, -1).map((p, pIdx) => {
                                                    const alpha = 0.22 + 0.68 * ((pIdx + 1) / Math.max(1, pts.length - 1));
                                                    return (
                                                        <circle
                                                            key={p.idx}
                                                            cx={p.cx}
                                                            cy={p.cy}
                                                            r={isFocused ? 2.8 : 2}
                                                            fill={meta.color}
                                                            fillOpacity={alpha}
                                                        />
                                                    );
                                                })}

                                                {/* Leader stem if label nudged */}
                                                {pillBox && pillBox.dist > 20 && (
                                                    <line
                                                        x1={head.cx}
                                                        y1={head.cy}
                                                        x2={pillBox.cx}
                                                        y2={pillBox.cy}
                                                        stroke={meta.color}
                                                        strokeWidth={0.9}
                                                        strokeOpacity={0.55}
                                                        strokeDasharray="2 2"
                                                        pointerEvents="none"
                                                    />
                                                )}

                                                {/* Directional Head Marker */}
                                                <g transform={`translate(${head.cx}, ${head.cy})`}>
                                                    {isFocused && (
                                                        <circle cx={0} cy={0} r={11} fill={meta.color} fillOpacity={0.2} />
                                                    )}
                                                    <circle
                                                        cx={0}
                                                        cy={0}
                                                        r={isFocused ? 6.8 : 5.5}
                                                        fill={meta.color}
                                                        stroke="var(--bs-surface)"
                                                        strokeWidth={1.6}
                                                    />
                                                    {prevPt && (
                                                        <g transform={`rotate(${angleDeg}) translate(${isFocused ? 8 : 6.8}, 0)`}>
                                                            <polygon points="0,-3.2 5.5,0 0,3.2" fill={meta.color} />
                                                        </g>
                                                    )}

                                                    {/* Invisible generous hover/click target */}
                                                    <circle
                                                        cx={0}
                                                        cy={0}
                                                        r={15}
                                                        fill="transparent"
                                                        className="cursor-pointer"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            openSymbolChart(sym);
                                                        }}
                                                        onMouseEnter={(e) => {
                                                            setHoveredSymbol(sym);
                                                            const rect = chartContainerRef.current?.getBoundingClientRect();
                                                            if (rect) {
                                                                setTooltip({
                                                                    open: true,
                                                                    sym,
                                                                    x: e.clientX - rect.left,
                                                                    y: e.clientY - rect.top,
                                                                    w: rect.width,
                                                                });
                                                            }
                                                        }}
                                                        onMouseMove={(e) => {
                                                            const rect = chartContainerRef.current?.getBoundingClientRect();
                                                            if (rect) {
                                                                setTooltip({
                                                                    open: true,
                                                                    sym,
                                                                    x: e.clientX - rect.left,
                                                                    y: e.clientY - rect.top,
                                                                    w: rect.width,
                                                                });
                                                            }
                                                        }}
                                                        onMouseLeave={() => {
                                                            setHoveredSymbol(null);
                                                            setTooltip((t) => ({ ...t, open: false }));
                                                        }}
                                                    />
                                                </g>

                                                {/* Crisp Non-Overlapping Pill Label */}
                                                {showLabels && pillBox && (!isDimmed || isFocused) && (
                                                    <g
                                                        transform={`translate(${pillBox.cx}, ${pillBox.cy})`}
                                                        className="cursor-pointer"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            openSymbolChart(sym);
                                                        }}
                                                        onMouseEnter={() => setHoveredSymbol(sym)}
                                                        onMouseLeave={() => setHoveredSymbol(null)}
                                                    >
                                                        <rect
                                                            x={-pillBox.w / 2}
                                                            y={-pillBox.h / 2}
                                                            width={pillBox.w}
                                                            height={pillBox.h}
                                                            rx={9}
                                                            fill="var(--bs-surface)"
                                                            fillOpacity={isFocused ? 0.98 : 0.92}
                                                            stroke={meta.color}
                                                            strokeWidth={isFocused ? 1.4 : 0.85}
                                                            strokeOpacity={isFocused ? 1 : 0.55}
                                                        />
                                                        <text
                                                            x={0}
                                                            y={3.6}
                                                            textAnchor="middle"
                                                            fill={meta.color}
                                                            fontSize={isFocused ? 10.5 : 9.8}
                                                            fontWeight={800}
                                                            className="font-sans"
                                                        >
                                                            {short}
                                                        </text>
                                                    </g>
                                                )}
                                            </g>
                                        );
                                    })}
                                </g>

                                {/* Plot Frame Border */}
                                <rect
                                    x={padLeft}
                                    y={padTop}
                                    width={innerW}
                                    height={innerH}
                                    fill="none"
                                    stroke="var(--bs-line)"
                                    strokeWidth={1}
                                />

                                {/* Bottom X-Axis (RS-Ratio Trend) */}
                                <g className="text-fg-muted font-mono tabular-nums text-micro">
                                    {xTicks.map((tickVal) => (
                                        <g key={`x-tick-${tickVal}`} transform={`translate(${scaleX(tickVal)}, ${padTop + innerH})`}>
                                            <line y2={4} stroke="currentColor" strokeOpacity={0.6} strokeWidth={1} />
                                            <text y={15} textAnchor="middle" fill="currentColor" fontWeight={tickVal === 100 ? 800 : 500}>
                                                {tickVal}
                                            </text>
                                        </g>
                                    ))}
                                    <text
                                        x={padLeft + innerW / 2}
                                        y={padTop + innerH + 34}
                                        textAnchor="middle"
                                        fill="currentColor"
                                        fontSize={11.5}
                                        fontWeight={700}
                                        className="font-sans"
                                    >
                                        RS-Ratio (Relative Strength Trend) →
                                    </text>
                                </g>

                                {/* Left Y-Axis (RS-Momentum) */}
                                <g className="text-fg-muted font-mono tabular-nums text-micro">
                                    {yTicks.map((tickVal) => (
                                        <g key={`y-tick-${tickVal}`} transform={`translate(${padLeft}, ${scaleY(tickVal)})`}>
                                            <line x2={-4} stroke="currentColor" strokeOpacity={0.6} strokeWidth={1} />
                                            <text x={-7} y={3} textAnchor="end" fill="currentColor" fontWeight={tickVal === 100 ? 800 : 500}>
                                                {tickVal}
                                            </text>
                                        </g>
                                    ))}
                                    <text
                                        x={-(padTop + innerH / 2)}
                                        y={16}
                                        transform="rotate(-90)"
                                        textAnchor="middle"
                                        fill="currentColor"
                                        fontSize={11.5}
                                        fontWeight={700}
                                        className="font-sans"
                                    >
                                        RS-Momentum (Rate of Change) ↑
                                    </text>
                                </g>
                            </svg>

                            {/* Floating Inspection Tooltip */}
                            {tooltip.open && hoveredData && (
                                <div
                                    className="absolute z-30 pointer-events-none rounded-xl border border-line bg-surface/95 backdrop-blur-md px-3.5 py-2.5 shadow-xl text-xs min-w-[180px]"
                                    style={{
                                        left: Math.min(tooltip.x + 14, (tooltip.w || 320) - 195),
                                        top: Math.max(8, tooltip.y - 48),
                                    }}
                                >
                                    <div className="flex items-center gap-2 mb-1.5 border-b border-line pb-1">
                                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: hoveredData.color }} />
                                        <span className="font-bold text-fg">{hoveredData.label}</span>
                                    </div>
                                    <div className="text-micro text-fg-subtle mb-1 font-mono tabular-nums">{hoveredData.date}</div>
                                    <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 font-mono tabular-nums text-label">
                                        <span className="text-fg-muted">RS-Ratio:</span>
                                        <strong className="text-fg text-right">{hoveredData.rsRatio}</strong>
                                        <span className="text-fg-muted">RS-Mom:</span>
                                        <strong className="text-fg text-right">{hoveredData.rsMomentum}</strong>
                                        <span className="text-fg-muted">Zone:</span>
                                        <strong
                                            className="text-right font-sans font-bold"
                                            style={{ color: QUADRANT_CONFIG[hoveredData.quadrant]?.color || "inherit" }}
                                        >
                                            {hoveredData.quadrant}
                                        </strong>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* 4 Clean Quadrant Summary Cards */}
                        <div className="p-3 sm:p-4 border-t border-line bg-surface-muted/50">
                            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
                                {QUADRANT_DISPLAY_ORDER.map((q) => {
                                    const list = quadrantGroups[q.key] || [];
                                    return (
                                        <div key={q.key} className="rounded-2xl border border-line bg-surface overflow-hidden shadow-xs transition-all duration-200">
                                            <div className={`flex items-center justify-between px-3 py-2 border-b border-line ${q.headerBg}`}>
                                                <div>
                                                    <h3 className={`text-xs font-bold ${q.title}`}>{q.label}</h3>
                                                    <p className="text-micro text-fg-muted">{q.desc}</p>
                                                </div>
                                                <span className={`text-micro font-mono tabular-nums px-2 py-0.5 rounded-md ${q.badge}`}>
                                                    {list.length}
                                                </span>
                                            </div>

                                            <div className="p-2 flex flex-col gap-0.5 max-h-[190px] overflow-y-auto custom-scrollbar">
                                                {list.length === 0 ? (
                                                    <span className="text-xs text-fg-subtle italic py-3 text-center">No sectors</span>
                                                ) : (
                                                    list.map((item) => {
                                                        const meta = getSymbolMeta(item.sym, snapshot.mode);
                                                        const isPinned = pinnedSymbol === item.sym;
                                                        const movingUp = item.dR + item.dM >= 0;
                                                        return (
                                                            <div
                                                                key={item.sym}
                                                                onMouseEnter={() => !item.isHidden && setHoveredSymbol(item.sym)}
                                                                onMouseLeave={() => setHoveredSymbol(null)}
                                                                className={`flex items-center justify-between px-2 py-1 rounded-lg text-xs transition ${
                                                                    isPinned
                                                                        ? "bg-emerald-50 dark:bg-emerald-950/50 ring-1 ring-emerald-500/35 text-fg font-bold"
                                                                        : item.isHidden
                                                                          ? "opacity-40 text-fg-subtle"
                                                                          : "hover:bg-surface-hover text-fg font-semibold"
                                                                }`}
                                                            >
                                                                <button
                                                                    type="button"
                                                                    onClick={() => focusSymbol(item.sym)}
                                                                    className={`flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer ${
                                                                        item.isHidden ? "line-through" : ""
                                                                    }`}
                                                                >
                                                                    <span
                                                                        className="w-2 h-2 rounded-full shrink-0"
                                                                        style={{
                                                                            backgroundColor: item.isHidden ? "transparent" : meta.color,
                                                                            boxShadow: item.isHidden ? `inset 0 0 0 1.5px ${meta.color}` : "none",
                                                                        }}
                                                                    />
                                                                    <span className="truncate">{meta.label}</span>
                                                                </button>

                                                                <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums text-micro">
                                                                    <span className={movingUp ? "text-up" : "text-down"} title="Latest shift">
                                                                        {movingUp ? "↗" : "↘"}
                                                                    </span>
                                                                    <span className="text-fg-muted">{item.rsRatio.toFixed(1)}</span>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => toggleSymbolVisibility(item.sym)}
                                                                        aria-label={item.isHidden ? `Show ${meta.label}` : `Hide ${meta.label}`}
                                                                        className="p-0.5 text-fg-subtle hover:text-fg cursor-pointer"
                                                                    >
                                                                        {item.isHidden ? <FiEyeOff size={11} /> : <FiEye size={11} />}
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        );
                                                    })
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </main>
                </div>

                {/* Mobile Index Picker Drawer (< lg) */}
                {mobileDrawerOpen && (
                    <div
                        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
                        onClick={() => setMobileDrawerOpen(false)}
                    >
                        <div
                            className="w-full max-w-sm rounded-2xl bg-surface border border-line shadow-2xl overflow-hidden max-h-[85vh] flex flex-col"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="flex items-center justify-between p-3.5 border-b border-line">
                                <h3 className="font-bold text-sm text-fg flex items-center gap-2">
                                    <FiCompass className="text-emerald-600 dark:text-emerald-400" />
                                    <span>Select Index</span>
                                </h3>
                                <button
                                    type="button"
                                    onClick={() => setMobileDrawerOpen(false)}
                                    className="w-7 h-7 rounded-lg flex items-center justify-center text-fg-subtle hover:text-fg hover:bg-surface-hover cursor-pointer font-bold"
                                >
                                    ✕
                                </button>
                            </div>

                            <div className="custom-scrollbar overflow-y-auto flex-1 divide-y divide-line/60 p-1.5">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSelectedIndex(null);
                                        setMobileDrawerOpen(false);
                                    }}
                                    className={`w-full flex items-center py-2.5 px-3 text-left text-xs transition cursor-pointer rounded-xl ${
                                        selectedIndex === null
                                            ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold"
                                            : "hover:bg-surface-hover text-fg font-semibold"
                                    }`}
                                >
                                    <div className="flex items-center gap-2">
                                        <FiGrid className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                        <span>All Sectors</span>
                                    </div>
                                </button>

                                {[...ALL_SECTORS].sort(sortIndices).map((secKey) => {
                                    const isSelected = selectedIndex === secKey;
                                    const clean = cleanSymbol(secKey);
                                    return (
                                        <button
                                            key={secKey}
                                            type="button"
                                            onClick={() => {
                                                setSelectedIndex(secKey);
                                                setMobileDrawerOpen(false);
                                            }}
                                            className={`w-full flex items-center py-2.5 px-3 text-left text-xs transition cursor-pointer rounded-xl ${
                                                isSelected
                                                    ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold"
                                                    : "hover:bg-surface-hover text-fg font-semibold"
                                            }`}
                                        >
                                            <div className="flex items-center gap-2">
                                                <SectorIcon name={secKey} className="w-4 h-4 shrink-0" />
                                                <span>{clean}</span>
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
