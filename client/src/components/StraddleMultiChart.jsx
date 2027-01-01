// components/StraddleMultiChart.jsx
//
// Dual-axis MultiStrike / Straddle Chart built with lightweight-charts v5.
// Left Y-axis:  Underlying / Future (dashed white/slate line)
// Right Y-axis: Option Premium lines (CE / PE strikes, Call vs Put, or Combined)
// Supports:
//   - View modes: "individual" | "call_vs_put" | "combined"
//   - "Simple" toggle (clean minimal view without Future overlay / extra grid clutter)
//   - "Drawing" mode (interactive Horizontal Line & Trendline overlay with Clear/Undo)
//   - Full Light / Ocean / Dark theme synchronization via ThemeContext
//   - Day-boundary vertical divider (e.g. between previous session & live session)

import { useEffect, useMemo, useRef, useState } from "react";
import { createChart, LineSeries, LineStyle } from "lightweight-charts";
import { useTheme } from "../context/ThemeContext";
import { FiTrash2, FiCornerUpLeft, FiMinus, FiTrendingUp } from "react-icons/fi";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// IST wall-clock epoch formatting (server sends IST digits encoded as UTC)
function formatIstAxisTick(sec) {
    const d = new Date(sec * 1000);
    const hh = d.getUTCHours();
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    if (hh === 9 && d.getUTCMinutes() <= 15) {
        return `${d.getUTCDate()}`;
    }
    const ampm = hh >= 12 ? "PM" : "AM";
    const h12 = hh % 12 || 12;
    return `${h12}:${mm} ${ampm}`;
}

function formatIstFull(sec) {
    const d = new Date(sec * 1000);
    const day = DAYS[d.getUTCDay()];
    const dd = d.getUTCDate();
    const mon = MONTHS[d.getUTCMonth()];
    const yy = String(d.getUTCFullYear()).slice(-2);
    const hh = d.getUTCHours();
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    const ampm = hh >= 12 ? "PM" : "AM";
    const h12 = hh % 12 || 12;
    return `${day} ${dd} ${mon} ${yy}  ${h12}:${mm} ${ampm}`;
}

