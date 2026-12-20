import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
    FiRefreshCw,
    FiActivity,
    FiClock,
    FiSliders,
    FiLayers,
    FiChevronDown,
    FiChevronUp,
    FiArrowUp,
    FiArrowDown,
    FiBarChart2,
    FiX,
    FiMaximize2,
    FiMinimize2,
} from "react-icons/fi";
import { fetchSymbolList, fetchEpmAnalysis } from "../services/optionChainApi";
import { SymbolLogo, MCX_SYMBOLS } from "../utils/symbolIcons";
import { formatPrice } from "../utils/format";
import { daysUntilExpiry } from "../utils/blackScholes";
import ThemeSelect from "../components/ThemeSelect";
import SymbolPickerDropdown from "../components/SymbolPickerDropdown";
import EpmCandleBandChart from "../components/EpmCandleBandChart";

const QUICK_SYMBOLS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"];
const HORIZON_OPTIONS = [
    { key: "expiry", label: "To Expiry", shortLabel: "Expiry" },
    { key: "1d", label: "1 Trading Day", shortLabel: "1D" },
    { key: "1h", label: "1 Hour", shortLabel: "1H" },
];
const MONEYNESS_ORDER = ["ITM", "ATM", "OTM"];
const DTE_ORDER = ["0-1D", "2-4D", "5+D"];

function formatPct(val, digits = 1) {
    if (val == null || !Number.isFinite(Number(val))) return "—";
    return `${(Number(val) * 100).toFixed(digits)}%`;
}

function formatExpiryLabel(exp) {
    if (!exp) return "—";
    const dte = daysUntilExpiry(exp);
    return `${exp} (${dte}d)`;
}

function SortableHeader({ label, sortKey, currentSort, onSort, align = "right" }) {
    const active = currentSort.key === sortKey;
    const ariaSort = active ? (currentSort.dir === "asc" ? "ascending" : "descending") : "none";
    const alignClass = align === "center" ? "justify-center" : align === "left" ? "justify-start" : "justify-end";

    return (
        <th scope="col" aria-sort={ariaSort} className="px-2.5 py-2.5 whitespace-nowrap">
            <button
                type="button"
                onClick={() => onSort(sortKey)}
                className={`inline-flex items-center gap-1 w-full ${alignClass} text-label font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
                    active ? "text-sky-600 dark:text-sky-400" : "text-fg-muted hover:text-fg"
                }`}
            >
                <span className="normal-case">{label}</span>
                {active && (currentSort.dir === "asc" ? <FiArrowUp className="w-3 h-3" /> : <FiArrowDown className="w-3 h-3" />)}
            </button>
        </th>
    );
}

