// components/PerCandleDeltaSettingsPopover.jsx — Transparent live classification
// status & settings popover for the "Per-Candle Delta (D)" Order Flow indicator.
// Displays Method 1 (Quote / Bid-Ask Rule + Lee-Ready Mid), Method 2 (Tick Rule),
// and historical OHLCV estimation status from real backend feeds.

import { useEffect, useState } from "react";
import { FiRotateCcw, FiSliders, FiX } from "react-icons/fi";
import { getLiveSocket } from "../services/liveSocket";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5001";

function fmtNum(v) {
    const n = Number(v) || 0;
    return n.toLocaleString("en-IN");
}

function fmtPrice(p) {
    const n = Number(p);
    if (!Number.isFinite(n) || n <= 0) return "—";
    return n >= 1000 ? n.toFixed(2) : n.toFixed(2);
}

function methodBadge(lastMethod, quoteTicks, tickRuleTicks) {
    if (quoteTicks > 0 && lastMethod === "quote_rule") {
        return { label: "Quote Rule (Bid/Ask)", cls: "bg-emerald-500/15 text-emerald-500 border-emerald-500/40" };
    }
    if (quoteTicks > 0 && lastMethod === "lee_ready") {
        return { label: "Lee-Ready (Mid-Price)", cls: "bg-emerald-500/15 text-emerald-500 border-emerald-500/40" };
    }
    if (quoteTicks > 0) {
        return { label: "Quote Rule Active", cls: "bg-emerald-500/15 text-emerald-500 border-emerald-500/40" };
    }
    if (tickRuleTicks > 0) {
        return { label: "Tick Rule Fallback", cls: "bg-cyan-500/15 text-cyan-500 border-cyan-500/40" };
    }
    return { label: "Historical OHLCV Est", cls: "bg-amber-500/15 text-amber-500 border-amber-500/40" };
}

