// components/PrevDayLast15mOverlay.jsx — Highlights the last 15-minute closing candle
// (15:15–15:30 IST) of every intraday trading day in bright crisp YELLOW so traders can
// instantly spot institutional closing ranges on the Sector Rotation chart page.
//
// Synced at 60fps with TradingView pan/drag/scroll/zoom.
// Hides cleanly on daily+ timeframes (1D/1W/1M) and when TradingView dialogs are open.

import { useEffect, useRef, useState } from "react";
import { FiEye, FiEyeOff, FiX } from "react-icons/fi";
import { hasOpenIframeDialog, getLegendRowTop, getLegendChipColors } from "./overlayBadgeRegistry";

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const CLOSE_WINDOW_START_MIN = 15 * 60 + 15; // 15:15 IST
const CLOSE_WINDOW_END_MIN = 15 * 60 + 30;   // 15:30 IST

function istInfo(ms) {
    const dt = new Date(ms + IST_OFFSET_MS);
    const ymd = dt.toISOString().slice(0, 10);
    const mins = dt.getUTCHours() * 60 + dt.getUTCMinutes();
    return { ymd, mins };
}

function findMainPaneCanvasRect(iframe, expectedW, expectedH) {
    if (!iframe) return null;
    let doc;
    try { doc = iframe.contentDocument; } catch { return null; }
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
            if (score < bestScore) { bestScore = score; best = r; }
        }
    }
    if (best) return best;
    const paneRow = doc.querySelector("table.chart-markup-table tr");
    if (paneRow) {
        for (const td of paneRow.querySelectorAll("td")) {
            const c = td.querySelector("canvas");
            if (!c) continue;
            const r = c.getBoundingClientRect();
            if (r.width > 120 && r.height > 80 && Math.abs(r.width - expectedW) < 40) return r;
        }
    }
    return null;
}

function nearestIdx(arr, target) {
    let lo = 0, hi = arr.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (arr[mid] < target) lo = mid + 1;
        else hi = mid;
    }
    if (lo > 0 && Math.abs(arr[lo - 1] - target) < Math.abs(arr[lo] - target)) return lo - 1;
    return lo;
}

function estimateLegendTopOffset(chart, baseTop, stackOffsetIndex = 0) {
    try {
        const studies = typeof chart.getAllStudies === "function" ? chart.getAllStudies() || [] : [];
        const visibleMainLines = Math.min(4, studies.length);
        return baseTop + 54 + (visibleMainLines + stackOffsetIndex) * 20;
    } catch {
        return baseTop + 74 + stackOffsetIndex * 20;
    }
}

