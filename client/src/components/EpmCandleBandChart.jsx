import { useEffect, useRef, useState } from "react";
import { createChart, CandlestickSeries, LineSeries, LineStyle } from "lightweight-charts";
import { useTheme } from "../context/ThemeContext";
import { formatPrice } from "../utils/format";

// Simple moving average over closes, aligned 1:1 with input (undefined until `period` bars exist)
function computeSMA(deduped, period) {
    const out = [];
    let sum = 0;
    for (let i = 0; i < deduped.length; i++) {
        sum += deduped[i].close;
        if (i >= period) sum -= deduped[i - period].close;
        if (i >= period - 1) out.push({ time: deduped[i].timeSec, value: sum / period });
    }
    return out;
}

// Exponential moving average over closes, seeded with the first `period`-bar SMA
function computeEMA(deduped, period) {
    if (deduped.length < period) return [];
    const k = 2 / (period + 1);
    let seedSum = 0;
    for (let i = 0; i < period; i++) seedSum += deduped[i].close;
    let prev = seedSum / period;
    const out = [{ time: deduped[period - 1].timeSec, value: prev }];
    for (let i = period; i < deduped.length; i++) {
        prev = deduped[i].close * k + prev * (1 - k);
        out.push({ time: deduped[i].timeSec, value: prev });
    }
    return out;
}

// Bollinger Bands: SMA(period) ± stdDevMult * population stdDev of closes over the same window
function computeBollinger(deduped, period = 20, stdDevMult = 2) {
    const upper = [];
    const lower = [];
    const mid = [];
    for (let i = period - 1; i < deduped.length; i++) {
        let sum = 0;
        for (let j = i - period + 1; j <= i; j++) sum += deduped[j].close;
        const mean = sum / period;
        let variance = 0;
        for (let j = i - period + 1; j <= i; j++) variance += (deduped[j].close - mean) ** 2;
        const sd = Math.sqrt(variance / period);
        const time = deduped[i].timeSec;
        mid.push({ time, value: mean });
        upper.push({ time, value: mean + stdDevMult * sd });
        lower.push({ time, value: mean - stdDevMult * sd });
    }
    return { upper, mid, lower };
}

// Wilder's RSI(period) over closes
function computeRSI(deduped, period = 14) {
    if (deduped.length <= period) return [];
    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= period; i++) {
        const diff = deduped[i].close - deduped[i - 1].close;
        if (diff >= 0) gainSum += diff;
        else lossSum -= diff;
    }
    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;
    const out = [];
    const rsiAt = (gain, loss) => (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
    out.push({ time: deduped[period].timeSec, value: rsiAt(avgGain, avgLoss) });
    for (let i = period + 1; i < deduped.length; i++) {
        const diff = deduped[i].close - deduped[i - 1].close;
        const gain = diff >= 0 ? diff : 0;
        const loss = diff < 0 ? -diff : 0;
        avgGain = (avgGain * (period - 1) + gain) / period;
        avgLoss = (avgLoss * (period - 1) + loss) / period;
        out.push({ time: deduped[i].timeSec, value: rsiAt(avgGain, avgLoss) });
    }
    return out;
}

// Server only stores/streams 5-minute premium bars. Higher timeframes shown here are
// resampled client-side from those real 5-min bars (OHLC rollup) — never a separate,
// fabricated data source. Band/EPM/sigma fields are carried forward from the most
// recent 5-min bar inside each bucket (the rolling-vol calc that produced them is only
// meaningful at 5-min granularity), so they stay a real, honest number per bucket.
const TIMEFRAMES = [
    { key: "5m", label: "5m", seconds: 5 * 60 },
    { key: "15m", label: "15m", seconds: 15 * 60 },
    { key: "1h", label: "1h", seconds: 60 * 60 },
    { key: "1D", label: "1D", seconds: 24 * 60 * 60 },
];

