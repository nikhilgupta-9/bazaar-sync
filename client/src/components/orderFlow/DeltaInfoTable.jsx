// components/orderFlow/DeltaInfoTable.jsx — VolumeLens-style per-candle Delta information table.
// Renders clean written metrics (Delta, Delta %, CVD, Volume, Buy/Sell) aligned per candle
// with NO histogram/volume bars, sticky row labels, soft polarity tinting, and auto-scroll.
import { useEffect, useMemo, useRef } from "react";
import { fmtCompact, fmtIstTime, fmtSignedCompact } from "../../utils/footprintCalc";

export default function DeltaInfoTable({
    bars = [],
    activeIdx = -1,
    onSelectBar,
    deltaTitle = "Delta Indicator",
    isDaily = false,
    hasRealVolume = true,
    externalScrollRef = null,
    onScrollSync = null,
    minColPx = 68,
    syncWidth = null,
    projectedColumns = null, // [{ idx, x, width }] — aligns each column directly beneath its exact candle
}) {
    const localScrollRef = useRef(null);
    const scrollRef = externalScrollRef || localScrollRef;

    // Compute per-candle Delta %, running session CVD, and max |Delta| for soft VolumeLens tinting
    const { rows, netDelta, maxAbsDelta } = useMemo(() => {
        let cvd = 0;
        let maxAbs = 1;
        const computed = [];
        for (let idx = 0; idx < bars.length; idx++) {
            const b = bars[idx];
            const delta = Math.round(Number(b.delta) || 0);
            const vol = Math.max(0, Math.round(Number(b.totalVol) || 0));
            const buyVol = Math.round(Number(b.bidVol) || 0);
            const sellVol = Math.round(Number(b.askVol) || 0);
            const deltaPct = vol > 0 ? (delta / vol) * 100 : 0;
            cvd += delta;
            if (Math.abs(delta) > maxAbs) maxAbs = Math.abs(delta);
            computed.push({
                idx,
                time: b.time,
                delta,
                deltaPct,
                cvd,
                vol,
                buyVol,
                sellVol,
            });
        }
        return { rows: computed, netDelta: cvd, maxAbsDelta: maxAbs };
    }, [bars]);

    useEffect(() => {
        if (projectedColumns) return undefined;
        const el = scrollRef.current;
        if (!el || onScrollSync) return undefined;
        const raf = requestAnimationFrame(() => {
            el.scrollLeft = el.scrollWidth;
        });
        return () => cancelAnimationFrame(raf);
    }, [bars.length, scrollRef, onScrollSync, projectedColumns]);

    if (!rows.length) return null;

    const resolvedActiveIdx = activeIdx >= 0 && activeIdx < rows.length ? activeIdx : rows.length - 1;
    const activeRow = rows[resolvedActiveIdx] || null;
    const minGridW = syncWidth != null ? syncWidth : rows.length * minColPx;

    const renderCellContent = (r, isSelected, colStyle = undefined, extraCls = "") => {
        const isPos = r.delta >= 0;
        const strength = Math.min(1, Math.abs(r.delta) / Math.max(1, maxAbsDelta));
        const tintAlpha = 0.08 + strength * 0.24;
        const deltaBg = isPos
            ? `rgba(16, 185, 129, ${tintAlpha.toFixed(2)})`
            : `rgba(244, 63, 94, ${tintAlpha.toFixed(2)})`;
        const cvdPos = r.cvd >= 0;
        return (
            <button
                key={`dt-${r.time}`}
                type="button"
                style={colStyle}
                onClick={() => onSelectBar?.(r.idx)}
                title={`${fmtIstTime(r.time, isDaily)} · Δ ${fmtSignedCompact(r.delta)} (${r.deltaPct.toFixed(1)}%) · CVD ${fmtSignedCompact(r.cvd)} · Vol ${fmtCompact(r.vol)} · Buy ${fmtCompact(r.buyVol)} / Sell ${fmtCompact(r.sellVol)}`}
                className={`flex flex-col border-r border-line-subtle/50 text-center last:border-r-0 transition-colors cursor-pointer font-mono tabular-nums ${
                    isSelected ? "ring-1 ring-inset ring-brand-border z-10" : "hover:brightness-110"
                } ${extraCls}`}
            >
                <div
                    className={`flex h-[24px] w-full items-center justify-center border-b border-line-subtle px-1 text-micro whitespace-nowrap ${
                        isSelected ? "bg-brand-soft font-bold text-brand-text" : "bg-surface-muted/40 text-fg-subtle"
                    }`}
                >
                    {fmtIstTime(r.time, isDaily)}
                </div>
                <div
                    style={{ backgroundColor: deltaBg }}
                    className={`flex h-[26px] w-full items-center justify-center border-b border-line-subtle px-1 text-[10.5px] font-bold whitespace-nowrap ${
                        isPos ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"
                    }`}
                >
                    {fmtSignedCompact(r.delta)}
                </div>
                <div
                    className={`flex h-[24px] w-full items-center justify-center border-b border-line-subtle px-1 text-micro font-semibold whitespace-nowrap ${
                        isPos ? "text-up" : "text-down"
                    }`}
                >
                    {r.deltaPct >= 0 ? "+" : ""}
                    {r.deltaPct.toFixed(1)}%
                </div>
                <div
                    className={`flex h-[24px] w-full items-center justify-center border-b border-line-subtle px-1 text-micro font-bold whitespace-nowrap ${
                        cvdPos ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                    }`}
                >
                    {fmtSignedCompact(r.cvd)}
                </div>
                <div className="flex h-[24px] w-full items-center justify-center border-b border-line-subtle px-1 text-micro font-semibold text-fg whitespace-nowrap">
                    {fmtCompact(r.vol)}
                </div>
                <div className="flex h-[24px] w-full items-center justify-center gap-0.5 px-0.5 text-[9.5px] whitespace-nowrap">
                    <span className="font-semibold text-up">{fmtCompact(r.buyVol)}</span>
                    <span className="text-fg-subtle">/</span>
                    <span className="font-semibold text-down">{fmtCompact(r.sellVol)}</span>
                </div>
            </button>
        );
    };

    return (
        <div className="flex w-full min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-surface">
            {/* Fixed Header Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-muted/70 px-3 py-1.5">
                <div className="flex items-center gap-2 min-w-0">
                    <span className="truncate text-micro font-bold uppercase tracking-wider text-fg-muted">
                        {deltaTitle}
                        {!hasRealVolume && " · Activity Proxy"}
                    </span>
                    <span
                        className={`rounded px-1.5 py-0.5 font-mono text-micro font-bold tabular-nums whitespace-nowrap ${
                            netDelta >= 0 ? "bg-emerald-500/15 text-up" : "bg-rose-500/15 text-down"
                        }`}
                    >
                        CVD {fmtSignedCompact(netDelta)}
                    </span>
                </div>
                {activeRow && (
                    <span
                        className={`font-mono text-micro font-bold tabular-nums whitespace-nowrap ${
                            activeRow.delta >= 0 ? "text-up" : "text-down"
                        }`}
                    >
                        {fmtIstTime(activeRow.time, isDaily)} · Δ {fmtSignedCompact(activeRow.delta)} ({activeRow.deltaPct >= 0 ? "+" : ""}
                        {activeRow.deltaPct.toFixed(1)}%)
                    </span>
                )}
            </div>

            {/* VolumeLens-style Per-Candle Matrix with Sticky Left Labels */}
            {projectedColumns ? (
                <div className="relative h-[146px] w-full overflow-hidden">
                    {projectedColumns.map((pc) => {
                        const r = rows[pc.idx];
                        if (!r) return null;
                        return renderCellContent(
                            r,
                            pc.idx === resolvedActiveIdx,
                            {
                                left: `${pc.x}px`,
                                width: `${pc.width}px`,
                            },
                            "absolute top-0 -translate-x-1/2 border-l border-line-subtle/50 bg-surface"
                        );
                    })}
                    {/* Solid left row-label column positioned cleanly above projected columns */}
                    <div className="pointer-events-none absolute left-0 top-0 z-30 w-[82px] border-r border-line bg-surface font-mono text-micro font-bold text-fg-muted shadow-[2px_0_6px_rgba(0,0,0,0.14)]">
                        <div className="flex h-[24px] items-center border-b border-line-subtle px-2.5 text-fg-subtle whitespace-nowrap">
                            Time
                        </div>
                        <div className="flex h-[26px] items-center border-b border-line-subtle px-2.5 whitespace-nowrap">
                            Delta (Δ)
                        </div>
                        <div className="flex h-[24px] items-center border-b border-line-subtle px-2.5 whitespace-nowrap">
                            Delta %
                        </div>
                        <div className="flex h-[24px] items-center border-b border-line-subtle px-2.5 whitespace-nowrap">
                            CVD
                        </div>
                        <div className="flex h-[24px] items-center border-b border-line-subtle px-2.5 whitespace-nowrap">
                            Volume
                        </div>
                        <div className="flex h-[24px] items-center px-2.5 whitespace-nowrap">
                            B / S
                        </div>
                    </div>
                </div>
            ) : (
                <div className="flex w-full min-w-0 overflow-hidden">
                    {/* Sticky row labels column */}
                    <div className="relative z-30 w-[82px] shrink-0 border-r border-line bg-surface font-mono text-micro font-bold text-fg-muted shadow-[2px_0_6px_rgba(0,0,0,0.12)]">
                        <div className="flex h-[24px] items-center border-b border-line-subtle px-2.5 text-fg-subtle whitespace-nowrap">
                            Time
                        </div>
                        <div className="flex h-[26px] items-center border-b border-line-subtle px-2.5 whitespace-nowrap">
                            Delta (Δ)
                        </div>
                        <div className="flex h-[24px] items-center border-b border-line-subtle px-2.5 whitespace-nowrap">
                            Delta %
                        </div>
                        <div className="flex h-[24px] items-center border-b border-line-subtle px-2.5 whitespace-nowrap">
                            CVD
                        </div>
                        <div className="flex h-[24px] items-center border-b border-line-subtle px-2.5 whitespace-nowrap">
                            Volume
                        </div>
                        <div className="flex h-[24px] items-center px-2.5 whitespace-nowrap">
                            B / S
                        </div>
                    </div>

                    {/* Horizontally scrollable per-candle columns */}
                    <div
                        ref={scrollRef}
                        onScroll={onScrollSync || undefined}
                        className="min-w-0 flex-1 overflow-x-auto thin-scrollbar"
                    >
                        <div
                            style={{
                                minWidth: `${minGridW}px`,
                                gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))`,
                            }}
                            className="grid w-full"
                        >
                            {rows.map((r) => renderCellContent(r, r.idx === resolvedActiveIdx))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
