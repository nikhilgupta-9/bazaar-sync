// components/AutoFibOverlay.jsx — TradingView-style Auto Fib Retracement overlay.
// Matches the exact visual style of TradingView's built-in "Auto Fib Retracement":
//   - Pivot / ZigZag swing detection (configurable Depth & Deviation)
//   - Translucent colored band fills spanning the swing leg -> latest bar
//   - Crisp horizontal extension lines extending right to the price axis
//   - Left labels: `ratio (price)` + right-edge colored price badges (de-overlapped)
//   - Full extensions: 0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618, 3.618, 4.236
//   - 60fps pan/drag/zoom sync, Light/Dark/Ocean themes, localStorage persistence.

import { useEffect, useRef, useState } from "react";
import { FiEye, FiEyeOff, FiSettings, FiX } from "react-icons/fi";

import { setOwnerBadges, clearOwnerBadges, getResolvedBadgeY, getBadgeRegistryVersion, hasOpenIframeDialog } from "./overlayBadgeRegistry";

const FIB_PREFS_KEY = "bs_tv_auto_fib_prefs_v1";

const DEFAULT_PREFS = {
    depth: 10,
    deviation: 3,
    extendRight: true,
    showFill: true,
    showTrendline: true,
    showExtensions: true,
    showPrices: true,
    reverse: false,
    fillOpacity: 14,
};

const FIB_LEVELS = [
    { ratio: 0, color: "#787b86", rgb: [120, 123, 134], ext: false },
    { ratio: 0.236, color: "#ef4444", rgb: [239, 68, 68], ext: false },
    { ratio: 0.382, color: "#4caf50", rgb: [76, 175, 80], ext: false },
    { ratio: 0.5, color: "#26a69a", rgb: [38, 166, 154], ext: false },
    { ratio: 0.618, color: "#0891b2", rgb: [8, 145, 178], ext: false },
    { ratio: 0.786, color: "#3b82f6", rgb: [59, 130, 246], ext: false },
    { ratio: 1, color: "#787b86", rgb: [120, 123, 134], ext: false },
    { ratio: 1.618, color: "#2962ff", rgb: [41, 98, 255], ext: true },
    { ratio: 2.618, color: "#e53935", rgb: [229, 57, 53], ext: true },
    { ratio: 3.618, color: "#ab47bc", rgb: [171, 71, 188], ext: true },
    { ratio: 4.236, color: "#e11d48", rgb: [225, 29, 72], ext: true },
];

function loadPrefs() {
    try {
        const raw = localStorage.getItem(FIB_PREFS_KEY);
        if (!raw) return { ...DEFAULT_PREFS };
        const p = JSON.parse(raw);
        return {
            depth: Math.max(2, Math.min(50, Number(p.depth) || 10)),
            deviation: Math.max(0.1, Math.min(15, Number(p.deviation) || 3)),
            extendRight: p.extendRight !== false,
            showFill: p.showFill !== false,
            showTrendline: p.showTrendline !== false,
            showExtensions: p.showExtensions !== false,
            showPrices: p.showPrices !== false,
            reverse: Boolean(p.reverse),
            fillOpacity: Math.max(5, Math.min(40, Number(p.fillOpacity) || 14)),
        };
    } catch {
        return { ...DEFAULT_PREFS };
    }
}

function getUiTheme(theme, isDark) {
    const isLight = !isDark || theme === "light";
    if (theme === "ocean") {
        return { text: "#e0f2fe", muted: "#7dd3fc", hoverBg: "rgba(14, 42, 66, 0.88)", panelBg: "#0b2235", panelBorder: "rgba(56, 189, 248, 0.28)", inputBg: "#071826", badgeText: "#ffffff" };
    }
    if (isLight) {
        return { text: "#131722", muted: "#6a6d78", hoverBg: "rgba(255, 255, 255, 0.92)", panelBg: "#ffffff", panelBorder: "rgba(19, 23, 34, 0.14)", inputBg: "#f0f3fa", badgeText: "#ffffff" };
    }
    return { text: "#d1d4dc", muted: "#868993", hoverBg: "rgba(30, 34, 45, 0.88)", panelBg: "#1e222d", panelBorder: "rgba(148, 163, 184, 0.22)", inputBg: "#131722", badgeText: "#ffffff" };
}

