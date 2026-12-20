import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
    FiRefreshCw,
    FiTrendingUp,
    FiTrendingDown,
    FiActivity,
    FiClock,
    FiSliders,
    FiLayers,
    FiChevronDown,
    FiChevronUp,
    FiArrowUp,
    FiArrowDown,
} from "react-icons/fi";
import { fetchSymbolList, fetchEpmAnalysis } from "../services/optionChainApi";
import { SymbolLogo, MCX_SYMBOLS } from "../utils/symbolIcons";
import { formatPrice, formatRupees } from "../utils/format";
import { daysUntilExpiry } from "../utils/blackScholes";
import { computeGreekEpc, estimateOneSigmaSpotMove } from "../utils/epmGreekMath";
import EpmCandleBandChart from "../components/EpmCandleBandChart";
import ThemeSelect from "../components/ThemeSelect";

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

function sourceBadgeLabel(src) {
    if (src === "live_ticks+history" || src === "intraday+historical") return "5m Live + Hist";
    if (src === "bs_ohlcv_fallback") return "OHLCV + BS Model";
    if (src === "intraday" || src === "intraday_thin") return "5m Intraday";
    if (src === "historical") return "5m Historical";
    return "Model Baseline";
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

    // Greek Taylor-expansion EPC inputs:
    // EPM = (Delta * dS) + (0.5 * Gamma * dS^2) - (|Theta| * days_elapsed) + (Vega * dIV_expected)
    const [epcSpotMove, setEpcSpotMove] = useState(200);
    const [epcDaysElapsed, setEpcDaysElapsed] = useState(1);
    const [epcDeltaIv, setEpcDeltaIv] = useState(0);
    const [epcUserEditedSpot, setEpcUserEditedSpot] = useState(false);
    const [epcUserEditedDays, setEpcUserEditedDays] = useState(false);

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
                setSymbolList({
                    indices: res.indices?.length ? res.indices : QUICK_SYMBOLS,
                    mcx: res.mcx?.length ? res.mcx : MCX_SYMBOLS,
                    stocks: res.stocks || [],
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
        setEpcUserEditedSpot(false);
        setEpcUserEditedDays(false);
        navigate(`/expected-move/${upper.toLowerCase()}`, { replace: true });
    };

    const handleExpiryChange = (nextExp) => {
        setExpiry(nextExp);
        setSelectedStrike(null);
        setEpcUserEditedSpot(false);
        setEpcUserEditedDays(false);
    };

    const handleSelectContract = (strikeVal, optRight) => {
        setSelectedStrike(strikeVal);
        setSelectedRight(optRight);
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
    const atmIv = epmData?.atmIv ?? 14;
    const vix = epmData?.vix ?? null;

    const defaultDaysForHorizon = useMemo(() => {
        if (horizon === "1h") return 0.25;
        if (horizon === "1d") return 1;
        return Number((remTime?.effectiveHorizonDays || remTime?.calendarDaysLeft || 1).toFixed(2));
    }, [horizon, remTime?.effectiveHorizonDays, remTime?.calendarDaysLeft]);

    const oneSigmaMovePts = useMemo(
        () => estimateOneSigmaSpotMove({ spotPrice: spotPrice || 25000, atmIvPct: atmIv || 14, days: epcDaysElapsed || 1 }),
        [spotPrice, atmIv, epcDaysElapsed]
    );

    useEffect(() => {
        if (!epcUserEditedDays && remTime) {
            setEpcDaysElapsed(defaultDaysForHorizon);
        }
    }, [defaultDaysForHorizon, epcUserEditedDays, remTime]);

    useEffect(() => {
        if (!epcUserEditedSpot && spotPrice) {
            const est = estimateOneSigmaSpotMove({
                spotPrice,
                atmIvPct: atmIv || 14,
                days: defaultDaysForHorizon,
            });
            setEpcSpotMove(est);
        }
    }, [spotPrice, atmIv, defaultDaysForHorizon, epcUserEditedSpot]);

    const getRowGreekEpc = useCallback(
        (side) =>
            computeGreekEpc({
                ltp: side?.ltp ?? 0,
                delta: side?.delta ?? 0,
                gamma: side?.gamma ?? 0,
                theta: side?.theta ?? 0,
                vega: side?.vega ?? 0,
                deltaSpot: epcSpotMove,
                daysElapsed: epcDaysElapsed,
                deltaIvPct: epcDeltaIv,
            }),
        [epcSpotMove, epcDaysElapsed, epcDeltaIv]
    );

    const activeEpc = useMemo(() => (contract ? getRowGreekEpc(contract) : null), [contract, getRowGreekEpc]);
    const activeEpcOpposite = useMemo(
        () =>
            contract
                ? computeGreekEpc({
                      ltp: contract.ltp ?? 0,
                      delta: contract.delta ?? 0,
                      gamma: contract.gamma ?? 0,
                      theta: contract.theta ?? 0,
                      vega: contract.vega ?? 0,
                      deltaSpot: -epcSpotMove,
                      daysElapsed: epcDaysElapsed,
                      deltaIvPct: epcDeltaIv,
                  })
                : null,
        [contract, epcSpotMove, epcDaysElapsed, epcDeltaIv]
    );

    const sortedStrikes = useMemo(() => {
        const list = [...(epmData?.strikes || [])];
        const dir = sortState.dir === "asc" ? 1 : -1;
        list.sort((a, b) => {
            const getVal = (row) => {
                switch (sortState.key) {
                    case "ce_ltp":
                        return row.ce?.ltp ?? -Infinity;
                    case "ce_sigma":
                        return row.ce?.vol?.sigmaDaily ?? -Infinity;
                    case "ce_epm":
                        return (calibrated ? row.ce?.epm?.calibratedEpm : row.ce?.epm?.rawEpm) ?? -Infinity;
                    case "ce_epc":
                        return getRowGreekEpc(row.ce).epc;
                    case "pe_ltp":
                        return row.pe?.ltp ?? -Infinity;
                    case "pe_sigma":
                        return row.pe?.vol?.sigmaDaily ?? -Infinity;
                    case "pe_epm":
                        return (calibrated ? row.pe?.epm?.calibratedEpm : row.pe?.epm?.rawEpm) ?? -Infinity;
                    case "pe_epc":
                        return getRowGreekEpc(row.pe).epc;
                    default:
                        return row.strike ?? 0;
                }
            };
            return (getVal(a) - getVal(b)) * dir;
        });
        return list;
    }, [epmData?.strikes, sortState, calibrated, getRowGreekEpc]);

    const otherIndices = useMemo(() => {
        const quickSet = new Set(QUICK_SYMBOLS);
        return (symbolList.indices || []).filter((s) => !quickSet.has(s));
    }, [symbolList.indices]);
    const mcxSymbols = useMemo(
        () => (symbolList.mcx?.length ? symbolList.mcx : MCX_SYMBOLS),
        [symbolList.mcx]
    );
    const stockSymbols = useMemo(() => symbolList.stocks || [], [symbolList.stocks]);
    const hasDropdownSymbols = otherIndices.length > 0 || mcxSymbols.length > 0 || stockSymbols.length > 0;

    // Active range metrics for selected contract
    const activeLtp = contract?.ltp ?? 0;
    const activeEpm = contract ? (calibrated ? contract.epm.calibratedEpm : contract.epm.rawEpm) : 0;
    const rawEpm = contract?.epm?.rawEpm ?? 0;
    const activeUpper = contract ? (calibrated ? contract.epm.upperBand : contract.epm.rawUpperBand) : 0;
    const activeLower = contract ? (calibrated ? contract.epm.lowerBand : contract.epm.rawLowerBand) : 0;
    const epmPct = activeLtp > 0 ? (activeEpm / activeLtp) * 100 : 0;
    const sqrtTime = Math.sqrt(Math.max(0, remTime?.effectiveHorizonDays || 0));

    return (
        <div className="min-h-screen bg-page text-fg transition-colors duration-200">
            <div className="max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-6 flex flex-col gap-4">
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
                                    <span>
                                        Spot <strong className="text-fg font-semibold">{spotPrice ? formatPrice(spotPrice) : "—"}</strong>
                                    </span>
                                    {atmStrike ? (
                                        <span>
                                            ATM <strong className="text-fg font-semibold">{atmStrike}</strong>
                                        </span>
                                    ) : null}
                                    {vix ? (
                                        <span>
                                            VIX <strong className="text-fg font-semibold">{Number(vix).toFixed(2)}</strong>
                                        </span>
                                    ) : null}
                                    {remTime ? (
                                        <span className="inline-flex items-center gap-1 text-fg-muted">
                                            <FiClock className="w-3 h-3" />
                                            {remTime.remainingTradingHours.toFixed(1)}h ({remTime.remainingTradingDays.toFixed(2)}d) left
                                        </span>
                                    ) : null}
                                </div>
                            </div>
                        </div>

                        {/* Symbol Pills + Refresh */}
                        <div className="flex flex-wrap items-center gap-1.5">
                            {QUICK_SYMBOLS.map((sym) => {
                                const isActive = symbol === sym;
                                return (
                                    <button
                                        key={sym}
                                        type="button"
                                        onClick={() => handleSymbolChange(sym)}
                                        aria-pressed={isActive}
                                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                                            isActive
                                                ? "bg-sky-600 text-white shadow-sm"
                                                : "bg-surface-muted text-fg-muted hover:text-fg hover:bg-surface-raised border border-line"
                                        }`}
                                    >
                                        {sym}
                                    </button>
                                );
                            })}

                            {hasDropdownSymbols && (
                                <ThemeSelect
                                    aria-label="Select MCX, index, or equity symbol"
                                    value={QUICK_SYMBOLS.includes(symbol) ? "" : symbol}
                                    onChange={(e) => e.target.value && handleSymbolChange(e.target.value)}
                                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-surface-muted border border-line text-fg max-w-[160px]"
                                >
                                    <option value="">MCX / F&O...</option>
                                    {mcxSymbols.length > 0 && (
                                        <optgroup label="MCX Commodities">
                                            {mcxSymbols.map((s) => (
                                                <option key={s} value={s}>
                                                    {s} (MCX)
                                                </option>
                                            ))}
                                        </optgroup>
                                    )}
                                    {otherIndices.length > 0 && (
                                        <optgroup label="Indices">
                                            {otherIndices.map((s) => (
                                                <option key={s} value={s}>
                                                    {s}
                                                </option>
                                            ))}
                                        </optgroup>
                                    )}
                                    {stockSymbols.length > 0 && (
                                        <optgroup label="F&O Stocks">
                                            {stockSymbols.map((s) => (
                                                <option key={s} value={s}>
                                                    {s}
                                                </option>
                                            ))}
                                        </optgroup>
                                    )}
                                </ThemeSelect>
                            )}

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

                    {/* Second Toolbar Row: Expiry, Contract Focus, Horizon, Calibration Toggle */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-line">
                        <div className="flex flex-wrap items-center gap-2">
                            {/* Expiry Dropdown */}
                            <div className="inline-flex items-center gap-1.5 text-xs text-fg-muted">
                                <span className="font-medium">Expiry</span>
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
                            </div>

                            {/* Quick Strike Selector */}
                            <div className="inline-flex items-center gap-1.5 text-xs text-fg-muted">
                                <span className="font-medium">Strike</span>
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
                            </div>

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
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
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
                        </div>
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

                {/* Main Analytical Workspace: 5m Candle+Band Chart (Left) + EPM Telemetry Card (Right) */}
                {loading && !epmData ? (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                        <div className="lg:col-span-8 h-[420px] rounded-xl bg-surface border border-line animate-pulse" />
                        <div className="lg:col-span-4 h-[420px] rounded-xl bg-surface border border-line animate-pulse" />
                    </div>
                ) : (
                    <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                        {/* Left 8 Columns: 5-Minute Candlestick & Symmetric Band Chart */}
                        <div className="lg:col-span-8 rounded-xl bg-surface border border-line p-3.5 sm:p-4 flex flex-col gap-3 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <h2 className="text-sm sm:text-base font-bold text-fg flex flex-wrap items-center gap-2">
                                        <span>
                                            {symbol} {contract?.strike ?? ""} {contract?.right ?? ""} — 5m Premium & EPM Bands
                                        </span>
                                        {contract && (
                                            <span className="px-2 py-0.5 rounded-md text-micro font-semibold bg-surface-muted border border-line text-fg-muted">
                                                {contract.moneynessBucket} · {contract.dteBucket}
                                            </span>
                                        )}
                                    </h2>
                                    <p className="text-xs text-fg-muted mt-0.5">
                                        5-minute OHLC premium candles with rolling symmetric{" "}
                                        <span className="font-mono tabular-nums text-up">LTP + EPM</span> and{" "}
                                        <span className="font-mono tabular-nums text-down">LTP − EPM</span> bands
                                    </p>
                                </div>

                                {contract && (
                                    <div className="flex items-center gap-2 text-micro font-mono tabular-nums">
                                        <span className="px-2 py-1 rounded-md bg-surface-muted border border-line text-fg-muted">
                                            {contract.candleCount} bars · {sourceBadgeLabel(contract.dataSource)}
                                        </span>
                                    </div>
                                )}
                            </div>

                            <EpmCandleBandChart
                                candles={contract?.candles || []}
                                currentLtp={activeLtp}
                                upperBand={activeUpper}
                                lowerBand={activeLower}
                                calibrated={calibrated}
                                contractLabel={contract ? `${symbol} ${contract.strike} ${contract.right}` : ""}
                                height={355}
                            />
                        </div>

                        {/* Right 4 Columns: EPM Telemetry, Symmetric Range & Formula Readout */}
                        <div className="lg:col-span-4 rounded-xl bg-surface border border-line p-3.5 sm:p-4 flex flex-col justify-between gap-3.5">
                            {contract ? (
                                <>
                                    {/* Top Contract Summary */}
                                    <div className="flex items-start justify-between gap-2 pb-3 border-b border-line">
                                        <div>
                                            <div className="text-label font-semibold uppercase tracking-wider text-fg-muted">
                                                Symmetric Expected Range
                                            </div>
                                            <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-fg mt-0.5">
                                                ± {formatRupees(activeEpm)}
                                            </div>
                                            <div className="text-xs text-fg-muted font-mono tabular-nums mt-0.5">
                                                ±{epmPct.toFixed(1)}% of LTP ({formatRupees(activeLtp)})
                                            </div>
                                        </div>
                                        <div className="text-right">
                                            <span
                                                className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-bold ${
                                                    contract.right === "CE" ? "bg-up/15 text-up" : "bg-down/15 text-down"
                                                }`}
                                            >
                                                {contract.strike} {contract.right}
                                            </span>
                                            {contract.iv != null && (
                                                <div className="text-label text-fg-muted font-mono tabular-nums mt-1">
                                                    Chain IV {Number(contract.iv).toFixed(1)}%
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* Symmetric Band Visual Box */}
                                    <div className="rounded-lg bg-surface-muted/60 border border-line p-3 flex flex-col gap-2.5">
                                        <div className="grid grid-cols-3 gap-2 text-center font-mono tabular-nums">
                                            <div className="rounded-md bg-down/10 border border-down/20 px-2 py-1.5">
                                                <div className="text-micro text-down font-semibold flex items-center justify-center gap-0.5">
                                                    <FiTrendingDown className="w-3 h-3" />
                                                    LTP − EPM
                                                </div>
                                                <div className="text-sm font-bold text-down mt-0.5">
                                                    {formatRupees(activeLower)}
                                                </div>
                                            </div>

                                            <div className="rounded-md bg-surface border border-line px-2 py-1.5">
                                                <div className="text-micro text-fg-muted font-semibold">Current LTP</div>
                                                <div className="text-sm font-bold text-fg mt-0.5">
                                                    {formatRupees(activeLtp)}
                                                </div>
                                            </div>

                                            <div className="rounded-md bg-up/10 border border-up/20 px-2 py-1.5">
                                                <div className="text-micro text-up font-semibold flex items-center justify-center gap-0.5">
                                                    <FiTrendingUp className="w-3 h-3" />
                                                    LTP + EPM
                                                </div>
                                                <div className="text-sm font-bold text-up mt-0.5">
                                                    {formatRupees(activeUpper)}
                                                </div>
                                            </div>
                                        </div>

                                        {/* Centered Range Bar */}
                                        <div className="relative h-2 rounded-full bg-surface border border-line overflow-hidden">
                                            <div className="absolute inset-y-0 left-1/2 w-0.5 bg-sky-500 -translate-x-1/2" />
                                            <div className="h-full w-full bg-gradient-to-r from-down/40 via-sky-500/30 to-up/40" />
                                        </div>
                                    </div>

                                    {/* Realized Volatility Breakdown */}
                                    <div className="grid grid-cols-2 gap-2 text-xs">
                                        <div className="rounded-lg bg-surface-muted/40 border border-line p-2.5">
                                            <div className="text-micro uppercase tracking-wider text-fg-muted">
                                                Realized <span className="normal-case">σ</span> (1D / 5m)
                                            </div>
                                            <div className="font-mono tabular-nums font-bold text-sm text-fg mt-0.5">
                                                {formatPct(contract.vol.sigmaDaily, 2)}{" "}
                                                <span className="text-label font-normal text-fg-muted">
                                                    / {formatPct(contract.vol.sigma5m, 2)}
                                                </span>
                                            </div>
                                            <div className="text-micro text-fg-muted font-mono tabular-nums mt-0.5">
                                                Intra {formatPct(contract.vol.sigmaIntradayDaily)} · Hist {formatPct(contract.vol.sigmaHistoricalDaily)}
                                            </div>
                                        </div>

                                        <div className="rounded-lg bg-surface-muted/40 border border-line p-2.5">
                                            <div className="text-micro uppercase tracking-wider text-fg-muted">
                                                Remaining Time Fraction
                                            </div>
                                            <div className="font-mono tabular-nums font-bold text-sm text-fg mt-0.5">
                                                {remTime ? `${remTime.effectiveHorizonDays.toFixed(2)}d` : "—"}
                                                <span className="text-label font-normal text-fg-muted">
                                                    {" "}
                                                    (√t {sqrtTime.toFixed(2)})
                                                </span>
                                            </div>
                                            <div className="text-micro text-fg-muted font-mono tabular-nums mt-0.5">
                                                {remTime?.remainingTradingHours.toFixed(1)} trading hrs left
                                            </div>
                                        </div>
                                    </div>

                                    {/* Formula Substitution Card */}
                                    <div className="rounded-lg bg-surface-muted/40 border border-line p-2.5 text-xs">
                                        <div className="text-micro font-semibold uppercase tracking-wider text-fg-muted">
                                            EPM = LTP × <span className="normal-case">σ_realized</span> × √(<span className="normal-case">t_rem</span>)
                                        </div>
                                        <div className="font-mono tabular-nums text-label text-fg mt-1 leading-relaxed break-words">
                                            {formatPrice(activeLtp)} × {contract.vol.sigmaDaily.toFixed(4)} × √
                                            {remTime?.effectiveHorizonDays.toFixed(3)} ={" "}
                                            <strong className="text-fg">{formatRupees(rawEpm)}</strong>
                                            {calibrated && contract.epm.calibrationFactor !== 1 && (
                                                <span className="text-sky-600 dark:text-sky-400">
                                                    {" "}
                                                    × {contract.epm.calibrationFactor.toFixed(3)}x = {formatRupees(activeEpm)}
                                                </span>
                                            )}
                                        </div>
                                    </div>

                                    {/* Bucket Calibration Accuracy */}
                                    <div className="rounded-lg border border-line p-2.5 flex items-center justify-between gap-2 text-xs">
                                        <div>
                                            <div className="text-micro uppercase tracking-wider text-fg-muted">
                                                Bucket Backtest ({contract.moneynessBucket} · {contract.dteBucket})
                                            </div>
                                            <div className="font-mono tabular-nums text-fg mt-0.5">
                                                Raw{" "}
                                                <strong>
                                                    {contract.epm.bucketRawHitRate != null
                                                        ? `${contract.epm.bucketRawHitRate}%`
                                                        : "—"}
                                                </strong>{" "}
                                                → Cal{" "}
                                                <strong className="text-up">
                                                    {contract.epm.bucketCalibratedHitRate != null
                                                        ? `${contract.epm.bucketCalibratedHitRate}%`
                                                        : "—"}
                                                </strong>
                                            </div>
                                        </div>
                                        <div className="text-right font-mono tabular-nums">
                                            <div className="text-micro text-fg-muted">Factor</div>
                                            <div className="text-sm font-bold text-sky-600 dark:text-sky-400">
                                                {contract.epm.calibrationFactor.toFixed(3)}x
                                            </div>
                                        </div>
                                    </div>
                                </>
                            ) : (
                                <div className="text-xs text-fg-muted py-12 text-center">
                                    Select a strike below to inspect EPM range telemetry.
                                </div>
                            )}
                        </div>
                    </section>
                )}

                {/* Interactive Greek Taylor-Expansion EPC (Expected Price Change) Calculator */}
                {contract && activeEpc && (
                    <section className="rounded-xl bg-surface border border-line p-3.5 sm:p-4 flex flex-col gap-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-line">
                            <div>
                                <h2 className="text-sm sm:text-base font-bold text-fg flex flex-wrap items-center gap-2">
                                    <span>EPC Greek Taylor Calculator</span>
                                    <span className="px-2 py-0.5 rounded-md text-micro font-mono tabular-nums font-semibold bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
                                        {contract.strike} {contract.right} · LTP ₹{formatPrice(activeLtp)}
                                    </span>
                                </h2>
                                <p className="text-xs text-fg-muted font-mono tabular-nums mt-0.5">
                                    EPC = (Δ × ΔS) + (0.5 × Γ × ΔS²) − (|Θ| × days) + (Vega × ΔIV)
                                </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-xs">
                                <div className="rounded-lg bg-surface-muted border border-line px-3 py-1.5 text-right">
                                    <div className="text-micro text-fg-muted">Projected EPC ({epcSpotMove >= 0 ? "+" : ""}{epcSpotMove} pts)</div>
                                    <div className={`text-sm font-bold ${activeEpc.epc >= 0 ? "text-up" : "text-down"}`}>
                                        {activeEpc.epc >= 0 ? "+" : "−"}₹{formatPrice(Math.abs(activeEpc.epc))} → ₹{formatPrice(activeEpc.projectedLtp)}{" "}
                                        <span className="text-label font-normal">
                                            ({activeEpc.epcPct >= 0 ? "+" : ""}{activeEpc.epcPct.toFixed(1)}%)
                                        </span>
                                    </div>
                                </div>

                                {activeEpcOpposite && (
                                    <div className="rounded-lg bg-surface-muted/60 border border-line px-3 py-1.5 text-right hidden sm:block">
                                        <div className="text-micro text-fg-muted">Opposite ({-epcSpotMove >= 0 ? "+" : ""}{-epcSpotMove} pts)</div>
                                        <div className={`text-sm font-bold ${activeEpcOpposite.epc >= 0 ? "text-up" : "text-down"}`}>
                                            {activeEpcOpposite.epc >= 0 ? "+" : "−"}₹{formatPrice(Math.abs(activeEpcOpposite.epc))} → ₹{formatPrice(activeEpcOpposite.projectedLtp)}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Interactive Scenario Controls: dS, days_elapsed, dIV */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            {/* ΔS Control */}
                            <div className="rounded-lg bg-surface-muted/50 border border-line p-2.5 flex flex-col gap-2">
                                <div className="flex items-center justify-between text-xs">
                                    <label htmlFor="epc-spot-move" className="font-semibold text-fg">
                                        Spot Move (ΔS pts)
                                    </label>
                                    <input
                                        id="epc-spot-move"
                                        type="number"
                                        step={25}
                                        value={epcSpotMove}
                                        onChange={(e) => {
                                            setEpcUserEditedSpot(true);
                                            setEpcSpotMove(Number(e.target.value) || 0);
                                        }}
                                        className="w-24 px-2 py-1 rounded-md text-right font-mono tabular-nums text-xs font-semibold bg-surface border border-line text-fg"
                                    />
                                </div>
                                <div className="flex flex-wrap gap-1 font-mono tabular-nums">
                                    {[
                                        { label: "−2σ", val: -2 * oneSigmaMovePts },
                                        { label: "−1σ", val: -oneSigmaMovePts },
                                        { label: "+1σ", val: oneSigmaMovePts },
                                        { label: "+2σ", val: 2 * oneSigmaMovePts },
                                    ].map((p) => (
                                        <button
                                            key={p.label}
                                            type="button"
                                            onClick={() => {
                                                setEpcUserEditedSpot(true);
                                                setEpcSpotMove(p.val);
                                            }}
                                            className={`flex-1 px-2 py-1 rounded text-micro font-semibold border cursor-pointer transition-colors ${
                                                epcSpotMove === p.val
                                                    ? "bg-sky-600 text-white border-sky-600"
                                                    : "bg-surface text-fg-muted border-line hover:text-fg"
                                            }`}
                                        >
                                            {p.label} ({p.val > 0 ? "+" : ""}{p.val})
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* days_elapsed Control */}
                            <div className="rounded-lg bg-surface-muted/50 border border-line p-2.5 flex flex-col gap-2">
                                <div className="flex items-center justify-between text-xs">
                                    <label htmlFor="epc-days-elapsed" className="font-semibold text-fg">
                                        Days Elapsed
                                    </label>
                                    <input
                                        id="epc-days-elapsed"
                                        type="number"
                                        min={0}
                                        max={Math.max(30, remTime?.calendarDaysLeft || 30)}
                                        step={0.25}
                                        value={epcDaysElapsed}
                                        onChange={(e) => {
                                            setEpcUserEditedDays(true);
                                            setEpcDaysElapsed(Math.max(0, Number(e.target.value) || 0));
                                        }}
                                        className="w-24 px-2 py-1 rounded-md text-right font-mono tabular-nums text-xs font-semibold bg-surface border border-line text-fg"
                                    />
                                </div>
                                <div className="flex flex-wrap gap-1 font-mono tabular-nums">
                                    {[
                                        { label: "0d", val: 0 },
                                        { label: "0.25d", val: 0.25 },
                                        { label: "1d", val: 1 },
                                        { label: `Exp (${defaultDaysForHorizon}d)`, val: defaultDaysForHorizon },
                                    ].map((p) => (
                                        <button
                                            key={p.label}
                                            type="button"
                                            onClick={() => {
                                                setEpcUserEditedDays(true);
                                                setEpcDaysElapsed(p.val);
                                            }}
                                            className={`flex-1 px-2 py-1 rounded text-micro font-semibold border cursor-pointer transition-colors whitespace-nowrap ${
                                                Number(epcDaysElapsed) === Number(p.val)
                                                    ? "bg-sky-600 text-white border-sky-600"
                                                    : "bg-surface text-fg-muted border-line hover:text-fg"
                                            }`}
                                        >
                                            {p.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* ΔIV Expected Control */}
                            <div className="rounded-lg bg-surface-muted/50 border border-line p-2.5 flex flex-col gap-2">
                                <div className="flex items-center justify-between text-xs">
                                    <label htmlFor="epc-delta-iv" className="font-semibold text-fg">
                                        Expected ΔIV (%)
                                    </label>
                                    <input
                                        id="epc-delta-iv"
                                        type="number"
                                        step={0.5}
                                        min={-25}
                                        max={50}
                                        value={epcDeltaIv}
                                        onChange={(e) => setEpcDeltaIv(Number(e.target.value) || 0)}
                                        className="w-24 px-2 py-1 rounded-md text-right font-mono tabular-nums text-xs font-semibold bg-surface border border-line text-fg"
                                    />
                                </div>
                                <div className="flex flex-wrap gap-1 font-mono tabular-nums">
                                    {[
                                        { label: "−2%", val: -2 },
                                        { label: "0%", val: 0 },
                                        { label: "+2%", val: 2 },
                                        { label: "+5%", val: 5 },
                                    ].map((p) => (
                                        <button
                                            key={p.label}
                                            type="button"
                                            onClick={() => setEpcDeltaIv(p.val)}
                                            className={`flex-1 px-2 py-1 rounded text-micro font-semibold border cursor-pointer transition-colors ${
                                                epcDeltaIv === p.val
                                                    ? "bg-sky-600 text-white border-sky-600"
                                                    : "bg-surface text-fg-muted border-line hover:text-fg"
                                            }`}
                                        >
                                            {p.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>

                        {/* 4-Term Greek Contribution Tiles */}
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 font-mono tabular-nums text-xs">
                            <div className="rounded-lg bg-surface-muted/40 border border-line p-2.5">
                                <div className="text-micro text-fg-muted font-sans font-semibold">1. Delta × ΔS</div>
                                <div className={`text-sm font-bold mt-0.5 ${activeEpc.deltaTerm >= 0 ? "text-up" : "text-down"}`}>
                                    {activeEpc.deltaTerm >= 0 ? "+" : "−"}₹{formatPrice(Math.abs(activeEpc.deltaTerm))}
                                </div>
                                <div className="text-micro text-fg-muted mt-0.5">
                                    {(contract.delta ?? 0).toFixed(3)} × {epcSpotMove >= 0 ? "+" : ""}{epcSpotMove}
                                </div>
                            </div>

                            <div className="rounded-lg bg-surface-muted/40 border border-line p-2.5">
                                <div className="text-micro text-fg-muted font-sans font-semibold">2. 0.5 × Gamma × ΔS²</div>
                                <div className="text-sm font-bold text-up mt-0.5">
                                    +₹{formatPrice(Math.abs(activeEpc.gammaTerm))}
                                </div>
                                <div className="text-micro text-fg-muted mt-0.5">
                                    0.5 × {(contract.gamma ?? 0).toFixed(5)} × {epcSpotMove}²
                                </div>
                            </div>

                            <div className="rounded-lg bg-surface-muted/40 border border-line p-2.5">
                                <div className="text-micro text-fg-muted font-sans font-semibold">3. −(|Theta| × days)</div>
                                <div className="text-sm font-bold text-down mt-0.5">
                                    −₹{formatPrice(Math.abs(activeEpc.thetaTerm))}
                                </div>
                                <div className="text-micro text-fg-muted mt-0.5">
                                    −({Math.abs(contract.theta ?? 0).toFixed(2)} × {epcDaysElapsed}d)
                                </div>
                            </div>

                            <div className="rounded-lg bg-surface-muted/40 border border-line p-2.5">
                                <div className="text-micro text-fg-muted font-sans font-semibold">4. Vega × ΔIV</div>
                                <div className={`text-sm font-bold mt-0.5 ${activeEpc.vegaTerm >= 0 ? "text-up" : "text-down"}`}>
                                    {activeEpc.vegaTerm >= 0 ? "+" : "−"}₹{formatPrice(Math.abs(activeEpc.vegaTerm))}
                                </div>
                                <div className="text-micro text-fg-muted mt-0.5">
                                    {(contract.vega ?? 0).toFixed(2)} × {epcDeltaIv >= 0 ? "+" : ""}{epcDeltaIv}%
                                </div>
                            </div>
                        </div>
                    </section>
                )}

                {/* Per-Strike Realized EPM Table (Desktop) + Touch Cards (Mobile) */}
                <section className="rounded-xl bg-surface border border-line overflow-hidden">
                    <div className="px-3.5 sm:px-4 py-3 border-b border-line flex flex-wrap items-center justify-between gap-2.5">
                        <div>
                            <h2 className="text-sm sm:text-base font-bold text-fg">
                                Strike-by-Strike Realized EPM & Symmetric Bands
                            </h2>
                            <p className="text-xs text-fg-muted mt-0.5">
                                Click any Call (CE) or Put (PE) row cell to load its 5-minute candles and EPM bands above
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
                        aria-label="Per-strike realized EPM breakdown"
                        tabIndex={0}
                    >
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="bg-surface-muted/60 border-b border-line">
                                    {(sideFilter === "BOTH" || sideFilter === "CE") && (
                                        <>
                                            <SortableHeader label="CE LTP" sortKey="ce_ltp" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="CE σ(1D)" sortKey="ce_sigma" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="CE ±EPM" sortKey="ce_epm" currentSort={sortState} onSort={handleSort} />
                                            <th scope="col" className="px-2.5 py-2.5 text-right text-label font-semibold uppercase tracking-wider text-fg-muted whitespace-nowrap">
                                                CE Band [Low – High]
                                            </th>
                                            <SortableHeader label="CE EPC (ΔS)" sortKey="ce_epc" currentSort={sortState} onSort={handleSort} />
                                        </>
                                    )}
                                    <SortableHeader label="Strike" sortKey="strike" currentSort={sortState} onSort={handleSort} align="center" />
                                    {(sideFilter === "BOTH" || sideFilter === "PE") && (
                                        <>
                                            <SortableHeader label="PE LTP" sortKey="pe_ltp" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="PE σ(1D)" sortKey="pe_sigma" currentSort={sortState} onSort={handleSort} />
                                            <SortableHeader label="PE ±EPM" sortKey="pe_epm" currentSort={sortState} onSort={handleSort} />
                                            <th scope="col" className="px-2.5 py-2.5 text-right text-label font-semibold uppercase tracking-wider text-fg-muted whitespace-nowrap">
                                                PE Band [Low – High]
                                            </th>
                                            <SortableHeader label="PE EPC (ΔS)" sortKey="pe_epc" currentSort={sortState} onSort={handleSort} />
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
                                    const ceLow = calibrated ? row.ce.epm.lowerBand : row.ce.epm.rawLowerBand;
                                    const ceHigh = calibrated ? row.ce.epm.upperBand : row.ce.epm.rawUpperBand;
                                    const peLow = calibrated ? row.pe.epm.lowerBand : row.pe.epm.rawLowerBand;
                                    const peHigh = calibrated ? row.pe.epm.upperBand : row.pe.epm.rawUpperBand;
                                    const ceEpc = getRowGreekEpc(row.ce);
                                    const peEpc = getRowGreekEpc(row.pe);

                                    return (
                                        <tr
                                            key={row.strike}
                                            className={`transition-colors ${
                                                row.isAtm ? "bg-sky-500/[0.04]" : "hover:bg-surface-muted/40"
                                            }`}
                                        >
                                            {(sideFilter === "BOTH" || sideFilter === "CE") && (
                                                <>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "CE")}
                                                        className={`px-2.5 py-2.5 text-right cursor-pointer font-semibold ${
                                                            ceSelected ? "bg-up/15 text-up" : "text-fg hover:text-up"
                                                        }`}
                                                    >
                                                        {row.ce.ltp ? formatPrice(row.ce.ltp) : "—"}
                                                    </td>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "CE")}
                                                        className={`px-2.5 py-2.5 text-right cursor-pointer ${
                                                            ceSelected ? "bg-up/15 text-fg" : "text-fg-muted"
                                                        }`}
                                                    >
                                                        {formatPct(row.ce.vol.sigmaDaily, 1)}
                                                    </td>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "CE")}
                                                        className={`px-2.5 py-2.5 text-right cursor-pointer font-semibold ${
                                                            ceSelected ? "bg-up/15 text-up" : "text-up"
                                                        }`}
                                                    >
                                                        ±{formatPrice(ceEpm)}
                                                    </td>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "CE")}
                                                        className={`px-2.5 py-2.5 text-right cursor-pointer whitespace-nowrap ${
                                                            ceSelected ? "bg-up/15 text-fg font-semibold" : "text-fg-muted"
                                                        }`}
                                                    >
                                                        {formatPrice(ceLow)} – {formatPrice(ceHigh)}
                                                    </td>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "CE")}
                                                        className={`px-2.5 py-2.5 text-right cursor-pointer whitespace-nowrap font-semibold ${
                                                            ceSelected ? "bg-up/15" : ""
                                                        } ${ceEpc.epc >= 0 ? "text-up" : "text-down"}`}
                                                    >
                                                        {ceEpc.epc >= 0 ? "+" : "−"}{formatPrice(Math.abs(ceEpc.epc))}
                                                    </td>
                                                </>
                                            )}

                                            <td className="px-3 py-2.5 text-center font-bold bg-surface-muted/50 border-x border-line text-fg whitespace-nowrap">
                                                <span>{row.strike}</span>
                                                {row.isAtm && (
                                                    <span className="ml-1.5 px-1.5 py-0.5 rounded text-micro font-semibold bg-sky-500/15 text-sky-600 dark:text-sky-400">
                                                        ATM
                                                    </span>
                                                )}
                                            </td>

                                            {(sideFilter === "BOTH" || sideFilter === "PE") && (
                                                <>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "PE")}
                                                        className={`px-2.5 py-2.5 text-right cursor-pointer font-semibold ${
                                                            peSelected ? "bg-down/15 text-down" : "text-fg hover:text-down"
                                                        }`}
                                                    >
                                                        {row.pe.ltp ? formatPrice(row.pe.ltp) : "—"}
                                                    </td>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "PE")}
                                                        className={`px-2.5 py-2.5 text-right cursor-pointer ${
                                                            peSelected ? "bg-down/15 text-fg" : "text-fg-muted"
                                                        }`}
                                                    >
                                                        {formatPct(row.pe.vol.sigmaDaily, 1)}
                                                    </td>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "PE")}
                                                        className={`px-2.5 py-2.5 text-right cursor-pointer font-semibold ${
                                                            peSelected ? "bg-down/15 text-down" : "text-down"
                                                        }`}
                                                    >
                                                        ±{formatPrice(peEpm)}
                                                    </td>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "PE")}
                                                        className={`px-2.5 py-2.5 text-right cursor-pointer whitespace-nowrap ${
                                                            peSelected ? "bg-down/15 text-fg font-semibold" : "text-fg-muted"
                                                        }`}
                                                    >
                                                        {formatPrice(peLow)} – {formatPrice(peHigh)}
                                                    </td>
                                                    <td
                                                        onClick={() => handleSelectContract(row.strike, "PE")}
                                                        className={`px-2.5 py-2.5 text-right cursor-pointer whitespace-nowrap font-semibold ${
                                                            peSelected ? "bg-down/15" : ""
                                                        } ${peEpc.epc >= 0 ? "text-up" : "text-down"}`}
                                                    >
                                                        {peEpc.epc >= 0 ? "+" : "−"}{formatPrice(Math.abs(peEpc.epc))}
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
                            const ceLow = calibrated ? row.ce.epm.lowerBand : row.ce.epm.rawLowerBand;
                            const ceHigh = calibrated ? row.ce.epm.upperBand : row.ce.epm.rawUpperBand;
                            const peLow = calibrated ? row.pe.epm.lowerBand : row.pe.epm.rawLowerBand;
                            const peHigh = calibrated ? row.pe.epm.upperBand : row.pe.epm.rawUpperBand;
                            const ceSelected = contract?.strike === row.strike && contract?.right === "CE";
                            const peSelected = contract?.strike === row.strike && contract?.right === "PE";
                            const ceEpc = getRowGreekEpc(row.ce);
                            const peEpc = getRowGreekEpc(row.pe);

                            return (
                                <div key={row.strike} className={`p-3 flex flex-col gap-2 ${row.isAtm ? "bg-sky-500/[0.04]" : ""}`}>
                                    <div className="flex items-center justify-between">
                                        <div className="font-mono tabular-nums font-bold text-sm text-fg">
                                            Strike {row.strike}
                                            {row.isAtm && (
                                                <span className="ml-2 px-1.5 py-0.5 rounded text-micro font-semibold bg-sky-500/15 text-sky-600 dark:text-sky-400">
                                                    ATM
                                                </span>
                                            )}
                                        </div>
                                        <span className="text-micro font-mono tabular-nums text-fg-muted">
                                            Tap CE / PE to chart
                                        </span>
                                    </div>

                                    <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-xs">
                                        {(sideFilter === "BOTH" || sideFilter === "CE") && (
                                            <button
                                                type="button"
                                                onClick={() => handleSelectContract(row.strike, "CE")}
                                                className={`text-left rounded-lg p-2.5 border transition-colors cursor-pointer ${
                                                    ceSelected
                                                        ? "bg-up/15 border-up/40"
                                                        : "bg-surface-muted/40 border-line"
                                                }`}
                                            >
                                                <div className="flex items-center justify-between">
                                                    <span className="font-bold text-up">CE</span>
                                                    <span className="text-fg font-semibold">₹{formatPrice(row.ce.ltp)}</span>
                                                </div>
                                                <div className="text-label text-up font-semibold mt-1">
                                                    ±₹{formatPrice(ceEpm)} ({formatPct(row.ce.vol.sigmaDaily, 0)})
                                                </div>
                                                <div className="text-micro text-fg-muted mt-0.5">
                                                    {formatPrice(ceLow)} – {formatPrice(ceHigh)}
                                                </div>
                                                <div className={`text-micro font-semibold mt-1 ${ceEpc.epc >= 0 ? "text-up" : "text-down"}`}>
                                                    EPC {ceEpc.epc >= 0 ? "+" : "−"}₹{formatPrice(Math.abs(ceEpc.epc))}
                                                </div>
                                            </button>
                                        )}

                                        {(sideFilter === "BOTH" || sideFilter === "PE") && (
                                            <button
                                                type="button"
                                                onClick={() => handleSelectContract(row.strike, "PE")}
                                                className={`text-left rounded-lg p-2.5 border transition-colors cursor-pointer ${
                                                    peSelected
                                                        ? "bg-down/15 border-down/40"
                                                        : "bg-surface-muted/40 border-line"
                                                }`}
                                            >
                                                <div className="flex items-center justify-between">
                                                    <span className="font-bold text-down">PE</span>
                                                    <span className="text-fg font-semibold">₹{formatPrice(row.pe.ltp)}</span>
                                                </div>
                                                <div className="text-label text-down font-semibold mt-1">
                                                    ±₹{formatPrice(peEpm)} ({formatPct(row.pe.vol.sigmaDaily, 0)})
                                                </div>
                                                <div className="text-micro text-fg-muted mt-0.5">
                                                    {formatPrice(peLow)} – {formatPrice(peHigh)}
                                                </div>
                                                <div className={`text-micro font-semibold mt-1 ${peEpc.epc >= 0 ? "text-up" : "text-down"}`}>
                                                    EPC {peEpc.epc >= 0 ? "+" : "−"}₹{formatPrice(Math.abs(peEpc.epc))}
                                                </div>
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </section>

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
        </div>
    );
}
