// components/landing/SmartMoneyBoardSection.jsx — Live VolumeLens-inspired
// "Every F&O stock. One screen." Smart Money & Institutional Flow Board,
// wired directly to Bazaar Sync's live /api/equity/most-active & /api/equity/money-flow feeds.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { FiArrowRight, FiTrendingUp, FiTrendingDown } from "react-icons/fi";
import { fetchMoneyFlow, fetchMostActive } from "../../services/equityApi";
import { formatPrice } from "../../utils/format";
import { SymbolLogo } from "../../utils/symbolIcons";
import { useScrollBoardScale } from "./useLandingEffects";

const BOARD_PINS = [
    {
        id: "p1",
        title: "Index & Futures Pulse",
        sub: "NIFTY, BANKNIFTY and SENSEX live on top",
        pos: "left-3 top-14",
        delay: 0,
    },
    {
        id: "p2",
        title: "Every stock since 9:15",
        sub: "one flow ribbon each against 5D avg volume",
        pos: "left-4 bottom-16",
        delay: 150,
    },
    {
        id: "p3",
        title: "Top 12 up & top 12 down",
        sub: "ranked live by bulk rupee flow",
        pos: "right-[22%] top-[48%]",
        delay: 300,
    },
    {
        id: "p4",
        title: "Order block, FVG, structure",
        sub: "click any stock for live AI Chart",
        pos: "right-3 top-[32%]",
        delay: 450,
    },
];

