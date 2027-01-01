// pages/StraddleChart.jsx
//
// Option Radar -> Straddle Chart (MultiStrike Chart)
// Features:
//   - Left Settings sidebar: NSE/BSE Symbol picker with < > cyclist, Live | Historical mode,
//     Date selector (in Historical), Expiry & Timeframe dropdowns, Selected Strikes pills,
//     and ATM-centered Add Strikes (Call | Strike | Put) table.
//   - Main MultiStrike Chart: Individual | Call vs Put | Combined | Simple | Drawing tabs,
//     dual Y-axis (Future left, Option Price right), live IST clock & 30s refresh countdown.
//   - Collapsible Big Trades (Footprint View) panel: 5 Min / 15 Min / 1 Hr Buy vs Sell
//     footprint bars, Net delta & Buy %, OI, and Change in OI per selected strike.

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
    FiSettings,
    FiCheck,
    FiX,
    FiClock,
    FiTrendingUp,
    FiRefreshCw,
} from "react-icons/fi";
import {
    fetchOptionChain,
    fetchSymbolList,
    fetchMultistrikeData,
} from "../services/optionChainApi";
import { subscribeLiveTicks } from "../services/liveSocket";
import { daysUntilExpiry } from "../utils/blackScholes";
import SymbolPickerDropdown from "../components/SymbolPickerDropdown";
import ThemeSelect from "../components/ThemeSelect";
import StraddleMultiChart from "../components/StraddleMultiChart";

