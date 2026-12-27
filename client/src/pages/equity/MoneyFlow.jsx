// pages/equity/MoneyFlow.jsx — Live Institutional & Bulk Money Flow Scanner
// Tracks Rupee Buy/Sell Pressure (₹ Cr), Volume Surge vs 5D Avg, and Sector Flow across 500 NSE stocks.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
    FiRefreshCw,
    FiSearch,
    FiTrendingUp,
    FiTrendingDown,
    FiActivity,
    FiExternalLink,
    FiArrowUp,
    FiArrowDown,
} from "react-icons/fi";
import { fetchMoneyFlow } from "../../services/equityApi";
import { formatPrice, formatNumber, formatIstShortDateTime } from "../../utils/format";
import { SymbolLogo } from "../../utils/symbolIcons";
import ThemeSelect from "../../components/ThemeSelect";

const FLOW_TABS = [
    { id: "all", label: "All Stocks" },
    { id: "bulk", label: "Bulk Signals" },
    { id: "buying", label: "Bulk Buying" },
    { id: "selling", label: "Bulk Selling" },
    { id: "shock", label: "Vol Shockers (≥1.45x)" },
];

function formatCr(val) {
    const n = Number(val) || 0;
    const abs = Math.abs(n);
    const sign = n < 0 ? "-" : "";
    if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(2)}K Cr`;
    return `${sign}₹${abs.toFixed(2)} Cr`;
}

export default function MoneyFlow() {
    const [searchParams, setSearchParams] = useSearchParams();
    const initialSector = searchParams.get("sector") || "all";

    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [tab, setTab] = useState("all");
    const [sectorFilter, setSectorFilter] = useState(initialSector);
    const [query, setQuery] = useState("");
    const [sortKey, setSortKey] = useState("bulkScore");
    const [sortDir, setSortDir] = useState("desc");
    const [autoRefresh, setAutoRefresh] = useState(true);

    const load = useCallback(async (force = false) => {
        setLoading(true);
        try {
            const res = await fetchMoneyFlow({ refresh: force });
            setData(res);
            setError(null);
        } catch (err) {
            setError(err.message || "Failed to load bulk money flow");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load(false);
    }, [load]);

    useEffect(() => {
        if (!autoRefresh) return;
        const id = setInterval(() => load(false), 30000);
        return () => clearInterval(id);
    }, [autoRefresh, load]);

    const handleSectorChange = (sec) => {
        setSectorFilter(sec);
        if (sec === "all") {
            searchParams.delete("sector");
        } else {
            searchParams.set("sector", sec);
        }
        setSearchParams(searchParams, { replace: true });
    };

    const handleSort = (key) => {
        if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
        else {
            setSortKey(key);
            setSortDir("desc");
        }
    };

    const filtered = useMemo(() => {
        const list = data?.results || [];
        const q = query.trim().toLowerCase();
        const out = list.filter((r) => {
            if (tab === "bulk" && !r.isBulk) return false;
            if (tab === "buying" && r.netFlowCr <= 0) return false;
            if (tab === "selling" && r.netFlowCr >= 0) return false;
            if (tab === "shock" && !r.isVolShock) return false;
            if (sectorFilter !== "all" && r.sector !== sectorFilter) return false;
            if (q && !r.symbol.toLowerCase().includes(q) && !String(r.name || "").toLowerCase().includes(q) && !String(r.sector || "").toLowerCase().includes(q)) {
                return false;
            }
            return true;
        });

        out.sort((a, b) => {
            const va = a[sortKey];
            const vb = b[sortKey];
            if (typeof va === "string") {
                return sortDir === "asc" ? va.localeCompare(String(vb)) : String(vb).localeCompare(va);
            }
            return sortDir === "asc" ? (Number(va) || 0) - (Number(vb) || 0) : (Number(vb) || 0) - (Number(va) || 0);
        });
        return out;
    }, [data, tab, sectorFilter, query, sortKey, sortDir]);

    const summary = data?.summary;
    const sectors = data?.sectors || [];

    const sortArrow = (k) => {
        if (sortKey !== k) return null;
        return sortDir === "asc" ? <FiArrowUp size={11} className="inline ml-0.5" /> : <FiArrowDown size={11} className="inline ml-0.5" />;
    };

    return (
        <div className="space-y-4">
            {/* Minimal Header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <div className="flex items-center gap-2">
                        <h1 className="text-xl font-extrabold tracking-tight text-fg sm:text-2xl">
                            Bulk Money Flow Scanner
                        </h1>
                        <span className="rounded-full bg-emerald-500/12 border border-emerald-500/25 px-2.5 py-0.5 font-mono tabular-nums text-micro font-bold text-up">
                            {summary?.totalScanned || 500} Stocks
                        </span>
                    </div>
                    <p className="mt-0.5 text-xs text-fg-muted">
                        Live institutional rupee buying/selling flow vs 5-day volume baseline
                        {data?.latestQuoteTime ? ` · Updated ${formatIstShortDateTime(data.latestQuoteTime)}` : ""}
                    </p>
                </div>

                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setAutoRefresh((v) => !v)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition cursor-pointer ${
                            autoRefresh
                                ? "border-emerald-500/35 bg-emerald-500/10 text-up"
                                : "border-line bg-surface-muted text-fg-muted"
                        }`}
                    >
                        {autoRefresh ? "Live · 30s" : "Paused"}
                    </button>
                    <button
                        type="button"
                        onClick={() => load(true)}
                        disabled={loading}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-bold text-fg hover:bg-surface-hover cursor-pointer disabled:opacity-50"
                    >
                        <FiRefreshCw size={13} className={loading ? "animate-spin" : ""} />
                        <span>Refresh</span>
                    </button>
                </div>
            </div>

            {error && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs font-semibold text-down">
                    {error}
                </div>
            )}

            {/* 4 KPI Summary Cards */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-xl border border-line bg-surface p-3.5 shadow-xs">
                    <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Total Turnover</div>
                    <div className="mt-1 font-mono tabular-nums text-lg font-extrabold text-fg sm:text-xl">
                        {summary ? formatCr(summary.totalTurnoverCr) : "—"}
                    </div>
                    <div className="mt-0.5 text-label text-fg-muted">
                        {summary?.bulkCount || 0} Bulk Flows · {summary?.shockCount || 0} Vol Shockers
                    </div>
                </div>

                <div className="rounded-xl border border-line bg-surface p-3.5 shadow-xs">
                    <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Bulk Inflow (Buying)</div>
                    <div className="mt-1 flex items-center gap-1.5 font-mono tabular-nums text-lg font-extrabold text-up sm:text-xl">
                        <FiTrendingUp size={16} />
                        <span>{summary ? formatCr(summary.totalBuyFlowCr) : "—"}</span>
                    </div>
                    <div className="mt-0.5 truncate text-label text-fg-muted">
                        Leader:{" "}
                        <strong className="text-fg">{summary?.topInflow?.symbol || "—"}</strong>{" "}
                        {summary?.topInflow ? `(+${formatCr(summary.topInflow.netFlowCr)})` : ""}
                    </div>
                </div>

                <div className="rounded-xl border border-line bg-surface p-3.5 shadow-xs">
                    <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Bulk Outflow (Selling)</div>
                    <div className="mt-1 flex items-center gap-1.5 font-mono tabular-nums text-lg font-extrabold text-down sm:text-xl">
                        <FiTrendingDown size={16} />
                        <span>{summary ? formatCr(summary.totalSellFlowCr) : "—"}</span>
                    </div>
                    <div className="mt-0.5 truncate text-label text-fg-muted">
                        Leader:{" "}
                        <strong className="text-fg">{summary?.topOutflow?.symbol || "—"}</strong>{" "}
                        {summary?.topOutflow ? `(${formatCr(summary.topOutflow.netFlowCr)})` : ""}
                    </div>
                </div>

                <div className="rounded-xl border border-line bg-surface p-3.5 shadow-xs">
                    <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">Top Volume Surge</div>
                    <div className="mt-1 flex items-center gap-1.5 font-mono tabular-nums text-lg font-extrabold text-amber-500 sm:text-xl">
                        <FiActivity size={16} />
                        <span>{summary?.topSurge ? `${summary.topSurge.volRatio.toFixed(1)}x` : "—"}</span>
                    </div>
                    <div className="mt-0.5 truncate text-label text-fg-muted">
                        <strong className="text-fg">{summary?.topSurge?.symbol || "—"}</strong>{" "}
                        {summary?.topSurge ? `· ${formatCr(summary.topSurge.turnoverCr)}` : ""}
                    </div>
                </div>
            </div>

            {/* Sector Money Flow Strip */}
            {sectors.length > 0 && (
                <div className="rounded-xl border border-line bg-surface p-3">
                    <div className="mb-2 flex items-center justify-between text-xs font-bold text-fg">
                        <span>Sector-Wise Net Money Flow (Click to Filter)</span>
                        {sectorFilter !== "all" && (
                            <button
                                type="button"
                                onClick={() => handleSectorChange("all")}
                                className="text-label font-bold text-blue-500 hover:underline cursor-pointer"
                            >
                                Clear Sector Filter
                            </button>
                        )}
                    </div>
                    <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
                        {sectors.map((sec) => {
                            const up = sec.netFlowCr >= 0;
                            const active = sectorFilter === sec.sector;
                            return (
                                <button
                                    key={sec.sector}
                                    type="button"
                                    onClick={() => handleSectorChange(active ? "all" : sec.sector)}
                                    className={`flex shrink-0 flex-col rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                                        active
                                            ? "border-blue-500 bg-blue-500/12"
                                            : up
                                              ? "border-emerald-500/25 bg-emerald-500/5 hover:bg-emerald-500/10"
                                              : "border-rose-500/25 bg-rose-500/5 hover:bg-rose-500/10"
                                    }`}
                                >
                                    <span className="text-label font-bold text-fg whitespace-nowrap">{sec.sector}</span>
                                    <span className={`font-mono tabular-nums text-xs font-extrabold ${up ? "text-up" : "text-down"}`}>
                                        {up ? "+" : ""}
                                        {formatCr(sec.netFlowCr)}
                                    </span>
                                    <span className="font-mono tabular-nums text-micro text-fg-subtle">
                                        {sec.bulkCount} bulk · {sec.stockCount} stocks
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Filters Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface p-2.5">
                <div className="flex flex-wrap items-center gap-1 rounded-lg bg-surface-muted p-1">
                    {FLOW_TABS.map((t) => (
                        <button
                            key={t.id}
                            type="button"
                            onClick={() => setTab(t.id)}
                            className={`rounded-md px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
                                tab === t.id ? "bg-emerald-600 text-white" : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            {t.label}
                        </button>
                    ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                        <FiSearch size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
                        <input
                            type="text"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Search stock or sector…"
                            className="w-44 rounded-lg border border-line bg-surface-muted py-1.5 pl-8 pr-2 text-xs text-fg placeholder-fg-subtle focus:border-emerald-500 focus:outline-hidden"
                        />
                    </div>

                    <ThemeSelect
                        value={sectorFilter}
                        onChange={(e) => handleSectorChange(e.target.value)}
                        aria-label="Filter by Sector"
                        className="rounded-lg border border-line bg-surface-muted px-2.5 py-1.5 text-xs font-medium text-fg"
                    >
                        <option value="all">All Sectors</option>
                        {sectors.map((s) => (
                            <option key={s.sector} value={s.sector}>
                                {s.sector} ({s.stockCount})
                            </option>
                        ))}
                    </ThemeSelect>

                    <span className="font-mono tabular-nums text-label font-semibold text-fg-subtle">
                        {filtered.length} stocks
                    </span>
                </div>
            </div>

            {/* Desktop Table */}
            <div className="hidden overflow-hidden rounded-xl border border-line bg-surface shadow-xs md:block">
                <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                        <thead>
                            <tr className="border-b border-line bg-surface-muted text-micro font-bold uppercase tracking-wider text-fg-subtle">
                                <th className="px-3 py-2.5 cursor-pointer" onClick={() => handleSort("symbol")}>
                                    Stock {sortArrow("symbol")}
                                </th>
                                <th className="px-3 py-2.5 text-right cursor-pointer" onClick={() => handleSort("price")}>
                                    LTP / %Chg {sortArrow("price")}
                                </th>
                                <th className="px-3 py-2.5 text-right cursor-pointer" onClick={() => handleSort("turnoverCr")}>
                                    Turnover {sortArrow("turnoverCr")}
                                </th>
                                <th className="px-3 py-2.5 text-right cursor-pointer" onClick={() => handleSort("avgTurnoverCr")}>
                                    5D Avg Turn {sortArrow("avgTurnoverCr")}
                                </th>
                                <th className="px-3 py-2.5 text-right cursor-pointer" onClick={() => handleSort("volRatio")}>
                                    Vol Surge {sortArrow("volRatio")}
                                </th>
                                <th className="px-3 py-2.5">Buy vs Sell Money Flow</th>
                                <th className="px-3 py-2.5 text-right cursor-pointer" onClick={() => handleSort("netFlowCr")}>
                                    Net Flow {sortArrow("netFlowCr")}
                                </th>
                                <th className="px-3 py-2.5">Signal</th>
                                <th className="px-3 py-2.5 text-right">AI Chart</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                            {loading && !data ? (
                                <tr>
                                    <td colSpan={9} className="px-4 py-12 text-center text-fg-muted">
                                        Scanning institutional bulk money flow across 500 NSE stocks…
                                    </td>
                                </tr>
                            ) : !filtered.length ? (
                                <tr>
                                    <td colSpan={9} className="px-4 py-12 text-center text-fg-muted">
                                        No matching stocks for the current Money Flow filter.
                                    </td>
                                </tr>
                            ) : (
                                filtered.slice(0, 150).map((r) => {
                                    const netUp = r.netFlowCr >= 0;
                                    const chgUp = r.pChange >= 0;
                                    const sigCls =
                                        r.signal === "Bulk Buying" || r.signal === "Net Inflow"
                                            ? "bg-emerald-500/12 text-up border-emerald-500/25"
                                            : r.signal === "Bulk Selling" || r.signal === "Net Outflow"
                                              ? "bg-rose-500/12 text-down border-rose-500/25"
                                              : "bg-surface-muted text-fg-muted border-line";
                                    return (
                                        <tr key={r.symbol} className="hover:bg-surface-hover/70 transition">
                                            <td className="px-3 py-2.5">
                                                <div className="flex items-center gap-2.5">
                                                    <SymbolLogo symbol={r.symbol} size={28} />
                                                    <div>
                                                        <div className="font-bold text-fg">{r.symbol}</div>
                                                        <div className="text-micro text-fg-subtle">{r.sector}</div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                                                <div className="font-bold text-fg">₹{formatPrice(r.price)}</div>
                                                <div className={`text-micro font-bold ${chgUp ? "text-up" : "text-down"}`}>
                                                    {chgUp ? "+" : ""}
                                                    {Number(r.pChange).toFixed(2)}%
                                                </div>
                                            </td>
                                            <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-fg">
                                                ₹{formatNumber(r.turnoverCr)} Cr
                                            </td>
                                            <td className="px-3 py-2.5 text-right font-mono tabular-nums text-fg-muted">
                                                ₹{formatNumber(r.avgTurnoverCr)} Cr
                                            </td>
                                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                                                <span
                                                    className={`inline-block rounded-md px-2 py-0.5 font-bold ${
                                                        r.volRatio >= 2
                                                            ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                                                            : r.volRatio >= 1.35
                                                              ? "bg-blue-500/12 text-blue-600 dark:text-blue-400"
                                                              : "text-fg-muted"
                                                    }`}
                                                >
                                                    {r.volRatio.toFixed(2)}x
                                                </span>
                                            </td>
                                            <td className="px-3 py-2.5 min-w-[175px]">
                                                <div className="mb-1 flex justify-between font-mono tabular-nums text-micro font-bold">
                                                    <span className="text-up">
                                                        ₹{r.buyFlowCr.toFixed(0)}Cr ({r.buyPct}%)
                                                    </span>
                                                    <span className="text-down">
                                                        ₹{r.sellFlowCr.toFixed(0)}Cr ({r.sellPct}%)
                                                    </span>
                                                </div>
                                                <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                                                    <div className="bg-emerald-500" style={{ width: `${r.buyPct}%` }} />
                                                    <div className="bg-rose-500" style={{ width: `${r.sellPct}%` }} />
                                                </div>
                                            </td>
                                            <td className={`px-3 py-2.5 text-right font-mono tabular-nums font-extrabold ${netUp ? "text-up" : "text-down"}`}>
                                                {netUp ? "+" : ""}
                                                {formatCr(r.netFlowCr)}
                                            </td>
                                            <td className="px-3 py-2.5">
                                                <span className={`inline-flex rounded-full border px-2 py-0.5 text-micro font-bold ${sigCls}`}>
                                                    {r.signal}
                                                </span>
                                            </td>
                                            <td className="px-3 py-2.5 text-right">
                                                <Link
                                                    to={`/equity-data/sector-rotation/chart/${encodeURIComponent(r.symbol)}?label=${encodeURIComponent(r.symbol)}&from=money-flow`}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-micro font-bold text-white hover:bg-emerald-700"
                                                >
                                                    <span>AI Chart</span>
                                                    <FiExternalLink size={10} />
                                                </Link>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Mobile Card View */}
            <div className="space-y-2.5 md:hidden">
                {filtered.slice(0, 60).map((r) => {
                    const netUp = r.netFlowCr >= 0;
                    const chgUp = r.pChange >= 0;
                    return (
                        <div key={r.symbol} className="rounded-xl border border-line bg-surface p-3.5 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2.5 min-w-0">
                                    <SymbolLogo symbol={r.symbol} size={30} />
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                            <strong className="text-sm text-fg">{r.symbol}</strong>
                                            <span className="rounded bg-amber-500/15 px-1.5 py-0.2 font-mono tabular-nums text-micro font-bold text-amber-500">
                                                {r.volRatio.toFixed(1)}x
                                            </span>
                                        </div>
                                        <div className="truncate text-micro text-fg-subtle">{r.sector}</div>
                                    </div>
                                </div>
                                <div className="text-right font-mono tabular-nums">
                                    <div className="text-sm font-bold text-fg">₹{formatPrice(r.price)}</div>
                                    <div className={`text-micro font-bold ${chgUp ? "text-up" : "text-down"}`}>
                                        {chgUp ? "+" : ""}
                                        {Number(r.pChange).toFixed(2)}%
                                    </div>
                                </div>
                            </div>

                            <div>
                                <div className="mb-1 flex justify-between font-mono tabular-nums text-micro font-bold">
                                    <span className="text-up">Buy {formatCr(r.buyFlowCr)}</span>
                                    <span className="text-down">Sell {formatCr(r.sellFlowCr)}</span>
                                </div>
                                <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                                    <div className="bg-emerald-500" style={{ width: `${r.buyPct}%` }} />
                                    <div className="bg-rose-500" style={{ width: `${r.sellPct}%` }} />
                                </div>
                            </div>

                            <div className="flex items-center justify-between border-t border-line pt-2 text-xs">
                                <span className={`font-mono tabular-nums font-extrabold ${netUp ? "text-up" : "text-down"}`}>
                                    {netUp ? "+" : ""}
                                    {formatCr(r.netFlowCr)} · {r.signal}
                                </span>
                                <Link
                                    to={`/equity-data/sector-rotation/chart/${encodeURIComponent(r.symbol)}?label=${encodeURIComponent(r.symbol)}&from=money-flow`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-micro font-bold text-white"
                                >
                                    <span>AI Chart</span>
                                    <FiExternalLink size={10} />
                                </Link>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
