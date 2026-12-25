import React, { useMemo, useState, useEffect } from "react";
import {
    ComposedChart,
    Area,
    Line,
    XAxis,
    YAxis,
    Tooltip,
    ReferenceLine,
    ReferenceArea,
    ResponsiveContainer,
    CartesianGrid,
    useOffset,
    useXAxisScale,
} from "recharts";
import { formatPrice } from "../utils/format";
import { useTheme } from "../context/ThemeContext";

// Rounds a raw step size UP to the next "nice" round number (1/2/2.5/5/10 x a
// power of 10) so axis ticks land on readable values like 20,000 / 45,000
// instead of whatever the raw division happens to produce.
function niceStep(rawStep) {
    if (!rawStep || !Number.isFinite(rawStep) || rawStep <= 0) return 1;
    const exponent = Math.floor(Math.log10(rawStep));
    const base = Math.pow(10, exponent);
    const fraction = rawStep / base;
    let niceFraction;
    if (fraction <= 1) niceFraction = 1;
    else if (fraction <= 2) niceFraction = 2;
    else if (fraction <= 2.5) niceFraction = 2.5;
    else if (fraction <= 5) niceFraction = 5;
    else niceFraction = 10;
    return niceFraction * base;
}

function interpolateAt(curve, price, key) {
    if (!curve.length || price == null) return null;
    if (price <= curve[0].price) return curve[0][key];
    const last = curve[curve.length - 1];
    if (price >= last.price) return last[key];
    for (let i = 1; i < curve.length; i++) {
        if (curve[i].price >= price) {
            const a = curve[i - 1], b = curve[i];
            if (a[key] == null || b[key] == null) return null;
            const t = a.price === b.price ? 0 : (price - a.price) / (b.price - a.price);
            return a[key] + t * (b[key] - a[key]);
        }
    }
    return null;
}

