// pages/BuyersSellers.jsx
//
// Dedicated Buyers vs Sellers Market Depth & Order Flow Dashboard.
// 100% StockMojo visual parity:
//  • Top Bar: Quick symbol cyclist (‹ SYMBOL ›) + favorite indices + F&O stock picker
//  • Expiry selector with Days-To-Expiry (DTE) tags
//  • Strikes around ATM selector (±10, ±20, ±30, All)
//  • Side View Switcher (All | Calls | Puts)
//  • StockMojo Parity Market Strip: Spot, VIX, Dominance %, CE Flow, PE Flow, Depth PCR, Net Imbalance
//  • High-Density Option Depth Data Table:
//     - Super Header: CALLS (CE) | STRIKE | PUTS (PE)
//     - Sub-Header: LTP | Buildup | Buy Qty | Sell Qty | Depth Split | Imbalance | Strike | Imbalance | Depth Split | Buy Qty | Sell Qty | Buildup | LTP
//     - Typography: font-bold strike & LTP, font-mono tabular-nums quantities, text-label uppercase headers
//     - ATM highlight with glowing badge + distance tag
//     - ITM amber wash for Calls (< spot) and Puts (> spot)
//     - Floating "Go to ATM" action pill with smooth centering

import { useMemo, useState, useEffect, useRef, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useOptionChain } from "../hooks/useOptionChain";
import { fetchSymbolList } from "../services/optionChainApi";
import { formatOi, formatPrice, formatPercent, formatNumber } from "../utils/format";
import BuildupBadge from "../components/BuildupBadge";
import SymbolPickerDropdown from "../components/SymbolPickerDropdown";
import ThemeSelect from "../components/ThemeSelect";

import { TbTarget, TbReload } from "react-icons/tb";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const FALLBACK_SYMBOLS = {
    indices: ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX"],
    stocks: [],
};

function formatExpiryLabel(exp) {
    if (!exp) return "";
    const [y, m, d] = String(exp).slice(0, 10).split("-").map(Number);
    if (!y || !m || !d) return exp;
    return `${d} ${MONTHS[m - 1]}`;
}

function calculateDte(expiryStr) {
    if (!expiryStr) return null;
    const parts = String(expiryStr).slice(0, 10).split("-").map(Number);
    if (parts.length < 3) return null;
    const expDate = new Date(parts[0], parts[1] - 1, parts[2], 15, 30, 0);
    const now = new Date();
    const diffMs = expDate - now;
    return Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
}

function fmtQty(v) {
    if (v == null || Number.isNaN(v)) return "-";
    return formatOi(v);
}

/**
 * StockMojo proportional split bar — buy side (green) vs sell side (rose).
 */
function BuySellBar({ buyQty, sellQty, className = "" }) {
    const buy = Number(buyQty) || 0;
    const sell = Number(sellQty) || 0;
    const total = buy + sell;

    if (!total) {
        return (
            <div className={`h-1.5 w-full rounded-full bg-surface-raised overflow-hidden flex items-center ${className}`}>
                <div className="h-full w-1/2 bg-line/60" />
                <div className="h-full w-1/2 bg-line/40" />
            </div>
        );
    }

    const buyPct = Math.round((buy / total) * 100);
    const sellPct = 100 - buyPct;

    return (
        <div
            className={`group relative h-1.5 w-full rounded-full bg-surface-raised overflow-hidden flex ${className}`}
            title={`Buyers: ${buyPct}% (${formatNumber(buy)}) | Sellers: ${sellPct}% (${formatNumber(sell)})`}
        >
            <div
                className="h-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${buyPct}%` }}
            />
            <div
                className="h-full bg-rose-500 transition-all duration-300"
                style={{ width: `${sellPct}%` }}
            />
        </div>
    );
}

