// components/AnchoredVwapOverlay.jsx — TradingView-style Anchored VWAP (AVWAP) overlay.
// Matches the exact visual style from the reference screenshot:
//   - Anchored at latest Session open (default), Week open, Swing High, or Swing Low
//   - Blue center AVWAP line + green upper/lower Standard Deviation bands
//   - Subtle translucent green fill between upper & lower bands
//   - Right-edge colored price badges (auto de-overlapped)
//   - 60fps pan/drag/zoom tracking, Light/Dark/Ocean themes, localStorage persistence.

import { useEffect, useRef, useState } from "react";
import { FiEye, FiEyeOff, FiSettings, FiX } from "react-icons/fi";

import { setOwnerBadges, clearOwnerBadges, getResolvedBadgeY, getBadgeRegistryVersion, hasOpenIframeDialog } from "./overlayBadgeRegistry";
const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const AVWAP_PREFS_KEY = "bs_tv_avwap_prefs_v1";

const DEFAULT_PREFS = {
    anchor: "session", // session | week | swing_high | swing_low
    source: "hlc3",    // hlc3 | close | hl2 | ohlc4
    stdevMult: 1,      // standard deviation multiplier (default 1 SD)
    showBands: true,
    showFill: true,
    fillOpacity: 11,   // %
    showPrices: true,
};

function loadPrefs() {
    try {
        const raw = localStorage.getItem(AVWAP_PREFS_KEY);
        if (!raw) return { ...DEFAULT_PREFS };
        const p = JSON.parse(raw);
        return {
            anchor: ["session", "week", "swing_high", "swing_low"].includes(p.anchor) ? p.anchor : "session",
            source: ["hlc3", "close", "hl2", "ohlc4"].includes(p.source) ? p.source : "hlc3",
            stdevMult: Math.max(0.25, Math.min(4, Number(p.stdevMult) || 1)),
            showBands: p.showBands !== false,
            showFill: p.showFill !== false,
            fillOpacity: Math.max(4, Math.min(35, Number(p.fillOpacity) || 11)),
            showPrices: p.showPrices !== false,
        };
    } catch {
        return { ...DEFAULT_PREFS };
    }
}

function getSourcePrice(bar, source) {
    if (source === "close") return bar.close;
    if (source === "hl2") return (bar.high + bar.low) / 2;
    if (source === "ohlc4") return (bar.open + bar.high + bar.low + bar.close) / 4;
    return (bar.high + bar.low + bar.close) / 3; // hlc3
}

