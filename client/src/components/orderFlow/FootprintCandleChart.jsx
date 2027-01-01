// components/orderFlow/FootprintCandleChart.jsx — AI Chart (VolumeLens Clean) & Heatmap
// Bid x Ask Footprint + Candlestick Chart with amber POC pointer, aligned per-candle
// Bar Flow summary, and explicit NUMERIC per-candle Delta bars.
import { useMemo, useRef, useEffect, useState, useCallback } from "react";
import { computeVolumeProfile, fmtCompact, fmtIstTime, fmtPriceVal, fmtSignedCompact } from "../../utils/footprintCalc";
import DeltaInfoTable from "./DeltaInfoTable";

function fitCellsToHeight(cells, maxRows) {
    if (!cells.length || maxRows <= 0) return [];
    if (cells.length <= maxRows) return cells;
    const chunk = Math.ceil(cells.length / maxRows);
    const out = [];
    for (let i = 0; i < cells.length; i += chunk) {
        const slice = cells.slice(i, i + chunk);
        const bidVol = slice.reduce((a, c) => a + c.bidVol, 0);
        const askVol = slice.reduce((a, c) => a + c.askVol, 0);
        const delta = bidVol - askVol;
        const isPoc = slice.some((c) => c.isPoc);
        const avgPrice = slice.reduce((a, c) => a + c.price, 0) / slice.length;
        const ratio = askVol > 0 ? bidVol / askVol : bidVol > 0 ? 2 : 1;
        const sellRatio = bidVol > 0 ? askVol / bidVol : askVol > 0 ? 2 : 1;
        const tone = ratio >= 1.5 ? "buy" : sellRatio >= 1.5 ? "sell" : "neutral";
        out.push({ price: avgPrice, bidVol, askVol, delta, totalVol: bidVol + askVol, tone, isPoc });
    }
    return out;
}