export default function ExpectedMove() {
    const { symbol: routeSymbol } = useParams();
    const navigate = useNavigate();

    const activeRouteSymbol = (routeSymbol || "NIFTY").toUpperCase();
    const [symbol, setSymbol] = useState(activeRouteSymbol);
    const [expiry, setExpiry] = useState(null);
    const [selectedStrike, setSelectedStrike] = useState(null);
    const [selectedRight, setSelectedRight] = useState("CE");
    const [horizon, setHorizon] = useState("expiry");
    const [calibrated, setCalibrated] = useState(true);
    const [sideFilter, setSideFilter] = useState("BOTH"); // BOTH | CE | PE
    const [showCalibrationMatrix, setShowCalibrationMatrix] = useState(false);

    const [symbolList, setSymbolList] = useState({ indices: QUICK_SYMBOLS, mcx: MCX_SYMBOLS, stocks: [] });
    const [epmData, setEpmData] = useState(null);
    const hasDataRef = React.useRef(false);
    const reqIdRef = React.useRef(0);
    const lastFetchedKeyRef = React.useRef("");
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState(null);
    const [sortState, setSortState] = useState({ key: "strike", dir: "asc" });

    useEffect(() => {
        if (routeSymbol && routeSymbol.toUpperCase() !== symbol) {
            setSymbol(routeSymbol.toUpperCase());
            setExpiry(null);
            setSelectedStrike(null);
        }
    }, [routeSymbol, symbol]);

    useEffect(() => {
        fetchSymbolList()
            .then((res) => {
                if (!res) return;
                // Stocks intentionally dropped — this page's symbol picker only
                // offers Index + MCX, per request.
                setSymbolList({
                    indices: res.indices?.length ? res.indices : QUICK_SYMBOLS,
                    mcx: res.mcx?.length ? res.mcx : MCX_SYMBOLS,
                    stocks: [],
                });
            })
            .catch(() => {});
    }, []);

    const loadEpm = useCallback(
        async ({ isRefresh = false } = {}) => {
            const reqKey = `${symbol}|${expiry || ""}|${selectedStrike ?? ""}|${selectedRight}|${horizon}|${calibrated}`;
            if (!isRefresh && lastFetchedKeyRef.current === reqKey) return;

            const reqId = ++reqIdRef.current;
            if (isRefresh || hasDataRef.current) setRefreshing(true);
            else setLoading(true);
            setError(null);

            try {
                const payload = await fetchEpmAnalysis(symbol, {
                    expiry,
                    strike: selectedStrike,
                    right: selectedRight,
                    horizon,
                    calibrated,
                });
                if (reqId !== reqIdRef.current) return;
                hasDataRef.current = true;
                const resolvedExp = payload?.expiry || expiry || "";
                const resolvedStrike = payload?.selectedContract?.strike ?? selectedStrike ?? "";
                const resolvedKey = `${symbol}|${resolvedExp}|${resolvedStrike}|${payload?.selectedContract?.right || selectedRight}|${horizon}|${calibrated}`;
                lastFetchedKeyRef.current = resolvedKey;
                setEpmData(payload);
                if (!expiry && payload?.expiry) setExpiry(payload.expiry);
                if (selectedStrike == null && payload?.selectedContract?.strike) {
                    setSelectedStrike(payload.selectedContract.strike);
                }
            } catch (err) {
                if (reqId !== reqIdRef.current) return;
                setError(err.message || "Failed to load realized EPM data");
            } finally {
                if (reqId === reqIdRef.current) {
                    setLoading(false);
                    setRefreshing(false);
                }
            }
        },
        [symbol, expiry, selectedStrike, selectedRight, horizon, calibrated]
    );

    useEffect(() => {
        loadEpm();
    }, [loadEpm]);

    const handleSymbolChange = (nextSym) => {
        const upper = nextSym.toUpperCase();
        setSymbol(upper);
        setExpiry(null);
        setSelectedStrike(null);
        navigate(`/expected-move/${upper.toLowerCase()}`, { replace: true });
    };

    const handleExpiryChange = (nextExp) => {
        setExpiry(nextExp);
        setSelectedStrike(null);
    };

    const handleSelectContract = (strikeVal, optRight) => {
        setSelectedStrike(strikeVal);
        setSelectedRight(optRight);
    };

    const [chartModalOpen, setChartModalOpen] = useState(false);
    const [chartTarget, setChartTarget] = useState(null); // { strike, right } — the contract the modal is waiting on
    const [chartFullscreen, setChartFullscreen] = useState(false);
    const [isNarrowViewport, setIsNarrowViewport] = useState(
        () => typeof window !== "undefined" && window.matchMedia("(max-width: 640px)").matches
    );

    useEffect(() => {
        const mq = window.matchMedia("(max-width: 640px)");
        const onChange = (e) => setIsNarrowViewport(e.matches);
        mq.addEventListener("change", onChange);
        return () => mq.removeEventListener("change", onChange);
    }, []);

    useEffect(() => {
        if (!chartModalOpen) return;
        const onKey = (e) => {
            if (e.key !== "Escape") return;
            setChartFullscreen((prevFullscreen) => {
                if (prevFullscreen) return false;
                setChartModalOpen(false);
                return prevFullscreen;
            });
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [chartModalOpen]);

    const openEpmChart = (strikeVal, optRight) => {
        setChartFullscreen(false);
        handleSelectContract(strikeVal, optRight);
        setChartTarget({ strike: strikeVal, right: optRight });
        setChartModalOpen(true);
    };

    const handleSort = (key) => {
        setSortState((prev) => ({
            key,
            dir: prev.key === key && prev.dir === "asc" ? "desc" : "asc",
        }));
    };

    const contract = epmData?.selectedContract || null;
    const remTime = epmData?.remainingTime || null;
    const calSummary = epmData?.calibration?.summary || null;
    const calBuckets = epmData?.calibration?.buckets || {};
    const expiries = epmData?.expiries || [];
    const spotPrice = epmData?.spotPrice ?? null;
    const atmStrike = epmData?.atmStrike ?? null;
    const vix = epmData?.vix ?? null;
    const pcr = epmData?.pcr ?? null;
    const maxPainStrike = epmData?.maxPainStrike ?? null;

    const sortedStrikes = useMemo(() => {
        const list = [...(epmData?.strikes || [])];
        const dir = sortState.dir === "asc" ? 1 : -1;
        list.sort((a, b) => {
            const getVal = (row) => {
                switch (sortState.key) {
                    case "ce_ltp":
                        return row.ce?.ltp ?? -Infinity;
                    case "ce_oi":
                        return row.ce?.oi ?? -Infinity;
                    case "ce_oichg":
                        return row.ce?.oiChange ?? -Infinity;
                    case "ce_theta":
                        return row.ce?.theta ?? -Infinity;
                    case "ce_delta":
                        return row.ce?.delta ?? -Infinity;
                    case "ce_iv":
                        return row.ce?.iv ?? -Infinity;
                    case "ce_epm":
                        return (calibrated ? row.ce?.epm?.calibratedEpm : row.ce?.epm?.rawEpm) ?? -Infinity;
                    case "pe_ltp":
                        return row.pe?.ltp ?? -Infinity;
                    case "pe_oi":
                        return row.pe?.oi ?? -Infinity;
                    case "pe_oichg":
                        return row.pe?.oiChange ?? -Infinity;
                    case "pe_theta":
                        return row.pe?.theta ?? -Infinity;
                    case "pe_delta":
                        return row.pe?.delta ?? -Infinity;
                    case "pe_iv":
                        return row.pe?.iv ?? -Infinity;
                    case "pe_epm":
                        return (calibrated ? row.pe?.epm?.calibratedEpm : row.pe?.epm?.rawEpm) ?? -Infinity;
                    default:
                        return row.strike ?? 0;
                }
            };
            return (getVal(a) - getVal(b)) * dir;
        });
        return list;
    }, [epmData?.strikes, sortState, calibrated]);

    return (
        <div className="min-h-screen bg-page text-fg transition-colors duration-200">
            <div className="w-full px-[20px] py-4 sm:py-6 flex flex-col gap-4">
                {/* Page Header & Controls Toolbar */}
                <section className="rounded-xl bg-surface border border-line p-3.5 sm:p-4 flex flex-col gap-3">
                    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                        {/* Title + Live Spot Telemetry */}
                        <div className="flex flex-wrap items-center gap-3 min-w-0">
                            <SymbolLogo symbol={symbol} size={34} />
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h1 className="text-lg sm:text-xl font-bold tracking-tight text-fg">
                                        Expected Premium Move (EPM)
                                    </h1>
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-micro font-semibold bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
                                        <FiActivity className="w-3 h-3" />
                                        Realized 5m Vol
                                    </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-0.5 text-xs text-fg-muted font-mono tabular-nums">
                                    {remTime ? (
                                        <span className="inline-flex items-center gap-1 text-fg-muted">
                                            <FiClock className="w-3 h-3" />
                                            {remTime.remainingTradingHours.toFixed(1)}h ({remTime.remainingTradingDays.toFixed(2)}d) left
                                        </span>
                                    ) : null}
                                </div>
                            </div>
                        </div>

                        {/* All Controls: Symbol Picker, Expiry, Strike, CE/PE, Horizon, Calibration, Refresh */}
                        <div className="flex flex-wrap items-center gap-1.5">
                            <SymbolPickerDropdown
                                symbol={symbol}
                                symbolList={symbolList}
                                onSelect={handleSymbolChange}
                                align="right"
                            />

                            {/* Expiry Dropdown */}
                            <ThemeSelect
                                aria-label="Select option expiry"
                                value={expiry || epmData?.expiry || ""}
                                onChange={(e) => handleExpiryChange(e.target.value)}
                                className="px-2.5 py-1.5 rounded-lg text-xs font-mono tabular-nums font-medium bg-surface-muted border border-line text-fg"
                            >
                                {(expiries.length ? expiries : epmData?.expiry ? [epmData.expiry] : []).map((exp) => (
                                    <option key={exp} value={exp}>
                                        {formatExpiryLabel(exp)}
                                    </option>
                                ))}
                            </ThemeSelect>

                            {/* Quick Strike Selector */}
                            <ThemeSelect
                                aria-label="Select option strike"
                                value={contract?.strike ?? selectedStrike ?? ""}
                                onChange={(e) => setSelectedStrike(Number(e.target.value))}
                                className="px-2.5 py-1.5 rounded-lg text-xs font-mono tabular-nums font-medium bg-surface-muted border border-line text-fg"
                            >
                                {(epmData?.strikes || []).map((row) => (
                                    <option key={row.strike} value={row.strike}>
                                        {row.strike} {row.isAtm ? "(ATM)" : ""}
                                    </option>
                                ))}
                            </ThemeSelect>

                            {/* CE / PE Side Toggle */}
                            <div className="inline-flex rounded-lg bg-surface-muted p-0.5 border border-line" role="group" aria-label="Contract option type">
                                {["CE", "PE"].map((right) => {
                                    const isActive = (contract?.right || selectedRight) === right;
                                    return (
                                        <button
                                            key={right}
                                            type="button"
                                            onClick={() => setSelectedRight(right)}
                                            aria-pressed={isActive}
                                            className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                                                isActive
                                                    ? right === "CE"
                                                        ? "bg-up text-white"
                                                        : "bg-down text-white"
                                                    : "text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            {right}
                                        </button>
                                    );
                                })}
                            </div>

                            {/* Horizon Selector */}
                            <div className="inline-flex rounded-lg bg-surface-muted p-0.5 border border-line" role="group" aria-label="EPM scaling horizon">
                                {HORIZON_OPTIONS.map((opt) => {
                                    const active = horizon === opt.key;
                                    return (
                                        <button
                                            key={opt.key}
                                            type="button"
                                            onClick={() => setHorizon(opt.key)}
                                            aria-pressed={active}
                                            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                                                active ? "bg-surface text-fg shadow-sm border border-line" : "text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            <span className="hidden sm:inline">{opt.label}</span>
                                            <span className="sm:hidden">{opt.shortLabel}</span>
                                        </button>
                                    );
                                })}
                            </div>

                            {/* Historical Backtest Calibration Toggle */}
                            <button
                                type="button"
                                onClick={() => setCalibrated((prev) => !prev)}
                                aria-pressed={calibrated}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                                    calibrated
                                        ? "bg-up/10 text-up border-up/30"
                                        : "bg-surface-muted text-fg-muted border-line hover:text-fg"
                                }`}
                            >
                                <FiSliders className="w-3.5 h-3.5" />
                                <span>{calibrated ? "Hist. Calibrated" : "Raw Realized σ"}</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => loadEpm({ isRefresh: true })}
                                disabled={refreshing}
                                aria-label="Refresh EPM calculations"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-surface-muted hover:bg-surface-raised border border-line text-fg cursor-pointer disabled:opacity-50"
                            >
                                <FiRefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
                                <span className="hidden sm:inline">Refresh</span>
                            </button>
                        </div>
                    </div>

                    {/* StockMojo-Style Stat Cards: Spot / ATM Strike / PCR / IV Rank / Max Pain / India VIX */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-2.5 border-t border-line">
                        {[
                            { label: "Spot", value: spotPrice ? formatPrice(spotPrice) : "—" },
                            { label: "ATM Strike", value: atmStrike ?? "—" },
                            {
                                label: "PCR",
                                value: pcr != null ? Number(pcr).toFixed(2) : "—",
                                tone: pcr != null ? (pcr >= 1 ? "text-up" : "text-down") : "",
                            },
                            { label: "IV Rank", value: "—" }, // Not computed anywhere in this codebase yet — never fabricate, see CLAUDE.md Next Steps
                            { label: "Max Pain", value: maxPainStrike ?? "—" },
                            { label: "India VIX", value: vix != null ? Number(vix).toFixed(2) : "—" },
                        ].map((stat) => (
                            <div
                                key={stat.label}
                                className="rounded-lg bg-surface-muted/50 border border-line px-2.5 py-2 flex flex-col gap-0.5"
                            >
                                <span className="text-micro font-semibold uppercase tracking-wider text-fg-muted">
                                    {stat.label}
                                </span>
                                <span className={`text-sm sm:text-base font-bold font-mono tabular-nums ${stat.tone || "text-fg"}`}>
                                    {stat.value}
                                </span>
                            </div>
                        ))}
                    </div>
                </section>

                {/* Error Notice */}
                {error && (
                    <div className="rounded-xl bg-down/10 border border-down/30 px-4 py-3 text-sm text-down flex items-center justify-between gap-3">
                        <span>{error}</span>
                        <button
                            type="button"
                            onClick={() => loadEpm({ isRefresh: true })}
                            className="px-3 py-1 rounded-lg text-xs font-semibold bg-surface border border-line text-fg cursor-pointer"
                        >
                            Retry
                        </button>
                    </div>
                )}

                {/* Per-Strike Option Chain + EPM Table (Desktop) + Touch Cards (Mobile) */}
                {loading && !epmData ? (
                    <div className="h-[260px] rounded-xl bg-surface border border-line animate-pulse" />
                ) : (
                <section className="rounded-xl bg-surface border border-line overflow-hidden">
                    <div className="px-3.5 sm:px-4 py-3 border-b border-line flex flex-wrap items-center justify-between gap-2.5">
                        <div>
                            <h2 className="text-sm sm:text-base font-bold text-fg">Option Chain &amp; Realized EPM</h2>
                            <p className="text-xs text-fg-muted mt-0.5">
                                Click any Call (CE) or Put (PE) LTP to load its 5-minute candles and EPM bands above
                            </p>
                        </div>

                        <div className="inline-flex rounded-lg bg-surface-muted p-0.5 border border-line" role="group" aria-label="Filter strikes table side">
                            {[
                                { key: "BOTH", label: "CE + PE" },
                                { key: "CE", label: "Calls" },
                                { key: "PE", label: "Puts" },
                            ].map((tab) => {
                                const active = sideFilter === tab.key;
                                return (
                                    <button
                                        key={tab.key}
                                        type="button"
                                        onClick={() => setSideFilter(tab.key)}
                                        aria-pressed={active}
                                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                                            active ? "bg-surface text-fg shadow-sm border border-line" : "text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        {tab.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Desktop Table */}
                    <div
                        className="hidden md:block overflow-x-auto"
                        role="region"
                        aria-label="Per-strike option chain with realized EPM"
                        tabIndex={0}
                    >
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="bg-up/10 border-b border-line">
                                    {(sideFilter === "BOTH" || sideFilter === "CE") && (
                                        <th colSpan={6} scope="colgroup" className="px-2.5 py-1.5 text-center text-label font-bold uppercase tracking-wider text-up">
                                            Calls
                                        </th>
                                    )}
                                    <th className="px-2.5 py-1.5" />
                                    {(sideFilter === "BOTH" || sideFilter === "PE") && (
                                        <th colSpan={6} scope="colgroup" className="px-2.5 py-1.5 text-center text-label font-bold uppercase tracking-wider text-down">
                                            Puts
                                        </th>
                                    )}
                                </tr>
                                <tr className="bg-surface-muted/60 border-b border-line">
                                    {(sideFilter === "BOTH" || sideFilter === "CE") && (
                                        <>
                                            <SortableHeader label="EPM" sortKey="ce_epm" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="OI" sortKey="ce_oi" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="Chg OI" sortKey="ce_oichg" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="Theta" sortKey="ce_theta" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="Delta" sortKey="ce_delta" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="IV%" sortKey="ce_iv" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="LTP" sortKey="ce_ltp" currentSort={sortState} onSort={handleSort} />
                                        </>
                                    )}
                                    <SortableHeader label="Strike" sortKey="strike" currentSort={sortState} onSort={handleSort} align="center" />
                                    {(sideFilter === "BOTH" || sideFilter === "PE") && (
                                        <>
                                            <SortableHeader label="LTP" sortKey="pe_ltp" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="IV%" sortKey="pe_iv" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="Delta" sortKey="pe_delta" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="Theta" sortKey="pe_theta" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="Chg OI" sortKey="pe_oichg" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="OI" sortKey="pe_oi" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="EPM" sortKey="pe_epm" currentSort={sortState} onSort={handleSort} />
                                        </>
                                    )}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line font-mono tabular-nums text-xs">
                                {sortedStrikes.map((row) => {
                                    const ceSelected = contract?.strike === row.strike && contract?.right === "CE";
                                    const peSelected = contract?.strike === row.strike && contract?.right === "PE";
                                    const ceEpm = calibrated ? row.ce.epm.calibratedEpm : row.ce.epm.rawEpm;
                                    const peEpm = calibrated ? row.pe.epm.calibratedEpm : row.pe.epm.rawEpm;

                                    return (
                                        <tr
                                            key={row.strike}
                                            className={`group transition-colors ${
                                                row.isAtm
                                                    ? "bg-gray-400/20 dark:bg-gray-400/15 font-semibold hover:bg-gray-400/30 dark:hover:bg-gray-400/25"
                                                    : "hover:bg-surface-muted/40"
                                            }`}
                                        >
                                            {(sideFilter === "BOTH" || sideFilter === "CE") && (
                                                <>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "CE")}
                                                        className={`px-2.5 py-2 text-right cursor-pointer font-semibold ${
                                                            ceSelected ? "bg-up/15 text-up" : "text-up"
                                                        }`}
                                                    >
                                                        ±{formatPrice(ceEpm)}
                                                    </td>
                                                    <td className="px-2.5 py-2 text-right text-fg-muted">
                                                        {row.ce.oi != null ? row.ce.oi.toLocaleString("en-IN") : "—"}
                                                    </td>
                                                    <td
                                                        className={`px-2.5 py-2 text-right ${
                                                            row.ce.oiChange > 0 ? "text-up" : row.ce.oiChange < 0 ? "text-down" : "text-fg-muted"
                                                        }`}
                                                    >
                                                        {row.ce.oiChange != null
                                                            ? `${row.ce.oiChange > 0 ? "+" : ""}${row.ce.oiChange.toLocaleString("en-IN")}`
                                                            : "—"}
                                                    </td>
                                                    <td className="px-2.5 py-2 text-right text-down">
                                                        {row.ce.theta != null ? row.ce.theta.toFixed(2) : "—"}
                                                    </td>
                                                    <td className="px-2.5 py-2 text-right text-fg-muted">
                                                        {row.ce.delta != null ? row.ce.delta.toFixed(2) : "—"}
                                                    </td>
                                                    <td className="px-2.5 py-2 text-right text-fg-muted">
                                                        {row.ce.iv != null ? row.ce.iv.toFixed(1) : "—"}
                                                    </td>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "CE")}
                                                        className={`px-2.5 py-2 text-right cursor-pointer font-semibold ${
                                                            ceSelected ? "bg-up/15 text-up" : "text-fg hover:text-up"
                                                        }`}
                                                    >
                                                        <span className="inline-flex items-center justify-end gap-1.5">
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    openEpmChart(row.strike, "CE");
                                                                }}
                                                                className="flex items-center justify-center rounded-md bg-emerald-600 hover:bg-emerald-700 text-white p-1 cursor-pointer"
                                                                title={`Open 5-min EPM chart for ${row.strike} CE`}
                                                                aria-label={`Open 5-min EPM chart for ${row.strike} CE`}
                                                            >
                                                                <FiBarChart2 className="w-3.5 h-3.5" />
                                                            </button>
                                                            <span>{row.ce.ltp ? formatPrice(row.ce.ltp) : "—"}</span>
                                                        </span>
                                                    </td>
                                                </>
                                            )}

                                            <td className="px-3 py-2 text-center font-bold bg-surface-muted/50 border-x border-line text-fg whitespace-nowrap">
                                                <span>{row.strike}</span>
                                                {row.isAtm && (
                                                    <span className="ml-1.5 px-1.5 py-0.5 rounded text-micro font-semibold bg-gray-500/25 text-gray-700 dark:text-gray-200">
                                                        ATM
                                                    </span>
                                                )}
                                            </td>

                                            {(sideFilter === "BOTH" || sideFilter === "PE") && (
                                                <>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "PE")}
                                                        className={`px-2.5 py-2 text-right cursor-pointer font-semibold ${
                                                            peSelected ? "bg-down/15 text-down" : "text-fg hover:text-down"
                                                        }`}
                                                    >
                                                        <span className="inline-flex items-center justify-end gap-1.5">
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    openEpmChart(row.strike, "PE");
                                                                }}
                                                                className="flex items-center justify-center rounded-md bg-emerald-600 hover:bg-emerald-700 text-white p-1 cursor-pointer"
                                                                title={`Open 5-min EPM chart for ${row.strike} PE`}
                                                                aria-label={`Open 5-min EPM chart for ${row.strike} PE`}
                                                            >
                                                                <FiBarChart2 className="w-3.5 h-3.5" />
                                                            </button>
                                                            <span>{row.pe.ltp ? formatPrice(row.pe.ltp) : "—"}</span>
                                                        </span>
                                                    </td>
                                                    <td className="px-2.5 py-2 text-right text-fg-muted">
                                                        {row.pe.iv != null ? row.pe.iv.toFixed(1) : "—"}
                                                    </td>
                                                    <td className="px-2.5 py-2 text-right text-fg-muted">
                                                        {row.pe.delta != null ? row.pe.delta.toFixed(2) : "—"}
                                                    </td>
                                                    <td className="px-2.5 py-2 text-right text-down">
                                                        {row.pe.theta != null ? row.pe.theta.toFixed(2) : "—"}
                                                    </td>
                                                    <td
                                                        className={`px-2.5 py-2 text-right ${
                                                            row.pe.oiChange > 0 ? "text-up" : row.pe.oiChange < 0 ? "text-down" : "text-fg-muted"
                                                        }`}
                                                    >
                                                        {row.pe.oiChange != null
                                                            ? `${row.pe.oiChange > 0 ? "+" : ""}${row.pe.oiChange.toLocaleString("en-IN")}`
                                                            : "—"}
                                                    </td>
                                                    <td className="px-2.5 py-2 text-right text-fg-muted">
                                                        {row.pe.oi != null ? row.pe.oi.toLocaleString("en-IN") : "—"}
                                                    </td>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "PE")}
                                                        className={`px-2.5 py-2 text-right cursor-pointer font-semibold ${
                                                            peSelected ? "bg-down/15 text-down" : "text-down"
                                                        }`}
                                                    >
                                                        ±{formatPrice(peEpm)}
                                                    </td>
                                                </>
                                            )}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Touch Card View */}
                    <div className="md:hidden divide-y divide-line">
                        {sortedStrikes.map((row) => {
                            const ceEpm = calibrated ? row.ce.epm.calibratedEpm : row.ce.epm.rawEpm;
                            const peEpm = calibrated ? row.pe.epm.calibratedEpm : row.pe.epm.rawEpm;
                            const ceSelected = contract?.strike === row.strike && contract?.right === "CE";
                            const peSelected = contract?.strike === row.strike && contract?.right === "PE";

                            return (
                                <div key={row.strike} className={`p-3 flex flex-col gap-2 ${row.isAtm ? "bg-gray-400/20 dark:bg-gray-400/15" : ""}`}>
                                    <div className="flex items-center justify-between">
                                        <div className="font-mono tabular-nums font-bold text-sm text-fg">
                                            Strike {row.strike}
                                            {row.isAtm && (
                                                <span className="ml-2 px-1.5 py-0.5 rounded text-micro font-semibold bg-gray-500/25 text-gray-700 dark:text-gray-200">
                                                    ATM
                                                </span>
                                            )}
                                        </div>
                                        <span className="text-micro font-mono tabular-nums text-fg-muted">
                                            Tap to select · chart icon to view
                                        </span>
                                    </div>

                                    <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-xs">
                                        {(sideFilter === "BOTH" || sideFilter === "CE") && (
                                            <div
                                                role="button"
                                                tabIndex={0}
                                                onClick={() => handleSelectContract(row.strike, "CE")}
                                                onKeyDown={(e) => {
                                                    if (e.key === "Enter" || e.key === " ") handleSelectContract(row.strike, "CE");
                                                }}
                                                className={`relative text-left rounded-lg p-2.5 border transition-colors cursor-pointer ${
                                                    ceSelected
                                                        ? "bg-up/15 border-up/40"
                                                        : "bg-surface-muted/40 border-line"
                                                }`}
                                            >
                                                <div className="flex items-center justify-between pr-5">
                                                    <span className="font-bold text-up">CE</span>
                                                    <span className="text-fg font-semibold">₹{formatPrice(row.ce.ltp)}</span>
                                                </div>
                                                <div className="text-label text-up font-semibold mt-1">
                                                    ±₹{formatPrice(ceEpm)} ({formatPct(row.ce.vol.sigmaDaily, 0)})
                                                </div>
                                                <div className="text-micro text-fg-muted mt-0.5">
                                                    OI {row.ce.oi != null ? row.ce.oi.toLocaleString("en-IN") : "—"} · IV{" "}
                                                    {row.ce.iv != null ? row.ce.iv.toFixed(1) : "—"}% · Δ{" "}
                                                    {row.ce.delta != null ? row.ce.delta.toFixed(2) : "—"}
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        openEpmChart(row.strike, "CE");
                                                    }}
                                                    className="absolute top-2 right-2 flex items-center justify-center rounded-md bg-emerald-600 active:bg-emerald-700 text-white p-1 cursor-pointer"
                                                    aria-label={`View EPM chart for ${row.strike} CE`}
                                                >
                                                    <FiBarChart2 className="w-4 h-4" />
                                                </button>
                                            </div>
                                        )}

                                        {(sideFilter === "BOTH" || sideFilter === "PE") && (
                                            <div
                                                role="button"
                                                tabIndex={0}
                                                onClick={() => handleSelectContract(row.strike, "PE")}
                                                onKeyDown={(e) => {
                                                    if (e.key === "Enter" || e.key === " ") handleSelectContract(row.strike, "PE");
                                                }}
                                                className={`relative text-left rounded-lg p-2.5 border transition-colors cursor-pointer ${
                                                    peSelected
                                                        ? "bg-down/15 border-down/40"
                                                        : "bg-surface-muted/40 border-line"
                                                }`}
                                            >
                                                <div className="flex items-center justify-between pr-5">
                                                    <span className="font-bold text-down">PE</span>
                                                    <span className="text-fg font-semibold">₹{formatPrice(row.pe.ltp)}</span>
                                                </div>
                                                <div className="text-label text-down font-semibold mt-1">
                                                    ±₹{formatPrice(peEpm)} ({formatPct(row.pe.vol.sigmaDaily, 0)})
                                                </div>
                                                <div className="text-micro text-fg-muted mt-0.5">
                                                    OI {row.pe.oi != null ? row.pe.oi.toLocaleString("en-IN") : "—"} · IV{" "}
                                                    {row.pe.iv != null ? row.pe.iv.toFixed(1) : "—"}% · Δ{" "}
                                                    {row.pe.delta != null ? row.pe.delta.toFixed(2) : "—"}
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        openEpmChart(row.strike, "PE");
                                                    }}
                                                    className="absolute top-2 right-2 flex items-center justify-center rounded-md bg-emerald-600 active:bg-emerald-700 text-white p-1 cursor-pointer"
                                                    aria-label={`View EPM chart for ${row.strike} PE`}
                                                >
                                                    <FiBarChart2 className="w-4 h-4" />
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </section>
                )}

                {/* Historical Backtest Calibration Matrix (Moneyness x DTE Buckets) */}
                <section className="rounded-xl bg-surface border border-line overflow-hidden">
                    <button
                        type="button"
                        onClick={() => setShowCalibrationMatrix((prev) => !prev)}
                        aria-expanded={showCalibrationMatrix}
                        className="w-full px-3.5 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-surface-muted/40 transition-colors cursor-pointer"
                    >
                        <div className="flex items-center gap-2">
                            <FiLayers className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                            <div>
                                <span className="text-sm font-bold text-fg">
                                    Recorded History Calibration Matrix (Moneyness × DTE)
                                </span>
                                {calSummary && calSummary.totalSamples > 0 && (
                                    <span className="ml-2 text-xs font-mono tabular-nums text-fg-muted">
                                        {calSummary.totalSamples.toLocaleString("en-IN")} samples · Raw{" "}
                                        {calSummary.rawHitRate}% → Calibrated {calSummary.calibratedHitRate}% (target{" "}
                                        {calSummary.targetHitRate}%)
                                    </span>
                                )}
                            </div>
                        </div>
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-fg-muted">
                            {showCalibrationMatrix ? (
                                <>
                                    Hide Matrix <FiChevronUp className="w-4 h-4" />
                                </>
                            ) : (
                                <>
                                    Inspect Buckets <FiChevronDown className="w-4 h-4" />
                                </>
                            )}
                        </span>
                    </button>

                    {showCalibrationMatrix && (
                        <div className="px-3.5 sm:px-4 pb-4 pt-2 border-t border-line">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                {MONEYNESS_ORDER.map((m) => (
                                    <div key={m} className="rounded-lg bg-surface-muted/40 border border-line p-3 flex flex-col gap-2">
                                        <div className="text-xs font-bold text-fg uppercase tracking-wider border-b border-line pb-1.5">
                                            {m} Contracts
                                        </div>
                                        <div className="flex flex-col gap-2 font-mono tabular-nums text-xs">
                                            {DTE_ORDER.map((d) => {
                                                const b = calBuckets[`${m}|${d}`];
                                                const isActiveBucket =
                                                    contract?.moneynessBucket === m && contract?.dteBucket === d;
                                                return (
                                                    <div
                                                        key={d}
                                                        className={`flex items-center justify-between rounded-md px-2 py-1.5 ${
                                                            isActiveBucket
                                                                ? "bg-sky-500/10 border border-sky-500/30"
                                                                : "bg-surface border border-line"
                                                        }`}
                                                    >
                                                        <div>
                                                            <div className="font-semibold text-fg">{d}</div>
                                                            <div className="text-micro text-fg-muted">
                                                                {b?.samples ?? 0} samples
                                                            </div>
                                                        </div>
                                                        <div className="text-right">
                                                            <div className="font-bold text-sky-600 dark:text-sky-400">
                                                                {b ? `${b.calibrationFactor.toFixed(3)}x` : "1.000x"}
                                                            </div>
                                                            <div className="text-micro text-fg-muted">
                                                                {b?.rawHitRate != null
                                                                    ? `${b.rawHitRate}% → ${b.calibratedHitRate}%`
                                                                    : "No history"}
                                                            </div>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </section>
            </div>

            {chartModalOpen && (
                <div
                    className={`fixed inset-0 z-50 flex bg-black/60 dark:bg-black/80 backdrop-blur-sm ${
                        chartFullscreen ? "p-0" : "items-end sm:items-center justify-center p-0 sm:p-4"
                    }`}
                    onClick={() => !chartFullscreen && setChartModalOpen(false)}
                >
                    <div
                        className={
                            chartFullscreen
                                ? "w-screen h-screen bg-surface flex flex-col"
                                : "w-full sm:w-[min(96vw,64rem)] rounded-t-2xl sm:rounded-2xl bg-surface border border-line shadow-2xl max-h-[92vh] sm:max-h-[88vh] overflow-y-auto"
                        }
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-line bg-surface/95 backdrop-blur">
                            <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                    <span className="flex items-center justify-center w-6 h-6 rounded-md bg-emerald-600 text-white shrink-0">
                                        <FiBarChart2 className="w-4 h-4" />
                                    </span>
                                    <span className="text-sm sm:text-base font-bold text-fg truncate">
                                        {chartTarget ? `${symbol} ${chartTarget.strike}` : symbol}
                                    </span>
                                    {chartTarget && (
                                        <span
                                            className={`px-1.5 py-0.5 rounded text-micro font-bold ${
                                                chartTarget.right === "CE"
                                                    ? "bg-up/15 text-up"
                                                    : "bg-down/15 text-down"
                                            }`}
                                        >
                                            {chartTarget.right}
                                        </span>
                                    )}
                                </div>
                                <p className="text-micro text-fg-muted mt-0.5">
                                    5-minute premium candles with realized EPM bands &amp; indicators
                                </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => setChartFullscreen((prev) => !prev)}
                                    className="p-1.5 rounded-lg text-fg-muted hover:text-fg hover:bg-surface-muted transition-colors cursor-pointer"
                                    aria-label={chartFullscreen ? "Exit fullscreen" : "View chart in fullscreen"}
                                    title={chartFullscreen ? "Exit fullscreen" : "View chart in fullscreen"}
                                >
                                    {chartFullscreen ? <FiMinimize2 className="w-4 h-4" /> : <FiMaximize2 className="w-4 h-4" />}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setChartModalOpen(false)}
                                    className="p-1.5 rounded-lg text-fg-muted hover:text-fg hover:bg-surface-muted transition-colors cursor-pointer"
                                    aria-label="Close EPM chart"
                                >
                                    <FiX className="w-4 h-4" />
                                </button>
                            </div>
                        </div>
                        <div className={chartFullscreen ? "p-3.5 sm:p-5 flex-1 min-h-0 overflow-y-auto" : "p-3.5 sm:p-5"}>
                            {contract && chartTarget && contract.strike === chartTarget.strike && contract.right === chartTarget.right ? (
                                <EpmCandleBandChart
                                    candles={contract.candles || []}
                                    currentLtp={contract.ltp}
                                    upperBand={calibrated ? contract.epm.upperBand : contract.epm.rawUpperBand}
                                    lowerBand={calibrated ? contract.epm.lowerBand : contract.epm.rawLowerBand}
                                    calibrated={calibrated}
                                    contractLabel={`${symbol} ${contract.strike} ${contract.right}`}
                                    height={chartFullscreen ? (isNarrowViewport ? 480 : 640) : isNarrowViewport ? 320 : 460}
                                />
                            ) : (
                                <div
                                    className="flex items-center justify-center text-sm text-fg-muted"
                                    style={{ height: chartFullscreen ? (isNarrowViewport ? 480 : 640) : isNarrowViewport ? 320 : 460 }}
                                >
                                    <FiRefreshCw className="w-4 h-4 animate-spin mr-2" />
                                    Loading chart…
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
