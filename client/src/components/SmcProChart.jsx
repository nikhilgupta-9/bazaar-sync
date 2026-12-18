import { useEffect, useRef, useState } from "react";
import { createChart, CandlestickSeries, LineStyle, createSeriesMarkers } from "lightweight-charts";
import { useTheme } from "../context/ThemeContext";
import { fetchSmcChart } from "../services/equityApi";
import { formatPrice, formatIstShortDateTime } from "../utils/format";
import { SymbolLogo } from "../utils/symbolIcons";
import ThemeSelect from "./ThemeSelect";
import {
    FiSliders,
    FiChevronUp,
    FiChevronDown,
    FiExternalLink,
    FiMaximize2,
    FiMinimize2,
    FiPlus,
    FiClock,
} from "react-icons/fi";

const PINNED_TIMEFRAMES = [
    { key: "1m", label: "1m" },
    { key: "5m", label: "5m" },
    { key: "15m", label: "15m" },
    { key: "1h", label: "1h" },
    { key: "1d", label: "1D" },
];

const INTERVAL_GROUPS = [
    {
        id: "SECONDS",
        title: "SECONDS",
        items: [
            { key: "5s", label: "5 seconds" },
            { key: "15s", label: "15 seconds" },
            { key: "30s", label: "30 seconds" },
        ],
    },
    {
        id: "MINUTES",
        title: "MINUTES",
        items: [
            { key: "1m", label: "1 minute" },
            { key: "2m", label: "2 minutes" },
            { key: "3m", label: "3 minutes" },
            { key: "4m", label: "4 minutes" },
            { key: "5m", label: "5 minutes" },
            { key: "10m", label: "10 minutes" },
            { key: "15m", label: "15 minutes" },
            { key: "20m", label: "20 minutes" },
            { key: "25m", label: "25 minutes" },
            { key: "30m", label: "30 minutes" },
            { key: "45m", label: "45 minutes" },
            { key: "75m", label: "75 minutes" },
            { key: "125m", label: "125 minutes" },
        ],
    },
    {
        id: "HOURS",
        title: "HOURS",
        items: [
            { key: "1h", label: "1 hour" },
            { key: "2h", label: "2 hours" },
            { key: "3h", label: "3 hours" },
            { key: "4h", label: "4 hours" },
        ],
    },
    {
        id: "DAYS",
        title: "DAYS",
        items: [
            { key: "1d", label: "1 day" },
            { key: "1w", label: "1 week" },
            { key: "1M", label: "1 month" },
            { key: "3M", label: "3 months" },
            { key: "6M", label: "6 months" },
            { key: "12M", label: "12 months" },
        ],
    },
];

const CUSTOM_TF_STORAGE_KEY = "bs_smc_custom_intervals";

function loadCustomIntervals() {
    try {
        const raw = localStorage.getItem(CUSTOM_TF_STORAGE_KEY);
        const parsed = JSON.parse(raw || "[]");
        return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
    } catch {
        return [];
    }
}

