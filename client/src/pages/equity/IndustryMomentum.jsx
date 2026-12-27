// pages/equity/IndustryMomentum.jsx — Industry & Sector Momentum Leaderboard
// Features:
//   - Defaults to Table view with wide, clear Constituents column (+N more popup)
//   - Shared NSE | BSE KeyIndicesDropdown (same as 52-Week High/Low Scanner) + Index Spotlight Card
//   - Cards view with Industry Detail Popup modal and bottom-pinned Chart button
//   - Real PDH / PDL levels & Above/Below/Near badges + fullscreen Equity Chart links
//   - Full shimmer loading skeletons & mobile-first responsive layout
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
    FiRefreshCw,
    FiSearch,
    FiTrendingUp,
    FiTrendingDown,
    FiAward,
    FiGrid,
    FiList,
    FiArrowUpRight,
    FiArrowDownRight,
    FiArrowUp,
    FiArrowDown,
    FiExternalLink,
    FiX,
} from "react-icons/fi";
import { fetchIndustryMomentum } from "../../services/equityApi";
import { formatPrice } from "../../utils/format";
import KeyIndicesDropdown from "../../components/KeyIndicesDropdown";

const MAX_TABLE_CHIPS = 8;
const MAX_CARD_CHIPS = 6;

function getEquityChartHref(symbol) {
    const clean = String(symbol || "").trim().toUpperCase();
    return `/equity-data/sector-rotation/chart/${encodeURIComponent(clean)}?label=${encodeURIComponent(clean)}&from=industry-momentum`;
}

function getRangePosition(price, yearLow, yearHigh) {
    const low = Number(yearLow) || 0;
    const high = Number(yearHigh) || low || 1;
    const current = Number(price) || low;
    const span = high - low;
    if (span <= 0) return 50;
    return Math.max(0, Math.min(100, Math.round(((current - low) / span) * 100)));
}

