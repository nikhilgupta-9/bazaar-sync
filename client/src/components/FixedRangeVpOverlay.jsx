// components/FixedRangeVpOverlay.jsx — Interactive drag-across-candles Fixed Range
// Volume Profile (FRVP) overlay directly on top of the live native TradingView chart.
// Uses real OHLCV traded volume with close-location-value Buy/Sell split (honestly
// reports when a spot index has 0 traded volume instead of fabricating volume).

import { useEffect, useRef, useState, useCallback } from "react";
import { FiMove, FiX } from "react-icons/fi";

function fmtVol(v) {
    const n = Number(v) || 0;
    const abs = Math.abs(n);
    const sign = n < 0 ? "−" : "";
    if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(1)}M`;
    if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(abs >= 1e4 ? 0 : 1)}K`;
    return `${sign}${Math.round(abs)}`;
}

function fmtSigned(v) {
    const n = Number(v) || 0;
    return n > 0 ? `+${fmtVol(n)}` : fmtVol(n);
}

function fmtPrice(p) {
    const n = Number(p) || 0;
    return n >= 1000 ? n.toFixed(1) : n.toFixed(2);
}

function findMainPaneCanvasRect(iframe, expectedW, expectedH) {
    if (!iframe) return null;
    let doc;
    try {
        doc = iframe.contentDocument;
    } catch {
        return null;
    }
    if (!doc) return null;

    let best = null;
    let bestScore = Infinity;
    for (const c of doc.querySelectorAll("canvas")) {
        const r = c.getBoundingClientRect();
        if (r.width < 120 || r.height < 80) continue;
        const dw = Math.abs(r.width - expectedW);
        const dh = Math.abs(r.height - expectedH);
        if (dw < 24 && dh < 24) {
            const score = dw + dh + r.top * 0.01;
            if (score < bestScore) {
                bestScore = score;
                best = r;
            }
        }
    }
    if (best) return best;

    const paneRow = doc.querySelector("table.chart-markup-table tr");
    if (paneRow) {
        for (const td of paneRow.querySelectorAll("td")) {
            const c = td.querySelector("canvas");
            if (!c) continue;
            const r = c.getBoundingClientRect();
            if (r.width > 120 && r.height > 80 && Math.abs(r.width - expectedW) < 40) {
                return r;
            }
        }
    }
    return null;
}

function nearestBarTime(bars, targetMs) {
    if (!bars.length) return targetMs;
    let lo = 0;
    let hi = bars.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (bars[mid].time < targetMs) lo = mid + 1;
        else hi = mid;
    }
    if (lo > 0 && Math.abs(bars[lo - 1].time - targetMs) <= Math.abs(bars[lo].time - targetMs)) {
        return bars[lo - 1].time;
    }
    return bars[lo].time;
}

