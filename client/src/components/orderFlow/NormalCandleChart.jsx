// components/orderFlow/NormalCandleChart.jsx — Real TradingView-style normal candlestick chart
// powered by lightweight-charts v5, with optional AI-Chart glowing Big Trades bubbles overlay
// and a separate synchronized Delta histogram panel below the price chart.
import { useEffect, useMemo, useRef, useState } from "react";
import { createChart, CandlestickSeries } from "lightweight-charts";
import { useTheme } from "../../context/ThemeContext";
import { computeVolumeProfile, fmtCompact, fmtIstTime, fmtPriceVal, fmtSignedCompact } from "../../utils/footprintCalc";
import DeltaInfoTable from "./DeltaInfoTable";

const DRAWING_TOOLS = [
    { key: "pointer", label: "Cursor / Pan", icon: "↖" },
    { key: "trendline", label: "Trendline (2 clicks)", icon: "╱" },
    { key: "ray", label: "Ray (2 clicks)", icon: "↗" },
    { key: "hline", label: "Horizontal Line (1 click)", icon: "─" },
    { key: "measure", label: "Measure Pts / % (2 clicks)", icon: "↕" },
];

const IST_OFFSET_SEC = 19800; // lightweight-charts displays UTC ticks; shift intraday by +5:30 to show IST

function computeBigTradeMarkers(bars, bigTradeMult = 1.35, isSpot = false) {
    if (!bars.length) return [];
    let barVolSum = 0;
    let cellVolSum = 0;
    let cellCount = 0;
    let maxCellVol = 1;

    for (const b of bars) {
        barVolSum += Number(b.totalVol) || 0;
        for (const c of b.cells || []) {
            const tv = Number(c.totalVol) || 0;
            if (tv > maxCellVol) maxCellVol = tv;
            cellVolSum += tv;
            cellCount += 1;
        }
    }

    const avgBarVol = barVolSum / Math.max(1, bars.length);
    const avgCellVol = cellCount ? cellVolSum / cellCount : 1;
    const thresh = avgCellVol * Math.max(1.45, bigTradeMult * 1.15);
    const out = [];

    for (const b of bars) {
        if (!b.cells?.length) continue;
        const ranked = [...b.cells]
            .filter((c) => c.totalVol >= thresh)
            .sort((a, c2) => c2.totalVol - a.totalVol);
        if (!ranked.length && avgBarVol > 0 && b.totalVol >= avgBarVol * Math.max(1.22, bigTradeMult * 0.96)) {
            const top = [...b.cells].sort((a, c2) => c2.totalVol - a.totalVol)[0];
            if (top && top.totalVol > 0) ranked.push(top);
        }
        const picked = [];
        for (const c of ranked) {
            if (picked.length >= 2) break;
            if (picked.some((p) => Math.abs(p.price - c.price) <= Math.max(0.01, (b.high - b.low) * 0.28))) {
                continue;
            }
            const ratio = Math.min(1, c.totalVol / Math.max(1, maxCellVol));
            picked.push({
                id: `${b.time}-${c.price}`,
                time: b.time,
                price: c.price,
                vol: c.totalVol,
                isBuy: c.delta >= 0,
                ratio,
                size: Math.round((isSpot ? 20 : 22) + ratio * (isSpot ? 12 : 14)),
            });
        }
        out.push(...picked);
    }

    return out;
}