function formatAsOfDate(ymd) {
    if (!ymd) return "";
    const dt = new Date(`${ymd}T00:00:00Z`);
    if (Number.isNaN(dt.getTime())) return ymd;
    return dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

function StatusBadge({ status, distFromPdh, distFromPdl, compact = false }) {
    if (status === "above_pdh") {
        return (
            <span
                title={distFromPdh != null ? `${Math.abs(distFromPdh).toFixed(2)}% above PDH` : "Above PDH"}
                className={`inline-flex items-center gap-0.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 font-bold leading-none text-emerald-700 dark:text-emerald-300 whitespace-nowrap shrink-0 ${
                    compact ? "px-1 py-0.5 text-[9px]" : "px-1.5 py-0.5 text-[10px]"
                }`}
            >
                <FiArrowUpRight size={compact ? 9 : 10} aria-hidden="true" />
                <span>{compact ? "PDH" : "Above PDH"}</span>
            </span>
        );
    }
    if (status === "below_pdl") {
        return (
            <span
                title={distFromPdl != null ? `${Math.abs(distFromPdl).toFixed(2)}% below PDL` : "Below PDL"}
                className={`inline-flex items-center gap-0.5 rounded-md border border-rose-500/40 bg-rose-500/15 font-bold leading-none text-rose-700 dark:text-rose-300 whitespace-nowrap shrink-0 ${
                    compact ? "px-1 py-0.5 text-[9px]" : "px-1.5 py-0.5 text-[10px]"
                }`}
            >
                <FiArrowDownRight size={compact ? 9 : 10} aria-hidden="true" />
                <span>{compact ? "PDL" : "Below PDL"}</span>
            </span>
        );
    }
    if (status === "near_pdh") {
        return (
            <span
                title={distFromPdh != null ? `${Math.abs(distFromPdh).toFixed(2)}% below PDH` : "Near PDH"}
                className={`inline-flex items-center gap-0.5 rounded-md border border-emerald-500/30 bg-emerald-500/5 font-semibold leading-none text-emerald-600 dark:text-emerald-400 whitespace-nowrap shrink-0 ${
                    compact ? "px-1 py-0.5 text-[9px]" : "px-1.5 py-0.5 text-[10px]"
                }`}
            >
                <FiTrendingUp size={compact ? 9 : 10} aria-hidden="true" />
                <span>{compact ? "~PDH" : "Near PDH"}</span>
            </span>
        );
    }
    if (status === "near_pdl") {
        return (
            <span
                title={distFromPdl != null ? `${Math.abs(distFromPdl).toFixed(2)}% above PDL` : "Near PDL"}
                className={`inline-flex items-center gap-0.5 rounded-md border border-rose-500/30 bg-rose-500/5 font-semibold leading-none text-rose-600 dark:text-rose-400 whitespace-nowrap shrink-0 ${
                    compact ? "px-1 py-0.5 text-[9px]" : "px-1.5 py-0.5 text-[10px]"
                }`}
            >
                <FiTrendingDown size={compact ? 9 : 10} aria-hidden="true" />
                <span>{compact ? "~PDL" : "Near PDL"}</span>
            </span>
        );
    }
    if (compact) return null;
    if (status === "inside") {
        return (
            <span className="inline-flex items-center rounded-md border border-line bg-surface-raised px-1.5 py-0.5 text-[10px] font-medium leading-none text-fg-muted whitespace-nowrap shrink-0">
                Inside Range
            </span>
        );
    }
    return null;
}

function Bone({ className = "" }) {
    return <div className={`animate-pulse rounded-md bg-surface-raised ${className}`} />;
}

export default function IndustryMomentum() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [query, setQuery] = useState("");
    const [viewMode, setViewMode] = useState("table"); // default: 'table' | 'cards'
    const [statusFilter, setStatusFilter] = useState("all");
    const [sortKey, setSortKey] = useState("avgMomentum");
    const [sortDir, setSortDir] = useState("desc");

    // Index selector (same KeyIndicesDropdown as 52-Week High / Low Scanner)
    const [selectedKeyIndex, setSelectedKeyIndex] = useState("Index");
    const [activeIndexSymbol, setActiveIndexSymbol] = useState(null);
    const [fnoOnly, setFnoOnly] = useState(false);

    // Industry detail popup modal (with Chart button cleanly pinned at bottom)
    const [selectedIndustry, setSelectedIndustry] = useState(null);
    const [modalSearch, setModalSearch] = useState("");

    const loadData = useCallback(() => {
        setLoading(true);
        fetchIndustryMomentum()
            .then((res) => {
                setData(res);
                setError(null);
            })
            .catch((err) => setError(err.message))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    useEffect(() => {
        function onKeyDown(e) {
            if (e.key === "Escape") setSelectedIndustry(null);
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);

    function handleSelectKeyIndex(item) {
        setSelectedKeyIndex(item.label);
        if (item.isFnoShortcut) {
            setActiveIndexSymbol(null);
            setFnoOnly(true);
            return;
        }
        setFnoOnly(false);
        setActiveIndexSymbol(String(item.symbol || "").toUpperCase());
    }

    function clearSelectedIndex() {
        setSelectedKeyIndex("Index");
        setActiveIndexSymbol(null);
        setFnoOnly(false);
    }

    function handleSort(key) {
        if (sortKey === key) {
            setSortDir((d) => (d === "desc" ? "asc" : "desc"));
        } else {
            setSortKey(key);
            setSortDir(key === "industry" ? "asc" : "desc");
        }
    }

    function openIndustryPopup(ind) {
        setModalSearch("");
        setSelectedIndustry(ind);
    }

    // Selected index metadata for the Spotlight Card
    const activeIndexRecord = useMemo(() => {
        if (!activeIndexSymbol || !data?.indices) return null;
        const found = data.indices.find((idx) => idx.symbol?.toUpperCase() === activeIndexSymbol);
        if (!found) return null;
        return {
            ...found,
            rangePosition: getRangePosition(found.price, found.yearLow, found.yearHigh),
        };
    }, [activeIndexSymbol, data]);

    const activeIndexConstituents = useMemo(() => {
        if (!activeIndexSymbol || !data?.constituentsByIndex) return null;
        const list = data.constituentsByIndex[activeIndexSymbol];
        return Array.isArray(list) && list.length ? new Set(list.map((s) => String(s).toUpperCase())) : null;
    }, [activeIndexSymbol, data]);

    // First scope industries/stocks by Index or F&O selection and recompute accurate metrics
    const scopedIndustries = useMemo(() => {
        const list = data?.industries || [];
        if (!fnoOnly && !activeIndexConstituents) return list;

        return list
            .map((ind) => {
                const keptStocks = ind.stocks.filter((st) => {
                    if (fnoOnly && !st.isFno) return false;
                    if (activeIndexConstituents && !activeIndexConstituents.has(st.symbol.toUpperCase())) return false;
                    return true;
                });
                if (!keptStocks.length) return null;
                const totalW = keptStocks.reduce((acc, s) => acc + (s.weight || 1), 0);
                const weighted = keptStocks.reduce((acc, s) => acc + (s.pChange || 0) * (s.weight || 1), 0);
                const avgMomentum = totalW > 0 ? Number((weighted / totalW).toFixed(2)) : 0;
                const sortedStocks = keptStocks.slice().sort((a, b) => b.pChange - a.pChange);
                const leader = sortedStocks[0] || null;
                return {
                    ...ind,
                    stockCount: sortedStocks.length,
                    advancers: sortedStocks.filter((s) => s.pChange > 0).length,
                    decliners: sortedStocks.filter((s) => s.pChange < 0).length,
                    abovePdhCount: sortedStocks.filter((s) => s.pdhPdlStatus === "above_pdh").length,
                    belowPdlCount: sortedStocks.filter((s) => s.pdhPdlStatus === "below_pdl").length,
                    nearPdhCount: sortedStocks.filter((s) => s.pdhPdlStatus === "near_pdh").length,
                    nearPdlCount: sortedStocks.filter((s) => s.pdhPdlStatus === "near_pdl").length,
                    avgMomentum,
                    topPerformer: leader
                        ? {
                              symbol: leader.symbol,
                              name: leader.name,
                              isFno: leader.isFno,
                              price: leader.price,
                              pChange: leader.pChange,
                              pdh: leader.pdh,
                              pdl: leader.pdl,
                              distFromPdh: leader.distFromPdh,
                              distFromPdl: leader.distFromPdl,
                              crossedAbovePdh: leader.crossedAbovePdh,
                              crossedBelowPdl: leader.crossedBelowPdl,
                              pdhPdlStatus: leader.pdhPdlStatus,
                          }
                        : null,
                    stocks: sortedStocks,
                };
            })
            .filter(Boolean);
    }, [data, fnoOnly, activeIndexConstituents]);

    const summary = useMemo(() => {
        if (!fnoOnly && !activeIndexConstituents && data?.summary) {
            return data.summary;
        }
        return scopedIndustries.reduce(
            (acc, ind) => ({
                totalIndustries: acc.totalIndustries + 1,
                totalStocks: acc.totalStocks + (ind.stockCount || 0),
                abovePdh: acc.abovePdh + (ind.abovePdhCount || 0),
                belowPdl: acc.belowPdl + (ind.belowPdlCount || 0),
                nearPdh: acc.nearPdh + (ind.nearPdhCount || 0),
                nearPdl: acc.nearPdl + (ind.nearPdlCount || 0),
            }),
            { totalIndustries: 0, totalStocks: 0, abovePdh: 0, belowPdl: 0, nearPdh: 0, nearPdl: 0 }
        );
    }, [scopedIndustries, fnoOnly, activeIndexConstituents, data]);

    const filteredIndustries = useMemo(() => {
        const q = query.trim().toLowerCase();
        return scopedIndustries
            .filter((ind) => {
                if (statusFilter === "pos" && ind.avgMomentum < 0) return false;
                if (statusFilter === "neg" && ind.avgMomentum >= 0) return false;
                if (statusFilter === "above_pdh" && !(ind.abovePdhCount > 0)) return false;
                if (statusFilter === "below_pdl" && !(ind.belowPdlCount > 0)) return false;
                if (statusFilter === "near_pdh" && !(ind.nearPdhCount > 0)) return false;
                if (statusFilter === "near_pdl" && !(ind.nearPdlCount > 0)) return false;
                if (!q) return true;
                return (
                    ind.industry.toLowerCase().includes(q) ||
                    ind.sector.toLowerCase().includes(q) ||
                    ind.stocks.some((s) => s.symbol.toLowerCase().includes(q) || (s.name || "").toLowerCase().includes(q))
                );
            })
            .slice()
            .sort((a, b) => {
                let cmp = 0;
                if (sortKey === "industry") cmp = a.industry.localeCompare(b.industry);
                else if (sortKey === "stockCount") cmp = (a.stockCount || 0) - (b.stockCount || 0);
                else if (sortKey === "advancers") cmp = (a.advancers || 0) - (b.advancers || 0);
                else if (sortKey === "abovePdh") cmp = (a.abovePdhCount || 0) - (b.abovePdhCount || 0);
                else if (sortKey === "leader") cmp = (a.topPerformer?.pChange || -999) - (b.topPerformer?.pChange || -999);
                else cmp = (a.avgMomentum || 0) - (b.avgMomentum || 0);
                return sortDir === "asc" ? cmp : -cmp;
            });
    }, [scopedIndustries, query, statusFilter, sortKey, sortDir]);

    const modalStocks = useMemo(() => {
        if (!selectedIndustry) return [];
        const q = modalSearch.trim().toLowerCase();
        if (!q) return selectedIndustry.stocks;
        return selectedIndustry.stocks.filter(
            (s) => s.symbol.toLowerCase().includes(q) || (s.name || "").toLowerCase().includes(q)
        );
    }, [selectedIndustry, modalSearch]);

    const SortIcon = ({ col }) =>
        sortKey === col ? (sortDir === "asc" ? <FiArrowUp size={11} /> : <FiArrowDown size={11} />) : null;

    return (
        <div className="space-y-4 sm:space-y-5 pb-12">
            {/* Header + Index Dropdown + Table/Cards Switch + Refresh */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-xl font-bold tracking-tight text-fg sm:text-2xl">
                            Industry Momentum Ranking
                        </h2>
                        {(fnoOnly || activeIndexSymbol) && (
                            <button
                                type="button"
                                onClick={clearSelectedIndex}
                                className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 transition cursor-pointer"
                                title="Clear index filter"
                            >
                                <span>{selectedKeyIndex}</span>
                                <FiX size={11} />
                            </button>
                        )}
                    </div>
                    <p className="mt-0.5 text-xs text-fg-muted sm:text-sm">
                        Industry groups ranked by weighted momentum with live PDH / PDL breakout status &amp; instant Equity Charts
                        {data?.asOfDate ? ` · As of ${formatAsOfDate(data.asOfDate)}` : ""}.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
                    {/* Shared NSE | BSE Key Indices Dropdown */}
                    <KeyIndicesDropdown
                        selectedLabel={selectedKeyIndex}
                        onSelect={handleSelectKeyIndex}
                        align="right"
                    />

                    {/* Table / Cards Switch (Table default & first) */}
                    <div className="inline-flex rounded-xl border border-line bg-surface p-0.5 shadow-xs" role="group" aria-label="Switch view mode">
                        <button
                            type="button"
                            onClick={() => setViewMode("table")}
                            aria-pressed={viewMode === "table"}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                                viewMode === "table"
                                    ? "bg-surface-raised text-fg shadow-xs"
                                    : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            <FiList size={13} />
                            <span>Table</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode("cards")}
                            aria-pressed={viewMode === "cards"}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                                viewMode === "cards"
                                    ? "bg-surface-raised text-fg shadow-xs"
                                    : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            <FiGrid size={13} />
                            <span>Cards</span>
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={loadData}
                        disabled={loading}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-fg shadow-xs transition hover:bg-surface-hover active:scale-95 disabled:opacity-50 cursor-pointer"
                    >
                        <FiRefreshCw size={13} className={loading ? "animate-spin text-emerald-600" : ""} />
                        <span className="hidden sm:inline">Refresh</span>
                    </button>
                </div>
            </div>

            {/* Pinned Selected Index Spotlight Card (same clean UX as 52-Week High/Low) */}
            {activeIndexRecord && (
                <div className="rounded-2xl border border-blue-500/40 bg-blue-500/5 p-4 shadow-sm space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-base sm:text-lg font-bold text-fg">
                                    {activeIndexRecord.name}
                                </h3>
                                <span className="rounded-md bg-blue-500/15 border border-blue-500/30 px-1.5 py-0.5 text-[10px] font-bold text-blue-600 dark:text-blue-400">
                                    {activeIndexRecord.exchange} · INDEX
                                </span>
                                {activeIndexRecord.isNewHighToday && (
                                    <span className="rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                        ★ 52W High Today
                                    </span>
                                )}
                                {activeIndexRecord.isNewLowToday && (
                                    <span className="rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                        ★ 52W Low Today
                                    </span>
                                )}
                            </div>
                            <p className="text-xs text-fg-muted mt-0.5">
                                {activeIndexRecord.tradingDays ? `${activeIndexRecord.tradingDays} trading days range` : "Live index snapshot"}
                                {activeIndexRecord.asOfDate ? ` · As of ${formatAsOfDate(activeIndexRecord.asOfDate)}` : ""}
                                {activeIndexConstituents
                                    ? ` · Filtering ${summary.totalStocks} stocks across ${summary.totalIndustries} industries`
                                    : ""}
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {activeIndexRecord.isFno && (
                                <Link
                                    to={`/option-chain/${encodeURIComponent(activeIndexRecord.symbol.toLowerCase())}`}
                                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover transition"
                                >
                                    <FiExternalLink size={12} /> Option Chain
                                </Link>
                            )}
                            <Link
                                to={getEquityChartHref(activeIndexRecord.symbol)}
                                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition"
                            >
                                <FiExternalLink size={12} /> Chart
                            </Link>
                            <button
                                type="button"
                                onClick={clearSelectedIndex}
                                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-fg-muted hover:text-fg hover:bg-surface-hover transition cursor-pointer"
                            >
                                <FiX size={13} /> Clear
                            </button>
                        </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="rounded-xl border border-line bg-surface p-2.5">
                            <span className="text-[10px] font-semibold uppercase text-fg-subtle block">LTP</span>
                            <div className="text-sm sm:text-base font-bold font-mono tabular-nums text-fg">
                                ₹{formatPrice(activeIndexRecord.price)}
                            </div>
                            <span className={`text-[11px] font-bold font-mono tabular-nums ${activeIndexRecord.pChange >= 0 ? "text-up" : "text-down"}`}>
                                {activeIndexRecord.pChange >= 0 ? "+" : ""}{activeIndexRecord.pChange}%
                            </span>
                        </div>

                        <div className="rounded-xl border border-line bg-surface p-2.5">
                            <span className="text-[10px] font-semibold uppercase text-fg-subtle block">PDH / PDL</span>
                            <div className="text-xs font-bold font-mono tabular-nums text-fg mt-0.5">
                                {activeIndexRecord.pdh > 0 ? `H ₹${formatPrice(activeIndexRecord.pdh)}` : "—"}
                            </div>
                            <div className="text-xs font-mono tabular-nums text-fg-muted">
                                {activeIndexRecord.pdl > 0 ? `L ₹${formatPrice(activeIndexRecord.pdl)}` : "—"}
                            </div>
                        </div>

                        <div className="rounded-xl border border-line bg-surface p-2.5">
                            <span className="text-[10px] font-semibold uppercase text-fg-subtle block">52W High</span>
                            <div className="text-sm font-bold font-mono tabular-nums text-up">
                                ₹{formatPrice(activeIndexRecord.yearHigh)}
                            </div>
                            <span className="text-[11px] font-mono tabular-nums text-fg-muted">
                                -{activeIndexRecord.distFromHigh}% away
                            </span>
                        </div>

                        <div className="rounded-xl border border-line bg-surface p-2.5">
                            <span className="text-[10px] font-semibold uppercase text-fg-subtle block">52W Low</span>
                            <div className="text-sm font-bold font-mono tabular-nums text-down">
                                ₹{formatPrice(activeIndexRecord.yearLow)}
                            </div>
                            <span className="text-[11px] font-mono tabular-nums text-fg-muted">
                                +{activeIndexRecord.distFromLow}% above
                            </span>
                        </div>
                    </div>
                </div>
            )}

            {/* KPI Summary Cards (clickable PDH / PDL filters) */}
            {loading && !data ? (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                    {Array.from({ length: 5 }, (_, i) => (
                        <div key={i} className="rounded-xl border border-line bg-surface p-3.5 space-y-2">
                            <Bone className="h-3 w-20" />
                            <Bone className="h-6 w-12" />
                        </div>
                    ))}
                </div>
            ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                    {[
                        { id: "all", label: "Industries", value: summary.totalIndustries, sub: `${summary.totalStocks} stocks`, tone: "text-fg" },
                        { id: "above_pdh", label: "Above PDH", value: summary.abovePdh, sub: "stocks breakout", tone: "text-up" },
                        { id: "near_pdh", label: "Near PDH", value: summary.nearPdh, sub: "within 0.75%", tone: "text-emerald-600 dark:text-emerald-400" },
                        { id: "below_pdl", label: "Below PDL", value: summary.belowPdl, sub: "stocks breakdown", tone: "text-down" },
                        { id: "near_pdl", label: "Near PDL", value: summary.nearPdl, sub: "within 0.75%", tone: "text-rose-600 dark:text-rose-400" },
                    ].map((kpi) => {
                        const active = statusFilter === kpi.id;
                        return (
                            <button
                                key={kpi.id}
                                type="button"
                                onClick={() => setStatusFilter(active && kpi.id !== "all" ? "all" : kpi.id)}
                                className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                                    active
                                        ? "border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/30"
                                        : "border-line bg-surface hover:bg-surface-hover"
                                }`}
                            >
                                <div className="text-micro font-semibold uppercase tracking-wide text-fg-muted">{kpi.label}</div>
                                <div className={`mt-1 text-xl font-bold font-mono tabular-nums ${kpi.tone}`}>{kpi.value}</div>
                                <div className="text-[10px] text-fg-subtle">{kpi.sub}</div>
                            </button>
                        );
                    })}
                </div>
            )}

            {/* Filter Chips + Search Bar */}
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-1.5">
                    {[
                        { id: "all", label: "All" },
                        { id: "above_pdh", label: "Above PDH", tone: "emerald" },
                        { id: "near_pdh", label: "Near PDH", tone: "emerald" },
                        { id: "below_pdl", label: "Below PDL", tone: "rose" },
                        { id: "near_pdl", label: "Near PDL", tone: "rose" },
                        { id: "pos", label: "Bullish" },
                        { id: "neg", label: "Bearish" },
                    ].map((f) => {
                        const active = statusFilter === f.id;
                        const activeCls =
                            f.tone === "rose" || f.id === "neg"
                                ? "bg-rose-600 text-white"
                                : "bg-emerald-600 text-white";
                        return (
                            <button
                                key={f.id}
                                type="button"
                                onClick={() => setStatusFilter(f.id)}
                                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                                    active
                                        ? activeCls
                                        : "border border-line bg-surface text-fg-muted hover:text-fg hover:bg-surface-hover"
                                }`}
                            >
                                {f.label}
                            </button>
                        );
                    })}
                </div>

                <div className="relative w-full lg:w-80">
                    <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" size={14} />
                    <input
                        type="text"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search industry, sector, or stock..."
                        className="w-full rounded-xl border border-line bg-surface py-2 pl-9 pr-8 text-xs text-fg placeholder:text-fg-subtle focus:border-emerald-500 focus:outline-none"
                    />
                    {query && (
                        <button
                            type="button"
                            onClick={() => setQuery("")}
                            aria-label="Clear search"
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg cursor-pointer"
                        >
                            <FiX size={13} />
                        </button>
                    )}
                </div>
            </div>

            {/* Loading Skeletons (matches active Table vs Cards view) */}
            {loading && !data && viewMode === "table" && (
                <div className="overflow-hidden rounded-xl border border-line bg-surface" aria-busy="true">
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[1080px]">
                            <thead className="border-b border-line bg-surface-muted">
                                <tr>
                                    {Array.from({ length: 7 }, (_, i) => (
                                        <th key={i} className="px-4 py-3">
                                            <Bone className={`h-3 ${i === 0 ? "w-32" : i === 5 ? "w-56" : "ml-auto w-16"}`} />
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {Array.from({ length: 8 }, (_, r) => (
                                    <tr key={r}>
                                        <td className="px-4 py-3"><Bone className="h-4 w-40" /></td>
                                        <td className="px-4 py-3"><Bone className="ml-auto h-5 w-16" /></td>
                                        <td className="px-4 py-3"><Bone className="mx-auto h-4 w-12" /></td>
                                        <td className="px-4 py-3"><Bone className="h-4 w-24" /></td>
                                        <td className="px-4 py-3"><Bone className="h-4 w-28" /></td>
                                        <td className="px-4 py-3">
                                            <div className="flex gap-1.5">
                                                <Bone className="h-6 w-20" />
                                                <Bone className="h-6 w-20" />
                                                <Bone className="h-6 w-20" />
                                                <Bone className="h-6 w-16" />
                                            </div>
                                        </td>
                                        <td className="px-4 py-3"><Bone className="ml-auto h-7 w-16" /></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {loading && !data && viewMode === "cards" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
                    {Array.from({ length: 6 }, (_, i) => (
                        <div key={i} className="rounded-xl border border-line bg-surface p-4 space-y-3">
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                    <Bone className="h-6 w-6 rounded-full shrink-0" />
                                    <div className="space-y-1.5 flex-1">
                                        <Bone className="h-4 w-3/4" />
                                        <Bone className="h-2.5 w-1/2" />
                                    </div>
                                </div>
                                <Bone className="h-5 w-14 rounded-md shrink-0" />
                            </div>
                            <Bone className="h-14 w-full rounded-lg" />
                            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-line">
                                <Bone className="h-6 w-20 rounded-md" />
                                <Bone className="h-6 w-24 rounded-md" />
                                <Bone className="h-6 w-18 rounded-md" />
                            </div>
                            <Bone className="h-8 w-full rounded-lg" />
                        </div>
                    ))}
                </div>
            )}

            {error && !loading && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-5 text-center text-xs text-down flex flex-col items-center gap-2">
                    <span>Couldn&apos;t load industry momentum data. {error}</span>
                    <button
                        type="button"
                        onClick={loadData}
                        className="rounded-lg border border-line bg-surface px-3 py-1 text-xs font-semibold text-fg hover:bg-surface-hover cursor-pointer"
                    >
                        Retry
                    </button>
                </div>
            )}

            {!loading && !error && filteredIndustries.length === 0 && (
                <div className="rounded-xl border border-line bg-surface p-8 text-center text-xs text-fg-muted space-y-2">
                    <p className="font-semibold text-fg">No industries match your current filters.</p>
                    <button
                        type="button"
                        onClick={() => {
                            setQuery("");
                            setStatusFilter("all");
                            clearSelectedIndex();
                        }}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                    >
                        Reset Filters
                    </button>
                </div>
            )}

            {/* TABLE VIEW (DEFAULT, with widened Constituents column) */}
            {!loading && filteredIndustries.length > 0 && viewMode === "table" && (
                <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs min-w-[1080px]">
                            <thead className="border-b border-line bg-surface-muted text-fg-muted">
                                <tr>
                                    <th className="sticky left-0 z-10 bg-surface-muted px-4 py-3 font-semibold whitespace-nowrap w-[210px]">
                                        <button type="button" onClick={() => handleSort("industry")} className="inline-flex items-center gap-1 hover:text-fg cursor-pointer">
                                            <span>Industry &amp; Sector</span>
                                            <SortIcon col="industry" />
                                        </button>
                                    </th>
                                    <th className="px-3 py-3 text-right font-semibold whitespace-nowrap w-[100px]">
                                        <button type="button" onClick={() => handleSort("avgMomentum")} className="inline-flex items-center gap-1 hover:text-fg cursor-pointer ml-auto">
                                            <span>Momentum</span>
                                            <SortIcon col="avgMomentum" />
                                        </button>
                                    </th>
                                    <th className="px-3 py-3 text-center font-semibold whitespace-nowrap w-[86px]">
                                        <button type="button" onClick={() => handleSort("advancers")} className="inline-flex items-center gap-1 hover:text-fg cursor-pointer">
                                            <span>Adv / Dec</span>
                                            <SortIcon col="advancers" />
                                        </button>
                                    </th>
                                    <th className="px-3 py-3 font-semibold whitespace-nowrap w-[145px]">
                                        <button type="button" onClick={() => handleSort("leader")} className="inline-flex items-center gap-1 hover:text-fg cursor-pointer">
                                            <span>Leader Stock</span>
                                            <SortIcon col="leader" />
                                        </button>
                                    </th>
                                    <th className="px-3 py-3 font-semibold whitespace-nowrap w-[155px]">
                                        <button type="button" onClick={() => handleSort("abovePdh")} className="inline-flex items-center gap-1 hover:text-fg cursor-pointer">
                                            <span>PDH / PDL Levels</span>
                                            <SortIcon col="abovePdh" />
                                        </button>
                                    </th>
                                    <th className="px-3 py-3 font-semibold whitespace-nowrap min-w-[380px]">
                                        Constituents
                                    </th>
                                    <th className="px-4 py-3 text-right font-semibold whitespace-nowrap w-[105px]">AI Chart</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {filteredIndustries.map((ind, idx) => {
                                    const isPos = ind.avgMomentum >= 0;
                                    const leader = ind.topPerformer;
                                    const visibleStocks = ind.stocks.slice(0, MAX_TABLE_CHIPS);
                                    const remainingCount = ind.stocks.length - visibleStocks.length;
                                    return (
                                        <tr key={ind.industry} className="group hover:bg-surface-hover transition">
                                            {/* Sticky Industry column for mobile scroll */}
                                            <td className="sticky left-0 z-10 bg-surface group-hover:bg-surface-hover px-4 py-3 transition">
                                                <button
                                                    type="button"
                                                    onClick={() => openIndustryPopup(ind)}
                                                    className="flex items-center gap-2 text-left cursor-pointer"
                                                >
                                                    <span
                                                        className={`hidden sm:flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                                                            idx < 3
                                                                ? "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400"
                                                                : "bg-surface-raised text-fg-muted"
                                                        }`}
                                                    >
                                                        {idx + 1}
                                                    </span>
                                                    <div className="min-w-0">
                                                        <div className="font-bold text-fg group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate max-w-[175px]" title={ind.industry}>
                                                            {ind.industry}
                                                        </div>
                                                        <div className="text-[11px] text-fg-subtle whitespace-nowrap">
                                                            {ind.stockCount} {ind.stockCount === 1 ? "stock" : "stocks"}
                                                        </div>
                                                    </div>
                                                </button>
                                            </td>

                                            <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                                                <span
                                                    className={`inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 font-bold ${
                                                        isPos ? "bg-emerald-500/15 text-up" : "bg-rose-500/15 text-down"
                                                    }`}
                                                >
                                                    {isPos ? <FiTrendingUp size={11} /> : <FiTrendingDown size={11} />}
                                                    {isPos ? "+" : ""}{ind.avgMomentum}%
                                                </span>
                                            </td>

                                            <td className="px-3 py-3 text-center font-mono tabular-nums whitespace-nowrap">
                                                <span className="text-up font-semibold">{ind.advancers}</span>
                                                <span className="text-fg-subtle mx-1">/</span>
                                                <span className="text-down font-semibold">{ind.decliners}</span>
                                            </td>

                                            <td className="px-3 py-3 whitespace-nowrap">
                                                {leader ? (
                                                    <div className="flex flex-col gap-0.5">
                                                        <div className="flex items-center gap-1.5">
                                                            <Link
                                                                to={getEquityChartHref(leader.symbol)}
                                                                className="font-bold text-fg hover:text-blue-600 dark:hover:text-blue-400"
                                                            >
                                                                {leader.symbol}
                                                            </Link>
                                                            <span className={`font-mono tabular-nums font-semibold ${leader.pChange >= 0 ? "text-up" : "text-down"}`}>
                                                                {leader.pChange >= 0 ? "+" : ""}{leader.pChange}%
                                                            </span>
                                                        </div>
                                                        {leader.price > 0 && (
                                                            <span className="text-[10px] font-mono tabular-nums text-fg-subtle">
                                                                ₹{formatPrice(leader.price)}
                                                            </span>
                                                        )}
                                                    </div>
                                                ) : "—"}
                                            </td>

                                            <td className="px-3 py-3 whitespace-nowrap">
                                                {leader && leader.pdh > 0 && leader.pdl > 0 ? (
                                                    <div className="flex flex-col gap-1">
                                                        <StatusBadge
                                                            status={leader.pdhPdlStatus}
                                                            distFromPdh={leader.distFromPdh}
                                                            distFromPdl={leader.distFromPdl}
                                                        />
                                                        <span className="text-[10px] font-mono tabular-nums text-fg-subtle">
                                                            H ₹{formatPrice(leader.pdh)} · L ₹{formatPrice(leader.pdl)}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <span className="text-fg-subtle">—</span>
                                                )}
                                            </td>

                                            {/* Widened Constituents column */}
                                            <td className="px-3 py-3 min-w-[380px]">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    {visibleStocks.map((st) => (
                                                        <Link
                                                            key={st.symbol}
                                                            to={getEquityChartHref(st.symbol)}
                                                            title={`${st.symbol}${st.pdh > 0 ? ` · PDH ₹${formatPrice(st.pdh)}` : ""}${st.pdl > 0 ? ` · PDL ₹${formatPrice(st.pdl)}` : ""} — Click to open Equity Chart`}
                                                            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface-muted px-2 py-1 text-[11px] font-semibold text-fg hover:border-blue-500/40 hover:bg-blue-500/10 transition whitespace-nowrap"
                                                        >
                                                            <span>{st.symbol}</span>
                                                            <span className={`font-mono tabular-nums text-[10px] ${st.pChange >= 0 ? "text-up" : "text-down"}`}>
                                                                {st.pChange >= 0 ? "+" : ""}{st.pChange}%
                                                            </span>
                                                            <StatusBadge status={st.pdhPdlStatus} compact />
                                                        </Link>
                                                    ))}
                                                    {remainingCount > 0 && (
                                                        <button
                                                            type="button"
                                                            onClick={() => openIndustryPopup(ind)}
                                                            className="inline-flex items-center rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition cursor-pointer whitespace-nowrap"
                                                        >
                                                            +{remainingCount} more
                                                        </button>
                                                    )}
                                                </div>
                                            </td>

                                            <td className="px-4 py-3 text-right whitespace-nowrap">
                                                {leader && (
                                                    <Link
                                                        to={getEquityChartHref(leader.symbol)}
                                                        className="inline-flex items-center gap-1 rounded-lg border border-blue-500/30 bg-blue-500/10 px-2.5 py-1.5 text-micro font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition"
                                                    >
                                                        <span>AI Chart</span>
                                                        <FiExternalLink size={11} />
                                                    </Link>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* CARDS VIEW (click card -> Popup modal with Chart button pinned at bottom) */}
            {!loading && filteredIndustries.length > 0 && viewMode === "cards" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredIndustries.map((ind, index) => {
                        const isPos = ind.avgMomentum >= 0;
                        const rank = index + 1;
                        const leader = ind.topPerformer;
                        const previewStocks = ind.stocks.slice(0, MAX_CARD_CHIPS);
                        const moreCount = ind.stocks.length - previewStocks.length;
                        return (
                            <div
                                key={ind.industry}
                                role="button"
                                tabIndex={0}
                                onClick={() => openIndustryPopup(ind)}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        openIndustryPopup(ind);
                                    }
                                }}
                                className="group flex flex-col justify-between rounded-xl border border-line bg-surface p-4 shadow-xs transition hover:-translate-y-0.5 hover:border-emerald-500/40 hover:shadow-md cursor-pointer"
                            >
                                <div>
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="flex min-w-0 items-center gap-2">
                                            <span
                                                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-micro font-bold ${
                                                    rank <= 3
                                                        ? "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400"
                                                        : "bg-surface-raised text-fg-muted"
                                                }`}
                                            >
                                                {rank}
                                            </span>
                                            <h3 className="truncate text-sm font-bold text-fg" title={ind.industry}>
                                                {ind.industry}
                                            </h3>
                                        </div>
                                        <span
                                            className={`flex shrink-0 items-center gap-0.5 rounded-md px-2 py-0.5 text-xs font-bold font-mono tabular-nums ${
                                                isPos ? "bg-emerald-500/15 text-up" : "bg-rose-500/15 text-down"
                                            }`}
                                        >
                                            {isPos ? <FiTrendingUp size={11} /> : <FiTrendingDown size={11} />}
                                            {isPos ? "+" : ""}{ind.avgMomentum}%
                                        </span>
                                    </div>
                                    <div className="mt-1 pl-8 flex flex-wrap items-center gap-1.5 text-label text-fg-subtle">
                                        <span>{ind.stockCount} {ind.stockCount === 1 ? "stock" : "stocks"}</span>
                                        {ind.abovePdhCount > 0 && (
                                            <span className="rounded bg-emerald-500/10 px-1 py-0.2 text-[9px] font-bold text-emerald-700 dark:text-emerald-300">
                                                {ind.abovePdhCount} Above PDH
                                            </span>
                                        )}
                                        {ind.belowPdlCount > 0 && (
                                            <span className="rounded bg-rose-500/10 px-1 py-0.2 text-[9px] font-bold text-rose-700 dark:text-rose-300">
                                                {ind.belowPdlCount} Below PDL
                                            </span>
                                        )}
                                    </div>

                                    {/* Leader Block (Chart button moved down to bottom & popup footer) */}
                                    {leader && (
                                        <div className="mt-3 rounded-lg border border-line bg-surface-muted p-2.5 space-y-1.5">
                                            <div className="flex items-center justify-between gap-2 text-xs">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <FiAward className="text-amber-500 shrink-0" size={13} />
                                                    <span className="font-bold text-fg truncate">{leader.symbol}</span>
                                                    <StatusBadge
                                                        status={leader.pdhPdlStatus}
                                                        distFromPdh={leader.distFromPdh}
                                                        distFromPdl={leader.distFromPdl}
                                                    />
                                                </div>
                                                <span
                                                    className={`font-semibold font-mono tabular-nums text-label shrink-0 ${
                                                        leader.pChange >= 0 ? "text-up" : "text-down"
                                                    }`}
                                                >
                                                    {leader.pChange >= 0 ? "+" : ""}{leader.pChange}%
                                                </span>
                                            </div>
                                            <div className="text-[10px] font-mono tabular-nums text-fg-subtle">
                                                {leader.pdh > 0 && leader.pdl > 0
                                                    ? `PDH ₹${formatPrice(leader.pdh)} · PDL ₹${formatPrice(leader.pdl)}`
                                                    : leader.price > 0
                                                      ? `LTP ₹${formatPrice(leader.price)}`
                                                      : "—"}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* Constituent Stock Pills */}
                                <div className="mt-3 border-t border-line pt-2.5">
                                    <div className="mb-1.5 flex items-center justify-between text-micro font-bold uppercase tracking-wider text-fg-subtle">
                                        <span>Constituents ({ind.stockCount})</span>
                                        <span className="font-mono font-normal normal-case text-[10px]">
                                            <span className="text-up">{ind.advancers}↑</span>{" "}
                                            <span className="text-down">{ind.decliners}↓</span>
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                        {previewStocks.map((st) => (
                                            <Link
                                                key={st.symbol}
                                                to={getEquityChartHref(st.symbol)}
                                                onClick={(e) => e.stopPropagation()}
                                                title={`${st.symbol}${st.pdh > 0 ? ` · PDH ₹${formatPrice(st.pdh)}` : ""}${st.pdl > 0 ? ` · PDL ₹${formatPrice(st.pdl)}` : ""} — Click to open Equity Chart`}
                                                className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-raised px-2 py-1 text-label font-medium text-fg hover:border-blue-500/40 hover:bg-blue-500/10 transition"
                                            >
                                                <span>{st.symbol}</span>
                                                <span
                                                    className={`text-micro font-mono tabular-nums ${
                                                        st.pChange >= 0 ? "text-up" : "text-down"
                                                    }`}
                                                >
                                                    {st.pChange >= 0 ? "+" : ""}{st.pChange}%
                                                </span>
                                                <StatusBadge status={st.pdhPdlStatus} compact />
                                            </Link>
                                        ))}
                                        {moreCount > 0 && (
                                            <span className="inline-flex items-center rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-label font-bold text-emerald-700 dark:text-emerald-300">
                                                +{moreCount} more
                                            </span>
                                        )}
                                    </div>
                                </div>

                                {/* Bottom Card Footer Hint */}
                                <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5 text-[11px] font-semibold">
                                    <span className="text-fg-muted group-hover:text-fg transition">
                                        View all {ind.stockCount} {ind.stockCount === 1 ? "stock" : "stocks"}
                                    </span>
                                    <span className="text-blue-600 dark:text-blue-400">Open popup →</span>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* INDUSTRY DETAIL POPUP MODAL (Chart button cleanly pinned at bottom!) */}
            {selectedIndustry && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label={`${selectedIndustry.industry} constituents`}
                    className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4"
                    onClick={() => setSelectedIndustry(null)}
                >
                    <div
                        className="flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Modal Header */}
                        <div className="flex items-start justify-between gap-3 border-b border-line bg-surface-muted px-4 py-3 sm:px-5">
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h3 className="text-base sm:text-lg font-bold text-fg truncate">
                                        {selectedIndustry.industry}
                                    </h3>
                                    <span
                                        className={`inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 text-xs font-bold font-mono tabular-nums ${
                                            selectedIndustry.avgMomentum >= 0
                                                ? "bg-emerald-500/15 text-up"
                                                : "bg-rose-500/15 text-down"
                                        }`}
                                    >
                                        {selectedIndustry.avgMomentum >= 0 ? "+" : ""}{selectedIndustry.avgMomentum}%
                                    </span>
                                </div>
                                <p className="mt-0.5 text-xs text-fg-muted">
                                    {selectedIndustry.stockCount} {selectedIndustry.stockCount === 1 ? "stock" : "stocks"} ·{" "}
                                    <span className="text-up font-semibold">{selectedIndustry.advancers} Adv</span> /{" "}
                                    <span className="text-down font-semibold">{selectedIndustry.decliners} Dec</span> ·{" "}
                                    <span className="text-up">{selectedIndustry.abovePdhCount} Above PDH</span> ·{" "}
                                    <span className="text-down">{selectedIndustry.belowPdlCount} Below PDL</span>
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setSelectedIndustry(null)}
                                aria-label="Close popup"
                                className="rounded-lg border border-line bg-surface p-1.5 text-fg-muted hover:text-fg hover:bg-surface-hover cursor-pointer shrink-0"
                            >
                                <FiX size={16} />
                            </button>
                        </div>

                        {/* Search inside popup */}
                        <div className="border-b border-line px-4 py-2.5 sm:px-5">
                            <div className="relative">
                                <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" size={14} />
                                <input
                                    type="text"
                                    value={modalSearch}
                                    onChange={(e) => setModalSearch(e.target.value)}
                                    placeholder={`Search ${selectedIndustry.stockCount} stocks in ${selectedIndustry.industry}...`}
                                    className="w-full rounded-lg border border-line bg-surface-muted py-1.5 pl-9 pr-3 text-xs text-fg placeholder:text-fg-subtle focus:border-emerald-500 focus:outline-none"
                                />
                            </div>
                        </div>

                        {/* Scrollable Constituents List */}
                        <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-5">
                            {modalStocks.length === 0 ? (
                                <p className="py-8 text-center text-xs text-fg-muted">No matching stocks found.</p>
                            ) : (
                                <div className="overflow-x-auto">
                                    <table className="w-full text-left text-xs min-w-[540px]">
                                        <thead className="border-b border-line text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">
                                            <tr>
                                                <th className="py-2 pr-3">Stock</th>
                                                <th className="py-2 px-2 text-right">LTP</th>
                                                <th className="py-2 px-2 text-right">Change</th>
                                                <th className="py-2 px-2 text-right">PDH / PDL</th>
                                                <th className="py-2 px-2">Status</th>
                                                <th className="py-2 pl-2 text-right">AI Chart</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-line">
                                            {modalStocks.map((st) => (
                                                <tr key={st.symbol} className="hover:bg-surface-hover transition">
                                                    <td className="py-2.5 pr-3">
                                                        <div className="flex items-center gap-1.5">
                                                            <span className="font-bold text-fg">{st.symbol}</span>
                                                            {st.isFno && (
                                                                <span className="rounded bg-emerald-500/15 px-1 py-0.2 text-[9px] font-bold text-emerald-700 dark:text-emerald-300">
                                                                    F&amp;O
                                                                </span>
                                                            )}
                                                        </div>
                                                        {st.name && st.name !== st.symbol && (
                                                            <div className="text-[10px] text-fg-subtle truncate max-w-[190px]">{st.name}</div>
                                                        )}
                                                    </td>
                                                    <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-fg">
                                                        ₹{formatPrice(st.price)}
                                                    </td>
                                                    <td className={`py-2.5 px-2 text-right font-mono tabular-nums font-bold ${st.pChange >= 0 ? "text-up" : "text-down"}`}>
                                                        {st.pChange >= 0 ? "+" : ""}{st.pChange}%
                                                    </td>
                                                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[11px] text-fg-muted whitespace-nowrap">
                                                        {st.pdh > 0 && st.pdl > 0
                                                            ? `H ₹${formatPrice(st.pdh)} / L ₹${formatPrice(st.pdl)}`
                                                            : "—"}
                                                    </td>
                                                    <td className="py-2.5 px-2">
                                                        <StatusBadge
                                                            status={st.pdhPdlStatus}
                                                            distFromPdh={st.distFromPdh}
                                                            distFromPdl={st.distFromPdl}
                                                        />
                                                    </td>
                                                    <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                                                        <Link
                                                            to={getEquityChartHref(st.symbol)}
                                                            className="inline-flex items-center gap-1 rounded-md border border-blue-500/30 bg-blue-500/10 px-2 py-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition"
                                                        >
                                                            <span>AI Chart</span>
                                                            <FiExternalLink size={10} />
                                                        </Link>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>

                        {/* Sticky Bottom Footer with prominent Chart button at bottom */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-muted px-4 py-3 sm:px-5">
                            <button
                                type="button"
                                onClick={() => setSelectedIndustry(null)}
                                className="rounded-xl border border-line bg-surface px-4 py-2 text-xs font-semibold text-fg hover:bg-surface-hover transition cursor-pointer"
                            >
                                Close
                            </button>
                            {selectedIndustry.topPerformer && (
                                <Link
                                    to={getEquityChartHref(selectedIndustry.topPerformer.symbol)}
                                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-blue-700 transition"
                                >
                                    <span>Open {selectedIndustry.topPerformer.symbol} AI Chart</span>
                                    <FiExternalLink size={13} />
                                </Link>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
