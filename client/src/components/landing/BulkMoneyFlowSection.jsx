// components/landing/BulkMoneyFlowSection.jsx — Live Institutional & Bulk
// Money Flow Radar rendered on the Home page using Bazaar Sync's 3-theme tokens
// (--landing-*) with interactive 3D card tilt and deep-links to /equity-data/money-flow.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { FiArrowRight, FiTrendingUp, FiTrendingDown, FiActivity, FiExternalLink } from "react-icons/fi";
import { fetchMoneyFlow } from "../../services/equityApi";
import { formatPrice } from "../../utils/format";
import { SymbolLogo } from "../../utils/symbolIcons";
import { useTilt3D, useRevealOnce } from "./useLandingEffects";

const FILTER_TABS = [
    { id: "bulk", label: "Top Bulk Flow" },
    { id: "buying", label: "Bulk Buying" },
    { id: "selling", label: "Bulk Selling" },
    { id: "shock", label: "Volume Shockers" },
];

function formatCr(val) {
    const n = Number(val) || 0;
    const abs = Math.abs(n);
    const sign = n < 0 ? "-" : "";
    if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(2)}K Cr`;
    return `${sign}₹${abs.toFixed(1)} Cr`;
}

function MoneyFlowCard({ item, index, visible }) {
    const tiltProps = useTilt3D(4);
    const isPositive = item.netFlowCr >= 0;
    const pctPos = item.pChange >= 0;

    return (
        <article
            {...tiltProps}
            className={`landing-card tilt-3d-card reveal-3d flex flex-col justify-between p-4 sm:p-5 ${
                visible ? "is-visible" : ""
            }`}
            style={{ "--stagger": `${index * 60}ms` }}
        >
            <div className="relative z-10 flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                    <SymbolLogo symbol={item.symbol} size={34} />
                    <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-extrabold" style={{ color: "var(--landing-text)" }}>
                                {item.symbol}
                            </span>
                            <span
                                className="rounded-md px-1.5 py-0.2 font-mono tabular-nums text-micro font-extrabold"
                                style={{
                                    background: item.volRatio >= 2 ? "rgba(245, 158, 11, 0.16)" : "var(--landing-track)",
                                    color: item.volRatio >= 2 ? "#f59e0b" : "var(--landing-text-muted)",
                                }}
                            >
                                {item.volRatio.toFixed(1)}x Vol
                            </span>
                        </div>
                        <div className="truncate text-label" style={{ color: "var(--landing-text-muted)" }}>
                            {item.sector}
                        </div>
                    </div>
                </div>

                <div className="text-right shrink-0">
                    <div className="font-mono tabular-nums text-sm font-extrabold" style={{ color: "var(--landing-text)" }}>
                        ₹{formatPrice(item.price)}
                    </div>
                    <div
                        className="font-mono tabular-nums text-label font-bold"
                        style={{ color: pctPos ? "var(--landing-accent)" : "var(--landing-down)" }}
                    >
                        {pctPos ? "+" : ""}
                        {Number(item.pChange).toFixed(2)}%
                    </div>
                </div>
            </div>

            {/* Buy vs Sell Rupee Flow Bar */}
            <div className="relative z-10 mt-4">
                <div className="mb-1.5 flex items-center justify-between text-micro font-bold uppercase tracking-wider">
                    <span style={{ color: "var(--landing-accent)" }}>
                        Buy {formatCr(item.buyFlowCr)} ({item.buyPct}%)
                    </span>
                    <span style={{ color: "var(--landing-down)" }}>
                        Sell {formatCr(item.sellFlowCr)} ({item.sellPct}%)
                    </span>
                </div>
                <div
                    className="flex h-2 w-full overflow-hidden rounded-full"
                    style={{ background: "var(--landing-track)" }}
                >
                    <div
                        className="h-full transition-all duration-500"
                        style={{ width: `${item.buyPct}%`, background: "var(--landing-accent)" }}
                    />
                    <div
                        className="h-full transition-all duration-500"
                        style={{ width: `${item.sellPct}%`, background: "var(--landing-down)" }}
                    />
                </div>
            </div>

            {/* Footer Metrics + AI Chart Link */}
            <div
                className="relative z-10 mt-4 flex items-center justify-between gap-2 border-t pt-3"
                style={{ borderColor: "var(--landing-card-border)" }}
            >
                <div>
                    <div className="text-micro font-bold uppercase" style={{ color: "var(--landing-text-subtle)" }}>
                        Net Bulk Flow · Turn ₹{item.turnoverCr.toFixed(0)} Cr
                    </div>
                    <div
                        className="font-mono tabular-nums text-sm font-extrabold"
                        style={{ color: isPositive ? "var(--landing-accent)" : "var(--landing-down)" }}
                    >
                        {isPositive ? "+" : ""}
                        {formatCr(item.netFlowCr)} · {item.signal}
                    </div>
                </div>

                <Link
                    to={`/equity-data/chart/${encodeURIComponent(item.symbol)}`}
                    className="landing-secondary-btn inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-label font-bold shrink-0"
                    title={`Open ${item.symbol} AI Chart`}
                >
                    <span>Chart</span>
                    <FiExternalLink size={11} />
                </Link>
            </div>
        </article>
    );
}

export default function BulkMoneyFlowSection() {
    const [data, setData] = useState(null);
    const [tab, setTab] = useState("bulk");
    const [gridRef, visible] = useRevealOnce(0.08);

    useEffect(() => {
        let cancelled = false;
        const load = () => {
            fetchMoneyFlow()
                .then((res) => {
                    if (!cancelled && res?.status === "success") setData(res);
                })
                .catch(() => {});
        };
        load();
        const id = setInterval(load, 30000);
        return () => {
            cancelled = true;
            clearInterval(id);
        };
    }, []);

    const cards = useMemo(() => {
        const list = data?.results || [];
        if (tab === "buying") return list.filter((r) => r.netFlowCr > 0).sort((a, b) => b.netFlowCr - a.netFlowCr).slice(0, 6);
        if (tab === "selling") return list.filter((r) => r.netFlowCr < 0).sort((a, b) => a.netFlowCr - b.netFlowCr).slice(0, 6);
        if (tab === "shock") return list.filter((r) => r.turnoverCr >= 20).sort((a, b) => b.volRatio - a.volRatio).slice(0, 6);
        return list.slice(0, 6);
    }, [data, tab]);

    const summary = data?.summary;
    const totalFlow = (summary?.totalBuyFlowCr || 0) + (summary?.totalSellFlowCr || 0);
    const marketBuyPct = totalFlow > 0 ? Math.round((summary.totalBuyFlowCr / totalFlow) * 100) : 50;

    return (
        <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
            <div className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-end">
                <div>
                    <div className="landing-pill-badge inline-flex items-center gap-2 rounded-full px-3 py-1 text-micro font-bold uppercase tracking-wider">
                        <span className="h-2 w-2 animate-pulse rounded-full" style={{ background: "var(--landing-accent)" }} />
                        <span>Live Institutional Flow Radar</span>
                    </div>
                    <h2 className="headline mt-2.5 text-2xl sm:text-4xl">
                        <span>Follow the</span>{" "}
                        <span className="headline-accent">Bulk Money Flow.</span>
                    </h2>
                    <p className="mt-2 max-w-2xl text-xs leading-relaxed sm:text-sm" style={{ color: "var(--landing-text-muted)" }}>
                        Spot stocks where institutional buying or selling turnover spikes sharply above their 5-day average — tracked in real time across 500 NSE stocks.
                    </p>
                </div>

                <Link
                    to="/equity-data/money-flow"
                    className="landing-cta inline-flex min-h-[42px] items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold sm:text-sm shrink-0"
                >
                    <FiActivity size={15} />
                    <span>Open Full Money Flow Scanner</span>
                    <FiArrowRight size={14} />
                </Link>
            </div>

            {/* Market-Wide Money Flow Meter + Filter Tabs */}
            <div className="landing-card mt-6 p-4 sm:p-5">
                <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                    <div className="flex-1">
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
                            <span className="inline-flex items-center gap-1.5" style={{ color: "var(--landing-accent)" }}>
                                <FiTrendingUp size={14} />
                                <span>Market Inflow: {summary ? formatCr(summary.totalBuyFlowCr) : "Loading…"} ({marketBuyPct}%)</span>
                            </span>
                            <span className="inline-flex items-center gap-1.5" style={{ color: "var(--landing-down)" }}>
                                <FiTrendingDown size={14} />
                                <span>Market Outflow: {summary ? formatCr(summary.totalSellFlowCr) : "—"} ({100 - marketBuyPct}%)</span>
                            </span>
                        </div>
                        <div className="flex h-2.5 w-full overflow-hidden rounded-full" style={{ background: "var(--landing-track)" }}>
                            <div className="h-full transition-all duration-500" style={{ width: `${marketBuyPct}%`, background: "var(--landing-accent)" }} />
                            <div className="h-full transition-all duration-500" style={{ width: `${100 - marketBuyPct}%`, background: "var(--landing-down)" }} />
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                        {FILTER_TABS.map((t) => {
                            const active = tab === t.id;
                            return (
                                <button
                                    key={t.id}
                                    type="button"
                                    onClick={() => setTab(t.id)}
                                    className={`walkthrough-tab cursor-pointer rounded-xl px-3 py-1.5 text-xs font-bold ${
                                        active ? "active-tab" : ""
                                    }`}
                                >
                                    {t.label}
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Top Sectors Flow Strip */}
                {Array.isArray(data?.sectors) && data.sectors.length > 0 && (
                    <div className="mt-4 flex items-center gap-2 overflow-x-auto border-t pt-3 pb-1 scrollbar-none" style={{ borderColor: "var(--landing-card-border)" }}>
                        <span className="shrink-0 text-micro font-bold uppercase tracking-wider" style={{ color: "var(--landing-text-subtle)" }}>
                            Sector Flow:
                        </span>
                        {data.sectors.slice(0, 7).map((sec) => {
                            const up = sec.netFlowCr >= 0;
                            return (
                                <Link
                                    key={sec.sector}
                                    to={`/equity-data/money-flow?sector=${encodeURIComponent(sec.sector)}`}
                                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-micro font-bold transition hover:opacity-85"
                                    style={{
                                        background: up ? "var(--landing-accent-soft)" : "rgba(244, 63, 94, 0.1)",
                                        color: up ? "var(--landing-accent)" : "var(--landing-down)",
                                        border: `1px solid ${up ? "var(--landing-accent-border)" : "rgba(244, 63, 94, 0.28)"}`,
                                    }}
                                >
                                    <span>{sec.sector}</span>
                                    <span className="font-mono tabular-nums">
                                        {up ? "+" : ""}
                                        {formatCr(sec.netFlowCr)}
                                    </span>
                                </Link>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* 6 Bulk Money Flow Cards */}
            <div ref={gridRef} className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {!cards.length
                    ? [0, 1, 2, 3, 4, 5].map((idx) => (
                          <div key={idx} className="landing-card h-44 animate-pulse p-5" />
                      ))
                    : cards.map((item, idx) => (
                          <MoneyFlowCard key={item.symbol} item={item} index={idx} visible={visible} />
                      ))}
            </div>
        </section>
    );
}