function resampleCandles(deduped, bucketSeconds) {
    if (bucketSeconds <= TIMEFRAMES[0].seconds) return deduped;
    const buckets = new Map();
    const order = [];
    for (const c of deduped) {
        const bucketTime = Math.floor(c.timeSec / bucketSeconds) * bucketSeconds;
        const existing = buckets.get(bucketTime);
        if (!existing) {
            buckets.set(bucketTime, { ...c, timeSec: bucketTime });
            order.push(bucketTime);
        } else {
            existing.high = Math.max(existing.high, c.high);
            existing.low = Math.min(existing.low, c.low);
            existing.close = c.close;
            // Carry forward the latest bar's band/EPM/sigma/label within this bucket.
            existing.upperBand = c.upperBand;
            existing.lowerBand = c.lowerBand;
            existing.rawUpperBand = c.rawUpperBand;
            existing.rawLowerBand = c.rawLowerBand;
            existing.epm = c.epm;
            existing.rawEpm = c.rawEpm;
            existing.sigmaDaily = c.sigmaDaily;
            existing.label = c.label;
        }
    }
    return order.map((t) => buckets.get(t));
}

const INDICATORS = [
    { key: "bands", label: "EPM Band", color: "#0ea5e9", default: true },
    { key: "sma9", label: "SMA 9", color: "#f59e0b", default: true },
    { key: "sma20", label: "SMA 20", color: "#8b5cf6", default: false },
    { key: "ema21", label: "EMA 21", color: "#ec4899", default: false },
    { key: "bollinger", label: "Bollinger (20,2)", color: "#14b8a6", default: false },
    { key: "rsi", label: "RSI (14)", color: "#f97316", default: false },
];