function computeRangeProfile(bars, rows = 26) {
    if (!bars.length) return null;
    let totalVol = 0;
    let totalBuy = 0;
    let totalSell = 0;
    let lo = Infinity;
    let hi = -Infinity;

    for (const b of bars) {
        const v = Math.max(0, Number(b.volume) || 0);
        totalVol += v;
        if (b.low < lo) lo = b.low;
        if (b.high > hi) hi = b.high;
    }
    if (!(totalVol > 0)) {
        return { noVolume: true, barCount: bars.length, totalVol: 0, netDelta: 0 };
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) {
        const p = bars[0].close;
        return {
            noVolume: false,
            barCount: bars.length,
            bins: [{ price: p, buy: totalVol / 2, sell: totalVol / 2, total: totalVol }],
            pocPrice: p,
            vahPrice: p,
            valPrice: p,
            maxBin: totalVol,
            totalVol,
            netDelta: 0,
            lo: p,
            hi: p,
        };
    }

    const step = (hi - lo) / rows;
    const bins = Array.from({ length: rows }, (_, i) => ({
        price: lo + (i + 0.5) * step,
        buy: 0,
        sell: 0,
        total: 0,
    }));

    for (const b of bars) {
        const v = Math.max(0, Number(b.volume) || 0);
        if (!(v > 0)) continue;
        const span = b.high - b.low;
        const buyRatio =
            span > 0
                ? Math.max(0, Math.min(1, (b.close - b.low) / span))
                : b.close >= b.open
                  ? 0.65
                  : 0.35;
        const barBuy = v * buyRatio;
        const barSell = v - barBuy;
        totalBuy += barBuy;
        totalSell += barSell;

        const loBin = Math.max(0, Math.min(rows - 1, Math.floor((b.low - lo) / step)));
        const hiBin = Math.max(loBin, Math.min(rows - 1, Math.floor((b.high - lo) / step)));
        const count = hiBin - loBin + 1;
        const shareBuy = barBuy / count;
        const shareSell = barSell / count;
        for (let idx = loBin; idx <= hiBin; idx++) {
            bins[idx].buy += shareBuy;
            bins[idx].sell += shareSell;
            bins[idx].total += shareBuy + shareSell;
        }
    }

    let pocIdx = 0;
    let maxBin = 1;
    let sumBin = 0;
    for (let i = 0; i < bins.length; i++) {
        sumBin += bins[i].total;
        if (bins[i].total > bins[pocIdx].total) pocIdx = i;
        if (bins[i].total > maxBin) maxBin = bins[i].total;
    }

    let loIdx = pocIdx;
    let hiIdx = pocIdx;
    let acc = bins[pocIdx].total;
    const target = sumBin * 0.7;
    while (acc < target && (loIdx > 0 || hiIdx < bins.length - 1)) {
        const left = loIdx > 0 ? bins[loIdx - 1].total : -1;
        const right = hiIdx < bins.length - 1 ? bins[hiIdx + 1].total : -1;
        if (right >= left && hiIdx < bins.length - 1) {
            hiIdx++;
            acc += bins[hiIdx].total;
        } else if (loIdx > 0) {
            loIdx--;
            acc += bins[loIdx].total;
        } else {
            break;
        }
    }

    return {
        noVolume: false,
        barCount: bars.length,
        bins,
        pocPrice: bins[pocIdx].price,
        vahPrice: lo + (hiIdx + 1) * step,
        valPrice: lo + loIdx * step,
        maxBin,
        totalVol,
        netDelta: totalBuy - totalSell,
        lo,
        hi,
    };
}