export default function SmcProChart({
    symbol = "NIFTY",
    mode = "high",
    onInspectSymbol,
    height = 380,
    hideNewTab = false,
    fullScreen = false,
}) {
    const { isDark } = useTheme();
    const wrapperRef = useRef(null);
    const containerRef = useRef(null);
    const chartRef = useRef(null);
    const reqIdRef = useRef(0);
    const tfMenuRef = useRef(null);

    const [timeframe, setTimeframe] = useState("15m");
    const [tfMenuOpen, setTfMenuOpen] = useState(false);
    const [openSections, setOpenSections] = useState({
        SECONDS: true,
        MINUTES: true,
        HOURS: true,
        DAYS: true,
    });
    const [showCustomForm, setShowCustomForm] = useState(false);
    const [customVal, setCustomVal] = useState("90");
    const [customUnit, setCustomUnit] = useState("m");
    const [customIntervals, setCustomIntervals] = useState(loadCustomIntervals);

    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [hoverBar, setHoverBar] = useState(null);
    const [collapsed, setCollapsed] = useState(false);
    const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);

    // SMC Pro v3 Input Toggles — Day / Week / Month all ON by default
    const [showDay, setShowDay] = useState(true);
    const [showWeek, setShowWeek] = useState(true);
    const [showMonth, setShowMonth] = useState(true);
    const [showStructure, setShowStructure] = useState(true);
    const [showZonesAndOb, setShowZonesAndOb] = useState(true);
    const [showHud, setShowHud] = useState(true);

    // Close timeframe dropdown on outside click or Escape
    useEffect(() => {
        if (!tfMenuOpen) return;
        const onDown = (e) => {
            if (tfMenuRef.current && !tfMenuRef.current.contains(e.target)) {
                setTfMenuOpen(false);
            }
        };
        const onKey = (e) => {
            if (e.key === "Escape") setTfMenuOpen(false);
        };
        window.addEventListener("mousedown", onDown);
        window.addEventListener("keydown", onKey);
        return () => {
            window.removeEventListener("mousedown", onDown);
            window.removeEventListener("keydown", onKey);
        };
    }, [tfMenuOpen]);

    // Track browser Fullscreen state
    useEffect(() => {
        const onFs = () => {
            setIsNativeFullscreen(Boolean(document.fullscreenElement));
        };
        document.addEventListener("fullscreenchange", onFs);
        return () => document.removeEventListener("fullscreenchange", onFs);
    }, []);

    const toggleNativeFullscreen = () => {
        const el = wrapperRef.current;
        if (!el) return;
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
        } else if (el.requestFullscreen) {
            el.requestFullscreen().catch(() => {});
        }
    };

    const toggleSection = (id) => {
        setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
    };

    const selectTimeframe = (nextTf) => {
        setTimeframe(nextTf);
        setTfMenuOpen(false);
    };

    const handleAddCustomInterval = (e) => {
        e.preventDefault();
        const num = Math.max(1, parseInt(customVal, 10) || 1);
        const key = `${num}${customUnit}`;
        const unitLabel =
            customUnit === "s"
                ? "sec"
                : customUnit === "m"
                  ? "min"
                  : customUnit === "h"
                    ? "hr"
                    : customUnit === "d"
                      ? "day"
                      : customUnit === "w"
                        ? "wk"
                        : "mo";
        const entry = { key, label: `${num} ${unitLabel}` };
        setCustomIntervals((prev) => {
            const next = [entry, ...prev.filter((x) => x.key !== key)].slice(0, 8);
            try {
                localStorage.setItem(CUSTOM_TF_STORAGE_KEY, JSON.stringify(next));
            } catch {
                // ignore storage quota errors
            }
            return next;
        });
        setShowCustomForm(false);
        selectTimeframe(key);
    };

    useEffect(() => {
        if (!symbol) return;
        const reqId = ++reqIdRef.current;
        setLoading(true);
        setError(null);
        fetchSmcChart(symbol, timeframe)
            .then((res) => {
                if (reqId !== reqIdRef.current) return;
                setData(res);
            })
            .catch((err) => {
                if (reqId !== reqIdRef.current) return;
                setError(err.message || "Failed to load AI Chart");
            })
            .finally(() => {
                if (reqId === reqIdRef.current) setLoading(false);
            });
    }, [symbol, timeframe]);

    useEffect(() => {
        if (collapsed) return;
        const container = containerRef.current;
        const candles = data?.candles || [];
        if (!container || !candles.length) return;

        if (chartRef.current) {
            chartRef.current.remove();
            chartRef.current = null;
        }

        const textColor = isDark ? "#a1a1aa" : "#475569";
        const gridColor = isDark ? "rgba(255,255,255,0.05)" : "rgba(15,23,42,0.06)";
        const borderColor = isDark ? "rgba(255,255,255,0.1)" : "#e2e8f0";
        const isIntra = !/[dwM]$/.test(timeframe);
        const initH = fullScreen || isNativeFullscreen ? Math.max(360, container.clientHeight || height) : height;

        const chart = createChart(container, {
            width: container.clientWidth,
            height: initH,
            layout: {
                background: { color: "transparent" },
                textColor,
                fontSize: 11,
                fontFamily: "'JetBrains Mono', ui-monospace, monospace",
            },
            grid: {
                vertLines: { color: gridColor },
                horzLines: { color: gridColor },
            },
            crosshair: {
                mode: 1,
                vertLine: {
                    color: isDark ? "rgba(148,163,184,0.35)" : "rgba(71,85,105,0.35)",
                    width: 1,
                    style: LineStyle.Dashed,
                },
                horzLine: {
                    color: isDark ? "rgba(148,163,184,0.35)" : "rgba(71,85,105,0.35)",
                    width: 1,
                    style: LineStyle.Dashed,
                },
            },
            timeScale: {
                timeVisible: isIntra,
                secondsVisible: /s$/.test(timeframe),
                borderColor,
                rightOffset: 10,
            },
            rightPriceScale: {
                visible: true,
                borderColor,
                scaleMargins: { top: 0.08, bottom: 0.08 },
            },
            leftPriceScale: { visible: false },
        });
        chartRef.current = chart;

        // Deduplicate ascending timestamps
        const deduped = [];
        let lastTime = -1;
        for (const c of candles) {
            if (!c || !Number.isFinite(c.time) || c.time <= lastTime) continue;
            lastTime = c.time;
            deduped.push(c);
        }

        const candleSeries = chart.addSeries(CandlestickSeries, {
            upColor: "#089981",
            downColor: "#F23645",
            borderUpColor: "#089981",
            borderDownColor: "#F23645",
            wickUpColor: "#089981",
            wickDownColor: "#F23645",
            title: `${symbol} ${timeframe}`,
        });
        candleSeries.setData(deduped);

        const mtf = data?.mtfLevels || {};
        const smc = data?.smc || {};

        // 1. Daily Levels (PDH / PDL — #2157f3)
        if (showDay && mtf.prevDay) {
            candleSeries.createPriceLine({
                price: mtf.prevDay.pdh,
                color: "#2157f3",
                lineWidth: mode === "high" ? 2 : 1,
                lineStyle: LineStyle.Dashed,
                axisLabelVisible: true,
                title: "PDH",
            });
            candleSeries.createPriceLine({
                price: mtf.prevDay.pdl,
                color: "#3b82f6",
                lineWidth: mode === "low" ? 2 : 1,
                lineStyle: LineStyle.Dashed,
                axisLabelVisible: true,
                title: "PDL",
            });
        }

        // 2. Weekly Levels (PWH / PWL — #a855f7 violet)
        if (showWeek && mtf.prevWeek) {
            candleSeries.createPriceLine({
                price: mtf.prevWeek.pwh,
                color: "#a855f7",
                lineWidth: 1.5,
                lineStyle: LineStyle.Dashed,
                axisLabelVisible: true,
                title: "PWH",
            });
            candleSeries.createPriceLine({
                price: mtf.prevWeek.pwl,
                color: "#c084fc",
                lineWidth: 1.5,
                lineStyle: LineStyle.Dashed,
                axisLabelVisible: true,
                title: "PWL",
            });
        }

        // 3. Monthly Levels (PMH / PML — #f59e0b amber)
        if (showMonth && mtf.prevMonth) {
            candleSeries.createPriceLine({
                price: mtf.prevMonth.pmh,
                color: "#f59e0b",
                lineWidth: 1.5,
                lineStyle: LineStyle.Dotted,
                axisLabelVisible: true,
                title: "PMH",
            });
            candleSeries.createPriceLine({
                price: mtf.prevMonth.pml,
                color: "#d97706",
                lineWidth: 1.5,
                lineStyle: LineStyle.Dotted,
                axisLabelVisible: true,
                title: "PML",
            });
        }

        // 4. Equilibrium & Nearest Active Order Blocks
        if (showZonesAndOb) {
            if (smc.zones?.equilibrium) {
                candleSeries.createPriceLine({
                    price: smc.zones.equilibrium,
                    color: "#878b94",
                    lineWidth: 1,
                    lineStyle: LineStyle.SparseDotted,
                    axisLabelVisible: false,
                    title: "EQ 50%",
                });
            }
            const latestBullOb = (smc.orderBlocks || []).filter((o) => o.dir === "bull").slice(-1)[0];
            const latestBearOb = (smc.orderBlocks || []).filter((o) => o.dir === "bear").slice(-1)[0];
            if (latestBullOb) {
                candleSeries.createPriceLine({
                    price: latestBullOb.high,
                    color: "rgba(49,121,245,0.6)",
                    lineWidth: 1,
                    lineStyle: LineStyle.Dotted,
                    axisLabelVisible: false,
                    title: "Bull OB",
                });
            }
            if (latestBearOb) {
                candleSeries.createPriceLine({
                    price: latestBearOb.low,
                    color: "rgba(247,124,128,0.65)",
                    lineWidth: 1,
                    lineStyle: LineStyle.Dotted,
                    axisLabelVisible: false,
                    title: "Bear OB",
                });
            }
        }

        // 5. BOS / CHoCH / Sweep / EQH / EQL markers
        if (showStructure) {
            const timeSet = new Set(deduped.map((c) => c.time));
            const rawMarkers = [];

            for (const ev of smc.structureEvents || []) {
                if (!timeSet.has(ev.time)) continue;
                rawMarkers.push({
                    time: ev.time,
                    position: ev.dir === "bull" ? "aboveBar" : "belowBar",
                    color: ev.dir === "bull" ? "#089981" : "#F23645",
                    shape: ev.dir === "bull" ? "arrowUp" : "arrowDown",
                    text: `${ev.kind}${ev.tier === "swing" ? "*" : ""}`,
                });
            }
            for (const eq of (smc.equalLevels || []).slice(-3)) {
                if (!timeSet.has(eq.time)) continue;
                rawMarkers.push({
                    time: eq.time,
                    position: eq.kind === "EQH" ? "aboveBar" : "belowBar",
                    color: "#2157f3",
                    shape: "circle",
                    text: eq.kind,
                });
            }
            for (const sw of (smc.sweeps || []).slice(-3)) {
                if (!timeSet.has(sw.time)) continue;
                rawMarkers.push({
                    time: sw.time,
                    position: sw.dir === "bear" ? "aboveBar" : "belowBar",
                    color: "#f59e0b",
                    shape: "circle",
                    text: sw.dir === "bear" ? "Sweep H" : "Sweep L",
                });
            }

            rawMarkers.sort((a, b) => a.time - b.time);
            if (rawMarkers.length) {
                createSeriesMarkers(candleSeries, rawMarkers);
            }
        }

        const byTime = new Map(deduped.map((c) => [c.time, c]));
        chart.subscribeCrosshairMove((param) => {
            if (!param || !param.time) {
                setHoverBar(null);
                return;
            }
            setHoverBar(byTime.get(param.time) || null);
        });

        chart.timeScale().fitContent();

        const ro = new ResizeObserver((entries) => {
            for (const entry of entries) {
                const w = Math.floor(entry.contentRect.width);
                const h = Math.floor(entry.contentRect.height);
                if (w > 0 && chartRef.current) {
                    const opts = { width: w };
                    if ((fullScreen || isNativeFullscreen) && h > 200) opts.height = h;
                    chartRef.current.applyOptions(opts);
                }
            }
        });
        ro.observe(container);

        return () => {
            ro.disconnect();
            if (chartRef.current) {
                chartRef.current.remove();
                chartRef.current = null;
            }
        };
    }, [data, timeframe, isDark, height, collapsed, showDay, showWeek, showMonth, showStructure, showZonesAndOb, symbol, mode, fullScreen, isNativeFullscreen]);

    const activeBar = hoverBar || data?.candles?.[data.candles.length - 1] || null;
    const mtf = data?.mtfLevels || {};
    const hud = data?.smc?.dashboard || null;
    const isPos = (data?.pChange ?? 0) >= 0;

    return (
        <section
            ref={wrapperRef}
            className={`rounded-xl border border-line bg-surface shadow-xs ${
                fullScreen || isNativeFullscreen ? "flex-1 flex flex-col min-h-0 overflow-visible" : "overflow-visible"
            }`}
        >
            {/* Top Bar */}
            <div className="px-3 py-2 border-b border-line flex flex-wrap items-center justify-between gap-2 bg-surface-muted/40 rounded-t-xl">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <SymbolLogo symbol={symbol} size="sm" />
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-fg">{symbol}</span>
                            <span className="rounded-md bg-blue-500/10 border border-blue-500/20 px-1.5 py-0.5 text-micro font-bold text-blue-600 dark:text-blue-400">
                                AI Chart · {timeframe}
                            </span>
                            {data?.currentLtp > 0 && (
                                <span className="font-mono tabular-nums text-xs font-bold text-fg">
                                    ₹{formatPrice(data.currentLtp)}
                                    <span className={`ml-1.5 ${isPos ? "text-up" : "text-down"}`}>
                                        {isPos ? "+" : ""}{Number(data.pChange || 0).toFixed(2)}%
                                    </span>
                                </span>
                            )}
                            {data?.lastTradeTime && (
                                <span className="hidden sm:inline text-micro text-fg-muted font-mono tabular-nums">
                                    · {formatIstShortDateTime(data.lastTradeTime)}
                                </span>
                            )}
                        </div>
                    </div>
                </div>

                {/* Controls: Timeframe Dropdown + Pinned TFs, D/W/M toggles, SMC layers, Fullscreen */}
                <div className="flex flex-wrap items-center gap-1.5">
                    {/* Pinned quick intervals */}
                    <div className="hidden md:inline-flex rounded-lg border border-line bg-surface p-0.5">
                        {PINNED_TIMEFRAMES.map((tf) => (
                            <button
                                key={tf.key}
                                type="button"
                                onClick={() => selectTimeframe(tf.key)}
                                aria-pressed={timeframe === tf.key}
                                className={`px-2 py-1 rounded-md text-micro font-mono tabular-nums font-bold transition cursor-pointer ${
                                    timeframe === tf.key ? "bg-blue-600 text-white" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                {tf.label}
                            </button>
                        ))}
                    </div>

                    {/* Full TradingView-Style Timeframe Dropdown (Seconds, Minutes, Hours, Days, Custom) */}
                    <div ref={tfMenuRef} className="relative">
                        <button
                            type="button"
                            onClick={() => setTfMenuOpen((v) => !v)}
                            aria-expanded={tfMenuOpen}
                            aria-label="Select chart interval"
                            className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/10 px-2.5 py-1 text-micro font-mono tabular-nums font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 cursor-pointer"
                        >
                            <FiClock size={11} />
                            <span>{timeframe}</span>
                            <FiChevronDown size={12} />
                        </button>

                        {tfMenuOpen && (
                            <div className="absolute right-0 sm:left-0 sm:right-auto top-full mt-1.5 z-50 w-60 max-h-[75vh] overflow-y-auto rounded-xl border border-line bg-surface shadow-2xl divide-y divide-line">
                                {/* Add custom interval */}
                                <div className="p-2">
                                    {!showCustomForm ? (
                                        <button
                                            type="button"
                                            onClick={() => setShowCustomForm(true)}
                                            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover cursor-pointer"
                                        >
                                            <FiPlus size={14} />
                                            <span>Add custom interval…</span>
                                        </button>
                                    ) : (
                                        <form onSubmit={handleAddCustomInterval} className="space-y-1.5 p-1">
                                            <div className="flex items-center gap-1.5">
                                                <input
                                                    type="number"
                                                    min={1}
                                                    max={365}
                                                    value={customVal}
                                                    onChange={(e) => setCustomVal(e.target.value)}
                                                    className="w-16 rounded-md border border-line bg-surface-muted px-2 py-1 text-xs font-mono tabular-nums text-fg"
                                                />
                                                <ThemeSelect
                                                    value={customUnit}
                                                    onChange={(e) => setCustomUnit(e.target.value)}
                                                    aria-label="Custom interval unit"
                                                    className="flex-1 rounded-md border border-line bg-surface-muted px-2 py-1 text-xs text-fg"
                                                >
                                                    <option value="s">Seconds</option>
                                                    <option value="m">Minutes</option>
                                                    <option value="h">Hours</option>
                                                    <option value="d">Days</option>
                                                    <option value="w">Weeks</option>
                                                    <option value="M">Months</option>
                                                </ThemeSelect>
                                            </div>
                                            <div className="flex items-center justify-end gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => setShowCustomForm(false)}
                                                    className="rounded px-2 py-1 text-micro font-semibold text-fg-muted hover:text-fg cursor-pointer"
                                                >
                                                    Cancel
                                                </button>
                                                <button
                                                    type="submit"
                                                    className="rounded bg-blue-600 px-2.5 py-1 text-micro font-semibold text-white hover:bg-blue-700 cursor-pointer"
                                                >
                                                    Add
                                                </button>
                                            </div>
                                        </form>
                                    )}

                                    {customIntervals.length > 0 && (
                                        <div className="mt-1.5 flex flex-wrap gap-1 px-1">
                                            {customIntervals.map((ci) => (
                                                <button
                                                    key={ci.key}
                                                    type="button"
                                                    onClick={() => selectTimeframe(ci.key)}
                                                    className={`rounded px-2 py-0.5 text-micro font-mono tabular-nums font-semibold border cursor-pointer ${
                                                        timeframe === ci.key
                                                            ? "bg-fg text-surface border-fg"
                                                            : "bg-surface-muted text-fg border-line hover:bg-surface-hover"
                                                    }`}
                                                >
                                                    {ci.label}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                {/* Grouped Sections: SECONDS / MINUTES / HOURS / DAYS */}
                                {INTERVAL_GROUPS.map((grp) => {
                                    const isOpen = openSections[grp.id];
                                    return (
                                        <div key={grp.id} className="py-1">
                                            <button
                                                type="button"
                                                onClick={() => toggleSection(grp.id)}
                                                className="flex w-full items-center justify-between px-3 py-1.5 text-micro font-bold tracking-wider text-fg-subtle hover:bg-surface-hover cursor-pointer"
                                            >
                                                <span>{grp.title}</span>
                                                {isOpen ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
                                            </button>

                                            {isOpen && (
                                                <div className="py-0.5">
                                                    {grp.items.map((item) => {
                                                        const active = timeframe === item.key;
                                                        return (
                                                            <button
                                                                key={item.key}
                                                                type="button"
                                                                onClick={() => selectTimeframe(item.key)}
                                                                className={`flex w-full items-center justify-between px-3.5 py-1.5 text-xs transition cursor-pointer ${
                                                                    active
                                                                        ? "bg-fg text-surface font-semibold"
                                                                        : "text-fg hover:bg-surface-hover"
                                                                }`}
                                                            >
                                                                <span>{item.label}</span>
                                                                <span className={`font-mono tabular-nums text-micro ${active ? "opacity-80" : "text-fg-subtle"}`}>
                                                                    {item.key}
                                                                </span>
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    {[
                        { active: showDay, set: setShowDay, label: "Day", dot: "bg-blue-500" },
                        { active: showWeek, set: setShowWeek, label: "Week", dot: "bg-purple-500" },
                        { active: showMonth, set: setShowMonth, label: "Month", dot: "bg-amber-500" },
                    ].map((t) => (
                        <button
                            key={t.label}
                            type="button"
                            onClick={() => t.set((v) => !v)}
                            aria-pressed={t.active}
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-micro font-semibold border transition cursor-pointer ${
                                t.active
                                    ? "bg-surface text-fg border-line shadow-xs"
                                    : "bg-surface-muted/50 text-fg-subtle border-line opacity-60"
                            }`}
                        >
                            <span className={`w-2 h-2 rounded-full ${t.dot}`} />
                            <span>{t.label}</span>
                        </button>
                    ))}

                    <button
                        type="button"
                        onClick={() => setShowStructure((v) => !v)}
                        aria-pressed={showStructure}
                        className={`rounded-lg px-2 py-1 text-micro font-semibold border cursor-pointer ${
                            showStructure ? "bg-surface text-fg border-line" : "bg-surface-muted/50 text-fg-subtle border-line opacity-60"
                        }`}
                    >
                        BOS/CHoCH
                    </button>

                    <button
                        type="button"
                        onClick={() => setShowZonesAndOb((v) => !v)}
                        aria-pressed={showZonesAndOb}
                        className={`rounded-lg px-2 py-1 text-micro font-semibold border cursor-pointer ${
                            showZonesAndOb ? "bg-surface text-fg border-line" : "bg-surface-muted/50 text-fg-subtle border-line opacity-60"
                        }`}
                    >
                        OB/EQ
                    </button>

                    <button
                        type="button"
                        onClick={() => setShowHud((v) => !v)}
                        aria-pressed={showHud}
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-micro font-semibold border cursor-pointer ${
                            showHud ? "bg-surface text-fg border-line" : "bg-surface-muted/50 text-fg-subtle border-line opacity-60"
                        }`}
                    >
                        <FiSliders size={10} />
                        <span>HUD</span>
                    </button>

                    {onInspectSymbol && (
                        <button
                            type="button"
                            onClick={() => onInspectSymbol(symbol)}
                            className="rounded-lg px-2 py-1 text-micro font-semibold border border-line bg-surface hover:bg-surface-hover text-fg cursor-pointer"
                        >
                            Details
                        </button>
                    )}

                    <button
                        type="button"
                        onClick={toggleNativeFullscreen}
                        aria-label={isNativeFullscreen ? "Exit full screen" : "Enter full screen"}
                        title={isNativeFullscreen ? "Exit Fullscreen" : "Fullscreen"}
                        className="rounded-lg px-2 py-1 text-micro font-semibold border border-line bg-surface hover:bg-surface-hover text-fg cursor-pointer inline-flex items-center gap-1"
                    >
                        {isNativeFullscreen ? <FiMinimize2 size={12} /> : <FiMaximize2 size={12} />}
                    </button>

                    {!hideNewTab && (
                        <a
                            href={`/equity-data/chart/${encodeURIComponent(symbol)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open ${symbol} AI Chart in new tab`}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-micro font-semibold border border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition"
                        >
                            <span>AI Chart</span>
                            <FiExternalLink size={10} />
                        </a>
                    )}

                    {!fullScreen && (
                        <button
                            type="button"
                            onClick={() => setCollapsed((v) => !v)}
                            aria-label={collapsed ? "Expand chart" : "Collapse chart"}
                            className="rounded-lg p-1 text-fg-muted hover:text-fg hover:bg-surface-hover cursor-pointer"
                        >
                            {collapsed ? <FiChevronDown size={15} /> : <FiChevronUp size={15} />}
                        </button>
                    )}
                </div>
            </div>

            {!collapsed && (
                <div className={`p-2 sm:p-3 space-y-2 ${fullScreen || isNativeFullscreen ? "flex-1 flex flex-col min-h-0" : ""}`}>
                    {/* Crosshair OHLC Strip + Optional Sub-minute Notice */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-micro font-mono tabular-nums text-fg-muted px-0.5 shrink-0">
                        <div className="flex flex-wrap items-center gap-2">
                            {activeBar && <span>{activeBar.label} IST</span>}
                            {data?.subMinuteNote && (
                                <span className="rounded bg-amber-500/10 border border-amber-500/30 px-1.5 py-0.2 font-sans text-micro text-amber-600 dark:text-amber-400">
                                    {data.subMinuteNote}
                                </span>
                            )}
                        </div>
                        {activeBar && (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span>O <strong className="text-fg">{formatPrice(activeBar.open)}</strong></span>
                                <span>H <strong className="text-up">{formatPrice(activeBar.high)}</strong></span>
                                <span>L <strong className="text-down">{formatPrice(activeBar.low)}</strong></span>
                                <span>C <strong className="text-fg">{formatPrice(activeBar.close)}</strong></span>
                            </div>
                        )}
                    </div>

                    {/* Chart Canvas */}
                    {error ? (
                        <div className="flex-1 min-h-[260px] flex items-center justify-center rounded-lg border border-dashed border-line bg-surface-muted/40 text-xs text-down px-4 text-center">
                            {error}
                        </div>
                    ) : loading && !data ? (
                        <div className="flex-1 min-h-[340px] rounded-lg bg-surface-muted animate-pulse" />
                    ) : (
                        <div
                            ref={containerRef}
                            className={`w-full rounded-lg overflow-hidden ${fullScreen || isNativeFullscreen ? "flex-1" : ""}`}
                            style={
                                fullScreen || isNativeFullscreen
                                    ? { minHeight: isNativeFullscreen ? "calc(100dvh - 140px)" : showHud ? "calc(100dvh - 225px)" : "calc(100dvh - 150px)" }
                                    : { minHeight: `${height}px` }
                            }
                            aria-label={`AI Chart for ${symbol} (${timeframe}) with Day, Week, and Month levels`}
                        />
                    )}

                    {/* Compact MTF & HUD footer */}
                    {showHud && (
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 pt-0.5 shrink-0">
                            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-1.5 font-mono tabular-nums text-xs">
                                <div className="rounded-lg border border-blue-500/25 bg-blue-500/[0.04] px-2.5 py-1.5">
                                    <div className="flex items-center justify-between text-micro font-sans font-bold text-blue-600 dark:text-blue-400">
                                        <span>DAY (PDH / PDL)</span>
                                        <span className="font-mono tabular-nums font-normal">{mtf.prevDay?.date || "—"}</span>
                                    </div>
                                    <div className="mt-0.5 flex items-center justify-between text-label">
                                        <span className="text-up font-bold">H ₹{mtf.prevDay ? formatPrice(mtf.prevDay.pdh) : "—"}</span>
                                        <span className="text-down font-bold">L ₹{mtf.prevDay ? formatPrice(mtf.prevDay.pdl) : "—"}</span>
                                    </div>
                                </div>

                                <div className="rounded-lg border border-purple-500/25 bg-purple-500/[0.04] px-2.5 py-1.5">
                                    <div className="flex items-center justify-between text-micro font-sans font-bold text-purple-600 dark:text-purple-400">
                                        <span>WEEK (PWH / PWL)</span>
                                        <span className="font-mono tabular-nums font-normal">{mtf.prevWeek?.label || "—"}</span>
                                    </div>
                                    <div className="mt-0.5 flex items-center justify-between text-label">
                                        <span className="text-up font-bold">H ₹{mtf.prevWeek ? formatPrice(mtf.prevWeek.pwh) : "—"}</span>
                                        <span className="text-down font-bold">L ₹{mtf.prevWeek ? formatPrice(mtf.prevWeek.pwl) : "—"}</span>
                                    </div>
                                </div>

                                <div className="rounded-lg border border-amber-500/25 bg-amber-500/[0.04] px-2.5 py-1.5">
                                    <div className="flex items-center justify-between text-micro font-sans font-bold text-amber-600 dark:text-amber-400">
                                        <span>MONTH (PMH / PML)</span>
                                        <span className="font-mono tabular-nums font-normal">{mtf.prevMonth?.label || "—"}</span>
                                    </div>
                                    <div className="mt-0.5 flex items-center justify-between text-label">
                                        <span className="text-up font-bold">H ₹{mtf.prevMonth ? formatPrice(mtf.prevMonth.pmh) : "—"}</span>
                                        <span className="text-down font-bold">L ₹{mtf.prevMonth ? formatPrice(mtf.prevMonth.pml) : "—"}</span>
                                    </div>
                                </div>
                            </div>

                            {hud && (
                                <div className="lg:col-span-5 rounded-lg border border-line bg-surface-muted/50 px-2.5 py-1.5 grid grid-cols-3 gap-x-2 gap-y-0.5 text-micro font-mono tabular-nums">
                                    <div>
                                        <span className="text-fg-subtle block">Swing</span>
                                        <strong className={hud.swingTrend === "Bullish" ? "text-up" : hud.swingTrend === "Bearish" ? "text-down" : "text-fg"}>
                                            {hud.swingTrend}
                                        </strong>
                                    </div>
                                    <div>
                                        <span className="text-fg-subtle block">Internal</span>
                                        <strong className={hud.internalTrend === "Bullish" ? "text-up" : hud.internalTrend === "Bearish" ? "text-down" : "text-fg"}>
                                            {hud.internalTrend}
                                        </strong>
                                    </div>
                                    <div>
                                        <span className="text-fg-subtle block">Zone</span>
                                        <strong className={hud.priceZone === "Discount" ? "text-up" : hud.priceZone === "Premium" ? "text-down" : "text-fg"}>
                                            {hud.priceZone}
                                        </strong>
                                    </div>
                                    <div>
                                        <span className="text-fg-subtle block">Last Event</span>
                                        <strong className="text-fg">{hud.lastSwingEvent}</strong>
                                    </div>
                                    <div>
                                        <span className="text-fg-subtle block">Active OB</span>
                                        <strong className="text-fg">{hud.activeBullOb}B / {hud.activeBearOb}S</strong>
                                    </div>
                                    <div>
                                        <span className="text-fg-subtle block">Last Sweep</span>
                                        <strong className="text-fg">{hud.lastSweep}</strong>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </section>
    );
}
