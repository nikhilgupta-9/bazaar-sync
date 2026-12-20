import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
// pages/CryptoStrategyBuilder.jsx — Delta Exchange-Grade Crypto & Bitcoin Options Strategy Builder
// Complete with Live Delta API Option Chain, Hover Buy/Sell triggers, Multi-Leg Strategy Contracts,
// Real-time Payoff Chart with Spot Line, Target Date MTM Curve, Slider, Greeks, and Delta Cyber Theme.

import { Link, useNavigate } from "react-router-dom";
import ThemeSelect from "../components/ThemeSelect";
import {
    FiTrendingUp,
    FiTrendingDown,
    FiActivity,
    FiDollarSign,
    FiPercent,
    FiClock,
    FiLayers,
    FiSettings,
    FiSliders,
    FiDownload,
    FiRefreshCw,
    FiCheck,
    FiAlertCircle,
    FiChevronRight,
    FiChevronLeft,
    FiChevronDown,
    FiChevronUp,
    FiShield,
    FiZap,
    FiPlus,
    FiMinus,
    FiTrash2,
    FiBarChart2,
    FiPieChart,
    FiCrosshair,
    FiInfo,
    FiShare2,
    FiEye,
    FiX,
    FiCalendar,
    FiPlay,
    FiSave,
    FiCheckCircle,
    FiArrowRight,
    FiLock,
    FiMaximize2,
    FiSearch,
    FiExternalLink,
    FiGrid,
    FiEdit3,
    FiTarget,
    FiBell,
} from "react-icons/fi";
import {
    ResponsiveContainer,
    AreaChart,
    Area,
    LineChart,
    Line,
    Bar,
    XAxis,
    YAxis,
    Tooltip,
    CartesianGrid,
    ReferenceLine,
    ComposedChart,
} from "recharts";
import {
    getDeltaExpiryCode,
    computeLegCoinVolume,
    computeFuturesLegPnl,
    computeOptionIntrinsicPnl,
    buildFutureLeg,
    addOrMergeOptionLeg,
    updateLegActionInList,
    updateLegPriceSourceInList,
    updateLegLotsInList,
    setLegCoinQtyInList,
    detectCryptoStrategyName,
    computeCryptoPortfolioGreeks,
    computeCryptoStrategyPayoff,
} from "../utils/cryptoLegMath";
import {
    executeCryptoOrder,
    repriceCryptoPositions,
    closeCryptoPosition,
    closeAllCryptoPositions,
} from "../utils/cryptoOrderEngine";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { saveStrategy } from "../services/strategiesApi";
import TradingViewChart from "../components/TradingViewChart";
import CryptoPresetStrategies from "../components/CryptoPresetStrategies";
import PayoffIcon from "../components/PayoffIcon";

const BACKEND_BASE = import.meta.env.VITE_API_URL || "http://localhost:5001";

// Central Paper Trade local storage keys
const GUEST_POSITIONS_KEY = "bazaar_sync_guest_positions";
const GUEST_CRYPTO_WALLET_KEY = "bazaar_sync_guest_crypto_wallet";
const GUEST_ORDERS_KEY = "bazaar_sync_guest_orders";

const CRYPTO_COINS = [
    { symbol: "BTC", name: "Bitcoin", icon: "₿", defaultLot: 0.001, leverage: "200x", color: "text-amber-400" },
    { symbol: "ETH", name: "Ethereum", icon: "Ξ", defaultLot: 0.01, leverage: "100x", color: "text-blue-400" },
    { symbol: "SOL", name: "Solana", icon: "◎", defaultLot: 0.1, leverage: "50x", color: "text-purple-400" },
    { symbol: "XAUT", name: "Tether Gold", icon: "🪙", defaultLot: 0.01, leverage: "50x", color: "text-yellow-400", badge: "NEW" },
];

function formatNumber(num, decimals = 2) {
    if (num == null || isNaN(num)) return "0.00";
    return Number(num).toLocaleString("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
    });
}

// Yesterday in IST as YYYY-MM-DD — the latest fully-recorded day for the backtester.
function yesterdayIst() {
    const t = new Date(Date.now() + 5.5 * 3600 * 1000 - 86400 * 1000);
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}
const minuteToHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function formatCompact(num) {
    if (num == null || isNaN(num)) return "0";
    const n = Math.abs(num);
    if (n >= 1e6) return (num / 1e6).toFixed(1) + "M";
    if (n >= 1e3) return (num / 1e3).toFixed(1) + "K";
    return num.toFixed(2);
}

// -------------------------------------------------------------
// SKELETON LOADERS FOR DELTA OBSIDIAN THEME
// -------------------------------------------------------------
function SkeletonBone({ className = "" }) {
    return <div className={`animate-pulse rounded-md bg-[#1d2335]/80 ${className}`} />;
}

function OptionChainSkeletonRows({ rowCount = 14 }) {
    return (
        <>
            {Array.from({ length: rowCount }).map((_, idx) => {
                const isAtmRow = idx === Math.floor(rowCount / 2);
                return (
                    <tr
                        key={`skel-row-${idx}`}
                        className={`border-b border-[#1b2030] transition-colors ${
                            isAtmRow
                                ? "bg-emerald-950/20 border-y border-emerald-500/40"
                                : idx % 2 === 0
                                ? "bg-[#11141f]/50"
                                : "bg-[#141824]/40"
                        }`}
                    >
                        {/* CALL DELTA */}
                        <td className="py-2.5 px-1">
                            <SkeletonBone className="h-3.5 w-7 mx-auto bg-gray-700/40" />
                        </td>
                        {/* CALL BID QTY */}
                        <td className="py-2.5 px-1 hidden md:table-cell">
                            <SkeletonBone className="h-3 w-9 mx-auto bg-gray-800/60" />
                        </td>
                        {/* CALL BID (IV) */}
                        <td className="py-2.5 px-1">
                            <div className="flex flex-col items-center gap-1">
                                <SkeletonBone className="h-3 w-11 bg-emerald-900/30 border border-emerald-500/20" />
                                <SkeletonBone className="h-2 w-7 bg-gray-800/50" />
                            </div>
                        </td>
                        {/* CALL MARK (IV) */}
                        <td className="py-2 px-2 bg-emerald-500/5">
                            <div className="flex flex-col items-center gap-1">
                                <SkeletonBone className="h-4 w-14 bg-emerald-500/20 border border-emerald-500/30" />
                                <SkeletonBone className="h-2 w-8 bg-emerald-500/20" />
                            </div>
                        </td>
                        {/* CALL ASK (IV) */}
                        <td className="py-2.5 px-1">
                            <div className="flex flex-col items-center gap-1">
                                <SkeletonBone className="h-3 w-11 bg-rose-900/30 border border-rose-500/20" />
                                <SkeletonBone className="h-2 w-7 bg-gray-800/50" />
                            </div>
                        </td>
                        {/* CALL ASK QTY */}
                        <td className="py-2.5 px-1 hidden md:table-cell">
                            <SkeletonBone className="h-3 w-9 mx-auto bg-gray-800/60" />
                        </td>
                        {/* CALL OI */}
                        <td className="py-2.5 px-2">
                            <div className="flex items-center justify-end gap-1.5">
                                <SkeletonBone className="h-3 w-10 bg-gray-700/40" />
                                <SkeletonBone className="h-1.5 w-12 bg-emerald-500/20 rounded-full" />
                            </div>
                        </td>

                        {/* STRIKE (CENTER) */}
                        <td className={`py-2 px-3 bg-[#0e111a] border-x border-[#23293d] ${isAtmRow ? "ring-1 ring-emerald-500/40" : ""}`}>
                            <div className="flex items-center justify-center gap-1">
                                <SkeletonBone className={`h-4 w-16 ${isAtmRow ? "bg-amber-500/30 border border-amber-500/50" : "bg-amber-500/20"}`} />
                                {isAtmRow && (
                                    <span className="text-[0.5rem] px-1 py-0.2 rounded bg-emerald-500/30 text-emerald-300 font-extrabold uppercase animate-pulse">
                                        ATM
                                    </span>
                                )}
                            </div>
                        </td>

                        {/* PUT OI */}
                        <td className="py-2.5 px-2">
                            <div className="flex items-center justify-start gap-1.5">
                                <SkeletonBone className="h-1.5 w-12 bg-rose-500/20 rounded-full" />
                                <SkeletonBone className="h-3 w-10 bg-gray-700/40" />
                            </div>
                        </td>
                        {/* PUT BID QTY */}
                        <td className="py-2.5 px-1 hidden md:table-cell">
                            <SkeletonBone className="h-3 w-9 mx-auto bg-gray-800/60" />
                        </td>
                        {/* PUT BID (IV) */}
                        <td className="py-2.5 px-1">
                            <div className="flex flex-col items-center gap-1">
                                <SkeletonBone className="h-3 w-11 bg-emerald-900/30 border border-emerald-500/20" />
                                <SkeletonBone className="h-2 w-7 bg-gray-800/50" />
                            </div>
                        </td>
                        {/* PUT MARK (IV) */}
                        <td className="py-2 px-2 bg-rose-500/5">
                            <div className="flex flex-col items-center gap-1">
                                <SkeletonBone className="h-4 w-14 bg-rose-500/20 border border-rose-500/30" />
                                <SkeletonBone className="h-2 w-8 bg-rose-500/20" />
                            </div>
                        </td>
                        {/* PUT ASK (IV) */}
                        <td className="py-2.5 px-1">
                            <div className="flex flex-col items-center gap-1">
                                <SkeletonBone className="h-3 w-11 bg-rose-900/30 border border-rose-500/20" />
                                <SkeletonBone className="h-2 w-7 bg-gray-800/50" />
                            </div>
                        </td>
                        {/* PUT ASK QTY */}
                        <td className="py-2.5 px-1 hidden md:table-cell">
                            <SkeletonBone className="h-3 w-9 mx-auto bg-gray-800/60" />
                        </td>
                        {/* PUT DELTA */}
                        <td className="py-2.5 px-1">
                            <SkeletonBone className="h-3.5 w-7 mx-auto bg-gray-700/40" />
                        </td>
                    </tr>
                );
            })}
        </>
    );
}

