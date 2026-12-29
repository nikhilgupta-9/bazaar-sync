// components/MultiTimeframePanel.jsx — Floating Multi-Timeframe Analysis card
// Fetches real OHLC candles across 6 timeframes (5m, 15m, 30m, 1h, 4h, 1D) from
// /api/tv/history and computes live EMA(9/21), RSI(14), MACD(12/26/9), per-TF
// SIGNAL, and OVERALL consensus banner.

import { useEffect, useState, useRef, useCallback } from "react";
import { FiX, FiRefreshCw } from "react-icons/fi";
import { useTheme } from "../context/ThemeContext";
import { formatReadableContract } from "../lib/tvDatafeed";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5001";

const MTF_SPECS = [
    { tv: "5", label: "5m", lookbackDays: 14 },
    { tv: "15", label: "15m", lookbackDays: 25 },
    { tv: "30", label: "30m", lookbackDays: 45 },
    { tv: "60", label: "1h", lookbackDays: 75 },
    { tv: "240", label: "4h", lookbackDays: 160 },
    { tv: "1D", label: "1D", lookbackDays: 365 },
];

function computeEmaSeries(values, period) {
    if (!Array.isArray(values) || values.length < period) return [];
    const k = 2 / (period + 1);
    let sum = 0;
    for (let i = 0; i < period; i++) sum += values[i];
    let ema = sum / period;
    const out = [ema];
    for (let i = period; i < values.length; i++) {
        ema = values[i] * k + ema * (1 - k);
        out.push(ema);
    }
    return out;
}

function computeEmaSignal(closes) {
    if (!closes || closes.length < 22) return null;
    const fast = computeEmaSeries(closes, 9);
    const slow = computeEmaSeries(closes, 21);
    if (!fast.length || !slow.length) return null;
    const fLast = fast[fast.length - 1];
    const sLast = slow[slow.length - 1];
    if (fLast > sLast) return "BULL";
    if (fLast < sLast) return "BEAR";
    return "NEUT";
}