const QUICK_SYMBOLS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX"];
const BSE_SYMBOLS = new Set(["SENSEX", "BANKEX", "SENSEX50"]);
const TIMEFRAMES = ["1m", "3m", "5m", "15m", "30m", "1h"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const REFRESH_SECONDS = 30;

// Vivid strike colors (CE defaults red/orange/amber/pink, PE defaults emerald/cyan/violet/blue)
const CE_COLORS = ["#ef4444", "#f97316", "#f59e0b", "#ec4899", "#fb7185", "#eab308"];
const PE_COLORS = ["#10b981", "#06b6d4", "#3b82f6", "#a855f7", "#22c55e", "#14b8a6"];

function formatExpiryLabel(exp) {
    if (!exp) return "—";
    const parts = String(exp).slice(0, 10).split("-").map(Number);
    if (parts.length < 3 || !parts[0]) return exp;
    const [y, m, d] = parts;
    const dte = daysUntilExpiry(exp);
    const dteLabel = Number.isFinite(dte) ? ` (${Math.max(0, dte)}d)` : "";
    return `${d} ${MONTHS[m - 1]} ${y}${dteLabel}`;
}

function formatDateLabel(dStr) {
    if (!dStr) return "—";
    const parts = String(dStr).slice(0, 10).split("-").map(Number);
    if (parts.length < 3 || !parts[0]) return dStr;
    return `${parts[2]} ${MONTHS[parts[1] - 1]} ${parts[0]}`;
}

function formatIstClock(dateObj) {
    const ist = new Date(dateObj.getTime() + 5.5 * 3600 * 1000);
    const d = ist.getUTCDate();
    const mon = MONTHS[ist.getUTCMonth()];
    const hh = ist.getUTCHours();
    const mm = String(ist.getUTCMinutes()).padStart(2, "0");
    const ss = String(ist.getUTCSeconds()).padStart(2, "0");
    const ampm = hh >= 12 ? "PM" : "AM";
    const h12 = hh % 12 || 12;
    return `${d} ${mon}, ${h12}:${mm}:${ss} ${ampm}`;
}

function fmtIndianInt(val) {
    const n = Math.round(Number(val) || 0);
    return n.toLocaleString("en-IN");
}

function fmtSignedIndian(val) {
    const n = Math.round(Number(val) || 0);
    if (n > 0) return `+${n.toLocaleString("en-IN")}`;
    return n.toLocaleString("en-IN");
}

function assignStrikeColors(strikes) {
    const map = {};
    let ceIdx = 0;
    let peIdx = 0;
    for (const s of strikes) {
        const key = `${s.strike}:${s.right}`;
        if (s.right === "CE") {
            map[key] = CE_COLORS[ceIdx % CE_COLORS.length];
            ceIdx += 1;
        } else {
            map[key] = PE_COLORS[peIdx % PE_COLORS.length];
            peIdx += 1;
        }
    }
    return map;
}

function FootprintCell({ fp }) {
    if (!fp || !fp.hasRealVolume || fp.total <= 0) {
        return (
            <div className="flex flex-col items-center justify-center py-1 text-[11px] text-fg-subtle">
                <span>—</span>
                <span className="text-[10px] opacity-70">No delta</span>
            </div>
        );
    }

    const buyPct = Math.min(100, Math.max(0, fp.buyPct ?? 50));
    const sellPct = 100 - buyPct;
    const isNetPositive = fp.net >= 0;

    return (
        <div className="min-w-[155px] px-1">
            <div className="flex items-center justify-between text-[11px] font-semibold tabular-nums mb-1">
                <span className="text-emerald-500">Buy {fmtIndianInt(fp.buy)}</span>
                <span className="text-rose-500">Sell {fmtIndianInt(fp.sell)}</span>
            </div>
            <div className="h-2.5 w-full rounded-sm overflow-hidden flex bg-surface-raised">
                <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all duration-300"
                    style={{ width: `${buyPct}%` }}
                />
                <div
                    className="h-full bg-gradient-to-r from-rose-500 to-rose-400 transition-all duration-300"
                    style={{ width: `${sellPct}%` }}
                />
            </div>
            <div className="mt-1 text-center text-[11px] font-semibold tabular-nums">
                <span className={isNetPositive ? "text-emerald-500" : "text-rose-500"}>
                    Net: {fmtSignedIndian(fp.net)}
                </span>{" "}
                <span className="text-amber-500">({buyPct}%)</span>
            </div>
        </div>
    );
}

export default function StraddleChart() {
    const { symbol: routeSymbol } = useParams();
    const navigate = useNavigate();

    const initialSymbol = (routeSymbol || "NIFTY").toUpperCase();
    const [symbol, setSymbol] = useState(initialSymbol);
    const [symbolList, setSymbolList] = useState({ indices: QUICK_SYMBOLS, stocks: [], mcx: [] });

    const [mode, setMode] = useState("live"); // "live" | "historical"
    const [expiry, setExpiry] = useState("");
    const [expiries, setExpiries] = useState([]);
    const [timeframe, setTimeframe] = useState("1m");
    const [selectedDate, setSelectedDate] = useState("");
    const [availableDates, setAvailableDates] = useState([]);

    const [chainRows, setChainRows] = useState([]);
    const [spotPrice, setSpotPrice] = useState(null);
    const [atmStrike, setAtmStrike] = useState(null);
    const [selectedStrikes, setSelectedStrikes] = useState([]); // [{ strike, right }]

    const [viewMode, setViewMode] = useState("individual"); // "individual" | "call_vs_put" | "combined"
    const [simpleMode, setSimpleMode] = useState(false);
    const [drawingMode, setDrawingMode] = useState(false);
    const [showFootprint, setShowFootprint] = useState(true);
    const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);

    const [chartData, setChartData] = useState({
        underlying: [],
        series: {},
        footprint: {},
        tradeDate: null,
        isLiveData: false,
        isMarketOpen: false,
        futurePrice: null,
        spotPrice: null,
    });
    const [loadingChain, setLoadingChain] = useState(true);
    const [loadingChart, setLoadingChart] = useState(false);
    const [error, setError] = useState(null);

    const [clockStr, setClockStr] = useState(() => formatIstClock(new Date()));
    const [countdown, setCountdown] = useState(REFRESH_SECONDS);

    const autoSelectedForRef = useRef("");
    const strikesListRef = useRef(null);
    const atmRowRef = useRef(null);
    const hasScrolledAtmRef = useRef(false);

    // Sync URL param changes
    useEffect(() => {
        const nextSym = (routeSymbol || "NIFTY").toUpperCase();
        if (nextSym !== symbol) {
            setSymbol(nextSym);
            setExpiry("");
            setSelectedDate("");
            setSelectedStrikes([]);
            autoSelectedForRef.current = "";
            hasScrolledAtmRef.current = false;
        }
    }, [routeSymbol, symbol]);

    // Load symbol list once
    useEffect(() => {
        fetchSymbolList()
            .then((res) => {
                if (!res) return;
                setSymbolList({
                    indices: res.indices?.length ? res.indices : QUICK_SYMBOLS,
                    stocks: res.stocks || [],
                    mcx: res.mcx || [],
                });
            })
            .catch(() => {});
    }, []);

    // Live IST clock
    useEffect(() => {
        const id = setInterval(() => setClockStr(formatIstClock(new Date())), 1000);
        return () => clearInterval(id);
    }, []);

    // Load base option chain for expiries, ATM & live Add Strikes rows
    const loadBaseChain = useCallback(
        async (targetSym, targetExpiry = null) => {
            setLoadingChain(true);
            try {
                const res = await fetchOptionChain(targetSym, targetExpiry || undefined);
                if (!res) return;
                const exps = res.expiries || [];
                setExpiries(exps);
                const resolvedExp = res.selectedExpiry || exps[0] || "";
                if (!targetExpiry && resolvedExp) {
                    setExpiry(resolvedExp);
                }
                const rows = Array.isArray(res.rows) ? res.rows : [];
                setChainRows(rows);
                const spot = res.spotPrice ?? null;
                setSpotPrice(spot);
                const atm = res.atmStrike ?? null;
                setAtmStrike(atm);

                // Auto-select ATM Straddle (CE + PE) once per symbol switch
                if (autoSelectedForRef.current !== targetSym && rows.length > 0) {
                    const targetAtm =
                        atm != null
                            ? rows.reduce(
                                  (best, r) =>
                                      Math.abs(r.strike - atm) < Math.abs(best.strike - atm) ? r : best,
                                  rows[0]
                              )?.strike
                            : rows[Math.floor(rows.length / 2)]?.strike;

                    if (targetAtm != null) {
                        autoSelectedForRef.current = targetSym;
                        setSelectedStrikes([
                            { strike: targetAtm, right: "CE" },
                            { strike: targetAtm, right: "PE" },
                        ]);
                    }
                }
            } catch (err) {
                setError(err.message || "Failed to load option chain");
            } finally {
                setLoadingChain(false);
            }
        },
        []
    );

    useEffect(() => {
        loadBaseChain(symbol, expiry || null);
    }, [symbol]); // eslint-disable-line react-hooks/exhaustive-deps

    // Load multistrike series + footprint metrics
    const loadMultistrike = useCallback(
        async ({ silent = false } = {}) => {
            if (!expiry) return;
            if (!silent) setLoadingChart(true);
            setError(null);
            try {
                const payload = await fetchMultistrikeData(symbol, {
                    expiry,
                    strikes: selectedStrikes,
                    mode,
                    date: mode === "historical" ? selectedDate || null : null,
                    timeframe,
                    prevDay: true,
                });
                if (!payload) return;
                setChartData({
                    underlying: payload.underlying || [],
                    series: payload.series || {},
                    footprint: payload.footprint || {},
                    tradeDate: payload.tradeDate || null,
                    isLiveData: Boolean(payload.isLiveData),
                    isMarketOpen: Boolean(payload.isMarketOpen),
                    futurePrice: payload.futurePrice ?? null,
                    spotPrice: payload.spotPrice ?? null,
                });
                if (Array.isArray(payload.availableDates) && payload.availableDates.length > 0) {
                    setAvailableDates(payload.availableDates);
                    if (mode === "historical" && !selectedDate) {
                        setSelectedDate(payload.tradeDate || payload.availableDates[0]);
                    }
                }
                if (mode === "historical" && payload.historicalSnapshot?.rows?.length) {
                    setChainRows(payload.historicalSnapshot.rows);
                    if (payload.historicalSnapshot.spotPrice != null) {
                        setSpotPrice(payload.historicalSnapshot.spotPrice);
                    }
                }
                if (mode === "historical" && Array.isArray(payload.expiriesForDate) && payload.expiriesForDate.length > 0) {
                    if (!payload.expiriesForDate.includes(expiry)) {
                        setExpiry(payload.expiriesForDate[0]);
                    }
                }
            } catch (err) {
                setError(err.message || "Failed to load straddle chart data");
            } finally {
                if (!silent) setLoadingChart(false);
            }
        },
        [symbol, expiry, selectedStrikes, mode, selectedDate, timeframe]
    );

    useEffect(() => {
        if (!expiry) return;
        loadMultistrike({ silent: false });
        setCountdown(REFRESH_SECONDS);
    }, [symbol, expiry, mode, selectedDate, timeframe, selectedStrikes]); // eslint-disable-line react-hooks/exhaustive-deps

    // Auto-refresh countdown ring (Live mode)
    useEffect(() => {
        if (mode !== "live") return undefined;
        const id = setInterval(() => {
            setCountdown((prev) => {
                if (prev <= 1) {
                    loadMultistrike({ silent: true });
                    return REFRESH_SECONDS;
                }
                return prev - 1;
            });
        }, 1000);
        return () => clearInterval(id);
    }, [mode, loadMultistrike]);

    // Real-time Socket.IO tick updates in Live mode
    useEffect(() => {
        if (mode !== "live" || !symbol) return undefined;
        return subscribeLiveTicks(symbol, (frame) => {
            if (!frame) return;
            if (frame.spot != null) setSpotPrice(Number(frame.spot));
            if (frame.expiry && expiry && frame.expiry !== expiry) return;

            const nowIstSec = Math.floor((Date.now() + 5.5 * 3600 * 1000) / 1000);
            const tfSec =
                timeframe === "1m"
                    ? 60
                    : timeframe === "3m"
                      ? 180
                      : timeframe === "5m"
                        ? 300
                        : timeframe === "15m"
                          ? 900
                          : timeframe === "30m"
                            ? 1800
                            : 3600;
            const bucketSec = Math.floor(nowIstSec / tfSec) * tfSec;

            setChartData((prev) => {
                if (!prev.isLiveData) return prev;
                const tickByStrike = new Map();
                for (const t of frame.ticks || []) {
                    tickByStrike.set(Number(t.strike), t);
                }

                // Append/update live future line
                let nextUnderlying = prev.underlying;
                const liveFut = frame.futurePrice ?? frame.spot;
                if (liveFut != null && prev.underlying.length > 0) {
                    const last = prev.underlying[prev.underlying.length - 1];
                    if (bucketSec > last.time) {
                        nextUnderlying = [...prev.underlying, { time: bucketSec, value: Number(liveFut) }];
                    } else if (bucketSec === last.time && last.value !== Number(liveFut)) {
                        nextUnderlying = [...prev.underlying.slice(0, -1), { time: last.time, value: Number(liveFut) }];
                    }
                }

                // Update selected strikes series & footprint OI/LTP
                const nextSeries = { ...prev.series };
                const nextFootprint = { ...prev.footprint };
                let changed = nextUnderlying !== prev.underlying;

                for (const s of selectedStrikes) {
                    const tk = tickByStrike.get(Number(s.strike));
                    if (!tk) continue;
                    const key = `${s.strike}:${s.right}`;
                    const liveLtp = s.right === "CE" ? tk.ceLtp : tk.peLtp;
                    const liveOi = s.right === "CE" ? tk.ceOi : tk.peOi;
                    if (liveLtp != null && liveLtp > 0) {
                        const arr = nextSeries[key] || [];
                        if (arr.length > 0) {
                            const last = arr[arr.length - 1];
                            if (bucketSec > last.time) {
                                nextSeries[key] = [...arr, { time: bucketSec, value: Number(liveLtp) }];
                                changed = true;
                            } else if (bucketSec === last.time && last.value !== Number(liveLtp)) {
                                nextSeries[key] = [...arr.slice(0, -1), { ...last, value: Number(liveLtp) }];
                                changed = true;
                            }
                        }
                    }
                    if (nextFootprint[key]) {
                        const fp = nextFootprint[key];
                        const nextOi = liveOi != null && liveOi > 0 ? Number(liveOi) : fp.oi;
                        if (nextOi !== fp.oi || (liveLtp != null && liveLtp !== fp.ltp)) {
                            nextFootprint[key] = {
                                ...fp,
                                ltp: liveLtp ?? fp.ltp,
                                oi: nextOi,
                            };
                            changed = true;
                        }
                    }
                }

                if (!changed) return prev;
                return {
                    ...prev,
                    futurePrice: frame.futurePrice ?? prev.futurePrice,
                    spotPrice: frame.spot ?? prev.spotPrice,
                    underlying: nextUnderlying,
                    series: nextSeries,
                    footprint: nextFootprint,
                };
            });
        });
    }, [mode, symbol, expiry, timeframe, selectedStrikes]);

    // Auto-scroll Add Strikes list to ATM row once rows load
    useEffect(() => {
        if (!hasScrolledAtmRef.current && atmRowRef.current && strikesListRef.current) {
            hasScrolledAtmRef.current = true;
            const list = strikesListRef.current;
            const row = atmRowRef.current;
            list.scrollTop = row.offsetTop - list.clientHeight / 2 + row.clientHeight / 2;
        }
    }, [chainRows]);

    const strikeColorMap = useMemo(() => assignStrikeColors(selectedStrikes), [selectedStrikes]);

    const selectedKeySet = useMemo(
        () => new Set(selectedStrikes.map((s) => `${s.strike}:${s.right}`)),
        [selectedStrikes]
    );

    // Map exact day OI / Change in OI from option chain snapshot (exact previous-day baseline)
    const chainByKey = useMemo(() => {
        const m = new Map();
        for (const r of chainRows) {
            if (r.ce) m.set(`${r.strike}:CE`, r.ce);
            if (r.pe) m.set(`${r.strike}:PE`, r.pe);
        }
        return m;
    }, [chainRows]);

    const toggleStrike = useCallback((strike, right) => {
        const key = `${strike}:${right}`;
        setSelectedStrikes((prev) => {
            const exists = prev.some((s) => `${s.strike}:${s.right}` === key);
            if (exists) return prev.filter((s) => `${s.strike}:${s.right}` !== key);
            if (prev.length >= 10) return prev;
            return [...prev, { strike, right }];
        });
    }, []);

    const handleSymbolChange = useCallback(
        (next) => {
            const upper = String(next || "NIFTY").toUpperCase();
            if (upper === symbol) return;
            setSymbol(upper);
            setExpiry("");
            setSelectedDate("");
            setSelectedStrikes([]);
            autoSelectedForRef.current = "";
            hasScrolledAtmRef.current = false;
            navigate(`/straddle-chart/${upper.toLowerCase()}`, { replace: true });
        },
        [symbol, navigate]
    );

    const handleExpiryChange = (nextExp) => {
        setExpiry(nextExp);
        if (mode === "live") {
            loadBaseChain(symbol, nextExp);
        }
    };

    // Visible Add Strikes window around ATM (±15 strikes for crisp fast browsing)
    const displayRows = useMemo(() => {
        if (!chainRows.length) return [];
        const refPrice = spotPrice || atmStrike || chainRows[Math.floor(chainRows.length / 2)].strike;
        const sorted = [...chainRows].sort((a, b) => a.strike - b.strike);
        let closestIdx = 0;
        let minDiff = Infinity;
        sorted.forEach((r, i) => {
            const d = Math.abs(r.strike - refPrice);
            if (d < minDiff) {
                minDiff = d;
                closestIdx = i;
            }
        });
        const start = Math.max(0, closestIdx - 15);
        const end = Math.min(sorted.length, closestIdx + 16);
        return sorted.slice(start, end);
    }, [chainRows, spotPrice, atmStrike]);

    const resolvedAtm = useMemo(() => {
        if (atmStrike != null) return atmStrike;
        if (!displayRows.length || !spotPrice) return null;
        return displayRows.reduce(
            (best, r) => (Math.abs(r.strike - spotPrice) < Math.abs(best.strike - spotPrice) ? r : best),
            displayRows[0]
        ).strike;
    }, [atmStrike, displayRows, spotPrice]);

    const exchangeTag = BSE_SYMBOLS.has(symbol) ? "BSE" : "NSE";
    const countdownCircumference = 2 * Math.PI * 11;
    const countdownOffset = countdownCircumference * (1 - countdown / REFRESH_SECONDS);
    const fitKey = `${symbol}|${expiry}|${mode}|${selectedDate}|${timeframe}|${selectedStrikes
        .map((s) => `${s.strike}:${s.right}`)
        .join(",")}`;

    const settingsSidebarContent = (
        <div className="flex flex-col gap-2.5">
            {/* Sidebar Heading */}
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                    <FiSettings className="text-emerald-500" size={17} />
                    <h2 className="text-sm font-bold text-fg tracking-tight">Settings</h2>
                </div>
                <button
                    type="button"
                    onClick={() => setMobileSettingsOpen(false)}
                    className="lg:hidden rounded-md p-1 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer"
                    aria-label="Close settings"
                >
                    <FiX size={16} />
                </button>
            </div>

            {/* Exchange + Symbol picker (SymbolPickerDropdown already has built-in < > arrows & search) */}
            <div className="flex items-center gap-1.5">
                <span className="shrink-0 rounded bg-emerald-500/15 border border-emerald-500/25 px-1.5 py-1 text-[10px] font-bold text-emerald-500">
                    {exchangeTag}
                </span>
                <div className="min-w-0 flex-1">
                    <SymbolPickerDropdown
                        symbol={symbol}
                        symbolList={symbolList}
                        onSelect={handleSymbolChange}
                    />
                </div>
            </div>

            {/* Select Mode */}
            <div>
                <div className="mb-1.5 text-[11px] font-semibold text-fg-muted">Select Mode</div>
                <div className="grid grid-cols-2 gap-1.5">
                    <button
                        type="button"
                        onClick={() => {
                            setMode("live");
                            loadBaseChain(symbol, expiry || null);
                        }}
                        className={`rounded-md border py-1.5 text-xs font-semibold transition cursor-pointer ${
                            mode === "live"
                                ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                                : "border-line bg-surface-muted text-fg-muted hover:text-fg"
                        }`}
                    >
                        Live
                    </button>
                    <button
                        type="button"
                        onClick={() => setMode("historical")}
                        className={`rounded-md border py-1.5 text-xs font-semibold transition cursor-pointer ${
                            mode === "historical"
                                ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                                : "border-line bg-surface-muted text-fg-muted hover:text-fg"
                        }`}
                    >
                        Historical
                    </button>
                </div>
            </div>

            {/* Historical Date Picker */}
            {mode === "historical" && (
                <div>
                    <label className="mb-1 block text-[11px] font-semibold text-fg-muted">Trade Date</label>
                    <ThemeSelect
                        value={selectedDate || availableDates[0] || ""}
                        onChange={(e) => setSelectedDate(e.target.value)}
                        aria-label="Select trade date"
                        className="w-full rounded-md border border-line bg-surface-muted px-2 py-1.5 text-xs font-medium text-fg"
                    >
                        {availableDates.length === 0 ? (
                            <option value="">Loading dates…</option>
                        ) : (
                            availableDates.map((d) => (
                                <option key={d} value={d}>
                                    {formatDateLabel(d)}
                                </option>
                            ))
                        )}
                    </ThemeSelect>
                </div>
            )}

            {/* Expiry & Timeframe */}
            <div className="grid grid-cols-2 gap-2">
                <div>
                    <label className="mb-1 block text-[11px] font-semibold text-fg-muted">Expiry</label>
                    <ThemeSelect
                        value={expiry}
                        onChange={(e) => handleExpiryChange(e.target.value)}
                        aria-label="Select expiry"
                        className="w-full rounded-md border border-line bg-surface-muted px-2 py-1.5 text-xs font-medium text-fg"
                    >
                        {expiries.map((exp) => (
                            <option key={exp} value={exp}>
                                {formatExpiryLabel(exp)}
                            </option>
                        ))}
                    </ThemeSelect>
                </div>
                <div>
                    <label className="mb-1 block text-[11px] font-semibold text-fg-muted">Timeframe</label>
                    <ThemeSelect
                        value={timeframe}
                        onChange={(e) => setTimeframe(e.target.value)}
                        aria-label="Select timeframe"
                        className="w-full rounded-md border border-line bg-surface-muted px-2 py-1.5 text-xs font-medium text-fg"
                    >
                        {TIMEFRAMES.map((tf) => (
                            <option key={tf} value={tf}>
                                {tf}
                            </option>
                        ))}
                    </ThemeSelect>
                </div>
            </div>

            {/* Selected Strikes Pills */}
            <div>
                <div className="mb-1 flex items-center justify-between text-[10px] font-semibold text-fg-muted">
                    <span>Selected Strikes</span>
                    <span className="text-[10px] font-mono text-fg-subtle">{selectedStrikes.length}/10</span>
                </div>
                {selectedStrikes.length === 0 ? (
                    <div className="rounded-md border border-dashed border-line bg-surface-muted/50 px-2 py-1.5 text-center text-[10px] text-fg-subtle">
                        Pick CE or PE strikes below
                    </div>
                ) : (
                    <div className="flex flex-wrap gap-1">
                        {selectedStrikes.map((s) => {
                            const key = `${s.strike}:${s.right}`;
                            const color = strikeColorMap[key] || "#10b981";
                            return (
                                <button
                                    key={key}
                                    type="button"
                                    onClick={() => toggleStrike(s.strike, s.right)}
                                    className="inline-flex items-center gap-1 rounded border border-line bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold text-fg hover:border-rose-500/60 transition cursor-pointer"
                                    title="Remove strike"
                                >
                                    <span
                                        className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                                        style={{ backgroundColor: color }}
                                    />
                                    <span className="tabular-nums">
                                        {s.strike} {s.right}
                                    </span>
                                    <FiX size={9} className="text-fg-subtle hover:text-rose-500" />
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* Add Strikes Table */}
            <div className="flex flex-col">
                <div className="mb-1 flex items-center justify-between text-[10px] font-semibold text-fg-muted">
                    <span>Add Strikes</span>
                    {resolvedAtm && (
                        <span className="text-[10px] text-emerald-500 font-mono">ATM {resolvedAtm}</span>
                    )}
                </div>
                <div className="rounded-lg border border-line bg-surface-muted/40 overflow-hidden">
                    <div className="grid grid-cols-3 border-b border-line bg-surface-muted px-1 py-1 text-center text-[10px] font-bold uppercase tracking-wider text-fg-muted">
                        <span>Call</span>
                        <span>Strike</span>
                        <span>Put</span>
                    </div>
                    <div
                        ref={strikesListRef}
                        className="max-h-[210px] overflow-y-auto thin-scrollbar divide-y divide-line/50"
                    >
                        {loadingChain && displayRows.length === 0 ? (
                            <div className="py-4 text-center text-[10px] text-fg-subtle">Loading strikes…</div>
                        ) : (
                            displayRows.map((row) => {
                                const ceKey = `${row.strike}:CE`;
                                const peKey = `${row.strike}:PE`;
                                const ceSelected = selectedKeySet.has(ceKey);
                                const peSelected = selectedKeySet.has(peKey);
                                const isAtm = resolvedAtm === row.strike;
                                return (
                                    <div
                                        key={row.strike}
                                        ref={isAtm ? atmRowRef : undefined}
                                        className={`grid grid-cols-3 items-center px-0.5 py-0.5 text-center text-[10px] transition-colors ${
                                            isAtm
                                                ? "bg-emerald-500/10"
                                                : "hover:bg-surface-hover/50"
                                        }`}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => toggleStrike(row.strike, "CE")}
                                            className={`mx-auto inline-flex items-center justify-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] leading-none font-semibold transition cursor-pointer ${
                                                ceSelected
                                                    ? "border border-rose-500 bg-rose-500/20 text-rose-500"
                                                    : "text-fg-muted hover:bg-rose-500/15 hover:text-rose-500"
                                            }`}
                                        >
                                            {ceSelected ? (
                                                <>
                                                    CE <FiX size={9} />
                                                </>
                                            ) : (
                                                "CE"
                                            )}
                                        </button>
                                        <span
                                            className={`font-mono tabular-nums text-[10.5px] font-semibold ${
                                                isAtm ? "text-emerald-500" : "text-fg"
                                            }`}
                                        >
                                            {row.strike}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => toggleStrike(row.strike, "PE")}
                                            className={`mx-auto inline-flex items-center justify-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] leading-none font-semibold transition cursor-pointer ${
                                                peSelected
                                                    ? "border border-emerald-500 bg-emerald-500/20 text-emerald-500"
                                                    : "text-fg-muted hover:bg-emerald-500/15 hover:text-emerald-500"
                                            }`}
                                        >
                                            {peSelected ? (
                                                <>
                                                    PE <FiX size={9} />
                                                </>
                                            ) : (
                                                "PE"
                                            )}
                                        </button>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            </div>
        </div>
    );

    return (
        <main className="flex-1 w-full bg-page text-fg px-2.5 sm:px-4 py-3">
            <div className="mx-auto max-w-[1780px] flex flex-col gap-3">
                {/* Main Top Grid: Settings Sidebar + MultiStrike Chart */}
                <div className="flex flex-col lg:flex-row gap-3 items-stretch">
                    {/* Desktop Sidebar */}
                    <aside className="hidden lg:block w-[238px] xl:w-[250px] shrink-0 rounded-xl border border-line bg-surface p-3 shadow-sm">
                        {settingsSidebarContent}
                    </aside>

                    {/* Mobile Slide-Over Settings Drawer */}
                    {mobileSettingsOpen && (
                        <div className="fixed inset-0 z-50 flex lg:hidden">
                            <div
                                className="fixed inset-0 bg-black/50 backdrop-blur-xs"
                                onClick={() => setMobileSettingsOpen(false)}
                            />
                            <aside className="relative z-10 w-[290px] max-w-[85vw] h-full overflow-y-auto bg-surface border-r border-line p-4 shadow-2xl">
                                {settingsSidebarContent}
                            </aside>
                        </div>
                    )}

                    {/* MultiStrike Chart Card */}
                    <section className="flex-1 min-w-0 rounded-xl border border-line bg-surface shadow-sm flex flex-col overflow-hidden">
                        {/* Chart Header Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 bg-surface-muted/40">
                            <div className="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setMobileSettingsOpen(true)}
                                    className="lg:hidden inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-xs font-semibold text-fg cursor-pointer"
                                >
                                    <FiSettings size={13} className="text-emerald-500" />
                                    Settings
                                </button>

                                <div className="flex items-center gap-2 mr-1">
                                    <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-emerald-500 text-white">
                                        <FiCheck size={13} strokeWidth={3} />
                                    </span>
                                    <h1 className="text-sm font-bold text-fg whitespace-nowrap">
                                        MultiStrike Chart
                                    </h1>
                                    {mode === "historical" && chartData.tradeDate && (
                                        <span className="rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 text-[10px] font-bold text-amber-500">
                                            {formatDateLabel(chartData.tradeDate)}
                                        </span>
                                    )}
                                </div>

                                {/* Mode tabs matching screenshot: Individual | Call vs Put | Combined */}
                                <div className="inline-flex items-center rounded-md border border-line bg-surface p-0.5 gap-0.5">
                                    {[
                                        { id: "individual", label: "Individual" },
                                        { id: "call_vs_put", label: "Call vs Put" },
                                        { id: "combined", label: "Combined" },
                                    ].map((tab) => (
                                        <button
                                            key={tab.id}
                                            type="button"
                                            onClick={() => setViewMode(tab.id)}
                                            className={`rounded px-2.5 py-1 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                                                viewMode === tab.id
                                                    ? "bg-emerald-500 text-white shadow-xs"
                                                    : "text-fg-muted hover:text-fg hover:bg-surface-hover"
                                            }`}
                                        >
                                            {tab.label}
                                        </button>
                                    ))}
                                </div>

                                {/* Simple & Drawing toggles */}
                                <button
                                    type="button"
                                    onClick={() => setSimpleMode((v) => !v)}
                                    className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                                        simpleMode
                                            ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                                            : "border-line bg-surface text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    Simple
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setDrawingMode((v) => !v)}
                                    className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                                        drawingMode
                                            ? "border-sky-500 bg-sky-500/15 text-sky-500"
                                            : "border-line bg-surface text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    Drawing
                                </button>
                            </div>

                            {/* Right side: Clock + Live Refresh Countdown Ring */}
                            <div className="flex items-center gap-2.5">
                                <div className="hidden sm:flex items-center gap-1.5 text-[11px] font-medium text-fg-muted tabular-nums">
                                    <FiClock size={13} className="text-fg-subtle" />
                                    <span>{clockStr}</span>
                                </div>

                                {mode === "live" && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            loadMultistrike({ silent: false });
                                            setCountdown(REFRESH_SECONDS);
                                        }}
                                        className="relative inline-flex h-7 w-7 items-center justify-center cursor-pointer"
                                        title="Refresh now"
                                    >
                                        <svg className="h-7 w-7 -rotate-90" viewBox="0 0 28 28">
                                            <circle
                                                cx="14"
                                                cy="14"
                                                r="11"
                                                fill="none"
                                                stroke="currentColor"
                                                className="text-line"
                                                strokeWidth="2.5"
                                            />
                                            <circle
                                                cx="14"
                                                cy="14"
                                                r="11"
                                                fill="none"
                                                stroke="#10b981"
                                                strokeWidth="2.5"
                                                strokeDasharray={countdownCircumference}
                                                strokeDashoffset={countdownOffset}
                                                strokeLinecap="round"
                                            />
                                        </svg>
                                        <span className="absolute text-[9px] font-bold text-emerald-500 tabular-nums">
                                            {countdown}
                                        </span>
                                    </button>
                                )}

                                {loadingChart && (
                                    <FiRefreshCw size={13} className="animate-spin text-emerald-500" />
                                )}

                                {!showFootprint && (
                                    <button
                                        type="button"
                                        onClick={() => setShowFootprint(true)}
                                        className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-500 hover:bg-emerald-500/20 cursor-pointer"
                                    >
                                        Show Footprint
                                    </button>
                                )}
                            </div>
                        </div>

                        {error && (
                            <div className="mx-3 mt-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-500">
                                {error}
                            </div>
                        )}

                        {/* Dual-Axis MultiStrike Chart Canvas */}
                        <div className="flex-1 min-h-[430px]">
                            <StraddleMultiChart
                                underlying={chartData.underlying}
                                seriesMap={chartData.series}
                                selectedStrikes={selectedStrikes}
                                strikeColorMap={strikeColorMap}
                                viewMode={viewMode}
                                simpleMode={simpleMode}
                                drawingMode={drawingMode}
                                fitKey={fitKey}
                                height={470}
                            />
                        </div>
                    </section>
                </div>

                {/* Bottom Panel: Big Trades (Footprint View) */}
                {showFootprint && (
                    <section className="rounded-xl border border-emerald-500/40 bg-surface shadow-sm overflow-hidden">
                        <div className="flex items-center justify-between border-b border-line bg-emerald-500/10 px-3.5 py-2">
                            <div className="flex items-center gap-2">
                                <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-emerald-500/20 text-emerald-500">
                                    <FiTrendingUp size={14} />
                                </span>
                                <h2 className="text-sm font-bold text-emerald-500 tracking-tight">
                                    Big Trades (Footprint View)
                                </h2>
                                {!chartData.isLiveData && chartData.tradeDate && (
                                    <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[10px] font-semibold text-fg-muted">
                                        {formatDateLabel(chartData.tradeDate)} Session
                                    </span>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowFootprint(false)}
                                className="rounded p-1 text-emerald-500 hover:bg-emerald-500/15 cursor-pointer"
                                aria-label="Hide Big Trades Footprint View"
                                title="Hide panel"
                            >
                                <FiX size={16} />
                            </button>
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="border-b border-line bg-surface-muted/70 text-[11px] font-bold text-fg-muted">
                                        <th className="py-2.5 px-4 whitespace-nowrap">Strike Price</th>
                                        <th className="py-2.5 px-3 text-center whitespace-nowrap">5 Min Footprint</th>
                                        <th className="py-2.5 px-3 text-center whitespace-nowrap">15 Min Footprint</th>
                                        <th className="py-2.5 px-3 text-center whitespace-nowrap">1 Hr Footprint</th>
                                        <th className="py-2.5 px-4 text-center whitespace-nowrap">OI</th>
                                        <th className="py-2.5 px-4 text-center whitespace-nowrap">Change in OI</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-line">
                                    {selectedStrikes.length === 0 ? (
                                        <tr>
                                            <td
                                                colSpan={6}
                                                className="py-6 text-center text-xs text-fg-subtle"
                                            >
                                                Select strikes from the Settings panel to inspect 5m / 15m / 1h footprint &amp; OI buildup.
                                            </td>
                                        </tr>
                                    ) : (
                                        selectedStrikes.map((s) => {
                                            const key = `${s.strike}:${s.right}`;
                                            const fp = chartData.footprint?.[key] || {};
                                            const oc = chainByKey.get(key) || null;
                                            const color = strikeColorMap[key] || "#10b981";
                                            const displayOi = fp.oi > 0 ? fp.oi : (oc?.oi ?? 0);
                                            const displayLtp = fp.ltp != null ? fp.ltp : oc?.ltp;
                                            const useChainOiChg = oc && oc.oiChange != null && mode === "live";
                                            const oiChg = useChainOiChg ? Number(oc.oiChange) : (Number(fp.oiChange) || 0);
                                            const oiChgPct = useChainOiChg && oc.oiChangePercent != null
                                                ? Number(oc.oiChangePercent)
                                                : (Number(fp.oiChangePercent) || 0);
                                            const isOiUp = oiChg >= 0;

                                            return (
                                                <tr
                                                    key={key}
                                                    className="hover:bg-surface-hover/40 transition-colors"
                                                >
                                                    <td className="py-2 px-3 whitespace-nowrap">
                                                        <div className="flex flex-col">
                                                            <span
                                                                className="text-xs font-bold tabular-nums"
                                                                style={{ color }}
                                                            >
                                                                {s.strike} {s.right}
                                                            </span>
                                                            {displayLtp != null && (
                                                                <span className="text-[10px] font-mono text-fg-muted tabular-nums">
                                                                    LTP {Number(displayLtp).toFixed(2)}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="py-2.5 px-3">
                                                        <FootprintCell fp={fp.tf5m} />
                                                    </td>
                                                    <td className="py-2.5 px-3">
                                                        <FootprintCell fp={fp.tf15m} />
                                                    </td>
                                                    <td className="py-2.5 px-3">
                                                        <FootprintCell fp={fp.tf1h} />
                                                    </td>
                                                    <td className="py-3 px-4 text-center whitespace-nowrap">
                                                        <span className="text-sm font-bold font-mono tabular-nums text-fg">
                                                            {displayOi > 0 ? fmtIndianInt(displayOi) : "—"}
                                                        </span>
                                                    </td>
                                                    <td className="py-3 px-4 text-center whitespace-nowrap">
                                                        {displayOi > 0 ? (
                                                            <div
                                                                className={`text-xs font-bold font-mono tabular-nums ${
                                                                    isOiUp ? "text-emerald-500" : "text-rose-500"
                                                                }`}
                                                            >
                                                                <div>{fmtSignedIndian(oiChg)}</div>
                                                                <div className="text-[11px] opacity-90">
                                                                    ({oiChgPct >= 0 ? "+" : ""}
                                                                    {oiChgPct.toFixed(1)}%)
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <span className="text-fg-subtle">—</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            );
                                        })
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </section>
                )}
            </div>
        </main>
    );
}