export default function BuyersSellers() {
    const params = useParams();
    const navigate = useNavigate();
    const routeSymbol = (params.symbol || "nifty").toUpperCase();

    const { symbol, setSymbol, data, loading, error, lastUpdated, load } = useOptionChain(routeSymbol);

    const [symbolList, setSymbolList] = useState(FALLBACK_SYMBOLS);
    const [strikesAroundAtm, setStrikesAroundAtm] = useState(15); // ±15 around ATM
    const [viewMode, setViewMode] = useState("all"); // 'all' | 'ce' | 'pe'

    const tableContainerRef = useRef(null);
    const atmRowRef = useRef(null);

    // Sync URL parameter with hook
    useEffect(() => {
        if (routeSymbol && routeSymbol !== symbol) {
            setSymbol(routeSymbol);
        }
    }, [routeSymbol, symbol, setSymbol]);

    const handleSymbolChange = useCallback((next) => {
        const clean = (next || "nifty").toUpperCase();
        setSymbol(clean);
        navigate(`/buyers-sellers/${clean.toLowerCase()}`, { replace: true });
    }, [navigate, setSymbol]);

    // Fetch symbols
    useEffect(() => {
        let active = true;
        fetchSymbolList()
            .then((res) => {
                if (active && res) {
                    setSymbolList({
                        indices: res.indices || FALLBACK_SYMBOLS.indices,
                        stocks: res.stocks || [],
                        mcx: res.mcx || [],
                    });
                }
            })
            .catch(() => {});
        return () => {
            active = false;
        };
    }, []);

    const rows = useMemo(() => data?.rows || [], [data]);
    const spotPrice = data?.spotPrice || 0;
    const atmStrike = data?.atmStrike || 0;
    const expiries = data?.expiries || [];
    const selectedExpiry = data?.selectedExpiry || "";
    const spotChange = data?.spotChange;
    const spotChangePercent = data?.spotChangePercent;
    const spotIsUp = spotChange > 0;
    const spotIsDown = spotChange < 0;

    // Filter rows based on strikesAroundAtm
    const filteredRows = useMemo(() => {
        if (!rows.length) return [];
        if (strikesAroundAtm != null && atmStrike > 0) {
            const atmIndex = rows.findIndex((r) => r.strike === atmStrike);
            if (atmIndex !== -1) {
                const start = Math.max(0, atmIndex - strikesAroundAtm);
                const end = Math.min(rows.length, atmIndex + strikesAroundAtm + 1);
                return rows.slice(start, end);
            }
        }
        return rows;
    }, [rows, atmStrike, strikesAroundAtm]);

    // The single highest Buy Qty and single highest Sell Qty across BOTH CE and PE sides
    // (every strike), per request — only these two cells get highlighted, not every cell.
    const maxQty = useMemo(() => {
        let best = { buyStrike: null, buySide: null, buyQty: -1, sellStrike: null, sellSide: null, sellQty: -1 };
        for (const r of rows) {
            const ceBuy = Number(r.ce?.buyQty) || 0;
            const ceSell = Number(r.ce?.sellQty) || 0;
            const peBuy = Number(r.pe?.buyQty) || 0;
            const peSell = Number(r.pe?.sellQty) || 0;
            if (ceBuy > best.buyQty) best = { ...best, buyStrike: r.strike, buySide: "ce", buyQty: ceBuy };
            if (peBuy > best.buyQty) best = { ...best, buyStrike: r.strike, buySide: "pe", buyQty: peBuy };
            if (ceSell > best.sellQty) best = { ...best, sellStrike: r.strike, sellSide: "ce", sellQty: ceSell };
            if (peSell > best.sellQty) best = { ...best, sellStrike: r.strike, sellSide: "pe", sellQty: peSell };
        }
        return best;
    }, [rows]);

    // Compute aggregate metrics
    const totals = useMemo(() => {
        let ceBuy = 0, ceSell = 0, peBuy = 0, peSell = 0;
        for (const r of rows) {
            if (r.ce) {
                ceBuy += Number(r.ce.buyQty) || 0;
                ceSell += Number(r.ce.sellQty) || 0;
            }
            if (r.pe) {
                peBuy += Number(r.pe.buyQty) || 0;
                peSell += Number(r.pe.sellQty) || 0;
            }
        }

        const totalBuy = ceBuy + peBuy;
        const totalSell = ceSell + peSell;
        const totalDepth = totalBuy + totalSell;

        const buyerDominancePct = totalDepth > 0 ? (totalBuy / totalDepth) * 100 : 50;
        const sellerDominancePct = totalDepth > 0 ? (totalSell / totalDepth) * 100 : 50;

        const netCallDelta = ceBuy - ceSell;
        const netPutDelta = peBuy - peSell;
        const netMarketImbalance = totalBuy - totalSell;

        const depthPcr = (peBuy + peSell) > 0 && (ceBuy + ceSell) > 0
            ? (peBuy + peSell) / (ceBuy + ceSell)
            : 1.0;

        return {
            totalBuy,
            totalSell,
            totalDepth,
            buyerDominancePct,
            sellerDominancePct,
            ceBuy,
            ceSell,
            peBuy,
            peSell,
            netCallDelta,
            netPutDelta,
            netMarketImbalance,
            depthPcr,
        };
    }, [rows]);

    const centerAtm = useCallback((behavior = "smooth") => {
        const row = atmRowRef.current;
        const container = tableContainerRef.current;
        if (!row) return;

        if (container && container.scrollHeight > container.clientHeight + 4) {
            const cRect = container.getBoundingClientRect();
            const rRect = row.getBoundingClientRect();
            const delta = rRect.top + rRect.height / 2 - (cRect.top + cRect.height / 2);
            container.scrollTo({
                top: Math.max(0, container.scrollTop + delta),
                behavior,
            });
        } else {
            row.scrollIntoView({ behavior, block: "center" });
        }
    }, []);

    const lastCenteredKeyRef = useRef("");
    useEffect(() => {
        if (!atmStrike || !rows.length) return;
        const key = `${symbol}_${selectedExpiry}_${atmStrike}`;
        if (lastCenteredKeyRef.current !== key) {
            lastCenteredKeyRef.current = key;
            const raf = requestAnimationFrame(() => centerAtm("auto"));
            return () => cancelAnimationFrame(raf);
        }
    }, [symbol, selectedExpiry, atmStrike, rows.length, centerAtm]);

    return (
        <div className="min-h-screen bg-page text-fg flex flex-col antialiased selection:bg-emerald-500/20 selection:text-emerald-500">
            <div className="mx-auto w-full max-w-[1720px] px-2 sm:px-3 pt-2 pb-16 space-y-2 flex-1 flex flex-col">

                {/* SIMPLE & SOBER TOP CONTROL BAR */}
                <div className="rounded-xl border border-line bg-surface px-2.5 py-2 shadow-xs flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                        {/* Option-Chain 3-Tab Categorized Symbol Picker (Index | MCX | Stocks) */}
                        <SymbolPickerDropdown
                            symbol={symbol}
                            symbolList={symbolList}
                            lotSize={data?.lotSize || 0}
                            onSelect={handleSymbolChange}
                        />

                        {/* Expiry Dropdown with DTE */}
                        {expiries.length > 0 && (
                            <ThemeSelect
                                value={selectedExpiry}
                                onChange={(e) => load(symbol, e.target.value)}
                                className="h-8 rounded-[5px] border border-line bg-surface-raised px-2.5 text-xs font-bold text-fg shadow-2xs"
                                aria-label="Select expiry"
                            >
                                {expiries.map((exp) => {
                                    const d = calculateDte(exp);
                                    const label = formatExpiryLabel(exp);
                                    return (
                                        <option key={exp} value={exp}>
                                            {label} {d != null ? `(${d}d)` : ""}
                                        </option>
                                    );
                                })}
                            </ThemeSelect>
                        )}

                        {/* Compact Spot Price */}
                        {spotPrice > 0 && (
                            <div className="flex items-center gap-1.5 pl-1 font-mono tabular-nums text-xs">
                                <span className="font-bold text-fg">{formatPrice(spotPrice)}</span>
                                {spotChangePercent != null && (
                                    <span
                                        className={`text-micro font-bold px-1.5 py-0.5 rounded ${
                                            spotIsUp
                                                ? "bg-emerald-500/10 text-up"
                                                : spotIsDown
                                                ? "bg-rose-500/10 text-down"
                                                : "bg-surface-muted text-fg-muted"
                                        }`}
                                    >
                                        {formatPercent(spotChangePercent)}
                                    </span>
                                )}
                            </div>
                        )}

                        {/* View Switcher (All | Calls | Puts) */}
                        <div className="flex items-center rounded-[5px] border border-line bg-surface-raised p-0.5 shadow-2xs text-micro font-bold">
                            {[
                                { id: "all", label: "All" },
                                { id: "ce", label: "Calls" },
                                { id: "pe", label: "Puts" },
                            ].map((v) => {
                                const active = viewMode === v.id;
                                return (
                                    <button
                                        key={v.id}
                                        type="button"
                                        onClick={() => setViewMode(v.id)}
                                        className={`rounded-[5px] px-2 py-1 transition cursor-pointer ${
                                            active
                                                ? "bg-emerald-600 text-white shadow-2xs"
                                                : "text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        {v.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Right: Simple Buyer/Seller Split, Strikes, ATM, Refresh */}
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                        <div className="hidden md:flex items-center gap-2 rounded-[5px] border border-line bg-surface-muted px-2.5 py-1 text-micro font-mono tabular-nums">
                            <span className="rounded px-1.5 py-0.5 font-bold bg-emerald-500/20 ring-1 ring-emerald-500/50 text-emerald-700 dark:text-emerald-300">
                                {totals.buyerDominancePct.toFixed(0)}% B
                            </span>
                            <div className="w-16">
                                <BuySellBar buyQty={totals.totalBuy} sellQty={totals.totalSell} />
                            </div>
                            <span className="rounded px-1.5 py-0.5 font-bold bg-rose-500/20 ring-1 ring-rose-500/50 text-rose-700 dark:text-rose-300">
                                {totals.sellerDominancePct.toFixed(0)}% S
                            </span>
                        </div>

                        <ThemeSelect
                            value={strikesAroundAtm ?? "all"}
                            onChange={(e) => setStrikesAroundAtm(e.target.value === "all" ? null : Number(e.target.value))}
                            aria-label="Strikes around ATM"
                            className="h-8 rounded-[5px] border border-line bg-surface-raised px-2.5 text-xs font-bold text-fg-muted shadow-2xs"
                        >
                            <option value="10">±10 Strikes</option>
                            <option value="15">±15 Strikes</option>
                            <option value="25">±25 Strikes</option>
                            <option value="all">All Strikes</option>
                        </ThemeSelect>

                        {atmStrike > 0 && (
                            <button
                                type="button"
                                onClick={() => centerAtm("smooth")}
                                className="h-8 flex items-center gap-1 rounded-[5px] border border-line bg-surface-raised px-2.5 text-xs font-bold text-fg-muted hover:text-fg hover:bg-surface-hover shadow-2xs transition cursor-pointer"
                                title="Center view on ATM strike"
                            >
                                <TbTarget size={14} className="text-emerald-600" />
                                <span className="hidden sm:inline">ATM</span>
                            </button>
                        )}

                        <button
                            type="button"
                            onClick={() => load(symbol, selectedExpiry, true)}
                            disabled={loading}
                            className="h-8 w-8 flex items-center justify-center rounded-[5px] border border-line bg-surface-raised text-fg-muted hover:text-fg hover:bg-surface-hover shadow-2xs disabled:opacity-50 transition cursor-pointer"
                            title={lastUpdated ? `Last updated: ${new Date(lastUpdated).toLocaleTimeString()}` : "Refresh"}
                            aria-label="Refresh"
                        >
                            <TbReload size={15} className={loading ? "animate-spin text-emerald-600" : ""} />
                        </button>
                    </div>
                </div>

                {/* Error Banner */}
                {error && (
                    <div className="rounded-[5px] border border-rose-300 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/40 px-3 py-1.5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between">
                        <span>{error}</span>
                        <button type="button" onClick={() => load(symbol, selectedExpiry)} className="underline font-bold">Retry</button>
                    </div>
                )}

                {/* DATA TABLE CONTAINER */}
                <div className="rounded-xl border border-line bg-surface shadow-xs overflow-hidden flex-1 flex flex-col relative">
                    <div className="overflow-auto max-h-[calc(100vh-11.5rem)] min-h-[340px] flex-1 select-text scroll-smooth" ref={tableContainerRef}>
                        <table className="w-full border-collapse text-xs">
                            
                            {/* Super Header & Column Sub-headers */}
                            <thead className="sticky top-0 z-20 bg-surface shadow-xs text-xs">
                                
                                {/* Super Header: CALLS (CE) | STRIKE | PUTS (PE) */}
                                <tr className="border-b border-line font-bold">
                                    {(viewMode === "all" || viewMode === "ce") && (
                                        <th
                                            colSpan={6}
                                            className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-center py-2 border-r border-line"
                                        >
                                            CALLS (CE)
                                        </th>
                                    )}
                                    <th className="bg-surface-raised text-fg text-center py-2 border-r border-line w-24 sm:w-28 select-none">
                                        STRIKE
                                    </th>
                                    {(viewMode === "all" || viewMode === "pe") && (
                                        <th
                                            colSpan={6}
                                            className="bg-rose-500/10 text-rose-700 dark:text-rose-400 text-center py-2"
                                        >
                                            PUTS (PE)
                                        </th>
                                    )}
                                </tr>

                                {/* Sub Header Row: Specific Column Titles */}
                                <tr className="border-b border-line bg-surface-muted text-label font-bold text-fg-muted uppercase tracking-wider select-none">
                                    {(viewMode === "all" || viewMode === "ce") && (
                                        <>
                                            <th className="px-2.5 py-2 text-right text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 w-24 border-r border-line">
                                                LTP
                                            </th>
                                            <th className="px-2 py-2 text-center w-14">Buildup</th>
                                            <th className="px-2 py-2 text-right w-24">Buy Qty</th>
                                            <th className="px-2 py-2 text-right w-24">Sell Qty</th>
                                            <th className="px-2 py-2 text-center w-28">Depth Split</th>
                                            <th className="px-2 py-2 text-right w-24 border-r border-line">Imbalance</th>
                                        </>
                                    )}

                                    <th className="px-2 py-2 text-center bg-surface-raised border-r border-line font-bold w-24 sm:w-28">
                                        Strike
                                    </th>

                                    {(viewMode === "all" || viewMode === "pe") && (
                                        <>
                                            <th className="px-2 py-2 text-left w-24 border-r border-line">Imbalance</th>
                                            <th className="px-2 py-2 text-center w-28">Depth Split</th>
                                            <th className="px-2 py-2 text-left w-24">Buy Qty</th>
                                            <th className="px-2 py-2 text-left w-24">Sell Qty</th>
                                            <th className="px-2 py-2 text-center w-14">Buildup</th>
                                            <th className="px-2.5 py-2 text-left text-rose-700 dark:text-rose-400 bg-rose-500/10 w-24 border-r border-line">
                                                LTP
                                            </th>
                                        </>
                                    )}
                                </tr>
                            </thead>

                            {/* Table Body */}
                            <tbody className="divide-y divide-line text-xs font-medium">
                                {loading && !rows.length ? (
                                    <tr>
                                        <td colSpan={viewMode === "all" ? 13 : 7} className="px-4 py-16 text-center text-fg-subtle">
                                            <div className="flex flex-col items-center justify-center gap-2">
                                                <TbReload className="h-6 w-6 animate-spin text-emerald-600" />
                                                <span>Loading depth stream…</span>
                                            </div>
                                        </td>
                                    </tr>
                                ) : !filteredRows.length ? (
                                    <tr>
                                        <td colSpan={viewMode === "all" ? 13 : 7} className="px-4 py-16 text-center text-fg-subtle">
                                            No option depth data available for this selection.
                                        </td>
                                    </tr>
                                ) : (
                                    filteredRows.map((row) => {
                                        const isAtm = row.strike === atmStrike;
                                        const strikeDist = spotPrice > 0 ? row.strike - spotPrice : 0;
                                        const isCeItm = spotPrice > 0 && row.strike < spotPrice;
                                        const isPeItm = spotPrice > 0 && row.strike > spotPrice;

                                        const ceBuy = Number(row.ce?.buyQty) || 0;
                                        const ceSell = Number(row.ce?.sellQty) || 0;
                                        const ceDiff = ceBuy - ceSell;

                                        const peBuy = Number(row.pe?.buyQty) || 0;
                                        const peSell = Number(row.pe?.sellQty) || 0;
                                        const peDiff = peBuy - peSell;

                                        // The one strike (across BOTH CE and PE) carrying the single highest
                                        // Buy Qty / Sell Qty gets its whole row tinted — per request, not the
                                        // column headers, and not every row.
                                        const isMaxBuyRow = maxQty.buyStrike === row.strike;
                                        const isMaxSellRow = maxQty.sellStrike === row.strike;
                                        let rowTint;
                                        if (isMaxBuyRow && isMaxSellRow) {
                                            rowTint = "bg-gradient-to-r from-emerald-500/15 via-transparent to-rose-500/15";
                                        } else if (isMaxBuyRow) {
                                            rowTint = "bg-emerald-500/10 dark:bg-emerald-500/15";
                                        } else if (isMaxSellRow) {
                                            rowTint = "bg-rose-500/10 dark:bg-rose-500/15";
                                        } else if (isAtm) {
                                            rowTint = "bg-emerald-500/10 dark:bg-emerald-500/15";
                                        } else {
                                            rowTint = "hover:bg-surface-hover/80";
                                        }

                                        return (
                                            <tr
                                                key={row.strike}
                                                ref={isAtm ? atmRowRef : null}
                                                className={`group transition-colors ${rowTint} ${
                                                    isAtm ? "font-semibold border-y-2 border-emerald-500/70" : ""
                                                }`}
                                            >
                                                {/* CALLS (CE) SIDE */}
                                                {(viewMode === "all" || viewMode === "ce") && (
                                                    <>
                                                        {/* CE LTP */}
                                                        <td className={`px-2.5 py-1.5 text-right font-bold border-r border-line ${
                                                            isCeItm ? "bg-amber-500/[0.04] dark:bg-amber-400/[0.06]" : ""
                                                        }`}>
                                                            <div className="flex items-center justify-end gap-1.5">
                                                                {row.ce?.changePercent != null && (
                                                                    <span className={`text-micro font-normal font-sans ${row.ce.changePercent >= 0 ? "text-up" : "text-down"}`}>
                                                                        {row.ce.changePercent >= 0 ? `+${row.ce.changePercent.toFixed(1)}%` : `${row.ce.changePercent.toFixed(1)}%`}
                                                                    </span>
                                                                )}
                                                                <span className="text-fg font-bold text-xs sm:text-sm font-mono tabular-nums">
                                                                    {row.ce?.ltp != null ? formatPrice(row.ce.ltp) : "-"}
                                                                </span>
                                                            </div>
                                                        </td>

                                                        {/* CE Buildup */}
                                                        <td className={`px-2 py-1.5 text-center ${isCeItm ? "bg-amber-500/[0.04] dark:bg-amber-400/[0.06]" : ""}`}>
                                                            <BuildupBadge code={row.ce?.buildup} />
                                                        </td>

                                                        {/* CE Buy Qty — only the single highest Buy Qty cell (CE or PE, any strike) gets the highlight */}
                                                        <td className="px-2 py-1.5 text-right">
                                                            <span
                                                                className={`inline-block w-full rounded px-1.5 py-0.5 font-mono font-medium sm:font-semibold text-xs tabular-nums ${
                                                                    maxQty.buyStrike === row.strike && maxQty.buySide === "ce"
                                                                        ? "bg-emerald-500/25 ring-1 ring-emerald-500/60 text-emerald-700 dark:text-emerald-300 font-bold"
                                                                        : "text-up"
                                                                }`}
                                                            >
                                                                {fmtQty(row.ce?.buyQty)}
                                                            </span>
                                                        </td>

                                                        {/* CE Sell Qty — only the single highest Sell Qty cell (CE or PE, any strike) gets the highlight */}
                                                        <td className="px-2 py-1.5 text-right">
                                                            <span
                                                                className={`inline-block w-full rounded px-1.5 py-0.5 font-mono font-medium sm:font-semibold text-xs tabular-nums ${
                                                                    maxQty.sellStrike === row.strike && maxQty.sellSide === "ce"
                                                                        ? "bg-rose-500/25 ring-1 ring-rose-500/60 text-rose-700 dark:text-rose-300 font-bold"
                                                                        : "text-down"
                                                                }`}
                                                            >
                                                                {fmtQty(row.ce?.sellQty)}
                                                            </span>
                                                        </td>

                                                        {/* CE Depth Split Bar */}
                                                        <td className={`px-2 py-1.5 text-center ${isCeItm ? "bg-amber-500/[0.04] dark:bg-amber-400/[0.06]" : ""}`}>
                                                            <BuySellBar buyQty={ceBuy} sellQty={ceSell} />
                                                        </td>

                                                        {/* CE Imbalance */}
                                                        <td className={`px-2 py-1.5 text-right font-mono font-bold text-micro tabular-nums border-r border-line ${
                                                            isCeItm ? "bg-amber-500/[0.04] dark:bg-amber-400/[0.06]" : ""
                                                        }`}>
                                                            {ceDiff === 0 ? (
                                                                <span className="text-fg-subtle">0</span>
                                                            ) : ceDiff > 0 ? (
                                                                <span className="text-emerald-600 dark:text-emerald-400">+{fmtQty(ceDiff)}</span>
                                                            ) : (
                                                                <span className="text-rose-600 dark:text-rose-400">-{fmtQty(Math.abs(ceDiff))}</span>
                                                            )}
                                                        </td>
                                                    </>
                                                )}

                                                {/* CENTER STRIKE COLUMN */}
                                                <td className="px-2 py-1 text-center font-bold border-r border-line bg-surface-raised/70">
                                                    <div className="flex flex-col items-center justify-center leading-tight">
                                                        <div className="flex items-center gap-1">
                                                            <span className="text-sm font-bold text-fg">{formatNumber(row.strike)}</span>
                                                            {isAtm && (
                                                                <span className="rounded bg-emerald-500/25 px-1 py-0.5 text-micro font-bold text-emerald-700 dark:text-emerald-300">
                                                                    ATM
                                                                </span>
                                                            )}
                                                        </div>
                                                        {spotPrice > 0 && !isAtm && (
                                                            <span className="text-micro font-mono tabular-nums text-fg-subtle">
                                                                {strikeDist > 0 ? `+${strikeDist.toFixed(0)}` : strikeDist.toFixed(0)}
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>

                                                {/* PUTS (PE) SIDE */}
                                                {(viewMode === "all" || viewMode === "pe") && (
                                                    <>
                                                        {/* PE Imbalance */}
                                                        <td className={`px-2 py-1.5 text-left font-mono font-bold text-micro tabular-nums border-r border-line ${
                                                            isPeItm ? "bg-amber-500/[0.04] dark:bg-amber-400/[0.06]" : ""
                                                        }`}>
                                                            {peDiff === 0 ? (
                                                                <span className="text-fg-subtle">0</span>
                                                            ) : peDiff > 0 ? (
                                                                <span className="text-emerald-600 dark:text-emerald-400">+{fmtQty(peDiff)}</span>
                                                            ) : (
                                                                <span className="text-rose-600 dark:text-rose-400">-{fmtQty(Math.abs(peDiff))}</span>
                                                            )}
                                                        </td>

                                                        {/* PE Depth Split Bar */}
                                                        <td className={`px-2 py-1.5 text-center ${isPeItm ? "bg-amber-500/[0.04] dark:bg-amber-400/[0.06]" : ""}`}>
                                                            <BuySellBar buyQty={peBuy} sellQty={peSell} />
                                                        </td>

                                                        {/* PE Buy Qty — only the single highest Buy Qty cell (CE or PE, any strike) gets the highlight */}
                                                        <td className="px-2 py-1.5 text-left">
                                                            <span
                                                                className={`inline-block w-full rounded px-1.5 py-0.5 font-mono font-medium sm:font-semibold text-xs tabular-nums ${
                                                                    maxQty.buyStrike === row.strike && maxQty.buySide === "pe"
                                                                        ? "bg-emerald-500/25 ring-1 ring-emerald-500/60 text-emerald-700 dark:text-emerald-300 font-bold"
                                                                        : "text-up"
                                                                }`}
                                                            >
                                                                {fmtQty(row.pe?.buyQty)}
                                                            </span>
                                                        </td>

                                                        {/* PE Sell Qty — only the single highest Sell Qty cell (CE or PE, any strike) gets the highlight */}
                                                        <td className="px-2 py-1.5 text-left">
                                                            <span
                                                                className={`inline-block w-full rounded px-1.5 py-0.5 font-mono font-medium sm:font-semibold text-xs tabular-nums ${
                                                                    maxQty.sellStrike === row.strike && maxQty.sellSide === "pe"
                                                                        ? "bg-rose-500/25 ring-1 ring-rose-500/60 text-rose-700 dark:text-rose-300 font-bold"
                                                                        : "text-down"
                                                                }`}
                                                            >
                                                                {fmtQty(row.pe?.sellQty)}
                                                            </span>
                                                        </td>

                                                        {/* PE Buildup */}
                                                        <td className={`px-2 py-1.5 text-center ${isPeItm ? "bg-amber-500/[0.04] dark:bg-amber-400/[0.06]" : ""}`}>
                                                            <BuildupBadge code={row.pe?.buildup} />
                                                        </td>

                                                        {/* PE LTP */}
                                                        <td className={`px-2.5 py-1.5 text-left font-bold border-r border-line ${
                                                            isPeItm ? "bg-amber-500/[0.04] dark:bg-amber-400/[0.06]" : ""
                                                        }`}>
                                                            <div className="flex items-center justify-start gap-1.5">
                                                                <span className="text-fg font-bold text-xs sm:text-sm font-mono tabular-nums">
                                                                    {row.pe?.ltp != null ? formatPrice(row.pe.ltp) : "-"}
                                                                </span>
                                                                {row.pe?.changePercent != null && (
                                                                    <span className={`text-micro font-normal font-sans ${row.pe.changePercent >= 0 ? "text-up" : "text-down"}`}>
                                                                        {row.pe.changePercent >= 0 ? `+${row.pe.changePercent.toFixed(1)}%` : `${row.pe.changePercent.toFixed(1)}%`}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </>
                                                )}
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* Floating "Go to ATM" Button (StockMojo Parity) */}
                    {atmStrike > 0 && (
                        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20">
                            <button
                                onClick={() => centerAtm("smooth")}
                                className="flex items-center gap-1.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 py-2 text-xs font-bold shadow-lg hover:shadow-xl hover:scale-105 transition-all cursor-pointer border border-emerald-400/30"
                                title="Center view on At-The-Money strike"
                            >
                                <TbTarget size={16} />
                                <span>Go to ATM ({formatNumber(atmStrike)})</span>
                            </button>
                        </div>
                    )}
                </div>

            </div>
        </div>
    );
}