function istYmd(ms) {
    return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function weekKeyOf(ymd) {
    const [y, m, d] = ymd.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const dow = (dt.getUTCDay() + 6) % 7;
    return new Date(Date.UTC(y, m - 1, d - dow)).toISOString().slice(0, 10);
}

export function findAnchorIndex(bars, anchor = "session", resolution = "5") {
    if (!Array.isArray(bars) || !bars.length) return -1;
    const n = bars.length;
    const isIntraday = /^\d+$/.test(String(resolution || "1D"));
    const effectiveAnchor = !isIntraday && anchor === "session" ? "month" : anchor;

    if (effectiveAnchor === "month") {
        const curMo = istYmd(bars[n - 1].time).slice(0, 7);
        for (let i = n - 1; i >= 0; i--) {
            if (istYmd(bars[i].time).slice(0, 7) !== curMo) return Math.min(n - 1, i + 1);
        }
        return Math.max(0, n - 20);
    }
    if (effectiveAnchor === "week") {
        const curWk = weekKeyOf(istYmd(bars[n - 1].time));
        for (let i = n - 1; i >= 0; i--) {
            if (weekKeyOf(istYmd(bars[i].time)) !== curWk) return Math.min(n - 1, i + 1);
        }
        return Math.max(0, n - 5);
    }
    if (effectiveAnchor === "swing_high") {
        const start = Math.max(0, n - 150);
        let best = start;
        for (let i = start; i < n; i++) if (bars[i].high >= bars[best].high) best = i;
        return best;
    }
    if (effectiveAnchor === "swing_low") {
        const start = Math.max(0, n - 150);
        let best = start;
        for (let i = start; i < n; i++) if (bars[i].low <= bars[best].low) best = i;
        return best;
    }
    // Default intraday "session" -> first bar of the latest IST trading day
    const lastDay = istYmd(bars[n - 1].time);
    for (let i = n - 1; i >= 0; i--) {
        if (istYmd(bars[i].time) !== lastDay) return Math.min(n - 1, i + 1);
    }
    return 0;
}

/**
 * Pure volume-weighted Anchored VWAP + Standard Deviation bands calculation.
 * Returns [{ index, vwap, upper, lower }] from `anchorIndex` through end of `bars`.
 */
export function computeAnchoredVwap(bars, anchorIndex, { source = "hlc3", stdevMult = 1 } = {}) {
    if (!Array.isArray(bars) || !bars.length || anchorIndex < 0 || anchorIndex >= bars.length) return [];
    let cumV = 0;
    let cumPV = 0;
    let cumPV2 = 0;
    const out = [];

    for (let i = anchorIndex; i < bars.length; i++) {
        const b = bars[i];
        const p = getSourcePrice(b, source);
        const w = Number(b.volume) > 0 ? Number(b.volume) : 1;
        cumV += w;
        cumPV += p * w;
        cumPV2 += p * p * w;
        const vwap = cumPV / cumV;
        const variance = Math.max(0, cumPV2 / cumV - vwap * vwap);
        const sd = Math.sqrt(variance) * stdevMult;
        out.push({
            index: i,
            vwap,
            upper: vwap + sd,
            lower: vwap - sd,
        });
    }
    return out;
}

function getThemeColors(theme, isDark, fillOpacity) {
    const isLight = !isDark || theme === "light";
    const alpha = Math.max(0.04, Math.min(0.35, fillOpacity / 100));
    const ui =
        theme === "ocean"
            ? { text: "#e0f2fe", muted: "#7dd3fc", hoverBg: "rgba(14, 42, 66, 0.88)", panelBg: "#0b2235", panelBorder: "rgba(56, 189, 248, 0.28)", inputBg: "#071826" }
            : isLight
            ? { text: "#131722", muted: "#6a6d78", hoverBg: "rgba(255, 255, 255, 0.92)", panelBg: "#ffffff", panelBorder: "rgba(19, 23, 34, 0.14)", inputBg: "#f0f3fa" }
            : { text: "#d1d4dc", muted: "#868993", hoverBg: "rgba(30, 34, 45, 0.88)", panelBg: "#1e222d", panelBorder: "rgba(148, 163, 184, 0.22)", inputBg: "#131722" };

    return {
        vwap: isLight ? "#1d4ed8" : "#2962ff",
        band: isLight ? "#16a34a" : "#4caf50",
        fill: `rgba(76, 175, 80, ${alpha})`,
        ui,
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

export default function AnchoredVwapOverlay({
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
    const [legendPos, setLegendPos] = useState({ left: 10, top: 134 });
    const [lastVals, setLastVals] = useState(null);

    const settingsOpen = localSettingsOpen || settingsOpenExternal;
    const setSettingsOpen = (val) => {
        const next = typeof val === "function" ? val(settingsOpen) : Boolean(val);
        setLocalSettingsOpen(next);
        onSettingsOpenChange?.(next);
    };

    useEffect(() => {
        try { localStorage.setItem(AVWAP_PREFS_KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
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

    const [dialogOpen, setDialogOpen] = useState(false);

    useEffect(() => {
        if (!open) { clearOwnerBadges("avwap"); return; }
        let rafId = 0;
        let active = true;
        let cachedRect = null;
        let lastRectAt = 0;
        let lastDialogAt = 0;
        let lastDialogVal = false;
        let cachedKey = "";
        let cachedSeries = [];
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
                    if (dOpen) clearOwnerBadges("avwap");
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
                bars.length, lastBar?.time || 0, lastBar?.close || 0, lastBar?.volume || 0,
                isInverted ? 1 : 0, isLog ? 1 : 0, isDark ? 1 : 0, theme,
                hidden ? 1 : 0, stackIndex,
                prefs.anchor, prefs.source, prefs.stdevMult,
                prefs.showBands ? 1 : 0, prefs.showFill ? 1 : 0, prefs.fillOpacity, prefs.showPrices ? 1 : 0,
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

            if (hidden || bars.length < 2) { clearOwnerBadges("avwap"); return; }

            const cacheKey = `${bars.length}|${bars[0]?.time || 0}|${lastBar?.time || 0}|${lastBar?.close || 0}|${lastBar?.volume || 0}|${resolution}|${prefs.anchor}|${prefs.source}|${prefs.stdevMult}`;
            if (cacheKey !== cachedKey) {
                cachedKey = cacheKey;
                const aIdx = findAnchorIndex(bars, prefs.anchor, resolution);
                cachedSeries = computeAnchoredVwap(bars, aIdx, { source: prefs.source, stdevMult: prefs.stdevMult });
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
                if (cachedSeries.length) {
                    const lastPt = cachedSeries[cachedSeries.length - 1];
                    setLastVals({
                        vwap: lastPt.vwap,
                        upper: lastPt.upper,
                        lower: lastPt.lower,
                    });
                }
            }
            if (!cachedSeries.length) return;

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

            const pts = cachedSeries.map((pt) => ({
                x: exactX(pt.index),
                yV: yOf(pt.vwap),
                yU: yOf(pt.upper),
                yL: yOf(pt.lower),
                ...pt,
            }));

            const colors = getThemeColors(theme, isDark, prefs.fillOpacity);

            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, plotW, plotH);
            ctx.clip();

            // 1. Translucent green fill between Upper & Lower ±SD bands (matches screenshot!)
            if (prefs.showBands && prefs.showFill && pts.length >= 2) {
                ctx.fillStyle = colors.fill;
                ctx.beginPath();
                ctx.moveTo(pts[0].x, pts[0].yU);
                for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yU);
                for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i].x, pts[i].yL);
                ctx.closePath();
                ctx.fill();
            }

            // 2. Green Upper & Lower ±SD band lines
            if (prefs.showBands && pts.length >= 2) {
                ctx.strokeStyle = colors.band;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(pts[0].x, pts[0].yU);
                for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yU);
                ctx.stroke();

                ctx.beginPath();
                ctx.moveTo(pts[0].x, pts[0].yL);
                for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yL);
                ctx.stroke();
            }

            // 3. Blue center Anchored VWAP line
            if (pts.length >= 2) {
                ctx.strokeStyle = colors.vwap;
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(pts[0].x, pts[0].yV);
                for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yV);
                ctx.stroke();
            }

            // 4. Right-edge colored price badges (cross-overlay de-overlapped!)
            if (prefs.showPrices && pts.length) {
                const last = pts[pts.length - 1];
                ctx.font = '600 10px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
                ctx.textBaseline = "middle";
                const badges = [
                    { id: "vwap", y: last.yV, color: colors.vwap, text: last.vwap.toFixed(2) },
                ];
                // Only emit SD band badges when spread is distinct (avoids 3 identical badges on 1-bar anchor!)
                const hasSpread = prefs.showBands && Math.abs(last.upper - last.lower) > 0.01;
                if (hasSpread) {
                    badges.push({ id: "upper", y: last.yU, color: colors.band, text: last.upper.toFixed(2) });
                    badges.push({ id: "lower", y: last.yL, color: colors.band, text: last.lower.toFixed(2) });
                }
                setOwnerBadges("avwap", badges.map((b) => ({ id: b.id, rawY: b.y, height: 15 })), plotH);
                for (const b of badges) {
                    const labelY = getResolvedBadgeY("avwap", b.id, b.y);
                    if (labelY < -10 || labelY > plotH + 10) continue;
                    const bw = ctx.measureText(b.text).width + 8;
                    if (Math.abs(labelY - b.y) > 2) {
                        ctx.strokeStyle = b.color;
                        ctx.lineWidth = 0.75;
                        ctx.beginPath();
                        ctx.moveTo(plotW - bw - 8, b.y);
                        ctx.lineTo(plotW - bw, labelY);
                        ctx.stroke();
                    }
                    ctx.fillStyle = b.color;
                    ctx.fillRect(plotW - bw, labelY - 7, bw, 14);
                    ctx.fillStyle = "#ffffff";
                    ctx.fillText(b.text, plotW - bw + 4, labelY);
                }
            } else {
                clearOwnerBadges("avwap");
            }

            ctx.restore();
        };

        rafId = requestAnimationFrame(draw);
        return () => {
            active = false;
            clearOwnerBadges("avwap");
            cancelAnimationFrame(rafId);
        };
    }, [open, hostRef, containerRef, getActiveChart, getLoadedBars, symbol, resolution, isDark, theme, hidden, stackIndex, prefs]);

    if (!open) return null;

    const colors = getThemeColors(theme, isDark, prefs.fillOpacity);

    return (
        <div className={dialogOpen ? "hidden" : ""}>
            <canvas ref={canvasRef} className="pointer-events-none absolute z-[3]" aria-hidden="true" />

            <div
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                className="pointer-events-auto absolute z-[6] inline-flex items-center gap-1.5 rounded-[4px] px-1.5 py-0.5 text-[12px] leading-4 select-none transition-colors"
                style={{
                    left: `${legendPos.left}px`,
                    top: `${legendPos.top}px`,
                    backgroundColor: hovered || settingsOpen ? colors.ui.hoverBg : "transparent",
                    color: colors.ui.text,
                    border: hovered || settingsOpen ? `1px solid ${colors.ui.panelBorder}` : "1px solid transparent",
                }}
            >
                <span className="font-medium tracking-tight" style={{ opacity: hidden ? 0.5 : 1 }}>
                    AVWAP
                </span>
                <span className="font-mono text-[11px]" style={{ color: colors.ui.muted, opacity: hidden ? 0.45 : 0.9 }}>
                    {prefs.source} {prefs.anchor} {prefs.stdevMult}SD
                </span>
                {!hidden && lastVals && (
                    <span className="hidden sm:inline-flex items-center gap-1 font-mono text-[11px] tabular-nums">
                        <span style={{ color: colors.vwap }}>{lastVals.vwap.toFixed(2)}</span>
                        {prefs.showBands && Math.abs(lastVals.upper - lastVals.lower) > 0.01 && (
                            <>
                                <span style={{ color: colors.band }}>{lastVals.upper.toFixed(2)}</span>
                                <span style={{ color: colors.band }}>{lastVals.lower.toFixed(2)}</span>
                            </>
                        )}
                    </span>
                )}

                {(hovered || settingsOpen) && (
                    <span className="ml-0.5 inline-flex items-center gap-0.5">
                        <button type="button" onClick={() => setHidden((v) => !v)} title={hidden ? "Show AVWAP" : "Hide AVWAP"} className="rounded p-0.5 hover:bg-black/15 cursor-pointer" style={{ color: colors.ui.muted }}>
                            {hidden ? <FiEyeOff size={12} /> : <FiEye size={12} />}
                        </button>
                        <button type="button" onClick={() => setSettingsOpen((v) => !v)} title="AVWAP Settings" className="rounded p-0.5 hover:bg-black/15 cursor-pointer" style={{ color: colors.ui.muted }}>
                            <FiSettings size={12} />
                        </button>
                        {onClose && (
                            <button type="button" onClick={onClose} title="Remove AVWAP" className="rounded p-0.5 hover:bg-black/15 cursor-pointer" style={{ color: colors.ui.muted }}>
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
                        backgroundColor: colors.ui.panelBg,
                        borderColor: colors.ui.panelBorder,
                        color: colors.ui.text,
                    }}
                >
                    <div className="flex items-center justify-between border-b pb-1.5" style={{ borderColor: colors.ui.panelBorder }}>
                        <span className="font-semibold">Anchored VWAP</span>
                        <button type="button" onClick={() => setSettingsOpen(false)} className="p-0.5 rounded hover:bg-black/15 cursor-pointer" style={{ color: colors.ui.muted }}>
                            <FiX size={13} />
                        </button>
                    </div>

                    <label className="flex items-center justify-between gap-2">
                        <span style={{ color: colors.ui.muted }}>Anchor</span>
                        <select value={prefs.anchor} onChange={(e) => setPrefs((p) => ({ ...p, anchor: e.target.value }))} className="rounded border px-1.5 py-0.5" style={{ backgroundColor: colors.ui.inputBg, borderColor: colors.ui.panelBorder, color: colors.ui.text }}>
                            <option value="session">Session Open</option>
                            <option value="week">Week Open</option>
                            <option value="swing_high">Swing High</option>
                            <option value="swing_low">Swing Low</option>
                        </select>
                    </label>
                    <label className="flex items-center justify-between gap-2">
                        <span style={{ color: colors.ui.muted }}>Source</span>
                        <select value={prefs.source} onChange={(e) => setPrefs((p) => ({ ...p, source: e.target.value }))} className="rounded border px-1.5 py-0.5" style={{ backgroundColor: colors.ui.inputBg, borderColor: colors.ui.panelBorder, color: colors.ui.text }}>
                            <option value="hlc3">hlc3</option>
                            <option value="close">close</option>
                            <option value="hl2">hl2</option>
                            <option value="ohlc4">ohlc4</option>
                        </select>
                    </label>
                    <label className="flex items-center justify-between gap-2">
                        <span style={{ color: colors.ui.muted }}>StDev Mult</span>
                        <input type="number" min={0.25} max={4} step={0.25} value={prefs.stdevMult} onChange={(e) => setPrefs((p) => ({ ...p, stdevMult: Math.max(0.25, Math.min(4, Number(e.target.value) || 1)) }))} className="w-16 rounded border px-1.5 py-0.5 text-right font-mono" style={{ backgroundColor: colors.ui.inputBg, borderColor: colors.ui.panelBorder, color: colors.ui.text }} />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                        <span style={{ color: colors.ui.muted }}>Band Fill ({prefs.fillOpacity}%)</span>
                        <input type="range" min={4} max={35} value={prefs.fillOpacity} onChange={(e) => setPrefs((p) => ({ ...p, fillOpacity: Number(e.target.value) }))} className="w-28 accent-emerald-500 cursor-pointer" />
                    </label>

                    <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input type="checkbox" checked={prefs.showBands} onChange={(e) => setPrefs((p) => ({ ...p, showBands: e.target.checked }))} />
                            <span>SD Bands</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input type="checkbox" checked={prefs.showFill} onChange={(e) => setPrefs((p) => ({ ...p, showFill: e.target.checked }))} />
                            <span>Band Fill</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                            <input type="checkbox" checked={prefs.showPrices} onChange={(e) => setPrefs((p) => ({ ...p, showPrices: e.target.checked }))} />
                            <span>Price Badges</span>
                        </label>
                    </div>

                    <div className="flex items-center justify-between border-t pt-2" style={{ borderColor: colors.ui.panelBorder }}>
                        <button type="button" onClick={() => setPrefs({ ...DEFAULT_PREFS })} className="text-[11px] hover:underline cursor-pointer" style={{ color: colors.ui.muted }}>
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