export default function PrevDayLast15mOverlay({
    open = true,
    hostRef,
    containerRef,
    getActiveChart,
    getLoadedBars,
    symbol,
    resolution,
    isDark,
    theme = "dark",
    stackIndex = 0,
    latestOnly = false,
    onClose,
}) {
    const canvasRef = useRef(null);
    const sigRef = useRef("");
    const [hidden, setHidden] = useState(false);
    const [hovered, setHovered] = useState(false);
    const [legendPos, setLegendPos] = useState({ left: 10, top: 114 });
    const [dialogOpen, setDialogOpen] = useState(false);

    useEffect(() => {
        sigRef.current = "";
    }, [symbol, resolution, isDark, theme, open, hidden, stackIndex, latestOnly]);

    useEffect(() => {
        if (!open) return;
        let rafId = 0;
        let active = true;
        let cachedRect = null;
        let lastRectAt = 0;
        let lastDialogAt = 0;
        let lastDialogVal = false;
        let cachedKey = "";
        let cachedSecArr = [];
        let cachedMatchTolSec = 30;
        let cachedTimeToIdx = new Map();
        let cachedGroups = []; // [{ ymd, startIdx, endIdx, high, low }]
        let lastLegendLeft = -1;
        let lastLegendTop = -1;

        const draw = (nowTs = 0) => {
            if (!active) return;
            rafId = requestAnimationFrame(draw);

            const canvas = canvasRef.current;
            const hostEl = hostRef?.current;
            const containerEl = containerRef?.current;
            const chart = getActiveChart?.();
            if (!canvas || !hostEl || !containerEl || !chart) return;
            const iframe = containerEl.querySelector("iframe");
            if (!iframe) return;

            if (nowTs - lastDialogAt > 180) {
                lastDialogAt = nowTs;
                const dOpen = hasOpenIframeDialog(iframe);
                if (dOpen !== lastDialogVal) {
                    lastDialogVal = dOpen;
                    setDialogOpen(dOpen);
                }
            }
            if (lastDialogVal) return;

            let timeScale, panes, pane0, priceScale, pr;
            try {
                timeScale = chart.getTimeScale?.();
                panes = chart.getPanes?.();
                pane0 = panes?.[0];
                priceScale = pane0?.getMainSourcePriceScale?.();
                pr = priceScale?.getVisiblePriceRange?.();
            } catch { return; }
            if (!timeScale || !pane0 || !priceScale || !pr || !(pr.to > pr.from)) return;

            const expectedW = Number(timeScale.width?.()) || 0;
            const expectedH = Number(pane0.getHeight?.()) || 0;
            if (expectedW < 80 || expectedH < 60) return;

            if (!cachedRect || nowTs - lastRectAt > 200 || Math.abs(cachedRect.plotW - expectedW) > 4 || Math.abs(cachedRect.plotH - expectedH) > 4) {
                const paneRect = findMainPaneCanvasRect(iframe, expectedW, expectedH);
                if (!paneRect) return;
                const hostRect = hostEl.getBoundingClientRect();
                const iframeRect = iframe.getBoundingClientRect();
                cachedRect = {
                    left: Math.round(iframeRect.left - hostRect.left + paneRect.left),
                    top: Math.round(iframeRect.top - hostRect.top + paneRect.top),
                    plotW: Math.round(paneRect.width),
                    plotH: Math.round(paneRect.height),
                };
                lastRectAt = nowTs;
            }
            const { left, top, plotW, plotH } = cachedRect;
            if (plotW < 80 || plotH < 60) return;

            const resNum = /^\d+$/.test(String(resolution || "")) ? Number(resolution) : null;
            const isIntradaySupported = resNum != null && resNum <= 30;
            const bars = getLoadedBars?.() || [];
            const lastBar = bars.length ? bars[bars.length - 1] : null;
            const barSpacing = Number(timeScale.barSpacing?.()) || 6;
            const rightOffset = Number(timeScale.rightOffset?.()) || 0;
            const isInverted = typeof priceScale.isInverted === "function" ? !!priceScale.isInverted() : false;
            const isLog = typeof priceScale.getMode === "function" ? priceScale.getMode() === 1 : false;

            let vr = null, tLeft = null, tMid = null, tRight = null;
            try {
                vr = chart.getVisibleRange?.();
                tLeft = timeScale.coordinateToTime(0);
                tMid = timeScale.coordinateToTime(Math.round(plotW * 0.5));
                tRight = timeScale.coordinateToTime(Math.max(1, plotW - 1));
            } catch { /* ignore */ }
            let subBarShift = "";
            if (tMid != null && barSpacing > 0) {
                try {
                    const cx = Math.round(plotW * 0.5);
                    for (let dx = -Math.ceil(barSpacing); dx <= Math.ceil(barSpacing); dx += 2) {
                        const tx = timeScale.coordinateToTime(cx + dx);
                        if (tx != null && tx !== tMid) { subBarShift = `${dx}:${tx}`; break; }
                    }
                } catch { /* ignore */ }
            }

            const legendTop = getLegendRowTop(containerRef.current, hostRef.current, chart, top, stackIndex);
            const sig = [
                left, top, plotW, plotH, legendTop,
                pr.from.toFixed(5), pr.to.toFixed(5),
                barSpacing.toFixed(3), rightOffset.toFixed(3),
                vr?.from ?? "", vr?.to ?? "", tLeft ?? "", tMid ?? "", tRight ?? "", subBarShift,
                bars.length, lastBar?.time || 0, resolution,
                isInverted ? 1 : 0, isLog ? 1 : 0, isDark ? 1 : 0, theme,
                hidden ? 1 : 0, stackIndex, latestOnly ? 1 : 0,
            ].join("|");

            if (sig === sigRef.current) return;
            sigRef.current = sig;

            if (lastLegendLeft !== left + 10 || lastLegendTop !== legendTop) {
                lastLegendLeft = left + 10;
                lastLegendTop = legendTop;
                setLegendPos({ left: lastLegendLeft, top: lastLegendTop });
            }

            canvas.style.left = `${left}px`;
            canvas.style.top = `${top}px`;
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

            if (hidden || !isIntradaySupported || bars.length < 2) return;

            const cacheKey = `${bars.length}|${bars[0]?.time || 0}|${lastBar?.time || 0}|${resolution}`;
            if (cacheKey !== cachedKey) {
                cachedKey = cacheKey;
                cachedSecArr = bars.map((b) => Math.floor(b.time / 1000));
                cachedTimeToIdx = new Map();
                for (let i = 0; i < cachedSecArr.length; i++) cachedTimeToIdx.set(cachedSecArr[i], i);
                const diffs = [];
                for (let i = Math.max(1, cachedSecArr.length - 40); i < cachedSecArr.length; i++) {
                    const d = cachedSecArr[i] - cachedSecArr[i - 1];
                    if (d > 0) diffs.push(d);
                }
                diffs.sort((a, b) => a - b);
                const medStep = diffs.length ? diffs[Math.floor(diffs.length / 2)] : 900;
                cachedMatchTolSec = Math.max(30, medStep * 0.55);

                // Group every trading day's last 15-min closing window (15:15–15:30 IST).
                const byDay = new Map();
                for (let i = 0; i < bars.length; i++) {
                    const b = bars[i];
                    const { ymd, mins } = istInfo(b.time);
                    const match = resNum === 30
                        ? mins === 15 * 60 + 15 // final 30m bucket contains 15:15–15:30 close
                        : mins >= CLOSE_WINDOW_START_MIN && mins < CLOSE_WINDOW_END_MIN;
                    if (!match) continue;
                    const g = byDay.get(ymd);
                    if (!g) {
                        byDay.set(ymd, { ymd, startIdx: i, endIdx: i, high: b.high, low: b.low, open: b.open, close: b.close });
                    } else {
                        g.endIdx = i;
                        g.high = Math.max(g.high, b.high);
                        g.low = Math.min(g.low, b.low);
                        g.close = b.close;
                    }
                }
                cachedGroups = [...byDay.values()].sort((a, b) => a.ymd.localeCompare(b.ymd));
            }
            if (!cachedGroups.length) return;

            const xBySec = new Map();
            const visSecs = [];
            const stepPx = Math.max(1, Math.min(2.5, barSpacing * 0.25));
            for (let x = 0; x <= plotW; x += stepPx) {
                let t = null;
                try { t = timeScale.coordinateToTime(x); } catch { break; }
                if (t == null || !Number.isFinite(t)) continue;
                const entry = xBySec.get(t);
                if (entry) { entry.sum += x; entry.count += 1; }
                else { xBySec.set(t, { sum: x, count: 1 }); visSecs.push(t); }
            }
            if (!visSecs.length) return;

            const xByIdx = new Map();
            let anchorIdx = -1, anchorX = 0, rightAnchorIdx = -1, rightAnchorX = 0;
            for (const vt of visSecs) {
                const pos = xBySec.get(vt);
                const px = pos.sum / pos.count;
                let idx = cachedTimeToIdx.get(vt);
                if (idx === undefined) {
                    const ni = nearestIdx(cachedSecArr, vt);
                    if (Math.abs(cachedSecArr[ni] - vt) <= cachedMatchTolSec) idx = ni;
                }
                if (idx === undefined) continue;
                xByIdx.set(idx, px);
                if (anchorIdx === -1 || idx < anchorIdx) { anchorIdx = idx; anchorX = px; }
                if (idx > rightAnchorIdx) { rightAnchorIdx = idx; rightAnchorX = px; }
            }
            if (anchorIdx === -1) { sigRef.current = ""; return; }

            const exactX = (idx) => {
                const direct = xByIdx.get(idx);
                if (direct !== undefined) return direct;
                if (idx < anchorIdx) return anchorX - (anchorIdx - idx) * barSpacing;
                if (idx > rightAnchorIdx) return rightAnchorX + (idx - rightAnchorIdx) * barSpacing;
                return anchorX + (idx - anchorIdx) * barSpacing;
            };

            const logFrom = isLog ? Math.log(Math.max(1e-6, pr.from)) : 0;
            const logSpan = isLog ? Math.max(1e-6, Math.log(Math.max(1e-6, pr.to)) - logFrom) : 1;
            const linSpan = Math.max(1e-6, pr.to - pr.from);
            const yOf = (price) => {
                const norm = isLog
                    ? (Math.log(Math.max(1e-6, price)) - logFrom) / logSpan
                    : (price - pr.from) / linSpan;
                return isInverted ? norm * plotH : (1 - norm) * plotH;
            };

            const halfW = Math.max(2, Math.min(18, barSpacing * 0.48));
            const bandFill = isDark ? "rgba(250, 204, 21, 0.14)" : "rgba(234, 179, 8, 0.16)";
            const candleFill = isDark ? "rgba(250, 204, 21, 0.42)" : "rgba(234, 179, 8, 0.45)";
            const yellowStroke = isDark ? "#facc15" : "#ca8a04";
            const badgeBg = isDark ? "rgba(250, 204, 21, 0.92)" : "#eab308";
            const badgeText = "#0f172a";

            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, plotW, plotH);
            ctx.clip();

            const lastGroupIdx = cachedGroups.length - 1;
            const startG = latestOnly ? lastGroupIdx : 0;
            for (let gIdx = startG; gIdx < cachedGroups.length; gIdx++) {
                const g = cachedGroups[gIdx];
                if (g.endIdx < anchorIdx - 2 || g.startIdx > rightAnchorIdx + 2) continue;

                const xLeft = exactX(g.startIdx) - halfW - 1;
                const xRight = exactX(g.endIdx) + halfW + 1;
                const w = Math.max(4, xRight - xLeft);

                // Soft full-height yellow vertical highlight stripe marking the 15:15–15:30 closing session
                ctx.fillStyle = bandFill;
                ctx.fillRect(xLeft, 0, w, plotH);

                // Highlight exact candle range (high→low) in bold vivid YELLOW
                for (let bi = g.startIdx; bi <= g.endIdx; bi++) {
                    const b = bars[bi];
                    const cx = exactX(bi);
                    const yHigh = yOf(b.high);
                    const yLow = yOf(b.low);
                    const yOpen = yOf(b.open);
                    const yClose = yOf(b.close);
                    const bodyTop = Math.min(yOpen, yClose);
                    const bodyH = Math.max(2, Math.abs(yClose - yOpen));
                    const bw = Math.max(2.5, halfW * 1.4);

                    // Wick in bright yellow
                    ctx.strokeStyle = yellowStroke;
                    ctx.lineWidth = Math.max(1.2, Math.min(2.2, barSpacing * 0.14));
                    ctx.beginPath();
                    ctx.moveTo(cx, yHigh);
                    ctx.lineTo(cx, yLow);
                    ctx.stroke();

                    // Candle body painted solid yellow so it pops cleanly above default red/green candle
                    ctx.fillStyle = isDark ? "#facc15" : "#eab308";
                    ctx.fillRect(cx - bw / 2, bodyTop, bw, bodyH);
                    ctx.strokeStyle = isDark ? "#fef08a" : "#a16207";
                    ctx.lineWidth = 0.8;
                    ctx.strokeRect(cx - bw / 2, bodyTop, bw, bodyH);
                }

                // Crisp yellow bounding outline around the 15m close range on latest visible session
                const rTop = Math.min(yOf(g.high), yOf(g.low)) - 2;
                const rBot = Math.max(yOf(g.high), yOf(g.low)) + 2;
                ctx.fillStyle = candleFill;
                ctx.globalAlpha = 0.2;
                ctx.fillRect(xLeft, rTop, w, Math.max(4, rBot - rTop));
                ctx.globalAlpha = 1;

                // Small crisp badge tag above the closing candle
                const isLatest = gIdx === lastGroupIdx;
                if (isLatest || w >= 12) {
                    const tag = isLatest ? "15m Close" : "15m";
                    ctx.font = '700 9.5px "Inter", -apple-system, sans-serif';
                    ctx.textBaseline = "middle";
                    const tw = ctx.measureText(tag).width + 8;
                    const rightSafePad = isLatest ? 66 : 6;
                    const tx = Math.max(4, Math.min(plotW - tw - rightSafePad, (xLeft + xRight) / 2 - tw / 2));
                    const ty = Math.max(12, Math.min(plotH - 18, rTop - 10));
                    ctx.fillStyle = badgeBg;
                    ctx.beginPath();
                    ctx.roundRect(tx, ty - 7, tw, 14, 4);
                    ctx.fill();
                    ctx.fillStyle = badgeText;
                    ctx.fillText(tag, tx + 4, ty);
                }
            }

            ctx.restore();
        };

        rafId = requestAnimationFrame(draw);
        return () => {
            active = false;
            cancelAnimationFrame(rafId);
        };
    }, [open, hostRef, containerRef, getActiveChart, getLoadedBars, symbol, resolution, isDark, theme, hidden, stackIndex, latestOnly]);

    if (!open) return null;

    const textColor = isDark ? "#fef08a" : "#854d0e";
    const mutedColor = isDark ? "#facc15" : "#a16207";
    const hoverBg = theme === "ocean" ? "rgba(14, 42, 66, 0.9)" : isDark ? "rgba(30, 34, 45, 0.9)" : "rgba(255, 255, 255, 0.94)";
    const panelBorder = isDark ? "rgba(250, 204, 21, 0.35)" : "rgba(202, 138, 4, 0.35)";

    return (
        <div className={dialogOpen ? "hidden" : ""}>
            <canvas ref={canvasRef} className="pointer-events-none absolute z-[2]" aria-hidden="true" />

            <div
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                className="pointer-events-auto absolute z-[6] inline-flex h-5 items-center gap-1.5 rounded-[4px] px-1.5 text-[11px] leading-none backdrop-blur-[3px] select-none transition-colors"
                style={{
                    left: `${legendPos.left}px`,
                    top: `${legendPos.top}px`,
                    ...getLegendChipColors(theme, isDark, hovered, panelBorder),
                    color: textColor,
                }}
            >
                <span className="h-2 w-2 rounded-full bg-yellow-400 shrink-0" style={{ opacity: hidden ? 0.35 : 1 }} />
                <span className="font-medium tracking-tight" style={{ opacity: hidden ? 0.5 : 1 }}>
                    Prev 15m Close
                </span>
                <span className="font-mono text-[10px]" style={{ color: mutedColor, opacity: hidden ? 0.45 : 0.9 }}>
                    15:15–15:30
                </span>

                {hovered && (
                    <span className="ml-0.5 inline-flex items-center gap-0.5">
                        <button
                            type="button"
                            onClick={() => setHidden((v) => !v)}
                            title={hidden ? "Show 15m Close highlight" : "Hide 15m Close highlight"}
                            className="rounded p-0.5 hover:bg-black/15 cursor-pointer"
                            style={{ color: mutedColor }}
                        >
                            {hidden ? <FiEyeOff size={12} /> : <FiEye size={12} />}
                        </button>
                        {onClose && (
                            <button
                                type="button"
                                onClick={onClose}
                                title="Hide overlay"
                                className="rounded p-0.5 hover:bg-black/15 cursor-pointer"
                                style={{ color: mutedColor }}
                            >
                                <FiX size={12} />
                            </button>
                        )}
                    </span>
                )}
            </div>
        </div>
    );
}
