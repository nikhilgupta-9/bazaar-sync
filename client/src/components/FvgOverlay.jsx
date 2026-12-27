// components/FvgOverlay.jsx — TradingView-style Fair Value Gap (FVG) overlay.
// Renders clean, sharp, translucent horizontal FVG zones directly synced to
// TradingView's exact price/time scales, with a minimal TradingView-style
// inline legend row (hover-reveal Eye / Settings / Remove) and Settings popover.
//
// Features:
//   - Nearest-timestamp binary search matching so 1m/5m/15m/1h/1D/1W/1M align pixel-perfectly.
//   - Stops cleanly at mitigation (filledIndex) by default so zones never clutter rallies.
//   - Minimum gap threshold & max zones cap matching real TradingView FVG indicators.
//   - Zero interference with drawing tools, crosshair, pan, zoom, or themes (Dark/Light/Ocean).

import { useEffect, useRef, useState } from "react";
import { FiEye, FiEyeOff, FiSettings, FiX } from "react-icons/fi";
import { detectFVG } from "./indicators/smartMoneyCalc";
import { hasOpenIframeDialog, getLegendRowTop, getLegendChipColors } from "./overlayBadgeRegistry";

const FVG_PREFS_KEY = "bs_tv_fvg_prefs_v2";

const DEFAULT_PREFS = {
    extendBars: 20,
    stopAtMitigation: true,
    showFilled: true,
    showBull: true,
    showBear: true,
    minGapPct: 0.05,
    opacity: 26, // 10 - 60 %
    maxZones: 24,
    bullColor: "", // empty = theme default
    bearColor: "", // empty = theme default
};