// `historical` = the Crypto Backtester (/simulator/crypto): same UI, but the chain
// comes from real Delta Exchange 1-min history at a chosen date + time (IST)
// instead of the live feed. No live data is used in that mode.
export default function CryptoStrategyBuilder({ historical = false }) {
    const { token, user } = useAuth();
    const selfPath = historical ? "/simulator/crypto" : "/strategy-builder/crypto";
    const coinList = historical ? CRYPTO_COINS.filter((c) => c.symbol !== "XAUT") : CRYPTO_COINS; // no XAUT options history

    // Historical replay clock (only used when `historical`)
    const [histMeta, setHistMeta] = useState({ minDate: "2024-01-01", maxDate: yesterdayIst() });
    const [histDate, setHistDate] = useState(yesterdayIst());
    const [showCalendarModal, setShowCalendarModal] = useState(false);
    const [calYearMonth, setCalYearMonth] = useState(() => {
        const d = new Date(yesterdayIst());
        return { year: d.getFullYear(), month: d.getMonth() };
    });
    const [histMinute, setHistMinute] = useState(9 * 60 + 15); // 09:15 IST
    const [isPlaying, setIsPlaying] = useState(false);
    const [playSpeed, setPlaySpeed] = useState(1); // minutes advanced per second
    const histRequestRef = useRef(0);
    const hasChainRef = useRef(false);

    const calDays = useMemo(() => {
        const firstDay = new Date(calYearMonth.year, calYearMonth.month, 1);
        const lastDay = new Date(calYearMonth.year, calYearMonth.month + 1, 0);
        const startDayIndex = (firstDay.getDay() + 6) % 7; // Monday = 0
        const totalDays = lastDay.getDate();

        const days = [];
        for (let i = 0; i < startDayIndex; i++) {
            days.push(null);
        }
        for (let d = 1; d <= totalDays; d++) {
            const dateStr = `${calYearMonth.year}-${String(calYearMonth.month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
            const dayOfWeek = (startDayIndex + d - 1) % 7;
            const isWeekend = dayOfWeek === 5 || dayOfWeek === 6;
            const isExpiry = dayOfWeek === 4;
            days.push({ day: d, dateStr, isWeekend, isExpiry });
        }
        return days;
    }, [calYearMonth]);
    const isAuthenticated = Boolean(user || token);
    const { theme, toggleTheme, isDark } = useTheme();
    const navigate = useNavigate();

    // Option Chain container and ATM strike row refs for auto-centering
    const chainTableContainerRef = useRef(null);
    const atmRowRef = useRef(null);

    // Active Asset & Expiry
    const [selectedCoin, setSelectedCoin] = useState("BTC");
    const [viewMode, setViewMode] = useState("option_chain"); // "option_chain" | "chart"
    const [isStrategyBuilderOpen, setIsStrategyBuilderOpen] = useState(true);

    // Coin, Expiry & Future dropdowns + Ready-Made Strategy Modal
    const [coinDropdownOpen, setCoinDropdownOpen] = useState(false);
    const [expiryDropdownOpen, setExpiryDropdownOpen] = useState(false);
    const [futureDropdownOpen, setFutureDropdownOpen] = useState(false);
    const [readyMadeModalOpen, setReadyMadeModalOpen] = useState(false);
    const [isContractsCollapsed, setIsContractsCollapsed] = useState(false);
    const [isPayoffCollapsed, setIsPayoffCollapsed] = useState(false);
    const coinDropdownRef = useRef(null);
    const expiryDropdownRef = useRef(null);
    const futureDropdownRef = useRef(null);
    useEffect(() => {
        function onClickOutside(e) {
            if (coinDropdownRef.current && !coinDropdownRef.current.contains(e.target)) setCoinDropdownOpen(false);
            if (expiryDropdownRef.current && !expiryDropdownRef.current.contains(e.target)) setExpiryDropdownOpen(false);
            if (futureDropdownRef.current && !futureDropdownRef.current.contains(e.target)) setFutureDropdownOpen(false);
        }
        document.addEventListener("mousedown", onClickOutside);
        return () => document.removeEventListener("mousedown", onClickOutside);
    }, []);

    // Chart Specific Controls
    const [chartInterval, setChartInterval] = useState("15");
    const [chartStyle, setChartStyle] = useState("1"); // "1" = Candles, "8" = Heikin Ashi, "2" = Line
    const [chartStudies, setChartStudies] = useState([
        "STD;EMA",
        "STD;RSI",
        "STD;MACD",
        "STD;Bollinger_Bands",
    ]);

    const toggleStudy = (studyId) => {
        setChartStudies((prev) =>
            prev.includes(studyId) ? prev.filter((s) => s !== studyId) : [...prev, studyId]
        );
    };

    // Live Data State
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState(null);
    const [chainData, setChainData] = useState({
        underlying: "BTC",
        spotPrice: 83025.0,
        spot24hChange: -1.25,
        spot24hVol: 20544000,
        expiries: [],
        activeExpiry: null,
        chain: [],
        totalStrikes: 0,
    });
    const [selectedExpiry, setSelectedExpiry] = useState(null);
    const [hoveredLeg, setHoveredLeg] = useState(null); // { strike, type: 'call' | 'put' }

    // Multi-Leg Strategy Builder State
    const [strategyLegs, setStrategyLegs] = useState([]);

    // Delta Exchange Sizing Unit: "contracts" (e.g. 10 Lots) vs "coins" (e.g. 0.010 BTC)
    const [sizingUnit, setSizingUnit] = useState("contracts");
    const [lastSyncTime, setLastSyncTime] = useState(Date.now());
    const [spotFlash, setSpotFlash] = useState(null); // "up" | "down" | null
    const prevSpotRef = useRef(null);

    // Active coin configuration
    const currentCoinConfig = useMemo(() => {
        return CRYPTO_COINS.find((c) => c.symbol === selectedCoin) || CRYPTO_COINS[0];
    }, [selectedCoin]);

    // Active expiry object from Delta Exchange
    const currentExpiryObj = useMemo(() => {
        return (
            (chainData?.expiries || []).find((e) => e.raw === selectedExpiry) ||
            chainData?.activeExpiry ||
            chainData?.expiries?.[0] ||
            null
        );
    }, [chainData?.expiries, chainData?.activeExpiry, selectedExpiry]);

    const currentExpiryIndex = useMemo(() => {
        if (!chainData?.expiries?.length) return -1;
        return chainData.expiries.findIndex((e) => e.raw === (selectedExpiry || chainData?.activeExpiry?.raw));
    }, [chainData?.expiries, chainData?.activeExpiry, selectedExpiry]);

    const hasPrevExpiry = currentExpiryIndex > 0;
    const hasNextExpiry = currentExpiryIndex >= 0 && currentExpiryIndex < (chainData?.expiries?.length || 0) - 1;

    const handlePrevExpiry = () => {
        if (hasPrevExpiry) {
            setSelectedExpiry(chainData.expiries[currentExpiryIndex - 1].raw);
            setLoading(true);
        }
    };

    const handleNextExpiry = () => {
        if (hasNextExpiry) {
            setSelectedExpiry(chainData.expiries[currentExpiryIndex + 1].raw);
            setLoading(true);
        }
    };

    const getMaturityBadge = (index, exp) => {
        if (index === 0) return { tag: "Today", color: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" };
        if (index === 1) return { tag: "Tomorrow", color: "bg-blue-500/20 text-blue-300 border-blue-500/40" };
        if (index === 2) return { tag: "This Week", color: "bg-cyan-500/20 text-cyan-300 border-cyan-500/40" };
        if (index === 3) return { tag: "Next Week", color: "bg-purple-500/20 text-purple-300 border-purple-500/40" };
        if (index === 4) return { tag: "2 Weeks", color: "bg-indigo-500/20 text-indigo-300 border-indigo-500/40" };
        if (index === 5) return { tag: "Monthly", color: "bg-amber-500/20 text-amber-300 border-amber-500/40" };
        if (index === 6) return { tag: "Quarterly", color: "bg-rose-500/20 text-rose-300 border-rose-500/40" };
        return { tag: `${exp?.dte || 0}d`, color: "bg-gray-500/20 text-gray-300 border-gray-500/40" };
    };

    const [globalMultiplier, setGlobalMultiplier] = useState(1);
    const [payoffTab, setPayoffTab] = useState("chart"); // "chart" | "pnl_table" | "greeks" | "ready_made"
    const [bottomTab, setBottomTab] = useState("positions"); // "positions" | "open_orders" | "stop_orders" | "fills" | "order_history"
    const [mobileTab, setMobileTab] = useState("chain"); // "chain" | "builder" | "positions"

    // Currency Converter State: USD ($) vs INR (₹)
    const [currency, setCurrency] = useState("USD"); // "USD" | "INR"
    const [usdtInrRate, setUsdtInrRate] = useState(96.80); // Live USDT/INR rate (fallback 96.80)
    const [fxLoading, setFxLoading] = useState(false);
    const [fxLastUpdated, setFxLastUpdated] = useState(null);

    // Fetch Real-time USD/USDT to INR Rate
    const fetchInrRate = useCallback(async () => {
        // CoinGecko's public endpoint has no CORS header for browser calls and
        // rate-limits (429) aggressively — it was failing on every poll.
        // open.er-api.com is free, keyless, and sends Access-Control-Allow-Origin: *.
        try {
            setFxLoading(true);
            const res = await fetch("https://open.er-api.com/v6/latest/USD");
            if (res.ok) {
                const data = await res.json();
                if (data?.rates?.INR && data.rates.INR > 50) {
                    setUsdtInrRate(data.rates.INR);
                    setFxLastUpdated(new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
                }
            }
        } catch (e) {
            console.warn("Open ER API USD/INR error:", e.message);
        } finally {
            setFxLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchInrRate();
        // open.er-api.com's rates update roughly every few hours — polling every
        // 5 min is plenty and avoids hammering the free endpoint.
        const fxTimer = setInterval(fetchInrRate, 5 * 60 * 1000);
        return () => clearInterval(fxTimer);
    }, [fetchInrRate]);

    // Format money dynamically based on currency toggle (handles negatives cleanly, e.g. -$0.05)
    const formatMoney = useCallback((amountUsd, decimals = 2) => {
        if (amountUsd == null || isNaN(amountUsd)) return currency === "INR" ? "₹0.00" : "$0.00";
        const isNeg = Number(amountUsd) < 0;
        const absVal = Math.abs(Number(amountUsd));
        if (currency === "INR") {
            const inrVal = absVal * usdtInrRate;
            return `${isNeg ? "-" : ""}₹${Number(inrVal).toLocaleString("en-IN", {
                minimumFractionDigits: decimals,
                maximumFractionDigits: decimals,
            })}`;
        }
        return `${isNeg ? "-" : ""}$${Number(absVal).toLocaleString("en-US", {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
        })}`;
    }, [currency, usdtInrRate]);

    // Compact money formatting (e.g. $85K or ₹82.4L)
    const formatCompactMoney = useCallback((amountUsd) => {
        if (amountUsd == null || isNaN(amountUsd)) return currency === "INR" ? "₹0" : "$0";
        const val = currency === "INR" ? Number(amountUsd) * usdtInrRate : Number(amountUsd);
        const prefix = currency === "INR" ? "₹" : "$";
        const abs = Math.abs(val);

        if (currency === "INR") {
            if (abs >= 1e7) return `${prefix}${(val / 1e7).toFixed(2)}Cr`;
            if (abs >= 1e5) return `${prefix}${(val / 1e5).toFixed(2)}L`;
            if (abs >= 1e3) return `${prefix}${(val / 1e3).toFixed(1)}K`;
            return `${prefix}${val.toFixed(2)}`;
        }
        if (abs >= 1e6) return `${prefix}${(val / 1e6).toFixed(1)}M`;
        if (abs >= 1e3) return `${prefix}${(val / 1e3).toFixed(1)}K`;
        return `${prefix}${val.toFixed(2)}`;
    }, [currency, usdtInrRate]);

    // Target Price Slider State
    const [targetPrice, setTargetPrice] = useState(83025.0);
    const [targetDaysAhead, setTargetDaysAhead] = useState(0); // 0 = today/now, max = expiry
    const [targetIvShift, setTargetIvShift] = useState(0); // Volatility Shift % (-30 to +30)

    // -------------------------------------------------------------
    // STOP LOSS & TAKE PROFIT (RISK MANAGEMENT ENGINE)
    // -------------------------------------------------------------
    const [enableStopLoss, setEnableStopLoss] = useState(true);
    const [slType, setSlType] = useState("mtm_loss"); // "mtm_loss" ($) | "pct_loss" (%) | "spot_price" ($ Spot)
    const [slValue, setSlValue] = useState(150); // $150 default MTM SL
    const [enableTakeProfit, setEnableTakeProfit] = useState(true);
    const [tpType, setTpType] = useState("mtm_profit"); // "mtm_profit" ($) | "pct_profit" (%) | "spot_price" ($ Spot)
    const [tpValue, setTpValue] = useState(300); // $300 default MTM TP
    const [trailingSL, setTrailingSL] = useState(false);
    const [trailStep, setTrailStep] = useState(25);
    const [isSlModalOpen, setIsSlModalOpen] = useState(false); // Controls the Stop Loss Dialog Box modal

    // Specific Buy Leg SL Modal State
    const [activeBuyLegForSl, setActiveBuyLegForSl] = useState(null);
    const [legSlPctInput, setLegSlPctInput] = useState(25);
    const [legTpPctInput, setLegTpPctInput] = useState(50);
    const [legSlEnabled, setLegSlEnabled] = useState(true);
    const [legTpEnabled, setLegTpEnabled] = useState(true);

    // Demo wallet capital (initial $12,810 simulated demo funds)
    const [demoBalance, setDemoBalance] = useState(12810);
    const positionsPanelRef = useRef(null);

    // Positions & Order Management State (Empty until trades are placed / logged in)
    const [positions, setPositions] = useState([]);
    const [stopOrders, setStopOrders] = useState([]);
    const [openOrders, setOpenOrders] = useState([]);
    const [fills, setFills] = useState([]);
    const [orderHistory, setOrderHistory] = useState([]);

    // Modal state for modifying Stop Loss on an existing position / order
    const [editingSlItem, setEditingSlItem] = useState(null);
    const [editSlValue, setEditSlValue] = useState("");
    const [editTpValue, setEditTpValue] = useState("");

    // Notification message
    const [orderSuccessMsg, setOrderSuccessMsg] = useState(null);
    const [saveSuccessMsg, setSaveSuccessMsg] = useState(null);

    // -------------------------------------------------------------
    // 1. FETCH LIVE CRYPTO OPTION CHAIN (DELTA API PROXY)
    // -------------------------------------------------------------
    const fetchOptionChain = useCallback(async (isSilent = false) => {
        // While replaying, stepping the clock shouldn't flash the skeleton once a chain is on screen.
        const silent = isSilent || (historical && hasChainRef.current);
        if (!silent) setLoading(true);
        else setRefreshing(true);
        setError(null);
        const requestId = ++histRequestRef.current;

        if (historical) {
            try {
                const url = `${BACKEND_BASE}/api/crypto/history/chain?underlying=${selectedCoin}&date=${histDate}&time=${minuteToHHMM(histMinute)}${selectedExpiry ? `&expiry=${encodeURIComponent(selectedExpiry)}` : ""}`;
                const res = await fetch(url);
                const data = await res.json().catch(() => ({}));
                if (requestId !== histRequestRef.current) return; // a newer scrub already won
                if (!res.ok) throw new Error(data.error || `HTTP ${res.status}: Failed to load historical chain`);
                setChainData(data);
                hasChainRef.current = (data.chain || []).length > 0;
                setLastSyncTime(Date.now());
                prevSpotRef.current = data.spotPrice;
                // The chosen expiry may have settled by this minute — follow the server's pick.
                if (data.activeExpiry?.raw && data.activeExpiry.raw !== selectedExpiry) setSelectedExpiry(data.activeExpiry.raw);
                if (data.spotPrice && (!targetPrice || targetPrice === 83025.0)) setTargetPrice(data.spotPrice);
            } catch (err) {
                if (requestId !== histRequestRef.current) return;
                setError(err.message);
                setIsPlaying(false);
            } finally {
                if (requestId === histRequestRef.current) {
                    setLoading(false);
                    setRefreshing(false);
                }
            }
            return;
        }

        try {
            const url = `${BACKEND_BASE}/api/crypto/option-chain?underlying=${selectedCoin}${selectedExpiry ? `&expiry=${encodeURIComponent(selectedExpiry)}` : ""}`;
            const res = await fetch(url);
            if (!res.ok) throw new Error(`HTTP ${res.status}: Failed to fetch option chain`);
            const data = await res.json();

            setChainData(data);
            setLastSyncTime(Date.now());
            if (prevSpotRef.current !== null && data.spotPrice) {
                if (data.spotPrice > prevSpotRef.current) {
                    setSpotFlash("up");
                    setTimeout(() => setSpotFlash(null), 1200);
                } else if (data.spotPrice < prevSpotRef.current) {
                    setSpotFlash("down");
                    setTimeout(() => setSpotFlash(null), 1200);
                }
            }
            prevSpotRef.current = data.spotPrice;

            if (!selectedExpiry && data.activeExpiry?.raw) {
                setSelectedExpiry(data.activeExpiry.raw);
            }
            if (data.spotPrice && (!targetPrice || targetPrice === 83025.0)) {
                setTargetPrice(data.spotPrice);
            }
        } catch (err) {
            console.warn("[CryptoStrategy] Delta API Proxy fetch error, fallback to mock generation:", err.message);
            // Fallback generation if local backend is offline
            generateFallbackChain(selectedCoin);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [selectedCoin, selectedExpiry, historical, histDate, histMinute]);

    const generateFallbackChain = (coin) => {
        const spot = coin === "BTC" ? 85289.5 : coin === "ETH" ? 3492.0 : coin === "SOL" ? 156.0 : 2750.0;
        const step = coin === "BTC" ? 200 : coin === "ETH" ? 25 : coin === "SOL" ? 2 : 10;
        const baseStrike = Math.round(spot / step) * step;
        const expiries = [
            { raw: "2026-10-11T12:00:00Z", label: "11 Oct 26", timeToExpiry: "1d:2h:27m", timestamp: Date.now() + 86400000 },
            { raw: "2026-10-12T12:00:00Z", label: "12 Oct 26", timeToExpiry: "2d:2h:27m", timestamp: Date.now() + 172800000 },
            { raw: "2026-10-16T12:00:00Z", label: "16 Oct 26", timeToExpiry: "6d:2h:27m", timestamp: Date.now() + 518400000 },
            { raw: "2026-10-23T12:00:00Z", label: "23 Oct 26", timeToExpiry: "13d:2h:27m", timestamp: Date.now() + 1123200000 },
            { raw: "2026-10-30T12:00:00Z", label: "30 Oct 26", timeToExpiry: "20d:2h:27m", timestamp: Date.now() + 1728000000 },
        ];

        const rows = [];
        for (let i = -15; i <= 15; i++) {
            const strike = baseStrike + i * step;
            const diff = strike - spot;
            const callMark = Math.max(10, Math.round(spot * 0.03 * Math.exp(-diff / (spot * 0.1))));
            const putMark = Math.max(10, Math.round(spot * 0.03 * Math.exp(diff / (spot * 0.1))));

            rows.push({
                strike,
                call: {
                    symbol: `C-${coin}-${strike}`,
                    strike,
                    markPrice: callMark,
                    markIv: 21.5 + Math.abs(i) * 0.4,
                    bidPrice: Math.round(callMark * 0.98),
                    bidIv: 20.8,
                    bidQty: 3.732,
                    askPrice: Math.round(callMark * 1.02),
                    askIv: 22.1,
                    askQty: 2.488,
                    oi: 120 + Math.abs(i) * 15,
                    oiValueUsd: (120 + Math.abs(i) * 15) * spot * 0.05,
                    delta: Math.max(0.05, Math.min(0.95, 0.5 - diff / (spot * 0.2))),
                    oiPercent: Math.min(100, Math.max(15, 80 - Math.abs(i) * 4)),
                },
                put: {
                    symbol: `P-${coin}-${strike}`,
                    strike,
                    markPrice: putMark,
                    markIv: 20.5 + Math.abs(i) * 0.4,
                    bidPrice: Math.round(putMark * 0.98),
                    bidIv: 19.8,
                    bidQty: 3.732,
                    askPrice: Math.round(putMark * 1.02),
                    askIv: 21.2,
                    askQty: 2.488,
                    oi: 140 + Math.abs(i) * 12,
                    oiValueUsd: (140 + Math.abs(i) * 12) * spot * 0.05,
                    delta: Math.min(-0.05, Math.max(-0.95, -0.5 - diff / (spot * 0.2))),
                    oiPercent: Math.min(100, Math.max(15, 85 - Math.abs(i) * 4)),
                }
            });
        }

        setChainData({
            underlying: coin,
            spotPrice: spot,
            spot24hChange: -1.25,
            spot24hVol: 20544000,
            expiries,
            activeExpiry: expiries[0],
            chain: rows,
            totalStrikes: rows.length,
        });
        setTargetPrice(spot);
    };

    useEffect(() => {
        fetchOptionChain();
        if (historical) return undefined; // replay: refetch only when date / time / coin / expiry change
        const timer = setInterval(() => fetchOptionChain(true), 2500);
        return () => clearInterval(timer);
    }, [fetchOptionChain, historical]);

    // Backtester: date bounds from the server, and the replay clock.
    useEffect(() => {
        if (!historical) return undefined;
        let cancelled = false;
        fetch(`${BACKEND_BASE}/api/crypto/history/meta`)
            .then((r) => (r.ok ? r.json() : null))
            .then((m) => {
                if (!cancelled && m?.minDate && m?.maxDate) setHistMeta({ minDate: m.minDate, maxDate: m.maxDate });
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [historical]);

    useEffect(() => {
        if (!historical || !isPlaying) return undefined;
        const timer = setInterval(() => {
            setHistMinute((m) => {
                const next = m + playSpeed;
                if (next >= 1439) {
                    setIsPlaying(false);
                    return 1439;
                }
                return next;
            });
        }, 1000);
        return () => clearInterval(timer);
    }, [historical, isPlaying, playSpeed]);

    const stepHistMinute = (delta) => setHistMinute((m) => Math.min(1439, Math.max(0, m + delta)));
    // -------------------------------------------------------------
    // ATM STRIKE COMPUTATION & AUTO-SCROLL TO CENTER
    // -------------------------------------------------------------
    const atmStrike = useMemo(() => {
        if (!chainData.chain || chainData.chain.length === 0 || !chainData.spotPrice) return null;
        let closest = chainData.chain[0]?.strike;
        let minDiff = Math.abs(closest - chainData.spotPrice);
        for (const row of chainData.chain) {
            const diff = Math.abs(row.strike - chainData.spotPrice);
            if (diff < minDiff) {
                minDiff = diff;
                closest = row.strike;
            }
        }
        return closest;
    }, [chainData.chain, chainData.spotPrice]);

    // Keep ATM Strike centered in the Option Chain table
    useEffect(() => {
        if (!loading && atmRowRef.current && chainTableContainerRef.current) {
            const timer = setTimeout(() => {
                const container = chainTableContainerRef.current;
                const row = atmRowRef.current;
                if (!container || !row) return;
                const rowTop = row.offsetTop;
                const rowHeight = row.offsetHeight;
                const containerHeight = container.clientHeight;
                const targetScrollTop = rowTop - (containerHeight / 2) + (rowHeight / 2);

                container.scrollTo({
                    top: Math.max(0, targetScrollTop),
                    behavior: "smooth",
                });
            }, 150);
            return () => clearTimeout(timer);
        }
    }, [atmStrike, selectedCoin, selectedExpiry, loading]);

    // -------------------------------------------------------------
    // 2. STRATEGY LEGS INTERACTION (HOVER BUY/SELL & ADD/REMOVE)
    // -------------------------------------------------------------
    const handleAddLeg = (option, action = "BUY", priceSource = "MARK") => {
        if (!option) return;
        const expLabel = chainData.activeExpiry?.label || "11 Oct 26";
        setStrategyLegs((prev) =>
            addOrMergeOptionLeg(prev, option, action, priceSource, currentCoinConfig, selectedCoin, expLabel)
        );
        if (!isStrategyBuilderOpen) setIsStrategyBuilderOpen(true);
    };

    const handleSetLegPriceSource = (id, source) => {
        setStrategyLegs((prev) => updateLegPriceSourceInList(prev, id, source));
    };

    const handleRemoveLeg = (id) => {
        setStrategyLegs((prev) => prev.filter((l) => l.id !== id));
    };

    const handleToggleLegSelection = (id) => {
        setStrategyLegs((prev) => prev.map((l) => l.id === id ? { ...l, selected: !l.selected } : l));
    };

    const handleSelectAllLegs = (selected) => {
        setStrategyLegs((prev) => prev.map((l) => ({ ...l, selected })));
    };

    const handleClearAllLegs = () => {
        setStrategyLegs([]);
    };

    // Auto-detect strategy name (e.g. Short Straddle, Bull Call Spread, Iron Condor, Covered Call)
    const detectedStrategyName = useMemo(() => detectCryptoStrategyName(strategyLegs), [strategyLegs]);

    const handleUpdateLegType = (id, newType) => {
        setStrategyLegs((prev) =>
            prev.map((l) => {
                if (l.id !== id) return l;
                if (newType === "FUT") {
                    const futPrice = Number(chainData.futurePrice || chainData.spotPrice || 85000);
                    return {
                        ...l,
                        type: "FUT",
                        strike: futPrice,
                        price: futPrice,
                        markPrice: futPrice,
                        delta: l.action === "BUY" ? 1.0 : -1.0,
                        gamma: 0,
                        theta: 0,
                        vega: 0,
                    };
                }
                const row = (chainData?.chain || []).find((r) => r.strike === l.strike);
                const opt = newType === "CALL" ? row?.call : row?.put;
                const p = opt?.markPrice || l.price;
                return {
                    ...l,
                    type: newType,
                    price: p,
                    markPrice: p,
                    delta: opt?.delta != null ? Number(opt.delta) : (newType === "CALL" ? 0.5 : -0.5),
                    gamma: opt?.gamma != null ? Number(opt.gamma) : l.gamma,
                    theta: opt?.theta != null ? Number(opt.theta) : l.theta,
                    vega: opt?.vega != null ? Number(opt.vega) : l.vega,
                };
            })
        );
    };

    const handleUpdateLegStrike = (id, newStrike) => {
        setStrategyLegs((prev) =>
            prev.map((l) => {
                if (l.id !== id) return l;
                const row = (chainData?.chain || []).find((r) => r.strike === newStrike);
                const opt = l.type === "CALL" ? row?.call : row?.put;
                const p = opt?.markPrice || l.price;
                return {
                    ...l,
                    strike: newStrike,
                    price: p,
                    markPrice: p,
                    delta: opt?.delta != null ? Number(opt.delta) : l.delta,
                    gamma: opt?.gamma != null ? Number(opt.gamma) : l.gamma,
                    theta: opt?.theta != null ? Number(opt.theta) : l.theta,
                    vega: opt?.vega != null ? Number(opt.vega) : l.vega,
                };
            })
        );
    };

    const handleUpdateLegExpiry = (id, newExpiry) => {
        setStrategyLegs((prev) =>
            prev.map((l) => (l.id === id ? { ...l, expiry: newExpiry } : l))
        );
    };

    // Add Future Leg (Delta Exchange Perpetual Future)
    const handleAddFutureLeg = (act = "BUY", customPrice = null) => {
        const futPrice = customPrice != null ? Number(customPrice) : Number(chainData.futurePrice || chainData.spotPrice || 85000);
        const newLeg = buildFutureLeg({
            action: act,
            price: futPrice,
            symbol: chainData.futureSymbol || `${selectedCoin}-PERPETUAL`,
            selectedCoin,
            currentCoinConfig,
        });
        setStrategyLegs((prev) => [...prev, newLeg]);
        if (!isStrategyBuilderOpen) setIsStrategyBuilderOpen(true);
    };

    // Apply full Ready-Made Strategy legs
    const handleApplyReadyMadeLegs = (legs) => {
        if (!legs || legs.length === 0) return;
        setStrategyLegs(legs);
        setPayoffTab("chart");
        if (!isStrategyBuilderOpen) setIsStrategyBuilderOpen(true);
    };

    // 1-Click Delta Exchange Pre-Built Strategy Mapper
    const handleApplyPresetStrategy = (presetKey) => {
        if (!chainData.chain || chainData.chain.length === 0) return;
        const strikes = chainData.chain.map((r) => r.strike).sort((a, b) => a - b);
        let atmIdx = strikes.indexOf(atmStrike);
        if (atmIdx === -1) {
            let minDist = Infinity;
            strikes.forEach((s, idx) => {
                const dist = Math.abs(s - (chainData.spotPrice || 82000));
                if (dist < minDist) {
                    minDist = dist;
                    atmIdx = idx;
                }
            });
        }
        if (atmIdx === -1) atmIdx = Math.floor(strikes.length / 2);

        const getOptionAt = (offset, type) => {
            const idx = Math.max(0, Math.min(strikes.length - 1, atmIdx + offset));
            const row = chainData.chain.find((r) => r.strike === strikes[idx]);
            if (!row) return null;
            return type === "CALL" ? row.call : row.put;
        };

        const newLegs = [];
        const expLabel = chainData.activeExpiry?.label || "11 Oct 26";
        const cVal = currentCoinConfig.defaultLot || 0.001;

        const addPresetLeg = (opt, action, type) => {
            if (!opt) return;
            const markP = opt.markPrice && opt.markPrice > 0 ? opt.markPrice : (opt.bidPrice || opt.askPrice || 100);
            newLegs.push({
                id: `leg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                symbol: opt.symbol || `${type === "CALL" ? "C" : "P"}-${selectedCoin}-${opt.strike}`,
                action,
                type,
                strike: opt.strike,
                expiry: expLabel,
                lots: 1,
                contractValue: cVal,
                price: markP,
                markPrice: markP,
                bidPrice: opt.bidPrice || 0,
                askPrice: opt.askPrice || 0,
                iv: opt.markIv || 25.0,
                delta: opt.delta != null ? Number(opt.delta) : (type === "CALL" ? 0.5 : -0.5),
                gamma: opt.gamma != null ? Number(opt.gamma) : 0.0002,
                theta: opt.theta != null ? Number(opt.theta) : -1.5,
                vega: opt.vega != null ? Number(opt.vega) : 3.0,
                leverage: currentCoinConfig.leverage || "100x",
                selected: true,
                slPct: action === "BUY" ? 25 : null,
                tpPct: action === "BUY" ? 50 : null,
            });
        };

        if (presetKey === "bull_call_spread") {
            addPresetLeg(getOptionAt(0, "CALL"), "BUY", "CALL");
            addPresetLeg(getOptionAt(1, "CALL"), "SELL", "CALL");
        } else if (presetKey === "bear_put_spread") {
            addPresetLeg(getOptionAt(0, "PUT"), "BUY", "PUT");
            addPresetLeg(getOptionAt(-1, "PUT"), "SELL", "PUT");
        } else if (presetKey === "bull_put_spread") {
            addPresetLeg(getOptionAt(0, "PUT"), "SELL", "PUT");
            addPresetLeg(getOptionAt(-1, "PUT"), "BUY", "PUT");
        } else if (presetKey === "bear_call_spread") {
            addPresetLeg(getOptionAt(0, "CALL"), "SELL", "CALL");
            addPresetLeg(getOptionAt(1, "CALL"), "BUY", "CALL");
        } else if (presetKey === "long_straddle") {
            addPresetLeg(getOptionAt(0, "CALL"), "BUY", "CALL");
            addPresetLeg(getOptionAt(0, "PUT"), "BUY", "PUT");
        } else if (presetKey === "short_straddle") {
            addPresetLeg(getOptionAt(0, "CALL"), "SELL", "CALL");
            addPresetLeg(getOptionAt(0, "PUT"), "SELL", "PUT");
        } else if (presetKey === "long_strangle") {
            addPresetLeg(getOptionAt(1, "CALL"), "BUY", "CALL");
            addPresetLeg(getOptionAt(-1, "PUT"), "BUY", "PUT");
        } else if (presetKey === "short_strangle") {
            addPresetLeg(getOptionAt(1, "CALL"), "SELL", "CALL");
            addPresetLeg(getOptionAt(-1, "PUT"), "SELL", "PUT");
        } else if (presetKey === "iron_condor") {
            addPresetLeg(getOptionAt(-2, "PUT"), "BUY", "PUT");
            addPresetLeg(getOptionAt(-1, "PUT"), "SELL", "PUT");
            addPresetLeg(getOptionAt(1, "CALL"), "SELL", "CALL");
            addPresetLeg(getOptionAt(2, "CALL"), "BUY", "CALL");
        } else if (presetKey === "iron_butterfly") {
            addPresetLeg(getOptionAt(-2, "PUT"), "BUY", "PUT");
            addPresetLeg(getOptionAt(0, "PUT"), "SELL", "PUT");
            addPresetLeg(getOptionAt(0, "CALL"), "SELL", "CALL");
            addPresetLeg(getOptionAt(2, "CALL"), "BUY", "CALL");
        }

        if (newLegs.length > 0) {
            setStrategyLegs(newLegs);
            if (!isStrategyBuilderOpen) setIsStrategyBuilderOpen(true);
        }
    };

    const handleUpdateLegAction = (id, newAction) => {
        setStrategyLegs((prev) => updateLegActionInList(prev, id, newAction));
    };

    // Open dedicated % SL/TP modal for a specific BUY leg
    const handleOpenLegSlModal = (leg) => {
        setActiveBuyLegForSl(leg);
        setLegSlPctInput(leg.slPct ?? 25);
        setLegTpPctInput(leg.tpPct ?? 50);
        setLegSlEnabled(leg.slPct !== null && leg.slPct !== undefined);
        setLegTpEnabled(leg.tpPct !== null && leg.tpPct !== undefined);
        setIsSlModalOpen(true);
    };

    // Save % SL/TP for the active BUY leg
    const handleSaveLegSl = () => {
        if (activeBuyLegForSl) {
            setStrategyLegs((prev) =>
                prev.map((l) =>
                    l.id === activeBuyLegForSl.id
                        ? {
                              ...l,
                              slPct: legSlEnabled ? Number(legSlPctInput) : null,
                              tpPct: legTpEnabled ? Number(legTpPctInput) : null,
                          }
                        : l
                )
            );
        }
        setIsSlModalOpen(false);
        setActiveBuyLegForSl(null);
        setOrderSuccessMsg(`✅ Stop Loss / Take Profit % applied to ${activeBuyLegForSl?.symbol || "Buy leg"}!`);
        setTimeout(() => setOrderSuccessMsg(null), 3000);
    };

    const handleUpdateLegLots = (id, delta) => {
        setStrategyLegs((prev) => updateLegLotsInList(prev, id, delta, false));
    };

    const handleSetLegLots = (id, exactLots) => {
        setStrategyLegs((prev) => updateLegLotsInList(prev, id, exactLots, true));
    };

    const handleSetLegCoinQty = (id, coinQty) => {
        setStrategyLegs((prev) => setLegCoinQtyInList(prev, id, coinQty, currentCoinConfig.defaultLot));
    };

    const handleUpdateLegPrice = (id, newPrice) => {
        setStrategyLegs((prev) => prev.map((l) => {
            if (l.id === id) {
                return { ...l, price: Math.max(0.01, Number(newPrice)) };
            }
            return l;
        }));
    };

    // Check if contract is already in active strategy
    const isContractSelected = (strike, type) => {
        return strategyLegs.some(
            (l) => l.strike === strike && l.type?.toLowerCase() === type?.toLowerCase() && l.selected
        );
    };

    // -------------------------------------------------------------
    // 3. PAYOFF CALCULATIONS & METRICS ENGINE
    // -------------------------------------------------------------
    const activeSelectedLegs = useMemo(() => {
        return strategyLegs.filter((l) => l.selected);
    }, [strategyLegs]);

    const payoffMetrics = useMemo(
        () =>
            computeCryptoStrategyPayoff({
                activeLegs: activeSelectedLegs,
                spot: chainData.spotPrice || 83025.0,
                globalMultiplier,
                targetDaysAhead,
                targetIvShift,
                currentCoinConfig,
                selectedCoin,
                chainRows: chainData?.chain || [],
            }),
        [activeSelectedLegs, globalMultiplier, chainData.spotPrice, chainData?.chain, targetDaysAhead, targetIvShift, currentCoinConfig, selectedCoin]
    );

    // Strategy Portfolio Greeks calculation (Delta, Gamma, Theta, Vega)
    const strategyGreeks = useMemo(
        () => computeCryptoPortfolioGreeks(activeSelectedLegs, currentCoinConfig.defaultLot, globalMultiplier),
        [activeSelectedLegs, globalMultiplier, currentCoinConfig]
    );

    // Current PNL at Target Price
    const targetPricePnl = useMemo(() => {
        if (activeSelectedLegs.length === 0) return 0;
        let pnl = 0;
        activeSelectedLegs.forEach((leg) => {
            const coinVolume = computeLegCoinVolume(leg, currentCoinConfig.defaultLot, globalMultiplier);
            pnl += leg.type === "FUT"
                ? computeFuturesLegPnl(leg, coinVolume, targetPrice)
                : computeOptionIntrinsicPnl(leg, coinVolume, targetPrice);
        });
        return pnl;
    }, [activeSelectedLegs, globalMultiplier, targetPrice, currentCoinConfig]);

    // Live portfolio summary across all open positions
    const portfolioSummary = useMemo(() => {
        let totalUnrealizedPnl = 0;
        let totalMarginUsed = 0;
        let totalNotional = 0;

        positions.forEach((pos) => {
            totalUnrealizedPnl += Number(pos.unrealizedPnl || 0);
            totalMarginUsed += Number(pos.margin || 0);
            const cVal = pos.contractValue || (pos.coinSymbol === "BTC" ? 0.001 : 0.01);
            totalNotional += (pos.lots || 1) * cVal * (chainData.spotPrice || 82000);
        });

        return {
            totalUnrealizedPnl,
            totalMarginUsed,
            totalNotional,
            count: positions.length,
        };
    }, [positions, chainData.spotPrice]);

    // Update live positions mark price and unrealized P&L when chainData refreshes
    useEffect(() => {
        if (!chainData?.chain || positions.length === 0) return;
        setPositions((prevPositions) => repriceCryptoPositions(prevPositions, chainData));
    }, [chainData, positions.length]);

    // -------------------------------------------------------------
    // 4. ORDER EXECUTION & STOP LOSS MANAGEMENT ENGINE
    // -------------------------------------------------------------
    const handlePlaceOrder = () => {
        if (activeSelectedLegs.length === 0) return;
        const result = executeCryptoOrder({
            activeSelectedLegs,
            demoBalance,
            payoffMetrics,
            selectedCoin,
            currentCoinConfig,
            globalMultiplier,
            expiryLabel: chainData.activeExpiry?.label || "11 Oct 26",
            spotPrice: chainData.spotPrice || 85000,
            enableStopLoss,
            slType,
            slValue,
            enableTakeProfit,
            tpType,
            tpValue,
            formatMoneyFn: formatMoney,
            formatNumberFn: formatNumber,
        });

        if (!result.ok) {
            setOrderSuccessMsg(`⚠️ ${result.error}`);
            setTimeout(() => setOrderSuccessMsg(null), 4000);
            return;
        }

        // Central Paper Trade Sync to bazaar_sync_guest_positions and crypto wallet
        try {
            const rawPaperPositions = localStorage.getItem(GUEST_POSITIONS_KEY);
            const currentPaperPositions = rawPaperPositions ? JSON.parse(rawPaperPositions) : [];
            const rawCryptoWallet = localStorage.getItem(GUEST_CRYPTO_WALLET_KEY);
            const currentCryptoWallet = rawCryptoWallet ? JSON.parse(rawCryptoWallet) : { balance: 10000, margin_utilized: 0 };

            const updatedPaperPositions = [...currentPaperPositions, ...result.paperTradeEntries];
            localStorage.setItem(GUEST_POSITIONS_KEY, JSON.stringify(updatedPaperPositions));

            const totalBlocked = result.paperTradeEntries.reduce((s, p) => s + (p.margin_blocked || 0), 0);
            const updatedCryptoWallet = {
                balance: Math.max(0, (currentCryptoWallet.balance || 10000) - result.fundsNeeded),
                margin_utilized: (currentCryptoWallet.margin_utilized || 0) + totalBlocked,
            };
            localStorage.setItem(GUEST_CRYPTO_WALLET_KEY, JSON.stringify(updatedCryptoWallet));
        } catch (syncErr) {
            console.warn("Paper trade sync warning:", syncErr.message);
        }

        setPositions((prev) => [...result.newPositions, ...prev]);
        setStopOrders((prev) => [...result.newStopOrders, ...prev]);
        setFills((prev) => [...result.newFills, ...prev]);
        setOrderHistory((prev) => [...result.newHistory, ...prev]);
        setDemoBalance(result.nextBalance);

        // Automatically switch to positions tab so user sees their executed order immediately
        setBottomTab("positions");
        setMobileTab("positions");

        setOrderSuccessMsg(
            `Order Executed! ${activeSelectedLegs.length} position(s) opened in Delta Simulator & Paper Trade Workstation. Funds Required: ${formatMoney(result.fundsNeeded)} (Margin: ${formatMoney(payoffMetrics.orderMargin || 0)})`
        );
        setTimeout(() => setOrderSuccessMsg(null), 8000);

        // Smooth scroll to positions panel
        setTimeout(() => {
            if (positionsPanelRef.current) {
                positionsPanelRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
            }
        }, 150);
    };

    // Market Close Individual Position
    const handleClosePosition = (posId) => {
        const result = closeCryptoPosition({
            positions,
            stopOrders,
            demoBalance,
            posId,
            formatNumberFn: formatNumber,
        });
        if (!result.ok) return;

        setPositions(result.nextPositions);
        setStopOrders(result.nextStopOrders);
        setDemoBalance(result.nextBalance);
        setFills((prev) => [result.fill, ...prev]);
        setOrderHistory((prev) => [result.historyEntry, ...prev]);

        setOrderSuccessMsg(
            `Position ${result.closedPosition.symbol} closed at $${formatNumber(result.closedPosition.markPrice)} (Realized: ${
                result.realizedPnl >= 0 ? "+" : ""
            }$${formatNumber(result.realizedPnl)})`
        );
        setTimeout(() => setOrderSuccessMsg(null), 4000);
    };

    // Market Close All Open Positions
    const handleCloseAllPositions = () => {
        const result = closeAllCryptoPositions({
            positions,
            demoBalance,
            formatNumberFn: formatNumber,
        });
        if (!result.ok) return;

        setDemoBalance(result.nextBalance);
        setPositions(result.nextPositions);
        setStopOrders(result.nextStopOrders);
        setFills((prev) => [...result.newFills, ...prev]);
        setOrderHistory((prev) => [...result.newHistory, ...prev]);

        setOrderSuccessMsg(`✅ Closed all ${result.closedCount} position(s). Total Realized PnL: ${result.totalPnl >= 0 ? "+" : ""}$${formatNumber(result.totalPnl)}`);
        setTimeout(() => setOrderSuccessMsg(null), 5000);
    };

    // Cancel a Stop Order
    const handleCancelStopOrder = (soId) => {
        setStopOrders((prev) => prev.filter((so) => so.id !== soId));
        setPositions((prev) =>
            prev.map((p) => (p.stopOrderId === soId ? { ...p, slTrigger: "None (Cancelled)" } : p))
        );
        setOrderSuccessMsg(`Stop Order ${soId} cancelled.`);
        setTimeout(() => setOrderSuccessMsg(null), 3000);
    };

    // Open Edit Stop Loss Modal
    const handleOpenEditSlModal = (item) => {
        setEditingSlItem(item);
        setEditSlValue(item.slTrigger || "");
        setEditTpValue(item.tpTrigger || "");
    };

    // Save Modified Stop Loss
    const handleSaveEditSl = () => {
        if (!editingSlItem) return;
        setPositions((prev) =>
            prev.map((p) =>
                p.id === editingSlItem.id
                    ? { ...p, slTrigger: editSlValue || p.slTrigger, tpTrigger: editTpValue || p.tpTrigger }
                    : p
            )
        );
        setStopOrders((prev) =>
            prev.map((so) =>
                so.posId === editingSlItem.id || so.id === editingSlItem.stopOrderId
                    ? { ...so, condition: `Updated SL Trigger: ${editSlValue}` }
                    : so
            )
        );
        setEditingSlItem(null);
        setOrderSuccessMsg("✅ Stop Loss / Target updated successfully!");
        setTimeout(() => setOrderSuccessMsg(null), 3000);
    };

    return (
        <div className="min-h-screen bg-[#0b0e14] text-gray-200 font-sans selection:bg-amber-500/30 selection:text-amber-200">
            {/* ------------------------------------------------------------- */}
            {/* 1. UNIFIED CRYPTO STRATEGY BUILDER HEADER & TOOLBAR           */}
            {/* ------------------------------------------------------------- */}
            <div className="bg-[#0e121b] border-b border-[#1f2433] px-3 lg:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shadow-md">
                {/* Left: Page Title, View Mode & Coin Switcher */}
                <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2 pr-2 border-r border-[#1f2535]">
                        <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-amber-500 via-orange-500 to-yellow-400 flex items-center justify-center shadow-md shadow-amber-900/40">
                            <span className="text-gray-950 font-black text-sm">Δ</span>
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h1 className="font-extrabold text-sm lg:text-base text-white tracking-tight">
                                    {historical ? "Crypto Options Backtester" : "Crypto Strategy Builder"}
                                </h1>
                                {historical ? (
                                    <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/40 text-[0.625rem] font-bold uppercase tracking-wider inline-flex items-center gap-1 shadow-xs">
                                        <FiClock size={10} />
                                        <span>Historical Replay</span>
                                    </span>
                                ) : (
                                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[0.5625rem] font-black uppercase tracking-wider inline-flex items-center gap-1 shadow-xs">
                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping shrink-0" />
                                        <span>LIVE CRYPTO FEED</span>
                                    </span>
                                )}
                            </div>
                            <div className="text-[0.625rem] text-gray-400 font-medium">
                                {historical
                                    ? "Real 1-min crypto history • Payoff & Greeks at any past minute"
                                    : "Bazaar Sync Crypto Feed • Real-Time Greeks & Payoff"}
                            </div>
                        </div>
                    </div>

                    {/* Option Chain / Chart Segment View (the chart is a live widget — hidden in the backtester) */}
                    <div className={`${historical ? "hidden" : "flex"} rounded-lg bg-[#151926] p-0.5 border border-[#252b3d] shadow-inner`}>
                        <button
                            onClick={() => setViewMode("option_chain")}
                            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-md transition-all ${
                                viewMode === "option_chain"
                                    ? "bg-amber-500 text-black font-extrabold shadow-sm ring-1 ring-amber-400/50"
                                    : "text-gray-400 hover:text-gray-200 hover:bg-[#1a2030]"
                            }`}
                            title="Crypto Options Matrix"
                        >
                            <FiGrid size={13} />
                            <span>Option Chain</span>
                        </button>
                        <button
                            onClick={() => setViewMode("chart")}
                            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-md transition-all ${
                                viewMode === "chart"
                                    ? "bg-amber-500 text-black font-extrabold shadow-sm ring-1 ring-amber-400/50"
                                    : "text-gray-400 hover:text-gray-200 hover:bg-[#1a2030]"
                            }`}
                            title="Interactive TradingView Chart with All Tools & Indicators"
                        >
                            <FiBarChart2 size={13} />
                            <span>Chart</span>
                        </button>
                    </div>

                    {/* Coin Selector Pills */}
                    <div className="flex items-center gap-1.5">
                        {coinList.map((coin) => (
                            <button
                                key={coin.symbol}
                                onClick={() => {
                                    if (selectedCoin !== coin.symbol) {
                                        setSelectedCoin(coin.symbol);
                                        setSelectedExpiry(null);
                                        setLoading(true);
                                    }
                                }}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                                    selectedCoin === coin.symbol
                                        ? "bg-amber-500/15 text-amber-300 border-amber-500/60 shadow-sm ring-1 ring-amber-500/40"
                                        : "bg-[#151926] text-gray-400 border-[#252b3d] hover:border-gray-600 hover:text-gray-200"
                                }`}
                            >
                                <span className={coin.color}>{coin.icon}</span>
                                <span>{coin.symbol}</span>
                                {coin.badge && (
                                    <span className="text-[0.5625rem] px-1 py-0.2 rounded bg-amber-500 text-black font-extrabold">
                                        {coin.badge}
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>
                </div>

                {/* Middle: Expiry Date Dropdown + Delta Perpetual Future + Ready-Made Strategies */}
                <div className="flex flex-wrap items-center gap-2">
                    {/* 1. EXPIRY DROPDOWN SELECTOR (All 7 Delta Maturities) */}
                    <div className="relative" ref={expiryDropdownRef}>
                        <div className="flex items-center rounded-lg bg-[#151926] border border-[#2b344a] p-0.5 shadow-sm">
                            <button
                                onClick={handlePrevExpiry}
                                disabled={!hasPrevExpiry}
                                className="p-1.5 rounded text-gray-400 hover:text-white hover:bg-[#1f2638] disabled:opacity-30 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed transition"
                                title="Previous Expiry"
                            >
                                <FiChevronLeft size={13} />
                            </button>

                            <button
                                onClick={() => setExpiryDropdownOpen(!expiryDropdownOpen)}
                                className="flex items-center gap-2 px-2.5 py-1 text-xs font-bold text-white hover:bg-[#1c2233] rounded transition cursor-pointer"
                                title="Select Crypto Expiry Date"
                            >
                                <FiCalendar size={13} className="text-amber-400 shrink-0" />
                                <span className="font-mono">
                                    {currentExpiryObj?.label || selectedExpiry || "Select Expiry"}
                                </span>
                                {currentExpiryIndex >= 0 && (
                                    <span className={`text-[0.625rem] px-1.5 py-0.2 rounded font-extrabold border ${getMaturityBadge(currentExpiryIndex, currentExpiryObj).color}`}>
                                        {getMaturityBadge(currentExpiryIndex, currentExpiryObj).tag}
                                    </span>
                                )}
                                <FiChevronDown
                                    size={13}
                                    className={`text-gray-400 transition-transform duration-200 ${expiryDropdownOpen ? "rotate-180" : ""}`}
                                />
                            </button>

                            <button
                                onClick={handleNextExpiry}
                                disabled={!hasNextExpiry}
                                className="p-1.5 rounded text-gray-400 hover:text-white hover:bg-[#1f2638] disabled:opacity-30 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed transition"
                                title="Next Expiry"
                            >
                                <FiChevronRight size={13} />
                            </button>
                        </div>

                        {/* Dropdown Menu displaying all Delta maturities */}
                        {expiryDropdownOpen && (
                            <div className="absolute left-0 mt-1.5 w-80 bg-[#111420] border border-[#2b344a] rounded-xl shadow-2xl p-2 z-40 animate-in fade-in zoom-in-95 duration-100">
                                <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[#1f2638] text-[0.6875rem]">
                                    <span className="font-extrabold text-gray-300 uppercase tracking-wider flex items-center gap-1.5">
                                        <FiCalendar size={12} className="text-amber-400" />
                                        Crypto Expiries
                                    </span>
                                    <span className="text-[0.625rem] text-gray-400 font-mono">
                                        {chainData.expiries?.length || 0} Maturities
                                    </span>
                                </div>

                                <div className="max-h-64 overflow-y-auto py-1 custom-scrollbar space-y-1">
                                    {chainData.expiries && chainData.expiries.length > 0 ? (
                                        chainData.expiries.map((exp, idx) => {
                                            const isSelected = exp.raw === selectedExpiry;
                                            const badge = getMaturityBadge(idx, exp);
                                            return (
                                                <button
                                                    key={exp.raw}
                                                    onClick={() => {
                                                        setSelectedExpiry(exp.raw);
                                                        setLoading(true);
                                                        setExpiryDropdownOpen(false);
                                                    }}
                                                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs transition cursor-pointer text-left ${
                                                        isSelected
                                                            ? "bg-amber-500/15 text-amber-300 font-bold border border-amber-500/40"
                                                            : "text-gray-300 hover:bg-[#181d2c] hover:text-white"
                                                    }`}
                                                >
                                                    <div className="flex items-center gap-2">
                                                        <span className={`text-[0.625rem] px-1.5 py-0.5 rounded font-extrabold border ${badge.color}`}>
                                                            {badge.tag}
                                                        </span>
                                                        <span className="font-mono font-semibold">{exp.label}</span>
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-[0.625rem] text-gray-400 font-mono">
                                                            {exp.dte != null ? `${exp.dte} DTE` : ""}
                                                        </span>
                                                        {isSelected && <FiCheck size={14} className="text-amber-400" />}
                                                    </div>
                                                </button>
                                            );
                                        })
                                    ) : (
                                        <div className="p-3 text-center text-xs text-gray-400">Loading expiries...</div>
                                    )}
                                </div>

                                <div className="px-2.5 py-1.5 border-t border-[#1f2638] text-[0.625rem] text-gray-400 flex items-center justify-between">
                                    <span>Settles at 5:30 PM IST (12:00 UTC)</span>
                                    <span className="text-amber-400 font-mono font-bold">Delta Ex</span>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* 2. DELTA PERPETUAL FUTURE DROPDOWN */}
                    <div className="relative" ref={futureDropdownRef}>
                        <button
                            onClick={() => setFutureDropdownOpen(!futureDropdownOpen)}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                                futureDropdownOpen
                                    ? "bg-purple-900/40 text-purple-200 border-purple-500/70 shadow-sm ring-1 ring-purple-500/40"
                                    : "bg-[#151926] text-purple-300 border-purple-500/40 hover:border-purple-400 hover:bg-[#1a1f33]"
                            }`}
                            title="Crypto Perpetual Futures (Long/Short 100x)"
                        >
                            <span className="px-1.5 py-0.2 rounded bg-purple-500/30 text-purple-300 text-[0.625rem] font-black uppercase">
                                FUT
                            </span>
                            <span className="font-mono">
                                {formatMoney(chainData.futurePrice || chainData.spotPrice, 1)}
                            </span>
                            {chainData.futureBasis != null && (
                                <span className={`text-[0.625rem] font-mono hidden sm:inline ${
                                    chainData.futureBasis >= 0 ? "text-emerald-400" : "text-rose-400"
                                }`}>
                                    ({chainData.futureBasis >= 0 ? "+" : ""}{formatMoney(chainData.futureBasis, 1)})
                                </span>
                            )}
                            <FiChevronDown size={13} className={`transition-transform duration-200 ${futureDropdownOpen ? "rotate-180" : ""}`} />
                        </button>

                        {futureDropdownOpen && (
                            <div className="absolute left-0 mt-1.5 w-80 bg-[#111420] border border-purple-500/40 rounded-xl shadow-2xl p-3 z-40 animate-in fade-in zoom-in-95 duration-100 space-y-3">
                                <div className="flex items-center justify-between border-b border-[#1f2638] pb-2">
                                    <div>
                                        <div className="flex items-center gap-1.5">
                                            <span className="font-extrabold text-xs text-white">
                                                {chainData.futureSymbol || `${selectedCoin}USD`} Perpetual
                                            </span>
                                            <span className="text-[0.5625rem] px-1 py-0.2 rounded bg-purple-500/30 text-purple-300 font-bold">
                                                100x
                                            </span>
                                        </div>
                                        <div className="text-[0.625rem] text-gray-400">Bazaar Sync Crypto Derivatives</div>
                                    </div>
                                    <div className="text-right">
                                        <div className="font-mono font-bold text-xs text-purple-300">
                                            {formatMoney(chainData.futurePrice || chainData.spotPrice, 2)}
                                        </div>
                                        <div className={`text-[0.625rem] font-mono ${
                                            (chainData.future24hChange || chainData.spot24hChange) >= 0 ? "text-emerald-400" : "text-rose-400"
                                        }`}>
                                            {(chainData.future24hChange || chainData.spot24hChange) >= 0 ? "+" : ""}
                                            {Number(chainData.future24hChange || chainData.spot24hChange || 0).toFixed(2)}%
                                        </div>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-2 text-[0.6875rem] font-mono bg-[#0c0f18] p-2 rounded-lg border border-[#1d2335]">
                                    <div>
                                        <span className="text-gray-400 text-[0.625rem] block">Basis (Fut - Spot)</span>
                                        <span className={chainData.futureBasis >= 0 ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                                            {chainData.futureBasis != null ? formatMoney(chainData.futureBasis, 2) : "—"}
                                        </span>
                                    </div>
                                    <div>
                                        <span className="text-gray-400 text-[0.625rem] block">Delta & Leverage</span>
                                        <span className="text-white font-bold">Δ ±1.0 • 100x</span>
                                    </div>
                                </div>

                                <div className="space-y-1.5 pt-1">
                                    <span className="text-[0.625rem] font-bold text-gray-400 uppercase tracking-wider block">
                                        Add Future Leg to Strategy:
                                    </span>
                                    <div className="grid grid-cols-2 gap-2">
                                        <button
                                            onClick={() => {
                                                handleAddFutureLeg("BUY", chainData.futurePrice);
                                                setFutureDropdownOpen(false);
                                            }}
                                            className="py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition cursor-pointer text-center flex items-center justify-center gap-1 shadow-sm"
                                        >
                                            <span>+ Long Future</span>
                                        </button>
                                        <button
                                            onClick={() => {
                                                handleAddFutureLeg("SELL", chainData.futurePrice);
                                                setFutureDropdownOpen(false);
                                            }}
                                            className="py-2 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs transition cursor-pointer text-center flex items-center justify-center gap-1 shadow-sm"
                                        >
                                            <span>+ Short Future</span>
                                        </button>
                                    </div>
                                </div>

                                <div className="text-[0.625rem] text-gray-400 bg-purple-950/20 p-2 rounded border border-purple-500/20">
                                    💡 Combine Futures with Options for Covered Calls, Protective Puts & Delta Neutral spreads.
                                </div>
                            </div>
                        )}
                    </div>

                    {/* 3. READY-MADE STRATEGY CATALOG BUTTON */}
                    <button
                        onClick={() => setReadyMadeModalOpen(true)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer bg-gradient-to-r from-amber-500/15 via-orange-500/15 to-yellow-500/15 text-amber-300 border-amber-500/50 hover:border-amber-400 hover:bg-amber-500/25 shadow-sm"
                        title="Open Ready-Made Crypto Strategy Catalog"
                    >
                        <FiZap size={13} className="text-amber-400 animate-pulse" />
                        <span>Ready-Made</span>
                        <span className="text-[0.5625rem] px-1 py-0.2 rounded bg-amber-500 text-black font-extrabold">
                            18+
                        </span>
                    </button>
                </div>

                {/* Right: USD/INR Converter, Demo Wallet, Live Spot Index & Strategy Builder Toggle */}
                <div className="flex items-center gap-2 lg:gap-3">
                    {/* USD ($) <-> INR (₹) Converter Toggle Button */}
                    <div className="flex items-center bg-[#131722] p-0.5 rounded-lg border border-[#2b344a] shadow-xs">
                        <button
                            onClick={() => setCurrency("USD")}
                            className={`px-2.5 py-1 rounded-md text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${
                                currency === "USD"
                                    ? "bg-amber-500 text-black font-bold shadow-sm"
                                    : "text-gray-400 hover:text-gray-200"
                            }`}
                            title="View all prices in US Dollars ($)"
                        >
                            <span>$ USD</span>
                        </button>
                        <button
                            onClick={() => setCurrency("INR")}
                            className={`px-2.5 py-1 rounded-md text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${
                                currency === "INR"
                                    ? "bg-emerald-600 text-white shadow-sm"
                                    : "text-gray-400 hover:text-gray-200"
                            }`}
                            title={`Convert and view in Indian Rupees (₹) @ ₹${usdtInrRate.toFixed(2)}/USD`}
                        >
                            <span>₹ INR</span>
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
                        </button>
                    </div>

                    {/* Real-time Rupee Rate Pill */}
                    <div
                        onClick={fetchInrRate}
                        className="hidden xl:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#141926] border border-emerald-500/30 text-[0.6875rem] font-mono cursor-pointer hover:border-emerald-400/60 transition-all"
                        title={`Live FX Rate: 1 USD = ₹${usdtInrRate.toFixed(2)} (Click to refresh)`}
                    >
                        <span className="text-gray-400">1$ =</span>
                        <strong className="text-emerald-400 font-bold">₹{usdtInrRate.toFixed(2)}</strong>
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                fetchInrRate();
                            }}
                            className={`text-gray-400 hover:text-emerald-300 ${fxLoading ? "animate-spin" : ""}`}
                            title="Refresh Live Exchange Rate"
                        >
                            <FiRefreshCw size={10} />
                        </button>
                    </div>

                    {/* User Auth Buttons or Profile indicator */}
                    {user || token ? (
                        <div className="flex items-center gap-2">
                            <button
                                onClick={() => navigate("/profile")}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1a1f2c] hover:bg-[#252c3e] text-amber-300 border border-amber-500/30 text-xs font-bold transition cursor-pointer"
                                title="My Account Profile"
                            >
                                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                                <span className="max-w-[80px] truncate">{user?.name || user?.email?.split("@")[0] || "Trader"}</span>
                            </button>
                        </div>
                    ) : (
                        <div className="flex items-center gap-1.5">
                            <button
                                onClick={() => navigate(`/login?mode=signup&redirect=${selfPath}`)}
                                className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md shadow-emerald-950/40 transition cursor-pointer hover:scale-[1.02]"
                            >
                                Sign Up
                            </button>
                            <button
                                onClick={() => navigate(`/login?mode=login&redirect=${selfPath}`)}
                                className="px-3.5 py-1.5 rounded-lg bg-[#191e2c] hover:bg-emerald-500/10 text-emerald-400 hover:text-emerald-300 border border-emerald-500/40 text-xs font-bold transition cursor-pointer hover:scale-[1.02]"
                            >
                                Log In
                            </button>
                        </div>
                    )}

                    {/* Reload Wallet Button */}
                    <button
                        onClick={() => {
                            if (window.confirm("Reset demo trading wallet balance back to $12,810?")) {
                                setDemoBalance(12810);
                            }
                        }}
                        className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1a1f2c] hover:bg-[#252c3e] text-amber-300 border border-amber-500/30 text-xs font-bold transition-all cursor-pointer shadow-xs"
                        title="Demo Trading Balance (Click to Reset to $12,810)"
                    >
                        <FiDollarSign size={12} className="text-amber-400" />
                        <span>{formatMoney(demoBalance, 0)}</span>
                    </button>

                    {/* Strategy Builder Toggle Button */}
                    <button
                        onClick={() => setIsStrategyBuilderOpen(!isStrategyBuilderOpen)}
                        className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all shadow-md ${
                            isStrategyBuilderOpen
                                ? "bg-amber-500 text-black font-bold shadow-amber-900/30"
                                : "bg-[#1c2233] text-gray-300 hover:text-white border border-[#2d364f]"
                        }`}
                    >
                        <FiLayers size={14} />
                        <span>Strategy Builder</span>
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    </button>
                </div>
            </div>

            {/* Historical replay bar: pick a past date, scrub / play the IST clock */}
            {historical && (
                <div className="bg-[#0e121b] border-b border-[#1f2433] px-3 lg:px-6 py-2.5 space-y-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                        {/* Interactive Replay Calendar with Weekend OFF and Expiry EXP Badges */}
                        <div className="relative">
                            <button
                                type="button"
                                onClick={() => setShowCalendarModal((v) => !v)}
                                className="flex items-center gap-2 rounded-lg border border-[#2b344a] bg-[#131722] hover:bg-[#1a2030] px-3 py-1.5 text-xs font-semibold text-gray-200 transition cursor-pointer shadow-xs"
                                title="Pick historical date (Saturdays/Sundays marked OFF, Fridays marked EXP)"
                            >
                                <FiCalendar className="text-amber-400" size={13} />
                                <span className="font-mono font-bold text-amber-300">{histDate}</span>
                                <FiChevronDown size={12} className={`text-gray-400 transition-transform ${showCalendarModal ? "rotate-180 text-amber-400" : ""}`} />
                            </button>

                            {showCalendarModal && (
                                <>
                                    <div className="fixed inset-0 z-40" onClick={() => setShowCalendarModal(false)} />
                                    <div className="absolute left-0 top-full mt-2 z-50 w-76 rounded-2xl border border-[#2b344a] bg-[#0f1422] p-3 shadow-2xl backdrop-blur-xl animate-in fade-in zoom-in-95 font-sans">
                                        {/* Month Navigation */}
                                        <div className="flex items-center justify-between pb-2 mb-2 border-b border-[#1f2638]">
                                            <button
                                                type="button"
                                                onClick={() => setCalYearMonth((prev) => {
                                                    const newMonth = prev.month === 0 ? 11 : prev.month - 1;
                                                    const newYear = prev.month === 0 ? prev.year - 1 : prev.year;
                                                    return { year: newYear, month: newMonth };
                                                })}
                                                className="p-1 rounded-lg hover:bg-[#1a2133] text-gray-400 hover:text-white cursor-pointer"
                                            >
                                                <FiChevronLeft size={14} />
                                            </button>
                                            <span className="text-xs font-bold font-mono text-gray-200">
                                                {new Date(calYearMonth.year, calYearMonth.month).toLocaleDateString("en-US", { month: "short", year: "numeric" })}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => setCalYearMonth((prev) => {
                                                    const newMonth = prev.month === 11 ? 0 : prev.month + 1;
                                                    const newYear = prev.month === 11 ? prev.year + 1 : prev.year;
                                                    return { year: newYear, month: newMonth };
                                                })}
                                                className="p-1 rounded-lg hover:bg-[#1a2133] text-gray-400 hover:text-white cursor-pointer"
                                            >
                                                <FiChevronRight size={14} />
                                            </button>
                                        </div>

                                        {/* Day of week headers */}
                                        <div className="grid grid-cols-7 gap-1 text-center text-[0.625rem] font-bold text-gray-400 mb-1">
                                            {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d, i) => (
                                                <div key={d} className={i >= 5 ? "text-rose-400/80" : ""}>{d}</div>
                                            ))}
                                        </div>

                                        {/* Days Grid */}
                                        <div className="grid grid-cols-7 gap-1 text-xs">
                                            {calDays.map((cell, idx) => {
                                                if (!cell) return <div key={`empty-${idx}`} />;
                                                const isSelected = cell.dateStr === histDate;
                                                const isPast = cell.dateStr < histMeta.minDate || cell.dateStr > histMeta.maxDate;
                                                return (
                                                    <button
                                                        key={cell.dateStr}
                                                        type="button"
                                                        disabled={isPast}
                                                        onClick={() => {
                                                            setIsPlaying(false);
                                                            setSelectedExpiry(null);
                                                            hasChainRef.current = false;
                                                            setHistDate(cell.dateStr);
                                                            setShowCalendarModal(false);
                                                        }}
                                                        className={`relative flex items-center justify-center h-8 rounded-lg font-mono text-xs transition cursor-pointer ${
                                                            isSelected
                                                                ? "bg-amber-500 text-black font-extrabold ring-2 ring-amber-400 shadow-md"
                                                                : isPast
                                                                ? "text-gray-600 cursor-not-allowed"
                                                                : cell.isWeekend
                                                                ? "text-rose-400/80 hover:bg-[#1f283d]"
                                                                : "hover:bg-[#1f283d] text-gray-300 hover:text-white"
                                                        }`}
                                                    >
                                                        <span>{cell.day}</span>
                                                        {cell.isWeekend && !isSelected && (
                                                            <span className="absolute -top-1 -right-0.5 rounded px-0.5 text-[0.4375rem] font-extrabold uppercase text-rose-400 bg-rose-950/90 border border-rose-900/50 leading-none">
                                                                OFF
                                                            </span>
                                                        )}
                                                        {cell.isExpiry && !isSelected && !cell.isWeekend && (
                                                            <span className="absolute -top-1 -right-0.5 rounded px-0.5 text-[0.4375rem] font-extrabold uppercase text-emerald-300 bg-emerald-950 border border-emerald-800 leading-none">
                                                                EXP
                                                            </span>
                                                        )}
                                                    </button>
                                                );
                                            })}
                                        </div>

                                        {/* Legend & Manual Input */}
                                        <div className="mt-2.5 pt-2 border-t border-[#1f2638] flex items-center justify-between text-[0.625rem] text-gray-400">
                                            <div className="flex items-center gap-2">
                                                <span className="flex items-center gap-1">
                                                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                                                    EXP (Expiry)
                                                </span>
                                                <span className="flex items-center gap-1">
                                                    <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                                                    OFF (Weekend)
                                                </span>
                                            </div>
                                            <input
                                                type="date"
                                                value={histDate}
                                                min={histMeta.minDate}
                                                max={histMeta.maxDate}
                                                onChange={(e) => {
                                                    if (!e.target.value) return;
                                                    setIsPlaying(false);
                                                    setSelectedExpiry(null);
                                                    hasChainRef.current = false;
                                                    setHistDate(e.target.value);
                                                    setShowCalendarModal(false);
                                                }}
                                                className="bg-transparent font-mono text-[0.625rem] text-amber-300 outline-none w-20 [color-scheme:dark]"
                                            />
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>

                        <div className="flex items-center gap-1">
                            {[[-60, "-1h"], [-15, "-15m"], [-1, "-1m"]].map(([d, l]) => (
                                <button key={l} onClick={() => stepHistMinute(d)} className="rounded-md border border-[#2b344a] bg-[#151926] px-2 py-1 font-semibold text-gray-300 hover:text-white hover:border-gray-500 cursor-pointer">
                                    {l}
                                </button>
                            ))}
                            <span className="mx-1 rounded-md border border-amber-500/50 bg-amber-950/40 px-2.5 py-1 font-mono font-bold text-amber-300 tabular-nums">
                                {minuteToHHMM(histMinute)} IST
                            </span>
                            {[[1, "+1m"], [15, "+15m"], [60, "+1h"]].map(([d, l]) => (
                                <button key={l} onClick={() => stepHistMinute(d)} className="rounded-md border border-[#2b344a] bg-[#151926] px-2 py-1 font-semibold text-gray-300 hover:text-white hover:border-gray-500 cursor-pointer">
                                    {l}
                                </button>
                            ))}
                        </div>

                        <button
                            onClick={() => setIsPlaying((p) => !p)}
                            disabled={histMinute >= 1439}
                            className={`flex items-center gap-1.5 rounded-lg px-3 py-1 font-bold cursor-pointer disabled:opacity-40 ${
                                isPlaying ? "bg-rose-600 text-white hover:bg-rose-500" : "bg-amber-500 text-black hover:bg-amber-400"
                            }`}
                        >
                            {isPlaying ? "❚❚ Pause" : "▶ Play"}
                        </button>
                        <ThemeSelect
                            value={playSpeed}
                            onChange={(e) => setPlaySpeed(Number(e.target.value))}
                            className="rounded-lg border border-line bg-surface-raised px-2 py-1 font-semibold text-fg"
                            title="Replay speed (minutes per second)"
                            aria-label="Replay speed"
                        >
                            {[1, 2, 5, 10, 30].map((v) => (
                                <option key={v} value={v}>{v}x</option>
                            ))}
                        </ThemeSelect>

                        <span className="ml-auto text-[0.6875rem] text-gray-500">
                            Source: Historical mark price (1-min) · IV/Greeks solved from mark · bid/ask/OI not recorded
                        </span>
                    </div>
                    <input
                        type="range"
                        min={0}
                        max={1439}
                        value={histMinute}
                        onChange={(e) => setHistMinute(Number(e.target.value))}
                        className="w-full accent-amber-500 cursor-pointer"
                        aria-label="Replay time of day (IST)"
                    />
                </div>
            )}

            {/* Mobile Tab Navigator */}
            <div className="lg:hidden flex border-b border-[#232733] bg-[#121622] text-xs font-bold">
                <button
                    onClick={() => setMobileTab("chain")}
                    className={`flex-1 py-2.5 text-center border-b-2 ${
                        mobileTab === "chain" ? "border-amber-500 text-amber-400 bg-amber-500/10" : "border-transparent text-gray-400"
                    }`}
                >
                    {viewMode === "chart" ? "Chart" : "Option Chain"}
                </button>
                <button
                    onClick={() => setMobileTab("builder")}
                    className={`flex-1 py-2.5 text-center border-b-2 ${
                        mobileTab === "builder" ? "border-amber-500 text-amber-400 bg-amber-500/10" : "border-transparent text-gray-400"
                    }`}
                >
                    Builder ({activeSelectedLegs.length})
                </button>
                <button
                    onClick={() => setMobileTab("positions")}
                    className={`flex-1 py-2.5 text-center border-b-2 ${
                        mobileTab === "positions" ? "border-amber-500 text-amber-400 bg-amber-500/10" : "border-transparent text-gray-400"
                    }`}
                >
                    Positions
                </button>
            </div>

            {/* ------------------------------------------------------------- */}
            {/* 3. MAIN SPLIT LAYOUT: OPTION CHAIN + STRATEGY BUILDER         */}
            {/* ------------------------------------------------------------- */}
            <div className="p-2 lg:p-4 pt-2 grid grid-cols-1 lg:grid-cols-12 gap-3 lg:gap-4">
                {/* --------------------------------------------------------- */}
                {/* LEFT COLUMN: DELTA OPTION CHAIN TABLE (8 COLS OR 12 COLS) */}
                {/* --------------------------------------------------------- */}
                <div
                    className={`${
                        isStrategyBuilderOpen ? "lg:col-span-7 xl:col-span-8" : "lg:col-span-12"
                    } ${mobileTab !== "chain" ? "hidden lg:block" : "block"} flex flex-col rounded-xl bg-[#11141f] border border-[#1f2535] overflow-hidden min-h-[640px]`}
                >
                    {viewMode === "chart" ? (
                        <div className="flex flex-col h-full min-h-[680px]">
                            {/* Chart Control Toolbar */}
                            <div className="bg-[#151926] px-3.5 py-2.5 border-b border-[#23293d] flex flex-wrap items-center justify-between gap-2 text-xs">
                                {/* Left: Symbol, Spot & 24h Change */}
                                <div className="flex items-center gap-2.5">
                                    <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0b0e14] border border-[#252b3d]">
                                        <span className={CRYPTO_COINS.find((c) => c.symbol === selectedCoin)?.color || "text-amber-400"}>
                                            {CRYPTO_COINS.find((c) => c.symbol === selectedCoin)?.icon || "₿"}
                                        </span>
                                        <span className="font-extrabold text-white font-mono">{selectedCoin}/USDT</span>
                                        <span className="text-[0.625rem] text-gray-400 font-semibold">Perpetual</span>
                                    </div>
                                    <div
                                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition-all ${
                                            spotFlash === "up"
                                                ? "bg-emerald-950/80 text-emerald-300 ring-1 ring-emerald-500/50"
                                                : spotFlash === "down"
                                                ? "bg-rose-950/80 text-rose-300 ring-1 ring-rose-500/50"
                                                : "bg-[#0b0e14] text-white border border-[#23293d]"
                                        }`}
                                    >
                                        <span>${formatNumber(chainData.spotPrice, 2)}</span>
                                        <span className={`text-[0.625rem] ${chainData.spot24hChange >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                            {chainData.spot24hChange >= 0 ? "+" : ""}{chainData.spot24hChange.toFixed(2)}%
                                        </span>
                                    </div>
                                </div>

                                {/* Center: Timeframe Resolutions */}
                                <div className="flex items-center gap-1 bg-[#0b0e14] p-0.5 rounded-lg border border-[#232a3d]">
                                    {[
                                        { label: "1m", val: "1" },
                                        { label: "5m", val: "5" },
                                        { label: "15m", val: "15" },
                                        { label: "1H", val: "60" },
                                        { label: "4H", val: "240" },
                                        { label: "1D", val: "D" },
                                        { label: "1W", val: "W" },
                                    ].map((tf) => (
                                        <button
                                            key={tf.val}
                                            onClick={() => setChartInterval(tf.val)}
                                            className={`px-2 py-1 text-[0.6875rem] font-bold rounded transition-all ${
                                                chartInterval === tf.val
                                                    ? "bg-amber-500 text-black font-bold shadow-sm"
                                                    : "text-gray-400 hover:text-gray-200 hover:bg-[#1a2030]"
                                            }`}
                                        >
                                            {tf.label}
                                        </button>
                                    ))}
                                </div>

                                {/* Right: Candle Style Switcher */}
                                <div className="flex items-center gap-1 bg-[#0b0e14] p-0.5 rounded-lg border border-[#232a3d]">
                                    {[
                                        { label: "Candles", val: "1" },
                                        { label: "Heikin Ashi", val: "8" },
                                        { label: "Line", val: "2" },
                                    ].map((style) => (
                                        <button
                                            key={style.val}
                                            onClick={() => setChartStyle(style.val)}
                                            className={`px-2 py-1 text-[0.6875rem] font-semibold rounded transition-all ${
                                                chartStyle === style.val
                                                    ? "bg-amber-950/60 text-amber-200 border border-amber-500/40"
                                                    : "text-gray-400 hover:text-gray-200 hover:bg-[#1a2030]"
                                            }`}
                                        >
                                            {style.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Indicators Quick Ribbon */}
                            <div className="bg-[#11141f] px-3.5 py-1.5 border-b border-[#1f2535] flex flex-wrap items-center justify-between gap-2 text-[0.6875rem]">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-gray-400 font-semibold flex items-center gap-1">
                                        <FiActivity size={12} className="text-amber-400" />
                                        <span>Quick Indicators:</span>
                                    </span>
                                    {[
                                        { id: "STD;EMA", name: "EMA" },
                                        { id: "STD;RSI", name: "RSI" },
                                        { id: "STD;MACD", name: "MACD" },
                                        { id: "STD;Bollinger_Bands", name: "Bollinger Bands" },
                                        { id: "STD;Volume", name: "Volume" },
                                        { id: "STD;Supertrend", name: "Supertrend" },
                                    ].map((ind) => {
                                        const active = chartStudies.includes(ind.id);
                                        return (
                                            <button
                                                key={ind.id}
                                                onClick={() => toggleStudy(ind.id)}
                                                className={`px-2 py-0.5 rounded-md text-[0.625rem] font-bold border transition-all ${
                                                    active
                                                        ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40 shadow-sm"
                                                        : "bg-[#0b0e14] text-gray-400 border-[#252b3d] hover:border-gray-600 hover:text-gray-200"
                                                }`}
                                            >
                                                {active ? "✓ " : "+ "}{ind.name}
                                            </button>
                                        );
                                    })}
                                </div>

                                <div className="flex items-center gap-1.5 text-[0.625rem] text-gray-400">
                                    <span className="px-2 py-0.5 rounded bg-amber-950/30 text-amber-300 border border-amber-500/30 font-medium">
                                        🛠 All Drawing Tools & Indicators active via TradingView
                                    </span>
                                </div>
                            </div>

                            {/* TradingView Advanced Real-Time Chart */}
                            <div className="relative w-full h-[680px] min-h-[600px] bg-[#0b1420]">
                                <TradingViewChart
                                    symbol={selectedCoin}
                                    interval={chartInterval}
                                    chartStyle={chartStyle}
                                    studies={chartStudies}
                                    height="680px"
                                    className="h-full w-full min-h-[600px]"
                                />
                            </div>
                        </div>
                    ) : (
                        <>
                            {/* Option Chain Spot & Time Header */}
                            <div className="bg-[#151926] px-4 py-2.5 border-b border-[#23293d] flex items-center justify-between text-xs">
                        <div className="font-bold text-emerald-400 flex items-center gap-1.5 uppercase tracking-wider">
                            <span>Calls</span>
                        </div>

                        {/* Spot Price Live Center Ticker with Skeleton Loading */}
                        <div className="flex items-center gap-3">
                            {loading && !chainData.spotPrice ? (
                                <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[#232a3d] bg-[#0b0e14] animate-pulse">
                                    <div className="w-16 h-3 rounded bg-gray-700/60" />
                                    <div className="w-16 h-4 rounded bg-gray-600/70" />
                                </div>
                            ) : (
                                <div className={`flex items-center gap-2 px-3 py-1 rounded-lg border transition-all ${
                                    spotFlash === "up"
                                        ? "bg-emerald-950/60 border-emerald-500 text-emerald-300 ring-1 ring-emerald-500/50"
                                        : spotFlash === "down"
                                        ? "bg-rose-950/60 border-rose-500 text-rose-300 ring-1 ring-rose-500/50"
                                        : "bg-[#0b0e14] border-[#232a3d]"
                                }`}>
                                    <span className="text-gray-400 font-medium">{selectedCoin} Index:</span>
                                    <span className="font-mono font-extrabold text-white text-sm">
                                        ${formatNumber(chainData.spotPrice, 2)}
                                    </span>
                                    <span className={`text-[0.625rem] font-bold px-1.5 py-0.2 rounded ${
                                        chainData.spot24hChange >= 0 ? "bg-emerald-500/20 text-emerald-400" : "bg-rose-500/20 text-rose-400"
                                    }`}>
                                        {chainData.spot24hChange >= 0 ? "+" : ""}{Number(chainData.spot24hChange || 0).toFixed(2)}%
                                    </span>
                                </div>
                            )}

                            {loading && (!chainData.activeExpiry || !chainData.activeExpiry.timeToExpiry) ? (
                                <div className="hidden sm:flex items-center gap-1.5 bg-[#0b0e14] px-2.5 py-1.5 rounded-lg border border-[#1f2535] animate-pulse">
                                    <div className="w-3 h-3 rounded-full bg-amber-500/30" />
                                    <div className="w-24 h-3 rounded bg-gray-700/50" />
                                </div>
                            ) : (
                                <div className="hidden sm:flex items-center gap-1.5 text-gray-400 text-[0.6875rem] bg-[#0b0e14] px-2.5 py-1 rounded-lg border border-[#1f2535]">
                                    <FiClock size={12} className="text-amber-400" />
                                    <span>Time to Expiry:</span>
                                    <strong className="text-amber-300 font-mono">
                                        {chainData.activeExpiry?.timeToExpiry || "—"}
                                    </strong>
                                </div>
                            )}

                            {/* Feed Status & Manual Refresh Trigger */}
                            <div className="flex items-center gap-1.5">
                                <div className={`hidden md:flex items-center gap-1.5 text-[0.625rem] font-mono px-2 py-1 rounded-lg border transition-all ${
                                    loading
                                        ? "text-amber-300 bg-amber-950/40 border-amber-500/40 animate-pulse"
                                        : "text-emerald-400 bg-emerald-950/30 border-emerald-500/30"
                                }`}>
                                    <span className={`w-1.5 h-1.5 rounded-full ${loading ? "bg-amber-400 animate-spin" : "bg-emerald-400 animate-ping"}`} />
                                    <span>{loading ? "Syncing..." : historical ? `Replay ${histDate} ${minuteToHHMM(histMinute)} IST` : "Live Feed (2.5s)"}</span>
                                </div>
                                <button
                                    onClick={() => fetchOptionChain(false)}
                                    disabled={loading}
                                    className="p-1 rounded-lg bg-[#0b0e14] hover:bg-[#191f2e] text-gray-400 hover:text-amber-300 border border-[#23293d] transition cursor-pointer"
                                    title="Refresh Option Chain (Force reload live strikes)"
                                >
                                    <FiRefreshCw size={11} className={loading || refreshing ? "animate-spin text-amber-400" : ""} />
                                </button>
                            </div>
                        </div>

                        <div className="font-bold text-rose-400 flex items-center gap-1.5 uppercase tracking-wider">
                            <span>Puts</span>
                        </div>
                    </div>

                    {/* Option Chain Data Table */}
                    <div
                        ref={chainTableContainerRef}
                        className="flex-1 overflow-x-auto overflow-y-auto max-h-[720px] custom-scrollbar select-none"
                    >
                        <table className="w-full text-center border-collapse text-[0.6875rem]">
                            {/* Table Header Columns */}
                            <thead className="sticky top-0 z-20 bg-[#171c2b] text-gray-400 font-semibold border-b border-[#262d42]">
                                <tr>
                                    {/* CALLS HEADERS */}
                                    <th className="py-2 px-1 text-gray-400 font-medium">Delta</th>
                                    {!historical && <th className="py-2 px-1 text-gray-400 font-medium hidden md:table-cell">Bid Qty</th>}
                                    {!historical && <th className="py-2 px-1 text-gray-400 font-medium">Bid (IV)</th>}
                                    <th className="py-2 px-1 text-emerald-400 font-bold bg-emerald-500/5">Mark (IV)</th>
                                    {!historical && <th className="py-2 px-1 text-gray-400 font-medium">Ask (IV)</th>}
                                    {!historical && <th className="py-2 px-1 text-gray-400 font-medium hidden md:table-cell">Ask Qty</th>}
                                    {!historical && <th className="py-2 px-2 text-gray-400 font-medium text-right">OI</th>}

                                    {/* STRIKE HEADER */}
                                    <th className="py-2 px-3 bg-[#0e111a] text-amber-400 font-bold border-x border-[#23293d]">
                                        Strike
                                    </th>

                                    {/* PUTS HEADERS */}
                                    {!historical && <th className="py-2 px-2 text-gray-400 font-medium text-left">OI</th>}
                                    {!historical && <th className="py-2 px-1 text-gray-400 font-medium hidden md:table-cell">Bid Qty</th>}
                                    {!historical && <th className="py-2 px-1 text-gray-400 font-medium">Bid (IV)</th>}
                                    <th className="py-2 px-1 text-rose-400 font-bold bg-rose-500/5">Mark (IV)</th>
                                    {!historical && <th className="py-2 px-1 text-gray-400 font-medium">Ask (IV)</th>}
                                    {!historical && <th className="py-2 px-1 text-gray-400 font-medium hidden md:table-cell">Ask Qty</th>}
                                    <th className="py-2 px-1 text-gray-400 font-medium">Delta</th>
                                </tr>
                            </thead>

                            {/* Table Rows */}
                            <tbody className="divide-y divide-[#1b2030] font-mono">
                                {loading ? (
                                    <OptionChainSkeletonRows rowCount={14} />
                                ) : !chainData.chain || chainData.chain.length === 0 ? (
                                    <tr>
                                        <td colSpan={historical ? 5 : 15} className="py-14 text-center font-sans text-xs text-gray-400">
                                            {error
                                                ? error
                                                : historical && chainData.historical?.hasOptions === false
                                                ? `No ${selectedCoin} historical options data available — pick BTC or ETH.`
                                                : historical
                                                ? "No option contracts were trading at this minute."
                                                : "No option contracts listed for this expiry."}
                                        </td>
                                    </tr>
                                ) : (
                                    <>
                                        {/* DELTA PERPETUAL FUTURE ROW */}
                                        {chainData.futurePrice && (
                                            <tr className="bg-gradient-to-r from-purple-950/40 via-[#181a30] to-indigo-950/40 border-y border-purple-500/40 hover:bg-purple-900/30 transition-colors">
                                                <td colSpan={historical ? 5 : 15} className="py-2.5 px-4 font-sans">
                                                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                                                        <div className="flex items-center gap-2.5 flex-wrap">
                                                            <span className="px-2 py-0.5 rounded bg-purple-500/30 text-purple-300 font-extrabold text-[0.625rem] tracking-wider border border-purple-500/50 uppercase">
                                                                PERPETUAL FUTURE
                                                            </span>
                                                            <span className="font-bold text-white font-mono">{chainData.futureSymbol || `${selectedCoin}USD`}</span>
                                                            <span className="text-gray-500">•</span>
                                                            <span className="text-gray-400">Mark:</span>
                                                            <span className="font-mono font-bold text-purple-300">{formatMoney(chainData.futurePrice, 2)}</span>
                                                            {chainData.futureBasis != null && (
                                                                <span className={`text-[0.6875rem] font-mono px-1.5 py-0.2 rounded font-semibold ${
                                                                    chainData.futureBasis >= 0 ? "bg-emerald-500/15 text-emerald-400" : "bg-rose-500/15 text-rose-400"
                                                                }`}>
                                                                    Basis: {chainData.futureBasis >= 0 ? "+" : ""}{formatMoney(chainData.futureBasis, 2)}
                                                                </span>
                                                            )}
                                                            <span className="text-[0.625rem] text-gray-400 hidden sm:inline">100x Max Leverage • Linear Payoff (Δ ±1.0)</span>
                                                        </div>
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-gray-400 text-[0.6875rem] hidden md:inline">Trade Future:</span>
                                                            <button
                                                                onClick={() => handleAddFutureLeg("BUY", chainData.futurePrice)}
                                                                className="px-2.5 py-1 rounded bg-emerald-600/90 hover:bg-emerald-500 text-white font-bold text-[0.6875rem] transition cursor-pointer flex items-center gap-1 shadow-xs"
                                                                title="Add Long Perpetual Future Leg to Strategy Builder"
                                                            >
                                                                <span>+ Buy FUT</span>
                                                            </button>
                                                            <button
                                                                onClick={() => handleAddFutureLeg("SELL", chainData.futurePrice)}
                                                                className="px-2.5 py-1 rounded bg-rose-600/90 hover:bg-rose-500 text-white font-bold text-[0.6875rem] transition cursor-pointer flex items-center gap-1 shadow-xs"
                                                                title="Add Short Perpetual Future Leg to Strategy Builder"
                                                            >
                                                                <span>+ Sell FUT</span>
                                                            </button>
                                                        </div>
                                                    </div>
                                                </td>
                                            </tr>
                                        )}

                                        {chainData.chain.map((row) => {
                                    const isAtm = row.strike === atmStrike;
                                    const isCallSelected = isContractSelected(row.strike, "call");
                                    const isPutSelected = isContractSelected(row.strike, "put");

                                    return (
                                        <tr
                                            key={row.strike}
                                            ref={isAtm ? atmRowRef : null}
                                            id={isAtm ? "atm-strike-row" : undefined}
                                            className={`transition-colors group ${
                                                isAtm
                                                    ? "bg-emerald-950/40 border-y-2 border-emerald-500/70 shadow-md ring-1 ring-emerald-500/30 font-semibold"
                                                    : "hover:bg-[#181d2c]"
                                            }`}
                                        >
                                            {/* CALLS CELLS */}
                                            <td className="py-2 px-1 text-gray-400">
                                                {row.call?.delta != null ? row.call.delta.toFixed(2) : "—"}
                                            </td>
                                            {!historical && (
                                            <td className="py-2 px-1 text-gray-400 hidden md:table-cell">
                                                {row.call?.bidQty != null ? row.call.bidQty.toFixed(3) : "—"}
                                            </td>
                                            )}
                                            {!historical && (
                                            <td
                                                onClick={() => row.call?.bidPrice && handleAddLeg(row.call, "SELL", "BID")}
                                                className="py-2 px-1 text-emerald-400/90 cursor-pointer hover:bg-emerald-500/15 transition-all"
                                                title="Click to Sell Call at Bid Price"
                                            >
                                                <div>{row.call?.bidPrice ? formatMoney(row.call.bidPrice, 2) : "—"}</div>
                                                <div className="text-[0.5625rem] text-gray-500">{row.call?.bidIv ? `${row.call.bidIv.toFixed(1)}%` : "-"}</div>
                                            </td>
                                            )}

                                            {/* CALL MARK CELL WITH HOVER BUY/SELL PILLS */}
                                            <td
                                                onMouseEnter={() => setHoveredLeg({ strike: row.strike, type: "call" })}
                                                onMouseLeave={() => setHoveredLeg(null)}
                                                onClick={() => setHoveredLeg({ strike: row.strike, type: "call" })}
                                                className={`py-1.5 px-2 relative transition-all ${
                                                    isCallSelected ? "bg-amber-500/20 border-l-2 border-amber-400 ring-1 ring-amber-500/30" : "bg-emerald-500/5 hover:bg-emerald-500/10"
                                                }`}
                                            >
                                                {hoveredLeg?.strike === row.strike && hoveredLeg?.type === "call" ? (
                                                    <div className="flex flex-col items-center justify-center gap-0.5 z-10">
                                                        <div className="flex items-center justify-center gap-1">
                                                            <button
                                                                onClick={(e) => { e.stopPropagation(); handleAddLeg(row.call, "BUY", "MARK"); }}
                                                                className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[0.625rem] shadow cursor-pointer hover:scale-105 active:scale-95 transition"
                                                            >
                                                                Buy
                                                            </button>
                                                            <button
                                                                onClick={(e) => { e.stopPropagation(); handleAddLeg(row.call, "SELL", "MARK"); }}
                                                                className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-black text-[0.625rem] shadow cursor-pointer hover:scale-105 active:scale-95 transition"
                                                            >
                                                                Sell
                                                            </button>
                                                        </div>
                                                        <div className="text-[0.5625rem] font-mono font-bold text-emerald-300">
                                                            {formatMoney(row.call?.markPrice, 2)}
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="flex items-center justify-between gap-1">
                                                        <div className="text-left">
                                                            <div className="font-bold text-white tracking-tight">{row.call?.markPrice ? formatMoney(row.call.markPrice, 2) : "—"}</div>
                                                            <div className="text-[0.5625rem] text-emerald-400 font-mono">{row.call?.markIv ? `${row.call.markIv.toFixed(1)}%` : "-"}</div>
                                                        </div>
                                                        <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100 transition">
                                                            <button
                                                                onClick={(e) => { e.stopPropagation(); handleAddLeg(row.call, "BUY", "MARK"); }}
                                                                className="w-4 h-4 rounded text-[0.5625rem] font-black bg-emerald-700/80 hover:bg-emerald-500 text-white flex items-center justify-center cursor-pointer shadow-xs active:scale-90"
                                                                title="Quick Buy Call"
                                                            >
                                                                B
                                                            </button>
                                                            <button
                                                                onClick={(e) => { e.stopPropagation(); handleAddLeg(row.call, "SELL", "MARK"); }}
                                                                className="w-4 h-4 rounded text-[0.5625rem] font-black bg-rose-700/80 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer shadow-xs active:scale-90"
                                                                title="Quick Sell Call"
                                                            >
                                                                S
                                                            </button>
                                                        </div>
                                                    </div>
                                                )}
                                            </td>

                                            {!historical && (
                                            <td
                                                onClick={() => row.call?.askPrice && handleAddLeg(row.call, "BUY", "ASK")}
                                                className="py-2 px-1 text-rose-400/90 cursor-pointer hover:bg-rose-500/15 transition-all"
                                                title="Click to Buy Call at Ask Price"
                                            >
                                                <div>{row.call?.askPrice ? formatMoney(row.call.askPrice, 2) : "—"}</div>
                                                <div className="text-[0.5625rem] text-gray-500">{row.call?.askIv ? `${row.call.askIv.toFixed(1)}%` : "-"}</div>
                                            </td>
                                            )}
                                            {!historical && (
                                            <td className="py-2 px-1 text-gray-400 hidden md:table-cell">
                                                {row.call?.askQty != null ? row.call.askQty.toFixed(3) : "—"}
                                            </td>
                                            )}

                                            {/* CALL OI WITH VISUAL BAR */}
                                            {!historical && (
                                            <td className="py-2 px-2 text-right relative">
                                                <div
                                                    className="absolute inset-y-1 right-0 bg-emerald-500/10 rounded-l"
                                                    style={{ width: `${row.call?.oiPercent || 0}%` }}
                                                />
                                                <span className="relative z-10 text-gray-300 font-medium">
                                                    {row.call?.oiValueUsd != null ? formatCompactMoney(row.call.oiValueUsd) : "—"}
                                                </span>
                                            </td>
                                            )}

                                            {/* STRIKE PRICE (CENTER) */}
                                            <td className={`py-2 px-3 border-x border-[#23293d] font-bold transition-all ${
                                                isAtm
                                                    ? "bg-[#0c1f17] text-emerald-300 ring-2 ring-emerald-500/80 font-black shadow-inner"
                                                    : "bg-[#0d1017] text-amber-400"
                                            }`}>
                                                <div className="flex flex-col items-center justify-center">
                                                    <span className={isAtm ? "text-xs font-black text-emerald-300 tracking-wide" : ""}>
                                                        {row.strike.toLocaleString()}
                                                    </span>
                                                    {isAtm && (
                                                        <span className="mt-0.5 px-2 py-0.2 rounded-full bg-emerald-500/25 text-emerald-300 border border-emerald-400/60 text-[0.5rem] font-black tracking-wider uppercase inline-flex items-center gap-1 shadow-xs animate-pulse">
                                                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                                                            ATM
                                                        </span>
                                                    )}
                                                </div>
                                            </td>

                                            {/* PUT OI WITH VISUAL BAR */}
                                            {!historical && (
                                            <td className="py-2 px-2 text-left relative">
                                                <div
                                                    className="absolute inset-y-1 left-0 bg-rose-500/10 rounded-r"
                                                    style={{ width: `${row.put?.oiPercent || 0}%` }}
                                                />
                                                <span className="relative z-10 text-gray-300 font-medium">
                                                    {row.put?.oiValueUsd != null ? formatCompactMoney(row.put.oiValueUsd) : "—"}
                                                </span>
                                            </td>
                                            )}

                                            {!historical && (
                                            <td className="py-2 px-1 text-gray-400 hidden md:table-cell">
                                                {row.put?.bidQty != null ? row.put.bidQty.toFixed(3) : "—"}
                                            </td>
                                            )}
                                            {!historical && (
                                            <td
                                                onClick={() => row.put?.bidPrice && handleAddLeg(row.put, "SELL", "BID")}
                                                className="py-2 px-1 text-emerald-400/90 cursor-pointer hover:bg-emerald-500/15 transition-all"
                                                title="Click to Sell Put at Bid Price"
                                            >
                                                <div>{row.put?.bidPrice ? formatMoney(row.put.bidPrice, 2) : "—"}</div>
                                                <div className="text-[0.5625rem] text-gray-500">{row.put?.bidIv ? `${row.put.bidIv.toFixed(1)}%` : "-"}</div>
                                            </td>
                                            )}

                                            {/* PUT MARK CELL WITH HOVER BUY/SELL PILLS */}
                                            <td
                                                onMouseEnter={() => setHoveredLeg({ strike: row.strike, type: "put" })}
                                                onMouseLeave={() => setHoveredLeg(null)}
                                                onClick={() => setHoveredLeg({ strike: row.strike, type: "put" })}
                                                className={`py-1.5 px-2 relative transition-all ${
                                                    isPutSelected ? "bg-amber-500/20 border-r-2 border-amber-400 ring-1 ring-amber-500/30" : "bg-rose-500/5 hover:bg-rose-500/10"
                                                }`}
                                            >
                                                {hoveredLeg?.strike === row.strike && hoveredLeg?.type === "put" ? (
                                                    <div className="flex flex-col items-center justify-center gap-0.5 z-10">
                                                        <div className="flex items-center justify-center gap-1">
                                                            <button
                                                                onClick={(e) => { e.stopPropagation(); handleAddLeg(row.put, "BUY", "MARK"); }}
                                                                className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[0.625rem] shadow cursor-pointer hover:scale-105 active:scale-95 transition"
                                                            >
                                                                Buy
                                                            </button>
                                                            <button
                                                                onClick={(e) => { e.stopPropagation(); handleAddLeg(row.put, "SELL", "MARK"); }}
                                                                className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-black text-[0.625rem] shadow cursor-pointer hover:scale-105 active:scale-95 transition"
                                                            >
                                                                Sell
                                                            </button>
                                                        </div>
                                                        <div className="text-[0.5625rem] font-mono font-bold text-rose-300">
                                                            {formatMoney(row.put?.markPrice, 2)}
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="flex items-center justify-between gap-1">
                                                        <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100 transition">
                                                            <button
                                                                onClick={(e) => { e.stopPropagation(); handleAddLeg(row.put, "BUY", "MARK"); }}
                                                                className="w-4 h-4 rounded text-[0.5625rem] font-black bg-emerald-700/80 hover:bg-emerald-500 text-white flex items-center justify-center cursor-pointer shadow-xs active:scale-90"
                                                                title="Quick Buy Put"
                                                            >
                                                                B
                                                            </button>
                                                            <button
                                                                onClick={(e) => { e.stopPropagation(); handleAddLeg(row.put, "SELL", "MARK"); }}
                                                                className="w-4 h-4 rounded text-[0.5625rem] font-black bg-rose-700/80 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer shadow-xs active:scale-90"
                                                                title="Quick Sell Put"
                                                            >
                                                                S
                                                            </button>
                                                        </div>
                                                        <div className="text-right">
                                                            <div className="font-bold text-white tracking-tight">{row.put?.markPrice ? formatMoney(row.put.markPrice, 2) : "—"}</div>
                                                            <div className="text-[0.5625rem] text-rose-400 font-mono">{row.put?.markIv ? `${row.put.markIv.toFixed(1)}%` : "-"}</div>
                                                        </div>
                                                    </div>
                                                )}
                                            </td>

                                            {!historical && (
                                            <td
                                                onClick={() => row.put?.askPrice && handleAddLeg(row.put, "BUY", "ASK")}
                                                className="py-2 px-1 text-rose-400/90 cursor-pointer hover:bg-rose-500/15 transition-all"
                                                title="Click to Buy Put at Ask Price"
                                            >
                                                <div>{row.put?.askPrice ? formatMoney(row.put.askPrice, 2) : "—"}</div>
                                                <div className="text-[0.5625rem] text-gray-500">{row.put?.askIv ? `${row.put.askIv.toFixed(1)}%` : "-"}</div>
                                            </td>
                                            )}
                                            {!historical && (
                                            <td className="py-2 px-1 text-gray-400 hidden md:table-cell">
                                                {row.put?.askQty != null ? row.put.askQty.toFixed(3) : "—"}
                                            </td>
                                            )}
                                            <td className="py-2 px-1 text-gray-400">
                                                {row.put?.delta != null ? row.put.delta.toFixed(2) : "—"}
                                            </td>
                                        </tr>
                                    );
                                })}
                                </>
                            )}
                            </tbody>
                        </table>
                    </div>
                        </>
                    )}
                </div>

                {/* --------------------------------------------------------- */}
                {/* RIGHT COLUMN: GUEST SIGNUP/LOGIN WALL OR STRATEGY BUILDER */}
                {/* --------------------------------------------------------- */}
                {isStrategyBuilderOpen && (
                    <div
                        className={`lg:col-span-5 xl:col-span-4 ${
                            mobileTab !== "builder" ? "hidden lg:flex" : "flex"
                        } flex-col gap-3`}
                    >
                        {/* Top Pre-Built Strategies & Add Futures row */}
                        <div className="flex items-center justify-between px-1 pb-1">
                            <button
                                type="button"
                                onClick={() => setReadyMadeModalOpen(true)}
                                className="flex items-center gap-1.5 text-xs font-bold text-amber-400 hover:text-amber-300 transition cursor-pointer"
                                title="Open Pre-Built Strategies"
                            >
                                <span>Pre-Built Strategies</span>
                                <FiChevronDown size={13} className="text-amber-400" />
                            </button>

                            <div className="relative" ref={futureDropdownRef}>
                                <button
                                    type="button"
                                    onClick={() => setFutureDropdownOpen(!futureDropdownOpen)}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#1a1410] border border-[#3e271a] text-[#ff9933] hover:border-amber-500/60 transition cursor-pointer shadow-xs"
                                    title="Add Delta Futures Leg"
                                >
                                    <span>Add {selectedCoin} Futures</span>
                                    <FiChevronDown size={12} className={`transition-transform duration-200 ${futureDropdownOpen ? "rotate-180" : ""}`} />
                                </button>

                                {futureDropdownOpen && (
                                    <div className="absolute right-0 mt-1.5 w-72 bg-[#12141a] border border-[#3e271a] rounded-xl shadow-2xl p-3 z-40 space-y-2 animate-in fade-in zoom-in-95 duration-100">
                                        <div className="flex items-center justify-between border-b border-[#222838] pb-1.5 text-xs">
                                            <span className="font-bold text-white">{chainData.futureSymbol || `${selectedCoin}USD`} Perpetual</span>
                                            <span className="text-amber-400 font-mono font-bold">${formatNumber(chainData.futurePrice || chainData.spotPrice, 2)}</span>
                                        </div>
                                        <div className="grid grid-cols-2 gap-2 pt-1">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    handleAddFutureLeg("BUY", chainData.futurePrice);
                                                    setFutureDropdownOpen(false);
                                                }}
                                                className="py-1.5 px-2.5 rounded bg-emerald-600/90 hover:bg-emerald-500 text-white font-bold text-xs transition cursor-pointer text-center"
                                            >
                                                + Long Future
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    handleAddFutureLeg("SELL", chainData.futurePrice);
                                                    setFutureDropdownOpen(false);
                                                }}
                                                className="py-1.5 px-2.5 rounded bg-rose-600/90 hover:bg-rose-500 text-white font-bold text-xs transition cursor-pointer text-center"
                                            >
                                                + Short Future
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>

                        {strategyLegs.length === 0 ? (
                            /* ======================================================== */
                            /* EMPTY STRATEGY STATE: LOGIN / SIGNUP & DELTA PRESETS     */
                            /* ======================================================== */
                            <div className="rounded-xl bg-[#11141f] border border-[#1f2535] p-4 sm:p-5 flex flex-col gap-4 shadow-xl animate-in fade-in duration-150">
                                {/* Auth Callout (Login / Sign Up options prominent when no strategy is active) */}
                                {!isAuthenticated ? (
                                    <div className="rounded-xl bg-gradient-to-br from-amber-950/40 via-[#141926] to-[#0f131d] border border-amber-500/30 p-4 space-y-3">
                                        <div className="flex items-center gap-2 text-amber-300">
                                            <FiLock size={15} />
                                            <span className="font-extrabold text-xs uppercase tracking-wider">Connect Delta Trader Account</span>
                                        </div>
                                        <p className="text-xs text-gray-300 leading-relaxed">
                                            Log in or create a free account to execute simulated crypto trades, save custom strategies, and sync risk triggers.
                                        </p>
                                        <div className="flex items-center gap-2.5 pt-1">
                                            <button
                                                onClick={() => navigate(`/login?mode=login&redirect=${selfPath}`)}
                                                className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-extrabold text-xs shadow-lg shadow-amber-950/40 transition cursor-pointer text-center"
                                            >
                                                Log In
                                            </button>
                                            <button
                                                onClick={() => navigate(`/login?mode=signup&redirect=${selfPath}`)}
                                                className="flex-1 py-2.5 rounded-xl bg-[#181d2c] hover:bg-[#252c3e] text-amber-300 border border-amber-500/40 font-bold text-xs transition cursor-pointer text-center"
                                            >
                                                Sign Up Free
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="rounded-xl bg-[#141926] border border-[#23293d] p-3 flex items-center justify-between gap-3 text-xs">
                                        <div className="flex items-center gap-2.5">
                                            <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold">
                                                <FiCheckCircle size={16} />
                                            </div>
                                            <div>
                                                <div className="font-bold text-white">{user?.name || user?.email?.split("@")[0] || "Trader"}</div>
                                                <div className="text-[0.625rem] text-gray-400 font-mono">Demo Capital: $${formatMoney(demoBalance, 0)}</div>
                                            </div>
                                        </div>
                                        <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[0.625rem] font-bold">
                                            Connected
                                        </span>
                                    </div>
                                )}

                                {/* 1-Click Delta Popular Strategy Presets & Perpetual Futures */}
                                <div className="space-y-2.5">
                                    <div className="flex items-center justify-between">
                                        <span className="font-extrabold text-gray-200 flex items-center gap-1.5 uppercase tracking-wider text-[0.6875rem]">
                                            <FiZap size={13} className="text-amber-400" />
                                            <span>Delta Ready-Made Strategies</span>
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setReadyMadeModalOpen(true)}
                                            className="text-[0.625rem] text-amber-400 hover:text-amber-300 font-bold flex items-center gap-1 cursor-pointer"
                                        >
                                            <span>View All (18+)</span>
                                            <FiArrowRight size={11} />
                                        </button>
                                    </div>

                                    {/* Quick Trade Delta Perpetual Future banner */}
                                    <div className="p-2.5 rounded-xl bg-gradient-to-r from-purple-950/40 via-[#151928] to-indigo-950/40 border border-purple-500/30 flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <span className="px-1.5 py-0.5 rounded bg-purple-500/30 text-purple-300 font-black text-[0.5625rem] uppercase border border-purple-500/40">FUT</span>
                                            <div>
                                                 <div className="font-bold text-white text-xs">{chainData.futureSymbol || `${selectedCoin}USD`} Perpetual</div>
                                                 <div className="text-[0.625rem] text-gray-400 font-mono">100x Max • {formatMoney(chainData.futurePrice || chainData.spotPrice, 2)}</div>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => handleAddFutureLeg("BUY", chainData.futurePrice)}
                                                className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[0.625rem] transition cursor-pointer"
                                                title="Add Long Perpetual Future Leg"
                                            >
                                                + Long
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleAddFutureLeg("SELL", chainData.futurePrice)}
                                                className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold text-[0.625rem] transition cursor-pointer"
                                                title="Add Short Perpetual Future Leg"
                                            >
                                                + Short
                                            </button>
                                        </div>
                                    </div>

                                    {loading && (!chainData.chain || chainData.chain.length === 0) ? (
                                        <div className="grid grid-cols-2 gap-2">
                                            {[1, 2, 3, 4].map((i) => (
                                                <div
                                                    key={i}
                                                    className="p-3 rounded-xl bg-[#141926] border border-[#23293d] animate-pulse space-y-2"
                                                >
                                                    <div className="flex items-center justify-between">
                                                        <div className="h-3.5 w-24 bg-gray-700/60 rounded" />
                                                        <div className="h-3.5 w-3.5 bg-gray-700/40 rounded-full" />
                                                    </div>
                                                    <div className="h-2.5 w-32 bg-gray-800/60 rounded" />
                                                    <div className="h-3 w-20 bg-gray-800/80 rounded" />
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <div className="grid grid-cols-2 gap-2">
                                            <button
                                                type="button"
                                                onClick={() => handleApplyPresetStrategy("bull_call_spread")}
                                                className="p-2.5 rounded-xl bg-[#141926] hover:bg-[#1a2133] border border-[#23293d] hover:border-emerald-500/50 transition-all text-left group cursor-pointer shadow-xs"
                                            >
                                                <div className="flex items-center justify-between text-xs font-bold text-white group-hover:text-emerald-400">
                                                    <span>Bull Call Spread</span>
                                                    <FiTrendingUp size={13} className="text-emerald-400" />
                                                </div>
                                                <div className="text-[0.625rem] text-gray-400 mt-0.5 font-mono">Buy ATM + Sell OTM Call</div>
                                                <span className="inline-block mt-1 text-[0.5625rem] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-400 font-bold">
                                                    Bullish • Debit Spread
                                                </span>
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => handleApplyPresetStrategy("bear_put_spread")}
                                                className="p-2.5 rounded-xl bg-[#141926] hover:bg-[#1a2133] border border-[#23293d] hover:border-rose-500/50 transition-all text-left group cursor-pointer shadow-xs"
                                            >
                                                <div className="flex items-center justify-between text-xs font-bold text-white group-hover:text-rose-400">
                                                    <span>Bear Put Spread</span>
                                                    <FiTrendingDown size={13} className="text-rose-400" />
                                                </div>
                                                <div className="text-[0.625rem] text-gray-400 mt-0.5 font-mono">Buy ATM + Sell OTM Put</div>
                                                <span className="inline-block mt-1 text-[0.5625rem] px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-400 font-bold">
                                                    Bearish • Debit Spread
                                                </span>
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => handleApplyPresetStrategy("bull_put_spread")}
                                                className="p-2.5 rounded-xl bg-[#141926] hover:bg-[#1a2133] border border-[#23293d] hover:border-emerald-500/50 transition-all text-left group cursor-pointer shadow-xs"
                                            >
                                                <div className="flex items-center justify-between text-xs font-bold text-white group-hover:text-emerald-400">
                                                    <span>Bull Put Spread</span>
                                                    <FiShield size={13} className="text-emerald-400" />
                                                </div>
                                                <div className="text-[0.625rem] text-gray-400 mt-0.5 font-mono">Sell ATM + Buy OTM Put</div>
                                                <span className="inline-block mt-1 text-[0.5625rem] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-400 font-bold">
                                                    Bullish • Credit Spread
                                                </span>
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => handleApplyPresetStrategy("bear_call_spread")}
                                                className="p-2.5 rounded-xl bg-[#141926] hover:bg-[#1a2133] border border-[#23293d] hover:border-rose-500/50 transition-all text-left group cursor-pointer shadow-xs"
                                            >
                                                <div className="flex items-center justify-between text-xs font-bold text-white group-hover:text-rose-400">
                                                    <span>Bear Call Spread</span>
                                                    <FiShield size={13} className="text-rose-400" />
                                                </div>
                                                <div className="text-[0.625rem] text-gray-400 mt-0.5 font-mono">Sell ATM + Buy OTM Call</div>
                                                <span className="inline-block mt-1 text-[0.5625rem] px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-400 font-bold">
                                                    Bearish • Credit Spread
                                                </span>
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => handleApplyPresetStrategy("long_straddle")}
                                                className="p-2.5 rounded-xl bg-[#141926] hover:bg-[#1a2133] border border-[#23293d] hover:border-amber-500/50 transition-all text-left group cursor-pointer shadow-xs"
                                            >
                                                <div className="flex items-center justify-between text-xs font-bold text-white group-hover:text-amber-400">
                                                    <span>Long Straddle</span>
                                                    <FiActivity size={13} className="text-amber-400" />
                                                </div>
                                                <div className="text-[0.625rem] text-gray-400 mt-0.5 font-mono">Buy ATM Call + Put</div>
                                                <span className="inline-block mt-1 text-[0.5625rem] px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 font-bold">
                                                    Volatility Breakout
                                                </span>
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => handleApplyPresetStrategy("iron_condor")}
                                                className="p-2.5 rounded-xl bg-[#141926] hover:bg-[#1a2133] border border-[#23293d] hover:border-purple-500/50 transition-all text-left group cursor-pointer shadow-xs"
                                            >
                                                <div className="flex items-center justify-between text-xs font-bold text-white group-hover:text-purple-400">
                                                    <span>Iron Condor</span>
                                                    <FiShield size={13} className="text-purple-400" />
                                                </div>
                                                <div className="text-[0.625rem] text-gray-400 mt-0.5 font-mono">4-Leg Range Bound Spread</div>
                                                <span className="inline-block mt-1 text-[0.5625rem] px-1.5 py-0.2 rounded bg-purple-500/15 text-purple-300 font-bold">
                                                    Neutral • Range Income
                                                </span>
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {/* Custom Option Chain Step Guide */}
                                <div className="rounded-xl bg-[#0e121b] border border-[#1f2535] p-3.5 space-y-2 text-xs">
                                    <span className="font-bold text-white text-[0.6875rem] uppercase tracking-wider block">
                                        Or Build Custom Strategy:
                                    </span>
                                    <div className="space-y-2 text-gray-400 text-[0.6875rem]">
                                        <div className="flex items-center gap-2.5">
                                            <span className="w-5 h-5 rounded-full bg-amber-500/20 text-amber-300 font-bold flex items-center justify-center text-[0.625rem] shrink-0 font-mono">1</span>
                                            <span>Hover over any <strong>Mark Price</strong> on the Option Chain table</span>
                                        </div>
                                        <div className="flex items-center gap-2.5">
                                            <span className="w-5 h-5 rounded-full bg-amber-500/20 text-amber-300 font-bold flex items-center justify-center text-[0.625rem] shrink-0 font-mono">2</span>
                                            <span>Click <strong className="text-emerald-400">Buy</strong> or <strong className="text-rose-400">Sell</strong> to stack legs into your strategy</span>
                                        </div>
                                        <div className="flex items-center gap-2.5">
                                            <span className="w-5 h-5 rounded-full bg-amber-500/20 text-amber-300 font-bold flex items-center justify-center text-[0.625rem] shrink-0 font-mono">3</span>
                                            <span>Instant <strong>PnL Payoff Curve, Greeks & Stop Loss</strong> will appear here!</span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            /* ======================================================== */
                            /* ACTIVE STRATEGY STATE: CONTRACTS + PAYOFF + SL/TP + ORDER */
                            /* ======================================================== */
                            <>
                        {/* 1. STRATEGY CONTRACTS CARD MATCHING DELTA EXCHANGE */}
                        <div className="rounded-xl bg-[#111319] border border-[#202533] p-3 flex flex-col gap-2.5 shadow-xl text-white">
                            {/* Card Header: Title + Detected Strategy Name + Collapse Chevron */}
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <h3 className="font-bold text-sm text-gray-100">Strategy Contracts</h3>
                                    <span className="px-2 py-0.5 rounded-md bg-[#232733] text-gray-300 text-xs font-medium">
                                        {detectedStrategyName}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setIsContractsCollapsed(!isContractsCollapsed)}
                                    className="p-1 rounded text-gray-400 hover:text-white cursor-pointer transition"
                                    title={isContractsCollapsed ? "Expand Contracts" : "Collapse Contracts"}
                                >
                                    <FiChevronUp
                                        size={16}
                                        className={`transition-transform duration-200 ${isContractsCollapsed ? "rotate-180" : ""}`}
                                    />
                                </button>
                            </div>

                            {!isContractsCollapsed && (
                                <>
                                    {/* Subheader: Selected Count + Multiplier + Clear All Trash */}
                                    <div className="flex items-center justify-between text-xs text-gray-300 pt-1 border-t border-[#1b202c]">
                                        <label className="flex items-center gap-2 cursor-pointer select-none">
                                            <input
                                                type="checkbox"
                                                checked={strategyLegs.length > 0 && strategyLegs.every((l) => l.selected)}
                                                onChange={(e) => handleSelectAllLegs(e.target.checked)}
                                                className="w-4 h-4 rounded bg-[#171c2b] border-[#3e271a] accent-amber-500 text-amber-500 focus:ring-0 cursor-pointer"
                                            />
                                            <span className="font-semibold text-gray-300">
                                                {activeSelectedLegs.length} / {strategyLegs.length} Selected
                                            </span>
                                        </label>

                                        <div className="flex items-center gap-3">
                                            <div className="flex items-center gap-1.5 text-xs">
                                                <span className="text-gray-400">Multiplier</span>
                                                <div className="flex items-center bg-[#171b26] border border-[#262c3e] rounded-md px-1 py-0.5 font-mono">
                                                    <button
                                                        type="button"
                                                        onClick={() => setGlobalMultiplier((prev) => Math.max(1, prev - 1))}
                                                        className="text-gray-400 hover:text-white px-1 font-bold cursor-pointer transition"
                                                        title="Decrease multiplier"
                                                    >
                                                        -
                                                    </button>
                                                    <span className="px-1.5 font-bold text-white text-xs">{globalMultiplier}</span>
                                                    <button
                                                        type="button"
                                                        onClick={() => setGlobalMultiplier((prev) => prev + 1)}
                                                        className="text-gray-400 hover:text-white px-1 font-bold cursor-pointer transition"
                                                        title="Increase multiplier"
                                                    >
                                                        +
                                                    </button>
                                                </div>
                                            </div>

                                            <button
                                                type="button"
                                                onClick={handleClearAllLegs}
                                                className="text-gray-400 hover:text-rose-400 p-1 rounded transition cursor-pointer"
                                                title="Remove all contracts"
                                            >
                                                <FiTrash2 size={14} />
                                            </button>
                                        </div>
                                    </div>

                                    {/* Contract Legs List — Single-line layout matching Delta Exchange screenshot */}
                                    <div className="space-y-2 max-h-[340px] overflow-y-auto custom-scrollbar pr-0.5">
                                        {strategyLegs.length > 0 ? (
                                            strategyLegs.map((leg) => {
                                                const isSell = leg.action === "SELL";
                                                const isFut = leg.type === "FUT";
                                                const availableStrikes = Array.from(
                                                    new Set([
                                                        leg.strike,
                                                        ...(chainData?.chain || []).map((r) => r.strike),
                                                    ])
                                                ).sort((a, b) => a - b);
                                                const availableExpiries = chainData?.expiries || [
                                                    { label: leg.expiry || "11 Nov 26" }
                                                ];

                                                return (
                                                    <div
                                                        key={leg.id}
                                                        className={`px-2.5 py-2 rounded-lg border transition-all flex items-center justify-between gap-2 text-xs font-mono ${
                                                            leg.selected
                                                                ? "bg-[#141722] border-[#262d3f] shadow-xs"
                                                                : "bg-[#0f1118] border-[#1b1f2b] opacity-50"
                                                        }`}
                                                    >
                                                        {/* Left cluster: Checkbox + Side [S]/[B] + Type (C/P/FUT) + Strike + Expiry + Leverage */}
                                                        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                                                            <input
                                                                type="checkbox"
                                                                checked={leg.selected}
                                                                onChange={() => handleToggleLegSelection(leg.id)}
                                                                className="w-4 h-4 rounded bg-[#171c2b] border-[#3e271a] accent-amber-500 text-amber-500 focus:ring-0 cursor-pointer shrink-0"
                                                            />

                                                            {/* Side Badge [S] or [B] */}
                                                            <button
                                                                type="button"
                                                                onClick={() => handleUpdateLegAction(leg.id, isSell ? "BUY" : "SELL")}
                                                                className={`w-6 h-6 rounded flex items-center justify-center font-bold text-xs border transition cursor-pointer shrink-0 ${
                                                                    isSell
                                                                        ? "border-[#c2410c] bg-[#3a1a10] text-[#f97316] hover:bg-[#4d2315]"
                                                                        : "border-[#059669] bg-[#063523] text-[#34d399] hover:bg-[#084d33]"
                                                                }`}
                                                                title={`Click to switch to ${isSell ? "BUY" : "SELL"}`}
                                                            >
                                                                {isSell ? "S" : "B"}
                                                            </button>

                                                            {/* Option Type Dropdown: C / P / FUT */}
                                                            <ThemeSelect
                                                                value={isFut ? "FUT" : leg.type === "CALL" ? "C" : "P"}
                                                                onChange={(e) => {
                                                                    const v = e.target.value;
                                                                    handleUpdateLegType(leg.id, v === "C" ? "CALL" : v === "P" ? "PUT" : "FUT");
                                                                }}
                                                                aria-label="Leg option type"
                                                                className="rounded border border-line/60 bg-surface-raised px-1.5 py-0.5 font-bold text-fg text-xs"
                                                            >
                                                                <option value="C">C</option>
                                                                <option value="P">P</option>
                                                                <option value="FUT">FUT</option>
                                                            </ThemeSelect>

                                                            {/* Strike Dropdown */}
                                                            {!isFut ? (
                                                                <ThemeSelect
                                                                    value={leg.strike}
                                                                    onChange={(e) => handleUpdateLegStrike(leg.id, Number(e.target.value))}
                                                                    aria-label="Leg strike"
                                                                    className="rounded border border-line/60 bg-surface-raised px-1.5 py-0.5 font-bold text-fg text-xs"
                                                                >
                                                                    {availableStrikes.map((stk) => (
                                                                        <option key={stk} value={stk}>
                                                                            {stk}
                                                                        </option>
                                                                    ))}
                                                                </ThemeSelect>
                                                            ) : (
                                                                <span className="font-bold text-purple-300 text-xs">
                                                                    {formatNumber(leg.strike, 0)}
                                                                </span>
                                                            )}

                                                            {/* Expiry Dropdown (DDMMYY format) */}
                                                            {!isFut ? (
                                                                <ThemeSelect
                                                                    value={leg.expiry}
                                                                    onChange={(e) => handleUpdateLegExpiry(leg.id, e.target.value)}
                                                                    aria-label="Leg expiry"
                                                                    className="rounded border border-line/60 bg-surface-raised px-1.5 py-0.5 font-bold text-fg text-xs"
                                                                >
                                                                    {availableExpiries.map((exp, idx) => {
                                                                        const label = typeof exp === "string" ? exp : exp.label;
                                                                        const code = getDeltaExpiryCode(label);
                                                                        return (
                                                                            <option key={idx} value={label}>
                                                                                {code}
                                                                            </option>
                                                                        );
                                                                    })}
                                                                </ThemeSelect>
                                                            ) : (
                                                                <span className="text-[0.625rem] text-purple-400 font-bold">PERP</span>
                                                            )}

                                                            {/* Leverage Badge [200x] / [100x] */}
                                                            <span className="px-1.5 py-0.5 rounded border border-[#ff9933]/60 bg-[#24170d] text-[#ff9933] text-[0.625rem] font-bold tracking-tight shrink-0">
                                                                {leg.leverage || currentCoinConfig.leverage || "200x"}
                                                            </span>
                                                        </div>

                                                        {/* Right cluster: [M] Market Price + Live Price dropdown + Trash */}
                                                        <div className="flex items-center gap-2.5 shrink-0">
                                                            {/* [M] Market Price badge */}
                                                            <div className="flex items-center gap-1.5 hidden sm:flex">
                                                                <span className="w-5 h-5 rounded flex items-center justify-center font-bold text-[0.625rem] border border-[#ff9933]/60 bg-[#24170d] text-[#ff9933]">
                                                                    M
                                                                </span>
                                                                <span className="text-xs text-gray-300 font-medium font-sans">
                                                                    Market Price
                                                                </span>
                                                            </div>

                                                            {/* Price Dropdown / Selector */}
                                                            <ThemeSelect
                                                                value={leg.priceSource || "MARK"}
                                                                onChange={(e) => handleSetLegPriceSource(leg.id, e.target.value)}
                                                                className="bg-surface-raised border border-line rounded-md px-2 py-1 text-xs font-bold text-fg"
                                                                title="Execution Price"
                                                                aria-label="Execution price source"
                                                            >
                                                                <option value="MARK">
                                                                    {formatNumber(leg.markPrice || leg.price, 2)} USD
                                                                </option>
                                                                {leg.bidPrice > 0 && (
                                                                    <option value="BID">
                                                                        Bid: {formatNumber(leg.bidPrice, 2)} USD
                                                                    </option>
                                                                )}
                                                                {leg.askPrice > 0 && (
                                                                    <option value="ASK">
                                                                        Ask: {formatNumber(leg.askPrice, 2)} USD
                                                                    </option>
                                                                )}
                                                            </ThemeSelect>

                                                            {/* Trash button */}
                                                            <button
                                                                type="button"
                                                                onClick={() => handleRemoveLeg(leg.id)}
                                                                className="text-gray-400 hover:text-rose-400 p-1 transition cursor-pointer"
                                                                title="Remove this leg"
                                                            >
                                                                <FiTrash2 size={14} />
                                                            </button>
                                                        </div>
                                                    </div>
                                                );
                                            })
                                        ) : (
                                            <div className="text-center py-6 text-gray-500 text-xs">
                                                No legs added. Hover over Option Chain mark prices and click <strong>Buy</strong> or <strong>Sell</strong> to build your strategy.
                                            </div>
                                        )}
                                    </div>
                                </>
                            )}
                        </div>

                        {/* 2. STRATEGY PAYOFF ENGINE & METRICS CARD MATCHING DELTA EXCHANGE */}
                        <div className="rounded-xl bg-[#111319] border border-[#202533] p-3 flex flex-col gap-3 shadow-xl text-white">
                            {/* Card Header: Strategy PayOff (Selected count) + Collapse chevron */}
                            <div className="flex items-center justify-between">
                                <h3 className="font-bold text-sm text-gray-100">
                                    Strategy PayOff ({activeSelectedLegs.length} / {strategyLegs.length} Selected)
                                </h3>
                                <button
                                    type="button"
                                    onClick={() => setIsPayoffCollapsed(!isPayoffCollapsed)}
                                    className="p-1 rounded text-gray-400 hover:text-white cursor-pointer transition"
                                    title={isPayoffCollapsed ? "Expand PayOff" : "Collapse PayOff"}
                                >
                                    <FiChevronUp
                                        size={16}
                                        className={`transition-transform duration-200 ${isPayoffCollapsed ? "rotate-180" : ""}`}
                                    />
                                </button>
                            </div>

                            {!isPayoffCollapsed && (
                                <>
                                    {/* 4 Metrics Strip matching screenshot: Max Profit, Max Loss, Reward / Risk, Breakeven */}
                                    <div className="grid grid-cols-4 gap-2 pt-1 border-t border-[#1b202c] text-xs">
                                        <div>
                                            <span className="text-[0.6875rem] text-gray-400 block font-sans">Max Profit</span>
                                            <strong className="text-xs font-bold text-emerald-400 font-mono">
                                                {payoffMetrics.isMaxProfitUnlimited ? (
                                                    "Unlimited"
                                                ) : (
                                                    `${formatNumber(payoffMetrics.maxProfit, 2)} USD`
                                                )}
                                            </strong>
                                        </div>

                                        <div>
                                            <span className="text-[0.6875rem] text-gray-400 block font-sans">Max Loss</span>
                                            <strong className="text-xs font-bold text-rose-400 font-mono">
                                                {payoffMetrics.isMaxLossUnlimited ? (
                                                    "Unlimited"
                                                ) : (
                                                    `${formatNumber(payoffMetrics.maxLoss, 2)} USD`
                                                )}
                                            </strong>
                                        </div>

                                        <div>
                                            <span className="text-[0.6875rem] text-gray-400 block font-sans">Reward / Risk</span>
                                            <strong className="text-xs font-bold text-gray-200 font-mono">
                                                {payoffMetrics.rewardRisk === "N/A" || payoffMetrics.rewardRisk === "Unlimited"
                                                    ? "NA"
                                                    : payoffMetrics.rewardRisk}
                                            </strong>
                                        </div>

                                        <div>
                                            <span className="text-[0.6875rem] text-gray-400 block font-sans">Breakeven</span>
                                            <strong className="text-xs font-bold text-gray-200 font-mono truncate block" title={payoffMetrics.breakevens?.join(", ")}>
                                                {payoffMetrics.breakevens && payoffMetrics.breakevens.length > 0
                                                    ? payoffMetrics.breakevens.map((b) => Number(b).toFixed(2)).join(", ")
                                                    : "NA"}
                                            </strong>
                                        </div>
                                    </div>

                                    {/* View Tabs: PNL Chart | PNL Table | Greeks Table */}
                                    <div className="flex items-center rounded-lg bg-[#0c0e14] border border-[#212635] p-1 text-xs font-semibold">
                                        <button
                                            type="button"
                                            onClick={() => setPayoffTab("chart")}
                                            className={`flex-1 py-1.5 rounded-md transition-all cursor-pointer text-center ${
                                                payoffTab === "chart"
                                                    ? "border border-amber-500/80 bg-[#211a14] text-amber-400 font-bold shadow-xs"
                                                    : "text-gray-400 hover:text-white"
                                            }`}
                                        >
                                            PNL Chart
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setPayoffTab("pnl_table")}
                                            className={`flex-1 py-1.5 rounded-md transition-all cursor-pointer text-center ${
                                                payoffTab === "pnl_table"
                                                    ? "border border-amber-500/80 bg-[#211a14] text-amber-400 font-bold shadow-xs"
                                                    : "text-gray-400 hover:text-white"
                                            }`}
                                        >
                                            PNL Table
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setPayoffTab("greeks")}
                                            className={`flex-1 py-1.5 rounded-md transition-all cursor-pointer text-center ${
                                                payoffTab === "greeks"
                                                    ? "border border-amber-500/80 bg-[#211a14] text-amber-400 font-bold shadow-xs"
                                                    : "text-gray-400 hover:text-white"
                                            }`}
                                        >
                                            Greeks Table
                                        </button>
                                    </div>

                                    {/* TAB 1: PNL Chart with Dual Y-Axis and Open Interest Bars */}
                                    {payoffTab === "chart" && (
                                        <div className="flex flex-col bg-[#0a0d13] rounded-lg border border-[#1b202c] overflow-hidden">
                                            {/* Legend Bar: — On Expiry Date | Current Spot Price 74008.30 | — On Target Date */}
                                            <div className="flex flex-wrap items-center justify-center gap-3 text-[0.6875rem] text-gray-300 py-2 border-b border-[#1b202c] font-mono">
                                                <span className="flex items-center gap-1.5 text-teal-400 font-semibold">
                                                    <span className="w-3.5 h-0.5 bg-teal-400 rounded-full inline-block" />
                                                    <span>On Expiry Date</span>
                                                </span>
                                                <span className="text-gray-600 hidden sm:inline">|</span>
                                                <span className="text-gray-300 font-semibold">
                                                    Current Spot Price <strong className="text-white font-mono">{formatNumber(chainData.spotPrice || 74008.30, 2)}</strong>
                                                </span>
                                                <span className="text-gray-600 hidden sm:inline">|</span>
                                                <span className="flex items-center gap-1.5 text-orange-400 font-semibold">
                                                    <span className="w-3.5 h-0.5 bg-orange-400 rounded-full inline-block" />
                                                    <span>On Target Date</span>
                                                </span>
                                            </div>

                                            <div className="h-[260px] sm:h-[290px] w-full p-2 relative">
                                                <ResponsiveContainer width="100%" height="100%">
                                                    <ComposedChart data={payoffMetrics.chartData} margin={{ top: 10, right: 35, left: 10, bottom: 0 }}>
                                                        <CartesianGrid stroke="#171b26" strokeDasharray="3 3" />
                                                        <XAxis dataKey="price" stroke="#4b5563" tick={{ fontSize: 9, fill: "#9ca3af" }} />
                                                        
                                                        {/* Left Y-Axis: Profit / Loss (USD) */}
                                                        <YAxis
                                                            yAxisId="pnl"
                                                            stroke="#4b5563"
                                                            tick={{ fontSize: 9, fill: "#9ca3af" }}
                                                            tickFormatter={(val) => Number(val).toFixed(2)}
                                                        />

                                                        {/* Right Y-Axis: Open Interest */}
                                                        <YAxis
                                                            yAxisId="oi"
                                                            orientation="right"
                                                            stroke="#4b5563"
                                                            tick={{ fontSize: 9, fill: "#9ca3af" }}
                                                            tickFormatter={(val) => {
                                                                if (val >= 1e6) return `${(val / 1e6).toFixed(1)}M`;
                                                                if (val >= 1e3) return `${(val / 1e3).toFixed(0)}K`;
                                                                return val;
                                                            }}
                                                        />

                                                        <Tooltip
                                                            contentStyle={{ backgroundColor: "#121622", borderColor: "#2b344a", fontSize: "11px", color: "#fff" }}
                                                            formatter={(val, name) => [
                                                                name === "callOi" || name === "putOi"
                                                                    ? formatCompact(val)
                                                                    : formatMoney(val, 2),
                                                                name === "callOi" ? "Call OI" : name === "putOi" ? "Put OI" : name
                                                            ]}
                                                            labelFormatter={(lbl) => `${selectedCoin} Price: $${lbl}`}
                                                        />

                                                        <ReferenceLine yAxisId="pnl" y={0} stroke="#374151" strokeWidth={1} />
                                                        <ReferenceLine
                                                            yAxisId="pnl"
                                                            x={chainData.spotPrice}
                                                            stroke="#14b8a6"
                                                            strokeWidth={2}
                                                        />

                                                        {/* Open Interest Bars on secondary Y-axis */}
                                                        <Bar yAxisId="oi" dataKey="callOi" fill="#059669" opacity={0.6} barSize={6} name="Call OI" />
                                                        <Bar yAxisId="oi" dataKey="putOi" fill="#dc2626" opacity={0.6} barSize={6} name="Put OI" />

                                                        {/* Payoff Area & Lines */}
                                                        <Area yAxisId="pnl" type="monotone" dataKey="profitArea" fill="#047857" fillOpacity={0.25} stroke="none" />
                                                        <Area yAxisId="pnl" type="monotone" dataKey="lossArea" fill="#b91c1c" fillOpacity={0.25} stroke="none" />
                                                        <Line yAxisId="pnl" type="monotone" dataKey="expiryPnl" stroke="#14b8a6" strokeWidth={2.5} dot={false} name="On Expiry Date" />
                                                        <Line yAxisId="pnl" type="monotone" dataKey="targetPnl" stroke="#f97316" strokeWidth={2} dot={false} name="On Target Date" />
                                                    </ComposedChart>
                                                </ResponsiveContainer>
                                            </div>

                                            {/* Target Date Simulator & Vega Stress Test Controls */}
                                            <div className="p-2.5 bg-[#0e111a] border-t border-[#1b202c] space-y-2 text-xs">
                                                <div className="flex items-center justify-between text-[0.6875rem] text-gray-400 font-mono">
                                                    <span>Target Price: <strong className="text-white">${formatNumber(targetPrice)}</strong></span>
                                                    <span>PnL at Target: <strong className={targetPricePnl >= 0 ? "text-emerald-400" : "text-rose-400"}>{targetPricePnl >= 0 ? "+" : ""}{formatMoney(targetPricePnl, 2)}</strong></span>
                                                </div>
                                                <input
                                                    type="range"
                                                    min={(chainData.spotPrice || 74000) * 0.8}
                                                    max={(chainData.spotPrice || 74000) * 1.2}
                                                    step={10}
                                                    value={targetPrice}
                                                    onChange={(e) => setTargetPrice(Number(e.target.value))}
                                                    className="w-full accent-amber-500 cursor-pointer h-1.5"
                                                />
                                            </div>
                                        </div>
                                    )}

                                    {/* TAB 2: PNL Table */}
                                    {payoffTab === "pnl_table" && (
                                        <div className="h-[260px] overflow-y-auto bg-[#0a0d13] rounded-lg p-2 font-mono text-[0.6875rem] text-gray-300 custom-scrollbar border border-[#1b202c]">
                                            <table className="w-full text-center">
                                                <thead>
                                                    <tr className="text-gray-400 border-b border-[#1c2233]">
                                                        <th className="py-1">{selectedCoin} Price</th>
                                                        <th className="py-1">Expiry PnL</th>
                                                        <th className="py-1">Target PnL</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {payoffMetrics.chartData.slice(0, 40).map((pt, i) => (
                                                        <tr key={i} className="hover:bg-[#141926]">
                                                            <td className="py-1 text-white">${pt.price}</td>
                                                            <td className={pt.expiryPnl >= 0 ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                                                                {formatMoney(pt.expiryPnl, 2)}
                                                            </td>
                                                            <td className={pt.targetPnl >= 0 ? "text-amber-400" : "text-rose-400"}>
                                                                {formatMoney(pt.targetPnl, 2)}
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}

                                    {/* TAB 3: Greeks Table */}
                                    {payoffTab === "greeks" && (
                                        <div className="p-3 bg-[#0a0d13] rounded-lg border border-[#1b202c] flex flex-col gap-3 font-mono text-xs">
                                            <div className="grid grid-cols-4 gap-2 text-center">
                                                <div className="p-2 rounded bg-[#11141f] border border-[#1f2535]">
                                                    <span className="text-[0.625rem] text-gray-400 block font-sans">Net Delta</span>
                                                    <strong className={`text-xs font-bold ${strategyGreeks.delta >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                                        {strategyGreeks.delta >= 0 ? "+" : ""}{strategyGreeks.delta.toFixed(4)}
                                                    </strong>
                                                </div>
                                                <div className="p-2 rounded bg-[#11141f] border border-[#1f2535]">
                                                    <span className="text-[0.625rem] text-gray-400 block font-sans">Net Theta</span>
                                                    <strong className={`text-xs font-bold ${strategyGreeks.theta >= 0 ? "text-emerald-400" : "text-amber-400"}`}>
                                                        {strategyGreeks.theta >= 0 ? "+" : ""}${formatNumber(strategyGreeks.theta, 2)}/d
                                                    </strong>
                                                </div>
                                                <div className="p-2 rounded bg-[#11141f] border border-[#1f2535]">
                                                    <span className="text-[0.625rem] text-gray-400 block font-sans">Net Gamma</span>
                                                    <strong className="text-xs font-bold text-blue-400">
                                                        {strategyGreeks.gamma.toFixed(6)}
                                                    </strong>
                                                </div>
                                                <div className="p-2 rounded bg-[#11141f] border border-[#1f2535]">
                                                    <span className="text-[0.625rem] text-gray-400 block font-sans">Net Vega</span>
                                                    <strong className={`text-xs font-bold ${strategyGreeks.vega >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                                        {strategyGreeks.vega >= 0 ? "+" : ""}${formatNumber(strategyGreeks.vega, 2)}
                                                    </strong>
                                                </div>
                                            </div>

                                            <div className="overflow-x-auto custom-scrollbar max-h-[140px]">
                                                <table className="w-full text-center text-[0.625rem]">
                                                    <thead>
                                                        <tr className="text-gray-400 border-b border-[#1c2233]">
                                                            <th className="py-1 text-left">Leg</th>
                                                            <th className="py-1">Side</th>
                                                            <th className="py-1">Delta</th>
                                                            <th className="py-1">Theta</th>
                                                            <th className="py-1">Gamma</th>
                                                            <th className="py-1">Vega</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-[#171c2a]">
                                                        {activeSelectedLegs.map((leg) => (
                                                            <tr key={leg.id} className="hover:bg-[#131724]">
                                                                <td className="py-1 text-left text-white font-bold">
                                                                    {leg.strike} {leg.type}
                                                                </td>
                                                                <td className={`py-1 font-bold ${leg.action === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>
                                                                    {leg.action}
                                                                </td>
                                                                <td className="py-1 text-gray-300">{Number(leg.delta || 0).toFixed(2)}</td>
                                                                <td className="py-1 text-gray-300">{Number(leg.theta || 0).toFixed(1)}</td>
                                                                <td className="py-1 text-gray-300">{Number(leg.gamma || 0).toFixed(4)}</td>
                                                                <td className="py-1 text-gray-300">{Number(leg.vega || 0).toFixed(1)}</td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>
                                    )}

                                    {/* Small Dialog Opener for SL/TP */}
                                    <div className="flex items-center justify-between text-xs bg-[#0c0f17] p-2 rounded-lg border border-[#1b202c]">
                                        <div className="flex items-center gap-1.5 text-gray-400 text-[0.6875rem]">
                                            <FiShield size={12} className={enableStopLoss ? "text-rose-400" : "text-gray-500"} />
                                            <span>Risk Controls:</span>
                                            <span className={enableStopLoss ? "text-rose-400 font-mono font-bold" : "text-gray-500"}>
                                                {enableStopLoss ? `${slType === "mtm_loss" ? `-$${slValue} MTM` : `-${slValue}%`} SL` : "Disabled"}
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setIsSlModalOpen(true)}
                                            className="px-2 py-0.5 rounded bg-[#141926] hover:bg-[#1f2638] text-amber-300 border border-amber-500/30 text-[0.6875rem] font-bold transition flex items-center gap-1 cursor-pointer"
                                        >
                                            <FiSliders size={10} className="text-amber-400" />
                                            <span>Config SL/TP</span>
                                        </button>
                                    </div>
                                </>
                            )}
                        </div>

                        {/* 3. EXECUTION FOOTER MATCHING DELTA EXCHANGE SCREENSHOT */}
                        <div className="rounded-xl overflow-hidden bg-[#12141a] border border-[#212635] shadow-2xl flex flex-col">
                            {/* Red Warning Banner when demoBalance < orderMargin */}
                            {demoBalance < (payoffMetrics.orderMargin || 1) && (
                                <div className="bg-[#381010] border-b border-rose-900/60 px-3.5 py-2.5 flex items-center justify-between text-xs">
                                    <div className="flex items-center gap-2 text-[#ef5350] font-medium">
                                        <FiAlertCircle size={15} className="shrink-0 text-[#ef5350]" />
                                        <span>Insufficient balance to place this order</span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setDemoBalance((prev) => prev + 10000);
                                        }}
                                        className="text-[#ff9933] hover:underline font-bold cursor-pointer text-xs shrink-0"
                                    >
                                        + Add Funds
                                    </button>
                                </div>
                            )}

                            {/* Order Margin Row & Large Place Order CTA Button */}
                            <div className="p-3.5 flex flex-wrap items-center justify-between gap-3 bg-[#11141c]">
                                {/* Left Column: Order Margin with refresh & Available Margin */}
                                <div className="flex flex-col gap-1.5 font-mono">
                                    <div className="flex items-center gap-2 text-xs">
                                        <span className="text-gray-400 flex items-center gap-1 font-sans">
                                            Order Margin
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setRefreshing(true);
                                                    setTimeout(() => setRefreshing(false), 300);
                                                }}
                                                className="text-amber-400 hover:text-amber-300 cursor-pointer ml-0.5"
                                                title="Recalculate margin"
                                            >
                                                <FiRefreshCw size={11} className={refreshing ? "animate-spin" : ""} />
                                            </button>
                                        </span>
                                        <span className="text-gray-400 ml-1">
                                            <span
                                                className="underline decoration-dotted text-gray-400 cursor-pointer hover:text-white mr-1.5 font-sans"
                                                title="Cross-margining portfolio margin benefit"
                                            >
                                                Reduce ?
                                            </span>
                                            <strong className="text-white font-bold">
                                                ${formatNumber(payoffMetrics.orderMargin ?? 0, 2)}
                                            </strong>
                                        </span>
                                    </div>

                                    <div className="flex items-center gap-2 text-xs">
                                        <span className="text-gray-400 font-sans">Available Margin</span>
                                        <strong className="text-white font-bold ml-auto">
                                            ${formatNumber(demoBalance || 0, 0)}
                                        </strong>
                                    </div>
                                </div>

                                {/* Right CTA Button: Place Order (activeLegs) */}
                                <button
                                    type="button"
                                    onClick={handlePlaceOrder}
                                    disabled={activeSelectedLegs.length === 0}
                                    className="flex-1 sm:flex-none min-w-[180px] py-3 px-5 rounded-lg bg-[#5a2e12] hover:bg-[#6e3715] text-[#ffc599] border border-[#85431b] font-bold text-sm shadow-lg transition-all cursor-pointer flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
                                    title="Place Virtual Paper Trade Order"
                                >
                                    <span>Place Order</span>
                                    <span>({activeSelectedLegs.length})</span>
                                </button>
                            </div>

                            {/* Order Success notification banner */}
                            {orderSuccessMsg && (
                                <div className="p-2.5 bg-emerald-950/60 border-t border-emerald-500/30 text-emerald-300 text-xs font-bold flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                        <FiCheckCircle size={14} className="text-emerald-400 shrink-0" />
                                        <span>{orderSuccessMsg}</span>
                                    </div>
                                    <Link
                                        to="/paper-trade"
                                        className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[0.6875rem] font-bold shrink-0 flex items-center gap-1 shadow transition"
                                    >
                                        <span>View Position</span>
                                        <FiExternalLink size={11} />
                                    </Link>
                                </div>
                            )}
                        </div>
                            </>
                        )}
                    </div>
                )}
            </div>

            {/* ------------------------------------------------------------- */}
            {/* 4. BOTTOM TABS: POSITIONS, STOP ORDERS, OPEN ORDERS, FILLS    */}
            {/* ------------------------------------------------------------- */}
            <div
                ref={positionsPanelRef}
                id="positions-panel"
                className={`mx-2 lg:mx-4 mb-6 rounded-xl bg-[#11141f] border border-[#1f2535] overflow-hidden ${
                    mobileTab === "positions" ? "block" : "hidden lg:block"
                }`}
            >
                {/* Bottom Header Tabs */}
                <div className="bg-[#151926] px-4 py-2 border-b border-[#23293d] flex items-center justify-between gap-3 text-xs font-bold">
                    <div className="flex items-center gap-4 overflow-x-auto custom-scrollbar py-0.5">
                        {[
                            { id: "positions", label: `Positions (${positions.length})` },
                            { id: "stop_orders", label: `Stop Orders (${stopOrders.length})` },
                            { id: "open_orders", label: `Open Orders (${openOrders.length})` },
                            { id: "fills", label: `Fills (${fills.length})` },
                            { id: "order_history", label: `Order History (${orderHistory.length})` },
                        ].map((tab) => (
                            <button
                                key={tab.id}
                                onClick={() => setBottomTab(tab.id)}
                                className={`pb-1 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
                                    bottomTab === tab.id
                                        ? "text-amber-400 border-b-2 border-amber-500 font-extrabold"
                                        : "text-gray-400 hover:text-gray-200"
                                }`}
                            >
                                <span>{tab.label}</span>
                                {tab.id === "stop_orders" && stopOrders.length > 0 && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                                )}
                            </button>
                        ))}
                    </div>

                    {/* Quick status badge */}
                    <div className="hidden sm:flex items-center gap-2 font-mono text-[0.6875rem] text-gray-400">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                        <span>Delta Derivatives Sim</span>
                    </div>
                </div>

                {/* Portfolio Summary KPI Bar (shown whenever there are open positions) */}
                {positions.length > 0 && (
                    <div className="p-3.5 bg-[#0e121b] border-b border-[#1f2535] flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-4 lg:gap-6 font-mono text-xs">
                            {/* Total Unrealized PnL */}
                            <div className="flex flex-col">
                                <span className="text-[0.625rem] text-gray-400 font-sans uppercase tracking-wider font-semibold">Total Unrealized P&L</span>
                                <div className="flex items-center gap-1.5">
                                    <span className={`w-2 h-2 rounded-full animate-ping ${portfolioSummary.totalUnrealizedPnl >= 0 ? "bg-emerald-400" : "bg-rose-400"}`} />
                                    <span className={`font-black text-sm lg:text-base ${portfolioSummary.totalUnrealizedPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                        {portfolioSummary.totalUnrealizedPnl >= 0 ? "+" : ""}{formatMoney(portfolioSummary.totalUnrealizedPnl, currency === "INR" ? 0 : 2)}
                                    </span>
                                    <span className={`text-[0.6875rem] font-bold px-1.5 py-0.2 rounded ${
                                        portfolioSummary.totalUnrealizedPnl >= 0 ? "bg-emerald-500/20 text-emerald-400" : "bg-rose-500/20 text-rose-400"
                                    }`}>
                                        {portfolioSummary.totalMarginUsed > 0
                                            ? `${portfolioSummary.totalUnrealizedPnl >= 0 ? "+" : ""}${((portfolioSummary.totalUnrealizedPnl / portfolioSummary.totalMarginUsed) * 100).toFixed(2)}%`
                                            : "0.00%"}
                                    </span>
                                </div>
                            </div>

                            {/* Open Positions Count */}
                            <div className="flex flex-col border-l border-[#222a3d] pl-4">
                                <span className="text-[0.625rem] text-gray-400 font-sans uppercase tracking-wider font-semibold">Open Positions</span>
                                <span className="font-bold text-white text-xs lg:text-sm">
                                    {positions.length} Contract{positions.length > 1 ? "s" : ""}
                                </span>
                            </div>

                            {/* Margin in Use */}
                            <div className="flex flex-col border-l border-[#222a3d] pl-4">
                                <span className="text-[0.625rem] text-gray-400 font-sans uppercase tracking-wider font-semibold">Margin Used</span>
                                <span className="font-bold text-gray-200 text-xs lg:text-sm">
                                    {formatMoney(portfolioSummary.totalMarginUsed, currency === "INR" ? 0 : 2)}
                                </span>
                            </div>

                            {/* Simulated Demo Wallet */}
                            <div className="hidden sm:flex flex-col border-l border-[#222a3d] pl-4">
                                <span className="text-[0.625rem] text-gray-400 font-sans uppercase tracking-wider font-semibold">Available Wallet</span>
                                <span className="font-bold text-amber-400 text-xs lg:text-sm">
                                    {formatMoney(demoBalance, currency === "INR" ? 0 : 0)}
                                </span>
                            </div>
                        </div>

                        {/* Right side actions */}
                        <div className="flex items-center gap-2">
                            {!isAuthenticated && (
                                <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-300 border border-amber-500/30 text-[0.6875rem] font-medium">
                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                                    <span>Demo Mode (Guest)</span>
                                </span>
                            )}
                            <button
                                onClick={handleCloseAllPositions}
                                className="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/40 text-xs font-bold transition-all cursor-pointer shadow-xs flex items-center gap-1.5"
                                title="Market close all open positions"
                            >
                                <FiTrash2 size={12} />
                                <span>Close All Positions</span>
                            </button>
                        </div>
                    </div>
                )}

                {/* Guest Mode Informational Banner (Non-blocking) */}
                {!isAuthenticated && positions.length > 0 && (
                    <div className="bg-amber-500/10 border-b border-amber-500/20 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
                        <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                            <span>
                                <strong>Delta Derivatives Simulation Mode:</strong> 24/7 crypto demo execution with real-time mark prices and zero restrictions.
                            </span>
                        </div>
                        <div className="flex items-center gap-2">
                            <button
                                onClick={() => navigate(`/login?mode=login&redirect=${selfPath}`)}
                                className="text-amber-300 hover:text-white font-bold underline cursor-pointer"
                            >
                                Log In
                            </button>
                            <span className="text-gray-500">•</span>
                            <button
                                onClick={() => navigate(`/login?mode=signup&redirect=${selfPath}`)}
                                className="text-amber-300 hover:text-white font-bold underline cursor-pointer"
                            >
                                Sign Up to Save History
                            </button>
                        </div>
                    </div>
                )}

                {/* 1. POSITIONS TABLE */}
                {bottomTab === "positions" && (
                    <div className="overflow-x-auto custom-scrollbar">
                        {positions.length > 0 ? (
                            <table className="w-full text-left font-mono text-xs">
                                <thead className="bg-[#141926] text-gray-400 uppercase text-[0.625rem] font-bold tracking-wider border-b border-[#232a3d]">
                                    <tr>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Contract</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Side</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Size</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Entry Price</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Mark Price</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Unrealized P&L</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Stop Loss</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Take Profit</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[#1b2030]">
                                    {positions.map((pos) => (
                                        <tr key={pos.id} className="hover:bg-[#161a28] transition-colors">
                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                <div className="flex items-center gap-2">
                                                    <span className="w-6 h-6 rounded-md bg-[#181d2c] border border-[#2b344a] flex items-center justify-center text-xs font-bold text-amber-400">
                                                        {pos.coinIcon || (pos.coinSymbol === "ETH" ? "Ξ" : pos.coinSymbol === "SOL" ? "◎" : "₿")}
                                                    </span>
                                                    <div>
                                                        <div className="flex items-center gap-1.5 font-mono font-bold text-white text-xs">
                                                            <span>{pos.coinSymbol || "BTC"}</span>
                                                            <span className={`px-1.5 py-0.2 rounded text-[0.625rem] font-black ${
                                                                pos.type === "FUT"
                                                                    ? "bg-purple-500/20 text-purple-300"
                                                                    : pos.type === "CALL"
                                                                    ? "bg-emerald-500/20 text-emerald-400"
                                                                    : "bg-rose-500/20 text-rose-400"
                                                            }`}>
                                                                {pos.type === "FUT"
                                                                    ? "PERP"
                                                                    : `${pos.strike?.toLocaleString()} ${pos.type === "CALL" ? "CE" : "PE"}`}
                                                            </span>
                                                        </div>
                                                        <div className="text-[0.625rem] text-gray-400 font-mono">
                                                            {pos.expiry}
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                <span className={`px-2 py-0.5 rounded font-black text-[0.625rem] ${
                                                    pos.side === "BUY" ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" : "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                                                }`}>
                                                    {pos.side}
                                                </span>
                                            </td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-gray-300 font-semibold">{pos.size}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-gray-300">{formatMoney(pos.entryPrice, 2)}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-white font-bold">
                                                {formatMoney(pos.markPrice, 2)}
                                            </td>
                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                <div className={`font-bold ${pos.unrealizedPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                                    <span>{pos.unrealizedPnl >= 0 ? "+" : ""}{formatMoney(pos.unrealizedPnl, 2)}</span>
                                                    <span className="text-[0.625rem] ml-1 opacity-80">
                                                        ({pos.pnlPct >= 0 ? "+" : ""}{pos.pnlPct.toFixed(1)}%)
                                                    </span>
                                                </div>
                                            </td>
                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                <span className="px-2 py-0.5 rounded bg-rose-900/30 text-rose-300 border border-rose-700/40 text-[0.6875rem] font-bold inline-flex items-center gap-1">
                                                    <FiShield size={10} className="text-rose-400" />
                                                    <span>{pos.slAmountUsd ? `-${formatMoney(pos.slAmountUsd, 0)} MTM` : pos.slTrigger || "None"}</span>
                                                </span>
                                            </td>
                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                <span className="px-2 py-0.5 rounded bg-emerald-900/30 text-emerald-300 border border-emerald-700/40 text-[0.6875rem] font-bold inline-flex items-center gap-1">
                                                    <FiTarget size={10} className="text-emerald-400" />
                                                    <span>{pos.tpAmountUsd ? `+${formatMoney(pos.tpAmountUsd, 0)} MTM` : pos.tpTrigger || "None"}</span>
                                                </span>
                                            </td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-right space-x-1.5">
                                                <button
                                                    onClick={() => handleOpenEditSlModal(pos)}
                                                    className="px-2.5 py-1 rounded bg-[#232b3d] hover:bg-[#2e3952] text-gray-300 hover:text-white border border-gray-700 text-[0.6875rem] font-bold transition-colors inline-flex items-center gap-1 cursor-pointer"
                                                >
                                                    <FiEdit3 size={11} />
                                                    <span>Edit SL</span>
                                                </button>
                                                <button
                                                    onClick={() => handleClosePosition(pos.id)}
                                                    className="px-2.5 py-1 rounded bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 text-[0.6875rem] font-bold transition-colors cursor-pointer"
                                                >
                                                    Market Close
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        ) : !isAuthenticated ? (
                            <div className="p-8 sm:p-12 flex flex-col items-center justify-center text-center space-y-4 bg-[#0d1017]">
                                <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 shadow-xl shadow-amber-950/50">
                                    <FiLayers size={26} />
                                </div>
                                <div className="space-y-1.5 max-w-md">
                                    <h3 className="text-base sm:text-lg font-bold text-white tracking-tight">
                                        No Active Crypto Positions
                                    </h3>
                                    <p className="text-xs text-gray-400 leading-relaxed">
                                        Build a multi-leg crypto strategy using the Option Chain above and click <strong>Execute Strategy with Stop Loss</strong> to test trades in the Delta Simulator.
                                    </p>
                                </div>
                                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                                    <button
                                        onClick={() => {
                                            if (chainTableContainerRef.current) {
                                                chainTableContainerRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
                                            }
                                        }}
                                        className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-extrabold text-xs shadow-lg shadow-amber-950/50 transition cursor-pointer flex items-center gap-2 hover:scale-[1.02]"
                                    >
                                        <FiGrid size={13} />
                                        <span>Open Option Chain</span>
                                    </button>
                                    <button
                                        onClick={() => navigate(`/login?mode=login&redirect=${selfPath}`)}
                                        className="px-5 py-2.5 rounded-xl border border-[#2e374f] text-gray-300 hover:text-white hover:bg-[#161c2b] font-bold text-xs transition cursor-pointer"
                                    >
                                        <span>Log In to Sync Profile</span>
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div className="text-center py-12 text-gray-500 text-xs">
                                No open positions. Build a strategy above and click <strong>Execute Strategy</strong> to place orders.
                            </div>
                        )}
                    </div>
                )}

                {/* 2. STOP ORDERS TABLE */}
                {bottomTab === "stop_orders" && (
                    <div className="overflow-x-auto custom-scrollbar">
                        {stopOrders.length > 0 ? (
                            <table className="w-full text-left font-mono text-xs">
                                <thead className="bg-[#141926] text-gray-400 uppercase text-[0.625rem] font-bold tracking-wider border-b border-[#232a3d]">
                                    <tr>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Order ID</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Target Contract</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Type</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Trigger Condition</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Order Type</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Created At</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap text-right">Action</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[#1b2030]">
                                    {stopOrders.map((so) => (
                                        <tr key={so.id} className="hover:bg-[#161a28] transition-colors">
                                            <td className="py-2.5 px-3 whitespace-nowrap font-bold text-amber-400">{so.id}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-white font-bold">{so.contract}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                <span
                                                    className={`px-2 py-0.5 rounded font-black text-[0.625rem] ${
                                                        so.type === "STOP_LOSS"
                                                            ? "bg-rose-500/20 text-rose-400 border border-rose-500/30"
                                                            : "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                                                    }`}
                                                >
                                                    {so.type === "STOP_LOSS" ? "STOP LOSS" : "TAKE PROFIT"}
                                                </span>
                                            </td>
                                            <td className="py-2.5 px-3 whitespace-nowrap font-bold text-gray-200">{so.condition}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-gray-400">{so.orderType}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-bold text-[0.625rem] inline-flex items-center gap-1">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                                    {so.status}
                                                </span>
                                            </td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-gray-400">{so.createdAt}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-right">
                                                <button
                                                    onClick={() => handleCancelStopOrder(so.id)}
                                                    className="px-2.5 py-1 rounded bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 text-[0.6875rem] font-bold transition-colors cursor-pointer"
                                                >
                                                    Cancel Trigger
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        ) : (
                            <div className="text-center py-10 text-gray-500 text-xs font-mono">
                                No active Stop Loss or Take Profit trigger orders.
                            </div>
                        )}
                    </div>
                )}

                {/* 3. OPEN ORDERS TABLE */}
                {bottomTab === "open_orders" && (
                    <div className="p-8 text-center py-10 text-gray-500 text-xs font-mono">
                        No pending limit orders. All market orders were immediately executed at best Delta price.
                    </div>
                )}

                {/* 4. FILLS TABLE */}
                {bottomTab === "fills" && (
                    <div className="overflow-x-auto custom-scrollbar">
                        {fills.length > 0 ? (
                            <table className="w-full text-left font-mono text-xs">
                                <thead className="bg-[#141926] text-gray-400 uppercase text-[0.625rem] font-bold tracking-wider border-b border-[#232a3d]">
                                    <tr>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Fill ID</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Order ID</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Contract</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Side</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Size</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Executed Price</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Fee</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Time</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Type</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[#1b2030]">
                                    {fills.map((f) => (
                                        <tr key={f.id} className="hover:bg-[#161a28] transition-colors">
                                            <td className="py-2.5 px-3 whitespace-nowrap text-gray-400">{f.id}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap font-bold text-amber-400">{f.orderId}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-white font-bold">{f.contract}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                <span
                                                    className={`px-2 py-0.5 rounded font-black text-[0.625rem] ${
                                                        f.side === "BUY" ? "bg-emerald-500/20 text-emerald-400" : "bg-rose-500/20 text-rose-400"
                                                    }`}
                                                >
                                                    {f.side}
                                                </span>
                                            </td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-gray-300">{f.size}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-white font-bold">{f.price}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-gray-400">{f.fee}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-gray-400">{f.time}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                <span className="px-2 py-0.5 rounded bg-gray-800 text-gray-300 text-[0.625rem] font-bold">
                                                    {f.type}
                                                </span>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        ) : (
                            <div className="text-center py-10 text-gray-500 text-xs font-mono">
                                No execution fills recorded yet.
                            </div>
                        )}
                    </div>
                )}

                {/* 5. ORDER HISTORY TABLE */}
                {bottomTab === "order_history" && (
                    <div className="overflow-x-auto custom-scrollbar">
                        {orderHistory.length > 0 ? (
                            <table className="w-full text-left font-mono text-xs">
                                <thead className="bg-[#141926] text-gray-400 uppercase text-[0.625rem] font-bold tracking-wider border-b border-[#232a3d]">
                                    <tr>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Order ID</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Contract</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Side</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Order Type</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Price</th>
                                        <th className="py-2.5 px-3 whitespace-nowrap">Time</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[#1b2030]">
                                    {orderHistory.map((oh) => (
                                        <tr key={oh.id} className="hover:bg-[#161a28] transition-colors">
                                            <td className="py-2.5 px-3 whitespace-nowrap font-bold text-amber-400">{oh.id}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-white font-bold">{oh.contract}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                <span
                                                    className={`px-2 py-0.5 rounded font-black text-[0.625rem] ${
                                                        oh.side === "BUY" ? "bg-emerald-500/20 text-emerald-400" : "bg-rose-500/20 text-rose-400"
                                                    }`}
                                                >
                                                    {oh.side}
                                                </span>
                                            </td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-gray-400">{oh.type}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap">
                                                <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 text-[0.625rem] font-bold">
                                                    {oh.status}
                                                </span>
                                            </td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-white font-bold">{oh.price}</td>
                                            <td className="py-2.5 px-3 whitespace-nowrap text-gray-400">{oh.time}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        ) : (
                            <div className="text-center py-10 text-gray-500 text-xs font-mono">
                                No past order history.
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* ------------------------------------------------------------- */}
            {/* 5. EDIT STOP LOSS / TAKE PROFIT MODAL DIALOG                  */}
            {/* ------------------------------------------------------------- */}
            {editingSlItem && (
                <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
                    <div className="w-full max-w-md bg-[#11141f] border border-[#262e42] rounded-2xl p-5 shadow-2xl space-y-4 text-gray-200">
                        <div className="flex items-center justify-between pb-3 border-b border-[#23293d]">
                            <div className="flex items-center gap-2">
                                <div className="p-1.5 rounded-lg bg-rose-500/20 text-rose-400">
                                    <FiShield size={16} />
                                </div>
                                <div>
                                    <h3 className="font-bold text-sm text-white">
                                        Modify Stop Loss & Target
                                    </h3>
                                    <div className="text-[0.6875rem] text-gray-400 font-mono">
                                        {editingSlItem.symbol || editingSlItem.contract}
                                    </div>
                                </div>
                            </div>
                            <button
                                onClick={() => setEditingSlItem(null)}
                                className="text-gray-400 hover:text-white"
                            >
                                <FiX size={18} />
                            </button>
                        </div>

                        <div className="space-y-3 font-sans text-xs">
                            <div>
                                <label className="block text-gray-400 mb-1 font-medium">
                                    Stop Loss Condition / Trigger:
                                </label>
                                <input
                                    type="text"
                                    value={editSlValue}
                                    onChange={(e) => setEditSlValue(e.target.value)}
                                    placeholder="e.g. -$50 MTM, or Mark Price <= $120"
                                    className="w-full bg-[#181d2c] border border-[#2b344a] rounded-lg px-3 py-2 text-white font-mono font-bold focus:border-rose-500 focus:outline-none"
                                />
                            </div>

                            <div>
                                <label className="block text-gray-400 mb-1 font-medium">
                                    Take Profit Target:
                                </label>
                                <input
                                    type="text"
                                    value={editTpValue}
                                    onChange={(e) => setEditTpValue(e.target.value)}
                                    placeholder="e.g. +$100 MTM, or Mark Price >= $250"
                                    className="w-full bg-[#181d2c] border border-[#2b344a] rounded-lg px-3 py-2 text-white font-mono font-bold focus:border-emerald-500 focus:outline-none"
                                />
                            </div>

                            <div className="p-2.5 rounded-lg bg-[#0c0f17] border border-[#1e2436] text-[0.6875rem] text-gray-400 space-y-1">
                                <div className="flex justify-between">
                                    <span>Entry Price:</span>
                                    <strong className="text-white font-mono">${formatNumber(editingSlItem.entryPrice)}</strong>
                                </div>
                                <div className="flex justify-between">
                                    <span>Current Mark Price:</span>
                                    <strong className="text-white font-mono">${formatNumber(editingSlItem.markPrice)}</strong>
                                </div>
                            </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#23293d]">
                            <button
                                onClick={() => setEditingSlItem(null)}
                                className="px-4 py-2 rounded-lg bg-[#1a1f2c] hover:bg-[#252c3e] text-gray-300 text-xs font-bold transition-all"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleSaveEditSl}
                                className="px-4 py-2 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-black text-xs font-extrabold shadow-lg shadow-amber-900/30 transition-all"
                            >
                                Update Trigger
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ------------------------------------------------------------- */}
            {/* 6. STRATEGY & LEG STOP LOSS / TAKE PROFIT MODAL DIALOG       */}
            {/* ------------------------------------------------------------- */}
            {isSlModalOpen && (
                <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
                    <div className="w-full max-w-lg bg-[#11141f] border border-[#2b344a] rounded-2xl p-6 shadow-2xl space-y-4 text-gray-200 animate-in fade-in zoom-in-95 duration-150">
                        {/* If opening for a specific BUY leg */}
                        {activeBuyLegForSl ? (
                            <>
                                {/* Modal Header for BUY Leg */}
                                <div className="flex items-center justify-between pb-3 border-b border-[#23293d]">
                                    <div className="flex items-center gap-2.5">
                                        <div className="p-2 rounded-xl bg-gradient-to-tr from-rose-600 to-amber-500 text-white shadow-md shadow-rose-900/30">
                                            <FiShield size={18} />
                                        </div>
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <h3 className="font-extrabold text-base text-white">
                                                    Configure % Stop Loss & Target
                                                </h3>
                                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-mono text-[0.625rem] font-bold">
                                                    BUY (Long)
                                                </span>
                                            </div>
                                            <div className="text-xs text-gray-400 font-mono flex items-center gap-2 mt-0.5">
                                                <span className="text-amber-300 font-bold">{activeBuyLegForSl.symbol}</span>
                                                <span>•</span>
                                                <span>Premium: <strong className="text-white">{formatMoney(activeBuyLegForSl.price || 100, currency === "INR" ? 0 : 2)}</strong></span>
                                            </div>
                                        </div>
                                    </div>
                                    <button
                                        onClick={() => {
                                            setIsSlModalOpen(false);
                                            setActiveBuyLegForSl(null);
                                        }}
                                        className="p-1 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition cursor-pointer"
                                    >
                                        <FiX size={20} />
                                    </button>
                                </div>

                                {/* Modal Body for BUY Leg */}
                                <div className="space-y-4 text-xs">
                                    {/* STOP LOSS PERCENTAGE SECTION */}
                                    <div className="p-3.5 rounded-xl bg-[#0c0f17] border border-rose-500/30 space-y-3">
                                        <div className="flex items-center justify-between">
                                            <label className="flex items-center gap-2 cursor-pointer font-bold text-sm text-rose-300">
                                                <input
                                                    type="checkbox"
                                                    checked={legSlEnabled}
                                                    onChange={(e) => setLegSlEnabled(e.target.checked)}
                                                    className="w-4 h-4 rounded bg-[#171c2b] border-rose-500/50 text-rose-600 focus:ring-0 cursor-pointer"
                                                />
                                                <span>Stop Loss % (Debit Protection)</span>
                                            </label>
                                            {legSlEnabled && (
                                                <span className="text-rose-400 font-mono font-bold text-xs">
                                                    -{legSlPctInput}% Loss
                                                </span>
                                            )}
                                        </div>

                                        {legSlEnabled && (
                                            <div className="space-y-2.5 pt-1">
                                                <div className="flex items-center gap-3">
                                                    <div className="relative flex-1">
                                                        <span className="absolute left-3 top-2 text-gray-500 font-mono text-xs font-bold">-</span>
                                                        <input
                                                            type="number"
                                                            min="1"
                                                            max="99"
                                                            value={legSlPctInput}
                                                            onChange={(e) => setLegSlPctInput(Math.min(99, Math.max(1, Number(e.target.value))))}
                                                            className="w-full bg-[#141926] border border-[#262e42] rounded-lg pl-6 pr-8 py-1.5 text-sm text-white font-mono font-bold focus:border-rose-500 focus:outline-none"
                                                        />
                                                        <span className="absolute right-3 top-2 text-gray-400 font-bold">%</span>
                                                    </div>

                                                    <div className="text-right font-mono bg-[#141926] px-3 py-1.5 rounded-lg border border-[#262e42] text-[0.6875rem]">
                                                        <span className="text-gray-400 block text-[0.625rem]">Trigger Price</span>
                                                        <strong className="text-rose-400 font-bold">
                                                            {formatMoney((activeBuyLegForSl.price || 100) * (1 - legSlPctInput / 100), currency === "INR" ? 0 : 2)}
                                                        </strong>
                                                    </div>
                                                </div>

                                                {/* Preset Buttons */}
                                                <div className="flex items-center gap-1.5 flex-wrap text-[0.6875rem]">
                                                    <span className="text-gray-400">Quick SL Presets:</span>
                                                    {[10, 20, 25, 35, 50, 75].map((pct) => (
                                                        <button
                                                            key={pct}
                                                            onClick={() => setLegSlPctInput(pct)}
                                                            className={`px-2 py-0.5 rounded-md border font-mono font-bold transition-all cursor-pointer ${
                                                                legSlPctInput === pct
                                                                    ? "bg-rose-600 text-white border-rose-500 shadow"
                                                                    : "bg-[#181d2c] text-gray-300 border-[#2b344a] hover:bg-[#22293d]"
                                                            }`}
                                                        >
                                                            -{pct}%
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    {/* TAKE PROFIT PERCENTAGE SECTION */}
                                    <div className="p-3.5 rounded-xl bg-[#0c0f17] border border-emerald-500/30 space-y-3">
                                        <div className="flex items-center justify-between">
                                            <label className="flex items-center gap-2 cursor-pointer font-bold text-sm text-emerald-300">
                                                <input
                                                    type="checkbox"
                                                    checked={legTpEnabled}
                                                    onChange={(e) => setLegTpEnabled(e.target.checked)}
                                                    className="w-4 h-4 rounded bg-[#171c2b] border-emerald-500/50 text-emerald-600 focus:ring-0 cursor-pointer"
                                                />
                                                <span>Take Profit % (Target)</span>
                                            </label>
                                            {legTpEnabled && (
                                                <span className="text-emerald-400 font-mono font-bold text-xs">
                                                    +{legTpPctInput}% Gain
                                                </span>
                                            )}
                                        </div>

                                        {legTpEnabled && (
                                            <div className="space-y-2.5 pt-1">
                                                <div className="flex items-center gap-3">
                                                    <div className="relative flex-1">
                                                        <span className="absolute left-3 top-2 text-gray-500 font-mono text-xs font-bold">+</span>
                                                        <input
                                                            type="number"
                                                            min="1"
                                                            max="1000"
                                                            value={legTpPctInput}
                                                            onChange={(e) => setLegTpPctInput(Math.max(1, Number(e.target.value)))}
                                                            className="w-full bg-[#141926] border border-[#262e42] rounded-lg pl-6 pr-8 py-1.5 text-sm text-white font-mono font-bold focus:border-emerald-500 focus:outline-none"
                                                        />
                                                        <span className="absolute right-3 top-2 text-gray-400 font-bold">%</span>
                                                    </div>

                                                    <div className="text-right font-mono bg-[#141926] px-3 py-1.5 rounded-lg border border-[#262e42] text-[0.6875rem]">
                                                        <span className="text-gray-400 block text-[0.625rem]">Target Price</span>
                                                        <strong className="text-emerald-400 font-bold">
                                                            {formatMoney((activeBuyLegForSl.price || 100) * (1 + legTpPctInput / 100), currency === "INR" ? 0 : 2)}
                                                        </strong>
                                                    </div>
                                                </div>

                                                {/* Preset Buttons */}
                                                <div className="flex items-center gap-1.5 flex-wrap text-[0.6875rem]">
                                                    <span className="text-gray-400">Quick Target Presets:</span>
                                                    {[25, 50, 75, 100, 150, 200].map((pct) => (
                                                        <button
                                                            key={pct}
                                                            onClick={() => setLegTpPctInput(pct)}
                                                            className={`px-2 py-0.5 rounded-md border font-mono font-bold transition-all cursor-pointer ${
                                                                legTpPctInput === pct
                                                                    ? "bg-emerald-600 text-white border-emerald-500 shadow"
                                                                    : "bg-[#181d2c] text-gray-300 border-[#2b344a] hover:bg-[#22293d]"
                                                            }`}
                                                        >
                                                            +{pct}%
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Modal Footer for BUY Leg */}
                                <div className="flex items-center justify-between pt-3 border-t border-[#23293d]">
                                    <button
                                        onClick={() => {
                                            setLegSlEnabled(false);
                                            setLegTpEnabled(false);
                                            setStrategyLegs((prev) =>
                                                prev.map((l) =>
                                                    l.id === activeBuyLegForSl.id ? { ...l, slPct: null, tpPct: null } : l
                                                )
                                            );
                                            setIsSlModalOpen(false);
                                            setActiveBuyLegForSl(null);
                                        }}
                                        className="px-3 py-2 rounded-xl bg-[#181d2c] hover:bg-[#22293d] text-rose-400 text-xs font-bold transition cursor-pointer"
                                    >
                                        Remove % SL/TP
                                    </button>

                                    <div className="flex items-center gap-2">
                                        <button
                                            onClick={() => {
                                                setIsSlModalOpen(false);
                                                setActiveBuyLegForSl(null);
                                            }}
                                            className="px-4 py-2 rounded-xl bg-[#181d2c] hover:bg-[#22293d] text-gray-300 text-xs font-bold transition cursor-pointer"
                                        >
                                            Cancel
                                        </button>
                                        <button
                                            onClick={handleSaveLegSl}
                                            className="px-5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-black text-xs font-extrabold shadow-lg shadow-amber-900/40 transition cursor-pointer"
                                        >
                                            Save % Triggers
                                        </button>
                                    </div>
                                </div>
                            </>
                        ) : (
                            <>
                                {/* Strategy-wide Modal Header */}
                                <div className="flex items-center justify-between pb-3 border-b border-[#23293d]">
                                    <div className="flex items-center gap-2.5">
                                        <div className="p-2 rounded-xl bg-gradient-to-tr from-rose-600 to-amber-500 text-white shadow-md shadow-rose-900/30">
                                            <FiShield size={18} />
                                        </div>
                                        <div>
                                            <h3 className="font-extrabold text-base text-white">
                                                Risk Management & Stop Loss
                                            </h3>
                                            <div className="text-xs text-gray-400">
                                                Set automated exit triggers for {selectedCoin} Strategy ({activeSelectedLegs.length} Legs)
                                            </div>
                                        </div>
                                    </div>
                                    <button
                                        onClick={() => setIsSlModalOpen(false)}
                                        className="p-1 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition cursor-pointer"
                                    >
                                        <FiX size={20} />
                                    </button>
                                </div>

                                {/* Modal Body */}
                                <div className="space-y-4 text-xs">
                                    {/* STOP LOSS SECTION */}
                                    <div className="p-3.5 rounded-xl bg-[#0c0f17] border border-rose-500/30 space-y-3">
                                        <div className="flex items-center justify-between">
                                            <label className="flex items-center gap-2 cursor-pointer font-bold text-sm text-rose-300">
                                                <input
                                                    type="checkbox"
                                                    checked={enableStopLoss}
                                                    onChange={(e) => setEnableStopLoss(e.target.checked)}
                                                    className="w-4 h-4 rounded bg-[#171c2b] border-rose-500/50 text-rose-600 focus:ring-0 cursor-pointer"
                                                />
                                                <span>Stop Loss (SL)</span>
                                            </label>

                                            {enableStopLoss && (
                                                <div className="flex rounded-lg bg-[#151926] p-0.5 border border-[#23293d] text-xs">
                                                    <button
                                                        onClick={() => {
                                                            setSlType("mtm_loss");
                                                            setSlValue(150);
                                                        }}
                                                        className={`px-2.5 py-1 rounded-md font-bold transition-all cursor-pointer ${
                                                            slType === "mtm_loss" ? "bg-rose-600 text-white shadow" : "text-gray-400 hover:text-gray-200"
                                                        }`}
                                                    >
                                                        Max Loss ($)
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            setSlType("pct_loss");
                                                            setSlValue(25);
                                                        }}
                                                        className={`px-2.5 py-1 rounded-md font-bold transition-all cursor-pointer ${
                                                            slType === "pct_loss" ? "bg-rose-600 text-white shadow" : "text-gray-400 hover:text-gray-200"
                                                        }`}
                                                    >
                                                        % Loss
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            setSlType("spot_price");
                                                            setSlValue(Math.round((chainData.spotPrice || 83025) * 0.98));
                                                        }}
                                                        className={`px-2.5 py-1 rounded-md font-bold transition-all cursor-pointer ${
                                                            slType === "spot_price" ? "bg-rose-600 text-white shadow" : "text-gray-400 hover:text-gray-200"
                                                        }`}
                                                    >
                                                        Spot Price
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        {enableStopLoss && (
                                            <div className="space-y-2.5 pt-1">
                                                <div className="flex items-center gap-2">
                                                    <div className="relative flex-1">
                                                        <span className="absolute left-3 top-2 text-gray-500 font-mono text-xs font-bold">
                                                            {slType === "mtm_loss" ? "-$" : slType === "pct_loss" ? "-" : "$"}
                                                        </span>
                                                        <input
                                                            type="number"
                                                            value={slValue}
                                                            onChange={(e) => setSlValue(Number(e.target.value))}
                                                            placeholder="Enter SL value"
                                                            className="w-full bg-[#141926] border border-[#262e42] rounded-lg pl-8 pr-3 py-1.5 text-sm text-white font-mono font-bold focus:border-rose-500 focus:outline-none"
                                                        />
                                                    </div>
                                                    {slType === "pct_loss" && <span className="text-gray-400 font-bold">%</span>}
                                                </div>

                                                {/* Quick Presets */}
                                                <div className="flex items-center gap-1.5 flex-wrap text-[0.6875rem]">
                                                    <span className="text-gray-400">Quick SL Presets:</span>
                                                    {slType === "mtm_loss" && (
                                                        <>
                                                            {[-50, -100, -250, -500].map((val) => (
                                                                <button
                                                                    key={val}
                                                                    onClick={() => setSlValue(Math.abs(val))}
                                                                    className={`px-2 py-0.5 rounded-md border font-mono font-bold transition-all cursor-pointer ${
                                                                        slValue === Math.abs(val)
                                                                            ? "bg-rose-600 text-white border-rose-500"
                                                                            : "bg-[#181d2c] text-gray-300 border-[#2b344a] hover:bg-[#22293d]"
                                                                    }`}
                                                                >
                                                                    ${val}
                                                                </button>
                                                            ))}
                                                        </>
                                                    )}
                                                    {slType === "pct_loss" && (
                                                        <>
                                                            {[15, 25, 50, 75].map((val) => (
                                                                <button
                                                                    key={val}
                                                                    onClick={() => setSlValue(val)}
                                                                    className={`px-2 py-0.5 rounded-md border font-mono font-bold transition-all cursor-pointer ${
                                                                        slValue === val
                                                                            ? "bg-rose-600 text-white border-rose-500"
                                                                            : "bg-[#181d2c] text-gray-300 border-[#2b344a] hover:bg-[#22293d]"
                                                                    }`}
                                                                >
                                                                    -{val}%
                                                                </button>
                                                            ))}
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    {/* TAKE PROFIT / TARGET SECTION */}
                                    <div className="p-3.5 rounded-xl bg-[#0c0f17] border border-emerald-500/30 space-y-3">
                                        <div className="flex items-center justify-between">
                                            <label className="flex items-center gap-2 cursor-pointer font-bold text-sm text-emerald-300">
                                                <input
                                                    type="checkbox"
                                                    checked={enableTakeProfit}
                                                    onChange={(e) => setEnableTakeProfit(e.target.checked)}
                                                    className="w-4 h-4 rounded bg-[#171c2b] border-emerald-500/50 text-emerald-600 focus:ring-0 cursor-pointer"
                                                />
                                                <span>Take Profit (Target)</span>
                                            </label>

                                            {enableTakeProfit && (
                                                <div className="flex rounded-lg bg-[#151926] p-0.5 border border-[#23293d] text-xs">
                                                    <button
                                                        onClick={() => {
                                                            setTpType("mtm_profit");
                                                            setTpValue(300);
                                                        }}
                                                        className={`px-2.5 py-1 rounded-md font-bold transition-all cursor-pointer ${
                                                            tpType === "mtm_profit" ? "bg-emerald-600 text-white shadow" : "text-gray-400 hover:text-gray-200"
                                                        }`}
                                                    >
                                                        Target ($)
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            setTpType("pct_profit");
                                                            setTpValue(50);
                                                        }}
                                                        className={`px-2.5 py-1 rounded-md font-bold transition-all cursor-pointer ${
                                                            tpType === "pct_profit" ? "bg-emerald-600 text-white shadow" : "text-gray-400 hover:text-gray-200"
                                                        }`}
                                                    >
                                                        % Gain
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            setTpType("spot_price");
                                                            setTpValue(Math.round((chainData.spotPrice || 83025) * 1.03));
                                                        }}
                                                        className={`px-2.5 py-1 rounded-md font-bold transition-all cursor-pointer ${
                                                            tpType === "spot_price" ? "bg-emerald-600 text-white shadow" : "text-gray-400 hover:text-gray-200"
                                                        }`}
                                                    >
                                                        Spot Price
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        {enableTakeProfit && (
                                            <div className="space-y-2.5 pt-1">
                                                <div className="flex items-center gap-2">
                                                    <div className="relative flex-1">
                                                        <span className="absolute left-3 top-2 text-gray-500 font-mono text-xs font-bold">
                                                            {tpType === "mtm_profit" ? "+$" : tpType === "pct_profit" ? "+" : "$"}
                                                        </span>
                                                        <input
                                                            type="number"
                                                            value={tpValue}
                                                            onChange={(e) => setTpValue(Number(e.target.value))}
                                                            placeholder="Enter Target value"
                                                            className="w-full bg-[#141926] border border-[#262e42] rounded-lg pl-8 pr-3 py-1.5 text-sm text-white font-mono font-bold focus:border-emerald-500 focus:outline-none"
                                                        />
                                                    </div>
                                                    {tpType === "pct_profit" && <span className="text-gray-400 font-bold">%</span>}
                                                </div>

                                                {/* Quick Presets */}
                                                <div className="flex items-center gap-1.5 flex-wrap text-[0.6875rem]">
                                                    <span className="text-gray-400">Quick Target Presets:</span>
                                                    {tpType === "mtm_profit" && (
                                                        <>
                                                            {[100, 250, 500, 1000].map((val) => (
                                                                <button
                                                                    key={val}
                                                                    onClick={() => setTpValue(val)}
                                                                    className={`px-2 py-0.5 rounded-md border font-mono font-bold transition-all cursor-pointer ${
                                                                        tpValue === val
                                                                            ? "bg-emerald-600 text-white border-emerald-500"
                                                                            : "bg-[#181d2c] text-gray-300 border-[#2b344a] hover:bg-[#22293d]"
                                                                    }`}
                                                                >
                                                                    +${val}
                                                                </button>
                                                            ))}
                                                        </>
                                                    )}
                                                    {tpType === "pct_profit" && (
                                                        <>
                                                            {[25, 50, 100, 200].map((val) => (
                                                                <button
                                                                    key={val}
                                                                    onClick={() => setTpValue(val)}
                                                                    className={`px-2 py-0.5 rounded-md border font-mono font-bold transition-all cursor-pointer ${
                                                                        tpValue === val
                                                                            ? "bg-emerald-600 text-white border-emerald-500"
                                                                            : "bg-[#181d2c] text-gray-300 border-[#2b344a] hover:bg-[#22293d]"
                                                                    }`}
                                                                >
                                                                    +{val}%
                                                                </button>
                                                            ))}
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    {/* TRAILING STOP LOSS OPTION */}
                                    <div className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-[#0c0f17] border border-[#1e2436]">
                                        <label className="flex items-center gap-2 text-gray-300 cursor-pointer font-medium">
                                            <input
                                                type="checkbox"
                                                checked={trailingSL}
                                                onChange={(e) => setTrailingSL(e.target.checked)}
                                                className="rounded bg-[#171c2b] border-[#2d364f] accent-amber-500 text-amber-500 focus:ring-0 cursor-pointer"
                                            />
                                            <span>Enable Trailing Stop Loss</span>
                                        </label>

                                        {trailingSL && (
                                            <div className="flex items-center gap-1.5">
                                                <span className="text-gray-400">Step:</span>
                                                <input
                                                    type="number"
                                                    value={trailStep}
                                                    onChange={(e) => setTrailStep(Number(e.target.value))}
                                                    className="w-16 bg-[#141926] border border-[#2b344a] rounded px-2 py-1 text-xs text-white font-mono font-bold text-right"
                                                />
                                                <span className="text-gray-400">$</span>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Modal Footer Actions */}
                                <div className="flex items-center justify-between pt-3 border-t border-[#23293d]">
                                    <button
                                        onClick={() => {
                                            setEnableStopLoss(false);
                                            setEnableTakeProfit(false);
                                            setIsSlModalOpen(false);
                                        }}
                                        className="px-3 py-2 rounded-xl bg-[#181d2c] hover:bg-[#22293d] text-rose-400 text-xs font-bold transition cursor-pointer"
                                    >
                                        Disable All Triggers
                                    </button>

                                    <div className="flex items-center gap-2">
                                        <button
                                            onClick={() => setIsSlModalOpen(false)}
                                            className="px-4 py-2 rounded-xl bg-[#181d2c] hover:bg-[#22293d] text-gray-300 text-xs font-bold transition cursor-pointer"
                                        >
                                            Cancel
                                        </button>
                                        <button
                                            onClick={() => {
                                                setIsSlModalOpen(false);
                                                setOrderSuccessMsg("✅ Stop Loss / Target triggers configured!");
                                                setTimeout(() => setOrderSuccessMsg(null), 3000);
                                            }}
                                            className="px-5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-black text-xs font-extrabold shadow-lg shadow-amber-900/30 transition cursor-pointer"
                                        >
                                            Apply & Save
                                        </button>
                                    </div>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* ------------------------------------------------------------- */}
            {/* 7. DELTA READY-MADE STRATEGIES POPUP MODAL                     */}
            {/* ------------------------------------------------------------- */}
            {readyMadeModalOpen && (
                <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
                    <div className="w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150">
                        <CryptoPresetStrategies
                            onApply={handleApplyReadyMadeLegs}
                            onClose={() => setReadyMadeModalOpen(false)}
                            spotPrice={chainData.spotPrice}
                            futurePrice={chainData.futurePrice}
                            atmStrike={atmStrike}
                            chainData={chainData}
                            formatMoney={formatMoney}
                            currency={currency}
                            selectedCoin={selectedCoin}
                            currentCoinConfig={currentCoinConfig}
                            selectedExpiry={selectedExpiry}
                        />
                    </div>
                </div>
            )}
        </div>
    );
}
