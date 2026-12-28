// components/orderFlow/FootprintCandleChart.jsx — AI Chart (VolumeLens Clean) & Heatmap
// Bid x Ask Footprint + Candlestick Chart with amber POC pointer, aligned per-candle
// Bar Flow summary, and explicit NUMERIC per-candle Delta bars.
import { useMemo, useRef, useEffect } from "react";
import { fmtCompact, fmtIstTime, fmtPriceVal, fmtSignedCompact } from "../../utils/footprintCalc";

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
    viewMode = "clean", // "clean" (AI Chart VolumeLens style) | "heatmap" (filled Bid|Ask blocks)
    isDaily = false,
    isSpot = false,
    selectedIndex = -1,
    onSelectBar,
    deltaTitle = "Delta Indicator",
    showCandleFootprint = true,
    chartHeight = 320,
    deltaHeight = 76,
    hasRealVolume = true,
}) {
    const scrollRef = useRef(null);
    const isClean = viewMode === "clean";

    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const raf = requestAnimationFrame(() => {
            el.scrollLeft = el.scrollWidth;
        });
        return () => cancelAnimationFrame(raf);
    }, [bars.length, showFootprint, viewMode]);

    const { priceMin, priceMax, ticks, maxAbsDelta } = useMemo(() => {
        if (!bars.length) {
            return { priceMin: 0, priceMax: 100, ticks: [100, 75, 50, 25, 0], maxAbsDelta: 1 };
        }
        let lo = Infinity;
        let hi = -Infinity;
        let mad = 1;
        for (const b of bars) {
            if (b.low < lo) lo = b.low;
            if (b.high > hi) hi = b.high;
            const ad = Math.abs(b.delta || 0);
            if (ad > mad) mad = ad;
        }
        const rawSpan = Math.max(0.5, hi - lo);
        const pad = rawSpan * 0.12;
        const pMin = Math.max(0, lo - pad);
        const pMax = hi + pad;
        const span = Math.max(0.5, pMax - pMin);
        const tk = [0, 0.25, 0.5, 0.75, 1].map((r) => pMax - span * r);
        return { priceMin: pMin, priceMax: pMax, ticks: tk, maxAbsDelta: mad };
    }, [bars]);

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

    const minColPx = showFootprint ? (isSpot ? 78 : 80) : showCandleFootprint ? 64 : 38;
    const minGridW = bars.length * minColPx;

    return (
        <div className="flex w-full min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface-muted/30">
            <div className="flex w-full min-w-0 flex-1 overflow-hidden">
                {/* Main plot stretching evenly across desktop width */}
                <div ref={scrollRef} className="min-w-0 flex-1 overflow-x-auto thin-scrollbar">
                    <div style={{ minWidth: `${minGridW}px` }} className="flex w-full flex-col">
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

                                    return (
                                        <button
                                            key={bar.time}
                                            type="button"
                                            onClick={() => onSelectBar?.(idx)}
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
                                                className={`pointer-events-none absolute left-1/2 w-[2px] -translate-x-1/2 rounded-full ${
                                                    showFootprint ? (isClean ? "opacity-45" : "opacity-30") : "opacity-100"
                                                } ${bar.isBull ? "bg-up" : "bg-down"}`}
                                            />

                                            {/* Traditional Candle Body (when Footprint Off) */}
                                            {!showFootprint && (
                                                <div
                                                    style={{
                                                        top: `${bodyTop}%`,
                                                        height: `${bodyH}%`,
                                                    }}
                                                    className={`pointer-events-none absolute left-1/2 w-[42%] max-w-[26px] -translate-x-1/2 rounded-[2px] border ${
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

                                            {/* Top AI-Chart-style Δ micro pill above candle */}
                                            {showFootprint && (
                                                <div
                                                    style={{ top: `${Math.max(2, clusterTop - 19)}px` }}
                                                    className="pointer-events-none absolute inset-x-0 z-20 flex justify-center"
                                                >
                                                    <span
                                                        className={`inline-flex items-center rounded border px-1.5 py-[1px] font-mono text-micro font-bold tabular-nums leading-none whitespace-nowrap ${
                                                            bar.delta >= 0
                                                                ? "border-emerald-500/50 bg-emerald-500/15 text-up"
                                                                : "border-rose-500/50 bg-rose-500/15 text-down"
                                                        }`}
                                                    >
                                                        Δ {fmtSignedCompact(bar.delta)}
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
                                return (
                                    <button
                                        key={`t-${bar.time}`}
                                        type="button"
                                        onClick={() => onSelectBar?.(idx)}
                                        className={`flex h-full items-center justify-center border-r border-line-subtle/50 font-mono text-micro tabular-nums last:border-r-0 cursor-pointer ${
                                            isSelected ? "bg-brand-soft font-bold text-brand-text" : "text-fg-subtle hover:text-fg"
                                        }`}
                                    >
                                        {fmtIstTime(bar.time, isDaily)}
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

                        {/* 4. DELTA INDICATOR WITH EXPLICIT NUMERIC PER-CANDLE DELTA */}
                        <div className="border-t border-line bg-surface-muted/45">
                            <div className="flex h-[22px] items-center justify-between border-b border-line-subtle px-2.5">
                                <span className="truncate text-micro font-bold uppercase tracking-wider text-fg-muted">
                                    {deltaTitle}
                                    {!hasRealVolume && " · Activity Proxy"}
                                </span>
                            </div>

                            <div
                                style={{
                                    gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))`,
                                    height: `${deltaHeight}px`,
                                }}
                                className="grid"
                            >
                                {bars.map((bar, idx) => {
                                    const isSelected = idx === activeIdx;
                                    const isPos = bar.delta >= 0;
                                    const barPct = Math.max(12, Math.round((Math.abs(bar.delta) / Math.max(1, maxAbsDelta)) * 100));
                                    return (
                                        <button
                                            key={`d-${bar.time}`}
                                            type="button"
                                            onClick={() => onSelectBar?.(idx)}
                                            className={`flex h-full flex-col items-center justify-center border-r border-line-subtle/50 px-0.5 py-1 text-center last:border-r-0 transition-colors cursor-pointer ${
                                                isSelected ? "bg-brand-soft/60" : "hover:bg-surface-hover/40"
                                            }`}
                                        >
                                            <div className="relative flex w-full max-w-[26px] flex-1 flex-col">
                                                <div className="flex flex-1 items-end justify-center">
                                                    {isPos && (
                                                        <div
                                                            style={{ height: `${barPct}%` }}
                                                            className="w-full rounded-t-[2px] bg-up"
                                                        />
                                                    )}
                                                </div>
                                                <div className="h-[1px] w-full bg-line-strong" />
                                                <div className="flex flex-1 items-start justify-center">
                                                    {!isPos && (
                                                        <div
                                                            style={{ height: `${barPct}%` }}
                                                            className="w-full rounded-b-[2px] bg-down"
                                                        />
                                                    )}
                                                </div>
                                            </div>
                                            <div
                                                className={`mt-1 font-mono text-micro font-bold tabular-nums leading-none whitespace-nowrap ${
                                                    isPos ? "text-up" : "text-down"
                                                }`}
                                            >
                                                {fmtSignedCompact(bar.delta)}
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                </div>

                {/* Sticky Right Price + Delta Axis */}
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
                                    ltpBull ? "bg-up" : "bg-down"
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

                    <div className="flex h-[22px] items-center justify-center border-t border-line bg-surface-muted/45 font-mono text-micro font-bold uppercase tabular-nums text-fg-subtle">
                        Δ
                    </div>
                    <div
                        style={{ height: `${deltaHeight}px` }}
                        className="flex flex-col justify-between bg-surface-muted/45 px-1.5 py-1 text-right font-mono text-micro tabular-nums text-fg-subtle"
                    >
                        <span className="text-up">+{fmtCompact(maxAbsDelta)}</span>
                        <span>0</span>
                        <span className="pb-2.5 text-down">-{fmtCompact(maxAbsDelta)}</span>
                    </div>
                </div>
            </div>
        </div>
    );
}
