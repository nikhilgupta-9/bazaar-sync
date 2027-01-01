// components/orderFlow/InlineOptionChainPanel.jsx
//
// Compact live Option Chain displayed by default in the Right panel of
// FootprintConsole. Clicking any CE LTP, PE LTP, or Strike row immediately
// loads that contract on the Left chart (with live LTP) and switches to Candles.

import { useEffect, useMemo, useRef } from "react";

function fmtNum(v, decimals = 2) {
    if (v == null || !Number.isFinite(Number(v))) return "—";
    return Number(v).toLocaleString("en-IN", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
    });
}

function fmtCompactOi(v) {
    if (v == null || !Number.isFinite(Number(v)) || Number(v) === 0) return "—";
    const n = Number(v);
    const abs = Math.abs(n);
    if (abs >= 1e7) return `${(n / 1e7).toFixed(2)}Cr`;
    if (abs >= 1e5) return `${(n / 1e5).toFixed(1)}L`;
    if (abs >= 1e3) return `${(n / 1e3).toFixed(abs >= 1e4 ? 0 : 1)}K`;
    return `${Math.round(n)}`;
}

export default function InlineOptionChainPanel({
    symbol = "NIFTY",
    rows = [],
    expiries = [],
    expiry = "",
    onExpiryChange,
    spotPrice = null,
    atmStrike = null,
    activeStrike = null,
    activeRight = "CE",
    onSelectContract,
    loading = false,
    height = 460,
}) {
    const scrollRef = useRef(null);
    const atmRowRef = useRef(null);
    const scrolledForRef = useRef("");

    const sortedRows = useMemo(
        () => [...(rows || [])].sort((a, b) => Number(a.strike) - Number(b.strike)),
        [rows]
    );

    const resolvedAtm = useMemo(() => {
        if (atmStrike != null && Number.isFinite(Number(atmStrike))) return Number(atmStrike);
        if (!sortedRows.length || spotPrice == null) return null;
        return Number(
            sortedRows.reduce((best, r) =>
                Math.abs(Number(r.strike) - spotPrice) < Math.abs(Number(best.strike) - spotPrice) ? r : best
            ).strike
        );
    }, [atmStrike, sortedRows, spotPrice]);

    // Show ±16 strikes around ATM so the chain stays crisp & fast
    const visibleRows = useMemo(() => {
        if (!sortedRows.length) return [];
        if (resolvedAtm == null) return sortedRows.slice(0, 33);
        const idx = sortedRows.findIndex((r) => Number(r.strike) === resolvedAtm);
        if (idx < 0) return sortedRows.slice(0, 33);
        return sortedRows.slice(Math.max(0, idx - 16), Math.min(sortedRows.length, idx + 17));
    }, [sortedRows, resolvedAtm]);

    const maxOi = useMemo(() => {
        let m = 1;
        for (const r of visibleRows) {
            const co = Number(r.ce?.oi) || 0;
            const po = Number(r.pe?.oi) || 0;
            if (co > m) m = co;
            if (po > m) m = po;
        }
        return m;
    }, [visibleRows]);

    // Auto-scroll ATM row into view once per symbol/expiry load
    useEffect(() => {
        const key = `${symbol}|${expiry}`;
        if (!visibleRows.length || !atmRowRef.current || !scrollRef.current) return;
        if (scrolledForRef.current === key) return;
        scrolledForRef.current = key;
        const container = scrollRef.current;
        const rowEl = atmRowRef.current;
        container.scrollTop = rowEl.offsetTop - container.clientHeight / 2 + rowEl.clientHeight / 2;
    }, [symbol, expiry, visibleRows]);

    return (
        <div
            className="flex w-full min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-surface"
            style={{ height: `${height}px` }}
        >
            {/* Compact Top Bar: Expiry selector + hint */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-muted/70 px-2.5 py-1.5 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                    <span className="text-label font-extrabold text-fg whitespace-nowrap">
                        Option Chain
                    </span>
                    {expiries.length > 0 && (
                        <select
                            aria-label="Option chain expiry"
                            value={expiry}
                            onChange={(e) => onExpiryChange?.(e.target.value)}
                            className="h-6 rounded border border-line bg-surface px-1.5 text-micro font-bold text-fg focus:border-brand focus:outline-none cursor-pointer"
                        >
                            {expiries.map((exp) => (
                                <option key={exp} value={exp}>
                                    {exp}
                                </option>
                            ))}
                        </select>
                    )}
                </div>
                <span className="text-micro font-medium text-fg-subtle whitespace-nowrap">
                    Click CE / PE LTP for Candles
                </span>
            </div>

            {/* Table Body */}
            <div ref={scrollRef} className="flex-1 overflow-y-auto thin-scrollbar">
                {loading && !visibleRows.length ? (
                    <div className="flex h-full items-center justify-center text-xs text-fg-muted animate-pulse">
                        Loading {symbol} option chain…
                    </div>
                ) : !visibleRows.length ? (
                    <div className="flex h-full items-center justify-center text-xs text-fg-muted">
                        No option chain rows available for {symbol}.
                    </div>
                ) : (
                    <table className="w-full border-collapse text-xs font-mono tabular-nums">
                        <thead className="sticky top-0 z-10 bg-surface-muted text-micro font-bold uppercase tracking-wide text-fg-muted border-b border-line">
                            <tr>
                                <th className="py-2 px-2 text-right font-semibold hidden xl:table-cell">CE Vol</th>
                                <th className="py-2 px-2 text-right font-semibold">CE OI</th>
                                <th className="py-2 px-2.5 text-right font-bold text-emerald-600 dark:text-emerald-400">
                                    CE LTP
                                </th>
                                <th className="py-2 px-3 text-center font-extrabold border-x border-line bg-surface-raised text-fg">
                                    Strike
                                </th>
                                <th className="py-2 px-2.5 text-left font-bold text-rose-600 dark:text-rose-400">
                                    PE LTP
                                </th>
                                <th className="py-2 px-2 text-left font-semibold">PE OI</th>
                                <th className="py-2 px-2 text-left font-semibold hidden xl:table-cell">PE Vol</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                            {visibleRows.map((row) => {
                                const k = Number(row.strike);
                                const isAtm = resolvedAtm != null && k === resolvedAtm;
                                const isCeActive = activeStrike != null && Number(activeStrike) === k && activeRight === "CE";
                                const isPeActive = activeStrike != null && Number(activeStrike) === k && activeRight === "PE";
                                const ceOi = Number(row.ce?.oi) || 0;
                                const peOi = Number(row.pe?.oi) || 0;
                                const ceBarPct = Math.min(100, (ceOi / maxOi) * 100);
                                const peBarPct = Math.min(100, (peOi / maxOi) * 100);
                                const ceChg = row.ce?.changePercent;
                                const peChg = row.pe?.changePercent;

                                return (
                                    <tr
                                        key={k}
                                        ref={isAtm ? atmRowRef : undefined}
                                        className={`transition-colors ${
                                            isAtm ? "bg-amber-500/12" : "hover:bg-surface-hover/40"
                                        }`}
                                    >
                                        {/* CE Vol (wide screens) */}
                                        <td className="py-2 px-2 text-right text-label text-fg-subtle hidden xl:table-cell">
                                            {fmtCompactOi(row.ce?.volume)}
                                        </td>

                                        {/* CE OI */}
                                        <td className="relative py-2 px-2 text-right text-label text-fg-muted">
                                            <div
                                                className="pointer-events-none absolute inset-y-0.5 right-0 rounded-l-[2px] bg-emerald-500/18"
                                                style={{ width: `${ceBarPct}%` }}
                                            />
                                            <span className="relative font-semibold">{fmtCompactOi(ceOi)}</span>
                                        </td>

                                        {/* CE LTP — Clickable */}
                                        <td
                                            onClick={() =>
                                                onSelectContract?.({ symbol, expiry, strike: k, right: "CE" })
                                            }
                                            title={`Click to open ${symbol} ${k} CE Candles`}
                                            className={`py-2 px-2.5 text-right cursor-pointer transition hover:bg-emerald-500/20 ${
                                                isCeActive ? "bg-emerald-500/20 ring-1 ring-inset ring-emerald-500" : ""
                                            }`}
                                        >
                                            <div className="font-bold text-emerald-600 dark:text-emerald-400">
                                                {fmtNum(row.ce?.ltp)}
                                            </div>
                                            {ceChg != null && Number.isFinite(Number(ceChg)) && (
                                                <div className={`text-[10px] leading-tight ${Number(ceChg) >= 0 ? "text-emerald-500" : "text-rose-500"}`}>
                                                    {Number(ceChg) >= 0 ? "+" : ""}
                                                    {Number(ceChg).toFixed(1)}%
                                                </div>
                                            )}
                                        </td>

                                        {/* CENTER STRIKE — Clickable */}
                                        <td
                                            onClick={() =>
                                                onSelectContract?.({ symbol, expiry, strike: k, right: activeRight || "CE" })
                                            }
                                            title={`Click to open ${symbol} ${k} ${activeRight || "CE"} Candles`}
                                            className={`py-2 px-3 text-center font-extrabold border-x cursor-pointer transition ${
                                                isAtm
                                                    ? "border-amber-500 bg-amber-400 text-slate-950"
                                                    : "border-line bg-surface-raised/80 text-fg hover:bg-surface-hover"
                                            }`}
                                        >
                                            <span>{k}</span>
                                        </td>

                                        {/* PE LTP — Clickable */}
                                        <td
                                            onClick={() =>
                                                onSelectContract?.({ symbol, expiry, strike: k, right: "PE" })
                                            }
                                            title={`Click to open ${symbol} ${k} PE Candles`}
                                            className={`py-2 px-2.5 text-left cursor-pointer transition hover:bg-rose-500/20 ${
                                                isPeActive ? "bg-rose-500/20 ring-1 ring-inset ring-rose-500" : ""
                                            }`}
                                        >
                                            <div className="font-bold text-rose-600 dark:text-rose-400">
                                                {fmtNum(row.pe?.ltp)}
                                            </div>
                                            {peChg != null && Number.isFinite(Number(peChg)) && (
                                                <div className={`text-[10px] leading-tight ${Number(peChg) >= 0 ? "text-emerald-500" : "text-rose-500"}`}>
                                                    {Number(peChg) >= 0 ? "+" : ""}
                                                    {Number(peChg).toFixed(1)}%
                                                </div>
                                            )}
                                        </td>

                                        {/* PE OI */}
                                        <td className="relative py-2 px-2 text-left text-label text-fg-muted">
                                            <div
                                                className="pointer-events-none absolute inset-y-0.5 left-0 rounded-r-[2px] bg-rose-500/18"
                                                style={{ width: `${peBarPct}%` }}
                                            />
                                            <span className="relative font-semibold">{fmtCompactOi(peOi)}</span>
                                        </td>

                                        {/* PE Vol (wide screens) */}
                                        <td className="py-2 px-2 text-left text-label text-fg-subtle hidden xl:table-cell">
                                            {fmtCompactOi(row.pe?.volume)}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
            </div>

            {/* Footer Legend */}
            <div className="flex items-center justify-between border-t border-line bg-surface-muted/50 px-2.5 py-1 text-micro text-fg-subtle shrink-0">
                <div className="flex items-center gap-2.5">
                    <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-emerald-500" /> Call (CE)
                    </span>
                    <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-rose-500" /> Put (PE)
                    </span>
                    <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-amber-400" /> ATM
                    </span>
                </div>
                {spotPrice != null && (
                    <span className="font-mono font-semibold text-fg-muted">
                        Spot {Number(spotPrice).toLocaleString("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                    </span>
                )}
            </div>
        </div>
    );
}
