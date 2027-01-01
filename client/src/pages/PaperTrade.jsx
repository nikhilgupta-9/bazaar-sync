// pages/PaperTrade.jsx — Live Paper Trading Workstation (Indian F&O & 24/7 Crypto)
// Modeled after institutional AlgoTest / Dhan paper trading desks:
// - Top Bar: Market Switcher (Indian F&O / Crypto), Symbol & Expiry picker, Save/Saved/Reset, Live Status & Clock
// - Portfolio Strip: Available Cash, Margin Used, Live MTM P&L, Realized P&L, Net Equity
// - Split Workspace: Touch-friendly Live Option Chain (left) + Strategy Payoff & Trading Ledgers (right)
// - Live MTM Tick Merging + SL/Target bracket automation + Wallet Settlement Ledger
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import ThemeSelect from "../components/ThemeSelect";
import { useAuth } from "../context/AuthContext";
import { useSpanMargin, spanSourceLabel } from "../hooks/useSpanMargin";
import { useOptionChain, contractStaleness } from "../hooks/useOptionChain";
import {
    fetchWallet,
    createRefillOrder,
    verifyRefillPayment,
    fetchPositions,
    openStrategyTrade,
    closePosition,
    closeAllPositions,
    fetchPaperLeaderboard,
    updatePositionBracket,
    fetchPaperOrders,
    placePaperOrder,
    cancelPaperOrder,
} from "../services/paperTradeApi";
import { getLiveSocket, subscribeLiveTicks } from "../services/liveSocket";
import { createProOrder, verifyProPayment } from "../services/subscriptionApi";
import { loadRazorpayCheckout } from "../utils/loadRazorpayCheckout";
import { formatRupees, formatPrice } from "../utils/format";
import {
    computePayoffCurve,
    computeBreakevens,
    computeMaxProfitLoss,
    computeRiskRewardRatio,
    computeNetGreeks,
    addMarkToMarketCurve,
    computeExpectedMove,
    computePOP,
    computeMarginDetails,
    otherAction,
} from "../utils/payoff";
import { yearsToExpiry, daysUntilExpiry, bsPrice } from "../utils/blackScholes";
import PayoffChart from "../components/PayoffChart";
import StrategyTradingViewChart from "../components/StrategyTradingViewChart";
import PresetStrategies from "../components/PresetStrategies";
import LotsInput, { MAX_LOTS } from "../components/strategy/LotsInput";
import PortfolioGreeksTable from "../components/strategy/PortfolioGreeksTable";
import SaveButton from "../components/SaveButton";
import SavedStrategiesModal from "../components/SavedStrategiesModal";
import SlTgModal from "../components/strategy/SlTgModal";
import ContractChartModal from "../components/ContractChartModal";
import OrderModal from "../components/strategy/OrderModal";
import { SymbolLogo, getSymbolMeta, MCX_SYMBOLS } from "../utils/symbolIcons";
import { fetchOptionChain, fetchSymbolList } from "../services/optionChainApi";
import { saveStrategy } from "../services/strategiesApi";
import PortfolioSummaryStrip from "../components/paper/PortfolioSummaryStrip";
import PaperOptionChain from "../components/paper/PaperOptionChain";
import OpenPositionsPanel from "../components/paper/OpenPositionsPanel";
import TradeHistoryPanel from "../components/paper/TradeHistoryPanel";
import WalletLedgerPanel from "../components/paper/WalletLedgerPanel";
import { computeLivePositionMetrics, computePortfolioSummary, isCryptoSymbol } from "../components/paper/paperMath";
import {
    FiTrash2,
    FiAward,
    FiShield,
    FiTrendingUp,
    FiRefreshCw,
    FiCheckCircle,
    FiAlertCircle,
    FiZap,
    FiTarget,
    FiClock,
    FiActivity,
    FiList,
    FiFolder,
    FiMaximize,
    FiMinimize,
    FiX,
    FiStar,
    FiCreditCard,
    FiDroplet,
    FiBriefcase,
    FiCheck,
    FiBookOpen,
} from "react-icons/fi";

const BACKEND_BASE = import.meta.env.VITE_API_URL || "http://localhost:5001";
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatClock(d) {
    if (!d) return "";
    const day = d.getDate();
    const month = MONTHS_SHORT[d.getMonth()];
    const timeStr = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true });
    return `${day} ${month}, ${timeStr}`;
}

function formatExpiryShort(sqlDate) {
    if (!sqlDate) return "";
    const parts = String(sqlDate).slice(0, 10).split("-");
    if (parts.length < 3) return sqlDate;
    const [, m, d] = parts.map(Number);
    return `${d} ${MONTHS_SHORT[m - 1] || ""}`;
}

function formatRiskReward(profit, loss, rewardRiskMode) {
    if (profit == null || loss == null) return "—";
    if (loss === "Unlimited") return rewardRiskMode ? "0.00 : 1" : "1 : ∞";
    if (profit === "Unlimited") return rewardRiskMode ? "∞ : 1" : "1 : 0.00";
    if (typeof profit !== "number" || typeof loss !== "number") return "—";
    const p = Math.abs(profit);
    const l = Math.abs(loss);
    if (l < 0.01) return "∞";
    if (p < 0.01) return "0.00";
    return rewardRiskMode ? `${(p / l).toFixed(2)} : 1` : `1 : ${(p / l).toFixed(2)}`;
}

const DEFAULT_FAVORITES = ["NIFTY", "BANKNIFTY", "FINNIFTY"];
const FAVORITES_KEY = "bazaarSync.paperTrade.favoriteSymbols";

function loadFavorites() {
    try {
        if (typeof localStorage === "undefined") return DEFAULT_FAVORITES;
        const raw = localStorage.getItem(FAVORITES_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return Array.isArray(parsed) && parsed.length ? parsed : DEFAULT_FAVORITES;
    } catch {
        return DEFAULT_FAVORITES;
    }
}

function SymbolOption({ sym, active, isFav, onPick, onToggleFav, disabled = false }) {
    const meta = getSymbolMeta(sym);
    return (
        <div
            onClick={() => !disabled && onPick(sym)}
            title={disabled ? "Coming soon" : undefined}
            className={`flex items-center justify-between px-3 py-2 transition rounded-lg mx-1 my-0.5 ${
                disabled
                    ? "opacity-50 cursor-not-allowed"
                    : active
                    ? "bg-emerald-50 text-emerald-800 font-bold dark:bg-emerald-950/50 dark:text-emerald-300 cursor-pointer"
                    : "hover:bg-surface-hover text-fg cursor-pointer"
            }`}
        >
            <div className="flex items-center gap-2.5 min-w-0">
                <SymbolLogo symbol={sym} size="sm" />
                <div className="truncate">
                    <div className="text-xs font-bold leading-tight">{sym}</div>
                    <div className="text-micro text-fg-subtle truncate max-w-[140px]">{meta.name || sym}</div>
                </div>
            </div>
            {disabled ? (
                <span className="px-1.5 py-0.5 text-micro font-bold uppercase text-fg-subtle border border-line rounded shrink-0">
                    Soon
                </span>
            ) : (
                <button
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        onToggleFav(sym);
                    }}
                    className={`px-1.5 py-0.5 text-xs transition cursor-pointer ${
                        isFav ? "text-amber-500 hover:text-amber-600" : "text-fg-subtle hover:text-fg-muted"
                    }`}
                    title={isFav ? "Remove from favorites" : "Add to favorites"}
                >
                    <FiStar className={isFav ? "fill-current" : ""} size={13} />
                </button>
            )}
        </div>
    );
}