function loadFvgPrefs() {
    try {
        const raw = localStorage.getItem(FVG_PREFS_KEY);
        if (!raw) return { ...DEFAULT_PREFS };
        const p = JSON.parse(raw);
        return {
            extendBars: Math.max(2, Math.min(200, Number(p.extendBars) || 20)),
            stopAtMitigation: p.stopAtMitigation !== false,
            showFilled: p.showFilled !== false,
            showBull: p.showBull !== false,
            showBear: p.showBear !== false,
            minGapPct: Number.isFinite(Number(p.minGapPct)) ? Math.max(0, Math.min(2, Number(p.minGapPct))) : 0.05,
            opacity: Math.max(8, Math.min(65, Number(p.opacity) || 26)),
            maxZones: Math.max(5, Math.min(100, Number(p.maxZones) || 24)),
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

function getFvgTheme(theme, isDark, prefs) {
    let bullRgb;
    let bearRgb;
    if (theme === "ocean") {
        bullRgb = [20, 184, 166];
        bearRgb = [225, 29, 72];
    } else if (!isDark || theme === "light") {
        bullRgb = [5, 150, 105];
        bearRgb = [220, 38, 38];
    } else {
        // Dark theme — muted crisp TradingView-style crimson & teal
        bullRgb = [16, 185, 129];
        bearRgb = [190, 42, 52];
    }

    if (prefs.bullColor) bullRgb = hexToRgb(prefs.bullColor, bullRgb);
    if (prefs.bearColor) bearRgb = hexToRgb(prefs.bearColor, bearRgb);

    const alpha = Math.max(0.08, Math.min(0.65, prefs.opacity / 100));
    const lineAlpha = Math.min(0.75, alpha + 0.18);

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

// Detect how many legend lines are already stacked at the top-left of TradingView's main pane
// so FVG's legend row sits naturally right underneath Volume / existing studies without colliding.
function estimateLegendTopOffset(chart, baseTop) {
    try {
        const studies = typeof chart.getAllStudies === "function" ? chart.getAllStudies() || [] : [];
        // Roughly count overlay studies shown in the main pane (Symbol + Volume/overlay lines)
        const visibleMainLines = Math.min(4, studies.length);
        return baseTop + 54 + visibleMainLines * 20;
    } catch {
        return baseTop + 74;
    }
}

// Binary search nearest index in sorted array `arr` to `target`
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

export default function FvgOverlay({
    open,
    hostRef,
    containerRef,
    getActiveChart,
    getLoadedBars,
    symbol,
    resolution,
    isDark,
    theme = "dark",
    stackIndex = 0,
    settingsOpenExternal = false,
    onSettingsOpenChange,
    onClose,
    lastDayOnly = false,
    maxZonesOverride = null,
}) {
    const canvasRef = useRef(null);
    const sigRef = useRef("");
    const popoverRef = useRef(null);
    const [prefs, setPrefs] = useState(loadFvgPrefs);
    const [hidden, setHidden] = useState(false);
    const [hovered, setHovered] = useState(false);
    const [localSettingsOpen, setLocalSettingsOpen] = useState(false);
    const [legendPos, setLegendPos] = useState({ left: 10, top: 54 });
    const [gapCount, setGapCount] = useState(0);
    const [dialogOpen, setDialogOpen] = useState(false);

    const settingsOpen = localSettingsOpen || settingsOpenExternal;
    const setSettingsOpen = (val) => {
        const next = typeof val === "function" ? val(settingsOpen) : Boolean(val);
        setLocalSettingsOpen(next);
        onSettingsOpenChange?.(next);
    };

    useEffect(() => {
        try {
            localStorage.setItem(FVG_PREFS_KEY, JSON.stringify(prefs));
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
    }, [symbol, resolution, isDark, theme, open, hidden, prefs, lastDayOnly, maxZonesOverride]);

    useEffect(() => {
        if (!open) return;
        let rafId = 0;
        let active = true;
        let cachedRect = null;
        let lastRectAt = 0;
        let lastDialogAt = 0;
        let lastDialogVal = false;
        let cachedGapsKey = "";
        let cachedGaps = [];
        let cachedSecArr = [];
        let cachedMedStepSec = 60;
        let cachedMatchTolSec = 30;
        let cachedBarTimeToIdx = new Map();
        let lastLegendTop = -1;
        let lastLegendLeft = -1;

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

            // Cache DOM rect lookup for 200ms so dragging runs at silky 60fps with near-zero DOM overhead.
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

            // Sample exact visible time/range coordinates EVERY frame so horizontal pan, drag,
            // scroll, and zoom ALWAYS trigger an immediate same-frame redraw (never frozen!).
            let vr = null;
            try { vr = chart.getVisibleRange?.(); } catch { vr = null; }
            let tLeft = null;
            let tMid = null;
            let tRight = null;
            let tProbe1 = null;
            let tProbe2 = null;
            try {
                tLeft = timeScale.coordinateToTime(0);
                tProbe1 = timeScale.coordinateToTime(Math.round(plotW * 0.25));
                tMid = timeScale.coordinateToTime(Math.round(plotW * 0.5));
                tProbe2 = timeScale.coordinateToTime(Math.round(plotW * 0.75));
                tRight = timeScale.coordinateToTime(Math.max(1, plotW - 1));
            } catch {
                /* ignore */
            }
            let scrollPos = "";
            try {
                if (typeof timeScale.scrollPosition === "function") {
                    const sp = timeScale.scrollPosition();
                    if (Number.isFinite(sp)) scrollPos = sp.toFixed(3);
                }
            } catch {
                /* ignore */
            }

            // Also track logical bar position offset by locating the first pixel where time changes!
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
                } catch {
                    /* ignore */
                }
            }

            const legendTop = getLegendRowTop(containerRef.current, hostRef.current, chart, top, stackIndex);
            const sig = [
                left, top, plotW, plotH, legendTop, stackIndex,
                pr.from.toFixed(5), pr.to.toFixed(5),
                barSpacing.toFixed(3), rightOffset.toFixed(3), scrollPos,
                vr?.from ?? "", vr?.to ?? "",
                tLeft ?? "", tProbe1 ?? "", tMid ?? "", tProbe2 ?? "", tRight ?? "", subBarShift,
                bars.length, lastBar?.time || 0, lastBar?.high || 0, lastBar?.low || 0, lastBar?.close || 0,
                isInverted ? 1 : 0, isLog ? 1 : 0, isDark ? 1 : 0, theme,
                hidden ? 1 : 0,
                prefs.extendBars, prefs.stopAtMitigation ? 1 : 0, prefs.showFilled ? 1 : 0,
                prefs.showBull ? 1 : 0, prefs.showBear ? 1 : 0,
                prefs.minGapPct, prefs.opacity, prefs.maxZones, prefs.bullColor, prefs.bearColor,
                lastDayOnly ? 1 : 0, maxZonesOverride ?? "",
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

            if (hidden || bars.length < 3) {
                setGapCount(0);
                return;
            }

            // Cache detectFVG + timestamp maps so 60fps panning never recomputes FVGs!
            const gapsKey = `${bars.length}|${bars[0]?.time || 0}|${lastBar?.time || 0}|${lastBar?.high || 0}|${lastBar?.low || 0}|${lastBar?.close || 0}`;
            if (gapsKey !== cachedGapsKey) {
                cachedGapsKey = gapsKey;
                cachedGaps = detectFVG(bars);
                cachedSecArr = bars.map((b) => Math.floor(b.time / 1000));
                cachedBarTimeToIdx = new Map();
                for (let i = 0; i < cachedSecArr.length; i++) {
                    cachedBarTimeToIdx.set(cachedSecArr[i], i);
                }
                const sampleDiffs = [];
                for (let i = Math.max(1, cachedSecArr.length - 40); i < cachedSecArr.length; i++) {
                    const d = cachedSecArr[i] - cachedSecArr[i - 1];
                    if (d > 0) sampleDiffs.push(d);
                }
                sampleDiffs.sort((a, b) => a - b);
                cachedMedStepSec = sampleDiffs.length ? sampleDiffs[Math.floor(sampleDiffs.length / 2)] : 60;
                cachedMatchTolSec = Math.max(30, cachedMedStepSec * 0.55);
            }
            const secArr = cachedSecArr;
            const matchTolSec = cachedMatchTolSec;

            // Sample exact pixel -> timestamp mapping across visible plot width (sub-pixel smooth!)
            const xBySec = new Map();
            const visSecs = [];
            const stepPx = Math.max(1, Math.min(2.5, barSpacing * 0.25));
            let firstVisSec = Infinity;
            let lastVisSec = -Infinity;
            let firstVisX = 0;
            let lastVisX = plotW;

            for (let x = 0; x <= plotW; x += stepPx) {
                let t = null;
                try {
                    t = timeScale.coordinateToTime(x);
                } catch {
                    break;
                }
                if (t == null || !Number.isFinite(t)) continue;
                const entry = xBySec.get(t);
                if (entry) {
                    entry.sum += x;
                    entry.count += 1;
                } else {
                    xBySec.set(t, { sum: x, count: 1 });
                    visSecs.push(t);
                }
                if (t < firstVisSec) {
                    firstVisSec = t;
                    firstVisX = x;
                }
                if (t > lastVisSec) {
                    lastVisSec = t;
                    lastVisX = x;
                }
            }
            if (!visSecs.length) return;

            // Build exact visBarIdx -> pixel X map directly from TradingView's own coordinates
            const xByIdx = new Map();
            let anchorIdx = -1;
            let anchorX = 0;
            let rightAnchorIdx = -1;
            let rightAnchorX = 0;

            for (const vt of visSecs) {
                const pos = xBySec.get(vt);
                const px = pos.sum / pos.count;
                let idx = cachedBarTimeToIdx.get(vt);
                if (idx === undefined) {
                    const ni = nearestIdx(secArr, vt);
                    if (Math.abs(secArr[ni] - vt) <= matchTolSec) idx = ni;
                }
                if (idx === undefined) continue;
                xByIdx.set(idx, px);
                if (anchorIdx === -1 || idx < anchorIdx) {
                    anchorIdx = idx;
                    anchorX = px;
                }
                if (idx > rightAnchorIdx) {
                    rightAnchorIdx = idx;
                    rightAnchorX = px;
                }
            }
            if (anchorIdx === -1) { sigRef.current = ""; return; }

            // Exact pixel center for any bar index (even those off-screen left/right during pan!)
            const exactX = (idx) => {
                const direct = xByIdx.get(idx);
                if (direct !== undefined) return direct;
                // Anchor to closest known visible edge using exact TradingView barSpacing
                if (idx < anchorIdx) return anchorX - (anchorIdx - idx) * barSpacing;
                if (idx > rightAnchorIdx) return rightAnchorX + (idx - rightAnchorIdx) * barSpacing;
                // Fallback for interior skipped bar (e.g. narrow zoom): nearest known visible neighbor + barSpacing
                const niLeft = anchorIdx + Math.round(((idx - anchorIdx) / Math.max(1, rightAnchorIdx - anchorIdx)) * (rightAnchorIdx - anchorIdx));
                const probe = xByIdx.get(niLeft);
                return probe !== undefined ? probe : anchorX + (idx - anchorIdx) * barSpacing;
            };

            // Compute & filter FVG gaps
            const filtered = [];
            for (const g of cachedGaps) {
                if (!prefs.showBull && g.type === "bullish") continue;
                if (!prefs.showBear && g.type === "bearish") continue;
                if (!prefs.showFilled && g.filled) continue;
                const refPrice = Math.max(0.01, (g.top + g.bottom) / 2);
                const gapPct = (Math.abs(g.top - g.bottom) / refPrice) * 100;
                if (prefs.minGapPct > 0 && gapPct < prefs.minGapPct) continue;
                filtered.push(g);
            }

            // Restrict to last trading day's FVG(s) when `lastDayOnly` is set (falls back to latest overall if last day has none).
            let candidatePool = filtered;
            if (lastDayOnly && lastBar && filtered.length) {
                const lastDayYmd = new Date(lastBar.time + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
                const sameDay = filtered.filter((g) => {
                    const gb = bars[g.startIndex];
                    if (!gb) return false;
                    return new Date(gb.time + 5.5 * 3600 * 1000).toISOString().slice(0, 10) === lastDayYmd;
                });
                if (sameDay.length) candidatePool = sameDay;
            }

            // Keep only the most recent `maxZones` relevant gaps overlapping visible window
            const limit = maxZonesOverride != null ? Math.max(1, Number(maxZonesOverride) || 1) : prefs.maxZones;
            const visibleCandidates = candidatePool.filter((g) => {
                const maxEnd = prefs.stopAtMitigation && g.filled
                    ? Math.min(g.filledIndex, g.startIndex + prefs.extendBars)
                    : g.startIndex + prefs.extendBars;
                return maxEnd >= anchorIdx - 2 && g.startIndex <= rightAnchorIdx + 2;
            });
            const toDraw = visibleCandidates.slice(-limit);

            const palette = getFvgTheme(theme, isDark, prefs);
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
            for (const gap of toDraw) {
                const endIdx =
                    prefs.stopAtMitigation && gap.filled
                        ? Math.min(gap.filledIndex, gap.startIndex + prefs.extendBars)
                        : gap.startIndex + prefs.extendBars;

                const x1Raw = exactX(gap.startIndex);
                const x2Raw = exactX(endIdx);
                if (x1Raw == null || x2Raw == null) continue;
                const x1 = Math.max(-2, x1Raw);
                const x2 = Math.min(plotW + 2, x2Raw);
                if (x2 <= x1 + 0.5) continue;

                const yTop = yOf(Math.max(gap.top, gap.bottom));
                const yBot = yOf(Math.min(gap.top, gap.bottom));
                const minY = Math.min(yTop, yBot);
                const maxY = Math.max(yTop, yBot);
                if (maxY < -10 || minY > plotH + 10) continue;

                const h = maxY - minY;
                const isBull = gap.type === "bullish";
                const fill = isBull ? palette.bullFill : palette.bearFill;
                const line = isBull ? palette.bullLine : palette.bearLine;

                if (h < 1.5) {
                    ctx.strokeStyle = line;
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    const ym = Math.round((minY + maxY) / 2) + 0.5;
                    ctx.moveTo(x1, ym);
                    ctx.lineTo(x2, ym);
                    ctx.stroke();
                } else {
                    ctx.fillStyle = fill;
                    ctx.fillRect(x1, minY, x2 - x1, h);
                }
                drawn++;
            }

            ctx.restore();
            setGapCount(drawn);
        };

        rafId = requestAnimationFrame(draw);
        return () => {
            active = false;
            cancelAnimationFrame(rafId);
        };
    }, [open, hostRef, containerRef, getActiveChart, getLoadedBars, symbol, resolution, isDark, theme, hidden, prefs, lastDayOnly, maxZonesOverride, stackIndex]);

    if (!open) return null;

    const palette = getFvgTheme(theme, isDark, prefs);

    return (
        <div className={dialogOpen ? "hidden" : ""}>
            <canvas
                ref={canvasRef}
                className="pointer-events-none absolute z-[2]"
                aria-hidden="true"
            />

            {/* TradingView-style minimal inline legend row with hover-reveal actions */}
            <div
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                className="pointer-events-auto absolute z-[6] inline-flex h-5 items-center gap-1.5 rounded-[4px] px-1.5 text-[11px] leading-none backdrop-blur-[3px] select-none transition-colors"
                style={{
                    left: `${legendPos.left}px`,
                    top: `${legendPos.top}px`,
                    ...getLegendChipColors(theme, isDark, hovered || settingsOpen, palette.ui.panelBorder),
                    color: palette.ui.text,
                }}
            >
                <span className="font-medium tracking-tight" style={{ opacity: hidden ? 0.5 : 1 }}>
                    FVG
                </span>
                <span className="font-mono text-[11px]" style={{ color: palette.ui.muted, opacity: hidden ? 0.45 : 0.9 }}>
                    {maxZonesOverride === 1 ? "Last" : `${prefs.minGapPct} ${prefs.stopAtMitigation ? 1 : 0} ${prefs.extendBars}`}
                </span>

                {(hovered || settingsOpen) && (
                    <span className="ml-0.5 inline-flex items-center gap-0.5">
                        <button
                            type="button"
                            onClick={() => setHidden((v) => !v)}
                            title={hidden ? "Show FVG" : "Hide FVG"}
                            className="rounded p-0.5 hover:bg-black/15 cursor-pointer"
                            style={{ color: palette.ui.muted }}
                        >
                            {hidden ? <FiEyeOff size={12} /> : <FiEye size={12} />}
                        </button>
                        <button
                            type="button"
                            onClick={() => setSettingsOpen((v) => !v)}
                            title="FVG Settings"
                            className="rounded p-0.5 hover:bg-black/15 cursor-pointer"
                            style={{ color: palette.ui.muted }}
                        >
                            <FiSettings size={12} />
                        </button>
                        {onClose && (
                            <button
                                type="button"
                                onClick={onClose}
                                title="Remove FVG"
                                className="rounded p-0.5 hover:bg-black/15 cursor-pointer"
                                style={{ color: palette.ui.muted }}
                            >
                                <FiX size={12} />
                            </button>
                        )}
                    </span>
                )}
            </div>

            {/* Compact TradingView-style FVG Settings Popover */}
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
                        <span className="font-semibold">Fair Value Gap ({gapCount} visible)</span>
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
                        <span style={{ color: palette.ui.muted }}>Extend Bars</span>
                        <input
                            type="number"
                            min={2}
                            max={200}
                            value={prefs.extendBars}
                            onChange={(e) => setPrefs((p) => ({ ...p, extendBars: Math.max(2, Math.min(200, Number(e.target.value) || 20)) }))}
                            className="w-16 rounded border px-1.5 py-0.5 text-right font-mono"
                            style={{ backgroundColor: palette.ui.inputBg, borderColor: palette.ui.panelBorder, color: palette.ui.text }}
                        />
                    </label>

                    <label className="flex items-center justify-between gap-2">
                        <span style={{ color: palette.ui.muted }}>Min Gap (%)</span>
                        <input
                            type="number"
                            min={0}
                            max={2}
                            step={0.05}
                            value={prefs.minGapPct}
                            onChange={(e) => setPrefs((p) => ({ ...p, minGapPct: Math.max(0, Math.min(2, Number(e.target.value) || 0)) }))}
                            className="w-16 rounded border px-1.5 py-0.5 text-right font-mono"
                            style={{ backgroundColor: palette.ui.inputBg, borderColor: palette.ui.panelBorder, color: palette.ui.text }}
                        />
                    </label>

                    <label className="flex items-center justify-between gap-2">
                        <span style={{ color: palette.ui.muted }}>Opacity ({prefs.opacity}%)</span>
                        <input
                            type="range"
                            min={10}
                            max={60}
                            value={prefs.opacity}
                            onChange={(e) => setPrefs((p) => ({ ...p, opacity: Number(e.target.value) }))}
                            className="w-28 accent-emerald-500 cursor-pointer"
                        />
                    </label>

                    <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={prefs.stopAtMitigation}
                                onChange={(e) => setPrefs((p) => ({ ...p, stopAtMitigation: e.target.checked }))}
                            />
                            <span>Stop on Fill</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={prefs.showFilled}
                                onChange={(e) => setPrefs((p) => ({ ...p, showFilled: e.target.checked }))}
                            />
                            <span>Show Filled</span>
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
                            className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                        >
                            Done
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
