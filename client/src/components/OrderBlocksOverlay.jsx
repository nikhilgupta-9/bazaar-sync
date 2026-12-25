// components/OrderBlocksOverlay.jsx — TradingView-style Order Blocks (OB) overlay.
// Renders clean, translucent institutional supply/demand Order Block zones directly
// synced at 60fps to TradingView's exact price/time scales, with a minimal
// TradingView-style inline legend row (hover-reveal Eye / Settings / Remove).
//
// Features:
//   - Powered by `detectOrderBlocks(bars, swingLength)` from smartMoneyCalc.js.
//   - 60fps pan/drag/zoom tracking using visibleRange + coordinateToTime probes.
//   - Stops cleanly at mitigation (when price re-tests/breaks through OB) by default.
//   - Optional 50% midline (equilibrium) & crisp minimal "OB" tag.
//   - Light / Dark / Ocean themes & localStorage-persisted settings.

import { useEffect, useRef, useState } from "react";
import { FiEye, FiEyeOff, FiSettings, FiX } from "react-icons/fi";
import { detectOrderBlocks } from "./indicators/smartMoneyCalc";
import { hasOpenIframeDialog } from "./overlayBadgeRegistry";

const OB_PREFS_KEY = "bs_tv_ob_prefs_v1";

const DEFAULT_PREFS = {
    swingLength: 5,
    extendBars: 40,
    stopAtMitigation: true,
    showMitigated: false,
    showBull: true,
    showBear: true,
    showMidline: true,
    showLabel: true,
    opacity: 22,
    maxBlocks: 12,
    bullColor: "",
    bearColor: "",
};

function loadObPrefs() {
    try {
        const raw = localStorage.getItem(OB_PREFS_KEY);
        if (!raw) return { ...DEFAULT_PREFS };
        const p = JSON.parse(raw);
        return {
            swingLength: Math.max(2, Math.min(20, Number(p.swingLength) || 5)),
            extendBars: Math.max(5, Math.min(250, Number(p.extendBars) || 40)),
            stopAtMitigation: p.stopAtMitigation !== false,
            showMitigated: Boolean(p.showMitigated),
            showBull: p.showBull !== false,
            showBear: p.showBear !== false,
            showMidline: p.showMidline !== false,
            showLabel: p.showLabel !== false,
            opacity: Math.max(8, Math.min(60, Number(p.opacity) || 22)),
            maxBlocks: Math.max(2, Math.min(40, Number(p.maxBlocks) || 12)),
            bullColor: typeof p.bullColor === "string" ? p.bullColor : "",
            bearColor: typeof p.bearColor === "string" ? p.bearColor : "",
        };
    } catch {
        return { ...DEFAULT_PREFS };
    }
}