function computeRsi(closes, period = 14) {
    if (!closes || closes.length < period + 1) return null;
    let gains = 0;
    let losses = 0;
    for (let i = 1; i <= period; i++) {
        const diff = closes[i] - closes[i - 1];
        if (diff >= 0) gains += diff;
        else losses += -diff;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    for (let i = period + 1; i < closes.length; i++) {
        const diff = closes[i] - closes[i - 1];
        const g = diff >= 0 ? diff : 0;
        const l = diff < 0 ? -diff : 0;
        avgGain = (avgGain * (period - 1) + g) / period;
        avgLoss = (avgLoss * (period - 1) + l) / period;
    }
    if (avgLoss === 0) return 100;
    const rs = avgGain / avgLoss;
    return 100 - 100 / (1 + rs);
}

function computeMacdSignal(closes, fastP = 12, slowP = 26, sigP = 9) {
    if (!closes || closes.length < slowP + sigP) return null;
    const emaFast = computeEmaSeries(closes, fastP);
    const emaSlow = computeEmaSeries(closes, slowP);
    const offset = slowP - fastP;
    const macdLine = [];
    for (let i = 0; i < emaSlow.length; i++) {
        macdLine.push(emaFast[i + offset] - emaSlow[i]);
    }
    const signalLine = computeEmaSeries(macdLine, sigP);
    if (!signalLine.length) return null;
    const mLast = macdLine[macdLine.length - 1];
    const sLast = signalLine[signalLine.length - 1];
    if (mLast > sLast) return "BULL";
    if (mLast < sLast) return "BEAR";
    return "NEUT";
}

function analyzeCloses(closes) {
    const ema = computeEmaSignal(closes);
    const rsiVal = computeRsi(closes, 14);
    const rsiRounded = rsiVal != null && Number.isFinite(rsiVal) ? Math.round(rsiVal) : null;
    const rsiDir = rsiRounded == null ? null : rsiRounded > 50 ? "BULL" : rsiRounded < 50 ? "BEAR" : "NEUT";
    const macd = computeMacdSignal(closes);

    let bull = 0;
    let bear = 0;
    for (const sig of [ema, rsiDir, macd]) {
        if (sig === "BULL") bull += 1;
        else if (sig === "BEAR") bear += 1;
    }
    const total = [ema, rsiDir, macd].filter(Boolean).length;
    const signal = total === 0 ? null : bull > bear ? "BULLISH" : bear > bull ? "BEARISH" : "NEUTRAL";

    return { ema, rsiVal: rsiRounded, rsiDir, macd, signal };
}

function dirColorClass(dir) {
    if (dir === "BULL" || dir === "BULLISH") {
        return "text-up";
    }
    if (dir === "BEAR" || dir === "BEARISH") {
        return "text-down";
    }
    return "text-fg-subtle";
}

function renderCellBadge(dir, text) {
    if (!dir) {
        return <span className="text-fg-subtle">N/A</span>;
    }
    const arrow = dir === "BULL" || dir === "BULLISH" ? " ▲" : dir === "BEAR" || dir === "BEARISH" ? " ▼" : "";
    return (
        <span className={`font-semibold tracking-tight whitespace-nowrap ${dirColorClass(dir)}`}>
            {text}
            {arrow}
        </span>
    );
}

export default function MultiTimeframePanel({
    open,
    symbol,
    activeResolution,
    onSelectResolution,
    onClose,
}) {
    useTheme();
    const [rows, setRows] = useState(() =>
        MTF_SPECS.map((s) => ({ ...s, ema: null, rsiVal: null, rsiDir: null, macd: null, signal: null, loading: true }))
    );
    const [fetching, setFetching] = useState(false);
    const [pos, setPos] = useState(null); // { x, y } once user drags
    const panelRef = useRef(null);
    const dragRef = useRef(null);

    const abortRef = useRef(null);

    const loadAll = useCallback(async (silent = false) => {
        if (!symbol) return;
        abortRef.current?.abort();
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        if (!silent) setFetching(true);
        const nowSec = Math.floor(Date.now() / 1000);

        const results = await Promise.all(
            MTF_SPECS.map(async (spec) => {
                try {
                    const fromSec = nowSec - spec.lookbackDays * 86400;
                    const qs = new URLSearchParams({
                        symbol: String(symbol).toUpperCase(),
                        resolution: spec.tv,
                        from: String(fromSec),
                        to: String(nowSec + 60),
                    });
                    const res = await fetch(`${API_URL}/api/tv/history?${qs.toString()}`, { signal: ctrl.signal });
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const data = await res.json();
                    const closes = data?.s === "ok" && Array.isArray(data.c) ? data.c.map(Number).filter(Number.isFinite) : [];
                    return { ...spec, ...analyzeCloses(closes), loading: false };
                } catch (err) {
                    if (err?.name === "AbortError") return null;
                    return { ...spec, ema: null, rsiVal: null, rsiDir: null, macd: null, signal: null, loading: false };
                }
            })
        );

        if (ctrl.signal.aborted) return;
        setRows(results.filter(Boolean));
        if (!silent) setFetching(false);
    }, [symbol]);

    useEffect(() => {
        if (!open) return;
        loadAll(false);
        const id = setInterval(() => loadAll(true), 20000);
        return () => {
            clearInterval(id);
            abortRef.current?.abort();
        };
    }, [open, symbol, loadAll]);

    useEffect(() => {
        const onMove = (e) => {
            const d = dragRef.current;
            if (!d) return;
            const nextX = Math.max(8, Math.min(window.innerWidth - 360, e.clientX - d.offX));
            const nextY = Math.max(8, Math.min(window.innerHeight - 260, e.clientY - d.offY));
            setPos({ x: nextX, y: nextY });
        };
        const onUp = () => {
            dragRef.current = null;
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
        return () => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
        };
    }, []);

    if (!open) return null;

    const startDrag = (e) => {
        if (e.target.closest("button")) return;
        const el = panelRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        dragRef.current = { offX: e.clientX - rect.left, offY: e.clientY - rect.top };
    };

    let totalBull = 0;
    let totalBear = 0;
    for (const r of rows) {
        if (r.signal === "BULLISH") totalBull += 1;
        else if (r.signal === "BEARISH") totalBear += 1;
    }
    const overall =
        fetching && rows.every((r) => r.loading)
            ? "LOADING"
            : totalBull === 0 && totalBear === 0
              ? "NEUTRAL"
              : totalBull > totalBear
                ? "BULLISH"
                : totalBear > totalBull
                  ? "BEARISH"
                  : "NEUTRAL";

    const overallStyle =
        overall === "BULLISH"
            ? "bg-up/15 text-up"
            : overall === "BEARISH"
              ? "bg-down/15 text-down"
              : "bg-surface-raised text-fg-muted";

    const overallArrow = overall === "BULLISH" ? " ▲" : overall === "BEARISH" ? " ▼" : "";

    return (
        <div
            ref={panelRef}
            role="region"
            aria-label="Multi-Timeframe Analysis"
            className={`tv-popup font-tv w-[328px] sm:w-[356px] max-w-[calc(100%-16px)] rounded-lg backdrop-blur-md overflow-hidden select-none z-[15] ${
                pos ? "fixed" : "absolute top-12 right-2 sm:right-4"
            }`}
            style={pos ? { left: pos.x, top: pos.y } : undefined}
        >
            {/* Draggable Header */}
            <div
                onMouseDown={startDrag}
                className="flex items-center justify-between gap-2 px-3 py-2 border-b cursor-move"
                style={{ borderColor: "var(--tv-tb-divider)" }}
            >
                <span className="text-[12.5px] font-semibold tracking-tight text-fg">
                    Multi-Timeframe Analysis
                </span>
                <div className="flex items-center gap-2">
                    <span className="text-[10.5px] font-mono font-semibold uppercase tracking-wide truncate max-w-[100px] text-fg-muted">
                        {formatReadableContract(symbol)}
                    </span>
                    <button
                        type="button"
                        onClick={loadAll}
                        title="Refresh analysis"
                        aria-label="Refresh Multi-Timeframe Analysis"
                        className="tv-btn h-6 w-6 text-fg-muted hover:text-fg"
                    >
                        <FiRefreshCw size={11} className={fetching ? "animate-spin" : ""} />
                    </button>
                    <button
                        type="button"
                        onClick={onClose}
                        title="Close Multi-Timeframe Analysis"
                        aria-label="Close Multi-Timeframe Analysis"
                        className="tv-btn h-6 w-6 text-fg-muted hover:text-fg"
                    >
                        <FiX size={13} />
                    </button>
                </div>
            </div>

            {/* Table */}
            <div className="px-2.5 pt-2 pb-1.5">
                <div className="grid grid-cols-[38px_1fr_1.35fr_1fr_1.15fr] items-center px-1.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                    <span>TF</span>
                    <span className="text-center">EMA</span>
                    <span className="text-center">RSI</span>
                    <span className="text-center">MACD</span>
                    <span className="text-right">SIGNAL</span>
                </div>

                <div className="divide-y divide-line/60">
                    {rows.map((r) => {
                        const isCurrent = String(activeResolution) === r.tv;
                        const rsiText =
                            r.rsiVal == null
                                ? null
                                : `${r.rsiDir === "BULL" ? "BULL" : r.rsiDir === "BEAR" ? "BEAR" : "NEUT"} (${r.rsiVal})`;
                        return (
                            <button
                                key={r.tv}
                                type="button"
                                onClick={() => onSelectResolution?.(r.tv)}
                                title={`Switch chart to ${r.label}`}
                                className={`grid w-full grid-cols-[38px_1fr_1.35fr_1fr_1.15fr] items-center px-1.5 py-[6px] text-[11px] tabular-nums transition-colors cursor-pointer ${
                                    isCurrent ? "" : "hover:bg-surface-hover/60"
                                }`}
                                style={isCurrent ? { backgroundColor: "var(--tv-tb-active-bg)" } : undefined}
                            >
                                <span
                                    className="text-left font-medium"
                                    style={{ color: isCurrent ? "var(--tv-tb-active-text)" : "var(--tv-tb-text)" }}
                                >
                                    {r.label}
                                </span>
                                <span className="text-center">
                                    {r.loading ? "…" : renderCellBadge(r.ema, r.ema)}
                                </span>
                                <span className="text-center">
                                    {r.loading ? "…" : renderCellBadge(r.rsiDir, rsiText)}
                                </span>
                                <span className="text-center">
                                    {r.loading ? "…" : renderCellBadge(r.macd, r.macd)}
                                </span>
                                <span className="text-right">
                                    {r.loading ? "…" : renderCellBadge(r.signal, r.signal)}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Overall Banner */}
            <div
                className={`px-3 py-2 text-center text-[11.5px] font-bold uppercase tracking-wider border-t ${overallStyle}`}
                style={{ borderColor: "var(--tv-tb-divider)" }}
            >
                {overall === "LOADING" ? "CALCULATING…" : `OVERALL: ${overall}${overallArrow}`}
            </div>
        </div>
    );
}