function dateKeyFromEpoch(sec) {
    const d = new Date(sec * 1000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function dedupeSort(arr) {
    if (!Array.isArray(arr) || arr.length === 0) return [];
    const map = new Map();
    for (const p of arr) {
        const t = Number(p?.time);
        const v = Number(p?.value);
        if (!Number.isFinite(t) || !Number.isFinite(v)) continue;
        map.set(t, v);
    }
    return [...map.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([time, value]) => ({ time, value }));
}

function getThemePalette(theme) {
    if (theme === "light") {
        return {
            bg: "#ffffff",
            text: "#475569",
            grid: "rgba(15, 23, 42, 0.06)",
            border: "#e2e8f0",
            future: "#475569",
            crosshair: "#10b981",
            crosshairLabelBg: "#0f172a",
            divider: "rgba(16, 185, 129, 0.45)",
        };
    }
    if (theme === "ocean") {
        return {
            bg: "#071422",
            text: "#8fa6c2",
            grid: "rgba(148, 163, 184, 0.07)",
            border: "#162a42",
            future: "#cbd5e1",
            crosshair: "#10b981",
            crosshairLabelBg: "#0e7490",
            divider: "rgba(16, 185, 129, 0.45)",
        };
    }
    // Dark theme (default match to screenshot)
    return {
        bg: "#020503",
        text: "#9ca3af",
        grid: "rgba(34, 197, 94, 0.07)",
        border: "#15251b",
        future: "#d1d5db",
        crosshair: "#10b981",
        crosshairLabelBg: "#1f2937",
        divider: "rgba(16, 185, 129, 0.55)",
    };
}

export default function StraddleMultiChart({
    underlying = [],
    seriesMap = {},
    selectedStrikes = [],
    strikeColorMap = {},
    viewMode = "individual", // "individual" | "call_vs_put" | "combined"
    simpleMode = false,
    drawingMode = false,
    fitKey = "",
    height = 460,
}) {
    const { theme } = useTheme();
    const containerRef = useRef(null);
    const chartRef = useRef(null);
    const seriesRefs = useRef(new Map());
    const overlayCanvasRef = useRef(null);

    const [hoverInfo, setHoverInfo] = useState(null);
    const [showFuture, setShowFuture] = useState(true);
    const [hiddenKeys, setHiddenKeys] = useState(() => new Set());
    const [drawTool, setDrawTool] = useState("hline"); // "hline" | "trend"
    const [drawings, setDrawings] = useState([]);
    const [draftLine, setDraftLine] = useState(null);
    const [dayDividerX, setDayDividerX] = useState(null);
    const [chartWidth, setChartWidth] = useState(1000);

    const palette = useMemo(() => getThemePalette(theme), [theme]);

    // Build plotted line definitions based on viewMode
    const plottedLines = useMemo(() => {
        const lines = [];

        if (viewMode === "individual") {
            for (const s of selectedStrikes) {
                const key = `${s.strike}:${s.right}`;
                const pts = dedupeSort(seriesMap[key] || []);
                if (!pts.length) continue;
                lines.push({
                    key,
                    label: `${s.strike} ${s.right} Price`,
                    color: strikeColorMap[key] || (s.right === "CE" ? "#ef4444" : "#10b981"),
                    points: pts,
                    lineWidth: 2,
                });
            }
        } else if (viewMode === "call_vs_put") {
            const ceByTime = new Map();
            const peByTime = new Map();
            for (const s of selectedStrikes) {
                const key = `${s.strike}:${s.right}`;
                const pts = dedupeSort(seriesMap[key] || []);
                const target = s.right === "CE" ? ceByTime : peByTime;
                for (const p of pts) {
                    target.set(p.time, (target.get(p.time) || 0) + p.value);
                }
            }
            const cePts = [...ceByTime.entries()]
                .sort((a, b) => a[0] - b[0])
                .map(([time, value]) => ({ time, value: Number(value.toFixed(2)) }));
            const pePts = [...peByTime.entries()]
                .sort((a, b) => a[0] - b[0])
                .map(([time, value]) => ({ time, value: Number(value.toFixed(2)) }));
            if (cePts.length) {
                lines.push({
                    key: "TOTAL_CE",
                    label: "Total Call Premium (CE)",
                    color: "#ef4444",
                    points: cePts,
                    lineWidth: 2.2,
                });
            }
            if (pePts.length) {
                lines.push({
                    key: "TOTAL_PE",
                    label: "Total Put Premium (PE)",
                    color: "#10b981",
                    points: pePts,
                    lineWidth: 2.2,
                });
            }
        } else if (viewMode === "combined") {
            const timeSet = new Set();
            const perKey = selectedStrikes.map((s) => {
                const key = `${s.strike}:${s.right}`;
                const map = new Map();
                for (const p of dedupeSort(seriesMap[key] || [])) {
                    map.set(p.time, p.value);
                    timeSet.add(p.time);
                }
                return map;
            });
            const sortedTimes = [...timeSet].sort((a, b) => a - b);
            const lastKnown = perKey.map(() => null);
            const combinedPts = [];
            for (const t of sortedTimes) {
                let sum = 0;
                let hasAny = false;
                for (let i = 0; i < perKey.length; i++) {
                    const v = perKey[i].get(t);
                    if (v != null) lastKnown[i] = v;
                    if (lastKnown[i] != null) {
                        sum += lastKnown[i];
                        hasAny = true;
                    }
                }
                if (hasAny) {
                    combinedPts.push({ time: t, value: Number(sum.toFixed(2)) });
                }
            }
            if (combinedPts.length) {
                lines.push({
                    key: "COMBINED",
                    label:
                        selectedStrikes.length === 2 &&
                        selectedStrikes[0].strike === selectedStrikes[1].strike
                            ? `${selectedStrikes[0].strike} Straddle (CE + PE)`
                            : `Combined Premium (${selectedStrikes.length} legs)`,
                    color: "#10b981",
                    points: combinedPts,
                    lineWidth: 2.5,
                });
            }
        }

        return lines;
    }, [selectedStrikes, seriesMap, strikeColorMap, viewMode]);

    const futurePoints = useMemo(() => dedupeSort(underlying), [underlying]);

    // Find session boundary timestamp (e.g., transition between previous day and today)
    const sessionBreakTime = useMemo(() => {
        const ref = futurePoints.length > 0 ? futurePoints : plottedLines[0]?.points || [];
        let prevDay = null;
        let lastBreak = null;
        for (const p of ref) {
            const dk = dateKeyFromEpoch(p.time);
            if (prevDay && dk !== prevDay) {
                lastBreak = p.time;
            }
            prevDay = dk;
        }
        return lastBreak;
    }, [futurePoints, plottedLines]);

    // Reset legend hidden state when viewMode changes
    useEffect(() => {
        setHiddenKeys(new Set());
    }, [viewMode]);

    // Initialize chart once
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const chart = createChart(el, {
            width: el.clientWidth || 800,
            height,
            layout: {
                background: { color: palette.bg },
                textColor: palette.text,
                fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                fontSize: 11,
                attributionLogo: false,
            },
            grid: {
                vertLines: { color: simpleMode ? "transparent" : palette.grid },
                horzLines: { color: palette.grid },
            },
            leftPriceScale: {
                visible: true,
                borderColor: palette.border,
                scaleMargins: { top: 0.1, bottom: 0.12 },
            },
            rightPriceScale: {
                visible: true,
                borderColor: palette.border,
                scaleMargins: { top: 0.1, bottom: 0.12 },
            },
            timeScale: {
                borderColor: palette.border,
                timeVisible: true,
                secondsVisible: false,
                rightOffset: 6,
                tickMarkFormatter: (time) => formatIstAxisTick(Number(time)),
            },
            localization: {
                timeFormatter: (time) => formatIstFull(Number(time)),
            },
            crosshair: {
                mode: 1,
                vertLine: {
                    color: palette.crosshair,
                    width: 1,
                    style: LineStyle.Dashed,
                    labelBackgroundColor: palette.crosshairLabelBg,
                },
                horzLine: {
                    color: palette.crosshair,
                    width: 1,
                    style: LineStyle.Dashed,
                    labelBackgroundColor: palette.crosshairLabelBg,
                },
            },
        });

        chartRef.current = chart;

        const handleResize = () => {
            if (!containerRef.current || !chartRef.current) return;
            const w = containerRef.current.clientWidth || 800;
            setChartWidth(w);
            chartRef.current.applyOptions({
                width: w,
                height,
            });
        };
        setChartWidth(el.clientWidth || 800);

        const ro = new ResizeObserver(handleResize);
        ro.observe(el);

        chart.subscribeCrosshairMove((param) => {
            if (!param || !param.time || !param.seriesData || param.seriesData.size === 0) {
                setHoverInfo(null);
                return;
            }
            const items = [];
            for (const [key, entry] of seriesRefs.current.entries()) {
                const datum = param.seriesData.get(entry.series);
                if (datum && datum.value != null) {
                    items.push({
                        key,
                        label: entry.label,
                        color: entry.color,
                        value: Number(datum.value),
                    });
                }
            }
            setHoverInfo({
                time: Number(param.time),
                x: param.point?.x ?? 0,
                y: param.point?.y ?? 0,
                items,
            });
        });

        const seriesMapRef = seriesRefs.current;
        return () => {
            ro.disconnect();
            chart.remove();
            chartRef.current = null;
            seriesMapRef.clear();
        };
    }, [height]); // eslint-disable-line react-hooks/exhaustive-deps

    // Apply theme & simple mode updates without destroying chart
    useEffect(() => {
        const chart = chartRef.current;
        if (!chart) return;
        chart.applyOptions({
            layout: {
                background: { color: palette.bg },
                textColor: palette.text,
            },
            grid: {
                vertLines: { color: simpleMode ? "transparent" : palette.grid },
                horzLines: { color: simpleMode ? "rgba(148,163,184,0.04)" : palette.grid },
            },
            leftPriceScale: {
                visible: showFuture && !simpleMode && futurePoints.length > 0,
                borderColor: palette.border,
            },
            rightPriceScale: {
                borderColor: palette.border,
            },
            timeScale: {
                borderColor: palette.border,
            },
            crosshair: {
                vertLine: {
                    color: palette.crosshair,
                    labelBackgroundColor: palette.crosshairLabelBg,
                },
                horzLine: {
                    color: palette.crosshair,
                    labelBackgroundColor: palette.crosshairLabelBg,
                },
            },
        });
    }, [palette, simpleMode, showFuture, futurePoints.length]);

    const lastFitKeyRef = useRef("");

    // Sync data series cleanly
    useEffect(() => {
        const chart = chartRef.current;
        if (!chart) return;

        // Remove stale series
        for (const [, entry] of seriesRefs.current.entries()) {
            try {
                chart.removeSeries(entry.series);
            } catch {
                // ignore if already removed
            }
        }
        seriesRefs.current.clear();

        // Add Future / Underlying dashed line on LEFT axis
        if (showFuture && !simpleMode && futurePoints.length > 0) {
            const futureSeries = chart.addSeries(LineSeries, {
                priceScaleId: "left",
                color: palette.future,
                lineWidth: 1.5,
                lineStyle: LineStyle.Dotted,
                priceLineVisible: false,
                lastValueVisible: true,
                crosshairMarkerVisible: true,
                crosshairMarkerRadius: 3,
                title: "",
            });
            futureSeries.setData(futurePoints);
            seriesRefs.current.set("FUTURE", {
                series: futureSeries,
                label: "Future",
                color: palette.future,
            });
        }

        // Add option premium lines on RIGHT axis
        for (const line of plottedLines) {
            if (hiddenKeys.has(line.key)) continue;
            const s = chart.addSeries(LineSeries, {
                priceScaleId: "right",
                color: line.color,
                lineWidth: line.lineWidth,
                priceLineVisible: false,
                lastValueVisible: true,
                crosshairMarkerVisible: true,
                crosshairMarkerRadius: 4,
                title: "",
            });
            s.setData(line.points);
            seriesRefs.current.set(line.key, {
                series: s,
                label: line.label,
                color: line.color,
            });
        }

        const currentFitKey = `${fitKey}|${viewMode}|${showFuture}|${simpleMode}`;
        if (lastFitKeyRef.current !== currentFitKey && (futurePoints.length > 0 || plottedLines.length > 0)) {
            lastFitKeyRef.current = currentFitKey;
            try {
                chart.timeScale().fitContent();
            } catch {
                // ignore
            }
        }

        // Update session day-break vertical divider position
        const syncDivider = () => {
            if (!sessionBreakTime || !chartRef.current) {
                setDayDividerX(null);
                return;
            }
            const x = chartRef.current.timeScale().timeToCoordinate(sessionBreakTime);
            setDayDividerX(x != null && Number.isFinite(x) ? x : null);
        };

        const timer = setTimeout(syncDivider, 60);
        chart.timeScale().subscribeVisibleLogicalRangeChange(syncDivider);

        return () => {
            clearTimeout(timer);
            try {
                chart.timeScale().unsubscribeVisibleLogicalRangeChange(syncDivider);
            } catch {
                // ignore
            }
        };
    }, [plottedLines, futurePoints, palette.future, showFuture, simpleMode, hiddenKeys, sessionBreakTime, fitKey, viewMode]);

    // Interactive drawing overlay handlers
    const getRelativePos = (e) => {
        const rect = overlayCanvasRef.current?.getBoundingClientRect();
        if (!rect) return { x: 0, y: 0 };
        return {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top,
        };
    };

    const handleOverlayClick = (e) => {
        if (!drawingMode) return;
        const pos = getRelativePos(e);
        if (drawTool === "hline") {
            setDrawings((prev) => [...prev, { id: Date.now(), type: "hline", y: pos.y }]);
        } else {
            if (!draftLine) {
                setDraftLine({ x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y });
            } else {
                setDrawings((prev) => [
                    ...prev,
                    { id: Date.now(), type: "trend", x1: draftLine.x1, y1: draftLine.y1, x2: pos.x, y2: pos.y },
                ]);
                setDraftLine(null);
            }
        }
    };

    const handleOverlayMove = (e) => {
        if (!drawingMode || !draftLine) return;
        const pos = getRelativePos(e);
        setDraftLine((prev) => (prev ? { ...prev, x2: pos.x, y2: pos.y } : null));
    };

    const toggleSeriesKey = (key) => {
        setHiddenKeys((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };

    const hasAnyData = futurePoints.length > 0 || plottedLines.length > 0;

    return (
        <div className="relative flex flex-col w-full">
            {/* Inline Legend Bar matching screenshot top-left of chart canvas */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-[11px] border-b border-line/60 bg-surface/60">
                <div className="flex flex-wrap items-center gap-3">
                    {!simpleMode && futurePoints.length > 0 && (
                        <button
                            type="button"
                            onClick={() => setShowFuture((v) => !v)}
                            className={`inline-flex items-center gap-1.5 font-medium transition cursor-pointer ${
                                showFuture ? "text-fg" : "text-fg-subtle line-through opacity-50"
                            }`}
                        >
                            <span
                                className="inline-block w-2.5 h-2.5 rounded-full border-2"
                                style={{ borderColor: palette.future }}
                            />
                            <span>Future</span>
                            {hoverInfo?.items?.find((i) => i.key === "FUTURE") && (
                                <span className="font-mono tabular-nums text-fg-muted">
                                    {hoverInfo.items.find((i) => i.key === "FUTURE").value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                            )}
                        </button>
                    )}

                    {plottedLines.map((line) => {
                        const isHidden = hiddenKeys.has(line.key);
                        const hoverItem = hoverInfo?.items?.find((i) => i.key === line.key);
                        const latest = line.points.at(-1)?.value;
                        const shownVal = hoverItem ? hoverItem.value : latest;
                        return (
                            <button
                                key={line.key}
                                type="button"
                                onClick={() => toggleSeriesKey(line.key)}
                                className={`inline-flex items-center gap-1.5 font-semibold transition cursor-pointer ${
                                    isHidden ? "opacity-40 line-through" : ""
                                }`}
                                style={{ color: line.color }}
                            >
                                <span
                                    className="inline-block w-2.5 h-2.5 rounded-full"
                                    style={{ backgroundColor: line.color }}
                                />
                                <span>{line.label}</span>
                                {shownVal != null && (
                                    <span className="font-mono tabular-nums opacity-90">
                                        {shownVal.toFixed(2)}
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>

                {/* Drawing toolbar when Drawing tab is active */}
                {drawingMode && (
                    <div className="flex items-center gap-1.5 bg-surface-raised border border-line rounded-md px-2 py-0.5">
                        <button
                            type="button"
                            onClick={() => { setDrawTool("hline"); setDraftLine(null); }}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                                drawTool === "hline" ? "bg-emerald-500/20 text-emerald-500" : "text-fg-muted hover:text-fg"
                            }`}
                            title="Horizontal Line"
                        >
                            <FiMinus size={11} /> H-Line
                        </button>
                        <button
                            type="button"
                            onClick={() => { setDrawTool("trend"); setDraftLine(null); }}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                                drawTool === "trend" ? "bg-emerald-500/20 text-emerald-500" : "text-fg-muted hover:text-fg"
                            }`}
                            title="Trendline (click start & end)"
                        >
                            <FiTrendingUp size={11} /> Trend
                        </button>
                        <button
                            type="button"
                            onClick={() => setDrawings((prev) => prev.slice(0, -1))}
                            disabled={!drawings.length}
                            className="p-1 text-fg-muted hover:text-fg disabled:opacity-30 cursor-pointer"
                            title="Undo last drawing"
                        >
                            <FiCornerUpLeft size={12} />
                        </button>
                        <button
                            type="button"
                            onClick={() => { setDrawings([]); setDraftLine(null); }}
                            disabled={!drawings.length}
                            className="p-1 text-rose-500 hover:text-rose-400 disabled:opacity-30 cursor-pointer"
                            title="Clear drawings"
                        >
                            <FiTrash2 size={12} />
                        </button>
                    </div>
                )}
            </div>

            {/* Chart container + overlays */}
            <div className="relative w-full overflow-hidden" style={{ height }}>
                <div ref={containerRef} className="w-full h-full" />

                {/* Previous/Current session vertical dashed divider */}
                {dayDividerX != null && dayDividerX > 55 && dayDividerX < chartWidth - 55 && (
                    <div
                        className="pointer-events-none absolute top-0 bottom-6 w-px"
                        style={{
                            left: `${dayDividerX}px`,
                            borderLeft: `1px dashed ${palette.divider}`,
                        }}
                    />
                )}

                {/* Drawing SVG overlay */}
                {(drawingMode || drawings.length > 0) && (
                    <svg
                        ref={overlayCanvasRef}
                        onClick={handleOverlayClick}
                        onMouseMove={handleOverlayMove}
                        className={`absolute inset-0 w-full h-full ${drawingMode ? "cursor-crosshair pointer-events-auto" : "pointer-events-none"}`}
                    >
                        {drawings.map((d) =>
                            d.type === "hline" ? (
                                <line
                                    key={d.id}
                                    x1="0"
                                    x2="100%"
                                    y1={d.y}
                                    y2={d.y}
                                    stroke="#f59e0b"
                                    strokeWidth="1.5"
                                    strokeDasharray="5 4"
                                />
                            ) : (
                                <line
                                    key={d.id}
                                    x1={d.x1}
                                    y1={d.y1}
                                    x2={d.x2}
                                    y2={d.y2}
                                    stroke="#38bdf8"
                                    strokeWidth="1.8"
                                />
                            )
                        )}
                        {draftLine && (
                            <line
                                x1={draftLine.x1}
                                y1={draftLine.y1}
                                x2={draftLine.x2}
                                y2={draftLine.y2}
                                stroke="#38bdf8"
                                strokeWidth="1.5"
                                strokeDasharray="4 3"
                            />
                        )}
                    </svg>
                )}

                {/* Subtle empty overlay when no strikes or no ticks */}
                {!hasAnyData && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-surface/40">
                        <div className="rounded-lg border border-line bg-surface px-4 py-2.5 text-center shadow-sm">
                            <p className="text-xs font-semibold text-fg">No chart data for the selected strikes</p>
                            <p className="mt-0.5 text-[11px] text-fg-muted">
                                Add CE / PE strikes from the Settings panel or try another expiry/date.
                            </p>
                        </div>
                    </div>
                )}

                {/* Floating crosshair tooltip */}
                {hoverInfo && hoverInfo.items.length > 0 && (
                    <div
                        className="pointer-events-none absolute top-3 left-16 z-10 rounded-md border border-line bg-surface/95 px-2.5 py-1.5 text-[11px] shadow-md backdrop-blur-sm"
                    >
                        <div className="font-semibold text-fg-muted mb-1">{formatIstFull(hoverInfo.time)}</div>
                        <div className="space-y-0.5">
                            {hoverInfo.items.map((item) => (
                                <div key={item.key} className="flex items-center justify-between gap-4">
                                    <span className="inline-flex items-center gap-1.5" style={{ color: item.color }}>
                                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: item.color }} />
                                        {item.label}
                                    </span>
                                    <span className="font-mono font-bold tabular-nums text-fg">
                                        {item.value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