/**
 * Finds the most recent significant High/Low swing leg (TradingView Auto Fib style).
 * Uses `depth` pivot bars and falls back cleanly to the recent window extreme so
 * intraday indices (NIFTY 5m with ~0.4% moves) always pick a meaningful crisp leg!
 */
export function detectAutoFibSwing(bars, depth = 10, deviation = 3) {
    if (!Array.isArray(bars) || bars.length < Math.max(6, depth + 2)) return null;
    const d = Math.max(2, Math.floor(depth));
    const n = bars.length;

    // Collect local pivot highs & lows
    const pivots = [];
    for (let i = d; i < n - Math.max(1, Math.floor(d / 3)); i++) {
        let isHigh = true;
        let isLow = true;
        const hi = bars[i].high;
        const lo = bars[i].low;
        const rEnd = Math.min(n - 1, i + Math.max(2, Math.floor(d / 2)));
        for (let j = i - d; j <= rEnd; j++) {
            if (j === i) continue;
            if (bars[j].high > hi) isHigh = false;
            if (bars[j].low < lo) isLow = false;
        }
        if (isHigh) pivots.push({ index: i, price: hi, type: "high" });
        else if (isLow) pivots.push({ index: i, price: lo, type: "low" });
    }

    // Build alternating zigzag keeping the most extreme pivot per run
    const zz = [];
    for (const p of pivots) {
        const last = zz[zz.length - 1];
        if (!last) {
            zz.push(p);
        } else if (last.type === p.type) {
            if ((p.type === "high" && p.price >= last.price) || (p.type === "low" && p.price <= last.price)) {
                zz[zz.length - 1] = p;
            }
        } else {
            zz.push(p);
        }
    }

    // Also inspect latest edge extreme after the last confirmed pivot
    let leg = null;
    const minSwingPct = Math.max(0.05, Math.min(deviation, 1.5)) * 0.2;
    for (let k = zz.length - 1; k >= 1; k--) {
        const a = zz[k - 1];
        const b = zz[k];
        const avg = (a.price + b.price) / 2;
        const movePct = avg > 0 ? (Math.abs(a.price - b.price) / avg) * 100 : 0;
        if (movePct >= minSwingPct) {
            leg = { p1: a, p2: b };
            break;
        }
    }

    // Refine p2 if price has pushed to a newer extreme after the last pivot
    if (leg) {
        const afterIdx = leg.p2.index;
        let extBar = leg.p2;
        for (let i = afterIdx + 1; i < n; i++) {
            if (leg.p2.type === "low" && bars[i].low <= extBar.price) {
                extBar = { index: i, price: bars[i].low, type: "low" };
            } else if (leg.p2.type === "high" && bars[i].high >= extBar.price) {
                extBar = { index: i, price: bars[i].high, type: "high" };
            }
        }
        leg.p2 = extBar;
    }

    // Fallback: latest lookback window high/low
    if (!leg) {
        const winStart = Math.max(0, n - Math.max(40, d * 6));
        let hiIdx = winStart, loIdx = winStart;
        for (let i = winStart; i < n; i++) {
            if (bars[i].high >= bars[hiIdx].high) hiIdx = i;
            if (bars[i].low <= bars[loIdx].low) loIdx = i;
        }
        leg =
            hiIdx <= loIdx
                ? { p1: { index: hiIdx, price: bars[hiIdx].high, type: "high" }, p2: { index: loIdx, price: bars[loIdx].low, type: "low" } }
                : { p1: { index: loIdx, price: bars[loIdx].low, type: "low" }, p2: { index: hiIdx, price: bars[hiIdx].high, type: "high" } };
    }

    const startPrice = leg.p1.price; // level 1 (origin of swing)
    const endPrice = leg.p2.price;   // level 0 (end of swing)
    if (!(Math.abs(startPrice - endPrice) > 0)) return null;

    return {
        startIndex: leg.p1.index,
        endIndex: Math.max(leg.p2.index, n - 1),
        pivotEndIndex: leg.p2.index,
        p1: leg.p1,
        p2: leg.p2,
        startPrice,
        endPrice,
    };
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
    let lo = 0, hi = arr.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (arr[mid] < target) lo = mid + 1;
        else hi = mid;
    }
    if (lo > 0 && Math.abs(arr[lo - 1] - target) < Math.abs(arr[lo] - target)) return lo - 1;
    return lo;
}

