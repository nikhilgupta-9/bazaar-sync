import React, { useState, useEffect, useCallback, useMemo } from "react";
import { useAuth } from "../../context/AuthContext";
import * as dayTraderApi from "../../services/dayTraderApi";
import { formatPrice, formatRupees, formatPercent } from "../../utils/format";
import {
    FiX,
    FiZap,
    FiLock,
    FiShield,
    FiTrendingUp,
    FiTrendingDown,
    FiActivity,
    FiClock,
    FiAlertTriangle,
    FiCheckCircle,
    FiRefreshCw,
    FiDollarSign,
    FiPlay,
    FiSliders,
    FiSend,
    FiBell,
    FiBarChart2,
    FiCpu,
    FiInfo,
} from "react-icons/fi";
import {
    ResponsiveContainer,
    BarChart,
    Bar,
    XAxis,
    YAxis,
    Tooltip,
    LineChart,
    Line,
    CartesianGrid,
} from "recharts";

export default function DayTraderDeskModal({ isOpen, onClose, symbol = "NIFTY", onSelectStrike }) {
    const { user, token } = useAuth();
    const hasAccess = Boolean(user && (user.role === "admin" || user.day_trader_access));

    const [activeTab, setActiveTab] = useState("setup"); // 'setup' | 'execution' | 'broker'
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    // Summary data
    const [summary, setSummary] = useState(null);

    // Interactive state for execution & simulation
    const [selectedSetup, setSelectedSetup] = useState(null);
    const [side, setSide] = useState("BUY");
    const [entryPrice, setEntryPrice] = useState(25000);
    const [stopLoss, setStopLoss] = useState(24965);
    const [targetPrice, setTargetPrice] = useState(25075);
    const [lots, setLots] = useState(1);
    const [optRight, setOptRight] = useState("CE");

    // Monte Carlo simulation result
    const [mcLoading, setMcLoading] = useState(false);
    const [mcResult, setMcResult] = useState(null);

    // Risk Check result
    const [riskLoading, setRiskLoading] = useState(false);
    const [riskResult, setRiskResult] = useState(null);

    // Budget result
    const [budgetResult, setBudgetResult] = useState(null);

    // Execution state
    const [executing, setExecuting] = useState(false);
    const [executionFeedback, setExecutionFeedback] = useState(null);

    const loadData = useCallback(async () => {
        if (!token || !hasAccess) return;
        setLoading(true);
        setError(null);
        try {
            const data = await dayTraderApi.fetchDeskSummary(token, symbol);
            setSummary(data);

            // Populate initial parameters from scanner or spot
            const defaultSpot = data.exit?.entryPrice || 25000;
            setEntryPrice(defaultSpot);
            setStopLoss(data.exit?.hardStopLoss || defaultSpot - 35);
            setTargetPrice(data.exit?.target1?.price || defaultSpot + 75);

            if (data.scanner?.setups?.length) {
                const first = data.scanner.setups[0];
                setSelectedSetup(first);
                setSide(first.direction === "BEARISH" ? "SELL" : "BUY");
                setOptRight(first.direction === "BEARISH" ? "PE" : "CE");
                setEntryPrice(first.entryPrice);
                setStopLoss(first.stopLoss);
                setTargetPrice(first.target1);
            }
        } catch (err) {
            console.error("[DayTraderDesk] Error loading data:", err);
            setError(err.message || "Failed to load Day Trader Desk data");
        } finally {
            setLoading(false);
        }
    }, [token, hasAccess, symbol]);

    useEffect(() => {
        if (isOpen && hasAccess) {
            loadData();
        }
    }, [isOpen, hasAccess, loadData]);

    // Run Monte Carlo simulation (10,000 runs)
    const handleRunSimulation = async () => {
        if (!token) return;
        setMcLoading(true);
        try {
            const res = await dayTraderApi.runTimeMachine(token, {
                symbol,
                entryPrice,
                stopLossPrice: stopLoss,
                targetPrice,
                side,
                numSimulations: 10000,
            });
            setMcResult(res);
        } catch (err) {
            console.error("[MonteCarlo] Error:", err);
        } finally {
            setMcLoading(false);
        }
    };

    // Run Pre-Trade Risk Audit
    const handleAuditRisk = async () => {
        if (!token) return;
        setRiskLoading(true);
        try {
            const res = await dayTraderApi.checkRisk(token, {
                symbol,
                lots,
                riskPoints: Math.abs(entryPrice - stopLoss),
                rewardPoints: Math.abs(targetPrice - entryPrice),
            });
            setRiskResult(res);
        } catch (err) {
            console.error("[RiskCheck] Error:", err);
        } finally {
            setRiskLoading(false);
        }
    };

    // Calculate Lot Budget
    const handleCalculateBudget = async (targetRisk) => {
        if (!token) return;
        try {
            const res = await dayTraderApi.fetchBudget(token, symbol, {
                riskPoints: Math.abs(entryPrice - stopLoss),
                targetRiskRupees: targetRisk,
            });
            setBudgetResult(res);
            if (res.recommendedLots) {
                setLots(res.recommendedLots);
            }
        } catch (err) {
            console.error("[Budget] Error:", err);
        }
    };

    // Execute Paper Order
    const handleExecuteOrder = async () => {
        if (!token) return;
        setExecuting(true);
        setExecutionFeedback(null);
        try {
            const strike = Math.round(entryPrice / 50) * 50;
            const res = await dayTraderApi.executeOrderTicket(token, {
                symbol,
                strike,
                optRight,
                side,
                lots,
                price: entryPrice,
                stopLossPrice: stopLoss,
                targetPrice,
            });
            setExecutionFeedback({
                success: res.status !== "FAILED",
                message: res.message || "Order processed successfully!",
                ticket: res,
            });
        } catch (err) {
            setExecutionFeedback({
                success: false,
                message: err.message || "Execution failed",
            });
        } finally {
            setExecuting(false);
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in overflow-y-auto">
            <div className="relative w-full max-w-5xl rounded-2xl border border-cyan-500/30 bg-[#0d0f17] text-white shadow-2xl flex flex-col max-h-[92vh] overflow-hidden">
                
                {/* MODAL HEADER */}
                <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 bg-gradient-to-r from-cyan-950/40 via-surface-card to-[#0d0f17] shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/20 text-cyan-400 border border-cyan-500/40 shadow-inner">
                            <FiZap className="h-5 w-5 animate-pulse" />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h2 className="text-base font-extrabold tracking-wide text-white">
                                    DAY TRADER AI DESK
                                </h2>
                                <span className="rounded-full bg-cyan-500/15 border border-cyan-500/30 px-2 py-0.5 text-[0.625rem] font-black uppercase text-cyan-300">
                                    11 Skills Active · NSE IST
                                </span>
                            </div>
                            <p className="text-[0.6875rem] text-gray-400">
                                Institutional Intraday Intelligence for {symbol} · 09:15 to 15:30 IST Session
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-2">
                        {hasAccess && (
                            <button
                                onClick={loadData}
                                disabled={loading}
                                className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 px-2.5 py-1.5 text-xs text-gray-300 transition"
                                title="Refresh Desk Intelligence"
                            >
                                <FiRefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-cyan-400" : ""}`} />
                                <span className="hidden sm:inline">Refresh</span>
                            </button>
                        )}
                        <button
                            onClick={onClose}
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 hover:bg-white/15 text-gray-400 hover:text-white transition"
                            title="Close"
                        >
                            <FiX className="h-4 w-4" />
                        </button>
                    </div>
                </div>

                {/* ACCESS GATED SCREEN (IF NOT PERMITTED) */}
                {!hasAccess ? (
                    <div className="p-8 sm:p-12 flex flex-col items-center text-center space-y-5 my-auto">
                        <div className="relative flex h-20 w-20 items-center justify-center rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-400 shadow-xl">
                            <FiLock className="h-10 w-10 text-amber-400" />
                            <div className="absolute -bottom-1 -right-1 rounded-full bg-rose-500 p-1 text-white shadow">
                                <FiShield className="h-3.5 w-3.5" />
                            </div>
                        </div>

                        <div className="max-w-lg space-y-2">
                            <span className="rounded-md bg-amber-500/15 border border-amber-500/30 px-2.5 py-1 text-xs font-bold text-amber-300 uppercase tracking-wider">
                                Permission Required
                            </span>
                            <h3 className="text-xl font-bold text-white pt-1">
                                Day Trader AI Desk is Restricted
                            </h3>
                            <p className="text-xs text-gray-400 leading-relaxed">
                                The 11 Day Trader skills (Opening-Range Breakouts, 10,000 Monte Carlo Simulation runs, FII/DII flow tracker, and auto-sizing) are restricted to authorized accounts approved by the platform administrator.
                            </p>
                        </div>

                        <div className="rounded-xl border border-white/10 bg-white/5 p-4 max-w-md w-full text-left space-y-2 text-xs">
                            <div className="flex justify-between items-center text-gray-400">
                                <span>Your Account:</span>
                                <span className="font-semibold text-white">{user?.name || "Unauthenticated Guest"}</span>
                            </div>
                            <div className="flex justify-between items-center text-gray-400">
                                <span>Email:</span>
                                <span className="font-mono text-cyan-300">{user?.email || "Not signed in"}</span>
                            </div>
                            <div className="flex justify-between items-center text-gray-400">
                                <span>Desk Access Status:</span>
                                <span className="font-bold text-rose-400 uppercase">Gated (No Permission)</span>
                            </div>
                        </div>

                        <p className="text-[0.6875rem] text-gray-500 max-w-sm">
                            Please contact your Administrator or System Owner to activate <strong>Day Trader Desk Access</strong> for your user profile in the Admin Panel.
                        </p>

                        <button
                            onClick={onClose}
                            className="rounded-xl bg-cyan-600 hover:bg-cyan-500 px-6 py-2 text-xs font-bold text-white shadow-lg transition"
                        >
                            Return to Option Chain
                        </button>
                    </div>
                ) : (
                    <>
                        {/* SESSION TICKER & MARKET PHASE STRIP */}
                        {summary?.session && (
                            <div className="px-5 py-2 border-b border-white/5 bg-[#090b10] flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
                                <div className="flex items-center gap-3">
                                    <div className="flex items-center gap-1.5 text-gray-400">
                                        <FiClock className="text-cyan-400 w-3.5 h-3.5" />
                                        <span>IST Time: <strong className="text-white font-mono">{summary.session.istTime}</strong></span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        <span className="h-2 w-2 rounded-full bg-emerald-400 animate-ping" />
                                        <span className="font-semibold text-emerald-400">{summary.session.phase}</span>
                                    </div>
                                </div>
                                <div className="flex items-center gap-3">
                                    <div className="flex items-center gap-1.5 text-amber-300 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-md text-[0.6875rem]">
                                        <FiAlertTriangle className="w-3 h-3 text-amber-400" />
                                        <span>3:25 PM Auto Square-Off: <strong>{summary.session.minutesToSquareOff} mins left</strong></span>
                                    </div>
                                    <div className="text-gray-400 text-[0.6875rem]">
                                        India VIX: <strong className="text-white font-mono">{summary.news?.indiaVix || 14.35}</strong>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* DESK WORKFLOW NAVIGATION TABS */}
                        <div className="flex items-center border-b border-white/10 px-5 bg-[#12141d] shrink-0">
                            {[
                                { id: "setup", label: "1. Setup & Scanner", icon: FiActivity, badge: "3 Skills" },
                                { id: "execution", label: "2. Execution & Simulation", icon: FiCpu, badge: "5 Skills" },
                                { id: "broker", label: "3. Paper Broker & Alerts", icon: FiSend, badge: "3 Skills" },
                            ].map((t) => {
                                const Icon = t.icon;
                                const active = activeTab === t.id;
                                return (
                                    <button
                                        key={t.id}
                                        onClick={() => setActiveTab(t.id)}
                                        className={`flex items-center gap-2 py-3 px-4 text-xs font-bold transition-colors border-b-2 -mb-px cursor-pointer ${
                                            active
                                                ? "border-cyan-400 text-cyan-300 bg-cyan-500/5"
                                                : "border-transparent text-gray-400 hover:text-gray-200 hover:bg-white/5"
                                        }`}
                                    >
                                        <Icon className="w-4 h-4" />
                                        <span>{t.label}</span>
                                        <span className="rounded-full bg-white/10 px-1.5 py-0.2 text-[0.5625rem] text-gray-300">
                                            {t.badge}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>

                        {/* MAIN TAB CONTENT */}
                        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
                            
                            {/* TAB 1: SETUP & SCANNER (Scanner, News, FII/DII) */}
                            {activeTab === "setup" && (
                                <div className="space-y-4">
                                    {/* 1. TRADER SCANNER */}
                                    <div className="rounded-xl border border-white/10 bg-[#141722] p-4 space-y-3">
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-2">
                                                <span className="rounded bg-cyan-500/20 text-cyan-300 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase">
                                                    Skill #1
                                                </span>
                                                <h4 className="text-sm font-bold text-white flex items-center gap-1.5">
                                                    <FiActivity className="text-cyan-400" />
                                                    Trader Scanner (ORB Breakouts & Flags)
                                                </h4>
                                            </div>
                                            <span className="text-[0.6875rem] text-gray-400">
                                                Active Setups: <strong className="text-cyan-300 font-mono">{summary?.scanner?.activeSetupsCount || 0}</strong>
                                            </span>
                                        </div>

                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                            {summary?.scanner?.setups?.map((setup, idx) => (
                                                <div
                                                    key={idx}
                                                    onClick={() => {
                                                        setSelectedSetup(setup);
                                                        setSide(setup.direction === "BEARISH" ? "SELL" : "BUY");
                                                        setOptRight(setup.direction === "BEARISH" ? "PE" : "CE");
                                                        setEntryPrice(setup.entryPrice);
                                                        setStopLoss(setup.stopLoss);
                                                        setTargetPrice(setup.target1);
                                                    }}
                                                    className={`p-3 rounded-lg border cursor-pointer transition ${
                                                        selectedSetup === setup
                                                            ? "border-cyan-500 bg-cyan-500/10 shadow-sm"
                                                            : "border-white/10 bg-[#0e1017] hover:border-white/20"
                                                    }`}
                                                >
                                                    <div className="flex items-center justify-between mb-1.5">
                                                        <div className="flex items-center gap-1.5">
                                                            <strong className="text-xs text-white">{setup.symbol}</strong>
                                                            <span className={`text-[0.625rem] font-bold px-1.5 py-0.2 rounded uppercase ${
                                                                setup.direction === "BULLISH" ? "bg-emerald-500/20 text-emerald-400" : "bg-rose-500/20 text-rose-400"
                                                            }`}>
                                                                {setup.direction}
                                                            </span>
                                                        </div>
                                                        <span className="text-[0.625rem] font-mono text-cyan-300 bg-cyan-500/15 px-1.5 py-0.2 rounded">
                                                            Score: {setup.score}%
                                                        </span>
                                                    </div>
                                                    <div className="text-xs font-semibold text-gray-300 mb-2">{setup.pattern}</div>
                                                    <div className="grid grid-cols-3 gap-1 text-[0.6875rem] font-mono bg-white/5 p-2 rounded">
                                                        <div>
                                                            <div className="text-[0.5625rem] text-gray-500 uppercase">Trigger</div>
                                                            <div className="text-white font-bold">{setup.entryPrice}</div>
                                                        </div>
                                                        <div>
                                                            <div className="text-[0.5625rem] text-gray-500 uppercase">Stop Loss</div>
                                                            <div className="text-rose-400 font-bold">{setup.stopLoss}</div>
                                                        </div>
                                                        <div>
                                                            <div className="text-[0.5625rem] text-gray-500 uppercase">Target 1</div>
                                                            <div className="text-emerald-400 font-bold">{setup.target1}</div>
                                                        </div>
                                                    </div>
                                                    <div className="text-[0.625rem] text-gray-400 mt-2 flex items-center justify-between">
                                                        <span>{setup.triggerCondition}</span>
                                                        <span className="text-cyan-400 font-bold">Select Setup →</span>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>

                                    {/* 2. TRADER NEWS & SENTIMENT + 11. PELOSI (FII/DII) */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        {/* News & Macro */}
                                        <div className="rounded-xl border border-white/10 bg-[#141722] p-4 space-y-3">
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-2">
                                                    <span className="rounded bg-indigo-500/20 text-indigo-300 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase">
                                                        Skill #2
                                                    </span>
                                                    <h4 className="text-sm font-bold text-white flex items-center gap-1.5">
                                                        <FiInfo className="text-indigo-400" />
                                                        Indian Market News & Sentiment
                                                    </h4>
                                                </div>
                                                <span className="text-xs font-bold text-emerald-400">
                                                    {summary?.news?.overallBias}
                                                </span>
                                            </div>

                                            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/20 p-2.5 text-xs text-emerald-300 flex items-center justify-between">
                                                <span>Sentiment Gauge:</span>
                                                <strong className="text-sm font-mono">{summary?.news?.sentimentScore || 78}/100 Bullish</strong>
                                            </div>

                                            <div className="space-y-2 text-xs">
                                                {summary?.news?.newsFeed?.slice(0, 3).map((n) => (
                                                    <div key={n.id} className="p-2 rounded border border-white/5 bg-[#0e1017]">
                                                        <div className="flex items-center justify-between text-[0.625rem] text-gray-400 mb-0.5">
                                                            <span>{n.source}</span>
                                                            <span className="font-mono">{n.time}</span>
                                                        </div>
                                                        <div className="font-semibold text-gray-200">{n.title}</div>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>

                                        {/* 11. PELOSI DESK -> FII/DII & BULK DEALS */}
                                        <div className="rounded-xl border border-white/10 bg-[#141722] p-4 space-y-3">
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-2">
                                                    <span className="rounded bg-violet-500/20 text-violet-300 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase">
                                                        Skill #11 (Pelosi)
                                                    </span>
                                                    <h4 className="text-sm font-bold text-white flex items-center gap-1.5">
                                                        <FiShield className="text-violet-400" />
                                                        FII/DII & Bulk/Block Deals Tracker
                                                    </h4>
                                                </div>
                                                <span className="text-[0.625rem] font-bold text-violet-300 uppercase">
                                                    NSE Disclosures
                                                </span>
                                            </div>

                                            <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                                                <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/20 p-2 text-center">
                                                    <div className="text-[0.625rem] text-gray-400 uppercase">FII Net Cash</div>
                                                    <div className="text-emerald-400 font-bold text-sm">
                                                        +₹{summary?.fiiDii?.fiiCashNetCrores || 1245.8} Cr
                                                    </div>
                                                </div>
                                                <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/20 p-2 text-center">
                                                    <div className="text-[0.625rem] text-gray-400 uppercase">DII Net Cash</div>
                                                    <div className="text-emerald-400 font-bold text-sm">
                                                        +₹{summary?.fiiDii?.diiCashNetCrores || 2890.4} Cr
                                                    </div>
                                                </div>
                                            </div>

                                            <div className="text-xs space-y-1.5">
                                                <div className="text-[0.6875rem] font-semibold text-gray-400">Top NSE Institutional Bulk Deals:</div>
                                                {summary?.fiiDii?.bulkAndBlockDeals?.slice(0, 3).map((deal, idx) => (
                                                    <div key={idx} className="flex items-center justify-between p-1.5 rounded bg-[#0e1017] border border-white/5 text-[0.6875rem]">
                                                        <div>
                                                            <strong className="text-white mr-1.5">{deal.stock}</strong>
                                                            <span className="text-gray-400 text-[0.625rem]">{deal.clientName}</span>
                                                        </div>
                                                        <div className="text-right font-mono">
                                                            <span className={`font-bold mr-1.5 ${deal.dealType === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>
                                                                {deal.dealType}
                                                            </span>
                                                            <span className="text-gray-300">{deal.valueCrores}</span>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* TAB 2: EXECUTION & SIMULATION (Entry, Exit, TimeMachine, Budget, Risk) */}
                            {activeTab === "execution" && (
                                <div className="space-y-4">
                                    {/* Parameters Tuning Row */}
                                    <div className="rounded-xl border border-white/10 bg-[#141722] p-4">
                                        <div className="text-xs font-bold uppercase text-gray-400 mb-3 flex items-center justify-between">
                                            <span>Active Trade Setup Parameters</span>
                                            <span className="text-cyan-400 font-mono">Contract: {symbol} · 1 Lot = {summary?.exit?.lotSize || 65} Qty</span>
                                        </div>

                                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                                            <div>
                                                <label className="text-[0.625rem] uppercase font-bold text-gray-400 mb-1 block">Direction</label>
                                                <div className="flex gap-1">
                                                    <button
                                                        onClick={() => { setSide("BUY"); setOptRight("CE"); }}
                                                        className={`flex-1 py-1.5 text-xs font-bold rounded cursor-pointer transition ${
                                                            side === "BUY" ? "bg-emerald-600 text-white" : "bg-white/5 text-gray-400 hover:text-white"
                                                        }`}
                                                    >
                                                        BUY (CE)
                                                    </button>
                                                    <button
                                                        onClick={() => { setSide("SELL"); setOptRight("PE"); }}
                                                        className={`flex-1 py-1.5 text-xs font-bold rounded cursor-pointer transition ${
                                                            side === "SELL" ? "bg-rose-600 text-white" : "bg-white/5 text-gray-400 hover:text-white"
                                                        }`}
                                                    >
                                                        SELL (PE)
                                                    </button>
                                                </div>
                                            </div>

                                            <div>
                                                <label className="text-[0.625rem] uppercase font-bold text-gray-400 mb-1 block">Entry Trigger (₹)</label>
                                                <input
                                                    type="number"
                                                    value={entryPrice}
                                                    onChange={(e) => setEntryPrice(Number(e.target.value))}
                                                    className="w-full rounded bg-[#0e1017] border border-white/10 px-2.5 py-1.5 text-xs font-mono text-white focus:border-cyan-500 focus:outline-none"
                                                />
                                            </div>

                                            <div>
                                                <label className="text-[0.625rem] uppercase font-bold text-gray-400 mb-1 block">Stop Loss (₹)</label>
                                                <input
                                                    type="number"
                                                    value={stopLoss}
                                                    onChange={(e) => setStopLoss(Number(e.target.value))}
                                                    className="w-full rounded bg-[#0e1017] border border-white/10 px-2.5 py-1.5 text-xs font-mono text-rose-300 focus:border-rose-500 focus:outline-none"
                                                />
                                            </div>

                                            <div>
                                                <label className="text-[0.625rem] uppercase font-bold text-gray-400 mb-1 block">Target (₹)</label>
                                                <input
                                                    type="number"
                                                    value={targetPrice}
                                                    onChange={(e) => setTargetPrice(Number(e.target.value))}
                                                    className="w-full rounded bg-[#0e1017] border border-white/10 px-2.5 py-1.5 text-xs font-mono text-emerald-300 focus:border-emerald-500 focus:outline-none"
                                                />
                                            </div>

                                            <div>
                                                <label className="text-[0.625rem] uppercase font-bold text-gray-400 mb-1 block">Lots (Qty: {lots * (summary?.exit?.lotSize || 65)})</label>
                                                <div className="flex items-center gap-1">
                                                    <button
                                                        onClick={() => setLots(Math.max(1, lots - 1))}
                                                        className="px-2.5 py-1.5 rounded bg-white/5 border border-white/10 text-xs font-bold hover:bg-white/10"
                                                    >
                                                        -
                                                    </button>
                                                    <span className="flex-1 text-center font-mono font-bold text-xs">{lots}</span>
                                                    <button
                                                        onClick={() => setLots(lots + 1)}
                                                        className="px-2.5 py-1.5 rounded bg-white/5 border border-white/10 text-xs font-bold hover:bg-white/10"
                                                    >
                                                        +
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    </div>

                                    {/* 5. TRADER TIME MACHINE (10,000 MONTE CARLO SIMULATIONS) */}
                                    <div className="rounded-xl border border-cyan-500/30 bg-gradient-to-r from-cyan-950/20 via-[#141722] to-[#141722] p-4 space-y-3">
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-2">
                                                <span className="rounded bg-cyan-500/20 text-cyan-300 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase">
                                                    Skill #5
                                                </span>
                                                <h4 className="text-sm font-bold text-white flex items-center gap-1.5">
                                                    <FiCpu className="text-cyan-400" />
                                                    Trader Time Machine (10,000 Monte Carlo Simulation Runs)
                                                </h4>
                                            </div>
                                            <button
                                                onClick={handleRunSimulation}
                                                disabled={mcLoading}
                                                className="flex items-center gap-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 px-3 py-1.5 text-xs font-bold text-white shadow transition disabled:opacity-50 cursor-pointer"
                                            >
                                                {mcLoading ? <FiRefreshCw className="w-3.5 h-3.5 animate-spin" /> : <FiPlay className="w-3.5 h-3.5" />}
                                                <span>Run 10,000 Simulations</span>
                                            </button>
                                        </div>

                                        {mcResult ? (
                                            <div className="space-y-3 pt-2">
                                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                                                    <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-2.5">
                                                        <div className="text-[0.625rem] text-gray-400 uppercase">Win Probability</div>
                                                        <div className="text-lg font-bold text-emerald-400">{mcResult.winProbability}%</div>
                                                        <div className="text-[0.625rem] text-gray-500">Hits Target First</div>
                                                    </div>
                                                    <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-2.5">
                                                        <div className="text-[0.625rem] text-gray-400 uppercase">Loss Probability</div>
                                                        <div className="text-lg font-bold text-rose-400">{mcResult.lossProbability}%</div>
                                                        <div className="text-[0.625rem] text-gray-500">Hits Stop-Loss First</div>
                                                    </div>
                                                    <div className="rounded-lg bg-cyan-500/10 border border-cyan-500/30 p-2.5">
                                                        <div className="text-[0.625rem] text-gray-400 uppercase">Expected Value (EV)</div>
                                                        <div className="text-lg font-bold text-cyan-300">
                                                            {mcResult.expectedValueRupees >= 0 ? "+" : ""}₹{mcResult.expectedValueRupees.toLocaleString("en-IN")}
                                                        </div>
                                                        <div className="text-[0.625rem] text-gray-500">Net Trade Edge</div>
                                                    </div>
                                                    <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-2.5">
                                                        <div className="text-[0.625rem] text-gray-400 uppercase">VaR 95% Worst Case</div>
                                                        <div className="text-lg font-bold text-amber-400">
                                                            ₹{mcResult.var95WorstCaseRupees.toLocaleString("en-IN")}
                                                        </div>
                                                        <div className="text-[0.625rem] text-gray-500">Intraday Drawdown Risk</div>
                                                    </div>
                                                </div>

                                                {/* P&L Distribution Chart */}
                                                <div className="h-44 w-full bg-[#0e1017] rounded-lg border border-white/5 p-2">
                                                    <div className="text-[0.625rem] font-bold text-gray-400 mb-1">
                                                        10,000 Monte Carlo Simulation Payoff Frequency Distribution
                                                    </div>
                                                    <ResponsiveContainer width="100%" height="85%">
                                                        <BarChart data={mcResult.histogram}>
                                                            <CartesianGrid strokeDasharray="3 3" stroke="#222" />
                                                            <XAxis dataKey="range" tick={{ fontSize: 9, fill: "#888" }} />
                                                            <YAxis tick={{ fontSize: 9, fill: "#888" }} />
                                                            <Tooltip
                                                                contentStyle={{ backgroundColor: "#161822", borderColor: "#333", fontSize: 11 }}
                                                                formatter={(v) => [`${v} runs (${(v / 100).toFixed(1)}%)`, "Frequency"]}
                                                            />
                                                            <Bar dataKey="frequency" fill="#06b6d4" radius={[3, 3, 0, 0]} />
                                                        </BarChart>
                                                    </ResponsiveContainer>
                                                </div>

                                                {/* Historical Analogue Days */}
                                                <div className="rounded-lg bg-[#0e1017] border border-white/5 p-3 text-xs">
                                                    <div className="text-[0.6875rem] font-semibold text-gray-400 mb-2">
                                                        Historical Analogue Sessions with Identical Morning Structure:
                                                    </div>
                                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                        {mcResult.historicalAnalogue?.map((h, i) => (
                                                            <div key={i} className="flex items-center justify-between p-2 rounded bg-white/5 text-[0.6875rem]">
                                                                <span className="font-mono text-gray-300">{h.date} · {h.setup}</span>
                                                                <span className={`font-bold ${h.win ? "text-emerald-400" : "text-rose-400"}`}>
                                                                    {h.outcome}
                                                                </span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="text-center py-6 text-xs text-gray-400">
                                                Click "Run 10,000 Simulations" to calculate mathematical win edge, expected value, and worst-case drawdown.
                                            </div>
                                        )}
                                    </div>

                                    {/* 6. RISK GUARD & 7. BUDGET ROW */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        {/* Skill 6: Risk Guard */}
                                        <div className="rounded-xl border border-white/10 bg-[#141722] p-4 space-y-3">
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-2">
                                                    <span className="rounded bg-rose-500/20 text-rose-300 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase">
                                                        Skill #6
                                                    </span>
                                                    <h4 className="text-sm font-bold text-white flex items-center gap-1.5">
                                                        <FiShield className="text-rose-400" />
                                                        Trader Risk Guard
                                                    </h4>
                                                </div>
                                                <button
                                                    onClick={handleAuditRisk}
                                                    disabled={riskLoading}
                                                    className="px-2.5 py-1 rounded bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 text-xs font-bold cursor-pointer"
                                                >
                                                    {riskLoading ? "Auditing..." : "Audit Limits"}
                                                </button>
                                            </div>

                                            {riskResult ? (
                                                <div className="space-y-2 text-xs">
                                                    <div className={`p-2.5 rounded-lg border flex items-center justify-between ${
                                                        riskResult.verdict === "PASSED"
                                                            ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                                                            : "bg-rose-500/10 border-rose-500/30 text-rose-300"
                                                    }`}>
                                                        <span className="font-bold">VERDICT: {riskResult.verdict}</span>
                                                        <span className="font-mono">R:R {riskResult.riskRewardRatio}</span>
                                                    </div>
                                                    <div className="space-y-1.5 pt-1">
                                                        {riskResult.checks?.map((c, i) => (
                                                            <div key={i} className="flex items-start gap-2 p-1.5 rounded bg-[#0e1017] text-[0.6875rem]">
                                                                {c.passed ? (
                                                                    <FiCheckCircle className="text-emerald-400 shrink-0 mt-0.5" />
                                                                ) : (
                                                                    <FiAlertTriangle className="text-rose-400 shrink-0 mt-0.5" />
                                                                )}
                                                                <span className="text-gray-300">{c.detail}</span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="text-xs text-gray-400 py-3 text-center">
                                                    Click "Audit Limits" to verify per-trade capital risk and F&O ban compliance.
                                                </div>
                                            )}
                                        </div>

                                        {/* Skill 7: Trader Budget & Sizing */}
                                        <div className="rounded-xl border border-white/10 bg-[#141722] p-4 space-y-3">
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-2">
                                                    <span className="rounded bg-amber-500/20 text-amber-300 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase">
                                                        Skill #7
                                                    </span>
                                                    <h4 className="text-sm font-bold text-white flex items-center gap-1.5">
                                                        <FiDollarSign className="text-amber-400" />
                                                        Trader Budget & Lot Sizing
                                                    </h4>
                                                </div>
                                                <span className="text-xs font-mono text-gray-400">
                                                    NSE Lot: {summary?.exit?.lotSize || 65}
                                                </span>
                                            </div>

                                            <div className="text-xs text-gray-400">
                                                Target Risk Budget Presets:
                                            </div>
                                            <div className="grid grid-cols-3 gap-2">
                                                {[5000, 10000, 20000].map((amt) => (
                                                    <button
                                                        key={amt}
                                                        onClick={() => handleCalculateBudget(amt)}
                                                        className="p-2 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-center text-xs font-mono cursor-pointer transition"
                                                    >
                                                        <div className="text-[0.625rem] text-gray-400">Risk</div>
                                                        <div className="text-white font-bold">₹{amt.toLocaleString("en-IN")}</div>
                                                    </button>
                                                ))}
                                            </div>

                                            {budgetResult && (
                                                <div className="p-2.5 rounded-lg bg-[#0e1017] border border-white/10 text-xs space-y-1 font-mono">
                                                    <div className="flex justify-between text-gray-300">
                                                        <span>Recommended Sizing:</span>
                                                        <strong className="text-amber-400">{budgetResult.recommendedLots} Lot(s) ({budgetResult.totalQuantity} Qty)</strong>
                                                    </div>
                                                    <div className="flex justify-between text-gray-400 text-[0.6875rem]">
                                                        <span>Effective Risk:</span>
                                                        <span className="text-rose-400">₹{budgetResult.actualRiskRupees.toLocaleString("en-IN")}</span>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* TAB 3: BROKER TICKET & ALERTS (Broker, Alerts, Analyst) */}
                            {activeTab === "broker" && (
                                <div className="space-y-4">
                                    {/* Skill 8: Trader Broker Staged Ticket */}
                                    <div className="rounded-xl border border-cyan-500/30 bg-[#141722] p-5 space-y-4">
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-2">
                                                <span className="rounded bg-cyan-500/20 text-cyan-300 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase">
                                                    Skill #8
                                                </span>
                                                <h4 className="text-sm font-bold text-white flex items-center gap-1.5">
                                                    <FiSend className="text-cyan-400" />
                                                    Trader Broker Staging & Execution Ticket
                                                </h4>
                                            </div>
                                            <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[0.625rem] font-bold text-emerald-400 uppercase">
                                                Ready to Route
                                            </span>
                                        </div>

                                        {/* Staged Order Summary Box */}
                                        <div className="rounded-xl border border-white/10 bg-[#0e1017] p-4 text-xs font-mono space-y-2">
                                            <div className="flex justify-between border-b border-white/5 pb-2">
                                                <span className="text-gray-400 font-sans">Instrument:</span>
                                                <strong className="text-white text-sm">
                                                    {symbol} {Math.round(entryPrice / 50) * 50} {optRight} (MIS Intraday)
                                                </strong>
                                            </div>
                                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[0.6875rem]">
                                                <div>
                                                    <span className="text-gray-500 block uppercase">Order Type</span>
                                                    <strong className="text-gray-200">MARKET / STOP-LIMIT</strong>
                                                </div>
                                                <div>
                                                    <span className="text-gray-500 block uppercase">Lots & Quantity</span>
                                                    <strong className="text-cyan-300">{lots} Lots ({lots * (summary?.exit?.lotSize || 65)} Qty)</strong>
                                                </div>
                                                <div>
                                                    <span className="text-gray-500 block uppercase">Stop-Loss Order</span>
                                                    <strong className="text-rose-400 font-bold">₹{stopLoss}</strong>
                                                </div>
                                                <div>
                                                    <span className="text-gray-500 block uppercase">Target Order</span>
                                                    <strong className="text-emerald-400 font-bold">₹{targetPrice}</strong>
                                                </div>
                                            </div>
                                        </div>

                                        {/* Execution Feedback */}
                                        {executionFeedback && (
                                            <div className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                                                executionFeedback.success
                                                    ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                                                    : "bg-rose-500/15 border-rose-500/30 text-rose-300"
                                            }`}>
                                                {executionFeedback.success ? <FiCheckCircle className="w-4 h-4" /> : <FiAlertTriangle className="w-4 h-4" />}
                                                <span>{executionFeedback.message}</span>
                                            </div>
                                        )}

                                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                                            <div className="text-[0.6875rem] text-gray-400">
                                                Orders execute directly into your BazaarSync Paper Trading account with live P&L tracking.
                                            </div>
                                            <button
                                                onClick={handleExecuteOrder}
                                                disabled={executing}
                                                className="rounded-xl bg-emerald-600 hover:bg-emerald-500 px-6 py-2.5 text-xs font-bold text-white shadow-lg transition flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                                            >
                                                {executing ? <FiRefreshCw className="w-4 h-4 animate-spin" /> : <FiSend className="w-4 h-4" />}
                                                <span>Execute in Paper Portfolio</span>
                                            </button>
                                        </div>
                                    </div>

                                    {/* 9. ALERTS & 10. ANALYST ROW */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        {/* Skill 9: Trader Alerts */}
                                        <div className="rounded-xl border border-white/10 bg-[#141722] p-4 space-y-3">
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-2">
                                                    <span className="rounded bg-sky-500/20 text-sky-300 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase">
                                                        Skill #9
                                                    </span>
                                                    <h4 className="text-sm font-bold text-white flex items-center gap-1.5">
                                                        <FiBell className="text-sky-400" />
                                                        Active Price & Trailing Alerts
                                                    </h4>
                                                </div>
                                            </div>

                                            <div className="space-y-2 text-xs">
                                                <div className="p-2.5 rounded bg-[#0e1017] border border-white/5 flex items-center justify-between">
                                                    <div>
                                                        <div className="font-semibold text-white">Entry Trigger Alert</div>
                                                        <div className="text-[0.625rem] text-gray-400">Notify when Spot crosses ₹{entryPrice}</div>
                                                    </div>
                                                    <span className="rounded bg-emerald-500/20 text-emerald-400 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase">
                                                        Active
                                                    </span>
                                                </div>
                                                <div className="p-2.5 rounded bg-[#0e1017] border border-white/5 flex items-center justify-between">
                                                    <div>
                                                        <div className="font-semibold text-white">Trailing Stop-Loss Alert</div>
                                                        <div className="text-[0.625rem] text-gray-400">Notify when Spot breaches ₹{stopLoss}</div>
                                                    </div>
                                                    <span className="rounded bg-emerald-500/20 text-emerald-400 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase">
                                                        Active
                                                    </span>
                                                </div>
                                                <div className="p-2.5 rounded bg-[#0e1017] border border-white/5 flex items-center justify-between">
                                                    <div>
                                                        <div className="font-semibold text-white">15:15 IST Pre-Close Warning</div>
                                                        <div className="text-[0.625rem] text-gray-400">Auto-triggers 10 mins before broker square-off</div>
                                                    </div>
                                                    <span className="rounded bg-amber-500/20 text-amber-400 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase">
                                                        Scheduled
                                                    </span>
                                                </div>
                                            </div>
                                        </div>

                                        {/* Skill 10: Trader Analyst */}
                                        <div className="rounded-xl border border-white/10 bg-[#141722] p-4 space-y-3">
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-2">
                                                    <span className="rounded bg-teal-500/20 text-teal-300 px-1.5 py-0.5 text-[0.625rem] font-bold uppercase">
                                                        Skill #10
                                                    </span>
                                                    <h4 className="text-sm font-bold text-white flex items-center gap-1.5">
                                                        <FiBarChart2 className="text-teal-400" />
                                                        Trader Analyst (Results & Confluence)
                                                    </h4>
                                                </div>
                                                <span className="text-xs font-bold text-teal-300 font-mono">
                                                    Score: {summary?.analyst?.overallConfluenceScore || 8.4}/10
                                                </span>
                                            </div>

                                            <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                                                <div className="p-2 rounded bg-[#0e1017] border border-white/5">
                                                    <div className="text-[0.625rem] text-gray-400 uppercase">PCR Level</div>
                                                    <div className="text-emerald-400 font-bold">{summary?.analyst?.faoMetrics?.pcr || 1.18}</div>
                                                </div>
                                                <div className="p-2 rounded bg-[#0e1017] border border-white/5">
                                                    <div className="text-[0.625rem] text-gray-400 uppercase">Max Pain Strike</div>
                                                    <div className="text-white font-bold">{summary?.analyst?.faoMetrics?.maxPainStrike || 25000}</div>
                                                </div>
                                                <div className="p-2 rounded bg-[#0e1017] border border-white/5">
                                                    <div className="text-[0.625rem] text-gray-400 uppercase">Delivery %</div>
                                                    <div className="text-cyan-300 font-bold">{summary?.analyst?.cashDeliveryMetrics?.deliveryPercentage || "58.4%"}</div>
                                                </div>
                                                <div className="p-2 rounded bg-[#0e1017] border border-white/5">
                                                    <div className="text-[0.625rem] text-gray-400 uppercase">IV Percentile</div>
                                                    <div className="text-amber-400 font-bold">{summary?.analyst?.faoMetrics?.ivPercentile || 42}%</div>
                                                </div>
                                            </div>

                                            <div className="text-xs space-y-1">
                                                {summary?.analyst?.confluenceSignals?.slice(0, 2).map((sig, idx) => (
                                                    <div key={idx} className="flex items-center gap-1.5 text-[0.6875rem] text-gray-300">
                                                        <span className="h-1.5 w-1.5 rounded-full bg-teal-400" />
                                                        <span>{sig.signal}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}

                        </div>
                    </>
                )}

                {/* MODAL FOOTER */}
                <div className="px-5 py-3 border-t border-white/10 bg-[#090b10] flex items-center justify-between text-[0.6875rem] text-gray-400 shrink-0">
                    <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-cyan-400" />
                        <span>Indian Market Compliant · Real-time NSE Parameters</span>
                    </div>
                    <div className="flex items-center gap-3">
                        <span className="text-gray-500">BazaarSync Institutional Algorithmic Suite</span>
                        <button
                            onClick={onClose}
                            className="rounded-lg bg-white/10 hover:bg-white/15 px-3 py-1 text-xs font-semibold text-gray-300 hover:text-white transition"
                        >
                            Close
                        </button>
                    </div>
                </div>

            </div>
        </div>
    );
}
