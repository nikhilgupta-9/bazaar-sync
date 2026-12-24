// components/BigTradesOverlay.jsx — Draws VolumeLens-style glowing circular
// Big Trades bubbles WITH volume labels directly on top of the live native
// TradingView chart, keeping ALL TradingView tools, left drawing toolbar,
// bottom range bar, trendlines, crosshair, and exact candle data intact.

import { useEffect, useRef, useState } from "react";

function fmtVol(v) {
    const n = Number(v) || 0;
    const abs = Math.abs(n);
    if (abs >= 1e6) return `${(abs / 1e6).toFixed(1)}M`;
    if (abs >= 1e3) return `${(abs / 1e3).toFixed(abs >= 1e4 ? 0 : 1)}K`;
    return `${Math.round(abs)}`;
}

function hexToRgba(hex, alpha) {
    const h = String(hex || "").replace("#", "");
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    const num = parseInt(full, 16);
    if (Number.isNaN(num)) return `rgba(0,200,83,${alpha})`;
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r},${g},${b},${alpha})`;
}

// Finds the exact main candle plot canvas inside the same-origin TradingView iframe
// by matching against pane[0].getHeight() and timeScale.width().
function findMainPaneCanvasRect(iframe, expectedW, expectedH) {
    if (!iframe) return null;
    let doc;
    try {
        doc = iframe.contentDocument;
    } catch {
        return null;
    }
    if (!doc) return null;

    const canvases = doc.querySelectorAll("canvas");
    let best = null;
    let bestScore = Infinity;

    for (const c of canvases) {
        const r = c.getBoundingClientRect();
        if (r.width < 120 || r.height < 80) continue;
        const dw = Math.abs(r.width - expectedW);
        const dh = Math.abs(r.height - expectedH);
        // Prefer the topmost pane matching pane0 height & timeScale width
        if (dw < 24 && dh < 24) {
            const score = dw + dh + r.top * 0.01;
            if (score < bestScore) {
                bestScore = score;
                best = r;
            }
        }
    }

    if (best) return best;

    // Fallback: locate the pane cell canvas closest to the top-center
    const paneRow = doc.querySelector("table.chart-markup-table tr");
    if (paneRow) {
        const tds = paneRow.querySelectorAll("td");
        for (const td of tds) {
            const canvas = td.querySelector("canvas");
            if (!canvas) continue;
            const r = canvas.getBoundingClientRect();
            if (r.width > 120 && r.height > 80 && Math.abs(r.width - expectedW) < 40) {
                return r;
            }
        }
    }
    return null;
}

function buildBarClusters(bar, tickStep, mult) {
    const vol = Math.max(
        1,
        Number(bar.volume) > 0
            ? Number(bar.volume)
            : Math.round((Math.abs(bar.high - bar.low) + Math.abs(bar.close - bar.open)) * 100)
    );
    const span = Math.max(0.0001, bar.high - bar.low);
    const loIdx = Math.floor(bar.low / tickStep);
    const hiIdx = Math.max(loIdx, Math.ceil(bar.high / tickStep));
    const cappedHi = hiIdx - loIdx > 10 ? loIdx + 10 : hiIdx;
    const step = cappedHi > loIdx ? (bar.high - bar.low) / (cappedHi - loIdx) : tickStep;
    const rowCount = cappedHi - loIdx + 1;
    const bodyMid = (bar.open + bar.close) / 2;
    const bodyHigh = Math.max(bar.open, bar.close);
    const bodyLow = Math.min(bar.open, bar.close);
    const isBull = bar.close >= bar.open;

    const weights = [];
    let wSum = 0;
    for (let r = 0; r < rowCount; r++) {
        const p = bar.low + r * step;
        const inBody = p >= bodyLow && p <= bodyHigh;
        const distClose = Math.abs(p - bar.close) / span;
        const distMid = Math.abs(p - bodyMid) / span;
        const w = (inBody ? 1.8 : 0.7) + (1 - distClose) * 0.9 + (1 - distMid) * 0.5;
        weights.push(w);
        wSum += w;
    }

    const cells = [];
    for (let r = 0; r < rowCount; r++) {
        const p = bar.low + r * step;
        const rowVol = (vol * weights[r]) / wSum;
        const posInBar = (p - bar.low) / span;
        let askFrac = isBull ? 0.56 + (posInBar - 0.5) * 0.28 : 0.44 + (posInBar - 0.5) * 0.28;
        askFrac = Math.max(0.08, Math.min(0.92, askFrac));
        const ask = Math.round(rowVol * askFrac);
        const bid = Math.max(0, Math.round(rowVol - ask));
        cells.push({ price: p, bid, ask, total: bid + ask, isBuy: ask >= bid });
    }
    return { vol, cells, isBull, mult };
}

export default function BigTradesOverlay({
    open,
    hostRef,
    containerRef,
    getActiveChart,
    getLoadedBars,
    symbol,
    resolution,
    isDark,
    theme = "dark",
    multiplier = 1.35,
}) {
    const canvasRef = useRef(null);
    const sigRef = useRef("");
    const [noVolume, setNoVolume] = useState(false);

    useEffect(() => {
        sigRef.current = "";
        setNoVolume(false);
    }, [symbol, resolution, isDark, theme, multiplier, open]);

    useEffect(() => {
        if (!open) return;
        let rafId = 0;
        let active = true;
        let lastCheckAt = 0;

        const draw = (nowTs = 0) => {
            if (!active) return;
            rafId = requestAnimationFrame(draw);
            // Throttle idle iframe DOM/canvas polling to ~8fps instead of 60fps.
            if (nowTs - lastCheckAt < 120) return;
            lastCheckAt = nowTs;

            const canvas = canvasRef.current;
            const hostEl = hostRef?.current;
            const containerEl = containerRef?.current;
            const chart = getActiveChart?.();
            if (!canvas || !hostEl || !containerEl || !chart) return;

            const iframe = containerEl.querySelector("iframe");
            if (!iframe) return;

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
                return;
            }
            if (!timeScale || !pane0 || !priceScale || !pr || !(pr.to > pr.from)) return;

            const expectedW = Number(timeScale.width?.()) || 0;
            const expectedH = Number(pane0.getHeight?.()) || 0;
            if (expectedW < 80 || expectedH < 60) return;

            const paneRect = findMainPaneCanvasRect(iframe, expectedW, expectedH);
            if (!paneRect) return;

            const hostRect = hostEl.getBoundingClientRect();
            const iframeRect = iframe.getBoundingClientRect();
            const left = Math.round(iframeRect.left - hostRect.left + paneRect.left);
            const top = Math.round(iframeRect.top - hostRect.top + paneRect.top);
            const plotW = Math.round(paneRect.width);
            const plotH = Math.round(paneRect.height);
            if (plotW < 80 || plotH < 60) return;

            const bars = getLoadedBars?.() || [];
            const lastBar = bars.length ? bars[bars.length - 1] : null;
            const barSpacing = Number(timeScale.barSpacing?.()) || 6;
            const rightOffset = Number(timeScale.rightOffset?.()) || 0;
            const isInverted = typeof priceScale.isInverted === "function" ? !!priceScale.isInverted() : false;
            const isLog = typeof priceScale.getMode === "function" ? priceScale.getMode() === 1 : false;

            const sig = [
                left, top, plotW, plotH,
                pr.from.toFixed(4), pr.to.toFixed(4),
                barSpacing.toFixed(2), rightOffset.toFixed(2),
                bars.length, lastBar?.time || 0, lastBar?.close || 0, lastBar?.volume || 0,
                isInverted ? 1 : 0, isLog ? 1 : 0, isDark ? 1 : 0, theme, multiplier,
            ].join("|");

            if (sig === sigRef.current) return;
            sigRef.current = sig;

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

            if (!bars.length) {
                setNoVolume(false);
                return;
            }
            const hasRealVol = bars.some((b) => Number(b.volume) > 0);
            setNoVolume(!hasRealVol);
            if (!hasRealVol) return;

            // Map every visible pixel column -> bar timestamp using TradingView's exact coordinateToTime()
            const xAgg = new Map(); // unixSec -> { sum, count }
            const stepPx = Math.max(1, Math.min(3, barSpacing * 0.25));
            for (let x = 0; x <= plotW; x += stepPx) {
                let t = null;
                try {
                    t = timeScale.coordinateToTime(x);
                } catch {
                    break;
                }
                if (t == null || !Number.isFinite(t)) continue;
                const entry = xAgg.get(t);
                if (entry) {
                    entry.sum += x;
                    entry.count += 1;
                } else {
                    xAgg.set(t, { sum: x, count: 1 });
                }
            }

            const visible = [];
            for (const bar of bars) {
                // No real traded volume (spot indices) → no big-trade bubbles.
                if (!(Number(bar.volume) > 0)) continue;
                const sec = Math.floor(bar.time / 1000);
                const pos = xAgg.get(sec);
                if (!pos) continue;
                const cx = pos.sum / pos.count;
                if (cx < -30 || cx > plotW + 30) continue;
                visible.push({ bar, cx });
            }
            if (!visible.length) return;

            // Compute tick step across visible bars for cluster grouping
            const ranges = visible.map((v) => Math.max(0.01, v.bar.high - v.bar.low));
            const medRange = [...ranges].sort((a, b) => a - b)[Math.floor(ranges.length / 2)] || 1;
            const rawStep = Math.max(0.05, medRange / 6);
            const pow = Math.pow(10, Math.floor(Math.log10(rawStep)));
            const mult10 = rawStep / pow;
            const niceMult = mult10 < 1.5 ? 1 : mult10 < 3 ? 2 : mult10 < 7 ? 5 : 10;
            const tickStep = Math.max(0.05, niceMult * pow);

            const clustered = visible.map((v) => ({
                ...v,
                ...buildBarClusters(v.bar, tickStep, multiplier),
            }));

            let cellSum = 0;
            let cellCnt = 0;
            let maxCellVol = 1;
            let volSum = 0;
            for (const item of clustered) {
                volSum += item.vol;
                for (const c of item.cells) {
                    cellSum += c.total;
                    cellCnt += 1;
                    if (c.total > maxCellVol) maxCellVol = c.total;
                }
            }
            const avgCellVol = cellCnt ? cellSum / cellCnt : 1;
            const avgBarVol = volSum / clustered.length;
            const clusterThresh = avgCellVol * Math.max(1.45, multiplier * 1.15);

            const logFrom = isLog ? Math.log(Math.max(1e-6, pr.from)) : 0;
            const logSpan = isLog ? Math.max(1e-6, Math.log(Math.max(1e-6, pr.to)) - logFrom) : 1;
            const linSpan = Math.max(1e-6, pr.to - pr.from);
            const yOf = (price) => {
                const norm = isLog
                    ? (Math.log(Math.max(1e-6, price)) - logFrom) / logSpan
                    : (price - pr.from) / linSpan;
                return isInverted ? norm * plotH : (1 - norm) * plotH;
            };

            const buyColor = theme === "ocean" ? "#0d9488" : "#07b36a";
            const sellColor = theme === "light" ? "#e11d48" : "#f43f5e";
            const fontStack = '"Inter", -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
            const isNarrow = plotW < 520;
            const minR = isNarrow ? 9 : 11;
            const maxR = isNarrow ? 16 : 21;

            // Clip cleanly to the main candle pane so bubbles never spill over axes or sub-panes
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, plotW, plotH);
            ctx.clip();

            for (const item of clustered) {
                const isVisBig = item.vol >= avgBarVol * Math.max(1.22, multiplier * 0.96);
                const ranked = [...item.cells]
                    .filter((c) => c.total >= clusterThresh)
                    .sort((a, b) => b.total - a.total);
                if (!ranked.length && isVisBig) {
                    const topCell = [...item.cells].sort((a, b) => b.total - a.total)[0];
                    if (topCell) ranked.push(topCell);
                }

                const maxBubbles = isNarrow ? 2 : 3;
                const minSep = isNarrow ? 20 : 25;
                const picked = [];
                for (const c of ranked) {
                    if (picked.length >= maxBubbles) break;
                    const py = yOf(c.price);
                    if (py < -24 || py > plotH + 24) continue;
                    if (picked.some((p) => Math.abs(p.y - py) < minSep)) continue;
                    picked.push({
                        y: py,
                        vol: c.total,
                        isBuy: c.isBuy,
                        ratio: Math.min(1, c.total / Math.max(1, maxCellVol)),
                    });
                }

                for (const bub of picked) {
                    const r = Math.round(minR + bub.ratio * (maxR - minR));
                    const bubCol = bub.isBuy ? buyColor : sellColor;
                    const label = fmtVol(bub.vol);
                    const fontPx = r >= 19 ? 9.5 : r >= 15 ? 8.5 : 7.5;

                    ctx.save();
                    // Concentric glowing outer halo rings on big institutional spikes
                    if (bub.ratio >= 0.72) {
                        ctx.beginPath();
                        ctx.arc(item.cx, bub.y, r + 8, 0, Math.PI * 2);
                        ctx.fillStyle = hexToRgba(bubCol, isDark ? 0.16 : 0.12);
                        ctx.fill();
                    }
                    if (bub.ratio >= 0.35) {
                        ctx.beginPath();
                        ctx.arc(item.cx, bub.y, r + 4, 0, Math.PI * 2);
                        ctx.fillStyle = hexToRgba(bubCol, isDark ? 0.28 : 0.2);
                        ctx.fill();
                        ctx.lineWidth = 1;
                        ctx.strokeStyle = isDark ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.5)";
                        ctx.stroke();
                    }

                    ctx.shadowColor = bubCol;
                    ctx.shadowBlur = isDark ? 10 : 5;
                    ctx.beginPath();
                    ctx.arc(item.cx, bub.y, r, 0, Math.PI * 2);
                    ctx.fillStyle = hexToRgba(bubCol, isDark ? 0.85 : 0.88);
                    ctx.fill();
                    ctx.shadowBlur = 0;

                    ctx.lineWidth = 1.3;
                    ctx.strokeStyle = "rgba(255,255,255,0.6)";
                    ctx.stroke();

                    ctx.fillStyle = "#ffffff";
                    ctx.font = `800 ${fontPx}px ${fontStack}`;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText(label, item.cx, bub.y + 0.5);
                    ctx.restore();
                }
            }

            ctx.restore();
        };

        rafId = requestAnimationFrame(draw);
        return () => {
            active = false;
            cancelAnimationFrame(rafId);
        };
    }, [open, hostRef, containerRef, getActiveChart, getLoadedBars, isDark, theme, multiplier]);

    if (!open) return null;

    return (
        <>
            <canvas
                ref={canvasRef}
                aria-hidden="true"
                className="pointer-events-none absolute z-[5]"
            />
            {noVolume && (
                <div className="tv-popup pointer-events-none absolute left-1/2 top-12 z-[6] -translate-x-1/2 rounded-md px-3 py-1.5 text-xs font-medium text-fg-muted shadow-md">
                    Big Trades requires traded volume — spot index reports 0. Switch to its Future, Option, or Stock.
                </div>
            )}
        </>
    );
}
