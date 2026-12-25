// components/ReplayCutOverlay.jsx — TradingView-style "Select Bar to Cut" Replay overlay.
// While active:
//   - Covers ONLY the main chart plot pane with a crosshair cursor.
//   - Tracks mouse smoothly across candles, snapping to the nearest real bar timestamp.
//   - Renders a crisp dashed vertical cut line, shaded curtain dimming all future bars to the
//     right, and a compact floating badge (`✂ 24 Dec 11:35`) showing the exact cut point.
//   - Clicking any candle commits that bar index as the Replay start point.

import { useEffect, useRef, useState } from "react";
import { FiScissors } from "react-icons/fi";

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatCutTime(ms, resolution) {
    const dt = new Date(ms + IST_OFFSET_MS);
    const dd = dt.getUTCDate();
    const mon = MONTHS[dt.getUTCMonth()];
    const yyyy = dt.getUTCFullYear();
    const isIntraday = /^\d+$/.test(String(resolution || "1D"));
    if (!isIntraday) return `${dd} ${mon} ${yyyy}`;
    const hh = String(dt.getUTCHours()).padStart(2, "0");
    const mm = String(dt.getUTCMinutes()).padStart(2, "0");
    return `${dd} ${mon} ${hh}:${mm}`;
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

function nearestBarIndex(bars, targetMs) {
    if (!bars.length) return -1;
    let lo = 0;
    let hi = bars.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (bars[mid].time < targetMs) lo = mid + 1;
        else hi = mid;
    }
    if (lo > 0 && Math.abs(bars[lo - 1].time - targetMs) <= Math.abs(bars[lo].time - targetMs)) {
        return lo - 1;
    }
    return lo;
}