export default function AutoFibOverlay({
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
}) {
    const canvasRef = useRef(null);
    const sigRef = useRef("");
    const popoverRef = useRef(null);
    const [prefs, setPrefs] = useState(loadPrefs);
    const [hidden, setHidden] = useState(false);
    const [hovered, setHovered] = useState(false);
    const [localSettingsOpen, setLocalSettingsOpen] = useState(false);
    const [legendPos, setLegendPos] = useState({ left: 10, top: 114 });
    const [dialogOpen, setDialogOpen] = useState(false);

    const settingsOpen = localSettingsOpen || settingsOpenExternal;
    const setSettingsOpen = (val) => {
        const next = typeof val === "function" ? val(settingsOpen) : Boolean(val);
        setLocalSettingsOpen(next);
        onSettingsOpenChange?.(next);
    };

    useEffect(() => {
        try { localStorage.setItem(FIB_PREFS_KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
    }, [prefs]);

    useEffect(() => {
        if (!settingsOpen) return;
        const onDown = (e) => {
            if (popoverRef.current?.contains(e.target)) return;
            setSettingsOpen(false);
        };
        const onKey = (e) => { if (e.key === "Escape") setSettingsOpen(false); };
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
        if (!open) { clearOwnerBadges("fib"); return; }
        let rafId = 0;
        let active = true;
        let cachedRect = null;
        let lastRectAt = 0;
        let lastDialogAt = 0;
        let lastDialogVal = false;
        let cachedKey = "";
        let cachedSwing = null;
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
                    if (dOpen) clearOwnerBadges("fib");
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

            const legendTop = estimateLegendTopOffset(chart, top, stackIndex);
            const sig = [
                left, top, plotW, plotH, legendTop,
                pr.from.toFixed(5), pr.to.toFixed(5),
                barSpacing.toFixed(3), rightOffset.toFixed(3),
                vr?.from ?? "", vr?.to ?? "", tLeft ?? "", tMid ?? "", tRight ?? "", subBarShift,
                bars.length, lastBar?.time || 0, lastBar?.high || 0, lastBar?.low || 0, lastBar?.close || 0,
                isInverted ? 1 : 0, isLog ? 1 : 0, isDark ? 1 : 0, theme,
                hidden ? 1 : 0, stackIndex,
                prefs.depth, prefs.deviation, prefs.extendRight ? 1 : 0,
                prefs.showFill ? 1 : 0, prefs.showTrendline ? 1 : 0,
                prefs.showExtensions ? 1 : 0, prefs.showPrices ? 1 : 0,
                prefs.reverse ? 1 : 0, prefs.fillOpacity,
                getBadgeRegistryVersion(),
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

            if (hidden || bars.length < 6) { clearOwnerBadges("fib"); return; }

            const cacheKey = `${bars.length}|${bars[0]?.time || 0}|${lastBar?.time || 0}|${lastBar?.high || 0}|${lastBar?.low || 0}|${prefs.depth}|${prefs.deviation}`;
            if (cacheKey !== cachedKey) {
                cachedKey = cacheKey;
                cachedSwing = detectAutoFibSwing(bars, prefs.depth, prefs.deviation);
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
            if (!cachedSwing) { clearOwnerBadges("fib"); return; }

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

            const pStart = prefs.reverse ? cachedSwing.endPrice : cachedSwing.startPrice;
            const pEnd = prefs.reverse ? cachedSwing.startPrice : cachedSwing.endPrice;
            const diff = pStart - pEnd; // level = pEnd + diff * ratio

            const levels = FIB_LEVELS
                .filter((lv) => prefs.showExtensions || !lv.ext)
                .map((lv) => ({
                    ...lv,
                    price: pEnd + diff * lv.ratio,
                    y: yOf(pEnd + diff * lv.ratio),
                }));

            const xBoxLeft = Math.max(0, exactX(cachedSwing.startIndex));
            const xBoxRight = Math.min(plotW, exactX(cachedSwing.endIndex));
            const xLineEnd = prefs.extendRight ? plotW : xBoxRight;
            const fillAlpha = prefs.fillOpacity / 100;

            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, plotW, plotH);
            ctx.clip();

            // 1. Translucent band fills between adjacent Fib levels (box spans swing start -> latest bar)
            if (prefs.showFill && xBoxRight > xBoxLeft + 2) {
                for (let i = 0; i < levels.length - 1; i++) {
                    const a = levels[i];
                    const b = levels[i + 1];
                    const topY = Math.min(a.y, b.y);
                    const botY = Math.max(a.y, b.y);
                    if (botY < -10 || topY > plotH + 10) continue;
                    const [r, g, bl] = b.rgb;
                    ctx.fillStyle = `rgba(${r},${g},${bl},${fillAlpha})`;
                    ctx.fillRect(xBoxLeft, topY, xBoxRight - xBoxLeft, botY - topY);
                }
                // Crisp vertical framing edges of the Fib box (matches screenshot!)
                const allYs = levels.map((l) => l.y);
                const minBoxY = Math.min(...allYs);
                const maxBoxY = Math.max(...allYs);
                ctx.strokeStyle = isDark ? "rgba(148,163,184,0.28)" : "rgba(15,23,42,0.22)";
                ctx.lineWidth = 0.8;
                ctx.beginPath();
                ctx.moveTo(xBoxLeft + 0.4, minBoxY);
                ctx.lineTo(xBoxLeft + 0.4, maxBoxY);
                ctx.moveTo(xBoxRight - 0.4, minBoxY);
                ctx.lineTo(xBoxRight - 0.4, maxBoxY);
                ctx.stroke();
            }

            // 2. Dashed swing trendline connecting pivot High <-> Low
            if (prefs.showTrendline) {
                const tx1 = exactX(cachedSwing.p1.index);
                const ty1 = yOf(cachedSwing.p1.price);
                const tx2 = exactX(cachedSwing.pivotEndIndex);
                const ty2 = yOf(cachedSwing.p2.price);
                ctx.save();
                ctx.setLineDash([4, 4]);
                ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.55)" : "rgba(71, 85, 105, 0.55)";
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(tx1, ty1);
                ctx.lineTo(tx2, ty2);
                ctx.stroke();
                ctx.restore();
            }

            // 3. Horizontal Fibonacci lines + left labels + right-edge colored price badges
            ctx.font = '500 10px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
            ctx.textBaseline = "middle";

            const badgeItems = [];
            for (const lv of levels) {
                if (lv.y < -20 || lv.y > plotH + 20) continue;
                const y = Math.round(lv.y) + 0.5;
                ctx.strokeStyle = lv.color;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(xBoxLeft, y);
                ctx.lineTo(xLineEnd, y);
                ctx.stroke();

                // Left label: `0.618 (25324.96)` (matches screenshot!)
                const leftText = prefs.showPrices ? `${lv.ratio} (${lv.price.toFixed(2)})` : `${lv.ratio}`;
                const lw = ctx.measureText(leftText).width;
                const lx = Math.max(4, xBoxLeft - lw - 5);
                ctx.fillStyle = isDark ? "rgba(15, 23, 32, 0.65)" : "rgba(255, 255, 255, 0.72)";
                ctx.fillRect(lx - 2, y - 6, lw + 4, 12);
                ctx.fillStyle = lv.color;
                ctx.fillText(leftText, lx, y);

                if (prefs.showPrices && prefs.extendRight) {
                    const priceText = lv.price.toFixed(2);
                    const bw = ctx.measureText(priceText).width + 8;
                    badgeItems.push({ ...lv, y, labelY: y, priceText, bw });
                }
            }

            // Register right-edge price badges with shared coordinator so PDH/PDL, Auto Fib & AVWAP never collide!
            setOwnerBadges(
                "fib",
                badgeItems.map((b) => ({ id: String(b.ratio), rawY: b.y, height: 15 })),
                plotH
            );
            for (const b of badgeItems) {
                const labelY = getResolvedBadgeY("fib", String(b.ratio), b.y);
                const bx = plotW - b.bw;
                if (Math.abs(labelY - b.y) > 2) {
                    ctx.strokeStyle = b.color;
                    ctx.lineWidth = 0.75;
                    ctx.beginPath();
                    ctx.moveTo(bx - 8, b.y);
                    ctx.lineTo(bx, labelY);
                    ctx.stroke();
                }
                ctx.fillStyle = b.color;
                ctx.fillRect(bx, labelY - 7, b.bw, 14);
                ctx.fillStyle = "#ffffff";
                ctx.fillText(b.priceText, bx + 4, labelY);
            }

            ctx.restore();
        };

        rafId = requestAnimationFrame(draw);
        return () => {
            active = false;
            clearOwnerBadges("fib");
            cancelAnimationFrame(rafId);
        };
    }, [open, hostRef, containerRef, getActiveChart, getLoadedBars, symbol, resolution, isDark, theme, hidden, stackIndex, prefs]);

    if (!open) return null;

    const ui = getUiTheme(theme, isDark);

    return (
        <div className={dialogOpen ? "hidden" : ""}>
            <canvas ref={canvasRef} className="pointer-events-none absolute z-[2]" aria-hidden="true" />

            <div
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                className="pointer-events-auto absolute z-[6] inline-flex items-center gap-1.5 rounded-[4px] px-1.5 py-0.5 text-[12px] leading-4 select-none transition-colors"
                style={{
                    left: `${legendPos.left}px`,
                    top: `${legendPos.top}px`,
                    backgroundColor: hovered || settingsOpen ? ui.hoverBg : "transparent",
                    color: ui.text,
                    border: hovered || settingsOpen ? `1px solid ${ui.panelBorder}` : "1px solid transparent",
                }}
            >
                <span className="font-medium tracking-tight" style={{ opacity: hidden ? 0.5 : 1 }}>
                    Auto Fib Ret
                </span>
                <span className="font-mono text-[11px]" style={{ color: ui.muted, opacity: hidden ? 0.45 : 0.9 }}>
                    {prefs.deviation} {prefs.depth} {prefs.extendRight ? "Right" : "Box"}
                </span>

                {(hovered || settingsOpen) && (
                    <span className="ml-0.5 inline-flex items-center gap-0.5">
                        <button type="button" onClick={() => setHidden((v) => !v)} title={hidden ? "Show Auto Fib" : "Hide Auto Fib"} className="rounded p-0.5 hover:bg-black/15 cursor-pointer" style={{ color: ui.muted }}>
                            {hidden ? <FiEyeOff size={12} /> : <FiEye size={12} />}
                        </button>
                        <button type="button" onClick={() => setSettingsOpen((v) => !v)} title="Auto Fib Settings" className="rounded p-0.5 hover:bg-black/15 cursor-pointer" style={{ color: ui.muted }}>
                            <FiSettings size={12} />
                        </button>
                        {onClose && (
                            <button type="button" onClick={onClose} title="Remove Auto Fib" className="rounded p-0.5 hover:bg-black/15 cursor-pointer" style={{ color: ui.muted }}>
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
                        backgroundColor: ui.panelBg,
                        borderColor: ui.panelBorder,
                        color: ui.text,
                    }}
                >
                    <div className="flex items-center justify-between border-b pb-1.5" style={{ borderColor: ui.panelBorder }}>
                        <span className="font-semibold">Auto Fib Retracement</span>
                        <button type="button" onClick={() => setSettingsOpen(false)} className="p-0.5 rounded hover:bg-black/15 cursor-pointer" style={{ color: ui.muted }}>
                            <FiX size={13} />
                        </button>
                    </div>

                    <label className="flex items-center justify-between gap-2">
                        <span style={{ color: ui.muted }}>Depth</span>
                        <input type="number" min={2} max={50} value={prefs.depth} onChange={(e) => setPrefs((p) => ({ ...p, depth: Math.max(2, Math.min(50, Number(e.target.value) || 10)) }))} className="w-16 rounded border px-1.5 py-0.5 text-right font-mono" style={{ backgroundColor: ui.inputBg, borderColor: ui.panelBorder, color: ui.text }} />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                        <span style={{ color: ui.muted }}>Deviation</span>
                        <input type="number" min={0.1} max={15} step={0.5} value={prefs.deviation} onChange={(e) => setPrefs((p) => ({ ...p, deviation: Math.max(0.1, Math.min(15, Number(e.target.value) || 3)) }))} className="w-16 rounded border px-1.5 py-0.5 text-right font-mono" style={{ backgroundColor: ui.inputBg, borderColor: ui.panelBorder, color: ui.text }} />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                        <span style={{ color: ui.muted }}>Fill Opacity ({prefs.fillOpacity}%)</span>
                        <input type="range" min={5} max={40} value={prefs.fillOpacity} onChange={(e) => setPrefs((p) => ({ ...p, fillOpacity: Number(e.target.value) }))} className="w-28 accent-blue-500 cursor-pointer" />
                    </label>

                    <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input type="checkbox" checked={prefs.extendRight} onChange={(e) => setPrefs((p) => ({ ...p, extendRight: e.target.checked }))} />
                            <span>Extend Right</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input type="checkbox" checked={prefs.showFill} onChange={(e) => setPrefs((p) => ({ ...p, showFill: e.target.checked }))} />
                            <span>Band Fill</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input type="checkbox" checked={prefs.showExtensions} onChange={(e) => setPrefs((p) => ({ ...p, showExtensions: e.target.checked }))} />
                            <span>1.618–4.236</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input type="checkbox" checked={prefs.showTrendline} onChange={(e) => setPrefs((p) => ({ ...p, showTrendline: e.target.checked }))} />
                            <span>Trendline</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input type="checkbox" checked={prefs.showPrices} onChange={(e) => setPrefs((p) => ({ ...p, showPrices: e.target.checked }))} />
                            <span>Show Prices</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input type="checkbox" checked={prefs.reverse} onChange={(e) => setPrefs((p) => ({ ...p, reverse: e.target.checked }))} />
                            <span>Reverse</span>
                        </label>
                    </div>

                    <div className="flex items-center justify-between border-t pt-2" style={{ borderColor: ui.panelBorder }}>
                        <button type="button" onClick={() => setPrefs({ ...DEFAULT_PREFS })} className="text-[11px] hover:underline cursor-pointer" style={{ color: ui.muted }}>
                            Reset defaults
                        </button>
                        <button type="button" onClick={() => setSettingsOpen(false)} className="rounded bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 cursor-pointer">
                            Done
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