export default function FixedRangeVpOverlay({
    open,
    hostRef,
    containerRef,
    getActiveChart,
    getLoadedBars,
    symbol,
    resolution,
    isDark,
    theme = "dark",
    onClose,
}) {
    const canvasRef = useRef(null);
    const sigRef = useRef("");
    const [paneRect, setPaneRect] = useState(null); // { left, top, plotW, plotH }
    const [selecting, setSelecting] = useState(true);
    const [range, setRange] = useState(null); // { fromMs, toMs }
    const [dragPx, setDragPx] = useState(null); // { startX, curX }
    const [summary, setSummary] = useState(null);
    const lastRectSigRef = useRef("");

    // Reset selection whenever closed or symbol changes
    useEffect(() => {
        if (!open) {
            setRange(null);
            setDragPx(null);
            setSelecting(true);
            setSummary(null);
            sigRef.current = "";
            return;
        }
        setRange(null);
        setDragPx(null);
        setSelecting(true);
        setSummary(null);
        sigRef.current = "";
    }, [open, symbol]);

    const getPaneGeometry = useCallback(() => {
        const hostEl = hostRef?.current;
        const containerEl = containerRef?.current;
        const chart = getActiveChart?.();
        if (!hostEl || !containerEl || !chart) return null;
        const iframe = containerEl.querySelector("iframe");
        if (!iframe) return null;

        let timeScale;
        let panes;
        let pane0;
        let priceScale;
        let pr;
        try {
            timeScale = chart.getTimeScale?.();
            panes = chart.getPanes?.();
            pane0 = panes?.[0];
            priceScale = pane0?.getMainSourcePriceScale?.();
            pr = priceScale?.getVisiblePriceRange?.();
        } catch {
            return null;
        }
        if (!timeScale || !pane0 || !priceScale || !pr || !(pr.to > pr.from)) return null;

        const expectedW = Number(timeScale.width?.()) || 0;
        const expectedH = Number(pane0.getHeight?.()) || 0;
        if (expectedW < 80 || expectedH < 60) return null;

        const rect = findMainPaneCanvasRect(iframe, expectedW, expectedH);
        if (!rect) return null;

        const hostRect = hostEl.getBoundingClientRect();
        const iframeRect = iframe.getBoundingClientRect();
        return {
            left: Math.round(iframeRect.left - hostRect.left + rect.left),
            top: Math.round(iframeRect.top - hostRect.top + rect.top),
            plotW: Math.round(rect.width),
            plotH: Math.round(rect.height),
            timeScale,
            priceScale,
            pr,
        };
    }, [hostRef, containerRef, getActiveChart]);

    // Track pane rect + draw anchored profile on pan/zoom/theme changes
    useEffect(() => {
        if (!open) return;
        let rafId = 0;
        let active = true;
        let lastCheckAt = 0;

        const draw = (nowTs = 0) => {
            if (!active) return;
            rafId = requestAnimationFrame(draw);
            if (nowTs - lastCheckAt < 90) return;
            lastCheckAt = nowTs;

            const geo = getPaneGeometry();
            if (!geo) return;

            const rectSig = `${geo.left}|${geo.top}|${geo.plotW}|${geo.plotH}`;
            if (rectSig !== lastRectSigRef.current) {
                lastRectSigRef.current = rectSig;
                setPaneRect({ left: geo.left, top: geo.top, plotW: geo.plotW, plotH: geo.plotH });
            }

            const canvas = canvasRef.current;
            if (!canvas) return;

            const { plotW, plotH, timeScale, priceScale, pr } = geo;
            const bars = getLoadedBars?.() || [];
            const barSpacing = Number(timeScale.barSpacing?.()) || 6;
            const rightOffset = Number(timeScale.rightOffset?.()) || 0;
            const isInverted = typeof priceScale.isInverted === "function" ? !!priceScale.isInverted() : false;
            const isLog = typeof priceScale.getMode === "function" ? priceScale.getMode() === 1 : false;

            const sig = [
                geo.left, geo.top, plotW, plotH,
                pr.from.toFixed(4), pr.to.toFixed(4),
                barSpacing.toFixed(2), rightOffset.toFixed(2),
                bars.length, bars[bars.length - 1]?.time || 0,
                range?.fromMs || 0, range?.toMs || 0,
                dragPx ? `${Math.round(dragPx.startX)}-${Math.round(dragPx.curX)}` : "",
                isInverted ? 1 : 0, isLog ? 1 : 0, isDark ? 1 : 0, theme, resolution,
            ].join("|");
            if (sig === sigRef.current) return;
            sigRef.current = sig;

            canvas.style.left = `${geo.left}px`;
            canvas.style.top = `${geo.top}px`;
            canvas.style.width = `${plotW}px`;
            canvas.style.height = `${plotH}px`;

            const dpr = Math.min(2, window.devicePixelRatio || 1);
            const needW = Math.round(plotW * dpr);
            const needH = Math.round(plotH * dpr);
            if (canvas.width !== needW || canvas.height !== needH) {
                canvas.width = needW;
                canvas.height = needH;
            }

            const ctx = canvas.getContext("2d");
            if (!ctx) return;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, plotW, plotH);

            const accentAmber = "#f59e0b";
            const buyCol = theme === "ocean" ? "#14b8a6" : "#10b981";
            const sellCol = theme === "light" ? "#e11d48" : "#f43f5e";
            const fontStack = '"Inter", -apple-system, BlinkMacSystemFont, sans-serif';

            // Active rubber-band drag preview
            if (dragPx) {
                const x1 = Math.max(0, Math.min(plotW, Math.min(dragPx.startX, dragPx.curX)));
                const x2 = Math.max(0, Math.min(plotW, Math.max(dragPx.startX, dragPx.curX)));
                const w = Math.max(2, x2 - x1);
                ctx.fillStyle = "rgba(245, 158, 11, 0.14)";
                ctx.fillRect(x1, 0, w, plotH);
                ctx.save();
                ctx.setLineDash([4, 4]);
                ctx.strokeStyle = accentAmber;
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(x1 + 0.5, 0);
                ctx.lineTo(x1 + 0.5, plotH);
                ctx.moveTo(x2 - 0.5, 0);
                ctx.lineTo(x2 - 0.5, plotH);
                ctx.stroke();
                ctx.restore();
                return;
            }

            if (!range || !bars.length) return;

            const loT = Math.min(range.fromMs, range.toMs);
            const hiT = Math.max(range.fromMs, range.toMs);
            const slice = bars.filter((b) => b.time >= loT && b.time <= hiT);
            if (!slice.length) return;

            const prof = computeRangeProfile(slice, plotH < 240 ? 18 : 26);
            if (!prof) return;

            // Project left & right X from timestamps
            const xOfSec = (sec) => {
                let bestX = null;
                let bestDiff = Infinity;
                const stepPx = Math.max(2, Math.min(4, barSpacing * 0.4));
                for (let x = 0; x <= plotW; x += stepPx) {
                    let t;
                    try {
                        t = timeScale.coordinateToTime(x);
                    } catch {
                        break;
                    }
                    if (t == null || !Number.isFinite(t)) continue;
                    const diff = Math.abs(t - sec);
                    if (diff < bestDiff) {
                        bestDiff = diff;
                        bestX = x;
                    }
                }
                return bestX;
            };

            const firstBarSec = Math.floor(slice[0].time / 1000);
            const lastBarSec = Math.floor(slice[slice.length - 1].time / 1000);
            const xStartRaw = xOfSec(firstBarSec);
            const xEndRaw = xOfSec(lastBarSec);
            if (xStartRaw == null && xEndRaw == null) return;

            const padHalf = Math.max(4, barSpacing * 0.5);
            const xLeft = Math.max(0, Math.min(xStartRaw ?? 0, xEndRaw ?? plotW) - padHalf);
            const xRight = Math.min(plotW, Math.max(xStartRaw ?? 0, xEndRaw ?? plotW) + padHalf);
            const rangeW = Math.max(24, xRight - xLeft);

            // Outer translucent range box & vertical dashed anchors
            ctx.fillStyle = isDark ? "rgba(245, 158, 11, 0.06)" : "rgba(245, 158, 11, 0.05)";
            ctx.fillRect(xLeft, 0, rangeW, plotH);

            ctx.save();
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = isDark ? "rgba(245, 158, 11, 0.72)" : "rgba(217, 119, 6, 0.72)";
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.moveTo(xLeft + 0.5, 0);
            ctx.lineTo(xLeft + 0.5, plotH);
            ctx.moveTo(xRight - 0.5, 0);
            ctx.lineTo(xRight - 0.5, plotH);
            ctx.stroke();
            ctx.restore();

            if (prof.noVolume) {
                setSummary({ noVolume: true, barCount: prof.barCount, xMid: (xLeft + xRight) / 2 });
                return;
            }

            const logFrom = isLog ? Math.log(Math.max(1e-6, pr.from)) : 0;
            const logSpan = isLog ? Math.max(1e-6, Math.log(Math.max(1e-6, pr.to)) - logFrom) : 1;
            const linSpan = Math.max(1e-6, pr.to - pr.from);
            const yOf = (price) => {
                const norm = isLog
                    ? (Math.log(Math.max(1e-6, price)) - logFrom) / logSpan
                    : (price - pr.from) / linSpan;
                return isInverted ? norm * plotH : (1 - norm) * plotH;
            };

            const vahY = yOf(prof.vahPrice);
            const valY = yOf(prof.valPrice);
            const vaTop = Math.min(vahY, valY);
            const vaH = Math.max(2, Math.abs(valY - vahY));

            // 70% Value Area tint
            ctx.fillStyle = isDark ? "rgba(59, 130, 246, 0.10)" : "rgba(59, 130, 246, 0.08)";
            ctx.fillRect(xLeft, vaTop, rangeW, vaH);

            // Horizontal Buy / Sell Volume Histogram inside selected range
            const maxBarW = Math.max(22, rangeW * 0.88);
            const rowCount = prof.bins.length;
            const stepP = rowCount > 1 ? Math.abs(prof.bins[1].price - prof.bins[0].price) : 1;
            const approxRowH = Math.max(2, Math.abs(yOf(prof.lo) - yOf(prof.lo + stepP)) - 1.5);

            for (const bin of prof.bins) {
                if (!(bin.total > 0)) continue;
                const yMid = yOf(bin.price);
                if (yMid < -approxRowH || yMid > plotH + approxRowH) continue;
                const totW = (bin.total / Math.max(1, prof.maxBin)) * maxBarW;
                const buyW = (bin.buy / Math.max(1, bin.total)) * totW;
                const sellW = totW - buyW;
                const isPoc = Math.abs(bin.price - prof.pocPrice) < 1e-6;
                const inVa = bin.price >= prof.valPrice && bin.price <= prof.vahPrice;

                ctx.fillStyle = isPoc
                    ? "rgba(245, 158, 11, 0.92)"
                    : inVa
                      ? isDark ? "rgba(16, 185, 129, 0.68)" : "rgba(16, 185, 129, 0.56)"
                      : isDark ? "rgba(16, 185, 129, 0.36)" : "rgba(16, 185, 129, 0.30)";
                ctx.fillRect(xLeft + 1, yMid - approxRowH / 2, buyW, approxRowH);

                ctx.fillStyle = isPoc
                    ? "rgba(217, 119, 6, 0.95)"
                    : inVa
                      ? isDark ? "rgba(244, 63, 94, 0.65)" : "rgba(225, 29, 72, 0.52)"
                      : isDark ? "rgba(244, 63, 94, 0.34)" : "rgba(225, 29, 72, 0.28)";
                ctx.fillRect(xLeft + 1 + buyW, yMid - approxRowH / 2, sellW, approxRowH);
            }

            // VAH / VAL dashed lines
            ctx.save();
            ctx.setLineDash([3, 3]);
            ctx.strokeStyle = isDark ? "rgba(96, 165, 250, 0.85)" : "rgba(37, 99, 235, 0.78)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(xLeft, Math.round(vahY) + 0.5);
            ctx.lineTo(xRight, Math.round(vahY) + 0.5);
            ctx.moveTo(xLeft, Math.round(valY) + 0.5);
            ctx.lineTo(xRight, Math.round(valY) + 0.5);
            ctx.stroke();
            ctx.restore();

            // Bold POC line + crisp label
            const pocY = Math.round(yOf(prof.pocPrice)) + 0.5;
            ctx.strokeStyle = accentAmber;
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.moveTo(xLeft, pocY);
            ctx.lineTo(xRight, pocY);
            ctx.stroke();

            if (pocY > 24 && pocY < plotH - 14) {
                const pocTxt = `POC ${fmtPrice(prof.pocPrice)}`;
                ctx.font = `700 10px ${fontStack}`;
                const tw = ctx.measureText(pocTxt).width + 10;
                const bx = Math.min(plotW - tw - 4, Math.max(4, xRight - tw - 4));
                ctx.fillStyle = accentAmber;
                ctx.beginPath();
                if (typeof ctx.roundRect === "function") ctx.roundRect(bx, pocY - 9, tw, 18, 4);
                else ctx.rect(bx, pocY - 9, tw, 18);
                ctx.fill();
                ctx.fillStyle = "#111827";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText(pocTxt, bx + tw / 2, pocY + 0.5);
            }

            // Store summary for the floating control pill
            setSummary({
                noVolume: false,
                barCount: prof.barCount,
                totalVol: prof.totalVol,
                netDelta: prof.netDelta,
                pocPrice: prof.pocPrice,
                buyColor: buyCol,
                sellColor: sellCol,
                xMid: Math.max(110, Math.min(plotW - 110, (xLeft + xRight) / 2)),
            });
        };

        rafId = requestAnimationFrame(draw);
        return () => {
            active = false;
            cancelAnimationFrame(rafId);
        };
    }, [open, getPaneGeometry, getLoadedBars, range, dragPx, isDark, theme, resolution]);

    const handlePointerDown = (e) => {
        if (!selecting || !paneRect) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const r = e.currentTarget.getBoundingClientRect();
        const x = Math.max(0, Math.min(paneRect.plotW, e.clientX - r.left));
        setDragPx({ startX: x, curX: x });
    };

    const handlePointerMove = (e) => {
        if (!dragPx || !paneRect) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        const x = Math.max(0, Math.min(paneRect.plotW, e.clientX - r.left));
        setDragPx((prev) => (prev ? { ...prev, curX: x } : null));
    };

    const handlePointerUp = (e) => {
        if (!dragPx || !paneRect) return;
        e.currentTarget.releasePointerCapture?.(e.pointerId);
        const geo = getPaneGeometry();
        const bars = getLoadedBars?.() || [];
        const x1 = Math.min(dragPx.startX, dragPx.curX);
        const x2 = Math.max(dragPx.startX, dragPx.curX);
        setDragPx(null);

        if (!geo || !bars.length || x2 - x1 < 8) return;
        let t1;
        let t2;
        try {
            t1 = geo.timeScale.coordinateToTime(x1);
            t2 = geo.timeScale.coordinateToTime(x2);
        } catch {
            return;
        }
        if (t1 == null || t2 == null || !Number.isFinite(t1) || !Number.isFinite(t2)) return;

        const fromMs = nearestBarTime(bars, Math.min(t1, t2) * 1000);
        const toMs = nearestBarTime(bars, Math.max(t1, t2) * 1000);
        if (fromMs === toMs) return;

        sigRef.current = "";
        setRange({ fromMs, toMs });
        setSelecting(false);
    };

    if (!open) return null;

    return (
        <>
            <canvas
                ref={canvasRef}
                aria-hidden="true"
                className="pointer-events-none absolute z-[6]"
            />

            {/* Transparent drag-capture layer only while user is choosing a range */}
            {selecting && paneRect && (
                <div
                    role="application"
                    aria-label="Drag across candles to draw Fixed Range Volume Profile"
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={() => setDragPx(null)}
                    style={{
                        left: `${paneRect.left}px`,
                        top: `${paneRect.top}px`,
                        width: `${paneRect.plotW}px`,
                        height: `${paneRect.plotH}px`,
                    }}
                    className="absolute z-[7] cursor-crosshair touch-none"
                />
            )}

            {/* Floating status / control bar */}
            {selecting ? (
                <div className="tv-popup pointer-events-auto absolute left-1/2 top-3 z-[8] flex max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-2 rounded-full border-amber-500/50 px-3 py-1.5 text-xs font-medium shadow-lg">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                    <span className="truncate">Drag across candles for Fixed Range VP</span>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close Fixed Range VP"
                        className="ml-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full hover:bg-surface-hover cursor-pointer"
                    >
                        <FiX size={12} />
                    </button>
                </div>
            ) : summary ? (
                <div className="tv-popup pointer-events-auto absolute left-1/2 top-3 z-[8] flex max-w-[calc(100%-16px)] -translate-x-1/2 flex-wrap items-center justify-center gap-x-2.5 gap-y-1 rounded-xl px-3 py-1.5 text-xs tabular-nums shadow-lg">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-amber-500">
                        <span className="h-2 w-2 rounded-[2px] bg-amber-500" />
                        <span>FRVP</span>
                    </span>
                    {summary.noVolume ? (
                        <span style={{ color: "var(--tv-tb-text-muted)" }}>
                            No traded volume ({summary.barCount} bars) — use Future, Option, or Stock
                        </span>
                    ) : (
                        <>
                            <span style={{ color: "var(--tv-tb-text-muted)" }}>{summary.barCount} bars</span>
                            <span>Vol {fmtVol(summary.totalVol)}</span>
                            <span
                                className="font-semibold"
                                style={{ color: summary.netDelta >= 0 ? summary.buyColor : summary.sellColor }}
                            >
                                Δ {fmtSigned(summary.netDelta)}
                            </span>
                            <span className="font-semibold text-amber-500">POC {fmtPrice(summary.pocPrice)}</span>
                        </>
                    )}
                    <button
                        type="button"
                        onClick={() => {
                            setRange(null);
                            setSummary(null);
                            setSelecting(true);
                            sigRef.current = "";
                        }}
                        className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-micro font-semibold cursor-pointer hover:opacity-90"
                        style={{ borderColor: "var(--tv-tb-divider)", color: "var(--tv-tb-text)" }}
                    >
                        <FiMove size={10} />
                        <span>Re-drag</span>
                    </button>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Remove Fixed Range VP"
                        className="inline-flex h-5 w-5 items-center justify-center rounded-md hover:bg-surface-hover cursor-pointer"
                    >
                        <FiX size={12} />
                    </button>
                </div>
            ) : null}
        </>
    );
}