export default function ReplayCutOverlay({
    open,
    hostRef,
    containerRef,
    getActiveChart,
    getBars,
    resolution,
    isDark,
    theme = "dark",
    onSelectIndex,
}) {
    const [paneRect, setPaneRect] = useState(null);
    const [hover, setHover] = useState(null); // { x, idx, label, barsAhead }
    const lastRectSigRef = useRef("");

    useEffect(() => {
        if (!open) {
            setHover(null);
            return;
        }
        let rafId = 0;
        let active = true;

        const measure = () => {
            if (!active) return;
            const hostEl = hostRef?.current;
            const containerEl = containerRef?.current;
            const chart = getActiveChart?.();
            if (hostEl && containerEl && chart) {
                const iframe = containerEl.querySelector("iframe");
                try {
                    const timeScale = chart.getTimeScale?.();
                    const pane0 = chart.getPanes?.()?.[0];
                    const expectedW = Number(timeScale?.width?.()) || 0;
                    const expectedH = Number(pane0?.getHeight?.()) || 0;
                    if (iframe && expectedW >= 80 && expectedH >= 60) {
                        const r = findMainPaneCanvasRect(iframe, expectedW, expectedH);
                        if (r) {
                            const hostRect = hostEl.getBoundingClientRect();
                            const iframeRect = iframe.getBoundingClientRect();
                            const next = {
                                left: Math.round(iframeRect.left - hostRect.left + r.left),
                                top: Math.round(iframeRect.top - hostRect.top + r.top),
                                width: Math.round(r.width),
                                height: Math.round(r.height),
                            };
                            const sig = `${next.left}|${next.top}|${next.width}|${next.height}`;
                            if (sig !== lastRectSigRef.current) {
                                lastRectSigRef.current = sig;
                                setPaneRect(next);
                            }
                        }
                    }
                } catch {
                    /* ignore */
                }
            }
            rafId = requestAnimationFrame(measure);
        };

        rafId = requestAnimationFrame(measure);
        return () => {
            active = false;
            cancelAnimationFrame(rafId);
        };
    }, [open, hostRef, containerRef, getActiveChart]);

    if (!open || !paneRect) return null;

    const resolveAtClientX = (clientX, targetEl) => {
        const chart = getActiveChart?.();
        const bars = getBars?.() || [];
        if (!chart || bars.length < 6) return null;
        const rect = targetEl.getBoundingClientRect();
        const rawX = Math.max(0, Math.min(rect.width, clientX - rect.left));
        let sec = null;
        try {
            sec = chart.getTimeScale?.().coordinateToTime(rawX);
        } catch {
            sec = null;
        }
        let idx;
        if (sec != null && Number.isFinite(sec)) {
            idx = nearestBarIndex(bars, sec * 1000);
        } else {
            // Fallback if hovering empty right-margin past the last candle
            idx = bars.length - 1;
        }
        const clamped = Math.max(5, Math.min(bars.length - 1, idx));
        const bar = bars[clamped];
        return {
            x: rawX,
            idx: clamped,
            label: formatCutTime(bar.time, resolution),
            barsAhead: Math.max(0, bars.length - 1 - clamped),
        };
    };

    const curtainBg =
        theme === "ocean"
            ? "rgba(6, 28, 46, 0.56)"
            : isDark
              ? "rgba(15, 23, 42, 0.54)"
              : "rgba(100, 116, 139, 0.22)";

    const lineColor = isDark ? "#34d399" : "#059669";
    const pillBg = isDark ? "#064e3b" : "#059669";
    const pillBorder = isDark ? "#34d399" : "#047857";

    const badgeLeft = hover
        ? Math.max(8, Math.min(paneRect.width - 178, hover.x - 74))
        : 0;

    return (
        <div
            role="button"
            tabIndex={-1}
            aria-label="Click any candle to start Replay from there"
            className="absolute z-[35] cursor-crosshair select-none overflow-hidden"
            style={{
                left: `${paneRect.left}px`,
                top: `${paneRect.top}px`,
                width: `${paneRect.width}px`,
                height: `${paneRect.height}px`,
            }}
            onMouseMove={(e) => {
                const hit = resolveAtClientX(e.clientX, e.currentTarget);
                if (hit) setHover(hit);
            }}
            onMouseLeave={() => setHover(null)}
            onClick={(e) => {
                e.stopPropagation();
                const hit = resolveAtClientX(e.clientX, e.currentTarget);
                if (hit && typeof onSelectIndex === "function") {
                    onSelectIndex(hit.idx);
                }
            }}
        >
            {/* Top-center helper banner until user hovers or clicks */}
            {!hover && (
                <div
                    className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold shadow-lg whitespace-nowrap"
                    style={{
                        backgroundColor: isDark ? "rgba(6, 78, 59, 0.92)" : "rgba(5, 150, 105, 0.94)",
                        borderColor: lineColor,
                        color: "#ffffff",
                    }}
                >
                    <FiScissors size={12} />
                    <span>Click any candle to cut &amp; start Replay</span>
                    <span className="ml-1 opacity-75 font-normal">· Esc to cancel</span>
                </div>
            )}

            {/* Live vertical cut line + shaded future curtain */}
            {hover && (
                <>
                    {/* Shaded curtain dimming future candles to the right */}
                    <div
                        className="pointer-events-none absolute top-0 bottom-0 right-0"
                        style={{
                            left: `${hover.x}px`,
                            backgroundColor: curtainBg,
                        }}
                    />

                    {/* Crisp vertical dashed cut line */}
                    <div
                        className="pointer-events-none absolute top-0 bottom-0"
                        style={{
                            left: `${hover.x}px`,
                            width: "0px",
                            borderLeft: `2px dashed ${lineColor}`,
                        }}
                    />

                    {/* Floating scissors pill showing exact IST timestamp & future bar count */}
                    <div
                        className="pointer-events-none absolute top-2 inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-semibold shadow-lg whitespace-nowrap tabular-nums"
                        style={{
                            left: `${badgeLeft}px`,
                            backgroundColor: pillBg,
                            borderColor: pillBorder,
                            color: "#ffffff",
                        }}
                    >
                        <FiScissors size={11} />
                        <span>{hover.label}</span>
                        <span className="opacity-80 font-normal">
                            ({hover.barsAhead} bar{hover.barsAhead === 1 ? "" : "s"})
                        </span>
                    </div>
                </>
            )}
        </div>
    );
}