/**
 * Interactive 5-minute option premium candlestick chart overlaid with symmetric
 * rolling EPM bands: [LTP - EPM, LTP + EPM] computed from realized log-return vol.
 * Also offers common trading-style moving-average overlays (SMA9/SMA20/EMA21)
 * toggleable from an on-chart indicator toolbar.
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
    const [timeframe, setTimeframe] = useState("5m");
    const [activeIndicators, setActiveIndicators] = useState(
        () => new Set(INDICATORS.filter((i) => i.default).map((i) => i.key))
    );
    const activeTf = TIMEFRAMES.find((t) => t.key === timeframe) || TIMEFRAMES[0];

    const toggleIndicator = (key) => {
        setActiveIndicators((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };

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
        const dedupedRaw = [];
        let lastTime = -1;
        for (const c of candles) {
            if (!c || !Number.isFinite(c.timeSec) || c.timeSec <= lastTime) continue;
            lastTime = c.timeSec;
            dedupedRaw.push(c);
        }
        const deduped = resampleCandles(dedupedRaw, activeTf.seconds);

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

        const showBands = activeIndicators.has("bands");

        if (showBands) {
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
        }

        if (activeIndicators.has("sma9")) {
            const sma9Series = chart.addSeries(LineSeries, {
                color: "#f59e0b",
                lineWidth: 1.5,
                priceLineVisible: false,
                lastValueVisible: true,
                title: "SMA 9",
            });
            sma9Series.setData(computeSMA(deduped, 9));
        }

        if (activeIndicators.has("sma20")) {
            const sma20Series = chart.addSeries(LineSeries, {
                color: "#8b5cf6",
                lineWidth: 1.5,
                priceLineVisible: false,
                lastValueVisible: true,
                title: "SMA 20",
            });
            sma20Series.setData(computeSMA(deduped, 20));
        }

        if (activeIndicators.has("ema21")) {
            const ema21Series = chart.addSeries(LineSeries, {
                color: "#ec4899",
                lineWidth: 1.5,
                priceLineVisible: false,
                lastValueVisible: true,
                title: "EMA 21",
            });
            ema21Series.setData(computeEMA(deduped, 21));
        }

        if (activeIndicators.has("bollinger")) {
            const { upper, mid, lower } = computeBollinger(deduped, 20, 2);
            const bbUpper = chart.addSeries(LineSeries, {
                color: "#14b8a6",
                lineWidth: 1,
                lineStyle: LineStyle.Solid,
                priceLineVisible: false,
                lastValueVisible: false,
                title: "BB Upper",
            });
            bbUpper.setData(upper);
            const bbMid = chart.addSeries(LineSeries, {
                color: "#14b8a6",
                lineWidth: 1,
                lineStyle: LineStyle.Dotted,
                priceLineVisible: false,
                lastValueVisible: false,
                title: "BB Mid",
            });
            bbMid.setData(mid);
            const bbLower = chart.addSeries(LineSeries, {
                color: "#14b8a6",
                lineWidth: 1,
                lineStyle: LineStyle.Solid,
                priceLineVisible: false,
                lastValueVisible: true,
                title: "BB Lower",
            });
            bbLower.setData(lower);
        }

        // RSI rendered on its own bottom-strip price scale so it doesn't fight the premium axis
        if (activeIndicators.has("rsi")) {
            const rsiSeries = chart.addSeries(LineSeries, {
                color: "#f97316",
                lineWidth: 1.5,
                priceLineVisible: false,
                lastValueVisible: true,
                priceScaleId: "rsi",
                title: "RSI 14",
            });
            rsiSeries.priceScale().applyOptions({
                scaleMargins: { top: 0.78, bottom: 0.02 },
                borderColor,
            });
            rsiSeries.setData(computeRSI(deduped, 14));
        }

        const candleSeries = chart.addSeries(CandlestickSeries, {
            upColor: "#10b981",
            downColor: "#f43f5e",
            borderUpColor: "#10b981",
            borderDownColor: "#f43f5e",
            wickUpColor: "#10b981",
            wickDownColor: "#f43f5e",
            title: `${activeTf.label} LTP`,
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
        if (showBands && Number.isFinite(Number(upperBand)) && Number(upperBand) > 0) {
            candleSeries.createPriceLine({
                price: Number(upperBand),
                color: "rgba(16,185,129,0.55)",
                lineWidth: 1,
                lineStyle: LineStyle.SparseDotted,
                axisLabelVisible: false,
                title: "+EPM",
            });
        }
        if (showBands && Number.isFinite(Number(lowerBand)) && Number(lowerBand) > 0) {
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
    }, [candles, currentLtp, upperBand, lowerBand, calibrated, isDark, height, activeIndicators, activeTf]);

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
            {/* Timeframe Toolbar — resampled client-side from the real 5m bars (see header comment) */}
            <div className="flex flex-wrap items-center gap-1.5 px-1">
                <span className="text-micro font-semibold uppercase tracking-wider text-fg-muted mr-0.5">
                    Timeframe
                </span>
                {TIMEFRAMES.map((tf) => {
                    const on = tf.key === timeframe;
                    return (
                        <button
                            key={tf.key}
                            type="button"
                            onClick={() => setTimeframe(tf.key)}
                            aria-pressed={on}
                            className={`px-2 py-1 rounded-md text-micro font-semibold border transition-colors cursor-pointer ${
                                on
                                    ? "bg-sky-600 border-sky-600 text-white"
                                    : "bg-transparent border-line/60 text-fg-muted hover:text-fg"
                            }`}
                        >
                            {tf.label}
                        </button>
                    );
                })}
            </div>

            {/* Indicator Toolbar */}
            <div className="flex flex-wrap items-center gap-1.5 px-1">
                <span className="text-micro font-semibold uppercase tracking-wider text-fg-muted mr-0.5">
                    Indicators
                </span>
                {INDICATORS.map((ind) => {
                    const on = activeIndicators.has(ind.key);
                    return (
                        <button
                            key={ind.key}
                            type="button"
                            onClick={() => toggleIndicator(ind.key)}
                            aria-pressed={on}
                            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-micro font-semibold border transition-colors cursor-pointer ${
                                on
                                    ? "bg-surface-muted border-line text-fg"
                                    : "bg-transparent border-line/60 text-fg-muted hover:text-fg"
                            }`}
                        >
                            <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: on ? ind.color : "transparent", border: `1.5px solid ${ind.color}` }}
                            />
                            {ind.label}
                        </button>
                    );
                })}
            </div>

            {/* Compact Legend & Crosshair Telemetry Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-1">
                {activeIndicators.has("bands") && (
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
                )}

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