export default function PerCandleDeltaSettingsPopover({
    open,
    symbol,
    resolution,
    onClose,
    onOpenTvProperties,
}) {
    const [loading, setLoading] = useState(false);
    const [meta, setMeta] = useState({
        active: false,
        bidP: null,
        bidQ: null,
        askP: null,
        askQ: null,
        quoteTicks: 0,
        tickRuleTicks: 0,
        totalTicks: 0,
        lastMethod: "unclassified",
        barCount: 0,
    });

    const cleanSym = String(symbol || "")
        .toUpperCase()
        .replace(/^(NSE|BSE|NFO|BFO|MCX):/, "")
        .trim();

    const fetchStatus = async () => {
        if (!cleanSym) return;
        setLoading(true);
        try {
            const qs = new URLSearchParams({
                symbol: cleanSym,
                resolution: String(resolution || "5"),
            });
            const res = await fetch(`${API_URL}/api/tv/orderflow-delta?${qs}`);
            if (!res.ok) return;
            const data = await res.json();
            if (data?.s === "ok") {
                setMeta({
                    ...(data.live || {}),
                    barCount: Array.isArray(data.bars) ? data.bars.length : 0,
                });
            }
        } catch {
            /* ignore network blips */
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (!open || !cleanSym) return;
        fetchStatus();
        const socket = getLiveSocket();
        const onDelta = (payload) => {
            if (!payload || payload.symbol !== cleanSym) return;
            setMeta((prev) => ({
                ...prev,
                active: true,
                bidP: payload.bidP ?? prev.bidP,
                bidQ: payload.bidQ ?? prev.bidQ,
                askP: payload.askP ?? prev.askP,
                askQ: payload.askQ ?? prev.askQ,
                quoteTicks: payload.stats?.quoteTicks ?? prev.quoteTicks,
                tickRuleTicks: payload.stats?.tickRuleTicks ?? prev.tickRuleTicks,
                totalTicks: payload.stats?.totalTicks ?? prev.totalTicks,
                lastMethod: payload.method || payload.stats?.lastMethod || prev.lastMethod,
            }));
        };
        socket.on("tv:delta", onDelta);
        if (socket.connected) socket.emit("tv:subscribe", { symbol: cleanSym });
        return () => {
            socket.off("tv:delta", onDelta);
        };
    }, [open, cleanSym, resolution]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!open) return null;

    const badge = methodBadge(meta.lastMethod, meta.quoteTicks, meta.tickRuleTicks);

    return (
        <div
            role="dialog"
            aria-label="Per-Candle Delta Settings"
            className="tv-popup font-tv fixed left-3 right-3 top-1/2 -translate-y-1/2 sm:translate-y-0 sm:absolute sm:left-3 sm:right-auto sm:top-3 z-[75] sm:w-80 rounded-xl p-3.5 shadow-2xl space-y-3 text-xs"
        >
            <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: "var(--tv-tb-divider)" }}>
                <span className="inline-flex items-center gap-2 text-sm font-semibold">
                    <span className="h-2.5 w-2.5 rounded-[3px] bg-emerald-500" />
                    <span>Per-Candle Delta</span>
                </span>
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        onClick={fetchStatus}
                        title="Refresh live delta status"
                        className="tv-btn h-6 gap-1 px-1.5 text-micro"
                    >
                        <FiRotateCcw size={11} className={loading ? "animate-spin" : ""} />
                        Refresh
                    </button>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close Per-Candle Delta Settings"
                        className="tv-btn h-6 w-6"
                    >
                        <FiX size={14} />
                    </button>
                </div>
            </div>

            <div className="flex items-center justify-between gap-2">
                <span style={{ color: "var(--tv-tb-text-muted)" }}>Active Method</span>
                <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-micro font-semibold ${badge.cls}`}>
                    {badge.label}
                </span>
            </div>

            <div
                className="grid grid-cols-2 gap-2 rounded-lg border p-2.5 tabular-nums"
                style={{ borderColor: "var(--tv-tb-divider)" }}
            >
                <div>
                    <div className="text-micro" style={{ color: "var(--tv-tb-text-muted)" }}>Best Bid (L1)</div>
                    <div className="font-semibold text-up">{fmtPrice(meta.bidP)}</div>
                    <div className="text-micro" style={{ color: "var(--tv-tb-text-muted)" }}>Qty {fmtNum(meta.bidQ)}</div>
                </div>
                <div>
                    <div className="text-micro" style={{ color: "var(--tv-tb-text-muted)" }}>Best Ask (L1)</div>
                    <div className="font-semibold text-down">{fmtPrice(meta.askP)}</div>
                    <div className="text-micro" style={{ color: "var(--tv-tb-text-muted)" }}>Qty {fmtNum(meta.askQ)}</div>
                </div>
                <div>
                    <div className="text-micro" style={{ color: "var(--tv-tb-text-muted)" }}>Quote Rule Ticks</div>
                    <div className="font-semibold">{fmtNum(meta.quoteTicks)}</div>
                </div>
                <div>
                    <div className="text-micro" style={{ color: "var(--tv-tb-text-muted)" }}>Tick Rule Ticks</div>
                    <div className="font-semibold">{fmtNum(meta.tickRuleTicks)}</div>
                </div>
            </div>

            <div className="space-y-1 text-micro leading-relaxed" style={{ color: "var(--tv-tb-text-muted)" }}>
                <p>
                    <strong className="text-fg">Method 1 (Quote Rule):</strong> Price ≥ Ask → Buy, Price ≤ Bid → Sell, inside spread → Lee-Ready uptick/downtick.
                </p>
                <p>
                    <strong className="text-fg">Method 2 (Tick Rule):</strong> Used only when L1 Bid/Ask is unavailable. Older candles without recorded ticks are labeled <strong className="text-fg">OHLCV Est</strong>.
                </p>
                <p className="tabular-nums">
                    Stored tick-classified candles ({String(resolution || "5")}m): <strong className="text-fg">{fmtNum(meta.barCount)}</strong>
                </p>
            </div>

            {onOpenTvProperties && (
                <button
                    type="button"
                    onClick={() => {
                        onClose();
                        onOpenTvProperties();
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer hover:opacity-90"
                    style={{ borderColor: "var(--tv-tb-divider)", color: "var(--tv-tb-text)" }}
                >
                    <FiSliders size={12} />
                    <span>TV Histogram Style & Colors</span>
                </button>
            )}
        </div>
    );
}
