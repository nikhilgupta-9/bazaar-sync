import { useEffect, useRef, useState } from "react";
import { createChart, CandlestickSeries, LineSeries, LineStyle } from "lightweight-charts";
import { useTheme } from "../context/ThemeContext";
import { formatPrice } from "../utils/format";

/**
 * Interactive 5-minute option premium candlestick chart overlaid with symmetric
 * rolling EPM bands: [LTP - EPM, LTP + EPM] computed from realized log-return vol.
 */
export default function EpmCandleBandChart({
    candles = [],
    currentLtp,
    upperBand,
    lowerBand,
    calibrated = true,
    contractLabel = "",
    height = 360,
}) {
    const { isDark } = useTheme();
    const containerRef = useRef(null);
    const chartRef = useRef(null);
    const [hoverBar, setHoverBar] = useState(null);

    useEffect(() => {
        const container = containerRef.current;
        if (!container || !candles.length) return;

        if (chartRef.current) {
            chartRef.current.remove();
            chartRef.current = null;
        }

        const textColor = isDark ? "#a1a1aa" : "#475569";
        const gridColor = isDark ? "rgba(255,255,255,0.05)" : "rgba(15,23,42,0.06)";
        const borderColor = isDark ? "rgba(255,255,255,0.1)" : "#e2e8f0";

        const chart = createChart(container, {
            width: container.clientWidth,
            height,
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
                timeVisible: true,
                secondsVisible: false,
                borderColor,
                rightOffset: 6,
            },
            rightPriceScale: {
                visible: true,
                borderColor,
                scaleMargins: { top: 0.08, bottom: 0.08 },
            },
            leftPriceScale: { visible: false },
            handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true },
            handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
        });
        chartRef.current = chart;

        // Sort + deduplicate strictly ascending by timeSec for lightweight-charts safety
        const deduped = [];
        let lastTime = -1;
        for (const c of candles) {
            if (!c || !Number.isFinite(c.timeSec) || c.timeSec <= lastTime) continue;
            lastTime = c.timeSec;
            deduped.push(c);
        }

        const candleData = deduped.map((c) => ({
            time: c.timeSec,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
        }));

        const upperData = deduped.map((c) => ({
            time: c.timeSec,
            value: calibrated ? c.upperBand : c.rawUpperBand,
        }));

        const lowerData = deduped.map((c) => ({
            time: c.timeSec,
            value: calibrated ? c.lowerBand : c.rawLowerBand,
        }));

        const upperSeries = chart.addSeries(LineSeries, {
            color: "#10b981",
            lineWidth: 1.5,
            lineStyle: LineStyle.Dashed,
            priceLineVisible: false,
            lastValueVisible: true,
            title: "LTP + EPM",
        });
        upperSeries.setData(upperData);

        const lowerSeries = chart.addSeries(LineSeries, {
            color: "#f43f5e",
            lineWidth: 1.5,
            lineStyle: LineStyle.Dashed,
            priceLineVisible: false,
            lastValueVisible: true,
            title: "LTP − EPM",
        });
        lowerSeries.setData(lowerData);

        const candleSeries = chart.addSeries(CandlestickSeries, {
            upColor: "#10b981",
            downColor: "#f43f5e",
            borderUpColor: "#10b981",
            borderDownColor: "#f43f5e",
            wickUpColor: "#10b981",
            wickDownColor: "#f43f5e",
            title: "5m LTP",
        });
        candleSeries.setData(candleData);

        // Current LTP & Band projection price lines on right scale
        if (Number.isFinite(Number(currentLtp)) && Number(currentLtp) > 0) {
            candleSeries.createPriceLine({
                price: Number(currentLtp),
                color: isDark ? "#38bdf8" : "#0284c7",
                lineWidth: 1,
                lineStyle: LineStyle.Dotted,
                axisLabelVisible: true,
                title: "LTP",
            });
        }
        if (Number.isFinite(Number(upperBand)) && Number(upperBand) > 0) {
            candleSeries.createPriceLine({
                price: Number(upperBand),
                color: "rgba(16,185,129,0.55)",
                lineWidth: 1,
                lineStyle: LineStyle.SparseDotted,
                axisLabelVisible: false,
                title: "+EPM",
            });
        }
        if (Number.isFinite(Number(lowerBand)) && Number(lowerBand) > 0) {
            candleSeries.createPriceLine({
                price: Number(lowerBand),
                color: "rgba(244,63,94,0.55)",
                lineWidth: 1,
                lineStyle: LineStyle.SparseDotted,
                axisLabelVisible: false,
                title: "−EPM",
            });
        }

        const byTime = new Map(deduped.map((c) => [c.timeSec, c]));
        chart.subscribeCrosshairMove((param) => {
            if (!param || !param.time) {
                setHoverBar(null);
                return;
            }
            const found = byTime.get(param.time);
            setHoverBar(found || null);
        });

        chart.timeScale().fitContent();

        const ro = new ResizeObserver((entries) => {
            for (const entry of entries) {
                const nextWidth = Math.floor(entry.contentRect.width);
                if (nextWidth > 0 && chartRef.current) {
                    chartRef.current.applyOptions({ width: nextWidth });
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
    }, [candles, currentLtp, upperBand, lowerBand, calibrated, isDark, height]);

    const activeBar = hoverBar || candles[candles.length - 1] || null;
    const activeUpper = activeBar ? (calibrated ? activeBar.upperBand : activeBar.rawUpperBand) : null;
    const activeLower = activeBar ? (calibrated ? activeBar.lowerBand : activeBar.rawLowerBand) : null;
    const activeEpmVal = activeBar ? (calibrated ? activeBar.epm : activeBar.rawEpm) : null;

    if (!candles.length) {
        return (
            <div className="flex flex-col items-center justify-center h-[320px] rounded-lg bg-surface-muted/40 border border-dashed border-line text-center px-4">
                <p className="text-sm font-semibold text-fg">No 5-Minute Candles Recorded Yet</p>
                <p className="text-xs text-fg-muted mt-1 max-w-md">
                    5-minute ticks for this strike will populate automatically as market ticks arrive or historical snapshots become available.
                </p>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-2">
            {/* Compact Legend & Crosshair Telemetry Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-1">
                <div className="flex flex-wrap items-center gap-3">
                    {contractLabel && (
                        <span className="font-semibold text-fg">{contractLabel}</span>
                    )}
                    <span className="inline-flex items-center gap-1.5 text-fg-muted">
                        <span className="w-3 h-0.5 border-t-2 border-dashed border-up inline-block" />
                        <span>LTP + EPM</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-fg-muted">
                        <span className="w-3 h-0.5 border-t-2 border-dashed border-down inline-block" />
                        <span>LTP − EPM</span>
                    </span>
                </div>

                {activeBar && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums text-label text-fg-muted">
                        <span className="text-fg-muted">{activeBar.label}</span>
                        <span>
                            O <strong className="text-fg font-semibold">{formatPrice(activeBar.open)}</strong>
                        </span>
                        <span>
                            H <strong className="text-fg font-semibold">{formatPrice(activeBar.high)}</strong>
                        </span>
                        <span>
                            L <strong className="text-fg font-semibold">{formatPrice(activeBar.low)}</strong>
                        </span>
                        <span>
                            C <strong className="text-fg font-semibold">{formatPrice(activeBar.close)}</strong>
                        </span>
                        <span className="text-up font-semibold">
                            +{formatPrice(activeUpper)}
                        </span>
                        <span className="text-down font-semibold">
                            −{formatPrice(activeLower)}
                        </span>
                        <span className="text-sky-600 dark:text-sky-400 font-semibold">
                            ±{formatPrice(activeEpmVal)} (σ {(activeBar.sigmaDaily * 100).toFixed(1)}%)
                        </span>
                    </div>
                )}
            </div>

            <div
                ref={containerRef}
                className="w-full rounded-lg overflow-hidden"
                style={{ minHeight: `${height}px` }}
                aria-label={`5-minute option premium candlestick chart with symmetric EPM bands for ${contractLabel}`}
            />
        </div>
    );
}