export default function NormalCandleChart({
    bars = [],
    showBigTrades = false,
    showDelta = false,
    showLiquidityWall = false,
    showPocProfile = true,
    showTools = false,
    liquidityWalls = [],
    bigTradeMult = 1.35,
    isDaily = false,
    isSpot = false,
    selectedIndex = -1,
    onSelectBar,
    deltaTitle = "Delta Indicator",
    chartHeight = 360,
    hasRealVolume = true,
}) {
    const { isDark } = useTheme();
    const wrapRef = useRef(null);
    const mainContainerRef = useRef(null);
    const mainChartRef = useRef(null);
    const candleSeriesRef = useRef(null);
    const fittedCountRef = useRef(0);
    const bubbleLayerRef = useRef(null);
    const barsRef = useRef(bars);
    const onSelectBarRef = useRef(onSelectBar);
    const [hoveredBar, setHoveredBar] = useState(null);
    const [bubbleNodes, setBubbleNodes] = useState([]);
    const [candleDeltaNodes, setCandleDeltaNodes] = useState([]);
    const [wallNodes, setWallNodes] = useState([]);
    const [deltaCols, setDeltaCols] = useState([]);
    const [profileOverlay, setProfileOverlay] = useState(null);
    const [activeTool, setActiveTool] = useState("pointer");
    const [drawings, setDrawings] = useState([]); // [{ id, type, p1: {time, price}, p2?: {time, price} }]
    const [pendingPt, setPendingPt] = useState(null);
    const [projectedDrawings, setProjectedDrawings] = useState([]);
    const [overlaySize, setOverlaySize] = useState({ w: 0, h: 0 });

    const activeToolRef = useRef(activeTool);
    const pendingPtRef = useRef(pendingPt);
    const drawingsRef = useRef(drawings);
    useEffect(() => {
        activeToolRef.current = activeTool;
    }, [activeTool]);
    useEffect(() => {
        pendingPtRef.current = pendingPt;
    }, [pendingPt]);
    useEffect(() => {
        drawingsRef.current = drawings;
    }, [drawings]);

    const wallsRef = useRef(liquidityWalls);
    useEffect(() => {
        wallsRef.current = liquidityWalls;
    }, [liquidityWalls]);

    const timeShift = isDaily ? 0 : IST_OFFSET_SEC;

    useEffect(() => {
        barsRef.current = bars;
    }, [bars]);

    useEffect(() => {
        onSelectBarRef.current = onSelectBar;
    }, [onSelectBar]);

    const chartBars = useMemo(
        () =>
            bars.map((b, idx) => ({
                ...b,
                idx,
                chartTime: b.time + timeShift,
            })),
        [bars, timeShift]
    );

    const chartBarsByTime = useMemo(() => {
        const m = new Map();
        for (const b of chartBars) m.set(b.chartTime, b);
        return m;
    }, [chartBars]);

    const bigTradeMarkers = useMemo(
        () => (showBigTrades ? computeBigTradeMarkers(bars, bigTradeMult, isSpot) : []),
        [bars, showBigTrades, bigTradeMult, isSpot]
    );

    const markersRef = useRef(bigTradeMarkers);
    useEffect(() => {
        markersRef.current = bigTradeMarkers;
    }, [bigTradeMarkers]);

    const projectOverlays = useMemo(() => {
        return () => {
            const chart = mainChartRef.current;
            const series = candleSeriesRef.current;
            const layer = bubbleLayerRef.current;
            if (!chart || !series || !layer) {
                setBubbleNodes([]);
                setCandleDeltaNodes([]);
                setWallNodes([]);
                setDeltaCols([]);
                setProfileOverlay(null);
                setProjectedDrawings([]);
                return;
            }
            const rect = layer.getBoundingClientRect();
            const width = rect.width;
            const height = rect.height;
            if (width <= 0 || height <= 0) return;
            setOverlaySize((prev) =>
                prev.w === Math.round(width) && prev.h === Math.round(height)
                    ? prev
                    : { w: Math.round(width), h: Math.round(height) }
            );

            const ts = chart.timeScale();
            const rightAxisGuard = Math.max(60, width - (showPocProfile ? 132 : 66));

            // Project user drawing tools onto live SVG layer
            if (drawingsRef.current.length > 0 || pendingPtRef.current) {
                const proj = [];
                for (const d of drawingsRef.current) {
                    const y1 = series.priceToCoordinate(d.p1.price);
                    if (d.type === "hline") {
                        if (y1 != null) proj.push({ id: d.id, type: "hline", y1, price: d.p1.price });
                        continue;
                    }
                    const x1 = ts.timeToCoordinate(d.p1.time);
                    const x2 = d.p2 ? ts.timeToCoordinate(d.p2.time) : null;
                    const y2 = d.p2 ? series.priceToCoordinate(d.p2.price) : null;
                    if (x1 == null || y1 == null || x2 == null || y2 == null) continue;
                    if (d.type === "ray") {
                        const dx = x2 - x1;
                        const dy = y2 - y1;
                        let ex = width - 66;
                        let ey = y2;
                        if (Math.abs(dx) > 0.5) {
                            const targetX = dx > 0 ? width - 66 : 0;
                            ey = y1 + ((targetX - x1) * dy) / dx;
                            ex = targetX;
                        }
                        proj.push({ id: d.id, type: "ray", x1, y1, x2: ex, y2: ey });
                    } else if (d.type === "measure") {
                        const diff = d.p2.price - d.p1.price;
                        const pct = d.p1.price ? (diff / d.p1.price) * 100 : 0;
                        proj.push({ id: d.id, type: "measure", x1, y1, x2, y2, diff, pct });
                    } else {
                        proj.push({ id: d.id, type: "trendline", x1, y1, x2, y2 });
                    }
                }
                if (pendingPtRef.current) {
                    const px = ts.timeToCoordinate(pendingPtRef.current.time);
                    const py = series.priceToCoordinate(pendingPtRef.current.price);
                    if (px != null && py != null) {
                        proj.push({ id: "pending", type: "pending", x1: px, y1: py });
                    }
                }
                setProjectedDrawings(proj);
            } else {
                setProjectedDrawings([]);
            }

            // Session Volume Profile + dPOC / VAH / VAL / HI projected onto visible range
            if (showPocProfile && barsRef.current.length > 0) {
                const visBars = [];
                for (const b of barsRef.current) {
                    const x = ts.timeToCoordinate(b.time + timeShift);
                    if (x != null && x >= -10 && x <= width - 60) visBars.push(b);
                }
                const sourceBars = visBars.length >= 3 ? visBars : barsRef.current.slice(-48);
                const prof = computeVolumeProfile(sourceBars, 34);
                const yOf = (p) => series.priceToCoordinate(p);
                const yHi = yOf(prof.sessionHigh);
                const yVah = yOf(prof.vahPrice);
                const yVal = yOf(prof.valPrice);
                const yPoc = yOf(prof.pocPrice);
                const bins = [];
                for (const bin of prof.bins) {
                    const y = yOf(bin.price);
                    if (y == null || y < 0 || y > height - 22) continue;
                    bins.push({ ...bin, y });
                }
                const rowH = bins.length >= 2
                    ? Math.max(3, Math.min(10, Math.abs(bins[1].y - bins[0].y) * 0.78))
                    : 5;
                setProfileOverlay({
                    pocPrice: prof.pocPrice,
                    vahPrice: prof.vahPrice,
                    valPrice: prof.valPrice,
                    sessionHigh: prof.sessionHigh,
                    maxBin: prof.maxBin,
                    yHi,
                    yVah,
                    yVal,
                    yPoc,
                    bins,
                    rowH,
                });
            } else {
                setProfileOverlay(null);
            }

            // Liquidity Walls projected horizontally at exact price coordinates
            if (showLiquidityWall && Array.isArray(wallsRef.current) && wallsRef.current.length > 0) {
                const walls = [];
                for (const w of wallsRef.current) {
                    const y = series.priceToCoordinate(Number(w.price));
                    if (y == null || y < 8 || y > height - 24) continue;
                    walls.push({ ...w, y });
                }
                setWallNodes(walls);
            } else {
                setWallNodes([]);
            }

            if (showBigTrades) {
                const candidates = [];
                for (const m of markersRef.current) {
                    const x = ts.timeToCoordinate(m.time + timeShift);
                    const y = series.priceToCoordinate(m.price);
                    if (x == null || y == null) continue;
                    if (x < -20 || x > rightAxisGuard || y < -20 || y > height + 20) continue;
                    candidates.push({ ...m, x, y });
                }
                candidates.sort((a, b) => b.vol - a.vol);
                const next = [];
                for (const c of candidates) {
                    const minSep = Math.max(22, c.size * 0.95);
                    if (next.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < minSep)) continue;
                    next.push(c);
                }
                next.sort((a, b) => a.time - b.time);
                setBubbleNodes(next);
            } else {
                setBubbleNodes([]);
            }

            if (showDelta) {
                const rawDeltas = [];
                const list = barsRef.current;
                for (let i = 0; i < list.length; i++) {
                    const b = list[i];
                    const x = ts.timeToCoordinate(b.time + timeShift);
                    const yHigh = series.priceToCoordinate(b.high);
                    if (x == null || yHigh == null) continue;
                    if (x < 18 || x > rightAxisGuard) continue;
                    rawDeltas.push({
                        idx: i,
                        time: b.time,
                        delta: b.delta,
                        x,
                        y: Math.max(36, Math.min(height - 34, yHigh - 12)),
                    });
                }
                // De-cluster overlapping pills when zoomed out (always keep rightmost/latest bar)
                const placed = [];
                for (let i = rawDeltas.length - 1; i >= 0; i--) {
                    const d = rawDeltas[i];
                    if (placed.some((p) => Math.abs(p.x - d.x) < 40)) continue;
                    placed.push(d);
                }
                placed.sort((a, b) => a.x - b.x);
                setCandleDeltaNodes(placed);

                // Project pixel-aligned DeltaInfoTable columns directly beneath each visible candle
                const colWidth = 66;
                const dPlaced = [];
                const leftLabelGuard = 82 + colWidth / 2;
                const rightTableGuard = Math.max(leftLabelGuard + 10, width - colWidth / 2 - 2);
                for (let i = list.length - 1; i >= 0; i--) {
                    const b = list[i];
                    const x = ts.timeToCoordinate(b.time + timeShift);
                    if (x == null || x < leftLabelGuard || x > rightTableGuard) continue;
                    if (dPlaced.some((p) => Math.abs(p.x - x) < colWidth - 2)) continue;
                    dPlaced.push({ idx: i, x, width: colWidth });
                }
                dPlaced.sort((a, b) => a.x - b.x);
                setDeltaCols(dPlaced);
            } else {
                setCandleDeltaNodes([]);
                setDeltaCols([]);
            }
        };
    }, [showBigTrades, showDelta, showLiquidityWall, showPocProfile, timeShift]);

    const projectOverlaysRef = useRef(projectOverlays);
    useEffect(() => {
        projectOverlaysRef.current = projectOverlays;
    }, [projectOverlays]);

    const chartHeightRef = useRef(chartHeight);
    useEffect(() => {
        chartHeightRef.current = chartHeight;
    }, [chartHeight]);

    // Initialize main lightweight-charts candlestick chart
    useEffect(() => {
        const el = mainContainerRef.current;
        if (!el) return undefined;

        const chart = createChart(el, {
            width: Math.max(200, el.clientWidth),
            height: chartHeightRef.current,
            layout: {
                background: { color: isDark ? "#0d1624" : "#ffffff" },
                textColor: isDark ? "#94a3b8" : "#475569",
                fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
                fontSize: 11,
            },
            grid: {
                vertLines: { color: isDark ? "rgba(148,163,184,0.08)" : "rgba(15,23,42,0.06)" },
                horzLines: { color: isDark ? "rgba(148,163,184,0.08)" : "rgba(15,23,42,0.06)" },
            },
            crosshair: {
                vertLine: {
                    color: isDark ? "rgba(148,163,184,0.38)" : "rgba(71,85,105,0.35)",
                    labelBackgroundColor: isDark ? "#1e293b" : "#0f172a",
                },
                horzLine: {
                    color: isDark ? "rgba(148,163,184,0.38)" : "rgba(71,85,105,0.35)",
                    labelBackgroundColor: isDark ? "#1e293b" : "#0f172a",
                },
            },
            rightPriceScale: {
                borderColor: isDark ? "rgba(148,163,184,0.16)" : "#e2e8f0",
                scaleMargins: { top: 0.16, bottom: 0.1 },
            },
            localization: {
                timeFormatter: (time) => {
                    const sec = typeof time === "number" ? time : Number(time);
                    if (!Number.isFinite(sec)) return "";
                    const d = new Date(sec * 1000);
                    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
                    const dd = String(d.getUTCDate()).padStart(2, "0");
                    if (isDaily) return `${dd} ${mon} ${d.getUTCFullYear()}`;
                    const hh = String(d.getUTCHours()).padStart(2, "0");
                    const mm = String(d.getUTCMinutes()).padStart(2, "0");
                    return `${dd} ${mon} ${hh}:${mm}`;
                },
            },
            timeScale: {
                timeVisible: !isDaily,
                secondsVisible: false,
                borderColor: isDark ? "rgba(148,163,184,0.16)" : "#e2e8f0",
                rightOffset: 4,
                minBarSpacing: 3,
                tickMarkFormatter: (time, tickMarkType) => {
                    const sec = typeof time === "number" ? time : Number(time);
                    if (!Number.isFinite(sec)) return "";
                    const d = new Date(sec * 1000);
                    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
                    const dd = String(d.getUTCDate()).padStart(2, "0");
                    if (isDaily || tickMarkType <= 2) return `${dd} ${mon}`;
                    const hh = String(d.getUTCHours()).padStart(2, "0");
                    const mm = String(d.getUTCMinutes()).padStart(2, "0");
                    return `${hh}:${mm}`;
                },
            },
            handleScroll: true,
            handleScale: true,
        });

        const series = chart.addSeries(CandlestickSeries, {
            upColor: "#10b981",
            downColor: "#f43f5e",
            borderUpColor: "#10b981",
            borderDownColor: "#f43f5e",
            wickUpColor: "#10b981",
            wickDownColor: "#f43f5e",
            priceFormat: {
                type: "price",
                precision: isSpot ? 1 : 2,
                minMove: isSpot ? 0.1 : 0.05,
            },
        });

        mainChartRef.current = chart;
        candleSeriesRef.current = series;
        fittedCountRef.current = 0;

        const handleCrosshair = (param) => {
            if (!param?.time) {
                setHoveredBar(null);
                return;
            }
            const t = typeof param.time === "number" ? param.time : Number(param.time);
            const match = barsRef.current.find((b) => b.time + (isDaily ? 0 : IST_OFFSET_SEC) === t);
            setHoveredBar(match || null);
        };

        const handleClick = (param) => {
            if (!param?.time || !param?.point) return;
            const t = typeof param.time === "number" ? param.time : Number(param.time);
            const tool = activeToolRef.current;
            if (tool !== "pointer") {
                const price = series.coordinateToPrice(param.point.y);
                if (price != null && Number.isFinite(price)) {
                    const pt = { time: t, price };
                    if (tool === "hline") {
                        setDrawings((prev) => [...prev, { id: `h-${Date.now()}`, type: "hline", p1: pt }]);
                        setPendingPt(null);
                    } else if (!pendingPtRef.current) {
                        setPendingPt(pt);
                    } else {
                        const first = pendingPtRef.current;
                        setDrawings((prev) => [
                            ...prev,
                            { id: `${tool}-${Date.now()}`, type: tool, p1: first, p2: pt },
                        ]);
                        setPendingPt(null);
                    }
                    requestAnimationFrame(() => projectOverlaysRef.current());
                }
                return;
            }
            if (!onSelectBarRef.current) return;
            const idx = barsRef.current.findIndex((b) => b.time + (isDaily ? 0 : IST_OFFSET_SEC) === t);
            if (idx >= 0) onSelectBarRef.current(idx);
        };

        const handleRangeChange = () => {
            requestAnimationFrame(() => projectOverlaysRef.current());
        };

        chart.subscribeCrosshairMove(handleCrosshair);
        chart.subscribeClick(handleClick);
        chart.timeScale().subscribeVisibleLogicalRangeChange(handleRangeChange);

        const ro = new ResizeObserver((entries) => {
            const w = Math.floor(entries[0]?.contentRect?.width || el.clientWidth);
            if (w > 0) {
                chart.applyOptions({ width: w, height: chartHeightRef.current });
                requestAnimationFrame(() => projectOverlaysRef.current());
            }
        });
        ro.observe(el);

        return () => {
            ro.disconnect();
            chart.unsubscribeCrosshairMove(handleCrosshair);
            chart.unsubscribeClick(handleClick);
            chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRangeChange);
            chart.remove();
            mainChartRef.current = null;
            candleSeriesRef.current = null;
        };
    }, [isDark, isDaily, isSpot]);

    // Resize smoothly when entering/exiting fullscreen without recreating chart or clearing bars
    useEffect(() => {
        const chart = mainChartRef.current;
        const el = mainContainerRef.current;
        if (!chart || !el) return;
        const w = Math.floor(el.clientWidth);
        if (w > 0) {
            chart.applyOptions({ width: w, height: chartHeight });
            requestAnimationFrame(() => projectOverlaysRef.current());
        }
    }, [chartHeight]);

    // Give the right-edge Volume Profile clean breathing room from the latest candle
    useEffect(() => {
        const chart = mainChartRef.current;
        if (!chart) return;
        chart.timeScale().applyOptions({ rightOffset: showPocProfile ? 12 : 4 });
        requestAnimationFrame(() => projectOverlaysRef.current());
    }, [showPocProfile]);

    // Push candlestick data updates cleanly
    useEffect(() => {
        const chart = mainChartRef.current;
        const series = candleSeriesRef.current;
        if (!chart || !series) return;

        if (!chartBars.length) {
            series.setData([]);
            setBubbleNodes([]);
            setCandleDeltaNodes([]);
            return;
        }

        const data = chartBars.map((b) => ({
            time: b.chartTime,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
        }));
        series.setData(data);

        // Fit the recent ~45 candles nicely on initial load or major timeframe/symbol change
        if (fittedCountRef.current === 0 || Math.abs(chartBars.length - fittedCountRef.current) > 10) {
            if (chartBars.length > 48) {
                chart.timeScale().setVisibleLogicalRange({
                    from: chartBars.length - 48,
                    to: chartBars.length + 3,
                });
            } else {
                chart.timeScale().fitContent();
            }
        }
        fittedCountRef.current = chartBars.length;

        requestAnimationFrame(() => projectOverlaysRef.current());
    }, [chartBars, isDark, showBigTrades, showDelta, showLiquidityWall, showPocProfile, liquidityWalls, drawings, pendingPt]);

    // Keep hoveredBar mapped neatly when data refreshes
    const displayBar = useMemo(() => {
        if (hoveredBar) {
            return chartBarsByTime.get(hoveredBar.time + timeShift) || hoveredBar;
        }
        if (selectedIndex >= 0 && selectedIndex < bars.length) return bars[selectedIndex];
        return bars.length ? bars[bars.length - 1] : null;
    }, [hoveredBar, chartBarsByTime, timeShift, selectedIndex, bars]);

    if (!bars.length) {
        return (
            <div
                style={{ height: `${chartHeight}px` }}
                className="flex items-center justify-center rounded-xl border border-line bg-surface-muted/40 text-xs text-fg-muted"
            >
                No candle data available for this selection.
            </div>
        );
    }

    return (
        <div ref={wrapRef} className="flex w-full min-w-0 flex-1 flex-col gap-2.5">
            {/* MAIN NORMAL CANDLESTICK CHART (lightweight-charts) */}
            <div className="relative w-full min-w-0 overflow-hidden rounded-xl border border-line bg-surface">
                {/* Clean floating OHLC legend */}
                {displayBar && (
                    <div className="pointer-events-none absolute left-2.5 top-2 z-20 flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-line/70 bg-surface/85 px-2 py-1 font-mono text-micro tabular-nums backdrop-blur-sm shadow-xs">
                        <span className="font-bold text-fg-muted">{fmtIstTime(displayBar.time, isDaily)}</span>
                        <span>
                            <span className="text-fg-subtle">O </span>
                            <span className={displayBar.close >= displayBar.open ? "text-up" : "text-down"}>
                                {fmtPriceVal(displayBar.open, isSpot)}
                            </span>
                        </span>
                        <span>
                            <span className="text-fg-subtle">H </span>
                            <span className={displayBar.close >= displayBar.open ? "text-up" : "text-down"}>
                                {fmtPriceVal(displayBar.high, isSpot)}
                            </span>
                        </span>
                        <span>
                            <span className="text-fg-subtle">L </span>
                            <span className={displayBar.close >= displayBar.open ? "text-up" : "text-down"}>
                                {fmtPriceVal(displayBar.low, isSpot)}
                            </span>
                        </span>
                        <span>
                            <span className="text-fg-subtle">C </span>
                            <span className={`font-bold ${displayBar.close >= displayBar.open ? "text-up" : "text-down"}`}>
                                {fmtPriceVal(displayBar.close, isSpot)}
                            </span>
                        </span>
                        {displayBar.totalVol > 0 && (
                            <span className="text-fg-muted">Vol {fmtCompact(displayBar.totalVol)}</span>
                        )}
                    </div>
                )}

                <div ref={mainContainerRef} style={{ height: `${chartHeight}px` }} className="w-full" />

                {/* Floating Drawing Tools Palette (shown only when Tools toggle is ON) */}
                {showTools && (
                    <div className="pointer-events-auto absolute left-2 top-11 z-30 flex flex-col gap-1 rounded-xl border border-line bg-surface/95 p-1 shadow-lg backdrop-blur-md">
                        {DRAWING_TOOLS.map((tool) => {
                            const active = activeTool === tool.key;
                            return (
                                <button
                                    key={tool.key}
                                    type="button"
                                    title={tool.label}
                                    aria-label={tool.label}
                                    aria-pressed={active}
                                    onClick={() => {
                                        setActiveTool(tool.key);
                                        setPendingPt(null);
                                    }}
                                    className={`flex h-7 w-7 items-center justify-center rounded-lg font-mono text-xs font-bold transition cursor-pointer ${
                                        active
                                            ? "bg-brand text-white shadow-xs"
                                            : "text-fg-muted hover:bg-surface-hover hover:text-fg"
                                    }`}
                                >
                                    {tool.icon}
                                </button>
                            );
                        })}
                        <div className="my-0.5 h-px bg-line" />
                        <button
                            type="button"
                            title="Undo last drawing"
                            aria-label="Undo last drawing"
                            disabled={!drawings.length && !pendingPt}
                            onClick={() => {
                                if (pendingPt) setPendingPt(null);
                                else setDrawings((prev) => prev.slice(0, -1));
                            }}
                            className="flex h-7 w-7 items-center justify-center rounded-lg font-mono text-xs font-bold text-fg-muted transition hover:bg-surface-hover hover:text-fg disabled:opacity-35 cursor-pointer"
                        >
                            ↶
                        </button>
                        <button
                            type="button"
                            title="Clear all drawings"
                            aria-label="Clear all drawings"
                            disabled={!drawings.length && !pendingPt}
                            onClick={() => {
                                setPendingPt(null);
                                setDrawings([]);
                            }}
                            className="flex h-7 w-7 items-center justify-center rounded-lg font-mono text-xs font-bold text-rose-500 transition hover:bg-rose-500/15 disabled:opacity-35 cursor-pointer"
                        >
                            ✕
                        </button>
                    </div>
                )}

                {showTools && activeTool !== "pointer" && (
                    <div className="pointer-events-none absolute left-12 top-11 z-20 rounded-md border border-brand-border bg-brand-soft/90 px-2 py-0.5 text-[10px] font-bold text-brand-text backdrop-blur-sm">
                        {activeTool === "hline"
                            ? "Click chart to place horizontal line"
                            : pendingPt
                              ? "Click 2nd point to complete"
                              : `Click 1st point (${activeTool})`}
                    </div>
                )}

                {/* Always-mounted overlay projection layer (drawings + POC + Liquidity Walls + Big Trades + Delta) */}
                <div ref={bubbleLayerRef} className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
                        {/* Projected User Drawings SVG Layer */}
                        {projectedDrawings.length > 0 && overlaySize.w > 0 && (
                            <svg
                                width={overlaySize.w}
                                height={overlaySize.h}
                                className="absolute inset-0 z-[18]"
                            >
                                {projectedDrawings.map((d) => {
                                    if (d.type === "pending") {
                                        return <circle key={d.id} cx={d.x1} cy={d.y1} r={4} fill="#38bdf8" stroke="#fff" strokeWidth={1.5} />;
                                    }
                                    if (d.type === "hline") {
                                        return (
                                            <g key={d.id}>
                                                <line
                                                    x1={0}
                                                    y1={d.y1}
                                                    x2={Math.max(0, overlaySize.w - 66)}
                                                    y2={d.y1}
                                                    stroke="#38bdf8"
                                                    strokeWidth={1.5}
                                                    strokeDasharray="5 4"
                                                />
                                                <rect
                                                    x={Math.max(0, overlaySize.w - 118)}
                                                    y={d.y1 - 9}
                                                    width={50}
                                                    height={16}
                                                    rx={3}
                                                    fill="#0284c7"
                                                />
                                                <text
                                                    x={Math.max(0, overlaySize.w - 93)}
                                                    y={d.y1 + 2}
                                                    textAnchor="middle"
                                                    fill="#ffffff"
                                                    fontSize="9"
                                                    fontWeight="700"
                                                    fontFamily="monospace"
                                                >
                                                    {fmtPriceVal(d.price, isSpot)}
                                                </text>
                                            </g>
                                        );
                                    }
                                    if (d.type === "measure") {
                                        const isUp = d.diff >= 0;
                                        const col = isUp ? "#10b981" : "#f43f5e";
                                        const rx = Math.min(d.x1, d.x2);
                                        const ry = Math.min(d.y1, d.y2);
                                        const rw = Math.max(2, Math.abs(d.x2 - d.x1));
                                        const rh = Math.max(2, Math.abs(d.y2 - d.y1));
                                        return (
                                            <g key={d.id}>
                                                <rect x={rx} y={ry} width={rw} height={rh} fill={col} fillOpacity={0.14} stroke={col} strokeWidth={1.2} strokeDasharray="3 2" />
                                                <text
                                                    x={rx + rw / 2}
                                                    y={Math.max(14, ry - 4)}
                                                    textAnchor="middle"
                                                    fill={col}
                                                    fontSize="10"
                                                    fontWeight="700"
                                                    fontFamily="monospace"
                                                >
                                                    {d.diff >= 0 ? "+" : ""}
                                                    {d.diff.toFixed(isSpot ? 1 : 2)} ({d.pct >= 0 ? "+" : ""}
                                                    {d.pct.toFixed(2)}%)
                                                </text>
                                            </g>
                                        );
                                    }
                                    return (
                                        <g key={d.id}>
                                            <line x1={d.x1} y1={d.y1} x2={d.x2} y2={d.y2} stroke="#f59e0b" strokeWidth={1.8} />
                                            <circle cx={d.x1} cy={d.y1} r={3} fill="#f59e0b" />
                                            {d.type === "trendline" && <circle cx={d.x2} cy={d.y2} r={3} fill="#f59e0b" />}
                                        </g>
                                    );
                                })}
                            </svg>
                        )}
                        {/* VolumeLens-style right-edge Volume Profile + dPOC / VAH / VAL / HI */}
                        {showPocProfile && profileOverlay && (
                            <div className="pointer-events-none absolute inset-y-0 left-0 right-[68px] overflow-hidden">
                                {profileOverlay.yHi != null && profileOverlay.yHi >= 8 && profileOverlay.yHi <= chartHeight - 24 && (
                                    <div
                                        style={{ top: `${profileOverlay.yHi}px` }}
                                        className="absolute inset-x-0 border-t border-dotted border-slate-400/50"
                                    >
                                        <span className="absolute right-[70px] -top-3.5 rounded bg-surface/85 px-1 font-mono text-[9px] font-semibold text-fg-muted whitespace-nowrap">
                                            HI {fmtPriceVal(profileOverlay.sessionHigh, isSpot)}
                                        </span>
                                    </div>
                                )}
                                {profileOverlay.yVah != null && profileOverlay.yVah >= 8 && profileOverlay.yVah <= chartHeight - 24 && (
                                    <div
                                        style={{ top: `${profileOverlay.yVah}px` }}
                                        className="absolute inset-x-0 border-t border-dotted border-amber-500/45"
                                    >
                                        <span className="absolute right-[70px] -top-3.5 rounded bg-surface/85 px-1 font-mono text-[9px] font-semibold text-amber-500/90 whitespace-nowrap">
                                            VAH {fmtPriceVal(profileOverlay.vahPrice, isSpot)}
                                        </span>
                                    </div>
                                )}
                                {profileOverlay.yVal != null && profileOverlay.yVal >= 8 && profileOverlay.yVal <= chartHeight - 24 && (
                                    <div
                                        style={{ top: `${profileOverlay.yVal}px` }}
                                        className="absolute inset-x-0 border-t border-dotted border-amber-500/45"
                                    >
                                        <span className="absolute right-[70px] top-0.5 rounded bg-surface/85 px-1 font-mono text-[9px] font-semibold text-amber-500/90 whitespace-nowrap">
                                            VAL {fmtPriceVal(profileOverlay.valPrice, isSpot)}
                                        </span>
                                    </div>
                                )}
                                {profileOverlay.yPoc != null && profileOverlay.yPoc >= 8 && profileOverlay.yPoc <= chartHeight - 24 && (
                                    <div
                                        style={{ top: `${profileOverlay.yPoc}px` }}
                                        className="absolute inset-x-0 border-t border-dashed border-amber-400"
                                    >
                                        <span className="absolute right-[70px] -top-4 rounded border border-amber-400/60 bg-amber-500/20 px-1.5 py-[1px] font-mono text-[9px] font-bold text-amber-600 dark:text-amber-300 whitespace-nowrap shadow-xs">
                                            dPOC {fmtPriceVal(profileOverlay.pocPrice, isSpot)}
                                        </span>
                                    </div>
                                )}
                                {profileOverlay.bins.map((bin, bi) => {
                                    const totalW = Math.max(2, (bin.total / Math.max(1, profileOverlay.maxBin)) * 64);
                                    const buyShare = bin.total > 0 ? bin.buy / bin.total : 0.5;
                                    const buyW = totalW * buyShare;
                                    const sellW = totalW - buyW;
                                    return (
                                        <div
                                            key={`vp-${bi}`}
                                            style={{
                                                top: `${bin.y}px`,
                                                height: `${profileOverlay.rowH}px`,
                                                width: `${totalW}px`,
                                            }}
                                            className={`absolute right-0 -translate-y-1/2 flex overflow-hidden rounded-l-[1px] ${
                                                bin.isPoc ? "ring-1 ring-amber-400" : ""
                                            }`}
                                        >
                                            <div style={{ width: `${sellW}px` }} className="h-full bg-rose-500/75" />
                                            <div style={{ width: `${buyW}px` }} className="h-full bg-emerald-500/80" />
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                        {showLiquidityWall &&
                            wallNodes.map((w) => {
                                const isRes = w.side === "resistance";
                                const bandH = Math.round(10 + Math.min(1, w.strength || 0.5) * 14);
                                return (
                                    <div
                                        key={`lw-${w.side}-${w.price}`}
                                        style={{ top: `${w.y}px`, height: `${bandH}px` }}
                                        className={`absolute left-0 right-[68px] -translate-y-1/2 flex items-center justify-end pr-2 border-y ${
                                            isRes
                                                ? "border-rose-500/45 bg-rose-500/14"
                                                : "border-emerald-500/45 bg-emerald-500/14"
                                        }`}
                                    >
                                        <span
                                            className={`rounded px-1.5 py-[1px] font-mono text-[9px] font-bold leading-none whitespace-nowrap shadow-xs ${
                                                isRes
                                                    ? "bg-rose-600/85 text-white"
                                                    : "bg-emerald-600/85 text-white"
                                            }`}
                                        >
                                            {w.label}
                                        </span>
                                    </div>
                                );
                            })}
                        {showDelta &&
                            candleDeltaNodes.map((dn) => {
                                const isPos = dn.delta >= 0;
                                return (
                                    <span
                                        key={`cd-${dn.time}`}
                                        style={{ left: `${dn.x}px`, top: `${dn.y}px` }}
                                        className={`absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded border px-1 py-[1px] font-mono text-[9px] font-bold tabular-nums leading-none whitespace-nowrap backdrop-blur-sm shadow-xs ${
                                            isPos
                                                ? "border-emerald-500/60 bg-surface/90 text-emerald-600 dark:text-emerald-300"
                                                : "border-rose-500/60 bg-surface/90 text-rose-600 dark:text-rose-300"
                                        }`}
                                    >
                                        {fmtSignedCompact(dn.delta)}
                                    </span>
                                );
                            })}
                        {showBigTrades &&
                            bubbleNodes.map((bub) => {
                            const bgColor = bub.isBuy ? "#00c853" : "#ff1744";
                            const label = fmtCompact(bub.vol);
                            return (
                                <div
                                    key={bub.id}
                                    style={{ left: `${bub.x}px`, top: `${bub.y}px` }}
                                    className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center"
                                    title={`Big ${bub.isBuy ? "BUY" : "SELL"} · ₹${fmtPriceVal(bub.price, isSpot)} · Qty ${label}`}
                                >
                                    {bub.ratio >= 0.7 && (
                                        <span
                                            style={{
                                                width: `${bub.size + 14}px`,
                                                height: `${bub.size + 14}px`,
                                                backgroundColor: bub.isBuy
                                                    ? "rgba(0, 200, 83, 0.16)"
                                                    : "rgba(255, 23, 68, 0.16)",
                                            }}
                                            className="absolute rounded-full"
                                        />
                                    )}
                                    {bub.ratio >= 0.35 && (
                                        <span
                                            style={{
                                                width: `${bub.size + 7}px`,
                                                height: `${bub.size + 7}px`,
                                                backgroundColor: bub.isBuy
                                                    ? "rgba(0, 200, 83, 0.28)"
                                                    : "rgba(255, 23, 68, 0.28)",
                                                border: "1px solid rgba(255,255,255,0.28)",
                                            }}
                                            className="absolute rounded-full"
                                        />
                                    )}
                                    <span
                                        style={{
                                            width: `${bub.size}px`,
                                            height: `${bub.size}px`,
                                            backgroundColor: bgColor,
                                            boxShadow: `0 0 10px ${bgColor}`,
                                        }}
                                        className="relative flex items-center justify-center rounded-full border border-white/60 font-mono text-[8.5px] font-extrabold leading-none text-white tabular-nums whitespace-nowrap"
                                    >
                                        {label}
                                    </span>
                                </div>
                            );
                        })}
                    </div>
            </div>

            {/* SEPARATE VOLUMELENS-STYLE PER-CANDLE DELTA TABLE (pixel-aligned under each candle) */}
            {showDelta && (
                <DeltaInfoTable
                    bars={bars}
                    activeIdx={hoveredBar ? bars.findIndex((b) => b.time === hoveredBar.time) : selectedIndex}
                    onSelectBar={(idx) => onSelectBarRef.current?.(idx)}
                    deltaTitle={deltaTitle}
                    isDaily={isDaily}
                    hasRealVolume={hasRealVolume}
                    projectedColumns={deltaCols}
                />
            )}
        </div>
    );
}