function hexToRgb(hex, fallback) {
    const h = String(hex || "").trim().replace("#", "");
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    if (!/^[0-9a-f]{6}$/i.test(full)) return fallback;
    const n = parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function getObTheme(theme, isDark, prefs) {
    let bullRgb;
    let bearRgb;
    if (theme === "ocean") {
        bullRgb = [14, 165, 233];
        bearRgb = [244, 63, 94];
    } else if (!isDark || theme === "light") {
        bullRgb = [8, 145, 178];
        bearRgb = [220, 38, 38];
    } else {
        // Dark theme — distinct from FVG green/red while staying crisp & cohesive
        bullRgb = [14, 165, 233]; // cyan-blue demand OB
        bearRgb = [239, 68, 68];  // muted crimson supply OB
    }

    if (prefs.bullColor) bullRgb = hexToRgb(prefs.bullColor, bullRgb);
    if (prefs.bearColor) bearRgb = hexToRgb(prefs.bearColor, bearRgb);

    const alpha = Math.max(0.08, Math.min(0.6, prefs.opacity / 100));
    const lineAlpha = Math.min(0.85, alpha + 0.25);

    const ui =
        theme === "ocean"
            ? {
                  text: "#e0f2fe",
                  muted: "#7dd3fc",
                  hoverBg: "rgba(14, 42, 66, 0.88)",
                  panelBg: "#0b2235",
                  panelBorder: "rgba(56, 189, 248, 0.28)",
                  inputBg: "#071826",
              }
            : !isDark || theme === "light"
            ? {
                  text: "#131722",
                  muted: "#6a6d78",
                  hoverBg: "rgba(255, 255, 255, 0.92)",
                  panelBg: "#ffffff",
                  panelBorder: "rgba(19, 23, 34, 0.14)",
                  inputBg: "#f0f3fa",
              }
            : {
                  text: "#d1d4dc",
                  muted: "#868993",
                  hoverBg: "rgba(30, 34, 45, 0.88)",
                  panelBg: "#1e222d",
                  panelBorder: "rgba(148, 163, 184, 0.22)",
                  inputBg: "#131722",
              };

    return {
        bullFill: `rgba(${bullRgb[0]},${bullRgb[1]},${bullRgb[2]},${alpha})`,
        bullLine: `rgba(${bullRgb[0]},${bullRgb[1]},${bullRgb[2]},${lineAlpha})`,
        bullHex: `#${bullRgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`,
        bearFill: `rgba(${bearRgb[0]},${bearRgb[1]},${bearRgb[2]},${alpha})`,
        bearLine: `rgba(${bearRgb[0]},${bearRgb[1]},${bearRgb[2]},${lineAlpha})`,
        bearHex: `#${bearRgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`,
        ui,
    };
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

    const canvases = doc.querySelectorAll("canvas");
    let best = null;
    let bestScore = Infinity;

    for (const c of canvases) {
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

function estimateLegendTopOffset(chart, baseTop, stackOffsetIndex = 0) {
    try {
        const studies = typeof chart.getAllStudies === "function" ? chart.getAllStudies() || [] : [];
        const visibleMainLines = Math.min(4, studies.length);
        return baseTop + 54 + (visibleMainLines + stackOffsetIndex) * 20;
    } catch {
        return baseTop + 74 + stackOffsetIndex * 20;
    }
}

function nearestIdx(arr, target) {
    let lo = 0;
    let hi = arr.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (arr[mid] < target) lo = mid + 1;
        else hi = mid;
    }
    if (lo > 0 && Math.abs(arr[lo - 1] - target) < Math.abs(arr[lo] - target)) return lo - 1;
    return lo;
}

function computeOrderBlocksWithMitigation(bars, swingLength) {
    const raw = detectOrderBlocks(bars, swingLength);
    return raw.map((ob) => {
        let mitigated = false;
        let mitigatedIndex = null;
        for (let j = ob.breakIndex + 1; j < bars.length; j++) {
            const hit = ob.direction === "bullish" ? bars[j].close < ob.bottom : bars[j].close > ob.top;
            if (hit) {
                mitigated = true;
                mitigatedIndex = j;
                break;
            }
        }
        return { ...ob, mitigated, mitigatedIndex };
    });
}

export default function OrderBlocksOverlay({
    open,
    hostRef,
    containerRef,
    getActiveChart,
    getLoadedBars,
    symbol,
    resolution,
    isDark,
    theme = "dark",
    stackIndex = 0, // 0 if FVG is hidden, 1 if FVG legend row is visible above us
    settingsOpenExternal = false,
    onSettingsOpenChange,
    onClose,
}) {
    const canvasRef = useRef(null);
    const sigRef = useRef("");
    const popoverRef = useRef(null);
    const [prefs, setPrefs] = useState(loadObPrefs);
    const [hidden, setHidden] = useState(false);
    const [hovered, setHovered] = useState(false);
    const [localSettingsOpen, setLocalSettingsOpen] = useState(false);
    const [legendPos, setLegendPos] = useState({ left: 10, top: 74 });
    const [blockCount, setBlockCount] = useState(0);
    const [dialogOpen, setDialogOpen] = useState(false);

    const settingsOpen = localSettingsOpen || settingsOpenExternal;
    const setSettingsOpen = (val) => {
        const next = typeof val === "function" ? val(settingsOpen) : Boolean(val);
        setLocalSettingsOpen(next);
        onSettingsOpenChange?.(next);
    };

    useEffect(() => {
        try {
            localStorage.setItem(OB_PREFS_KEY, JSON.stringify(prefs));
        } catch {
            /* ignore storage quota errors */
        }
    }, [prefs]);

    useEffect(() => {
        if (!settingsOpen) return;
        const onDown = (e) => {
            if (popoverRef.current?.contains(e.target)) return;
            setSettingsOpen(false);
        };
        const onKey = (e) => {
            if (e.key === "Escape") setSettingsOpen(false);
        };
        document.addEventListener("mousedown", onDown);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("mousedown", onDown);
            document.removeEventListener("keydown", onKey);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [settingsOpen]);

    useEffect(() => {
        sigRef.current = "";
    }, [symbol, resolution, isDark, theme, open, hidden, stackIndex, prefs]);

    useEffect(() => {
        if (!open) return;
        let rafId = 0;
        let active = true;
        let cachedRect = null;
        let lastRectAt = 0;
        let lastDialogAt = 0;
        let lastDialogVal = false;
        let cachedKey = "";
        let cachedBlocks = [];
        let cachedSecArr = [];
        let cachedMatchTolSec = 30;
        let cachedTimeToIdx = new Map();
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

            const bars = getLoadedBars?.() || [];
            const lastBar = bars.length ? bars[bars.length - 1] : null;
            const barSpacing = Number(timeScale.barSpacing?.()) || 6;
            const rightOffset = Number(timeScale.rightOffset?.()) || 0;
            const isInverted = typeof priceScale.isInverted === "function" ? !!priceScale.isInverted() : false;
            const isLog = typeof priceScale.getMode === "function" ? priceScale.getMode() === 1 : false;

            let vr = null;
            try { vr = chart.getVisibleRange?.(); } catch { vr = null; }
            let tLeft = null, tP1 = null, tMid = null, tP2 = null, tRight = null;
            try {
                tLeft = timeScale.coordinateToTime(0);
                tP1 = timeScale.coordinateToTime(Math.round(plotW * 0.25));
                tMid = timeScale.coordinateToTime(Math.round(plotW * 0.5));
                tP2 = timeScale.coordinateToTime(Math.round(plotW * 0.75));
                tRight = timeScale.coordinateToTime(Math.max(1, plotW - 1));
            } catch { /* ignore */ }
            let scrollPos = "";
            try {
                if (typeof timeScale.scrollPosition === "function") {
                    const sp = timeScale.scrollPosition();
                    if (Number.isFinite(sp)) scrollPos = sp.toFixed(3);
                }
            } catch { /* ignore */ }
            let subBarShift = "";
            if (tMid != null && barSpacing > 0) {
                try {
                    const cx = Math.round(plotW * 0.5);
                    for (let dx = -Math.ceil(barSpacing); dx <= Math.ceil(barSpacing); dx += 2) {
                        const tx = timeScale.coordinateToTime(cx + dx);
                        if (tx != null && tx !== tMid) {
                            subBarShift = `${dx}:${tx}`;
                            break;
                        }
                    }
                } catch { /* ignore */ }
            }

            const legendTop = estimateLegendTopOffset(chart, top, stackIndex);
            const sig = [
                left, top, plotW, plotH, legendTop,
                pr.from.toFixed(5), pr.to.toFixed(5),
                barSpacing.toFixed(3), rightOffset.toFixed(3), scrollPos,
                vr?.from ?? "", vr?.to ?? "",
                tLeft ?? "", tP1 ?? "", tMid ?? "", tP2 ?? "", tRight ?? "", subBarShift,
                bars.length, lastBar?.time || 0, lastBar?.high || 0, lastBar?.low || 0, lastBar?.close || 0,
                isInverted ? 1 : 0, isLog ? 1 : 0, isDark ? 1 : 0, theme,
                hidden ? 1 : 0, stackIndex,
                prefs.swingLength, prefs.extendBars, prefs.stopAtMitigation ? 1 : 0,
                prefs.showMitigated ? 1 : 0, prefs.showBull ? 1 : 0, prefs.showBear ? 1 : 0,
                prefs.showMidline ? 1 : 0, prefs.showLabel ? 1 : 0, prefs.opacity, prefs.maxBlocks,
                prefs.bullColor, prefs.bearColor,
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

            if (hidden || bars.length < prefs.swingLength * 2 + 2) {
                setBlockCount(0);
                return;
            }

            const cacheKey = `${bars.length}|${bars[0]?.time || 0}|${lastBar?.time || 0}|${lastBar?.high || 0}|${lastBar?.low || 0}|${lastBar?.close || 0}|${prefs.swingLength}`;
            if (cacheKey !== cachedKey) {
                cachedKey = cacheKey;
                cachedBlocks = computeOrderBlocksWithMitigation(bars, prefs.swingLength);
                cachedSecArr = bars.map((b) => Math.floor(b.time / 1000));
                cachedTimeToIdx = new Map();
                for (let i = 0; i < cachedSecArr.length; i++) cachedTimeToIdx.set(cachedSecArr[i], i);
                const diffs = [];
                for (let i = Math.max(1, cachedSecArr.length - 40); i < cachedSecArr.length; i++) {
                    const d = cachedSecArr[i] - cachedSecArr[i - 1];
                    if (d > 0) diffs.push(d);
                }
                diffs.sort((a, b) => a - b);
                const medStep = diffs.length ? diffs[Math.floor(diffs.length / 2)] : 60;
                cachedMatchTolSec = Math.max(30, medStep * 0.55);
            }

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

            const filtered = cachedBlocks.filter((ob) => {
                if (!prefs.showBull && ob.direction === "bullish") return false;
                if (!prefs.showBear && ob.direction === "bearish") return false;
                if (!prefs.showMitigated && ob.mitigated) return false;
                return true;
            });

            const visBlocks = filtered.filter((ob) => {
                const endIdx = prefs.stopAtMitigation && ob.mitigated
                    ? ob.mitigatedIndex
                    : Math.max(ob.breakIndex + 4, ob.startIndex + prefs.extendBars);
                return endIdx >= anchorIdx - 2 && ob.startIndex <= rightAnchorIdx + 2;
            });
            const toDraw = visBlocks.slice(-prefs.maxBlocks);

            const palette = getObTheme(theme, isDark, prefs);
            const logFrom = isLog ? Math.log(Math.max(1e-6, pr.from)) : 0;
            const logSpan = isLog ? Math.max(1e-6, Math.log(Math.max(1e-6, pr.to)) - logFrom) : 1;
            const linSpan = Math.max(1e-6, pr.to - pr.from);
            const yOf = (price) => {
                const norm = isLog
                    ? (Math.log(Math.max(1e-6, price)) - logFrom) / logSpan
                    : (price - pr.from) / linSpan;
                return isInverted ? norm * plotH : (1 - norm) * plotH;
            };

            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, plotW, plotH);
            ctx.clip();

            let drawn = 0;
            for (const ob of toDraw) {
                const endIdx =
                    prefs.stopAtMitigation && ob.mitigated
                        ? ob.mitigatedIndex
                        : ob.startIndex + prefs.extendBars;

                const x1Raw = exactX(ob.startIndex);
                const x2Raw = exactX(endIdx);
                const x1 = Math.max(-2, x1Raw);
                const x2 = Math.min(plotW + 2, x2Raw);
                if (x2 <= x1 + 1) continue;

                const yTop = yOf(Math.max(ob.top, ob.bottom));
                const yBot = yOf(Math.min(ob.top, ob.bottom));
                const minY = Math.min(yTop, yBot);
                const maxY = Math.max(yTop, yBot);
                if (maxY < -10 || minY > plotH + 10) continue;

                const h = Math.max(1.5, maxY - minY);
                const isBull = ob.direction === "bullish";
                const fill = isBull ? palette.bullFill : palette.bearFill;
                const line = isBull ? palette.bullLine : palette.bearLine;

                ctx.fillStyle = fill;
                ctx.globalAlpha = ob.mitigated ? 0.55 : 1;
                ctx.fillRect(x1, minY, x2 - x1, h);

                // Crisp top/bottom outline
                ctx.strokeStyle = line;
                ctx.lineWidth = 0.8;
                ctx.beginPath();
                ctx.moveTo(x1, minY + 0.4);
                ctx.lineTo(x2, minY + 0.4);
                ctx.moveTo(x1, maxY - 0.4);
                ctx.lineTo(x2, maxY - 0.4);
                ctx.stroke();

                // Dashed 50% equilibrium midline
                if (prefs.showMidline && h >= 10) {
                    const yMid = minY + h / 2;
                    ctx.save();
                    ctx.setLineDash([3, 3]);
                    ctx.lineWidth = 0.7;
                    ctx.strokeStyle = line;
                    ctx.beginPath();
                    ctx.moveTo(x1, yMid);
                    ctx.lineTo(x2, yMid);
                    ctx.stroke();
                    ctx.restore();
                }

                // Subtle TradingView OB tag
                if (prefs.showLabel && h >= 12 && x2 - x1 >= 34) {
                    ctx.fillStyle = line;
                    ctx.font = '600 9px "Inter", -apple-system, sans-serif';
                    ctx.textBaseline = "middle";
                    const tag = isBull ? "Bull OB" : "Bear OB";
                    ctx.fillText(tag, Math.max(4, x1 + 4), minY + Math.min(9, h / 2));
                }

                ctx.globalAlpha = 1;
                drawn++;
            }

            ctx.restore();
            setBlockCount(drawn);
        };

        rafId = requestAnimationFrame(draw);
        return () => {
            active = false;
            cancelAnimationFrame(rafId);
        };
    }, [open, hostRef, containerRef, getActiveChart, getLoadedBars, symbol, resolution, isDark, theme, hidden, stackIndex, prefs]);

    if (!open) return null;

    const palette = getObTheme(theme, isDark, prefs);

    return (
        <div className={dialogOpen ? "hidden" : ""}>
            <canvas
                ref={canvasRef}
                className="pointer-events-none absolute z-[2]"
                aria-hidden="true"
            />

            {/* Minimal TradingView-style inline legend row */}
            <div
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                className="pointer-events-auto absolute z-[6] inline-flex items-center gap-1.5 rounded-[4px] px-1.5 py-0.5 text-[12px] leading-4 select-none transition-colors"
                style={{
                    left: `${legendPos.left}px`,
                    top: `${legendPos.top}px`,
                    backgroundColor: hovered || settingsOpen ? palette.ui.hoverBg : "transparent",
                    color: palette.ui.text,
                    border: hovered || settingsOpen ? `1px solid ${palette.ui.panelBorder}` : "1px solid transparent",
                }}
            >
                <span className="font-medium tracking-tight" style={{ opacity: hidden ? 0.5 : 1 }}>
                    OB
                </span>
                <span className="font-mono text-[11px]" style={{ color: palette.ui.muted, opacity: hidden ? 0.45 : 0.9 }}>
                    {prefs.swingLength} {prefs.stopAtMitigation ? 1 : 0} {prefs.extendBars}
                </span>

                {(hovered || settingsOpen) && (
                    <span className="ml-0.5 inline-flex items-center gap-0.5">
                        <button
                            type="button"
                            onClick={() => setHidden((v) => !v)}
                            title={hidden ? "Show Order Blocks" : "Hide Order Blocks"}
                            className="rounded p-0.5 hover:bg-black/15 cursor-pointer"
                            style={{ color: palette.ui.muted }}
                        >
                            {hidden ? <FiEyeOff size={12} /> : <FiEye size={12} />}
                        </button>
                        <button
                            type="button"
                            onClick={() => setSettingsOpen((v) => !v)}
                            title="Order Blocks Settings"
                            className="rounded p-0.5 hover:bg-black/15 cursor-pointer"
                            style={{ color: palette.ui.muted }}
                        >
                            <FiSettings size={12} />
                        </button>
                        {onClose && (
                            <button
                                type="button"
                                onClick={onClose}
                                title="Remove Order Blocks"
                                className="rounded p-0.5 hover:bg-black/15 cursor-pointer"
                                style={{ color: palette.ui.muted }}
                            >
                                <FiX size={12} />
                            </button>
                        )}
                    </span>
                )}
            </div>

            {settingsOpen && (
                <div
                    ref={popoverRef}
                    className="pointer-events-auto absolute z-[20] w-[264px] rounded-md border p-3 shadow-xl text-xs space-y-2.5"
                    style={{
                        left: `${legendPos.left}px`,
                        top: `${legendPos.top + 26}px`,
                        backgroundColor: palette.ui.panelBg,
                        borderColor: palette.ui.panelBorder,
                        color: palette.ui.text,
                    }}
                >
                    <div className="flex items-center justify-between border-b pb-1.5" style={{ borderColor: palette.ui.panelBorder }}>
                        <span className="font-semibold">Order Blocks ({blockCount} visible)</span>
                        <button
                            type="button"
                            onClick={() => setSettingsOpen(false)}
                            className="p-0.5 rounded hover:bg-black/15 cursor-pointer"
                            style={{ color: palette.ui.muted }}
                        >
                            <FiX size={13} />
                        </button>
                    </div>

                    <label className="flex items-center justify-between gap-2">
                        <span style={{ color: palette.ui.muted }}>Swing Length</span>
                        <input
                            type="number"
                            min={2}
                            max={20}
                            value={prefs.swingLength}
                            onChange={(e) => setPrefs((p) => ({ ...p, swingLength: Math.max(2, Math.min(20, Number(e.target.value) || 5)) }))}
                            className="w-16 rounded border px-1.5 py-0.5 text-right font-mono"
                            style={{ backgroundColor: palette.ui.inputBg, borderColor: palette.ui.panelBorder, color: palette.ui.text }}
                        />
                    </label>

                    <label className="flex items-center justify-between gap-2">
                        <span style={{ color: palette.ui.muted }}>Extend Bars</span>
                        <input
                            type="number"
                            min={5}
                            max={250}
                            value={prefs.extendBars}
                            onChange={(e) => setPrefs((p) => ({ ...p, extendBars: Math.max(5, Math.min(250, Number(e.target.value) || 40)) }))}
                            className="w-16 rounded border px-1.5 py-0.5 text-right font-mono"
                            style={{ backgroundColor: palette.ui.inputBg, borderColor: palette.ui.panelBorder, color: palette.ui.text }}
                        />
                    </label>

                    <label className="flex items-center justify-between gap-2">
                        <span style={{ color: palette.ui.muted }}>Opacity ({prefs.opacity}%)</span>
                        <input
                            type="range"
                            min={8}
                            max={60}
                            value={prefs.opacity}
                            onChange={(e) => setPrefs((p) => ({ ...p, opacity: Number(e.target.value) }))}
                            className="w-28 accent-sky-500 cursor-pointer"
                        />
                    </label>

                    <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={prefs.stopAtMitigation}
                                onChange={(e) => setPrefs((p) => ({ ...p, stopAtMitigation: e.target.checked }))}
                            />
                            <span>Stop on Mitig.</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={prefs.showMitigated}
                                onChange={(e) => setPrefs((p) => ({ ...p, showMitigated: e.target.checked }))}
                            />
                            <span>Show Mitig.</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={prefs.showMidline}
                                onChange={(e) => setPrefs((p) => ({ ...p, showMidline: e.target.checked }))}
                            />
                            <span>50% Midline</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={prefs.showLabel}
                                onChange={(e) => setPrefs((p) => ({ ...p, showLabel: e.target.checked }))}
                            />
                            <span>OB Label</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={prefs.showBull}
                                onChange={(e) => setPrefs((p) => ({ ...p, showBull: e.target.checked }))}
                            />
                            <span>Bullish</span>
                            <input
                                type="color"
                                value={prefs.bullColor || palette.bullHex}
                                onChange={(e) => setPrefs((p) => ({ ...p, bullColor: e.target.value }))}
                                className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                            />
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={prefs.showBear}
                                onChange={(e) => setPrefs((p) => ({ ...p, showBear: e.target.checked }))}
                            />
                            <span>Bearish</span>
                            <input
                                type="color"
                                value={prefs.bearColor || palette.bearHex}
                                onChange={(e) => setPrefs((p) => ({ ...p, bearColor: e.target.value }))}
                                className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                            />
                        </label>
                    </div>

                    <div className="flex items-center justify-between border-t pt-2" style={{ borderColor: palette.ui.panelBorder }}>
                        <button
                            type="button"
                            onClick={() => setPrefs({ ...DEFAULT_PREFS })}
                            className="text-[11px] hover:underline cursor-pointer"
                            style={{ color: palette.ui.muted }}
                        >
                            Reset defaults
                        </button>
                        <button
                            type="button"
                            onClick={() => setSettingsOpen(false)}
                            className="rounded bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-700 cursor-pointer"
                        >
                            Done
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