export default function SmartMoneyBoardSection() {
    const [boardRef, isNear] = useScrollBoardScale();
    const [flowData, setFlowData] = useState(null);
    const [activeData, setActiveData] = useState(null);

    useEffect(() => {
        let cancelled = false;
        const load = () => {
            Promise.all([
                fetchMoneyFlow().catch(() => null),
                fetchMostActive().catch(() => null),
            ]).then(([flow, act]) => {
                if (cancelled) return;
                if (flow?.status === "success") setFlowData(flow);
                if (act?.status === "success") setActiveData(act);
            });
        };
        load();
        const id = setInterval(load, 30000);
        return () => {
            cancelled = true;
            clearInterval(id);
        };
    }, []);

    const indexTopStrip = useMemo(() => {
        const list = activeData?.indices || [];
        const pick = ["NIFTY", "BANKNIFTY", "SENSEX"];
        const matched = pick.map((sym) => list.find((x) => x.symbol === sym)).filter(Boolean);
        return matched.length ? matched : [
            { symbol: "NIFTY", price: 25921.8, pChange: 0.78 },
            { symbol: "BANKNIFTY", price: 54210.5, pChange: 0.42 },
            { symbol: "SENSEX", price: 85140.2, pChange: 0.65 },
        ];
    }, [activeData]);

    const { bullStocks, bearStocks, bullCount, bearCount, leadSector, lagSector } = useMemo(() => {
        const rows = flowData?.results || [];
        const sectors = flowData?.sectors || [];
        const sortedSec = [...sectors].sort((a, b) => b.netFlowCr - a.netFlowCr);
        const bulls = rows.filter((r) => r.netFlowCr >= 0).sort((a, b) => b.bulkScore - a.bulkScore).slice(0, 6);
        const bears = rows.filter((r) => r.netFlowCr < 0).sort((a, b) => b.bulkScore - a.bulkScore).slice(0, 6);
        const adv = activeData?.summary?.advances ?? rows.filter((r) => r.pChange >= 0).length;
        const dec = activeData?.summary?.declines ?? rows.filter((r) => r.pChange < 0).length;
        return {
            bullStocks: bulls,
            bearStocks: bears,
            bullCount: adv || 112,
            bearCount: dec || 98,
            leadSector: sortedSec[0] || { sector: "Capital Goods", netFlowCr: 580 },
            lagSector: sortedSec[sortedSec.length - 1] || { sector: "IT", netFlowCr: -240 },
        };
    }, [flowData, activeData]);

    const sectorRails = (flowData?.sectors || []).slice(0, 8);
    const totalBreadth = Math.max(1, bullCount + bearCount);
    const bullPct = Math.round((bullCount / totalBreadth) * 100);

    return (
        <section id="smart-money-board" className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            {/* Heading matching VolumeLens #board cadence */}
            <div className="mx-auto max-w-3xl text-center">
                <div className="eyebrow">Smart Money Board</div>
                <h2 className="headline mt-2.5 text-3xl sm:text-5xl">
                    <span>Every F&amp;O stock.</span>
                    <span className="block headline-accent">One screen.</span>
                </h2>
                <p className="mt-3 text-xs leading-relaxed sm:text-base" style={{ color: "var(--landing-text-muted)" }}>
                    The Smart Money board ranks them all live by institutional rupee flow, volume surge, and structure — tick by tick.
                </p>
            </div>

            {/* Scroll-Scaled Glowing Board + 4 Floating Staggered Pins */}
            <div
                ref={boardRef}
                className={`board-showcase mt-9 sm:mt-12 ${isNear ? "is-near" : ""}`}
            >
                {/* Ambient Emerald/Teal Back-Glow */}
                <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-[8%_6%_-5%] -z-10 rounded-full blur-[75px]"
                    style={{ background: "radial-gradient(circle, var(--landing-glow) 0%, var(--landing-glow-2) 60%, transparent 100%)" }}
                />

                <div className="board-glass overflow-hidden rounded-2xl p-3 sm:p-5">
                    {/* Top Index Strip Row */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3">
                        {indexTopStrip.map((idx) => {
                            const up = Number(idx.pChange) >= 0;
                            return (
                                <Link
                                    key={idx.symbol}
                                    to={`/equity-data/chart/${encodeURIComponent(idx.symbol)}`}
                                    className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition hover:opacity-90"
                                    style={{
                                        background: "var(--landing-card-raised)",
                                        borderColor: up ? "var(--landing-accent-border)" : "rgba(244,63,94,0.28)",
                                    }}
                                >
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                            <span className="font-mono tabular-nums text-xs font-extrabold" style={{ color: "var(--landing-text)" }}>
                                                {idx.symbol}
                                            </span>
                                            <span
                                                className="rounded px-1.5 py-0.2 font-mono tabular-nums text-micro font-bold"
                                                style={{
                                                    background: up ? "var(--landing-accent-soft)" : "rgba(244,63,94,0.12)",
                                                    color: up ? "var(--landing-accent)" : "var(--landing-down)",
                                                }}
                                            >
                                                {up ? "BOS ↑" : "CHoCH ↓"}
                                            </span>
                                        </div>
                                        <div className="font-mono tabular-nums text-micro" style={{ color: "var(--landing-text-subtle)" }}>
                                            Spot Index Live
                                        </div>
                                    </div>
                                    <div className="text-right font-mono tabular-nums">
                                        <div className="text-xs font-extrabold" style={{ color: "var(--landing-text)" }}>
                                            ₹{formatPrice(idx.price)}
                                        </div>
                                        <div className="text-micro font-bold" style={{ color: up ? "var(--landing-accent)" : "var(--landing-down)" }}>
                                            {up ? "+" : ""}
                                            {Number(idx.pChange).toFixed(2)}%
                                        </div>
                                    </div>
                                </Link>
                            );
                        })}
                    </div>

                    {/* Breadth Header Strip */}
                    <div
                        className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-micro font-bold uppercase tracking-wider"
                        style={{
                            background: "var(--landing-card-raised)",
                            borderColor: "var(--landing-card-border)",
                        }}
                    >
                        <div className="flex items-center gap-3">
                            <span style={{ color: "var(--landing-down)" }}>
                                Lagging: {lagSector.sector} ({lagSector.netFlowCr >= 0 ? "+" : ""}₹{Number(lagSector.netFlowCr).toFixed(0)} Cr)
                            </span>
                            <span className="hidden sm:inline" style={{ color: "var(--landing-accent)" }}>
                                Leading: {leadSector.sector} ({leadSector.netFlowCr >= 0 ? "+" : ""}₹{Number(leadSector.netFlowCr).toFixed(0)} Cr)
                            </span>
                        </div>
                        <div className="flex items-center gap-3 font-mono tabular-nums">
                            <span className="inline-flex items-center gap-1" style={{ color: "var(--landing-accent)" }}>
                                <FiTrendingUp size={12} /> BULLISH {bullCount}
                            </span>
                            <span className="inline-flex items-center gap-1" style={{ color: "var(--landing-down)" }}>
                                <FiTrendingDown size={12} /> BEARISH {bearCount}
                            </span>
                        </div>
                    </div>

                    {/* Main Split Board: Left Animated Sector Flow Ribbons -> Breadth Spine -> Right Stock Matrix */}
                    <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-12">
                        {/* Left: Sector Flow List + Animated Bezier Stream SVG */}
                        <div
                            className="relative flex flex-col justify-between overflow-hidden rounded-xl border p-3 lg:col-span-5"
                            style={{
                                background: "var(--landing-card-raised)",
                                borderColor: "var(--landing-card-border)",
                                minHeight: "340px",
                            }}
                        >
                            {/* Animated Flow Ribbons SVG */}
                            <svg
                                aria-hidden="true"
                                viewBox="0 0 400 280"
                                preserveAspectRatio="none"
                                className="pointer-events-none absolute inset-0 h-full w-full opacity-55"
                            >
                                {[32, 60, 88, 114].map((y, idx) => (
                                    <path
                                        key={`g-${y}`}
                                        d={`M 90 ${y} C 200 ${y - 12}, 250 ${75 + idx * 14}, 385 ${48 + idx * 24}`}
                                        fill="none"
                                        stroke="#10b981"
                                        strokeWidth="1.6"
                                        className="board-flow-path"
                                    />
                                ))}
                                {[168, 196, 224, 250].map((y, idx) => (
                                    <path
                                        key={`r-${y}`}
                                        d={`M 90 ${y} C 200 ${y + 10}, 250 ${170 + idx * 14}, 385 ${175 + idx * 24}`}
                                        fill="none"
                                        stroke="#f43f5e"
                                        strokeWidth="1.6"
                                        className="board-flow-path"
                                    />
                                ))}
                            </svg>

                            <div className="relative z-10 flex h-full items-stretch justify-between gap-3">
                                {/* Sector Flow Pills Stack */}
                                <div className="flex flex-1 flex-col justify-between gap-1.5">
                                    {sectorRails.slice(0, 8).map((sec) => {
                                        const up = sec.netFlowCr >= 0;
                                        return (
                                            <Link
                                                key={sec.sector}
                                                to={`/equity-data/money-flow?sector=${encodeURIComponent(sec.sector)}`}
                                                className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1 text-micro font-bold backdrop-blur-sm transition hover:opacity-85"
                                                style={{
                                                    background: "var(--landing-card-bg)",
                                                    borderColor: up ? "var(--landing-accent-border)" : "rgba(244,63,94,0.28)",
                                                }}
                                            >
                                                <span className="truncate" style={{ color: "var(--landing-text)" }}>{sec.sector}</span>
                                                <span
                                                    className="font-mono tabular-nums shrink-0"
                                                    style={{ color: up ? "var(--landing-accent)" : "var(--landing-down)" }}
                                                >
                                                    {up ? "+" : ""}₹{Number(sec.netFlowCr).toFixed(0)}Cr
                                                </span>
                                            </Link>
                                        );
                                    })}
                                </div>

                                {/* Center Vertical Market Breadth Spine */}
                                <div className="flex w-7 shrink-0 flex-col overflow-hidden rounded-lg border" style={{ borderColor: "var(--landing-card-border)" }}>
                                    <div
                                        className="flex items-end justify-center pb-1 font-mono tabular-nums text-micro font-extrabold text-white transition-all duration-500"
                                        style={{ height: `${bullPct}%`, background: "var(--landing-accent)" }}
                                    >
                                        {bullPct}%
                                    </div>
                                    <div
                                        className="flex items-start justify-center pt-1 font-mono tabular-nums text-micro font-extrabold text-white transition-all duration-500"
                                        style={{ height: `${100 - bullPct}%`, background: "var(--landing-down)" }}
                                    >
                                        {100 - bullPct}%
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Right: Top Ranked Bullish Buying & Bearish Selling Stock Cards */}
                        <div className="flex flex-col gap-3 lg:col-span-7">
                            {/* Bullish / Bulk Buying Half */}
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
                                {(bullStocks.length ? bullStocks : []).map((st, idx) => (
                                    <Link
                                        key={st.symbol}
                                        to={`/equity-data/chart/${encodeURIComponent(st.symbol)}`}
                                        className="flex flex-col justify-between rounded-xl border p-2.5 transition hover:-translate-y-0.5"
                                        style={{
                                            background: "var(--landing-card-raised)",
                                            borderColor: "var(--landing-accent-border)",
                                        }}
                                    >
                                        <div className="flex items-center justify-between gap-1.5">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                                <SymbolLogo symbol={st.symbol} size={22} />
                                                <span className="truncate text-xs font-extrabold" style={{ color: "var(--landing-text)" }}>
                                                    {st.symbol}
                                                </span>
                                            </div>
                                            <span className="rounded px-1 font-mono tabular-nums text-micro font-bold" style={{ background: "var(--landing-accent-soft)", color: "var(--landing-accent)" }}>
                                                #{String(idx + 1).padStart(2, "0")}
                                            </span>
                                        </div>
                                        <div className="mt-2 flex items-center justify-between font-mono tabular-nums text-micro font-bold">
                                            <span style={{ color: "var(--landing-accent)" }}>
                                                +₹{st.netFlowCr.toFixed(0)}Cr ({st.volRatio.toFixed(1)}x)
                                            </span>
                                            <span style={{ color: "var(--landing-text)" }}>₹{formatPrice(st.price)}</span>
                                        </div>
                                    </Link>
                                ))}
                            </div>

                            {/* Bearish / Bulk Selling Half */}
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
                                {(bearStocks.length ? bearStocks : []).map((st, idx) => (
                                    <Link
                                        key={st.symbol}
                                        to={`/equity-data/chart/${encodeURIComponent(st.symbol)}`}
                                        className="flex flex-col justify-between rounded-xl border p-2.5 transition hover:-translate-y-0.5"
                                        style={{
                                            background: "var(--landing-card-raised)",
                                            borderColor: "rgba(244, 63, 94, 0.28)",
                                        }}
                                    >
                                        <div className="flex items-center justify-between gap-1.5">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                                <SymbolLogo symbol={st.symbol} size={22} />
                                                <span className="truncate text-xs font-extrabold" style={{ color: "var(--landing-text)" }}>
                                                    {st.symbol}
                                                </span>
                                            </div>
                                            <span className="rounded px-1 font-mono tabular-nums text-micro font-bold" style={{ background: "rgba(244,63,94,0.12)", color: "var(--landing-down)" }}>
                                                #{String(idx + 1).padStart(2, "0")}
                                            </span>
                                        </div>
                                        <div className="mt-2 flex items-center justify-between font-mono tabular-nums text-micro font-bold">
                                            <span style={{ color: "var(--landing-down)" }}>
                                                -₹{Math.abs(st.netFlowCr).toFixed(0)}Cr ({st.volRatio.toFixed(1)}x)
                                            </span>
                                            <span style={{ color: "var(--landing-text)" }}>₹{formatPrice(st.price)}</span>
                                        </div>
                                    </Link>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>

                {/* 4 Staggered Floating Callout Pins (VolumeLens #board desktop callouts) */}
                {BOARD_PINS.map((pin) => (
                    <div
                        key={pin.id}
                        className={`board-pin pointer-events-none ${pin.pos}`}
                        style={{ "--pin-delay": `${pin.delay}ms` }}
                    >
                        <div className="text-xs font-extrabold" style={{ color: "var(--landing-text)" }}>
                            {pin.title}
                        </div>
                        <div className="mt-0.5 text-label leading-snug" style={{ color: "var(--landing-text-muted)" }}>
                            {pin.sub}
                        </div>
                    </div>
                ))}
            </div>

            {/* Under-board Caption + CTA */}
            <div className="mt-6 flex flex-col items-center justify-between gap-3 text-center sm:flex-row">
                <p className="text-xs font-semibold" style={{ color: "var(--landing-text-subtle)" }}>
                    A live session on the Bazaar Sync board — click any index, sector, or stock card to inspect.
                </p>
                <Link
                    to="/equity-data/money-flow"
                    className="inline-flex items-center gap-1.5 text-xs font-bold hover:underline"
                    style={{ color: "var(--landing-accent)" }}
                >
                    <span>Explore All 500 Stocks in Bulk Money Flow</span>
                    <FiArrowRight size={13} />
                </Link>
            </div>
        </section>
    );
}