export default function FootprintCandleChart({
    bars = [],
    showFootprint = true,
    showBigTrades = false,
    showLiquidityWall = false,
    showPocProfile = true,
    liquidityWalls = [],
    bigTradeMult = 1.35,
    viewMode = "clean", // "clean" (AI Chart VolumeLens style) | "heatmap" (filled Bid|Ask blocks)
    isDaily = false,
    isSpot = false,
    selectedIndex = -1,
    onSelectBar,
    deltaTitle = "Delta Indicator",
    showCandleFootprint = true,
    showDelta = true,
    chartHeight = 360,
    hasRealVolume = true,
}) {
    const scrollRef = useRef(null);
    const deltaScrollRef = useRef(null);
    const syncingScrollRef = useRef(false);
    const isClean = viewMode === "clean";
    const [visibleBounds, setVisibleBounds] = useState(null); // { start, end } indices

    const minColPx = showFootprint
        ? isSpot
            ? 88
            : 92
        : showCandleFootprint
          ? 64
          : showBigTrades
            ? isSpot
                ? 28
                : 30
            : isSpot
              ? 20
              : 22;

    const updateVisibleBounds = useCallback(() => {
        const el = scrollRef.current;
        if (!el || !bars.length) return;
        const totalW = Math.max(el.scrollWidth, bars.length * minColPx, 1);
        const colW = totalW / bars.length;
        const start = Math.max(0, Math.floor(el.scrollLeft / colW));
        const end = Math.min(bars.length - 1, Math.ceil((el.scrollLeft + el.clientWidth) / colW));
        setVisibleBounds((prev) =>
            prev && prev.start === start && prev.end === end ? prev : { start, end }
        );
    }, [bars.length, minColPx]);

    const syncHorizontalScroll = (source, target) => {
        if (source === scrollRef.current) updateVisibleBounds();
        if (syncingScrollRef.current || !source || !target) return;
        syncingScrollRef.current = true;
        target.scrollLeft = source.scrollLeft;
        requestAnimationFrame(() => {
            syncingScrollRef.current = false;
        });
    };

    useEffect(() => {
        const el = scrollRef.current;
        const del = deltaScrollRef.current;
        const raf = requestAnimationFrame(() => {
            if (el) el.scrollLeft = el.scrollWidth;
            if (del) del.scrollLeft = del.scrollWidth;
            updateVisibleBounds();
        });
        return () => cancelAnimationFrame(raf);
    }, [bars.length, showFootprint, showBigTrades, showDelta, viewMode, updateVisibleBounds]);

    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return undefined;
        const ro = new ResizeObserver(() => updateVisibleBounds());
        ro.observe(el);
        return () => ro.disconnect();
    }, [updateVisibleBounds]);

    // Scale Y-axis strictly to CURRENTLY VISIBLE bars so Footprint candles stay tall & crisp!
    const visibleBars = useMemo(() => {
        if (!bars.length) return [];
        if (visibleBounds && visibleBounds.end >= visibleBounds.start) {
            return bars.slice(visibleBounds.start, visibleBounds.end + 1);
        }
        return bars.slice(-14);
    }, [bars, visibleBounds]);

    const { priceMin, priceMax, ticks, avgBarVol, avgCellVol, maxCellVol } = useMemo(() => {
        const scaleBars = visibleBars.length ? visibleBars : bars;
        if (!scaleBars.length) {
            return {
                priceMin: 0,
                priceMax: 100,
                ticks: [100, 75, 50, 25, 0],
                avgBarVol: 0,
                avgCellVol: 1,
                maxCellVol: 1,
            };
        }
        let lo = Infinity;
        let hi = -Infinity;
        let barVolSum = 0;
        let cellVolSum = 0;
        let cellCount = 0;
        let mcv = 1;
        for (const b of scaleBars) {
            if (b.low < lo) lo = b.low;
            if (b.high > hi) hi = b.high;
            barVolSum += Number(b.totalVol) || 0;
            for (const c of b.cells || []) {
                const tv = Number(c.totalVol) || 0;
                if (tv > mcv) mcv = tv;
                cellVolSum += tv;
                cellCount += 1;
            }
        }
        const rawSpan = Math.max(0.5, hi - lo);
        const pad = rawSpan * 0.16;
        const pMin = Math.max(0, lo - pad);
        const pMax = hi + pad;
        const span = Math.max(0.5, pMax - pMin);
        const tk = [0, 0.25, 0.5, 0.75, 1].map((r) => pMax - span * r);
        return {
            priceMin: pMin,
            priceMax: pMax,
            ticks: tk,
            avgBarVol: barVolSum / Math.max(1, scaleBars.length),
            avgCellVol: cellCount ? cellVolSum / cellCount : 1,
            maxCellVol: mcv,
        };
    }, [visibleBars, bars]);

    const volumeProfile = useMemo(
        () => (showPocProfile ? computeVolumeProfile(visibleBars.length ? visibleBars : bars, 32) : null),
        [showPocProfile, visibleBars, bars]
    );

    const lastBar = bars.length ? bars[bars.length - 1] : null;
    const priceSpan = Math.max(0.01, priceMax - priceMin);
    const pctOf = (price) => {
        const clamped = Math.max(priceMin, Math.min(priceMax, Number(price) || priceMin));
        return ((priceMax - clamped) / priceSpan) * 100;
    };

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

    const activeIdx = selectedIndex >= 0 && selectedIndex < bars.length ? selectedIndex : bars.length - 1;
    const ltpTopPct = lastBar ? pctOf(lastBar.close) : 50;
    const ltpBull = lastBar ? lastBar.isBull : true;

    const minGridW = bars.length * minColPx;
    const labelStep = showFootprint || minColPx >= 48 ? 1 : Math.max(1, Math.ceil(54 / minColPx));

    return (
        <div className="flex w-full min-w-0 flex-1 flex-col gap-2.5">
            {/* MAIN PRICE CHART CARD (no Delta overlaid on the candles) */}
            <div className="relative flex w-full min-w-0 flex-1 overflow-hidden rounded-xl border border-line bg-surface-muted/30">
                {/* Right-edge Session Volume Profile + dPOC / VAH / VAL / HI overlay (matches reference) */}
                {showPocProfile && volumeProfile && volumeProfile.bins.length > 0 && (
                    <div
                        style={{ height: `${chartHeight}px` }}
                        className="pointer-events-none absolute left-0 right-[72px] top-0 z-[15] overflow-hidden"
                    >
                        {/* HI line */}
                        <div
                            style={{ top: `${pctOf(volumeProfile.sessionHigh)}%` }}
                            className="absolute inset-x-0 border-t border-dotted border-slate-400/50"
                        >
                            <span className="absolute right-[72px] -top-3.5 rounded bg-surface/85 px-1 font-mono text-[9px] font-semibold text-fg-muted whitespace-nowrap">
                                HI {fmtPriceVal(volumeProfile.sessionHigh, isSpot)}
                            </span>
                        </div>
                        {/* VAH line */}
                        <div
                            style={{ top: `${pctOf(volumeProfile.vahPrice)}%` }}
                            className="absolute inset-x-0 border-t border-dotted border-amber-500/45"
                        >
                            <span className="absolute right-[72px] -top-3.5 z-20 rounded bg-surface/90 backdrop-blur-xs px-1 font-mono text-[9px] font-semibold text-amber-500/95 whitespace-nowrap">
                                VAH {fmtPriceVal(volumeProfile.vahPrice, isSpot)}
                            </span>
                        </div>
                        {/* VAL line */}
                        <div
                            style={{ top: `${pctOf(volumeProfile.valPrice)}%` }}
                            className="absolute inset-x-0 border-t border-dotted border-amber-500/45"
                        >
                            <span className="absolute right-[72px] top-0.5 z-20 rounded bg-surface/90 backdrop-blur-xs px-1 font-mono text-[9px] font-semibold text-amber-500/95 whitespace-nowrap">
                                VAL {fmtPriceVal(volumeProfile.valPrice, isSpot)}
                            </span>
                        </div>
                        {/* dPOC dashed amber line */}
                        <div
                            style={{ top: `${pctOf(volumeProfile.pocPrice)}%` }}
                            className="absolute inset-x-0 border-t border-dashed border-amber-400"
                        >
                            <span className="absolute right-[72px] -top-4 rounded border border-amber-400/60 bg-amber-500/20 px-1.5 py-[1px] font-mono text-[9px] font-bold text-amber-600 dark:text-amber-300 whitespace-nowrap shadow-xs">
                                dPOC {fmtPriceVal(volumeProfile.pocPrice, isSpot)}
                            </span>
                        </div>
                        {/* Right-edge Buy/Sell Volume Profile Histogram */}
                        {volumeProfile.bins.map((bin, bi) => {
                            const yPct = pctOf(bin.price);
                            if (yPct < 0 || yPct > 100) return null;
                            const totalW = Math.max(2, (bin.total / Math.max(1, volumeProfile.maxBin)) * 64);
                            const buyShare = bin.total > 0 ? bin.buy / bin.total : 0.5;
                            const buyW = totalW * buyShare;
                            const sellW = totalW - buyW;
                            const rowH = Math.max(3, Math.floor((chartHeight / volumeProfile.bins.length) * 0.72));
                            return (
                                <div
                                    key={`vp-${bi}`}
                                    style={{ top: `${yPct}%`, height: `${rowH}px`, width: `${totalW}px` }}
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
                {/* Main plot stretching evenly across desktop width */}
                <div
                    ref={scrollRef}
                    onScroll={() => syncHorizontalScroll(scrollRef.current, deltaScrollRef.current)}
                    className="min-w-0 flex-1 overflow-x-auto thin-scrollbar"
                >
                    <div
                        style={{ minWidth: `${minGridW}px` }}
                        className={`flex w-full flex-col ${showPocProfile ? "pr-[68px]" : ""}`}
                    >
                        {/* 1. PRICE PLOT AREA */}
                        <div className="relative w-full" style={{ height: `${chartHeight}px` }}>
                            {/* Horizontal grid lines */}
                            {ticks.map((t, i) => (
                                <div
                                    key={i}
                                    style={{ top: `${(i / 4) * 100}%` }}
                                    className="pointer-events-none absolute inset-x-0 border-t border-dashed border-line-subtle"
                                />
                            ))}

                            {/* Vertical column separators */}
                            <div
                                style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}
                                className="pointer-events-none absolute inset-0 grid"
                            >
                                {bars.map((bar) => (
                                    <div key={`g-${bar.time}`} className="border-r border-dashed border-line-subtle/60 last:border-r-0" />
                                ))}
                            </div>

                            {/* Dashed current LTP line */}
                            {lastBar && (
                                <div
                                    style={{ top: `${ltpTopPct}%` }}
                                    className={`pointer-events-none absolute inset-x-0 z-10 border-t border-dashed ${
                                        ltpBull ? "border-up" : "border-down"
                                    }`}
                                />
                            )}

                            {/* Liquidity Wall horizontal bands (Call/Put OI or high-volume shelves) */}
                            {showLiquidityWall &&
                                liquidityWalls.map((w) => {
                                    const topPctWall = pctOf(w.price);
                                    if (topPctWall < 1 || topPctWall > 99) return null;
                                    const isRes = w.side === "resistance";
                                    const bandH = Math.round(10 + Math.min(1, w.strength || 0.5) * 14);
                                    return (
                                        <div
                                            key={`lw-${w.side}-${w.price}`}
                                            style={{ top: `${topPctWall}%`, height: `${bandH}px` }}
                                            className={`pointer-events-none absolute inset-x-0 z-[5] -translate-y-1/2 flex items-center justify-start pl-2 border-y ${
                                                isRes
                                                    ? "border-rose-500/40 bg-rose-500/10"
                                                    : "border-emerald-500/40 bg-emerald-500/10"
                                            }`}
                                        >
                                            <span
                                                className={`rounded px-1.5 py-[1px] font-mono text-[8.5px] font-bold leading-none whitespace-nowrap opacity-85 ${
                                                    isRes ? "bg-rose-600/80 text-white" : "bg-emerald-600/80 text-white"
                                                }`}
                                            >
                                                {w.label}
                                            </span>
                                        </div>
                                    );
                                })}

                            {/* Equally spaced candles */}
                            <div
                                style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}
                                className="absolute inset-0 grid"
                            >
                                {bars.map((bar, idx) => {
                                    const isSelected = idx === activeIdx;
                                    const topPct = pctOf(bar.high);
                                    const botPct = pctOf(bar.low);
                                    const openPct = pctOf(bar.open);
                                    const closePct = pctOf(bar.close);
                                    const bodyTop = Math.min(openPct, closePct);
                                    const bodyH = Math.max(1.5, Math.abs(closePct - openPct));

                                    const rawPx = Math.max(24, ((botPct - topPct) / 100) * chartHeight);
                                    const rowUnit = isSpot ? 20 : 22;
                                    const maxRows = Math.max(1, Math.min(bar.cells.length, Math.floor(rawPx / rowUnit)));
                                    const visibleCells = showFootprint ? fitCellsToHeight(bar.cells, maxRows) : [];
                                    const clusterH = Math.min(chartHeight - 28, Math.max(rawPx, visibleCells.length * rowUnit));
                                    const centerPx = ((topPct + botPct) / 200) * chartHeight;
                                    const clusterTop = Math.max(22, Math.min(chartHeight - clusterH - 6, centerPx - clusterH / 2));

                                    // AI-Chart-style Big Trades bubbles / pill badges (matching OrderFlowFootprintChart.jsx)
                                    let bigBubbles = [];
                                    if (showBigTrades && bar.cells?.length) {
                                        const isBigOnly = !showFootprint;
                                        const clusterThresh =
                                            avgCellVol *
                                            Math.max(
                                                isBigOnly ? 1.45 : 1.25,
                                                bigTradeMult * (isBigOnly ? 1.15 : 0.98)
                                            );
                                        const isVisBigBar =
                                            avgBarVol > 0 &&
                                            bar.totalVol >= avgBarVol * Math.max(1.22, bigTradeMult * 0.96);
                                        const ranked = [...bar.cells]
                                            .filter((c) => c.totalVol >= clusterThresh)
                                            .sort((a, b) => b.totalVol - a.totalVol);
                                        if (!ranked.length && isVisBigBar) {
                                            const topCell = [...bar.cells].sort((a, b) => b.totalVol - a.totalVol)[0];
                                            if (topCell && topCell.totalVol > 0) ranked.push(topCell);
                                        }
                                        const maxBubbles = isBigOnly ? 2 : 1;
                                        const minSepPct = (26 / Math.max(1, chartHeight)) * 100;
                                        for (const cell of ranked) {
                                            if (bigBubbles.length >= maxBubbles) break;
                                            const pyPct = pctOf(cell.price);
                                            if (bigBubbles.some((p) => Math.abs(p.topPct - pyPct) < minSepPct)) continue;
                                            const ratio = Math.min(1, cell.totalVol / Math.max(1, maxCellVol));
                                            bigBubbles.push({
                                                key: `${bar.time}-${cell.price}`,
                                                topPct: Math.max(6, Math.min(94, pyPct)),
                                                vol: cell.totalVol,
                                                price: cell.price,
                                                isBuy: cell.delta >= 0,
                                                ratio,
                                                size: Math.round((isSpot ? 20 : 22) + ratio * (isSpot ? 12 : 14)),
                                            });
                                        }
                                    }

                                    return (
                                        <button
                                            key={bar.time}
                                            type="button"
                                            onClick={() => onSelectBar?.(idx)}
                                            title={`${fmtIstTime(bar.time, isDaily)} · O ${fmtPriceVal(bar.open, isSpot)} H ${fmtPriceVal(bar.high, isSpot)} L ${fmtPriceVal(bar.low, isSpot)} C ${fmtPriceVal(bar.close, isSpot)} · Vol ${fmtCompact(bar.totalVol)} · Δ ${fmtSignedCompact(bar.delta)}`}
                                            className={`group relative h-full w-full text-left transition-colors cursor-pointer ${
                                                isSelected ? "bg-brand-soft/30" : "hover:bg-surface-hover/25"
                                            }`}
                                        >
                                            {/* Candle Wick */}
                                            <div
                                                style={{
                                                    top: `${topPct}%`,
                                                    height: `${Math.max(1.5, botPct - topPct)}%`,
                                                }}
                                                className={`pointer-events-none absolute left-1/2 -translate-x-1/2 rounded-full ${
                                                    showFootprint
                                                        ? `w-[2px] ${isClean ? "opacity-45" : "opacity-30"}`
                                                        : "w-[1.5px] opacity-100"
                                                } ${bar.isBull ? "bg-up" : "bg-down"}`}
                                            />

                                            {/* Traditional Candle Body (when Footprint Off) */}
                                            {!showFootprint && (
                                                <div
                                                    style={{
                                                        top: `${bodyTop}%`,
                                                        height: `${Math.max(1.5, bodyH)}%`,
                                                    }}
                                                    className={`pointer-events-none absolute left-1/2 w-[62%] min-w-[4px] max-w-[18px] -translate-x-1/2 rounded-[2px] border ${
                                                        bar.isBull ? "border-up bg-up/90" : "border-down bg-down/90"
                                                    }`}
                                                />
                                            )}

                                            {/* Subtle left-edge candle spine in AI Chart Clean mode */}
                                            {showFootprint && isClean && (
                                                <div
                                                    style={{
                                                        top: `${bodyTop}%`,
                                                        height: `${bodyH}%`,
                                                    }}
                                                    className={`pointer-events-none absolute left-[4px] w-[3px] rounded-full ${
                                                        bar.isBull ? "bg-up" : "bg-down"
                                                    }`}
                                                />
                                            )}

                                            {/* Top per-candle Delta pill above candle (when Delta toggle is ON) */}
                                            {showDelta && (
                                                <div
                                                    style={{
                                                        top: `${Math.max(
                                                            2,
                                                            showFootprint
                                                                ? clusterTop - 19
                                                                : (topPct / 100) * chartHeight - 18
                                                        )}px`,
                                                    }}
                                                    className="pointer-events-none absolute inset-x-0 z-20 flex justify-center"
                                                >
                                                    <span
                                                        className={`inline-flex items-center rounded border px-1 py-[1px] font-mono text-[9px] font-bold tabular-nums leading-none whitespace-nowrap ${
                                                            bar.delta >= 0
                                                                ? "border-emerald-500/50 bg-emerald-500/18 text-emerald-700 dark:text-emerald-300"
                                                                : "border-rose-500/50 bg-rose-500/18 text-rose-700 dark:text-rose-300"
                                                        }`}
                                                    >
                                                        {fmtSignedCompact(bar.delta)}
                                                    </span>
                                                </div>
                                            )}

                                            {/* Footprint Rows (Clean VolumeLens style vs Heatmap block style) */}
                                            {showFootprint && visibleCells.length > 0 && (
                                                <div
                                                    style={{
                                                        top: `${clusterTop}px`,
                                                        height: `${clusterH}px`,
                                                    }}
                                                    className={`pointer-events-none absolute inset-x-[4px] z-10 flex flex-col justify-center ${
                                                        isClean ? "gap-[2px] pl-[4px]" : "gap-[2px]"
                                                    }`}
                                                >
                                                    {visibleCells.map((cell, ci) => {
                                                        if (isClean) {
                                                            // Exact AI Chart VolumeLens Clean Mode: amber POC glow + ▸ pointer, soft imbalance tints
                                                            return (
                                                                <div
                                                                    key={ci}
                                                                    className={`relative grid min-h-[17px] flex-1 grid-cols-2 items-center gap-[2px] rounded-[3px] font-mono tabular-nums leading-none ${
                                                                        isSpot ? "text-micro" : "text-label"
                                                                    } ${
                                                                        cell.isPoc
                                                                            ? "bg-amber-500/18 ring-1 ring-amber-400/90"
                                                                            : ""
                                                                    }`}
                                                                    title={`₹${fmtPriceVal(cell.price, isSpot)} · Sell ${fmtCompact(cell.askVol)} | Buy ${fmtCompact(cell.bidVol)} · Δ ${fmtSignedCompact(cell.delta)}`}
                                                                >
                                                                    {cell.isPoc && (
                                                                        <span
                                                                            aria-hidden="true"
                                                                            className="absolute -left-[6px] top-1/2 -translate-y-1/2 text-micro text-amber-400 leading-none"
                                                                        >
                                                                            ▸
                                                                        </span>
                                                                    )}
                                                                    {/* Left: Sell / Bid */}
                                                                    <span
                                                                        className={`flex h-full items-center justify-end rounded-[2px] px-1 font-bold whitespace-nowrap ${
                                                                            cell.tone === "sell"
                                                                                ? "bg-rose-500/28 text-rose-700 dark:text-rose-200"
                                                                                : cell.isPoc
                                                                                  ? "text-amber-700 dark:text-amber-200"
                                                                                  : "text-fg-secondary"
                                                                        }`}
                                                                    >
                                                                        {fmtCompact(cell.askVol)}
                                                                    </span>
                                                                    {/* Right: Buy / Ask */}
                                                                    <span
                                                                        className={`flex h-full items-center justify-start rounded-[2px] px-1 font-bold whitespace-nowrap ${
                                                                            cell.tone === "buy"
                                                                                ? "bg-emerald-500/28 text-emerald-700 dark:text-emerald-200"
                                                                                : cell.isPoc
                                                                                  ? "text-amber-700 dark:text-amber-200"
                                                                                  : "text-fg-secondary"
                                                                        }`}
                                                                    >
                                                                        {fmtCompact(cell.bidVol)}
                                                                    </span>
                                                                </div>
                                                            );
                                                        }

                                                        // Heatmap filled block mode
                                                        const cellCls =
                                                            cell.tone === "buy"
                                                                ? "bg-emerald-600/92 text-white border-emerald-400/60"
                                                                : cell.tone === "sell"
                                                                  ? "bg-rose-600/90 text-white border-rose-400/60"
                                                                  : "bg-sky-700/82 text-white border-sky-400/35";
                                                        return (
                                                            <div
                                                                key={ci}
                                                                className={`flex min-h-[16px] flex-1 items-center justify-center rounded-[2px] border px-0.5 font-mono font-bold tabular-nums leading-none shadow-xs ${
                                                                    isSpot ? "text-micro" : "text-label"
                                                                } ${cellCls} ${
                                                                    cell.isPoc ? "ring-1 ring-amber-400/90" : ""
                                                                }`}
                                                                title={`₹${fmtPriceVal(cell.price, isSpot)} · Bid ${fmtCompact(cell.bidVol)} | Ask ${fmtCompact(cell.askVol)} · Δ ${fmtSignedCompact(cell.delta)}`}
                                                            >
                                                                <span className="whitespace-nowrap">{fmtCompact(cell.bidVol)}</span>
                                                                <span className="mx-[2px] opacity-55">|</span>
                                                                <span className="whitespace-nowrap">{fmtCompact(cell.askVol)}</span>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}

                                            {/* AI-Chart-style Big Trades: glowing circular bubbles (Candles mode) or sleek corner pill (Footprint mode) */}
                                            {showBigTrades && bigBubbles.length > 0 && (
                                                <div className="pointer-events-none absolute inset-0 z-30">
                                                    {bigBubbles.map((bub) => {
                                                        const bgColor = bub.isBuy ? "#059669" : "#e11d48";
                                                        const haloColor = bub.isBuy
                                                            ? "rgba(16, 185, 129, 0.22)"
                                                            : "rgba(244, 63, 94, 0.22)";
                                                        const haloMidColor = bub.isBuy
                                                            ? "rgba(16, 185, 129, 0.34)"
                                                            : "rgba(244, 63, 94, 0.34)";
                                                        const label = fmtCompact(bub.vol);
                                                        if (showFootprint) {
                                                            return (
                                                                <span
                                                                    key={bub.key}
                                                                    style={{
                                                                        top: `${Math.min(chartHeight - 15, clusterTop + clusterH + 2)}px`,
                                                                        backgroundColor: bgColor,
                                                                    }}
                                                                    title={`Big ${bub.isBuy ? "BUY" : "SELL"} · ₹${fmtPriceVal(bub.price, isSpot)} · Qty ${label}`}
                                                                    className="absolute left-1/2 -translate-x-1/2 rounded-full border border-white/85 px-1.5 py-[1px] font-mono text-[9px] font-extrabold leading-none text-white shadow-sm whitespace-nowrap"
                                                                >
                                                                    BT {label}
                                                                </span>
                                                            );
                                                        }
                                                        return (
                                                            <div
                                                                key={bub.key}
                                                                style={{ top: `${bub.topPct}%` }}
                                                                title={`Big ${bub.isBuy ? "BUY" : "SELL"} · ₹${fmtPriceVal(bub.price, isSpot)} · Qty ${label}`}
                                                                className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center"
                                                            >
                                                                {bub.ratio >= 0.7 && (
                                                                    <span
                                                                        style={{
                                                                            width: `${bub.size + 14}px`,
                                                                            height: `${bub.size + 14}px`,
                                                                            backgroundColor: haloColor,
                                                                        }}
                                                                        className="absolute rounded-full"
                                                                    />
                                                                )}
                                                                {bub.ratio >= 0.35 && (
                                                                    <span
                                                                        style={{
                                                                            width: `${bub.size + 7}px`,
                                                                            height: `${bub.size + 7}px`,
                                                                            backgroundColor: haloMidColor,
                                                                            border: "1px solid rgba(255,255,255,0.45)",
                                                                        }}
                                                                        className="absolute rounded-full"
                                                                    />
                                                                )}
                                                                <span
                                                                    style={{
                                                                        width: `${bub.size}px`,
                                                                        height: `${bub.size}px`,
                                                                        backgroundColor: bgColor,
                                                                        boxShadow: `0 0 8px ${bgColor}`,
                                                                    }}
                                                                    className="relative flex items-center justify-center rounded-full border border-white/90 font-mono text-[8.5px] font-extrabold leading-none text-white tabular-nums whitespace-nowrap"
                                                                >
                                                                    {label}
                                                                </span>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        {/* 2. TIME AXIS ROW */}
                        <div
                            style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}
                            className="grid h-[24px] items-center border-t border-line bg-surface-muted/80"
                        >
                            {bars.map((bar, idx) => {
                                const isSelected = idx === activeIdx;
                                const isFirst = idx === 0;
                                const isLast = idx === bars.length - 1;
                                const nearSelected = !isSelected && Math.abs(idx - activeIdx) < labelStep;
                                const showTick =
                                    showFootprint || isSelected || (!nearSelected && idx % labelStep === 0);
                                const alignCls = !showFootprint
                                    ? isFirst
                                        ? "justify-start pl-1"
                                        : isLast
                                          ? "justify-end pr-1"
                                          : "justify-center"
                                    : "justify-center";
                                return (
                                    <button
                                        key={`t-${bar.time}`}
                                        type="button"
                                        onClick={() => onSelectBar?.(idx)}
                                        className={`relative flex h-full items-center ${alignCls} overflow-visible font-mono text-micro tabular-nums last:border-r-0 cursor-pointer ${
                                            showFootprint ? "border-r border-line-subtle/50" : ""
                                        } ${
                                            isSelected ? "bg-brand-soft font-bold text-brand-text z-10" : "text-fg-subtle hover:text-fg"
                                        }`}
                                    >
                                        {showTick ? (
                                            <span className="whitespace-nowrap px-0.5">{fmtIstTime(bar.time, isDaily)}</span>
                                        ) : null}
                                    </button>
                                );
                            })}
                        </div>

                        {/* 3. PER-CANDLE FOOTPRINT SUMMARY STRIP */}
                        {showCandleFootprint && (
                            <div
                                style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}
                                className="grid h-[54px] border-t border-line bg-surface"
                            >
                                {bars.map((bar, idx) => {
                                    const isSelected = idx === activeIdx;
                                    return (
                                        <button
                                            key={`fp-${bar.time}`}
                                            type="button"
                                            onClick={() => onSelectBar?.(idx)}
                                            className={`flex h-full flex-col justify-center border-r border-line-subtle/50 px-1 text-center last:border-r-0 transition-colors cursor-pointer ${
                                                isSelected ? "bg-brand-soft/60" : "hover:bg-surface-hover/40"
                                            }`}
                                        >
                                            <div className="truncate font-mono text-micro font-bold tabular-nums text-fg leading-tight">
                                                Vol {fmtCompact(bar.totalVol)}
                                            </div>
                                            <div className="mt-0.5 flex items-center justify-center gap-0.5 font-mono text-micro tabular-nums leading-none">
                                                <span className="text-down">{fmtCompact(bar.askVol)}</span>
                                                <span className="text-fg-subtle">/</span>
                                                <span className="text-up">{fmtCompact(bar.bidVol)}</span>
                                            </div>
                                            <div className="mt-0.5 truncate font-mono text-micro tabular-nums text-fg-muted leading-none">
                                                POC {Number(bar.pocPrice).toFixed(0)}
                                            </div>
                                            <div className="mt-1 flex h-[3px] w-full overflow-hidden rounded-full bg-surface-raised">
                                                <div
                                                    style={{ width: `${Math.max(4, Math.min(96, bar.sellPct))}%` }}
                                                    className="h-full bg-down"
                                                />
                                                <div
                                                    style={{ width: `${Math.max(4, Math.min(96, bar.buyPct))}%` }}
                                                    className="h-full bg-up"
                                                />
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        )}

                    </div>
                </div>

                {/* Sticky Right Price Axis */}
                <div className="flex w-[72px] shrink-0 flex-col border-l border-line bg-surface">
                    <div className="relative w-full" style={{ height: `${chartHeight}px` }}>
                        {ticks.map((t, i) => (
                            <span
                                key={i}
                                style={{
                                    top: `${(i / 4) * 100}%`,
                                    transform: i === 0 ? "translateY(2px)" : i === 4 ? "translateY(-100%)" : "translateY(-50%)",
                                }}
                                className="absolute right-1.5 font-mono text-micro tabular-nums text-fg-muted"
                            >
                                {isSpot ? t.toFixed(1) : t.toFixed(2)}
                            </span>
                        ))}
                        {lastBar && (
                            <span
                                style={{ top: `${ltpTopPct}%` }}
                                className={`absolute right-0 z-20 -translate-y-1/2 rounded-l px-1.5 py-0.5 font-mono text-micro font-bold tabular-nums text-white shadow-sm ${
                                    ltpBull ? "bg-emerald-600" : "bg-rose-600"
                                }`}
                            >
                                {isSpot ? lastBar.close.toFixed(1) : lastBar.close.toFixed(2)}
                            </span>
                        )}
                    </div>

                    <div className="flex h-[24px] items-center justify-center border-t border-line font-mono text-micro tabular-nums text-fg-subtle">
                        IST
                    </div>

                    {showCandleFootprint && (
                        <div className="flex h-[54px] flex-col items-center justify-center border-t border-line px-1 text-center font-mono text-micro font-bold uppercase tabular-nums text-fg-subtle leading-tight">
                            <span>Bar</span>
                            <span>Flow</span>
                        </div>
                    )}
                </div>
            </div>

            {/* SEPARATE VOLUMELENS-STYLE PER-CANDLE DELTA TABLE (scroll-synced with Footprint bars) */}
            {showDelta && (
                <DeltaInfoTable
                    bars={bars}
                    activeIdx={activeIdx}
                    onSelectBar={onSelectBar}
                    deltaTitle={deltaTitle}
                    isDaily={isDaily}
                    hasRealVolume={hasRealVolume}
                    externalScrollRef={deltaScrollRef}
                    onScrollSync={() => syncHorizontalScroll(deltaScrollRef.current, scrollRef.current)}
                    syncWidth={minGridW}
                />
            )}
        </div>
    );
}