function CustomTooltip({ active, payload, label, spotPrice, oiData = [], breakevens = [] }) {
    if (!active || !payload?.length || label == null) return null;
    const pnlEntry = payload.find((p) => p.dataKey === "pnl");
    const todayEntry = payload.find((p) => p.dataKey === "todayPnl");
    const pctFromSpot = spotPrice ? ((label - spotPrice) / spotPrice) * 100 : null;

    // Find closest strike row within reasonable range for OI display
    let closestRow = null;
    let minDiff = Infinity;
    for (const r of oiData) {
        const diff = Math.abs(r.strike - label);
        if (diff < minDiff) {
            minDiff = diff;
            closestRow = r;
        }
    }
    const showOiRow = closestRow && minDiff <= 60 && ((closestRow.ce?.oi || 0) > 0 || (closestRow.pe?.oi || 0) > 0);

    // Check if near any breakeven
    const isNearBe = breakevens.some((be) => Math.abs(be - label) <= Math.max(20, (spotPrice || 20000) * 0.0012));

    return (
        <div className="rounded-xl border border-gray-200 dark:border-white/10 bg-white/95 dark:bg-surface-muted/95 backdrop-blur-md px-3.5 py-2.5 text-xs shadow-2xl min-w-[200px] pointer-events-none z-50">
            {/* Header: Strike & % from Spot */}
            <div className="mb-2 flex items-center justify-between font-bold text-gray-900 dark:text-gray-100 border-b border-gray-100 dark:border-white/10 pb-1.5">
                <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold font-mono tabular-nums tracking-tight">{Math.round(label).toLocaleString("en-IN")}</span>
                    {isNearBe && (
                        <span className="text-micro font-bold px-1.5 py-0.2 rounded bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                            BE
                        </span>
                    )}
                </div>
                {pctFromSpot != null && (
                    <span className={`text-label font-bold px-1.5 py-0.5 rounded-full ${
                        pctFromSpot >= 0
                            ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/40"
                            : "bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400 border border-rose-200 dark:border-rose-800/40"
                    }`}>
                        {pctFromSpot >= 0 ? "+" : ""}{pctFromSpot.toFixed(2)}%
                    </span>
                )}
            </div>

            {/* PnL entries */}
            <div className="space-y-1.5">
                {pnlEntry && (
                    <div className="flex items-center justify-between gap-4">
                        <span className="flex items-center gap-1.5 text-gray-600 dark:text-gray-400 font-medium">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                            Expiry P&L:
                        </span>
                        <span className={`font-bold tabular-nums font-mono text-xs ${pnlEntry.value >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                            {pnlEntry.value >= 0 ? "+" : ""}{formatPrice(pnlEntry.value)}
                        </span>
                    </div>
                )}
                {todayEntry?.value != null && (
                    <div className="flex items-center justify-between gap-4">
                        <span className="flex items-center gap-1.5 text-gray-600 dark:text-gray-400 font-medium">
                            <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                            Today (T+0):
                        </span>
                        <span className={`font-bold tabular-nums font-mono text-xs ${todayEntry.value >= 0 ? "text-blue-600 dark:text-blue-400" : "text-rose-600 dark:text-rose-400"}`}>
                            {todayEntry.value >= 0 ? "+" : ""}{formatPrice(todayEntry.value)}
                        </span>
                    </div>
                )}
            </div>

            {/* OI Metrics if available */}
            {showOiRow && (
                <div className="mt-2 pt-2 border-t border-gray-100 dark:border-white/10 space-y-1 text-label">
                    <div className="text-micro font-semibold text-gray-400 uppercase tracking-wider mb-0.5">OI at {closestRow.strike}</div>
                    <div className="flex items-center justify-between gap-4 text-rose-600 dark:text-rose-400">
                        <span className="flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-xs bg-rose-500" />
                            Call OI:
                        </span>
                        <span className="font-bold tabular-nums font-mono">{Number(closestRow.ce?.oi || 0).toLocaleString("en-IN")}</span>
                    </div>
                    <div className="flex items-center justify-between gap-4 text-emerald-600 dark:text-emerald-400">
                        <span className="flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-xs bg-emerald-500" />
                            Put OI:
                        </span>
                        <span className="font-bold tabular-nums font-mono">{Number(closestRow.pe?.oi || 0).toLocaleString("en-IN")}</span>
                    </div>
                </div>
            )}
        </div>
    );
}

// Background Open Interest (OI) bars at each strike along the X-axis (StockMojo style).
function OiBarsLayer({ oiData = [], minPrice, maxPrice }) {
    const offset = useOffset();
    const xScale = useXAxisScale();

    if (!offset || !offset.width || !offset.height || !oiData?.length || minPrice == null || maxPrice == null || minPrice >= maxPrice) {
        return null;
    }

    const visibleRows = oiData.filter(
        (r) => r.strike >= minPrice && r.strike <= maxPrice && ((r.ce?.oi || 0) > 0 || (r.pe?.oi || 0) > 0)
    );
    if (!visibleRows.length) return null;

    const maxOi = Math.max(...visibleRows.map((r) => Math.max(r.ce?.oi || 0, r.pe?.oi || 0)), 1);
    const maxBarH = offset.height * 0.38; // Up to 38% of chart height
    const bottomY = offset.top + offset.height;

    const getX = (strike) => {
        if (typeof xScale === "function") {
            const x = xScale(strike);
            if (typeof x === "number" && !Number.isNaN(x)) return x;
        }
        return offset.left + ((strike - minPrice) / (maxPrice - minPrice)) * offset.width;
    };

    const barWidth = 4.5;

    return (
        <g className="oi-bars-layer" style={{ pointerEvents: "none" }}>
            {visibleRows.map((r) => {
                const xPos = getX(r.strike);
                if (xPos < offset.left - 5 || xPos > offset.left + offset.width + 5) return null;

                const ceOi = r.ce?.oi || 0;
                const peOi = r.pe?.oi || 0;
                const ceH = ceOi > 0 ? Math.max(2, (ceOi / maxOi) * maxBarH) : 0;
                const peH = peOi > 0 ? Math.max(2, (peOi / maxOi) * maxBarH) : 0;

                return (
                    <g key={r.strike}>
                        {/* Call OI bar (soft red/pink in StockMojo convention) */}
                        {ceH > 0 && (
                            <rect
                                x={xPos - barWidth - 1}
                                y={bottomY - ceH}
                                width={barWidth}
                                height={ceH}
                                rx={0.5}
                                fill="#ff4d4f"
                                fillOpacity={0.22}
                                stroke="#ff4d4f"
                                strokeOpacity={0.35}
                                strokeWidth={0.6}
                            />
                        )}
                        {/* Put OI bar (soft green in StockMojo convention) */}
                        {peH > 0 && (
                            <rect
                                x={xPos + 1}
                                y={bottomY - peH}
                                width={barWidth}
                                height={peH}
                                rx={0.5}
                                fill="#52c41a"
                                fillOpacity={0.22}
                                stroke="#52c41a"
                                strokeOpacity={0.35}
                                strokeWidth={0.6}
                            />
                        )}
                    </g>
                );
            })}
        </g>
    );
}

export default function PayoffChart({
    curve,
    spotPrice,
    breakevens = [],
    expectedMove,
    atmIv,
    yearsRemaining,
    oiData = [],
    height,
    strikeGap,
}) {
    const { isDark } = useTheme();

    const [isNarrow, setIsNarrow] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches);
    useEffect(() => {
        const mq = window.matchMedia("(max-width: 639px)");
        const onChange = (e) => setIsNarrow(e.matches);
        mq.addEventListener("change", onChange);
        return () => mq.removeEventListener("change", onChange);
    }, []);

    const showExpiry = true;
    const showToday = true;
    const showOi = true;
    const showSd = true;

    const minPrice = curve?.[0]?.price ?? 0;
    const maxPrice = curve?.[curve.length - 1]?.price ?? 0;

    const visibleOiData = useMemo(() => {
        if (!oiData?.length || minPrice >= maxPrice) return [];
        return oiData.filter((r) => r.strike >= minPrice && r.strike <= maxPrice);
    }, [oiData, minPrice, maxPrice]);

    // StockMojo shows ~8-9 strike labels under the chart, spaced at the
    // underlying's real strike gap (50 for NIFTY, 100 for BANKNIFTY, ...)
    const xTicks = useMemo(() => {
        if (!curve?.length) return undefined;
        const targetCount = isNarrow ? 4 : 7;
        const gap = Number(strikeGap);
        if (gap > 0) {
            const span = maxPrice - minPrice;
            const rawMultiplier = span / gap / (targetCount - 1);
            const niceMultipliers = [1, 2, 4, 5, 10, 20, 25, 50, 100, 200, 500, 1000];
            const multiplier = rawMultiplier <= 1 ? 1 : niceMultipliers.find((m) => m >= rawMultiplier) || Math.ceil(rawMultiplier);
            const step = gap * multiplier;
            const base = Math.round(minPrice / gap) * gap;
            const ticks = [];
            for (let t = base; t <= maxPrice + step * 0.001; t += step) {
                if (t >= minPrice - step * 0.001) ticks.push(Math.round(t));
            }
            if (ticks.length >= 2) return ticks;
        }
        // Fallback: sample evenly from curve
        const step = Math.max(1, Math.floor((curve.length - 1) / (targetCount - 1)));
        const picked = [];
        for (let i = 0; i < curve.length; i += step) picked.push(curve[i].price);
        const last = curve[curve.length - 1].price;
        if (picked[picked.length - 1] !== last) picked.push(last);
        return picked;
    }, [curve, strikeGap, minPrice, maxPrice, isNarrow]);

    if (!curve || !curve.length) {
        return (
            <div className="flex flex-col items-center justify-center p-12 text-center">
                <div className="w-12 h-12 rounded-2xl bg-gray-100 dark:bg-white/5 border border-gray-200 dark:border-white/10 flex items-center justify-center text-xl mb-3 shadow-xs">
                    📊
                </div>
                <div className="text-sm font-bold text-gray-800 dark:text-gray-200 mb-1">
                    No Positions Selected
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400 max-w-sm">
                    Select strikes to buy or sell from the Option Chain, or choose a Readymade Strategy to view the interactive payoff chart.
                </p>
            </div>
        );
    }

    const maxPnl = Math.max(...curve.map((p) => p.pnl));
    const minPnl = Math.min(...curve.map((p) => p.pnl));

    // Dynamic clean round ticks covering the curve range, matching Stock Mojo.
    // e.g. for short straddle: [-40000, -30000, -20000, -10000, 0, 10000, 20000]
    const maxVal = Math.max(0, maxPnl);
    const minVal = Math.min(0, minPnl);
    const range = Math.max(maxVal - minVal, 1000);
    const step = niceStep(range / 5);
    const topTick = Math.ceil(maxVal / step) * step;
    const bottomTick = Math.floor(minVal / step) * step;
    const yTicks = [];
    for (let t = bottomTick; t <= topTick + step * 0.01; t += step) {
        yTicks.push(Math.round(t));
    }
    const yDomain = [bottomTick, topTick];

    // Normalized zero offset for linearGradient:
    // In SVG linearGradient (objectBoundingBox), offset is between 0 (top of bounding box) and 1 (bottom of bounding box).
    // The curve bounding box spans [minPnl, maxPnl].
    let zeroOffset = 0.5;
    if (maxPnl <= 0) {
        zeroOffset = 0;
    } else if (minPnl >= 0) {
        zeroOffset = 1;
    } else {
        zeroOffset = maxPnl / (maxPnl - minPnl);
    }
    const zeroPercentStr = `${(Math.max(0, Math.min(1, zeroOffset)) * 100).toFixed(2)}%`;

    const hasToday = curve.some((p) => p.todayPnl != null);

    const axisColor = isDark ? "#334155" : "#cbd5e1";
    const textColor = isDark ? "#94a3b8" : "#64748b";
    const tickTextColor = isDark ? "#e2e8f0" : "#1e293b";
    const spotLineColor = isDark ? "#f8fafc" : "#0f172a";

    return (
        <div className="w-full flex flex-col">
            {/* Payoff Chart Canvas */}
            <div className={`relative w-full ${!height ? "h-[280px] sm:h-[360px] md:h-[400px] lg:h-[420px]" : ""}`} style={height ? { height } : undefined}>
                <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={curve} margin={{ top: 40, right: 15, left: 0, bottom: 2 }}>
                        <defs>
                            {/* Area fill gradient: soft green above zero, transparent below zero (ReferenceArea covers loss zone) */}
                            <linearGradient id="payoffAreaGradient" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#10b981" stopOpacity={0.20} />
                                <stop offset={zeroPercentStr} stopColor="#10b981" stopOpacity={0.06} />
                                <stop offset={zeroPercentStr} stopColor="#ef4444" stopOpacity={0} />
                                <stop offset="100%" stopColor="#ef4444" stopOpacity={0} />
                            </linearGradient>

                            {/* Stroke gradient: vibrant green above zero, vibrant red below zero */}
                            <linearGradient id="payoffStrokeGradient" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#10b981" stopOpacity={1} />
                                <stop offset={zeroPercentStr} stopColor="#10b981" stopOpacity={1} />
                                <stop offset={zeroPercentStr} stopColor="#ef4444" stopOpacity={1} />
                                <stop offset="100%" stopColor="#ef4444" stopOpacity={1} />
                            </linearGradient>
                        </defs>

                        {/* Clean solid horizontal grid lines (StockMojo style) */}
                        <CartesianGrid
                            vertical={false}
                            stroke={isDark ? "rgba(255,255,255,0.07)" : "rgba(15,23,42,0.07)"}
                        />

                        {/* Stock Mojo Loss Zone: soft pink/red background below zero across entire chart */}
                        {bottomTick < 0 && (
                            <ReferenceArea
                                yAxisId="pnl"
                                y1={bottomTick}
                                y2={0}
                                fill={isDark ? "rgba(239, 68, 68, 0.08)" : "rgba(255, 77, 79, 0.06)"}
                                stroke="none"
                                ifOverflow="extendDomain"
                            />
                        )}

                        <XAxis
                            dataKey="price"
                            type="number"
                            domain={[minPrice, maxPrice]}
                            ticks={xTicks}
                            interval={0}
                            tick={{ fontSize: 10.5, fontWeight: 600, fill: tickTextColor }}
                            tickFormatter={(v) => Math.round(v).toLocaleString("en-IN")}
                            axisLine={{ stroke: axisColor, strokeWidth: 1 }}
                            tickLine={{ stroke: axisColor, strokeWidth: 1 }}
                        />
                        <YAxis
                            yAxisId="pnl"
                            domain={yDomain}
                            ticks={yTicks}
                            tick={{ fontSize: 10.5, fontWeight: 600, fill: tickTextColor }}
                            width={66}
                            axisLine={{ stroke: axisColor, strokeWidth: 1 }}
                            tickLine={{ stroke: axisColor, strokeWidth: 1 }}
                            tickFormatter={(v) => Math.round(v).toLocaleString("en-IN")}
                            label={{
                                value: "P&L",
                                angle: -90,
                                position: "insideLeft",
                                fill: textColor,
                                fontSize: 9.5,
                                fontWeight: "bold",
                                offset: 8,
                            }}
                        />

                        {/* Prominent Zero Line dividing Profit and Loss */}
                        <ReferenceLine
                            yAxisId="pnl"
                            y={0}
                            stroke={isDark ? "rgba(255,255,255,0.4)" : "#475569"}
                            strokeWidth={1.2}
                        />

                        {/* Spot Price Line — labelled inline at top like StockMojo */}
                        {spotPrice && (
                            <ReferenceLine
                                yAxisId="pnl"
                                x={spotPrice}
                                stroke={spotLineColor}
                                strokeWidth={1.2}
                                label={{
                                    value: `Spot: ${Number(spotPrice).toLocaleString("en-IN", { minimumFractionDigits: spotPrice % 1 === 0 ? 0 : 1, maximumFractionDigits: 1 })}`,
                                    position: "top",
                                    fill: spotLineColor,
                                    fontSize: 11,
                                    fontWeight: 700,
                                }}
                            />
                        )}

                        {/* Standard Deviation Lines — ±1SD labels sit a bit lower than
                            ±2SD's so the two don't collide when the lines land close
                            together, and both rows clear the Spot label above them. */}
                        {showSd && expectedMove && (
                            <>
                                <ReferenceLine yAxisId="pnl" x={expectedMove.minus2sd} stroke={axisColor} strokeOpacity={0.6} strokeDasharray="3 3" label={{ value: "-2SD", position: "insideTop", dy: 4, fill: textColor, fontSize: 10, fontWeight: 700, textAnchor: "middle" }} />
                                <ReferenceLine yAxisId="pnl" x={expectedMove.minus1sd} stroke={axisColor} strokeOpacity={0.6} strokeDasharray="3 3" label={{ value: "-1SD", position: "insideTop", dy: 18, fill: textColor, fontSize: 10, fontWeight: 700, textAnchor: "middle" }} />
                                <ReferenceLine yAxisId="pnl" x={expectedMove.plus1sd} stroke={axisColor} strokeOpacity={0.6} strokeDasharray="3 3" label={{ value: "+1SD", position: "insideTop", dy: 32, fill: textColor, fontSize: 10, fontWeight: 700, textAnchor: "middle" }} />
                                <ReferenceLine yAxisId="pnl" x={expectedMove.plus2sd} stroke={axisColor} strokeOpacity={0.6} strokeDasharray="3 3" label={{ value: "+2SD", position: "insideTop", dy: 4, fill: textColor, fontSize: 10, fontWeight: 700, textAnchor: "middle" }} />
                            </>
                        )}

                        {/* Expiry Payoff Curve (Piecewise linear, Green above 0, Red below 0) */}
                        {showExpiry && (
                            <Area
                                yAxisId="pnl"
                                type="linear"
                                dataKey="pnl"
                                baseValue={0}
                                name="Expiry P&L"
                                stroke="url(#payoffStrokeGradient)"
                                strokeWidth={2.2}
                                fill="url(#payoffAreaGradient)"
                                dot={false}
                                isAnimationActive={false}
                            />
                        )}

                        {/* Background Open Interest (Call & Put) Bars */}
                        {showOi && visibleOiData.length > 0 && (
                            <OiBarsLayer oiData={visibleOiData} minPrice={minPrice} maxPrice={maxPrice} />
                        )}

                        {/* Today Payoff Curve (Dashed blue) */}
                        {showToday && hasToday && (
                            <Line
                                yAxisId="pnl"
                                type="monotone"
                                dataKey="todayPnl"
                                name="Today P&L"
                                stroke="#2563eb"
                                strokeWidth={2}
                                strokeDasharray="6 4"
                                dot={false}
                                isAnimationActive={false}
                            />
                        )}

                        <Tooltip content={<CustomTooltip spotPrice={spotPrice} oiData={visibleOiData} breakevens={breakevens} />} />
                    </ComposedChart>
                </ResponsiveContainer>
            </div>
        </div>
    );
}