// Index / MCX / Stocks in one tab row — same pattern as StrategyBuilder.jsx
// and Simulator.jsx's symbol picker (swapped in for the old vertically
// stacked accordion, which put all 3 categories on separate rows).
function SymbolTab({ icon: Icon, label, count, active, onClick }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-bold border-b-2 transition cursor-pointer ${
                active
                    ? "border-emerald-600 text-emerald-700 dark:text-emerald-400"
                    : "border-transparent text-fg-muted hover:text-fg"
            }`}
        >
            <Icon size={13} className="shrink-0" />
            <span>{label}</span>
            <span className="text-micro font-normal text-fg-subtle">({count})</span>
        </button>
    );
}

// Labelled group header used only while a search query is active (spans
// every category at once, so tabs don't apply).
function SymbolCategoryGroup({ icon: Icon, label, children }) {
    return (
        <div className="border-b border-line last:border-b-0">
            <div className="flex items-center gap-2 px-3 py-1.5 text-label font-extrabold text-fg-muted">
                <Icon size={12} className="shrink-0" />
                <span>{label}</span>
            </div>
            <div className="pb-1">{children}</div>
        </div>
    );
}

const DEFAULT_COLUMNS = {
    oi: true, lot: false, callDelta: true, putDelta: true, iv: false,
    theta: false, vega: false, gamma: false,
};

const CRYPTO_COINS = [
    { symbol: "BTC", name: "Bitcoin", icon: "₿", defaultLot: 0.001, leverage: "100x" },
    { symbol: "ETH", name: "Ethereum", icon: "Ξ", defaultLot: 0.01, leverage: "50x" },
    { symbol: "SOL", name: "Solana", icon: "◎", defaultLot: 0.1, leverage: "20x" },
];

let legIdCounter = Date.now();

function bracketError(side, entry, sl, tgt) {
    const isLong = side === "long" || side === "buy";
    const e = Number(entry);
    const check = (raw, kind) => {
        if (raw === "" || raw == null) return null;
        const v = Number(raw);
        if (!(v > 0)) return `${kind} must be a positive price`;
        const belowWanted = kind === "SL" ? isLong : !isLong;
        if (belowWanted && v >= e) return `${kind} must be below current price (${e}) for a ${isLong ? "Buy" : "Sell"}`;
        if (!belowWanted && v <= e) return `${kind} must be above current price (${e}) for a ${isLong ? "Buy" : "Sell"}`;
        return null;
    };
    return check(sl, "SL") || check(tgt, "Target");
}

const toBracket = (v) => (v === "" || v == null || !(Number(v) > 0) ? null : Number(v));

function bracketHit(pos, ltp) {
    const sl = pos.stop_loss_price != null ? Number(pos.stop_loss_price) : null;
    const tgt = pos.target_price != null ? Number(pos.target_price) : null;
    if (pos.side === "long") {
        if (sl != null && ltp <= sl) return "stop_loss";
        if (tgt != null && ltp >= tgt) return "target";
    } else {
        if (sl != null && ltp >= sl) return "stop_loss";
        if (tgt != null && ltp <= tgt) return "target";
    }
    return null;
}

export default function PaperTrade() {
    const { token, user, isPro, refreshUser } = useAuth();
    const navigate = useNavigate();

    // 1. Live Indian Option Chain via Socket.io
    const {
        symbol,
        setSymbol,
        data: indianChainData,
        error: indianChainError,
        load: changeIndianExpiry,
        marketStatus: indianMarketStatus,
        isLive: indianIsLive,
        dataLoadedAt,
        staleNow,
    } = useOptionChain("NIFTY");

    const [searchParams, setSearchParams] = useSearchParams();
    // Market Mode: 'indian' | 'crypto'
    const [marketMode, setMarketMode] = useState(() =>
        searchParams.get("market") === "crypto" ? "crypto" : "indian"
    );
    const urlMarket = searchParams.get("market");
    const syncMarketParam = useCallback((nextMode) => {
        setSearchParams((prev) => {
            const next = new URLSearchParams(prev);
            if (nextMode === "crypto") next.set("market", "crypto");
            else next.delete("market");
            return next;
        }, { replace: true });
    }, [setSearchParams]);
    const [cryptoSymbol, setCryptoSymbol] = useState("BTC");
    const [cryptoChainData, setCryptoChainData] = useState(null);
    const [cryptoError, setCryptoError] = useState(null);
    const [selectedCryptoExpiry, setSelectedCryptoExpiry] = useState(null);
    // Pill-tabs + "More" dropdown for expiry selection — same pattern as
    // Simulator.jsx's expiry picker, swapped in for the plain <select> this
    // page used to have.
    const [expiryDropdownOpen, setExpiryDropdownOpen] = useState(false);
    const [currency, setCurrency] = useState("USD");
    const [usdtInrRate, setUsdtInrRate] = useState(86.5);
    const [cryptoLeverage, setCryptoLeverage] = useState(20);

    const isCrypto = marketMode === "crypto";
    const activeSymbol = isCrypto ? cryptoSymbol : symbol;
    const chainData = isCrypto ? cryptoChainData : indianChainData;
    const chainError = isCrypto ? cryptoError : indianChainError;

    // Fetch live crypto option chain
    const fetchCryptoOptionChain = useCallback(async (coin = cryptoSymbol, exp = selectedCryptoExpiry) => {
        setCryptoError(null);
        try {
            const url = `${BACKEND_BASE}/api/crypto/option-chain?underlying=${coin}${exp ? `&expiry=${encodeURIComponent(exp)}` : ""}`;
            const res = await fetch(url);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();

            const spot = Number(data.spotPrice) || (coin === "BTC" ? 85000 : coin === "ETH" ? 2500 : 110);
            const step = coin === "BTC" ? 200 : coin === "ETH" ? 25 : 2;
            const baseStrike = Math.round(spot / step) * step;

            let expiries = (data.expiries || []).map((e) => (typeof e === "string" ? e : e.raw || e.label));
            if (!expiries.length) {
                const today = new Date();
                expiries = [
                    new Date(today.getTime() + 86400000).toISOString().split("T")[0],
                    new Date(today.getTime() + 2 * 86400000).toISOString().split("T")[0],
                    new Date(today.getTime() + 7 * 86400000).toISOString().split("T")[0],
                ];
            }
            const activeExp = exp || data.activeExpiry?.raw || expiries[0];

            let rows = [];
            if (Array.isArray(data.chain) && data.chain.length > 0) {
                const posOrNull = (v) => (Number(v) > 0 ? Number(v) : null);
                const mapSide = (o) => {
                    if (!o) return null;
                    const cv = Number(o.contractValue) || CRYPTO_COINS.find((c) => c.symbol === coin)?.defaultLot || 1;
                    const toContracts = (v) => (v == null ? null : Math.round(Number(v) / cv));
                    return {
                        ltp: o.markPrice ?? o.askPrice ?? o.bidPrice ?? 0,
                        iv: posOrNull(o.markIv),
                        delta: o.delta != null ? Number(o.delta) : null,
                        oi: toContracts(o.oi),
                        volume: toContracts(o.volume),
                        gamma: o.gamma ?? null,
                        theta: o.theta ?? null,
                        vega: o.vega ?? null,
                        bid: posOrNull(o.bidPrice),
                        ask: posOrNull(o.askPrice),
                    };
                };
                rows = data.chain.map((r) => ({
                    strike: Number(r.strike),
                    ce: mapSide(r.call),
                    pe: mapSide(r.put),
                }));
            } else {
                for (let i = -12; i <= 12; i++) {
                    const strike = baseStrike + i * step;
                    const diff = strike - spot;
                    const callMark = Math.max(0.1, Math.round(spot * 0.03 * Math.exp(-diff / (spot * 0.1)) * 100) / 100);
                    const putMark = Math.max(0.1, Math.round(spot * 0.03 * Math.exp(diff / (spot * 0.1)) * 100) / 100);
                    rows.push({
                        strike,
                        ce: { ltp: callMark, iv: 24 + Math.abs(i) * 0.4, delta: Math.max(0.05, Math.min(0.95, 0.5 - diff / (spot * 0.2))), oi: Math.round(150 + Math.abs(i) * 12) },
                        pe: { ltp: putMark, iv: 24 + Math.abs(i) * 0.4, delta: Math.min(-0.05, Math.max(-0.95, -0.5 - diff / (spot * 0.2))), oi: Math.round(160 + Math.abs(i) * 10) },
                    });
                }
            }

            let closestAtm = rows[0]?.strike;
            let minDiff = Infinity;
            rows.forEach((r) => {
                const diff = Math.abs(r.strike - spot);
                if (diff < minDiff) {
                    minDiff = diff;
                    closestAtm = r.strike;
                }
            });

            setCryptoChainData({
                symbol: coin,
                spotPrice: spot,
                spotChangePercent: Number(data.spot24hChange) || 0,
                selectedExpiry: activeExp,
                expiries,
                lotSize: CRYPTO_COINS.find((c) => c.symbol === coin)?.defaultLot || 0.001,
                atmStrike: closestAtm,
                rows,
            });
        } catch (err) {
            setCryptoError(err.message);
        }
    }, [cryptoSymbol, selectedCryptoExpiry]);

    useEffect(() => {
        if (marketMode !== "crypto") return;
        fetchCryptoOptionChain(cryptoSymbol, selectedCryptoExpiry);
        const timer = setInterval(() => {
            fetchCryptoOptionChain(cryptoSymbol, selectedCryptoExpiry);
        }, 3000);
        return () => clearInterval(timer);
    }, [marketMode, cryptoSymbol, selectedCryptoExpiry, fetchCryptoOptionChain]);

    const changeExpiry = isCrypto
        ? (_sym, exp) => {
              setSelectedCryptoExpiry(exp);
              fetchCryptoOptionChain(cryptoSymbol, exp);
          }
        : changeIndianExpiry;
    const marketStatus = isCrypto ? { isOpen: true, nextOpen: null } : indianMarketStatus;
    const isLive = isCrypto ? true : indianIsLive;

    const staleOpts = useMemo(
        () => ({
            isLive: isCrypto ? true : indianIsLive,
            marketOpen: isCrypto ? true : indianMarketStatus.isOpen,
            feedConnected: isCrypto ? true : indianMarketStatus.feedConnected,
            dataLoadedAt,
            now: staleNow,
        }),
        [isCrypto, indianIsLive, indianMarketStatus, dataLoadedAt, staleNow]
    );

    const [currentTime, setCurrentTime] = useState(() => new Date());
    useEffect(() => {
        const timer = setInterval(() => setCurrentTime(new Date()), 1000);
        return () => clearInterval(timer);
    }, []);

    // Fullscreen
    const containerRef = useRef(null);
    const [isFullscreen, setIsFullscreen] = useState(false);
    useEffect(() => {
        function onFsChange() {
            setIsFullscreen(!!document.fullscreenElement);
        }
        document.addEventListener("fullscreenchange", onFsChange);
        return () => document.removeEventListener("fullscreenchange", onFsChange);
    }, []);
    function toggleFullscreen() {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else containerRef.current?.requestFullscreen?.().catch(() => {});
    }

    // Symbol Picker
    const [symbolList, setSymbolList] = useState({ indices: DEFAULT_FAVORITES, stocks: [], mcx: MCX_SYMBOLS });
    const [favorites, setFavorites] = useState(loadFavorites);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [pickerQuery, setPickerQuery] = useState("");
    const [expandedCategory, setExpandedCategory] = useState("index");

    function toggleCategory(key) {
        setExpandedCategory(key);
    }

    useEffect(() => {
        fetchSymbolList()
            .then((res) => {
                if (res) {
                    setSymbolList({
                        indices: res.indices?.length ? res.indices : DEFAULT_FAVORITES,
                        stocks: res.stocks || [],
                        mcx: res.mcx?.length ? res.mcx : MCX_SYMBOLS,
                    });
                }
            })
            .catch(() => {});
    }, []);

    useEffect(() => {
        try {
            localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
        } catch {
            /* ignore private-mode storage errors */
        }
    }, [favorites]);

    const filteredIndices = useMemo(() => symbolList.indices.filter((s) => s.toLowerCase().includes(pickerQuery.toLowerCase())), [symbolList, pickerQuery]);
    const filteredStocks = useMemo(() => symbolList.stocks.filter((s) => s.toLowerCase().includes(pickerQuery.toLowerCase())), [symbolList, pickerQuery]);
    const filteredMcx = useMemo(
        () => (symbolList.mcx?.length ? symbolList.mcx : MCX_SYMBOLS).filter((s) => s.toLowerCase().includes(pickerQuery.toLowerCase())),
        [symbolList, pickerQuery]
    );

    function toggleFavorite(sym) {
        setFavorites((prev) => (prev.includes(sym) ? prev.filter((s) => s !== sym) : [...prev, sym]));
    }
    function cycleSymbol(dir) {
        if (favorites.length < 2) return;
        const idx = favorites.indexOf(activeSymbol);
        const base = idx >= 0 ? idx : 0;
        setSymbol(favorites[(base + dir + favorites.length) % favorites.length]);
    }
    function pickSymbol(sym) {
        setSymbol(sym);
        setPickerOpen(false);
        setPickerQuery("");
    }

    // Tabs & Workspace
    const [chartTab, setChartTab] = useState("payoff"); // 'payoff' | 'strategy' | 'nifty' | 'combined'
    const [tab, setTab] = useState("open_trades"); // 'positions' | 'open_trades' | 'orders' | 'history' | 'ledger' | 'greeks' | 'presets' | 'leaderboard'
    const [mobileSection, setMobileSection] = useState("chain"); // 'chain' | 'strategy' | 'open_trades' | 'history'
    const [rewardRiskOrder, setRewardRiskOrder] = useState(false);
    const [payoffSettingsOpen, setPayoffSettingsOpen] = useState(false);
    const [whatIfSpotPct, setWhatIfSpotPct] = useState(0);
    const [whatIfDaysForward, setWhatIfDaysForward] = useState(0);
    const [whatIfIvShift, setWhatIfIvShift] = useState(0);

    // Chain Settings
    const [columns, setColumns] = useState(DEFAULT_COLUMNS);
    const [atmBasis, setAtmBasis] = useState("spot");
    const [showAtmDistance, setShowAtmDistance] = useState(false);
    const [savedOpen, setSavedOpen] = useState(false);
    const [moreTabsOpen, setMoreTabsOpen] = useState(false);
    const [showPresetsInEmpty, setShowPresetsInEmpty] = useState(false);
    const [strikeAsc, setStrikeAsc] = useState(true);
    const [chartModal, setChartModal] = useState(null);

    // Draft Strategy Basket
    const [legsTopFirst, setLegsTopFirst] = useState(true);
    const [slTgEditId, setSlTgEditId] = useState(null);
    const [slTgDraft, setSlTgDraft] = useState({ sl: "", tg: "" });
    const [legs, setLegs] = useState([]);

    // Sync marketMode when navbar MarketSwitcher changes ?market=crypto / indian
    useEffect(() => {
        if (urlMarket === "crypto" && marketMode !== "crypto") {
            setMarketMode("crypto");
            setLegs([]);
        } else if (urlMarket !== "crypto" && marketMode !== "indian") {
            setMarketMode("indian");
            setLegs([]);
        }
    }, [urlMarket]); // eslint-disable-line react-hooks/exhaustive-deps

    // Wallet, Ledger, Open/Closed Positions, Orders
    const [wallet, setWallet] = useState(null);
    const [walletLedger, setWalletLedger] = useState([]);
    const [walletLoading, setWalletLoading] = useState(false);
    const [openPositions, setOpenPositions] = useState([]);
    const [closedPositions, setClosedPositions] = useState([]);
    const [liveMtmPrices, setLiveMtmPrices] = useState({}); // { [positionId]: ltpInInr }
    const [feedback, setFeedback] = useState(null);
    const [isExecuting, setIsExecuting] = useState(false);
    const [closingId, setClosingId] = useState(null);
    const [closingAll, setClosingAll] = useState(false);
    const closingBracketIdsRef = useRef(new Set());

    const [orders, setOrders] = useState([]);
    const [ordersLoading, setOrdersLoading] = useState(false);
    const [orderFilter, setOrderFilter] = useState("ALL");
    const [cancellingOrderId, setCancellingOrderId] = useState(null);

    const [leaderboardData, setLeaderboardData] = useState(null);
    const [leaderboardLoading, setLeaderboardLoading] = useState(false);

    // Modals
    const [refillModalOpen, setRefillModalOpen] = useState(false);
    const [proModalOpen, setProModalOpen] = useState(false);
    const [paymentLoading, setPaymentLoading] = useState(false);
    const [orderModal, setOrderModal] = useState(null);
    const [orderModalLoading, setOrderModalLoading] = useState(false);
    const [slModal, setSlModal] = useState(null);
    const [savingBracket, setSavingBracket] = useState(false);

    // Close modals / popovers on Escape
    useEffect(() => {
        if (!slModal && !refillModalOpen && !proModalOpen && !pickerOpen && !expiryDropdownOpen) return;
        const onKey = (e) => {
            if (e.key === "Escape") {
                setSlModal(null);
                setRefillModalOpen(false);
                setProModalOpen(false);
                setPickerOpen(false);
                setExpiryDropdownOpen(false);
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [slModal, refillModalOpen, proModalOpen, pickerOpen, expiryDropdownOpen]);

    // Chain derived values
    const rowByStrike = useMemo(() => {
        const map = new Map();
        (chainData?.rows || []).forEach((r) => map.set(Number(r.strike), r));
        return map;
    }, [chainData]);

    const strikeGap = useMemo(() => {
        if (!chainData?.rows || chainData.rows.length < 2) return 50;
        return Math.abs(Number(chainData.rows[1].strike) - Number(chainData.rows[0].strike)) || 50;
    }, [chainData]);

    const spotPrice = chainData?.spotPrice ? Number(chainData.spotPrice) : null;
    const futuresList = useMemo(() => {
        if (isCrypto) return [];
        if (Array.isArray(chainData?.futures) && chainData.futures.length > 0) {
            return chainData.futures;
        }
        if (chainData?.futurePrice != null) {
            return [{
                expiry: chainData.futureExpiry || chainData.selectedExpiry,
                price: Number(chainData.futurePrice),
            }];
        }
        return [];
    }, [isCrypto, chainData?.futures, chainData?.futurePrice, chainData?.futureExpiry, chainData?.selectedExpiry]);

    const futureLegLtp = useCallback(
        (leg) => {
            const match = futuresList.find((f) => String(f.expiry).slice(0, 10) === String(leg.expiry).slice(0, 10));
            return match?.price ?? chainData?.futurePrice ?? null;
        },
        [futuresList, chainData?.futurePrice]
    );
    const currentCryptoCoin = useMemo(() => CRYPTO_COINS.find((c) => c.symbol === cryptoSymbol) || CRYPTO_COINS[0], [cryptoSymbol]);
    const lotSize = isCrypto ? currentCryptoCoin.defaultLot : (chainData?.lotSize ? Number(chainData.lotSize) : 50);

    const effectiveAtmPrice = useMemo(() => {
        if (!chainData) return null;
        if (atmBasis === "future") return chainData.futurePrice ?? chainData.spotPrice;
        if (atmBasis === "synth") {
            const atmRow = chainData.rows?.find((r) => Number(r.strike) === Number(chainData.atmStrike));
            const synth = atmRow && atmRow.ce?.ltp != null && atmRow.pe?.ltp != null
                ? Number(chainData.atmStrike) + Number(atmRow.ce.ltp) - Number(atmRow.pe.ltp)
                : null;
            return synth ?? chainData.spotPrice;
        }
        return chainData.spotPrice;
    }, [atmBasis, chainData]);

    const effectiveAtmStrike = useMemo(() => {
        if (!chainData?.rows?.length || effectiveAtmPrice == null) return chainData?.atmStrike ? Number(chainData.atmStrike) : null;
        return Number(
            chainData.rows.reduce((best, r) =>
                Math.abs(Number(r.strike) - effectiveAtmPrice) < Math.abs(Number(best.strike) - effectiveAtmPrice) ? r : best
            ).strike
        );
    }, [chainData, effectiveAtmPrice]);

    const displayChainRows = useMemo(() => {
        if (!chainData?.rows) return [];
        return strikeAsc ? chainData.rows : [...chainData.rows].reverse();
    }, [chainData, strikeAsc]);

    const { maxCeOi, maxPeOi } = useMemo(() => {
        if (!chainData || !chainData.rows) return { maxCeOi: 0, maxPeOi: 0 };
        return chainData.rows.reduce(
            (acc, r) => ({
                maxCeOi: Math.max(acc.maxCeOi, Number(r.ce?.oi || 0)),
                maxPeOi: Math.max(acc.maxPeOi, Number(r.pe?.oi || 0)),
            }),
            { maxCeOi: 0, maxPeOi: 0 }
        );
    }, [chainData]);

    const atmRowRef = useRef(null);
    const chainScrollRef = useRef(null);

    function scrollToAtm(behavior = "smooth") {
        const row = atmRowRef.current;
        const container = chainScrollRef.current;
        if (!row || !container) return;
        const target = row.offsetTop - container.clientHeight / 2 + row.clientHeight / 2;
        container.scrollTo({ top: Math.max(0, target), behavior });
    }

    useEffect(() => {
        if (!chainData?.rows?.length) return;
        const raf = requestAnimationFrame(() => scrollToAtm("instant"));
        return () => cancelAnimationFrame(raf);
    }, [chainData?.selectedExpiry, activeSymbol, chainData?.rows?.length]);

    function toggleColumn(key) {
        setColumns((prev) => ({ ...prev, [key]: !prev[key] }));
    }
    function resetChainSettings() {
        setColumns(DEFAULT_COLUMNS);
        setAtmBasis("spot");
        setShowAtmDistance(false);
    }

    // FX rate for Crypto USD <-> INR conversions
    useEffect(() => {
        let active = true;
        async function fetchFx() {
            try {
                const res = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(3000) });
                if (res.ok) {
                    const d = await res.json();
                    if (active && d?.rates?.INR) setUsdtInrRate(d.rates.INR);
                }
            } catch {
                if (active) setUsdtInrRate(86.5);
            }
        }
        fetchFx();
        return () => { active = false; };
    }, []);

    // Format prices ONLY on the Option Chain & Draft Strategy Basket (which display native USD or INR in Crypto mode)
    const formatChainPrice = useCallback((val, decimals = 2) => {
        if (val == null || isNaN(val)) return "—";
        if (isCrypto) {
            if (currency === "INR") {
                return `₹${Number(val * usdtInrRate).toLocaleString("en-IN", {
                    minimumFractionDigits: decimals,
                    maximumFractionDigits: decimals,
                })}`;
            }
            return `$${Number(val).toLocaleString("en-US", {
                minimumFractionDigits: decimals,
                maximumFractionDigits: decimals,
            })}`;
        }
        return formatPrice(val);
    }, [isCrypto, currency, usdtInrRate]);

    // Load Wallet + Ledger
    const loadWallet = useCallback(async () => {
        if (!token) {
            setWallet(null);
            setWalletLedger([]);
            return;
        }
        try {
            setWalletLoading(true);
            const res = await fetchWallet(token);
            const w = res?.wallet || (res?.balance != null ? { balance: Number(res.balance), ...res } : null);
            if (w) setWallet(w);
            if (Array.isArray(res?.ledger)) setWalletLedger(res.ledger);
        } catch (err) {
            console.error("[PaperTrade] loadWallet failed:", err);
        } finally {
            setWalletLoading(false);
        }
    }, [token]);

    // Load Open & Closed Positions
    const loadPositions = useCallback(async () => {
        if (!token) {
            setOpenPositions([]);
            setClosedPositions([]);
            return;
        }
        try {
            const [openRes, closedRes] = await Promise.all([
                fetchPositions(token, "open"),
                fetchPositions(token, "closed"),
            ]);
            const norm = (p) => ({
                ...p,
                market: isCryptoSymbol(p.symbol) ? "crypto" : "indian",
                option_type: p.option_type || p.opt_right,
                current_price: p.livePrice ?? p.current_price ?? null,
                closed_at: p.closed_at || p.exit_time || null,
            });
            setOpenPositions((openRes.positions || []).map(norm));
            setClosedPositions(
                (closedRes.positions || [])
                    .map(norm)
                    .sort((a, b) => String(b.closed_at || "").localeCompare(String(a.closed_at || "")))
            );
        } catch (err) {
            console.error("[PaperTrade] loadPositions failed:", err);
        }
    }, [token]);

    // Load Orders
    const loadOrders = useCallback(async () => {
        if (!token) {
            setOrders([]);
            return;
        }
        try {
            setOrdersLoading(true);
            const res = await fetchPaperOrders(token);
            const serverOrders = (res.orders || []).map((o) => ({
                ...o,
                market: isCryptoSymbol(o.symbol) ? "crypto" : "indian",
                optRight: o.opt_right || o.optRight || o.option_type,
                price: o.price != null ? Number(o.price) : null,
                executed_price: o.executed_price != null ? Number(o.executed_price) : null,
            }));
            setOrders(serverOrders.sort((a, b) => new Date(b.placed_at || b.created_at || 0) - new Date(a.placed_at || a.created_at || 0)));
        } catch (err) {
            console.error("[PaperTrade] loadOrders failed:", err);
        } finally {
            setOrdersLoading(false);
        }
    }, [token]);

    // Initial load
    useEffect(() => {
        loadWallet();
        loadPositions();
        loadOrders();
    }, [token, loadWallet, loadPositions, loadOrders]);

    // Real-time Paper Events over Socket.io (fills, closes, wallet updates)
    useEffect(() => {
        if (!token) return;
        const s = getLiveSocket();
        if (user?.id) s.emit("join_user", { userId: user.id });

        const onPaperUpdate = (payload) => {
            if (payload?.userId && user?.id && Number(payload.userId) !== Number(user.id)) return;
            if (payload?.balance != null) {
                setWallet((prev) => ({ ...(prev || {}), balance: Number(payload.balance) }));
            } else if (payload?.wallet) {
                setWallet((prev) => ({ ...(prev || {}), ...payload.wallet }));
            }
            loadWallet();
            loadPositions();
            loadOrders();
        };

        s.on("paper:wallet_updated", onPaperUpdate);
        s.on("paper:position_opened", onPaperUpdate);
        s.on("paper:position_closed", onPaperUpdate);
        s.on("paper:order_filled", onPaperUpdate);
        s.on("paper:strategy_executed", onPaperUpdate);
        return () => {
            s.off("paper:wallet_updated", onPaperUpdate);
            s.off("paper:position_opened", onPaperUpdate);
            s.off("paper:position_closed", onPaperUpdate);
            s.off("paper:order_filled", onPaperUpdate);
            s.off("paper:strategy_executed", onPaperUpdate);
        };
    }, [token, user?.id, loadWallet, loadPositions, loadOrders]);

    // Live MTM: subscribe to Socket.io ticks for ANY other Indian symbols in openPositions
    const otherOpenIndianSymbols = useMemo(() => {
        const set = new Set();
        openPositions.forEach((p) => {
            if (p.market !== "crypto" && String(p.symbol).toUpperCase() !== String(symbol).toUpperCase()) {
                set.add(String(p.symbol).toUpperCase());
            }
        });
        return [...set];
    }, [openPositions, symbol]);

    useEffect(() => {
        if (!otherOpenIndianSymbols.length) return;
        const unsubs = otherOpenIndianSymbols.map((sym) =>
            subscribeLiveTicks(sym, (frame) => {
                if (!frame?.ticks?.length) return;
                setLiveMtmPrices((prev) => {
                    let changed = false;
                    const next = { ...prev };
                    for (const pos of openPositions) {
                        if (String(pos.symbol).toUpperCase() !== sym) continue;
                        const match = frame.ticks.find(
                            (t) =>
                                Number(t.strike) === Number(pos.strike) &&
                                String(t.right || t.optRight).toUpperCase() === String(pos.option_type).toUpperCase() &&
                                Number(t.ltp) > 0
                        );
                        if (match && next[pos.id] !== Number(match.ltp)) {
                            next[pos.id] = Number(match.ltp);
                            changed = true;
                        }
                    }
                    return changed ? next : prev;
                });
            })
        );
        return () => unsubs.forEach((fn) => fn());
    }, [otherOpenIndianSymbols, openPositions]);

    // Periodic light sync every 15s when openPositions exist (keeps multi-expiry / crypto MTM fresh)
    useEffect(() => {
        if (!token || !openPositions.length) return;
        const timer = setInterval(() => {
            loadPositions();
        }, 15000);
        return () => clearInterval(timer);
    }, [token, openPositions.length, loadPositions]);

    // Enrich openPositions with live prices from the active chain (Indian or Crypto -> INR) + Socket ticks
    const enrichedOpenPositions = useMemo(() => {
        return openPositions.map((pos) => {
            let liveInr = liveMtmPrices[pos.id] ?? null;

            // Match against active Indian chain
            if (pos.market === "indian" && String(pos.symbol).toUpperCase() === String(symbol).toUpperCase()) {
                if (String(pos.option_type).toUpperCase() === "FUT") {
                    const futLtp = Number(indianChainData?.futurePrice ?? indianChainData?.futures?.[0]?.price);
                    if (futLtp > 0) liveInr = futLtp;
                } else if (indianChainData?.rows && String(pos.expiry).slice(0, 10) === String(indianChainData.selectedExpiry).slice(0, 10)) {
                    const row = indianChainData.rows.find((r) => Number(r.strike) === Number(pos.strike));
                    const side = row && (pos.option_type === "CE" ? row.ce : row.pe);
                    if (side?.ltp != null && Number(side.ltp) > 0) liveInr = Number(side.ltp);
                }
            }

            // Match against active Crypto chain (convert USD mark price -> INR to match server storage)
            if (pos.market === "crypto" && cryptoChainData?.rows && String(pos.symbol).toUpperCase() === String(cryptoSymbol).toUpperCase() && String(pos.expiry).slice(0, 10) === String(cryptoChainData.selectedExpiry).slice(0, 10)) {
                const row = cryptoChainData.rows.find((r) => Number(r.strike) === Number(pos.strike));
                const side = row && (pos.option_type === "CE" ? row.ce : row.pe);
                if (side?.ltp != null && Number(side.ltp) > 0) liveInr = Number(side.ltp) * usdtInrRate;
            }

            const metrics = computeLivePositionMetrics(pos, liveInr);
            return {
                ...pos,
                current_price: metrics.current,
                livePrice: metrics.current,
                unrealizedPnl: metrics.unrealizedPnl,
                pnlPercent: metrics.pnlPct,
            };
        });
    }, [openPositions, liveMtmPrices, indianChainData, symbol, cryptoChainData, cryptoSymbol, usdtInrRate]);

    // Client-side SL / Target Bracket watcher (triggers once per breached position)
    useEffect(() => {
        if (!token || !enrichedOpenPositions.length) return;
        const hits = [];
        for (const pos of enrichedOpenPositions) {
            if (closingBracketIdsRef.current.has(pos.id)) continue;
            const reason = bracketHit(pos, Number(pos.current_price));
            if (reason) hits.push({ pos, reason });
        }
        if (!hits.length) return;

        hits.forEach(({ pos, reason }) => {
            closingBracketIdsRef.current.add(pos.id);
            closePosition(token, pos.id, { exitReason: reason, ltp: pos.current_price })
                .then((res) => {
                    if (res?.wallet) setWallet((prev) => ({ ...(prev || {}), ...res.wallet }));
                    setFeedback({
                        type: "success",
                        text: `${reason === "target" ? "Target Hit" : "Stop Loss Hit"}: ${pos.symbol} ${pos.strike} ${pos.option_type} auto-squared off and settled to wallet.`,
                    });
                })
                .catch((err) => {
                    closingBracketIdsRef.current.delete(pos.id);
                    console.error(`[PaperTrade] bracket close failed for ${pos.id}:`, err.message);
                });
        });

        const t = setTimeout(() => {
            loadWallet();
            loadPositions();
            loadOrders();
        }, 500);
        return () => clearTimeout(t);
    }, [token, enrichedOpenPositions, loadWallet, loadPositions, loadOrders]);

    // Portfolio Summary (reconciles Wallet Cash + Margin + Live MTM + Realized P&L + Net Equity)
    const virtualCash = token ? Number(wallet?.balance || 0) : 0;
    const portfolioSummary = useMemo(
        () =>
            computePortfolioSummary({
                walletBalance: virtualCash,
                openPositions: enrichedOpenPositions,
                closedPositions,
            }),
        [virtualCash, enrichedOpenPositions, closedPositions]
    );

    // Leaderboard
    const loadLeaderboard = useCallback(async () => {
        if (!token) return;
        setLeaderboardLoading(true);
        try {
            const res = await fetchPaperLeaderboard(token);
            setLeaderboardData(res);
        } catch (err) {
            console.error("[PaperTrade] loadLeaderboard failed:", err);
        } finally {
            setLeaderboardLoading(false);
        }
    }, [token]);

    useEffect(() => {
        if (tab === "leaderboard") loadLeaderboard();
    }, [tab, loadLeaderboard]);

    // Strategy Basket Actions
    function addLeg(row, right, action) {
        const side = right === "CE" ? row.ce : row.pe;
        if (!side || side.ltp == null) return;
        const strikeNum = Number(row.strike);

        const existingIdx = legs.findIndex((l) => Number(l.strike) === strikeNum && l.type === right);
        if (existingIdx >= 0) {
            const existing = legs[existingIdx];
            if (existing.action === action) {
                setLegs((prev) => prev.filter((_, i) => i !== existingIdx));
                return;
            }
            setLegs((prev) =>
                prev.map((l, i) => (i === existingIdx ? { ...l, action, premium: Number(side.ltp) } : l))
            );
            setChartTab("payoff");
            setTab("positions");
            return;
        }

        const newLeg = {
            id: ++legIdCounter,
            action,
            type: right,
            strike: strikeNum,
            premium: Number(side.ltp),
            qty: 1,
            lotSize,
            iv: side.iv ? Number(side.iv) : null,
            delta: side.delta ? Number(side.delta) : null,
            gamma: side.gamma ? Number(side.gamma) : null,
            theta: side.theta ? Number(side.theta) : null,
            vega: side.vega ? Number(side.vega) : null,
            expiry: chainData?.selectedExpiry,
            active: true,
        };
        setLegs((prev) => [...prev, newLeg]);
        setChartTab("payoff");
        setTab("positions");
    }

    function addFutureLeg(action, customExpiry = null, customPrice = null) {
        const futPrice = customPrice != null ? Number(customPrice) : Number(futuresList[0]?.price ?? chainData?.futurePrice);
        if (!Number.isFinite(futPrice) || futPrice <= 0) return;
        const expiry = customExpiry || chainData?.futureExpiry || futuresList[0]?.expiry || chainData?.selectedExpiry;
        const existingIdx = legs.findIndex((l) => l.type === "FUT" && String(l.expiry).slice(0, 10) === String(expiry).slice(0, 10));
        if (existingIdx >= 0) {
            const existing = legs[existingIdx];
            if (existing.action === action) {
                setLegs((prev) => prev.filter((_, i) => i !== existingIdx));
                return;
            }
            setLegs((prev) => prev.map((l, i) => (i === existingIdx ? { ...l, action, premium: futPrice } : l)));
            setChartTab("payoff");
            setTab("positions");
            return;
        }
        setLegs((prev) => [...prev, {
            id: ++legIdCounter,
            action,
            type: "FUT",
            strike: 0,
            premium: futPrice,
            qty: 1,
            lotSize,
            expiry,
            active: true,
        }]);
        setChartTab("payoff");
        setTab("positions");
    }

    function removeLeg(id) { setLegs((prev) => prev.filter((l) => l.id !== id)); }
    function updateLeg(id, patch) { setLegs((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l))); }
    function updateQty(id, qty) {
        setLegs((prev) => prev.map((l) => (l.id === id ? { ...l, qty: Math.min(MAX_LOTS, Math.max(1, Math.floor(qty) || 1)) } : l)));
    }
    function toggleLegSide(id) { setLegs((prev) => prev.map((l) => (l.id === id ? { ...l, action: otherAction(l.action) } : l))); }
    function resetLegs() { setLegs([]); }

    async function rollLegExpiry(id, newExpiry) {
        const leg = legs.find((l) => l.id === id);
        if (!leg || newExpiry === leg.expiry) return;
        if (leg.type === "FUT") {
            const match = futuresList.find((f) => String(f.expiry).slice(0, 10) === String(newExpiry).slice(0, 10));
            const nextPrice = Number(match?.price ?? chainData?.futurePrice ?? leg.premium);
            updateLeg(id, { expiry: newExpiry, premium: nextPrice });
            return;
        }
        const rows = chainData && newExpiry === chainData.selectedExpiry
            ? chainData.rows || []
            : await fetchOptionChain(activeSymbol, newExpiry).then((res) => res.rows || []);
        const row = rows.find((r) => Number(r.strike) === Number(leg.strike));
        const side = row && (leg.type === "CE" ? row.ce : row.pe);
        if (!side || side.ltp == null) return;
        updateLeg(id, { expiry: newExpiry, premium: Number(side.ltp), iv: side.iv, delta: side.delta, gamma: side.gamma, theta: side.theta, vega: side.vega });
    }

    async function rollLegStrike(id, direction) {
        const leg = legs.find((l) => l.id === id);
        if (!leg || leg.type === "FUT") return;
        let rows = chainData?.rows || [];
        if (leg.expiry && chainData?.selectedExpiry !== leg.expiry) {
            rows = await fetchOptionChain(activeSymbol, leg.expiry).then((res) => res.rows || []);
        }
        if (!rows.length) return;
        const sorted = [...rows].sort((a, b) => Number(a.strike) - Number(b.strike));
        const idx = sorted.findIndex((r) => Number(r.strike) === Number(leg.strike));
        const nextRow = sorted[idx + direction];
        const side = nextRow && (leg.type === "CE" ? nextRow.ce : nextRow.pe);
        if (!side || side.ltp == null) return;
        updateLeg(id, { strike: Number(nextRow.strike), premium: Number(side.ltp), iv: side.iv, delta: side.delta, gamma: side.gamma, theta: side.theta, vega: side.vega });
    }

    function resetLegEntryToLtp(id) {
        const leg = legs.find((l) => l.id === id);
        if (!leg) return;
        const currentLtp = leg.type === "FUT"
            ? futureLegLtp(leg)
            : (() => {
                const row = rowByStrike.get(Number(leg.strike));
                return row ? (leg.type === "CE" ? row.ce?.ltp : row.pe?.ltp) : null;
            })();
        if (currentLtp != null) updateLeg(id, { premium: Number(currentLtp) });
    }

    const activeLegs = useMemo(() => legs.filter((l) => l.active !== false), [legs]);
    const orderedLegs = useMemo(() => (legsTopFirst ? legs : [...legs].reverse()), [legs, legsTopFirst]);
    const allLegsActive = legs.length > 0 && legs.every((l) => l.active !== false);

    function toggleSelectAllLegs() {
        const next = !allLegsActive;
        setLegs((prev) => prev.map((l) => ({ ...l, active: next })));
    }
    function toggleLegActive(id) { setLegs((prev) => prev.map((l) => (l.id === id ? { ...l, active: !l.active } : l))); }
    function bulkAdjustLots(delta) {
        setLegs((prev) => prev.map((l) => ({ ...l, qty: Math.min(MAX_LOTS, Math.max(1, (l.qty || 1) + delta)) })));
    }
    function setAllLots(n) { setLegs((prev) => prev.map((l) => ({ ...l, qty: n }))); }
    const commonLots = legs.length && legs.every((l) => l.qty === legs[0].qty) ? legs[0].qty : null;
    const totalLots = legs.reduce((sum, l) => sum + (l.qty || 1), 0);

    function legsAt(strike, right) {
        return legs.filter((l) => Number(l.strike) === Number(strike) && l.type === right && (l.expiry === chainData?.selectedExpiry || !l.expiry));
    }
    function netPositionAt(strike, right) {
        const matches = legsAt(strike, right);
        return matches.reduce((sum, l) => sum + (l.action === "buy" ? (l.qty || 1) : -(l.qty || 1)), 0);
    }

    const legLivePnl = useCallback((leg) => {
        const liveLtp = leg.type === "FUT"
            ? (futureLegLtp(leg) ?? leg.premium)
            : (() => {
                const row = rowByStrike.get(Number(leg.strike));
                return row ? (leg.type === "CE" ? row.ce?.ltp : row.pe?.ltp) : null;
            })();
        const currentLtp = leg.ltpOverride ?? liveLtp;
        if (currentLtp == null) return null;
        const diff = leg.action === "buy" ? currentLtp - leg.premium : leg.premium - currentLtp;
        return diff * (leg.qty || 1) * (leg.lotSize || lotSize || 50);
    }, [rowByStrike, futureLegLtp, lotSize]);

    const totalLivePnl = useMemo(() => {
        if (!legs.length) return null;
        let sum = 0;
        let any = false;
        for (const leg of legs) {
            const v = legLivePnl(leg);
            if (v != null) { sum += v; any = true; }
        }
        return any ? sum : null;
    }, [legs, legLivePnl]);

    const spanLegs = useMemo(
        () => (isCrypto ? [] : activeLegs.map((l) => ({
            expiry: l.expiry || (l.type === "FUT" ? chainData?.futureExpiry : chainData?.selectedExpiry) || chainData?.selectedExpiry,
            strike: l.type === "FUT" ? 0 : l.strike,
            type: l.type,
            action: l.action,
            lots: l.qty || 1,
            lotSize: l.lotSize || lotSize,
        }))),
        [isCrypto, activeLegs, chainData?.selectedExpiry, chainData?.futureExpiry, lotSize]
    );
    const spanResult = useSpanMargin(activeSymbol, spotPrice, spanLegs);

    const payoffData = useMemo(() => {
        if (!activeLegs.length || !spotPrice) {
            return { curve: [], breakevens: [], maxProfit: null, maxLoss: null, riskReward: null, netGreeks: null, pop: null, expectedMove: null, fundsRequired: 0, estMargin: 0, marginBenefit: 0, isHedged: false, atmIv: null, yearsRemaining: null };
        }
        try {
            const strikes = activeLegs.map((l) => l.strike).filter(Boolean);
            const minStrike = strikes.length ? Math.min(...strikes) : spotPrice;
            const maxStrike = strikes.length ? Math.max(...strikes) : spotPrice;
            const minPrice = Math.min(spotPrice * 0.9, minStrike * 0.95);
            const maxPrice = Math.max(spotPrice * 1.1, maxStrike * 1.05);

            let curveData = computePayoffCurve(activeLegs, { minPrice, maxPrice, steps: 150 }) || [];
            const breakEvs = computeBreakevens(curveData) || [];
            const { maxProfit: mxProf, maxLoss: mxLoss } = computeMaxProfitLoss(activeLegs, curveData);
            const rReward = computeRiskRewardRatio(mxProf, mxLoss);
            const netGrks = computeNetGreeks(activeLegs);
            const marginCalc = computeMarginDetails(activeLegs, spotPrice, activeSymbol, {
                isCrypto,
                leverage: isCrypto ? cryptoLeverage : 1,
            });

            const evaluationExpiry = activeLegs[0]?.expiry || chainData?.selectedExpiry;
            const yearsRem = evaluationExpiry ? yearsToExpiry(evaluationExpiry) : null;
            const atmRow = chainData?.rows?.find((r) => Number(r.strike) === Number(effectiveAtmStrike));
            const atmIv = atmRow?.ce?.iv ? Number(atmRow.ce.iv) : (atmRow?.pe?.iv ? Number(atmRow.pe.iv) : null);

            if (atmIv && yearsRem) {
                curveData = addMarkToMarketCurve(curveData, activeLegs, yearsRem, dataLoadedAt || staleNow || null, atmIv);
            }
            const expMv = atmIv && yearsRem ? computeExpectedMove(spotPrice, atmIv, yearsRem) : null;
            const popVal = atmIv && yearsRem ? computePOP(curveData, spotPrice, atmIv, yearsRem) : null;

            const span = spanResult;
            let marginFields;
            if (!span) {
                marginFields = {
                    fundsRequired: marginCalc.fundsRequired,
                    estMargin: marginCalc.estMargin,
                    marginBenefit: marginCalc.marginBenefit,
                    marginSource: isCrypto ? null : "Estimate",
                };
            } else {
                const debit = Math.max(0, -marginCalc.netPremium);
                marginFields = {
                    estMargin: span.margin,
                    fundsRequired: Math.round((span.margin + debit) * 100) / 100,
                    marginBenefit: Math.max(0, Math.round((span.standaloneMargin - span.margin) * 100) / 100),
                    marginSource: spanSourceLabel(span),
                };
            }
            return {
                curve: curveData,
                breakevens: breakEvs,
                maxProfit: mxProf,
                maxLoss: mxLoss,
                riskReward: rReward,
                netGreeks: netGrks,
                pop: popVal,
                expectedMove: expMv,
                ...marginFields,
                isHedged: marginCalc.isHedged,
                atmIv,
                yearsRemaining: yearsRem,
            };
        } catch {
            return { curve: [], breakevens: [], maxProfit: null, maxLoss: null, riskReward: null, netGreeks: null, pop: null, expectedMove: null, fundsRequired: 0, estMargin: 0, marginBenefit: 0, isHedged: false, atmIv: null, yearsRemaining: null };
        }
    }, [activeLegs, spotPrice, activeSymbol, isCrypto, cryptoLeverage, chainData, effectiveAtmStrike, spanResult, dataLoadedAt, staleNow]);

    const whatIfResult = useMemo(() => {
        if (!payoffSettingsOpen || !legs.length || !spotPrice) return null;
        const evaluationExpiry = legs[0]?.expiry || chainData?.selectedExpiry;
        const simSpot = spotPrice * (1 + whatIfSpotPct / 100);
        const simMs = (dataLoadedAt || staleNow || Date.now()) + whatIfDaysForward * 86400000;
        let pnl = 0;
        for (const leg of legs) {
            const t = Math.max(yearsToExpiry(leg.expiry || evaluationExpiry, simMs), 1 / (365 * 24 * 4));
            let theoPrice;
            if (leg.type === "FUT") {
                theoPrice = simSpot;
            } else if (leg.iv != null) {
                const vol = Math.max(0.01, (leg.iv + whatIfIvShift) / 100);
                theoPrice = bsPrice({ spot: simSpot, strike: leg.strike, t, vol, right: leg.type });
            } else {
                theoPrice = leg.type === "CE" ? Math.max(0, simSpot - leg.strike) : Math.max(0, leg.strike - simSpot);
            }
            const mult = (leg.qty || 1) * (leg.lotSize || lotSize || 50);
            pnl += (leg.action === "buy" ? theoPrice - leg.premium : leg.premium - theoPrice) * mult;
        }
        return { simSpot, pnl };
    }, [payoffSettingsOpen, legs, spotPrice, chainData?.selectedExpiry, whatIfSpotPct, whatIfDaysForward, whatIfIvShift, dataLoadedAt, staleNow, lotSize]);

    function applyPreset(presetLegs) {
        setLegs(presetLegs.map((l) => ({ active: true, ...l, id: ++legIdCounter })));
        setTab("positions");
        setChartTab("payoff");
        setMobileSection("strategy");
    }
    function fetchExpiryRows(expiry) {
        return fetchOptionChain(activeSymbol, expiry).then((res) => res.rows || []);
    }

    // SlTgModal edits % of leg notional — convert cleanly into trigger price levels on execution
    function openSlTgModal(leg) {
        setSlTgDraft({ sl: leg.slPercent ?? "", tg: leg.tgPercent ?? "" });
        setSlTgEditId(leg.id);
    }
    function saveSlTgModal(legId) {
        const leg = legs.find((l) => l.id === legId);
        const slPct = slTgDraft.sl === "" ? null : Number(slTgDraft.sl);
        const tgPct = slTgDraft.tg === "" ? null : Number(slTgDraft.tg);
        const p = Number(leg?.premium || 0);
        const isBuy = leg?.action === "buy";
        const slPrice = slPct != null && p > 0 ? Math.max(0.05, Math.round(p * (isBuy ? 1 - slPct / 100 : 1 + slPct / 100) * 100) / 100) : null;
        const tgPrice = tgPct != null && p > 0 ? Math.max(0.05, Math.round(p * (isBuy ? 1 + tgPct / 100 : Math.max(0.05, 1 - tgPct / 100)) * 100) / 100) : null;

        updateLeg(legId, {
            slPercent: slPct,
            tgPercent: tgPct,
            sl: slPrice,
            target: tgPrice,
        });
        setSlTgEditId(null);
    }

    // =========================================================================
    // TRADING ACTIONS
    // =========================================================================

    async function handleExecuteHedge() {
        if (!activeLegs.length) {
            setFeedback({ type: "error", text: "Select at least one leg in the Basket before executing." });
            return;
        }
        if (!token) {
            setFeedback({ type: "error", text: "Please log in to execute live paper trades." });
            navigate("/login");
            return;
        }

        const fxRate = isCrypto ? usdtInrRate : 1;
        const required = Number(payoffData.fundsRequired || 0) * fxRate;
        const requiredMarginInr = Number(payoffData.estMargin || 0) > 0 ? Number(payoffData.estMargin) * fxRate : required;

        if (virtualCash < required) {
            setFeedback({
                type: "error",
                text: `Insufficient Virtual Cash. Required: ${formatRupees(required)}, Available: ${formatRupees(virtualCash)}.`,
            });
            setRefillModalOpen(true);
            return;
        }

        try {
            setIsExecuting(true);
            setFeedback(null);
            const title = activeLegs.length === 1
                ? (activeLegs[0].type === "FUT" ? `${activeSymbol} FUT` : `${activeSymbol} ${activeLegs[0].strike} ${activeLegs[0].type}`)
                : `${activeSymbol} Basket (${activeLegs.length} Legs)`;

            const res = await openStrategyTrade(token, {
                symbol: activeSymbol,
                expiry: chainData?.selectedExpiry,
                strategy_name: title,
                strategyName: title,
                requiredFunds: required,
                requiredMargin: requiredMarginInr,
                legs: activeLegs.map((l) => ({
                    optRight: l.type,
                    type: l.type,
                    strike: l.type === "FUT" ? 0 : l.strike,
                    side: l.action === "buy" ? "long" : "short",
                    lots: l.qty || 1,
                    entry_price: l.premium,
                    ltp: l.premium,
                    lot_size: l.lotSize || lotSize,
                    expiry: l.expiry || (l.type === "FUT" ? chainData?.futureExpiry : chainData?.selectedExpiry) || chainData?.selectedExpiry,
                    stopLossPrice: l.sl != null ? Math.round(Number(l.sl) * fxRate * 100) / 100 : null,
                    targetPrice: l.target != null ? Math.round(Number(l.target) * fxRate * 100) / 100 : null,
                })),
            });
            if (res?.wallet) setWallet((prev) => ({ ...(prev || {}), ...res.wallet }));
            await Promise.all([loadWallet(), loadPositions(), loadOrders()]);

            setFeedback({ type: "success", text: `Paper Trade "${title}" executed and margin debited from wallet.` });
            setLegs([]);
            setTab("open_trades");
            setMobileSection("open_trades");
        } catch (err) {
            setFeedback({ type: "error", text: err.message || "Execution failed." });
        } finally {
            setIsExecuting(false);
        }
    }

    async function handleClosePosition(pos) {
        if (!token) return;
        try {
            setClosingId(pos.id);
            const res = await closePosition(token, pos.id, { exitReason: "manual", ltp: pos.current_price });
            if (res?.wallet) setWallet((prev) => ({ ...(prev || {}), ...res.wallet }));
            await Promise.all([loadWallet(), loadPositions(), loadOrders()]);
            const realized = res?.position?.realized_pnl;
            const pnlNote = realized != null ? ` (${Number(realized) >= 0 ? "+" : ""}${formatRupees(Number(realized))} settled to wallet)` : "";
            const posLabel = pos.option_type === "FUT" ? `${pos.symbol} FUT` : `${pos.symbol} ${pos.strike} ${pos.option_type}`;
            setFeedback({ type: "success", text: `Squared off ${posLabel}${pnlNote}.` });
        } catch (err) {
            setFeedback({ type: "error", text: err.message || "Failed to close position." });
        } finally {
            setClosingId(null);
        }
    }

    async function handleCloseAllPositions() {
        if (!openPositions.length || !token) return;
        try {
            setClosingAll(true);
            const res = await closeAllPositions(token);
            if (res?.wallet) setWallet((prev) => ({ ...(prev || {}), ...res.wallet }));
            await Promise.all([loadWallet(), loadPositions(), loadOrders()]);
            setFeedback({ type: "success", text: "All active positions squared off and P&L settled to wallet." });
        } catch (err) {
            setFeedback({ type: "error", text: err.message || "Failed to close all positions." });
        } finally {
            setClosingAll(false);
        }
    }

    function openPositionSl(pos) {
        setSlModal({
            kind: "position",
            id: pos.id,
            pos,
            side: pos.side,
            ref: Number(pos.current_price ?? pos.entry_price),
            label: pos.option_type === "FUT" ? `${pos.symbol} FUT` : `${pos.symbol} ${pos.strike} ${pos.option_type}`,
            sl: pos.stop_loss_price != null ? String(pos.stop_loss_price) : "",
            target: pos.target_price != null ? String(pos.target_price) : "",
        });
    }

    async function saveSlModal(remove = false) {
        if (!slModal || !token) return;
        const nextSl = remove ? null : toBracket(slModal.sl);
        const nextTarget = remove ? null : toBracket(slModal.target);
        try {
            setSavingBracket(true);
            await updatePositionBracket(token, slModal.id, { stopLossPrice: nextSl, targetPrice: nextTarget });
            await loadPositions();
            setFeedback({ type: "success", text: remove ? "SL & Target removed." : "SL & Target updated." });
            setSlModal(null);
        } catch (err) {
            setFeedback({ type: "error", text: err.message || "Failed to update bracket." });
        } finally {
            setSavingBracket(false);
        }
    }

    async function handleCancelOrder(order) {
        if (!token) return;
        try {
            setCancellingOrderId(order.id);
            const res = await cancelPaperOrder(token, order.id);
            if (res?.wallet) setWallet((prev) => ({ ...(prev || {}), ...res.wallet }));
            await Promise.all([loadWallet(), loadOrders()]);
            setFeedback({ type: "success", text: `Order #${order.id} cancelled.` });
        } catch (err) {
            setFeedback({ type: "error", text: err.message || "Failed to cancel order." });
        } finally {
            setCancellingOrderId(null);
        }
    }

    function openDirectOrder(strike, optRight = "CE", side = "buy", price = null, customExpiry = null) {
        const isFut = optRight === "FUT";
        const defaultOptLtp = (() => {
            const row = rowByStrike.get(Number(strike ?? effectiveAtmStrike));
            return row ? Number(optRight === "PE" ? row.pe?.ltp : row.ce?.ltp) : 0;
        })();
        const defaultPrice = price != null && Number(price) > 0
            ? Number(price)
            : isFut
              ? Number(futuresList[0]?.price ?? chainData?.futurePrice ?? spotPrice ?? 0)
              : (defaultOptLtp > 0 ? defaultOptLtp : 100);
        const fallbackExp = isFut
            ? (customExpiry || chainData?.futureExpiry || futuresList[0]?.expiry || chainData?.selectedExpiry || "")
            : (customExpiry || chainData?.selectedExpiry || (chainData?.expiries?.[0] ? (typeof chainData.expiries[0] === "string" ? chainData.expiries[0] : chainData.expiries[0].raw) : ""));
        setOrderModal({
            symbol: activeSymbol,
            expiry: fallbackExp,
            strike: isFut ? 0 : (strike ?? effectiveAtmStrike ?? (isCrypto ? 85000 : 25000)),
            optRight: optRight || "CE",
            side: side || "buy",
            price: defaultPrice,
        });
    }

    async function handlePlaceDirectOrder(orderPayload) {
        if (!token) {
            setFeedback({ type: "error", text: "Please log in to place virtual paper trades." });
            navigate("/login");
            return;
        }
        try {
            setOrderModalLoading(true);
            const res = await placePaperOrder(token, orderPayload);
            if (res?.wallet) setWallet((prev) => ({ ...(prev || {}), ...res.wallet }));
            await Promise.all([loadWallet(), loadPositions(), loadOrders()]);
            setFeedback({
                type: "success",
                text: res?.message || `${orderPayload.side.toUpperCase()} ${orderPayload.symbol} ${orderPayload.optRight === "FUT" ? "FUT" : `${orderPayload.strike} ${orderPayload.optRight}`} order placed.`,
            });
            setOrderModal(null);
            if (orderPayload.orderType === "MARKET") {
                setTab("open_trades");
                setMobileSection("open_trades");
            } else {
                setTab("orders");
                setMobileSection("history");
            }
        } catch (err) {
            setFeedback({ type: "error", text: err.message || "Failed to place order." });
        } finally {
            setOrderModalLoading(false);
        }
    }

    async function handleBuyRefill() {
        if (!token) { navigate("/login"); return; }
        try {
            setPaymentLoading(true);
            const rzp = await loadRazorpayCheckout();
            const orderRes = await createRefillOrder(token);
            if (!orderRes?.orderId) throw new Error("Failed to initialize payment.");
            const rzpInstance = new rzp({
                key: orderRes.keyId,
                amount: orderRes.amount,
                currency: orderRes.currency,
                name: "Bazaar Sync",
                description: "Virtual Capital Refill (+₹5,00,000)",
                order_id: orderRes.orderId,
                handler: async (resp) => {
                    try {
                        await verifyRefillPayment(token, {
                            razorpay_order_id: resp.razorpay_order_id,
                            razorpay_payment_id: resp.razorpay_payment_id,
                            razorpay_signature: resp.razorpay_signature,
                        });
                        await loadWallet();
                        setFeedback({ type: "success", text: "+₹5,00,000 Virtual Capital added to your wallet." });
                        setRefillModalOpen(false);
                    } catch (vErr) {
                        setFeedback({ type: "error", text: vErr.message || "Payment verification failed." });
                    }
                },
                theme: { color: "#059669" },
            });
            rzpInstance.open();
        } catch (err) {
            setFeedback({ type: "error", text: err.message || "Could not launch checkout." });
        } finally {
            setPaymentLoading(false);
        }
    }

    async function handleBuyPro() {
        if (!token) { navigate("/login"); return; }
        try {
            setPaymentLoading(true);
            const rzp = await loadRazorpayCheckout();
            const orderRes = await createProOrder(token);
            if (!orderRes?.orderId) throw new Error("Failed to initialize Pro checkout.");
            const rzpInstance = new rzp({
                key: orderRes.keyId,
                amount: orderRes.amount,
                currency: orderRes.currency,
                name: "Bazaar Sync Pro",
                description: "Pro Membership (+₹5,00,000 Virtual Capital)",
                order_id: orderRes.orderId,
                handler: async (resp) => {
                    try {
                        await verifyProPayment(token, {
                            razorpay_order_id: resp.razorpay_order_id,
                            razorpay_payment_id: resp.razorpay_payment_id,
                            razorpay_signature: resp.razorpay_signature,
                        });
                        await refreshUser();
                        await loadWallet();
                        setFeedback({ type: "success", text: "Welcome to Bazaar Sync Pro! +₹5,00,000 Virtual Capital activated." });
                        setProModalOpen(false);
                    } catch (vErr) {
                        setFeedback({ type: "error", text: vErr.message || "Pro verification failed." });
                    }
                },
                theme: { color: "#f59e0b" },
            });
            rzpInstance.open();
        } catch (err) {
            setFeedback({ type: "error", text: err.message || "Could not launch checkout." });
        } finally {
            setPaymentLoading(false);
        }
    }

    const pendingOrderCount = useMemo(() => orders.filter((o) => o.status === "PENDING").length, [orders]);

    return (
        <div ref={containerRef} className="min-h-screen w-full bg-page text-fg transition-colors p-2 sm:p-3.5 pb-[calc(6rem+env(safe-area-inset-bottom))] xl:pb-4 scroll-pb-24">
            {/* TOP WORKSPACE CONTROLS BAR */}
            <header className="mb-3 rounded-xl border border-line bg-surface p-2.5 sm:p-3 shadow-xs flex flex-col xl:flex-row xl:items-center justify-between gap-2">
                {/* Row 1 (Mobile) / Left (Desktop): Market Switcher, Symbol Picker, Mobile Quick Actions */}
                <div className="flex flex-wrap items-center justify-between xl:justify-start gap-2 w-full xl:w-auto">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <div className="flex items-center bg-surface-raised p-0.5 rounded-lg border border-line h-9 sm:h-8 shrink-0">
                            <button
                                type="button"
                                onClick={() => { if (marketMode !== "indian") { setMarketMode("indian"); setLegs([]); syncMarketParam("indian"); } }}
                                className={`px-2.5 h-full rounded-md font-bold text-xs transition cursor-pointer flex items-center gap-1.5 ${
                                    !isCrypto ? "bg-emerald-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                <span>🇮🇳</span>
                                <span className="hidden sm:inline">Indian F&amp;O</span>
                                <span className="sm:hidden">NSE</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => { if (marketMode !== "crypto") { setMarketMode("crypto"); setLegs([]); syncMarketParam("crypto"); } }}
                                className={`px-2.5 h-full rounded-md font-bold text-xs transition cursor-pointer flex items-center gap-1.5 ${
                                    isCrypto ? "bg-amber-500 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                <FiZap size={12} />
                                <span className="hidden sm:inline">Crypto Options</span>
                                <span className="sm:hidden">Crypto</span>
                            </button>
                        </div>

                        {!isCrypto ? (
                            <div className="relative flex items-center h-9 sm:h-8 rounded-lg border border-line bg-surface-raised px-2 shrink-0">
                                <span
                                    title={`Lot size: ${lotSize} shares/units per lot`}
                                    className="rounded-md bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 flex items-center justify-center px-1.5 h-5 text-micro font-bold mr-1.5 shrink-0 whitespace-nowrap"
                                >
                                    Lot {lotSize}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setPickerOpen((v) => {
                                            const opening = !v;
                                            if (opening) {
                                                const mcxList = symbolList.mcx?.length ? symbolList.mcx : MCX_SYMBOLS;
                                                if (mcxList.includes(activeSymbol)) setExpandedCategory("mcx");
                                                else if (symbolList.stocks.includes(activeSymbol)) setExpandedCategory("stocks");
                                                else setExpandedCategory("index");
                                            }
                                            return opening;
                                        });
                                    }}
                                    className="font-bold text-xs text-fg flex items-center gap-1 cursor-pointer pr-1 hover:text-emerald-600 dark:hover:text-emerald-400 min-h-[32px]"
                                    aria-expanded={pickerOpen}
                                    aria-label={`Select symbol, current ${activeSymbol}`}
                                >
                                    <span>{activeSymbol}</span>
                                    <span className="text-micro text-fg-subtle">▾</span>
                                </button>
                                <div className="flex items-center border-l border-line ml-0.5 pl-0.5">
                                    <button
                                        type="button"
                                        onClick={() => cycleSymbol(-1)}
                                        disabled={favorites.length < 2}
                                        className="h-7 w-6 sm:h-6 sm:w-5 flex items-center justify-center rounded text-fg-muted hover:text-fg disabled:opacity-25 cursor-pointer"
                                        aria-label="Previous symbol"
                                    >
                                        ‹
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => cycleSymbol(1)}
                                        disabled={favorites.length < 2}
                                        className="h-7 w-6 sm:h-6 sm:w-5 flex items-center justify-center rounded text-fg-muted hover:text-fg disabled:opacity-25 cursor-pointer"
                                        aria-label="Next symbol"
                                    >
                                        ›
                                    </button>
                                </div>

                                {pickerOpen && (
                                    <>
                                        <div className="fixed inset-0 z-40 bg-black/25 sm:bg-transparent" onClick={() => setPickerOpen(false)} />
                                        <div className="fixed inset-x-3 top-24 sm:inset-auto sm:absolute sm:left-0 sm:top-full z-50 sm:mt-1 w-auto sm:w-96 max-h-[70dvh] sm:max-h-96 overflow-y-auto rounded-xl border border-line bg-surface shadow-2xl text-xs text-fg">
                                            <div className="sticky top-0 border-b border-line bg-surface p-2 z-20">
                                                <input
                                                    autoFocus
                                                    value={pickerQuery}
                                                    onChange={(e) => setPickerQuery(e.target.value)}
                                                    placeholder="Search symbol…"
                                                    className="w-full rounded-lg border border-line bg-surface-raised text-fg px-2.5 py-2 sm:py-1.5 text-xs outline-none focus:border-emerald-500"
                                                />
                                            </div>
                                            {pickerQuery ? (
                                                <>
                                                    {filteredIndices.length > 0 && (
                                                        <SymbolCategoryGroup icon={FiTrendingUp} label="Index">
                                                            {filteredIndices.map((s) => (
                                                                <SymbolOption key={s} sym={s} active={s === activeSymbol} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                                                            ))}
                                                        </SymbolCategoryGroup>
                                                    )}
                                                    {filteredMcx.length > 0 && (
                                                        <SymbolCategoryGroup icon={FiDroplet} label="MCX">
                                                            {filteredMcx.map((s) => (
                                                                <SymbolOption key={s} sym={s} active={s === activeSymbol} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                                                            ))}
                                                        </SymbolCategoryGroup>
                                                    )}
                                                    {filteredStocks.length > 0 && (
                                                        <SymbolCategoryGroup icon={FiBriefcase} label="Stocks">
                                                            {filteredStocks.map((s) => (
                                                                <SymbolOption key={s} sym={s} active={s === activeSymbol} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                                                            ))}
                                                        </SymbolCategoryGroup>
                                                    )}
                                                    {!filteredIndices.length && !filteredMcx.length && !filteredStocks.length && (
                                                        <div className="px-3 py-6 text-center text-fg-subtle">No matches</div>
                                                    )}
                                                </>
                                            ) : (
                                                <>
                                                    <div className="sticky top-[49px] sm:top-[41px] z-10 flex border-b border-line bg-surface">
                                                        <SymbolTab icon={FiTrendingUp} label="Index" count={symbolList.indices.length} active={expandedCategory === "index"} onClick={() => toggleCategory("index")} />
                                                        <SymbolTab icon={FiDroplet} label="MCX" count={(symbolList.mcx?.length ? symbolList.mcx : MCX_SYMBOLS).length} active={expandedCategory === "mcx"} onClick={() => toggleCategory("mcx")} />
                                                        <SymbolTab icon={FiBriefcase} label="Stocks" count={symbolList.stocks.length} active={expandedCategory === "stocks"} onClick={() => toggleCategory("stocks")} />
                                                    </div>
                                                    <div className="py-1">
                                                        {expandedCategory === "index" &&
                                                            filteredIndices.map((s) => (
                                                                <SymbolOption key={s} sym={s} active={s === activeSymbol} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                                                            ))}
                                                        {expandedCategory === "mcx" &&
                                                            filteredMcx.map((s) => (
                                                                <SymbolOption key={s} sym={s} active={s === activeSymbol} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                                                            ))}
                                                        {expandedCategory === "stocks" &&
                                                            filteredStocks.map((s) => (
                                                                <SymbolOption key={s} sym={s} active={s === activeSymbol} isFav={favorites.includes(s)} onPick={pickSymbol} onToggleFav={toggleFavorite} />
                                                            ))}
                                                    </div>
                                                </>
                                            )}
                                        </div>
                                    </>
                                )}
                            </div>
                        ) : (
                            <div className="flex flex-wrap items-center gap-1.5">
                                <div className="flex items-center gap-0.5 bg-surface-raised p-0.5 rounded-lg border border-line h-9 sm:h-8">
                                    {CRYPTO_COINS.map((c) => (
                                        <button
                                            key={c.symbol}
                                            type="button"
                                            onClick={() => {
                                                if (cryptoSymbol !== c.symbol) {
                                                    setCryptoSymbol(c.symbol);
                                                    setSelectedCryptoExpiry(null);
                                                    setLegs([]);
                                                }
                                            }}
                                            className={`px-2.5 h-full rounded-md font-bold text-xs transition cursor-pointer flex items-center gap-1 ${
                                                cryptoSymbol === c.symbol ? "bg-amber-500 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            <span className="font-mono">{c.icon}</span>
                                            <span>{c.symbol}</span>
                                        </button>
                                    ))}
                                </div>

                                <div className="flex items-center h-9 sm:h-8 rounded-lg border border-line bg-surface-raised px-2 gap-1">
                                    <span className="text-micro uppercase font-bold text-fg-subtle">Lev:</span>
                                    <ThemeSelect
                                        value={cryptoLeverage}
                                        onChange={(e) => setCryptoLeverage(Number(e.target.value))}
                                        className="text-xs font-bold text-amber-500 bg-transparent border-none px-1 py-0.5"
                                        aria-label="Crypto leverage"
                                    >
                                        {[100, 50, 20, 10, 5, 1].map((v) => (
                                            <option key={v} value={v}>{v}x</option>
                                        ))}
                                    </ThemeSelect>
                                </div>

                                <div className="flex items-center bg-surface-raised p-0.5 rounded-lg border border-line h-9 sm:h-8">
                                    {["USD", "INR"].map((cur) => (
                                        <button
                                            key={cur}
                                            type="button"
                                            onClick={() => setCurrency(cur)}
                                            className={`px-2 h-full rounded-md font-bold text-label transition cursor-pointer ${
                                                currency === cur ? "bg-emerald-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            {cur === "USD" ? "$ USD" : "₹ INR"}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Mobile quick LIVE + New Order on Row 1 */}
                    <div className="flex xl:hidden items-center gap-1.5 shrink-0">
                        {isLive && marketStatus?.isOpen ? (
                            <span className="flex items-center gap-1 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/50 px-2 text-micro font-extrabold text-emerald-700 dark:text-emerald-300">
                                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                                <span>LIVE</span>
                            </span>
                        ) : (
                            <span className="hidden sm:flex items-center gap-1 h-8 rounded-lg bg-surface-raised border border-line px-2 text-micro font-semibold text-fg-muted">
                                <span>◈</span>
                                <span>SNAPSHOT</span>
                            </span>
                        )}
                        <button
                            type="button"
                            onClick={() => openDirectOrder(effectiveAtmStrike, "CE", "buy", null)}
                            className="h-8 px-2.5 sm:px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs cursor-pointer transition flex items-center gap-1"
                        >
                            <FiZap size={12} />
                            <span>Order</span>
                        </button>
                    </div>
                </div>

                {/* Row 2 (Mobile) / Center+Right (Desktop): Expiries, Save/Saved/Clear, Desktop Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 w-full xl:w-auto xl:flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <SaveButton
                            itemLabel="strategy"
                            onSave={(tok, name) => saveStrategy(tok, { name, underlying: activeSymbol, legs })}
                            className="h-8 px-2.5 sm:px-3 text-xs bg-emerald-600 hover:bg-emerald-700 font-bold rounded-lg shadow-xs flex items-center gap-1.5 cursor-pointer"
                        />

                        <button
                            type="button"
                            onClick={() => setSavedOpen(true)}
                            className="flex items-center h-8 px-2.5 text-xs gap-1.5 bg-surface-raised text-fg hover:bg-surface-hover border border-line font-bold rounded-lg cursor-pointer transition"
                            aria-label="Saved strategies"
                        >
                            <FiFolder size={13} className="text-fg-muted" />
                            <span>Saved</span>
                        </button>

                        {legs.length > 0 && (
                            <button
                                type="button"
                                onClick={resetLegs}
                                className="flex items-center h-8 px-2.5 text-xs bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60 rounded-lg gap-1 font-bold cursor-pointer transition"
                                title="Reset basket legs"
                            >
                                <FiTrash2 size={12} />
                                <span>Clear ({legs.length})</span>
                            </button>
                        )}
                    </div>

                    {/* Right: Clock, Live Status, Quick Order (xl+), Fullscreen, Pro */}
                    <div className="flex flex-wrap items-center gap-2 ml-auto">
                        <div className="hidden md:flex items-center gap-1.5 h-8 rounded-lg border border-line bg-surface-raised px-2.5 text-xs font-semibold text-fg-muted">
                            <FiClock size={13} />
                            <span className="tabular-nums font-mono text-label">{formatClock(currentTime)}</span>
                        </div>

                        <div className="hidden xl:flex items-center gap-2">
                            {isLive && marketStatus?.isOpen ? (
                                <span className="flex items-center gap-1.5 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/50 px-2.5 text-label font-extrabold text-emerald-700 dark:text-emerald-300">
                                    <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                                    <span>LIVE</span>
                                </span>
                            ) : (
                                <span className="flex items-center gap-1 h-8 rounded-lg bg-surface-raised border border-line px-2.5 text-label font-semibold text-fg-muted">
                                    <span>◈</span>
                                    <span>SNAPSHOT</span>
                                </span>
                            )}

                            <button
                                type="button"
                                onClick={() => openDirectOrder(effectiveAtmStrike, "CE", "buy", null)}
                                className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs cursor-pointer transition flex items-center gap-1.5"
                            >
                                <FiZap size={12} />
                                <span>New Order</span>
                            </button>
                        </div>

                        <button
                            type="button"
                            onClick={toggleFullscreen}
                            className="hidden sm:flex items-center gap-1.5 h-8 rounded-lg border border-line bg-surface-raised px-2.5 text-xs font-semibold text-fg-muted hover:text-fg hover:bg-surface-hover transition cursor-pointer"
                            title={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
                            aria-label={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
                        >
                            {isFullscreen ? <FiMinimize size={13} className="text-emerald-500" /> : <FiMaximize size={13} />}
                        </button>

                        {!isPro && token ? (
                            <button
                                type="button"
                                onClick={() => setProModalOpen(true)}
                                className="h-8 px-2.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs shadow-xs cursor-pointer transition flex items-center gap-1"
                            >
                                <FiAward size={12} />
                                <span>Get Pro</span>
                            </button>
                        ) : isPro ? (
                            <span className="h-8 px-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-bold text-xs flex items-center gap-1">
                                <FiStar size={12} className="fill-current" />
                                <span>Pro</span>
                            </span>
                        ) : null}
                    </div>
                </div>
            </header>

            {/* When logged in show live 5-card Portfolio Strip; when logged out show ONE clean Quick Start card */}
            {token ? (
                <PortfolioSummaryStrip
                    summary={portfolioSummary}
                    isLoggedIn={true}
                    onOpenRefill={() => setRefillModalOpen(true)}
                    onOpenLedger={() => {
                        setTab("ledger");
                        setMobileSection("history");
                    }}
                />
            ) : (
                <section className="mb-3 rounded-xl border border-line bg-surface p-3.5 sm:p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-sm sm:text-base font-bold text-fg">
                                Practice Trading — Risk Free
                            </h2>
                            <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] font-bold text-up">
                                ₹1,00,000 Free Trial Cash
                            </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-muted">
                            <span><strong className="text-fg">1.</strong> Tap any strike LTP</span>
                            <span><strong className="text-fg">2.</strong> Buy or Sell instantly</span>
                            <span><strong className="text-fg">3.</strong> Track live P&amp;L &amp; SL/Target</span>
                        </div>
                    </div>
                    <Link
                        to="/login"
                        className="shrink-0 self-start md:self-center inline-flex items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs sm:text-sm font-bold text-white transition whitespace-nowrap shadow-xs"
                    >
                        Log In to Start Trading
                    </Link>
                </section>
            )}

            {/* Feedback Banner */}
            {feedback && (
                <div
                    role="status"
                    className={`mb-3 p-3 rounded-xl border text-xs flex items-center justify-between shadow-xs ${
                        feedback.type === "success"
                            ? "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                            : "bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200"
                    }`}
                >
                    <div className="flex items-center gap-2">
                        {feedback.type === "success" ? <FiCheckCircle size={15} className="text-up shrink-0" /> : <FiAlertCircle size={15} className="text-down shrink-0" />}
                        <span className="font-semibold">{feedback.text}</span>
                    </div>
                    <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer p-1 text-fg-muted hover:text-fg" aria-label="Dismiss notification">
                        <FiX size={14} />
                    </button>
                </div>
            )}

            {/* Auth / Trial Status Banner (logged-in only; logged-out uses the Quick Start card above) */}
            {!token ? null : !isPro && wallet?.accessAllowed === false ? (
                <div className="mb-3 p-3.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <FiAlertCircle size={20} className="text-down shrink-0" />
                        <div>
                            <div className="text-xs sm:text-sm font-bold text-down">2-Day Free Trial Expired</div>
                            <p className="text-label text-fg-muted mt-0.5">
                                Upgrade to Bazaar Sync Pro for ₹5,00,000 virtual capital and unlimited paper trading.
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => setProModalOpen(true)}
                        className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-extrabold text-xs transition cursor-pointer shrink-0"
                    >
                        Upgrade to Pro (₹499/mo)
                    </button>
                </div>
            ) : !isPro ? (
                <div className="mb-3 p-3 rounded-xl border border-emerald-200 dark:border-emerald-800/50 bg-emerald-50/50 dark:bg-emerald-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                        <FiShield size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <div className="text-xs">
                            <span className="font-bold text-fg">Free Trial Active</span>
                            {wallet?.trialExpiresAt && (
                                <span className="ml-2 text-label text-fg-muted font-mono">
                                    ({Math.max(1, Math.ceil((new Date(wallet.trialExpiresAt).getTime() - Date.now()) / 3600000))}h left)
                                </span>
                            )}
                            <span className="mx-2 text-fg-subtle">·</span>
                            <span className="text-fg-muted">Every closed trade settles directly into your wallet.</span>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => setProModalOpen(true)}
                        className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-bold text-label transition cursor-pointer self-start sm:self-center shrink-0"
                    >
                        Get Pro (₹5L Capital)
                    </button>
                </div>
            ) : null}

            {/* Mobile Section Context Indicator (< xl, synced with Dhan-style bottom nav) */}
            <div className="xl:hidden mb-2 flex items-center justify-between gap-2 px-1 text-label text-fg-muted">
                <span className="font-bold text-fg">
                    {mobileSection === "chain" && `${activeSymbol} Option Chain`}
                    {mobileSection === "strategy" && "Strategy Payoff & Basket"}
                    {mobileSection === "open_trades" && "Live Open Positions"}
                    {mobileSection === "history" && "Orders, History & Wallet"}
                </span>
                <span className="font-mono text-micro">
                    {mobileSection === "chain" && `${displayChainRows.length} strikes · Tap LTP to trade`}
                    {mobileSection === "strategy" && `${legs.length} ${legs.length === 1 ? "leg" : "legs"} staged`}
                    {mobileSection === "open_trades" && `${enrichedOpenPositions.length} open`}
                    {mobileSection === "history" && `${pendingOrderCount} pending · ${closedPositions.length} closed`}
                </span>
            </div>

            {/* MAIN 2-COLUMN WORKSPACE */}
            <div className="flex flex-col xl:flex-row gap-3 items-start">
                {/* LEFT: LIVE OPTION CHAIN */}
                <div className={`w-full min-w-0 xl:w-[490px] 2xl:w-[530px] shrink-0 ${mobileSection === "chain" ? "flex" : "hidden xl:flex"} flex-col`}>
                    <PaperOptionChain
                        activeSymbol={activeSymbol}
                        isCrypto={isCrypto}
                        chainData={chainData}
                        chainError={chainError}
                        displayChainRows={displayChainRows}
                        spotPrice={spotPrice}
                        effectiveAtmStrike={effectiveAtmStrike}
                        strikeGap={strikeGap}
                        lotSize={lotSize}
                        maxCeOi={maxCeOi}
                        maxPeOi={maxPeOi}
                        columns={columns}
                        toggleColumn={toggleColumn}
                        atmBasis={atmBasis}
                        setAtmBasis={setAtmBasis}
                        showAtmDistance={showAtmDistance}
                        setShowAtmDistance={setShowAtmDistance}
                        resetChainSettings={resetChainSettings}
                        enabledColumnCount={Object.values(columns).filter(Boolean).length}
                        totalColumnCount={Object.keys(columns).length}
                        strikeAsc={strikeAsc}
                        setStrikeAsc={setStrikeAsc}
                        changeExpiry={changeExpiry}
                        formatChainPrice={formatChainPrice}
                        legsAt={legsAt}
                        netPositionAt={netPositionAt}
                        addLeg={addLeg}
                        updateLeg={updateLeg}
                        updateQty={updateQty}
                        removeLeg={removeLeg}
                        openDirectOrder={openDirectOrder}
                        openPositions={enrichedOpenPositions}
                        onCloseRealPosition={handleClosePosition}
                        closingPositionId={closingId}
                        setChartModal={setChartModal}
                        staleOpts={staleOpts}
                        contractStaleness={contractStaleness}
                        chainScrollRef={chainScrollRef}
                        atmRowRef={atmRowRef}
                        scrollToAtm={scrollToAtm}
                        hasBasketLegs={legs.length > 0}
                        futuresList={futuresList}
                        onAddFutureLeg={addFutureLeg}
                        basketLegs={legs}
                    />
                </div>

                {/* RIGHT: STRATEGY PAYOFF & LIVE TRADING TERMINAL */}
                <div className={`flex-1 min-w-0 w-full ${mobileSection !== "chain" ? "flex" : "hidden xl:flex"} flex-col space-y-3`}>
                    {/* Top Payoff & Chart Workbench (visible on Desktop OR mobile 'strategy' section) */}
                    <div className={`${mobileSection === "strategy" ? "flex" : "hidden xl:flex"} flex-col rounded-xl border border-line bg-surface shadow-xs overflow-hidden`}>
                        <div className="flex items-center justify-between gap-1.5 sm:gap-2 border-b border-line bg-surface-muted px-2 sm:px-3 py-1.5">
                            <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-1.5 overflow-x-auto scrollbar-none">
                                {[
                                    ["payoff", legs.length > 0 ? "Payoff Diagram" : "Ready-Made Strategies", legs.length > 0 ? "Payoff" : "Presets"],
                                    ["strategy", "Strategy Chart", "Strategy"],
                                    ["nifty", `${activeSymbol} Chart`, activeSymbol],
                                    ["combined", "Combined", "Combined"],
                                ].map(([key, fullLabel, shortLabel]) => (
                                    <button
                                        key={key}
                                        type="button"
                                        onClick={() => setChartTab(key)}
                                        className={`shrink-0 rounded-lg px-2 sm:px-3 py-1.5 text-label sm:text-xs font-bold transition cursor-pointer flex items-center gap-1 sm:gap-1.5 ${
                                            chartTab === key
                                                ? "bg-emerald-600 text-white shadow-xs"
                                                : "text-fg-muted hover:text-fg hover:bg-surface-hover"
                                        }`}
                                    >
                                        {key === "payoff" && legs.length === 0 && <FiZap size={11} />}
                                        <span className="sm:hidden">{shortLabel}</span>
                                        <span className="hidden sm:inline">{fullLabel}</span>
                                    </button>
                                ))}
                            </div>
                            {chartTab === "payoff" && legs.length > 0 && (
                                <label className="flex shrink-0 cursor-pointer items-center gap-1 sm:gap-1.5 rounded-full border border-line bg-surface px-2 sm:px-2.5 py-1 text-label font-semibold text-fg-muted">
                                    <span>What-If</span>
                                    <input
                                        type="checkbox"
                                        checked={payoffSettingsOpen}
                                        onChange={() => setPayoffSettingsOpen((v) => !v)}
                                        className="accent-emerald-600 cursor-pointer"
                                    />
                                </label>
                            )}
                        </div>

                        {chartTab === "payoff" && legs.length > 0 && payoffSettingsOpen && (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-b border-line bg-surface-muted px-4 py-3 text-label">
                                <div>
                                    <div className="mb-1 flex justify-between font-semibold text-fg-muted">
                                        <span>Spot Shift</span>
                                        <span className="font-mono text-fg font-bold">
                                            {whatIfResult ? formatChainPrice(whatIfResult.simSpot) : "—"} ({whatIfSpotPct > 0 ? "+" : ""}{whatIfSpotPct}%)
                                        </span>
                                    </div>
                                    <input type="range" min={-10} max={10} step={0.5} value={whatIfSpotPct} onChange={(e) => setWhatIfSpotPct(Number(e.target.value))} className="w-full accent-emerald-600" />
                                </div>
                                <div>
                                    <div className="mb-1 flex justify-between font-semibold text-fg-muted">
                                        <span>Days Forward</span>
                                        <span className="font-mono text-fg font-bold">+{whatIfDaysForward}d</span>
                                    </div>
                                    <input type="range" min={0} max={daysUntilExpiry(chainData?.selectedExpiry) || 30} step={1} value={whatIfDaysForward} onChange={(e) => setWhatIfDaysForward(Number(e.target.value))} className="w-full accent-emerald-600" />
                                </div>
                                <div>
                                    <div className="mb-1 flex justify-between font-semibold text-fg-muted">
                                        <span>IV Shift</span>
                                        <span className="font-mono text-fg font-bold">{whatIfIvShift > 0 ? "+" : ""}{whatIfIvShift}%</span>
                                    </div>
                                    <input type="range" min={-20} max={20} step={1} value={whatIfIvShift} onChange={(e) => setWhatIfIvShift(Number(e.target.value))} className="w-full accent-emerald-600" />
                                </div>
                                <div className="sm:col-span-3 flex items-center justify-between rounded-lg border border-line bg-surface px-3 py-2">
                                    <span className="font-semibold text-fg-muted">Simulated P&amp;L</span>
                                    <span className={`text-sm font-black font-mono tabular-nums ${whatIfResult && whatIfResult.pnl >= 0 ? "text-up" : "text-down"}`}>
                                        {whatIfResult ? formatChainPrice(whatIfResult.pnl) : "—"}
                                    </span>
                                </div>
                            </div>
                        )}

                        {chartTab === "payoff" ? (
                            legs.length === 0 ? (
                                showPresetsInEmpty ? (
                                    <div className="p-3 space-y-2">
                                        <div className="flex items-center justify-between px-1">
                                            <button
                                                type="button"
                                                onClick={() => setShowPresetsInEmpty(false)}
                                                className="text-xs font-semibold text-fg-muted hover:text-fg cursor-pointer"
                                            >
                                                ← Back to Quick Trade
                                            </button>
                                        </div>
                                        <PresetStrategies data={chainData} onApply={applyPreset} fetchExpiryRows={fetchExpiryRows} bare />
                                    </div>
                                ) : (
                                    <div className="p-6 sm:p-8 text-center space-y-3">
                                        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/10 text-up border border-emerald-500/25">
                                            <FiTrendingUp size={22} />
                                        </div>
                                        <div className="space-y-1">
                                            <h3 className="text-sm sm:text-base font-bold text-fg">Ready to Place a Paper Trade</h3>
                                            <p className="text-xs sm:text-sm text-fg-muted max-w-md mx-auto leading-relaxed">
                                                Tap any <strong className="text-fg">Call / Put LTP</strong> on the left Option Chain to build a strategy and preview its payoff chart before trading.
                                            </p>
                                        </div>
                                        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                                            <button
                                                type="button"
                                                onClick={() => openDirectOrder(effectiveAtmStrike, "CE", "buy", null)}
                                                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs sm:text-sm font-bold text-white transition cursor-pointer shadow-xs"
                                            >
                                                <FiZap size={13} />
                                                <span>Place Quick Order</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setShowPresetsInEmpty(true)}
                                                className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface-raised hover:bg-surface-hover px-4 py-2 text-xs sm:text-sm font-bold text-fg transition cursor-pointer"
                                            >
                                                <FiTarget size={13} />
                                                <span>Ready-Made Strategies</span>
                                            </button>
                                        </div>
                                    </div>
                                )
                            ) : (
                                <div className="flex flex-col md:flex-row divide-y md:divide-y-0 md:divide-x divide-line bg-surface">
                                    <div className="w-full md:w-[235px] shrink-0 p-3 md:p-3.5 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-1 gap-2 md:gap-0 md:space-y-3 text-xs">
                                        <div className="rounded-lg bg-surface-muted md:bg-transparent p-2.5 md:p-0 md:pb-2.5 border border-line md:border-0 md:border-b">
                                            <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle mb-0.5 md:mb-1">Basket Live P&amp;L</div>
                                            <div className={`text-sm md:text-base font-black font-mono tabular-nums ${totalLivePnl == null || totalLivePnl >= 0 ? "text-up" : "text-down"}`}>
                                                {totalLivePnl == null ? "0" : `${totalLivePnl >= 0 ? "+" : ""}${formatChainPrice(totalLivePnl)}`}
                                            </div>
                                        </div>
                                        <div className="rounded-lg bg-surface-muted md:bg-transparent p-2.5 md:p-0 md:pb-2.5 border border-line md:border-0 md:border-b">
                                            <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle mb-0.5">Est. Margin</div>
                                            <div className="text-sm font-bold text-up font-mono tabular-nums">
                                                {payoffData.estMargin > 0 ? formatChainPrice(payoffData.estMargin) : payoffData.fundsRequired > 0 ? formatChainPrice(payoffData.fundsRequired) : "—"}
                                            </div>
                                        </div>
                                        <div className="col-span-2 sm:col-span-1 rounded-lg bg-surface-muted md:bg-transparent p-2.5 md:p-0 md:pb-2.5 border border-line md:border-0 md:border-b flex items-start justify-between gap-2">
                                            <div>
                                                <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle mb-0.5">POP</div>
                                                <div className="text-sm font-bold text-fg font-mono tabular-nums">
                                                    {payoffData.pop != null ? `${payoffData.pop.toFixed(0)}%` : "—"}
                                                </div>
                                            </div>
                                            <div className="text-right">
                                                <button
                                                    type="button"
                                                    onClick={() => setRewardRiskOrder((v) => !v)}
                                                    className="text-micro font-bold text-fg-subtle hover:text-fg cursor-pointer mb-0.5"
                                                >
                                                    {rewardRiskOrder ? "Reward : Risk ⇅" : "Risk : Reward ⇅"}
                                                </button>
                                                <div className="text-sm font-bold text-fg font-mono tabular-nums">
                                                    {formatRiskReward(payoffData.maxProfit, payoffData.maxLoss, rewardRiskOrder)}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="rounded-lg bg-surface-muted md:bg-transparent p-2.5 md:p-0 md:pb-2.5 border border-line md:border-0 md:border-b">
                                            <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle mb-0.5">Max Profit</div>
                                            <div className="text-sm font-bold text-up font-mono tabular-nums">
                                                {payoffData.maxProfit == null ? "—" : typeof payoffData.maxProfit === "number" ? `+${formatChainPrice(payoffData.maxProfit)}` : payoffData.maxProfit}
                                            </div>
                                        </div>
                                        <div className="rounded-lg bg-surface-muted md:bg-transparent p-2.5 md:p-0 md:pb-2.5 border border-line md:border-0 md:border-b">
                                            <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle mb-0.5">Max Loss</div>
                                            <div className="text-sm font-bold text-down font-mono tabular-nums">
                                                {payoffData.maxLoss == null ? "—" : typeof payoffData.maxLoss === "number" ? formatChainPrice(payoffData.maxLoss) : payoffData.maxLoss}
                                            </div>
                                        </div>
                                        <div className="col-span-2 sm:col-span-1 rounded-lg bg-surface-muted md:bg-transparent p-2.5 md:p-0 border border-line md:border-0">
                                            <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle mb-0.5">Breakevens</div>
                                            <div className="text-label font-bold font-mono text-fg">
                                                {payoffData.breakevens?.length ? payoffData.breakevens.map((b) => (isCrypto ? b.toFixed(1) : Math.round(b).toLocaleString("en-IN"))).join(" – ") : "None"}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="flex-1 min-w-0 p-2 sm:p-3 flex flex-col justify-center">
                                        <PayoffChart
                                            curve={payoffData.curve}
                                            spotPrice={spotPrice}
                                            breakevens={payoffData.breakevens}
                                            expectedMove={payoffData.expectedMove}
                                            oiData={chainData?.rows || []}
                                            yearsRemaining={payoffData.yearsRemaining}
                                            height={320}
                                        />
                                    </div>
                                </div>
                            )
                        ) : (
                            <div className="p-3">
                                <StrategyTradingViewChart symbol={activeSymbol} mode={chartTab} legs={legs} />
                            </div>
                        )}
                    </div>

                    {/* BOTTOM TRADING TERMINAL TABS */}
                    <div className="rounded-xl border border-line bg-surface shadow-xs overflow-hidden">
                        <div role="tablist" aria-label="Paper trading terminal sections" className="relative flex items-center justify-between gap-1 border-b border-line bg-surface-muted px-3 pt-1.5">
                            <div className="flex items-center gap-1 overflow-x-auto scrollbar-none">
                                {[
                                    { id: "open_trades", label: "Positions", count: enrichedOpenPositions.length, badgeCls: "bg-emerald-600 text-white" },
                                    { id: "positions", label: "Basket", count: legs.length || null, badgeCls: "bg-surface-raised text-fg" },
                                    { id: "orders", label: "Orders", count: pendingOrderCount || (orders.length || null), badgeCls: pendingOrderCount > 0 ? "bg-amber-500 text-white" : "bg-surface-raised text-fg-muted" },
                                    { id: "history", label: "History", count: closedPositions.length || null, badgeCls: "bg-surface-raised text-fg-muted" },
                                ].map((t) => {
                                    const isActive = tab === t.id;
                                    return (
                                        <button
                                            key={t.id}
                                            type="button"
                                            role="tab"
                                            aria-selected={isActive}
                                            onClick={() => {
                                                setTab(t.id);
                                                setMoreTabsOpen(false);
                                                if (t.id === "orders") loadOrders();
                                            }}
                                            className={`shrink-0 flex items-center gap-1.5 px-3 py-2 text-xs font-bold border-b-2 transition cursor-pointer whitespace-nowrap ${
                                                isActive
                                                    ? "border-emerald-600 text-emerald-600 dark:border-emerald-400 dark:text-emerald-400"
                                                    : "border-transparent text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            <span>{t.label}</span>
                                            {t.count != null && t.count > 0 && (
                                                <span className={`rounded-full px-1.5 py-0.2 text-micro font-mono font-bold ${t.badgeCls}`}>
                                                    {t.count}
                                                </span>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>

                            {/* Clean "More" menu for advanced tabs */}
                            <div className="relative shrink-0 pb-1">
                                <button
                                    type="button"
                                    onClick={() => setMoreTabsOpen((v) => !v)}
                                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
                                        ["greeks", "presets", "ledger", "leaderboard"].includes(tab)
                                            ? "border-emerald-500/50 bg-emerald-500/10 text-up"
                                            : "border-line bg-surface text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    <span>
                                        {tab === "greeks"
                                            ? "Greeks"
                                            : tab === "presets"
                                              ? "Strategies"
                                              : tab === "ledger"
                                                ? "Wallet Ledger"
                                                : tab === "leaderboard"
                                                  ? "Leaderboard"
                                                  : "More"}
                                    </span>
                                    <span className="text-micro">▾</span>
                                </button>
                                {moreTabsOpen && (
                                    <>
                                        <div className="fixed inset-0 z-30" onClick={() => setMoreTabsOpen(false)} />
                                        <div className="absolute right-0 top-full z-40 mt-1 w-44 rounded-xl border border-line bg-surface py-1 shadow-xl text-xs">
                                            {[
                                                { id: "ledger", label: "Wallet Ledger", icon: FiBookOpen },
                                                { id: "greeks", label: "Portfolio Greeks", icon: FiActivity },
                                                { id: "presets", label: "Ready-Made Strategies", icon: FiZap },
                                                { id: "leaderboard", label: "Leaderboard", icon: FiAward },
                                            ].map((m) => (
                                                <button
                                                    key={m.id}
                                                    type="button"
                                                    onClick={() => {
                                                        setTab(m.id);
                                                        setMoreTabsOpen(false);
                                                    }}
                                                    className={`w-full flex items-center gap-2 px-3 py-2 text-left font-semibold transition cursor-pointer ${
                                                        tab === m.id
                                                            ? "bg-emerald-500/10 text-up"
                                                            : "text-fg hover:bg-surface-hover"
                                                    }`}
                                                >
                                                    <m.icon size={13} />
                                                    <span>{m.label}</span>
                                                </button>
                                            ))}
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>

                        {/* TAB 1: OPEN POSITIONS */}
                        {tab === "open_trades" && (
                            <OpenPositionsPanel
                                openPositions={enrichedOpenPositions}
                                spotPrice={spotPrice}
                                closingId={closingId}
                                closingAll={closingAll}
                                onAnalyzePosition={(pos) => {
                                    const posIsCrypto = pos.market === "crypto";
                                    const rawInr = Number(pos.current_price || pos.entry_price || 0);
                                    const prem = posIsCrypto && usdtInrRate > 0 ? Math.round((rawInr / usdtInrRate) * 100) / 100 : rawInr;
                                    if (posIsCrypto && marketMode !== "crypto") { setMarketMode("crypto"); syncMarketParam("crypto"); }
                                    if (!posIsCrypto && marketMode !== "indian") { setMarketMode("indian"); syncMarketParam("indian"); }
                                    setLegs([{
                                        id: ++legIdCounter,
                                        strike: Number(pos.strike),
                                        type: pos.option_type || pos.opt_right,
                                        action: pos.side === "long" ? "buy" : "sell",
                                        qty: Number(pos.lots || 1),
                                        lotSize: Number(pos.lot_size || lotSize),
                                        premium: prem,
                                        expiry: pos.expiry || chainData?.selectedExpiry,
                                        active: true,
                                    }]);
                                    setChartTab("payoff");
                                    setMobileSection("strategy");
                                }}
                                onAnalyzeAll={() => {
                                    if (!enrichedOpenPositions.length) return;
                                    setLegs(enrichedOpenPositions.map((pos) => {
                                        const posIsCrypto = pos.market === "crypto";
                                        const rawInr = Number(pos.current_price || pos.entry_price || 0);
                                        const prem = posIsCrypto && usdtInrRate > 0 ? Math.round((rawInr / usdtInrRate) * 100) / 100 : rawInr;
                                        return {
                                            id: ++legIdCounter,
                                            strike: Number(pos.strike),
                                            type: pos.option_type || pos.opt_right,
                                            action: pos.side === "long" ? "buy" : "sell",
                                            qty: Number(pos.lots || 1),
                                            lotSize: Number(pos.lot_size || lotSize),
                                            premium: prem,
                                            expiry: pos.expiry || chainData?.selectedExpiry,
                                            active: true,
                                        };
                                    }));
                                    setChartTab("payoff");
                                    setMobileSection("strategy");
                                }}
                                onOpenSlModal={openPositionSl}
                                onClosePosition={handleClosePosition}
                                onCloseAll={handleCloseAllPositions}
                                onOpenDirectOrder={() => openDirectOrder(effectiveAtmStrike, "CE", "buy", null)}
                            />
                        )}

                        {/* TAB 2: DRAFT BASKET */}
                        {tab === "positions" && (
                            <>
                                {!legs.length ? (
                                    <div className="p-8 text-center text-xs text-fg-muted space-y-3">
                                        <div className="flex justify-center text-3xl text-fg-subtle"><FiFolder /></div>
                                        <div className="font-bold text-fg text-sm">Strategy Basket Empty</div>
                                        <p className="max-w-sm mx-auto">
                                            Tap strikes in the Option Chain to stage legs, analyze payoff curves, and execute as one paper trade.
                                        </p>
                                    </div>
                                ) : (
                                    <>
                                        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line bg-surface-muted px-4 py-2 text-xs">
                                            <div className="flex items-center gap-3 flex-wrap">
                                                <input
                                                    type="checkbox"
                                                    checked={allLegsActive}
                                                    onChange={toggleSelectAllLegs}
                                                    className="accent-emerald-600 w-4 h-4 rounded cursor-pointer"
                                                    aria-label="Select all legs"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => setLegsTopFirst((v) => !v)}
                                                    className="rounded-full px-2.5 py-0.5 text-label font-bold text-white bg-emerald-600 cursor-pointer"
                                                >
                                                    {legsTopFirst ? "Top First" : "Bottom First"}
                                                </button>
                                                <div className="flex items-center gap-1.5 text-fg-muted">
                                                    <span className="font-medium text-label">Lots:</span>
                                                    {commonLots ? (
                                                        <LotsInput value={commonLots} onChange={setAllLots} title="Lots for every leg" />
                                                    ) : (
                                                        <div className="flex items-center rounded-lg border border-line bg-surface overflow-hidden">
                                                            <button type="button" onClick={() => bulkAdjustLots(-1)} className="px-2 py-0.5 hover:bg-surface-hover font-bold cursor-pointer">−</button>
                                                            <span className="px-1.5 text-label font-bold">mixed</span>
                                                            <button type="button" onClick={() => bulkAdjustLots(1)} className="px-2 py-0.5 hover:bg-surface-hover font-bold cursor-pointer">+</button>
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="text-label font-semibold text-fg-muted">
                                                    Total Qty: <strong className="text-fg font-mono">{Number((totalLots * lotSize).toFixed(4))}</strong>
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-1.5 text-xs">
                                                <FiTarget size={13} className="text-fg-muted" />
                                                <span className="font-semibold text-fg-muted">Basket P&amp;L:</span>
                                                <span className={`font-bold font-mono tabular-nums ${totalLivePnl == null || totalLivePnl >= 0 ? "text-up" : "text-down"}`}>
                                                    {totalLivePnl == null ? "0" : `${totalLivePnl >= 0 ? "+" : ""}${formatChainPrice(totalLivePnl)}`}
                                                </span>
                                            </div>
                                        </div>

                                        {/* Mobile Dhan-style Strategy Basket Leg Cards (< md) */}
                                        <div className="block md:hidden divide-y divide-line">
                                            {orderedLegs.map((leg) => {
                                                const isFut = leg.type === "FUT";
                                                const row = isFut ? null : rowByStrike.get(Number(leg.strike));
                                                const currentLtp = isFut
                                                    ? (futureLegLtp(leg) ?? leg.premium)
                                                    : (row ? (leg.type === "CE" ? row.ce?.ltp : row.pe?.ltp) : leg.premium);
                                                const expOpts = isFut && futuresList.length > 0
                                                    ? futuresList.map((f) => f.expiry)
                                                    : (chainData?.expiries || [leg.expiry]);
                                                const livePnl = legLivePnl(leg);
                                                const included = leg.active !== false;

                                                return (
                                                    <div key={leg.id} className={`p-3 space-y-2.5 ${included ? "" : "opacity-55"}`}>
                                                        <div className="flex items-center justify-between gap-2">
                                                            <div className="flex items-center gap-2 min-w-0">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={included}
                                                                    onChange={() => toggleLegActive(leg.id)}
                                                                    className="accent-emerald-600 w-4 h-4 cursor-pointer shrink-0"
                                                                    aria-label={`Include ${leg.strike} ${leg.type} in payoff`}
                                                                />
                                                                <button
                                                                    type="button"
                                                                    onClick={() => toggleLegSide(leg.id)}
                                                                    className={`min-h-[30px] px-2.5 rounded-lg font-extrabold text-micro text-white cursor-pointer shrink-0 ${leg.action === "buy" ? "bg-emerald-600" : "bg-rose-600"}`}
                                                                    title="Flip Buy/Sell"
                                                                >
                                                                    {leg.action === "buy" ? "BUY" : "SELL"}
                                                                </button>
                                                                {isFut ? (
                                                                    <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 font-bold text-micro shrink-0">
                                                                        {activeSymbol} FUT
                                                                    </span>
                                                                ) : (
                                                                    <>
                                                                        <div className="inline-flex items-center gap-1 rounded-lg border border-line px-1 py-0.5 bg-surface-muted font-bold font-mono tabular-nums text-xs">
                                                                            <button type="button" onClick={() => rollLegStrike(leg.id, -1)} className="px-1.5 py-0.5 text-fg-muted hover:text-fg font-bold cursor-pointer" aria-label="Decrease strike">−</button>
                                                                            <span>{leg.strike}</span>
                                                                            <button type="button" onClick={() => rollLegStrike(leg.id, 1)} className="px-1.5 py-0.5 text-fg-muted hover:text-fg font-bold cursor-pointer" aria-label="Increase strike">+</button>
                                                                        </div>
                                                                        <span className={`px-2 py-0.5 rounded font-bold text-micro shrink-0 ${leg.type === "CE" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"}`}>
                                                                            {leg.type}
                                                                        </span>
                                                                    </>
                                                                )}
                                                            </div>
                                                            <div className="flex items-center gap-1 shrink-0">
                                                                <button type="button" onClick={() => resetLegEntryToLtp(leg.id)} className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-line bg-surface-raised text-fg-muted hover:text-fg cursor-pointer" title="Reset entry to LTP" aria-label="Reset entry to LTP">
                                                                    <FiRefreshCw size={12} />
                                                                </button>
                                                                <button type="button" onClick={() => removeLeg(leg.id)} className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-down cursor-pointer" title="Remove leg" aria-label="Remove leg">
                                                                    <FiTrash2 size={12} />
                                                                </button>
                                                            </div>
                                                        </div>

                                                        <div className="grid grid-cols-3 gap-2 p-2 rounded-lg bg-surface-muted border border-line text-label font-mono tabular-nums">
                                                            <div>
                                                                <span className="text-fg-subtle block text-micro font-sans font-bold uppercase">Entry</span>
                                                                <span className="font-semibold text-fg">{formatChainPrice(leg.premium)}</span>
                                                            </div>
                                                            <div>
                                                                <span className="text-fg-subtle block text-micro font-sans font-bold uppercase">Live LTP</span>
                                                                <span className="font-bold text-fg">{formatChainPrice(currentLtp)}</span>
                                                            </div>
                                                            <div className="text-right">
                                                                <span className="text-fg-subtle block text-micro font-sans font-bold uppercase">P&amp;L</span>
                                                                <span className={`font-bold ${livePnl == null || livePnl >= 0 ? "text-up" : "text-down"}`}>
                                                                    {livePnl == null ? "—" : `${livePnl >= 0 ? "+" : ""}${formatChainPrice(livePnl)}`}
                                                                </span>
                                                            </div>
                                                        </div>

                                                        <div className="flex items-center justify-between gap-2 flex-wrap">
                                                            <div className="flex items-center gap-2">
                                                                <LotsInput value={leg.qty} onChange={(n) => updateQty(leg.id, n)} onDecrementAtMin={() => removeLeg(leg.id)} />
                                                                <ThemeSelect
                                                                    value={leg.expiry || chainData?.selectedExpiry || ""}
                                                                    onChange={(e) => rollLegExpiry(leg.id, e.target.value)}
                                                                    aria-label="Leg expiry"
                                                                    className="h-7 rounded-lg border border-line bg-surface-raised px-2 text-xs font-semibold text-fg"
                                                                >
                                                                    {expOpts.map((exp) => (
                                                                        <option key={exp} value={exp}>{formatExpiryShort(exp)}</option>
                                                                    ))}
                                                                </ThemeSelect>
                                                            </div>
                                                            <button
                                                                type="button"
                                                                onClick={() => openSlTgModal(leg)}
                                                                className={`min-h-[32px] px-2.5 py-1 rounded-lg border border-line bg-surface-raised hover:bg-surface-hover cursor-pointer text-label font-semibold ${leg.slPercent != null || leg.tgPercent != null ? "text-up font-bold" : "text-fg-muted"}`}
                                                            >
                                                                {leg.slPercent != null || leg.tgPercent != null ? `SL ${leg.slPercent ?? "—"}% / TG ${leg.tgPercent ?? "—"}%` : "+ SL / TG %"}
                                                            </button>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>

                                        {/* Desktop Strategy Basket Table (>= md) */}
                                        <div className="hidden md:block w-full overflow-x-auto">
                                            <table className="w-full min-w-[680px] border-collapse text-xs">
                                                <thead>
                                                    <tr className="text-fg-subtle bg-surface-muted border-b border-line whitespace-nowrap text-micro font-bold uppercase">
                                                        <th className="px-2 py-2.5 w-8"></th>
                                                        <th className="px-3 py-2.5 text-left">Side</th>
                                                        <th className="px-3 py-2.5 text-center">Lots</th>
                                                        <th className="px-3 py-2.5 text-left">Expiry</th>
                                                        <th className="px-3 py-2.5 text-center">Strike</th>
                                                        <th className="px-3 py-2.5 text-center">Type</th>
                                                        <th className="px-3 py-2.5 text-right">Entry</th>
                                                        <th className="px-3 py-2.5 text-right">LTP</th>
                                                        <th className="px-3 py-2.5 text-right">P&amp;L</th>
                                                        <th className="px-3 py-2.5 text-center">SL/TG %</th>
                                                        <th className="px-3 py-2.5 text-center">Actions</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-line whitespace-nowrap">
                                                    {orderedLegs.map((leg) => {
                                                        const isFut = leg.type === "FUT";
                                                        const row = isFut ? null : rowByStrike.get(Number(leg.strike));
                                                        const currentLtp = isFut
                                                            ? (futureLegLtp(leg) ?? leg.premium)
                                                            : (row ? (leg.type === "CE" ? row.ce?.ltp : row.pe?.ltp) : leg.premium);
                                                        const expOpts = isFut && futuresList.length > 0
                                                            ? futuresList.map((f) => f.expiry)
                                                            : (chainData?.expiries || [leg.expiry]);
                                                        const livePnl = legLivePnl(leg);
                                                        const included = leg.active !== false;

                                                        return (
                                                            <tr key={leg.id} className={`hover:bg-surface-hover transition-colors ${included ? "" : "opacity-50"}`}>
                                                                <td className="px-2 py-2 text-center">
                                                                    <input type="checkbox" checked={included} onChange={() => toggleLegActive(leg.id)} className="accent-emerald-600 cursor-pointer" />
                                                                </td>
                                                                <td className="px-3 py-2">
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => toggleLegSide(leg.id)}
                                                                        className={`w-6 h-6 rounded-md font-extrabold text-micro text-white cursor-pointer ${leg.action === "buy" ? "bg-emerald-600" : "bg-rose-600"}`}
                                                                        title="Flip Buy/Sell"
                                                                    >
                                                                        {leg.action === "buy" ? "B" : "S"}
                                                                    </button>
                                                                </td>
                                                                <td className="px-3 py-2 text-center">
                                                                    <LotsInput value={leg.qty} onChange={(n) => updateQty(leg.id, n)} onDecrementAtMin={() => removeLeg(leg.id)} />
                                                                </td>
                                                                <td className="px-3 py-2">
                                                                    <ThemeSelect
                                                                        value={leg.expiry || chainData?.selectedExpiry || ""}
                                                                        onChange={(e) => rollLegExpiry(leg.id, e.target.value)}
                                                                        aria-label="Leg expiry"
                                                                        className="rounded-lg border border-line bg-surface-raised px-2 py-0.5 text-xs font-semibold text-fg"
                                                                    >
                                                                        {expOpts.map((exp) => (
                                                                            <option key={exp} value={exp}>{formatExpiryShort(exp)}</option>
                                                                        ))}
                                                                    </ThemeSelect>
                                                                </td>
                                                                <td className="px-3 py-2 text-center font-bold font-mono tabular-nums">
                                                                    {isFut ? (
                                                                        <span className="text-fg-subtle">—</span>
                                                                    ) : (
                                                                        <div className="inline-flex items-center gap-1 rounded-lg border border-line px-1 py-0.5 bg-surface-muted">
                                                                            <button type="button" onClick={() => rollLegStrike(leg.id, -1)} className="px-1 text-fg-muted hover:text-fg font-bold cursor-pointer">−</button>
                                                                            <span>{leg.strike}</span>
                                                                            <button type="button" onClick={() => rollLegStrike(leg.id, 1)} className="px-1 text-fg-muted hover:text-fg font-bold cursor-pointer">+</button>
                                                                        </div>
                                                                    )}
                                                                </td>
                                                                <td className="px-3 py-2 text-center">
                                                                    <span className={`px-2 py-0.5 rounded font-bold text-micro ${
                                                                        isFut
                                                                            ? "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300"
                                                                            : leg.type === "CE"
                                                                              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                                                              : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                                                    }`}>
                                                                        {leg.type}
                                                                    </span>
                                                                </td>
                                                                <td className="px-3 py-2 text-right font-mono tabular-nums">{formatChainPrice(leg.premium)}</td>
                                                                <td className="px-3 py-2 text-right font-mono tabular-nums font-bold">{formatChainPrice(currentLtp)}</td>
                                                                <td className={`px-3 py-2 text-right font-mono font-bold tabular-nums ${livePnl == null || livePnl >= 0 ? "text-up" : "text-down"}`}>
                                                                    {livePnl == null ? "—" : `${livePnl >= 0 ? "+" : ""}${formatChainPrice(livePnl)}`}
                                                                </td>
                                                                <td className="px-3 py-2 text-center">
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => openSlTgModal(leg)}
                                                                        className={`px-2 py-1 rounded-lg hover:bg-surface-raised cursor-pointer text-label font-semibold ${leg.slPercent != null || leg.tgPercent != null ? "text-up font-bold" : "text-fg-muted"}`}
                                                                    >
                                                                        {leg.slPercent != null || leg.tgPercent != null ? `${leg.slPercent ?? "—"}% / ${leg.tgPercent ?? "—"}%` : "+ SL/TG"}
                                                                    </button>
                                                                </td>
                                                                <td className="px-3 py-2 text-center">
                                                                    <div className="flex items-center justify-center gap-1">
                                                                        <button type="button" onClick={() => resetLegEntryToLtp(leg.id)} className="p-1 text-fg-muted hover:text-fg cursor-pointer" title="Reset entry to LTP"><FiRefreshCw size={12} /></button>
                                                                        <button type="button" onClick={() => removeLeg(leg.id)} className="p-1 text-fg-muted hover:text-down cursor-pointer" title="Remove leg"><FiTrash2 size={12} /></button>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>
                                        </div>

                                        <div className="p-3 bg-surface-muted border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                            <div className="flex items-center justify-between sm:justify-start gap-4 text-xs">
                                                <div>
                                                    <span className="text-fg-subtle uppercase text-micro font-bold block">Required Capital</span>
                                                    <span className="text-base font-bold text-up font-mono tabular-nums">
                                                        {formatRupees((payoffData.fundsRequired || payoffData.estMargin || 0) * (isCrypto ? usdtInrRate : 1))}
                                                    </span>
                                                </div>
                                                {payoffData.marginBenefit > 0 && (
                                                    <div>
                                                        <span className="text-fg-subtle uppercase text-micro font-bold block">Hedge Benefit</span>
                                                        <span className="text-xs font-bold text-up font-mono bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
                                                            Saved {formatChainPrice(payoffData.marginBenefit)}
                                                        </span>
                                                    </div>
                                                )}
                                            </div>
                                            <div className="flex items-center gap-2 w-full sm:w-auto">
                                                <button
                                                    type="button"
                                                    onClick={() => setLegs([])}
                                                    className="min-h-[40px] sm:min-h-0 px-3 py-2 rounded-xl border border-line bg-surface text-xs font-bold text-fg-muted hover:text-fg cursor-pointer transition"
                                                >
                                                    Clear
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={token ? handleExecuteHedge : () => navigate("/login")}
                                                    disabled={isExecuting || !activeLegs.length}
                                                    className="flex-1 sm:flex-none min-h-[40px] sm:min-h-0 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white font-extrabold text-xs sm:text-sm shadow-sm transition flex items-center justify-center gap-1.5 cursor-pointer"
                                                >
                                                    <FiCheck size={15} />
                                                    <span>{isExecuting ? "Executing…" : !token ? "Log in to Trade" : "Execute Paper Trade"}</span>
                                                </button>
                                            </div>
                                        </div>
                                    </>
                                )}
                            </>
                        )}

                        {/* TAB 3: ORDERS */}
                        {tab === "orders" && (
                            <div className="space-y-3 p-3 sm:p-4">
                                <div className="flex items-center justify-between gap-2.5 flex-wrap">
                                    <div className="flex items-center gap-1 bg-surface-muted p-1 rounded-xl border border-line text-xs font-bold overflow-x-auto scrollbar-none">
                                        {["ALL", "PENDING", "EXECUTED", "CANCELLED"].map((filter) => {
                                            const count =
                                                filter === "ALL"
                                                    ? orders.length
                                                    : filter === "CANCELLED"
                                                    ? orders.filter((o) => o.status === "CANCELLED" || o.status === "REJECTED").length
                                                    : orders.filter((o) => o.status === filter).length;
                                            return (
                                                <button
                                                    key={filter}
                                                    type="button"
                                                    onClick={() => setOrderFilter(filter)}
                                                    className={`px-3 py-1 rounded-lg transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                                                        orderFilter === filter ? "bg-emerald-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                                                    }`}
                                                >
                                                    <span>{filter}</span>
                                                    <span className="text-micro font-mono opacity-80">({count})</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => openDirectOrder(effectiveAtmStrike, "CE", "buy", null)}
                                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition cursor-pointer flex items-center gap-1.5"
                                        >
                                            <FiZap size={12} />
                                            <span>+ Place Order</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={loadOrders}
                                            disabled={ordersLoading}
                                            className="p-2 rounded-lg border border-line bg-surface-raised text-fg-muted hover:text-fg transition cursor-pointer"
                                            title="Refresh Orders"
                                        >
                                            <FiRefreshCw size={13} className={ordersLoading ? "animate-spin" : ""} />
                                        </button>
                                    </div>
                                </div>

                                {(() => {
                                    const filtered = orders.filter((o) => {
                                        if (orderFilter === "ALL") return true;
                                        if (orderFilter === "CANCELLED") return o.status === "CANCELLED" || o.status === "REJECTED";
                                        return o.status === orderFilter;
                                    });
                                    if (!filtered.length) {
                                        return <div className="py-10 text-center text-fg-muted text-xs">No {orderFilter !== "ALL" ? orderFilter.toLowerCase() : ""} orders yet.</div>;
                                    }
                                    return (
                                        <>
                                            <div className="block md:hidden space-y-2.5">
                                                {filtered.map((ord) => (
                                                    <div key={ord.id} className="p-3.5 rounded-xl border border-line bg-surface-muted space-y-2">
                                                        <div className="flex items-center justify-between">
                                                            <div className="flex items-center gap-2">
                                                                <span className={`px-2 py-0.5 rounded text-micro font-extrabold uppercase ${(ord.side || "").toLowerCase() === "buy" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"}`}>
                                                                    {ord.side?.toUpperCase()}
                                                                </span>
                                                                <span className="font-bold text-xs text-fg">{ord.optRight === "FUT" ? `${ord.symbol} FUT` : `${ord.symbol} ${ord.strike} ${ord.optRight}`}</span>
                                                            </div>
                                                            <span className={`px-2 py-0.5 rounded text-micro font-bold ${ord.status === "EXECUTED" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" : ord.status === "PENDING" ? "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300" : "bg-surface-raised text-fg-muted"}`}>
                                                                {ord.status}
                                                            </span>
                                                        </div>
                                                        <div className="grid grid-cols-3 gap-2 p-2 rounded-lg bg-surface border border-line text-label font-mono tabular-nums">
                                                            <div><span className="text-fg-subtle block text-micro font-sans font-bold uppercase">Type</span>{ord.order_type || "MARKET"}</div>
                                                            <div><span className="text-fg-subtle block text-micro font-sans font-bold uppercase">Lots</span>{ord.lots}</div>
                                                            <div><span className="text-fg-subtle block text-micro font-sans font-bold uppercase">Price</span>{formatPrice(ord.executed_price || ord.price)}</div>
                                                        </div>
                                                        {ord.status === "PENDING" && (
                                                            <div className="flex justify-end">
                                                                <button type="button" onClick={() => handleCancelOrder(ord)} disabled={cancellingOrderId === ord.id} className="px-3 py-1 rounded-lg bg-rose-50 text-down border border-rose-200 dark:bg-rose-950/40 dark:border-rose-800 font-bold text-xs cursor-pointer">
                                                                    {cancellingOrderId === ord.id ? "…" : "Cancel Order"}
                                                                </button>
                                                            </div>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                            <div className="hidden md:block overflow-x-auto rounded-xl border border-line">
                                                <table className="w-full text-left text-xs">
                                                    <thead className="bg-surface-muted text-fg-subtle font-bold uppercase text-micro border-b border-line">
                                                        <tr>
                                                            <th className="px-3 py-2.5">Order</th>
                                                            <th className="px-3 py-2.5">Contract</th>
                                                            <th className="px-3 py-2.5">Type</th>
                                                            <th className="px-3 py-2.5">Side</th>
                                                            <th className="px-3 py-2.5 text-right">Lots</th>
                                                            <th className="px-3 py-2.5 text-right">Price (₹)</th>
                                                            <th className="px-3 py-2.5 text-center">Status</th>
                                                            <th className="px-3 py-2.5 text-center">Action</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-line font-mono tabular-nums">
                                                        {filtered.map((ord) => (
                                                            <tr key={ord.id} className="hover:bg-surface-hover">
                                                                <td className="px-3 py-2.5 font-bold">#{String(ord.id).slice(-6)}</td>
                                                                <td className="px-3 py-2.5 font-sans font-bold text-fg">{ord.optRight === "FUT" ? `${ord.symbol} FUT` : `${ord.symbol} ${ord.strike} ${ord.optRight}`}</td>
                                                                <td className="px-3 py-2.5 text-fg-muted">{ord.order_type || "MARKET"}</td>
                                                                <td className="px-3 py-2.5 font-sans">
                                                                    <span className={`px-2 py-0.5 rounded text-micro font-bold uppercase ${(ord.side || "").toLowerCase() === "buy" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"}`}>
                                                                        {ord.side?.toUpperCase()}
                                                                    </span>
                                                                </td>
                                                                <td className="px-3 py-2.5 text-right">{ord.lots}</td>
                                                                <td className="px-3 py-2.5 text-right">{formatPrice(ord.executed_price || ord.price)}</td>
                                                                <td className="px-3 py-2.5 text-center font-sans">
                                                                    <span className={`px-2 py-0.5 rounded text-micro font-bold ${ord.status === "EXECUTED" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" : ord.status === "PENDING" ? "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300" : "bg-surface-raised text-fg-muted"}`}>
                                                                        {ord.status}
                                                                    </span>
                                                                </td>
                                                                <td className="px-3 py-2.5 text-center font-sans">
                                                                    {ord.status === "PENDING" && (
                                                                        <button type="button" onClick={() => handleCancelOrder(ord)} disabled={cancellingOrderId === ord.id} className="text-down hover:underline cursor-pointer text-xs font-bold">
                                                                            {cancellingOrderId === ord.id ? "…" : "Cancel"}
                                                                        </button>
                                                                    )}
                                                                </td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </>
                                    );
                                })()}
                            </div>
                        )}

                        {/* TAB 4: TRADE HISTORY */}
                        {tab === "history" && (
                            <TradeHistoryPanel
                                closedPositions={closedPositions}
                                summary={portfolioSummary}
                                onOpenLedger={() => setTab("ledger")}
                            />
                        )}

                        {/* TAB 5: WALLET LEDGER */}
                        {tab === "ledger" && (
                            <WalletLedgerPanel
                                ledger={walletLedger}
                                summary={portfolioSummary}
                                onRefresh={loadWallet}
                                loading={walletLoading}
                            />
                        )}

                        {/* TAB 6: GREEKS */}
                        {tab === "greeks" && (
                            <div className="p-3 sm:p-4">
                                <PortfolioGreeksTable legs={activeLegs} netGreeks={payoffData.netGreeks} />
                            </div>
                        )}

                        {/* TAB 7: READY-MADE STRATEGIES */}
                        {tab === "presets" && (
                            <div className="p-3 sm:p-4">
                                <PresetStrategies data={chainData} onApply={applyPreset} fetchExpiryRows={fetchExpiryRows} bare />
                            </div>
                        )}

                        {/* TAB 8: LEADERBOARD */}
                        {tab === "leaderboard" && (
                            <div className="p-3 sm:p-4 space-y-3">
                                {leaderboardLoading ? (
                                    <div className="py-10 text-center text-xs text-fg-muted">Loading leaderboard…</div>
                                ) : leaderboardData?.leaderboard?.length ? (
                                    <>
                                        {/* Mobile Leaderboard Cards (< md) */}
                                        <div className="block md:hidden space-y-2.5">
                                            {leaderboardData.leaderboard.map((t) => (
                                                <div key={t.userId} className="p-3 rounded-xl border border-line bg-surface-muted space-y-2">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <div className="flex items-center gap-2 min-w-0">
                                                            <span className={`px-2 py-0.5 rounded-md text-micro font-extrabold font-mono ${
                                                                t.rank <= 3 ? "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60" : "bg-surface-raised text-fg-muted border border-line"
                                                            }`}>
                                                                #{t.rank}
                                                            </span>
                                                            <span className="font-bold text-xs text-fg truncate">{t.name}</span>
                                                        </div>
                                                        <span className={`font-mono text-xs font-extrabold tabular-nums ${t.netPnl >= 0 ? "text-up" : "text-down"}`}>
                                                            {t.netPnl >= 0 ? "+" : ""}{formatRupees(t.netPnl)}
                                                        </span>
                                                    </div>
                                                    <div className="grid grid-cols-3 gap-2 p-2 rounded-lg bg-surface border border-line text-label font-mono tabular-nums">
                                                        <div>
                                                            <span className="text-fg-subtle block text-micro font-sans font-bold uppercase">Trades</span>
                                                            <span className="font-bold text-fg">{t.closedTrades}</span>
                                                        </div>
                                                        <div>
                                                            <span className="text-fg-subtle block text-micro font-sans font-bold uppercase">Win Rate</span>
                                                            <span className="font-bold text-up">{t.winRate}%</span>
                                                        </div>
                                                        <div className="text-right">
                                                            <span className="text-fg-subtle block text-micro font-sans font-bold uppercase">Balance</span>
                                                            <span className="font-bold text-fg">{formatRupees(t.balance)}</span>
                                                        </div>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>

                                        {/* Desktop Leaderboard Table (>= md) */}
                                        <div className="hidden md:block overflow-x-auto rounded-xl border border-line">
                                            <table className="w-full text-xs text-left">
                                                <thead className="bg-surface-muted text-fg-subtle font-bold uppercase text-micro border-b border-line">
                                                    <tr>
                                                        <th className="px-3 py-2.5">Rank</th>
                                                        <th className="px-3 py-2.5">Trader</th>
                                                        <th className="px-3 py-2.5 text-right">Closed Trades</th>
                                                        <th className="px-3 py-2.5 text-right">Win Rate</th>
                                                        <th className="px-3 py-2.5 text-right">Balance</th>
                                                        <th className="px-3 py-2.5 text-right">Net P&amp;L</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-line">
                                                    {leaderboardData.leaderboard.map((t) => (
                                                        <tr key={t.userId} className="hover:bg-surface-hover">
                                                            <td className="px-3 py-2.5 font-bold font-mono">#{t.rank}</td>
                                                            <td className="px-3 py-2.5 font-bold text-fg">{t.name}</td>
                                                            <td className="px-3 py-2.5 text-right tabular-nums font-mono">{t.closedTrades}</td>
                                                            <td className="px-3 py-2.5 text-right tabular-nums font-bold text-up">{t.winRate}%</td>
                                                            <td className="px-3 py-2.5 text-right tabular-nums font-mono">{formatRupees(t.balance)}</td>
                                                            <td className={`px-3 py-2.5 text-right tabular-nums font-mono font-bold ${t.netPnl >= 0 ? "text-up" : "text-down"}`}>
                                                                {t.netPnl >= 0 ? "+" : ""}{formatRupees(t.netPnl)}
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    </>
                                ) : (
                                    <div className="py-10 text-center text-xs text-fg-muted">Log in to view trader rankings.</div>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* MODALS */}
            {savedOpen && (
                <SavedStrategiesModal
                    onClose={() => setSavedOpen(false)}
                    onLoad={(loadedLegs, underlying) => {
                        if (underlying !== activeSymbol) setSymbol(underlying);
                        setLegs(loadedLegs.map((l) => ({ ...l, id: ++legIdCounter })));
                        setTab("positions");
                        setChartTab("payoff");
                        setMobileSection("strategy");
                        setSavedOpen(false);
                    }}
                />
            )}

            {chartModal && (
                <ContractChartModal
                    symbol={activeSymbol}
                    strike={chartModal.strike}
                    expiry={chainData?.selectedExpiry}
                    right={chartModal.right}
                    onClose={() => setChartModal(null)}
                    onAddLeg={(right, action) => {
                        if (right === "FUT" || chartModal.right === "FUT") {
                            addFutureLeg(action, chartModal.expiry, chartModal.price);
                            return;
                        }
                        const row = rowByStrike.get(Number(chartModal.strike));
                        if (row) addLeg(row, right, action);
                    }}
                />
            )}

            {slTgEditId && (() => {
                const leg = legs.find((l) => l.id === slTgEditId);
                return (
                    <SlTgModal
                        leg={leg}
                        symbol={activeSymbol}
                        draft={slTgDraft}
                        onDraftChange={setSlTgDraft}
                        onClose={() => setSlTgEditId(null)}
                        onSave={() => saveSlTgModal(slTgEditId)}
                        footer="live"
                    />
                );
            })()}

            {slModal && (() => {
                const isLong = slModal.side === "long" || slModal.side === "buy";
                const ref = slModal.ref;
                const err = bracketError(slModal.side, ref, slModal.sl, slModal.target);
                const hasExisting = toBracket(slModal.sl) != null || toBracket(slModal.target) != null;
                const round = (v) => String(Math.max(0.05, Math.round(v * 100) / 100));
                const slPicks = [10, 20, 30].map((pct) => ({ pct, v: round(ref * (isLong ? 1 - pct / 100 : 1 + pct / 100)) }));
                const tgtPicks = [25, 50, 100].map((pct) => ({ pct, v: round(isLong ? ref * (1 + pct / 100) : ref * Math.max(0.05, 1 - pct / 200)) }));

                return (
                    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4" onClick={() => setSlModal(null)}>
                        <div role="dialog" aria-modal="true" aria-labelledby="sl-modal-title" className="w-full sm:max-w-sm max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-surface border-t sm:border border-line shadow-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-5 space-y-4 text-xs" onClick={(e) => e.stopPropagation()}>
                            <div className="w-10 h-1 rounded-full bg-line mx-auto sm:hidden" />
                            <div className="flex items-start justify-between gap-3">
                                <div>
                                    <h3 id="sl-modal-title" className="text-base font-bold text-fg">Stop Loss / Target (₹)</h3>
                                    <p className="text-fg-muted mt-0.5">
                                        <span className="font-bold text-fg">{slModal.label}</span> · current{" "}
                                        <span className="font-mono tabular-nums font-bold text-fg">{formatPrice(ref)}</span>
                                    </p>
                                </div>
                                <button type="button" onClick={() => setSlModal(null)} className="text-fg-muted hover:text-fg cursor-pointer"><FiX size={16} /></button>
                            </div>

                            {err && <div className="text-down text-label font-semibold">{err}</div>}

                            <div className="space-y-1.5">
                                <label className="text-down font-bold uppercase text-micro">Stop Loss (₹)</label>
                                <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    value={slModal.sl}
                                    onChange={(e) => setSlModal((m) => ({ ...m, sl: e.target.value }))}
                                    placeholder="Not set"
                                    className="w-full px-3 py-2 rounded-xl border border-line bg-surface-raised font-mono tabular-nums text-sm text-fg outline-none focus:border-rose-500"
                                />
                                <div className="flex gap-1.5">
                                    {slPicks.map((p) => (
                                        <button key={p.pct} type="button" onClick={() => setSlModal((m) => ({ ...m, sl: p.v }))} className="px-2.5 py-1 rounded-lg bg-surface-raised border border-line text-micro font-bold text-fg-muted hover:text-fg cursor-pointer">
                                            {isLong ? `−${p.pct}%` : `+${p.pct}%`}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-up font-bold uppercase text-micro">Target (₹)</label>
                                <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    value={slModal.target}
                                    onChange={(e) => setSlModal((m) => ({ ...m, target: e.target.value }))}
                                    placeholder="Not set"
                                    className="w-full px-3 py-2 rounded-xl border border-line bg-surface-raised font-mono tabular-nums text-sm text-fg outline-none focus:border-emerald-500"
                                />
                                <div className="flex gap-1.5">
                                    {tgtPicks.map((p) => (
                                        <button key={p.pct} type="button" onClick={() => setSlModal((m) => ({ ...m, target: p.v }))} className="px-2.5 py-1 rounded-lg bg-surface-raised border border-line text-micro font-bold text-fg-muted hover:text-fg cursor-pointer">
                                            {isLong ? `+${p.pct}%` : `−${p.pct / 2}%`}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-2">
                                {hasExisting ? (
                                    <button type="button" onClick={() => saveSlModal(true)} disabled={savingBracket} className="font-bold text-fg-muted hover:text-down cursor-pointer text-xs">
                                        Remove SL/Target
                                    </button>
                                ) : <span />}
                                <div className="flex items-center gap-2">
                                    <button type="button" onClick={() => setSlModal(null)} className="px-3 py-1.5 rounded-xl border border-line text-fg-muted font-bold cursor-pointer">Cancel</button>
                                    <button type="button" onClick={() => saveSlModal()} disabled={!!err || savingBracket} className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-40">
                                        {savingBracket ? "Saving…" : "Save"}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {refillModalOpen && (
                <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4" onClick={() => setRefillModalOpen(false)}>
                    <div role="dialog" aria-modal="true" aria-labelledby="refill-modal-title" className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-surface border-t sm:border border-line shadow-2xl p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-6 space-y-4" onClick={(e) => e.stopPropagation()}>
                        <div className="w-10 h-1 rounded-full bg-line mx-auto sm:hidden" />
                        <div className="flex items-center justify-between border-b border-line pb-3">
                            <div className="flex items-center gap-2">
                                <FiCreditCard size={20} className="text-up" />
                                <span id="refill-modal-title" className="font-extrabold text-base text-fg">Refill Virtual Capital</span>
                            </div>
                            <button type="button" onClick={() => setRefillModalOpen(false)} aria-label="Close refill modal" className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-fg-muted hover:text-fg cursor-pointer"><FiX size={18} /></button>
                        </div>

                        {!isPro ? (
                            <div className="space-y-4">
                                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 p-4 space-y-2 text-center">
                                    <div className="text-xs text-amber-700 dark:text-amber-300 font-bold uppercase tracking-wider">Pro Member Feature</div>
                                    <div className="text-lg font-bold text-fg">Upgrade to Pro for Unlimited Refills</div>
                                    <p className="text-xs text-fg-muted">
                                        Free Trial accounts start with ₹1,00,000 capital. Upgrade to Pro to unlock ₹5,00,000 capital and ₹100 refills.
                                    </p>
                                </div>
                                <div className="flex items-center gap-3">
                                    <button type="button" onClick={() => setRefillModalOpen(false)} className="flex-1 py-2.5 rounded-xl border border-line text-xs font-bold text-fg-muted cursor-pointer">Cancel</button>
                                    <button type="button" onClick={() => { setRefillModalOpen(false); setProModalOpen(true); }} className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold cursor-pointer">
                                        Upgrade to Pro
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div className="space-y-4">
                                <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 p-4 space-y-1.5 text-center">
                                    <div className="text-xs text-up font-bold uppercase tracking-wider">Instant Capital Top-Up</div>
                                    <div className="text-2xl font-bold text-fg font-mono tabular-nums">+₹5,00,000 Virtual Cash</div>
                                    <div className="text-xs text-fg-muted">Credited straight to your paper trading wallet.</div>
                                </div>
                                <div className="flex items-center justify-between text-xs text-fg-muted px-1 font-semibold">
                                    <span>Processing Fee:</span>
                                    <span className="text-base font-bold text-up font-mono">₹100 Only</span>
                                </div>
                                <div className="flex items-center gap-3">
                                    <button type="button" onClick={() => setRefillModalOpen(false)} className="flex-1 py-2.5 rounded-xl border border-line text-xs font-bold text-fg-muted cursor-pointer">Cancel</button>
                                    <button type="button" onClick={handleBuyRefill} disabled={paymentLoading} className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50">
                                        {paymentLoading ? "Processing…" : "Pay ₹100 & Add ₹5L"}
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {proModalOpen && (
                <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4" onClick={() => setProModalOpen(false)}>
                    <div role="dialog" aria-modal="true" aria-labelledby="pro-modal-title" className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-surface border-t sm:border border-line shadow-2xl p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-6 space-y-4" onClick={(e) => e.stopPropagation()}>
                        <div className="w-10 h-1 rounded-full bg-line mx-auto sm:hidden" />
                        <div className="flex items-center justify-between border-b border-line pb-3">
                            <div className="flex items-center gap-2">
                                <FiStar size={18} className="fill-current text-amber-500" />
                                <span id="pro-modal-title" className="font-extrabold text-base text-fg">Bazaar Sync Pro</span>
                            </div>
                            <button type="button" onClick={() => setProModalOpen(false)} aria-label="Close Pro modal" className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-fg-muted hover:text-fg cursor-pointer"><FiX size={18} /></button>
                        </div>
                        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 p-4 space-y-1 text-center">
                            <div className="text-xs text-amber-700 dark:text-amber-300 font-bold uppercase">All-in-One Pro Plan</div>
                            <div className="text-2xl font-bold text-fg font-mono">₹499 / Month</div>
                            <div className="text-xs text-fg-muted">Includes ₹5,00,000 Virtual Paper Capital</div>
                        </div>
                        <ul className="space-y-2 text-xs text-fg-muted">
                            <li className="flex items-center gap-2"><FiCheck className="text-up shrink-0" /><span>₹5,00,000 Virtual Capital for Live Paper Trading</span></li>
                            <li className="flex items-center gap-2"><FiCheck className="text-up shrink-0" /><span>Live Option Chain, Strategy Builder &amp; Backtesting</span></li>
                            <li className="flex items-center gap-2"><FiCheck className="text-up shrink-0" /><span>Unlimited ₹100 Capital Refills (+₹5L each)</span></li>
                        </ul>
                        <div className="flex items-center gap-3 pt-1">
                            <button type="button" onClick={() => setProModalOpen(false)} className="flex-1 py-2.5 rounded-xl border border-line text-xs font-bold text-fg-muted cursor-pointer">Maybe Later</button>
                            <button type="button" onClick={handleBuyPro} disabled={paymentLoading} className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50">
                                {paymentLoading ? "Processing…" : "Subscribe ₹499/mo"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Floating Quick Basket Bottom Bar (hidden on desktop when already viewing the Basket tab) */}
            {legs.length > 0 && (
                <div className={`fixed bottom-[calc(64px+env(safe-area-inset-bottom))] left-2.5 right-2.5 xl:bottom-4 xl:left-auto xl:right-6 xl:w-auto z-30 ${tab === "positions" ? "xl:hidden" : ""}`}>
                    <div className="flex items-center justify-between gap-2.5 sm:gap-3 p-2.5 sm:p-3 rounded-2xl bg-surface border border-emerald-500/40 shadow-2xl">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <span className="flex items-center justify-center h-7 w-7 rounded-full bg-emerald-600 text-white text-xs font-extrabold shrink-0">
                                {legs.length}
                            </span>
                            <div className="leading-tight min-w-0">
                                <div className="text-xs font-bold text-fg truncate">
                                    <span className="sm:hidden">Basket</span>
                                    <span className="hidden sm:inline">Strategy Basket</span>{" "}
                                    <span className="text-fg-muted font-normal">({activeSymbol})</span>
                                </div>
                                <div className="text-label text-fg-muted font-mono tabular-nums truncate">
                                    Req:{" "}
                                    <span className="font-bold text-up">
                                        {formatRupees((payoffData.fundsRequired || payoffData.estMargin || 0) * (isCrypto ? usdtInrRate : 1))}
                                    </span>
                                </div>
                            </div>
                        </div>
                        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={() => { setMobileSection("strategy"); setTab("positions"); }}
                                className="xl:hidden min-h-[36px] px-2.5 py-1.5 rounded-lg border border-line bg-surface-raised text-fg text-xs font-bold cursor-pointer"
                            >
                                Payoff
                            </button>
                            <button type="button" onClick={() => setLegs([])} className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-fg-muted hover:text-down cursor-pointer" title="Clear Basket" aria-label="Clear Basket">
                                <FiTrash2 size={15} />
                            </button>
                            <button
                                type="button"
                                onClick={token ? handleExecuteHedge : () => navigate("/login")}
                                disabled={isExecuting || !activeLegs.length}
                                className="min-h-[36px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                                {isExecuting ? <FiRefreshCw className="animate-spin" size={13} /> : <FiZap size={13} />}
                                <span>{isExecuting ? "Executing…" : !token ? "Log in" : "Execute"}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Dhan-Style Fixed Mobile Bottom Navigation Bar (< xl screens) */}
            <nav
                aria-label="Paper trading mobile navigation"
                className="xl:hidden fixed bottom-0 inset-x-0 z-40 border-t border-line bg-surface/95 backdrop-blur-md px-2 pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(0,0,0,0.08)]"
            >
                <div className="grid grid-cols-4 gap-1 max-w-xl mx-auto">
                    {[
                        { id: "chain", label: "Chain", icon: FiList, badge: null },
                        {
                            id: "strategy",
                            label: "Strategy",
                            icon: FiActivity,
                            badge: legs.length > 0 ? legs.length : null,
                            badgeCls: "bg-emerald-600 text-white",
                        },
                        {
                            id: "open_trades",
                            label: "Positions",
                            icon: FiTrendingUp,
                            badge: enrichedOpenPositions.length > 0 ? enrichedOpenPositions.length : null,
                            badgeCls: portfolioSummary.unrealizedPnl >= 0 ? "bg-emerald-600 text-white" : "bg-rose-600 text-white",
                        },
                        {
                            id: "history",
                            label: "Book",
                            icon: FiClock,
                            badge: pendingOrderCount > 0 ? pendingOrderCount : null,
                            badgeCls: "bg-amber-500 text-white",
                        },
                    ].map((sec) => {
                        const active = mobileSection === sec.id;
                        return (
                            <button
                                key={sec.id}
                                type="button"
                                onClick={() => {
                                    setMobileSection(sec.id);
                                    if (sec.id === "open_trades") setTab("open_trades");
                                    if (sec.id === "history" && !["orders", "history", "ledger", "leaderboard"].includes(tab)) setTab("orders");
                                    if (sec.id === "strategy" && !["positions", "greeks", "presets"].includes(tab)) setTab("positions");
                                    window.scrollTo({ top: 0, behavior: "smooth" });
                                }}
                                aria-current={active ? "page" : undefined}
                                className={`relative flex flex-col items-center justify-center min-h-[48px] rounded-xl px-1 py-1 transition cursor-pointer ${
                                    active
                                        ? "text-emerald-600 dark:text-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/40 font-bold"
                                        : "text-fg-muted hover:text-fg font-semibold"
                                }`}
                            >
                                <span className={`absolute top-0 inset-x-4 h-0.5 rounded-full transition-opacity ${active ? "bg-emerald-600 dark:bg-emerald-400 opacity-100" : "opacity-0"}`} />
                                <div className="relative">
                                    <sec.icon size={17} aria-hidden="true" />
                                    {sec.badge != null && (
                                        <span className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full text-micro font-mono font-bold flex items-center justify-center leading-none ${sec.badgeCls}`}>
                                            {sec.badge}
                                        </span>
                                    )}
                                </div>
                                <span className="mt-0.5 text-micro tracking-tight leading-tight">{sec.label}</span>
                            </button>
                        );
                    })}
                </div>
            </nav>

            {orderModal && (
                <OrderModal
                    isOpen={!!orderModal}
                    onClose={() => setOrderModal(null)}
                    symbol={orderModal.symbol || activeSymbol}
                    expiry={orderModal.expiry || chainData?.selectedExpiry || ""}
                    expiries={(chainData?.expiries || []).map((e) => (typeof e === "string" ? e : e.raw || e.label))}
                    initialStrike={orderModal.strike}
                    initialRight={orderModal.optRight}
                    initialSide={orderModal.side}
                    initialPrice={orderModal.price}
                    lotSize={lotSize}
                    virtualCash={virtualCash}
                    isCrypto={isCrypto}
                    fxRate={usdtInrRate}
                    currency={currency}
                    spotPrice={spotPrice}
                    futurePrice={futuresList[0]?.price ?? chainData?.futurePrice ?? null}
                    futureExpiry={chainData?.futureExpiry || futuresList[0]?.expiry || ""}
                    futuresList={futuresList}
                    rowByStrike={rowByStrike}
                    onPlaceOrder={handlePlaceDirectOrder}
                    loading={orderModalLoading}
                />
            )}
        </div>
    );
}
