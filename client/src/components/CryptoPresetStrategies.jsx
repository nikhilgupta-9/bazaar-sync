// components/CryptoPresetStrategies.jsx — Delta Exchange Ready-Made Crypto Strategy Matrix
// Comprehensive crypto options & perpetual futures strategy templates with live strike mapping,
// sentiment filtering (Bullish, Bearish, Neutral, Volatile, Futures), search, and 1-click execution.

import React, { useMemo, useState } from "react";
import PayoffIcon from "./PayoffIcon";
import {
    FiTrendingUp,
    FiTrendingDown,
    FiShield,
    FiActivity,
    FiZap,
    FiSearch,
    FiCheck,
    FiArrowRight,
    FiLayers,
} from "react-icons/fi";

const CATEGORIES = ["All", "Bullish", "Bearish", "Neutral", "Volatile", "With Future"];

function formatPrice(num) {
    if (num == null || isNaN(num)) return "—";
    return Number(num).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

export function buildCryptoPresets({ chainData, atmStrike, selectedCoin, currentCoinConfig }) {
    if (!chainData?.chain?.length && !chainData?.rows?.length) return [];

    const chain = chainData.chain || [];
    const strikes = chain.map((r) => Number(r.strike)).sort((a, b) => a - b);
    const spot = Number(chainData.spotPrice || 85000);
    const futPrice = Number(chainData.futurePrice || spot);
    const expLabel = chainData.activeExpiry?.label || "11 Nov 26";
    const cVal = currentCoinConfig?.defaultLot || (selectedCoin === "BTC" ? 0.001 : selectedCoin === "ETH" ? 0.01 : 0.1);
    const leverage = currentCoinConfig?.leverage || "100x";

    let atmIdx = strikes.indexOf(Number(atmStrike));
    if (atmIdx === -1) {
        let minDist = Infinity;
        strikes.forEach((s, idx) => {
            const dist = Math.abs(s - spot);
            if (dist < minDist) {
                minDist = dist;
                atmIdx = idx;
            }
        });
    }
    if (atmIdx === -1) atmIdx = Math.floor(strikes.length / 2);

    const getOptionAt = (offset, type) => {
        const idx = Math.max(0, Math.min(strikes.length - 1, atmIdx + offset));
        const row = chain.find((r) => Number(r.strike) === strikes[idx]);
        if (!row) return null;
        const opt = type === "CALL" ? row.call : row.put;
        if (!opt) return null;
        const markP = opt.markPrice && opt.markPrice > 0 ? opt.markPrice : (opt.bidPrice || opt.askPrice || 100);
        return {
            id: `leg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            symbol: opt.symbol || `${type === "CALL" ? "C" : "P"}-${selectedCoin}-${opt.strike}`,
            action: "BUY",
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
            leverage,
            selected: true,
            slPct: 25,
            tpPct: 50,
        };
    };

    const makeLeg = (offset, type, action, lots = 1) => {
        const leg = getOptionAt(offset, type);
        if (!leg) return null;
        return {
            ...leg,
            action,
            lots,
            slPct: action === "BUY" ? 25 : null,
            tpPct: action === "BUY" ? 50 : null,
        };
    };

    const makeFutureLeg = (action = "BUY", lots = 1) => ({
        id: `leg-fut-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        symbol: chainData.futureSymbol || `${selectedCoin}-PERPETUAL`,
        action,
        type: "FUT",
        strike: futPrice,
        expiry: "PERP",
        expiryDate: null,
        lots,
        contractValue: cVal,
        price: futPrice,
        markPrice: futPrice,
        bidPrice: futPrice,
        askPrice: futPrice,
        priceSource: "MARK",
        iv: 0,
        delta: action === "BUY" ? 1.0 : -1.0,
        gamma: 0,
        theta: 0,
        vega: 0,
        leverage: "100x",
        selected: true,
        slPct: action === "BUY" ? 10 : null,
        tpPct: action === "BUY" ? 20 : null,
    });

    const compact = (legs) => legs.filter(Boolean);

    return [
        // ================================================================
        // 1. BULLISH STRATEGIES
        // ================================================================
        {
            id: "bull_call_spread",
            name: "Bull Call Spread",
            category: "Bullish",
            risk: "Defined Risk",
            flow: "Debit Spread",
            shape: "bull-call-spread",
            description: "Buy ATM Call + Sell OTM Call (+1 strike). Lower entry debit with strictly capped risk.",
            legs: compact([makeLeg(0, "CALL", "BUY"), makeLeg(1, "CALL", "SELL")]),
        },
        {
            id: "bull_put_spread",
            name: "Bull Put Spread",
            category: "Bullish",
            risk: "Defined Risk",
            flow: "Credit Spread",
            shape: "bull-put-spread",
            description: "Sell ATM Put + Buy OTM Put (-1 strike). Income strategy that profits if coin stays flat or moves up.",
            legs: compact([makeLeg(0, "PUT", "SELL"), makeLeg(-1, "PUT", "BUY")]),
        },
        {
            id: "covered_call",
            name: "Covered Call (Future + Call)",
            category: "Bullish",
            subCategory: "With Future",
            hasFuture: true,
            risk: "Capped Risk",
            flow: "Income Generation",
            shape: "sell-call",
            description: "Buy Perpetual Future + Sell OTM Call (+2 strikes). Generates steady yield while hedging upside target.",
            legs: compact([makeFutureLeg("BUY"), makeLeg(2, "CALL", "SELL")]),
        },
        {
            id: "long_call",
            name: "Long Call (Buy Call)",
            category: "Bullish",
            risk: "Defined Risk",
            flow: "Net Debit",
            shape: "buy-call",
            description: "Buy single ATM Call option. Unlimited upside potential with maximum loss strictly limited to premium paid.",
            legs: compact([makeLeg(0, "CALL", "BUY")]),
        },
        {
            id: "long_synthetic_future",
            name: "Long Synthetic Future",
            category: "Bullish",
            risk: "Undefined Risk",
            flow: "Zero Cost / Net Delta",
            shape: "long-synthetic-future",
            description: "Buy ATM Call + Sell ATM Put. Creates a synthetic long position matching 100% futures exposure.",
            legs: compact([makeLeg(0, "CALL", "BUY"), makeLeg(0, "PUT", "SELL")]),
        },
        {
            id: "bull_condor",
            name: "Bull Condor",
            category: "Bullish",
            risk: "Defined Risk",
            flow: "Debit Spread",
            shape: "bull-condor",
            description: "Buy ITM Call (-1), Sell ITM Call (0), Sell OTM Call (+1), Buy OTM Call (+2). Moderate upside zone.",
            legs: compact([
                makeLeg(-1, "CALL", "BUY"),
                makeLeg(0, "CALL", "SELL"),
                makeLeg(1, "CALL", "SELL"),
                makeLeg(2, "CALL", "BUY"),
            ]),
        },

        // ================================================================
        // 2. BEARISH STRATEGIES
        // ================================================================
        {
            id: "bear_put_spread",
            name: "Bear Put Spread",
            category: "Bearish",
            risk: "Defined Risk",
            flow: "Debit Spread",
            shape: "bear-put-spread",
            description: "Buy ATM Put + Sell OTM Put (-1 strike). Capitalizes on downside moves with capped capital exposure.",
            legs: compact([makeLeg(0, "PUT", "BUY"), makeLeg(-1, "PUT", "SELL")]),
        },
        {
            id: "bear_call_spread",
            name: "Bear Call Spread",
            category: "Bearish",
            risk: "Defined Risk",
            flow: "Credit Spread",
            shape: "bear-call-spread",
            description: "Sell ATM Call + Buy OTM Call (+1 strike). Premium harvesting strategy if crypto remains below strike.",
            legs: compact([makeLeg(0, "CALL", "SELL"), makeLeg(1, "CALL", "BUY")]),
        },
        {
            id: "protective_put",
            name: "Protective Put (Future + Put)",
            category: "Bearish",
            subCategory: "With Future",
            hasFuture: true,
            risk: "Fully Hedged",
            flow: "Insurance Debit",
            shape: "buy-put",
            description: "Buy Perpetual Future + Buy ATM Put. Protects against downside crypto crashes while maintaining long exposure.",
            legs: compact([makeFutureLeg("BUY"), makeLeg(0, "PUT", "BUY")]),
        },
        {
            id: "long_put",
            name: "Long Put (Buy Put)",
            category: "Bearish",
            risk: "Defined Risk",
            flow: "Net Debit",
            shape: "buy-put",
            description: "Buy single ATM Put option. Profits expand as underlying crashes, with loss strictly capped at premium.",
            legs: compact([makeLeg(0, "PUT", "BUY")]),
        },
        {
            id: "short_synthetic_future",
            name: "Short Synthetic Future",
            category: "Bearish",
            risk: "Undefined Risk",
            flow: "Zero Cost / Delta -1.0",
            shape: "short-synthetic-future",
            description: "Sell ATM Call + Buy ATM Put. Replicates a 1.0 delta short future position without financing fees.",
            legs: compact([makeLeg(0, "CALL", "SELL"), makeLeg(0, "PUT", "BUY")]),
        },
        {
            id: "bear_condor",
            name: "Bear Condor",
            category: "Bearish",
            risk: "Defined Risk",
            flow: "Debit Spread",
            shape: "bear-condor",
            description: "Buy OTM Put (-2), Sell OTM Put (-1), Sell ITM Put (0), Buy ITM Put (+1). Downside target plateau.",
            legs: compact([
                makeLeg(-2, "PUT", "BUY"),
                makeLeg(-1, "PUT", "SELL"),
                makeLeg(0, "PUT", "SELL"),
                makeLeg(1, "PUT", "BUY"),
            ]),
        },

        // ================================================================
        // 3. NEUTRAL / RANGE-BOUND STRATEGIES (DELTA EXCHANGE'S TOP VOLUME)
        // ================================================================
        {
            id: "short_straddle",
            name: "Short Straddle (Daily Crypto Classic)",
            category: "Neutral",
            risk: "Undefined Risk",
            flow: "Max Credit",
            shape: "short-straddle",
            badge: "HOT",
            description: "Sell ATM Call + Sell ATM Put. One of the most popular daily BTC/ETH strategies. Collects maximum double premium.",
            legs: compact([makeLeg(0, "CALL", "SELL"), makeLeg(0, "PUT", "SELL")]),
        },
        {
            id: "short_strangle",
            name: "Short Strangle",
            category: "Neutral",
            risk: "Undefined Risk",
            flow: "High Credit",
            shape: "short-strangle",
            description: "Sell OTM Call (+1) + Sell OTM Put (-1). Wide breakeven boundaries, ideal for sideways consolidation.",
            legs: compact([makeLeg(1, "CALL", "SELL"), makeLeg(-1, "PUT", "SELL")]),
        },
        {
            id: "iron_condor",
            name: "Iron Condor (4-Leg Safe Range)",
            category: "Neutral",
            risk: "Defined Risk",
            flow: "Net Credit",
            shape: "short-iron-condor",
            badge: "POPULAR",
            description: "Buy OTM Put (-2) + Sell OTM Put (-1) + Sell OTM Call (+1) + Buy OTM Call (+2). Fully defined risk range income.",
            legs: compact([
                makeLeg(-2, "PUT", "BUY"),
                makeLeg(-1, "PUT", "SELL"),
                makeLeg(1, "CALL", "SELL"),
                makeLeg(2, "CALL", "BUY"),
            ]),
        },
        {
            id: "iron_butterfly",
            name: "Iron Butterfly",
            category: "Neutral",
            risk: "Defined Risk",
            flow: "Net Credit",
            shape: "short-iron-butterfly",
            description: "Buy OTM Put (-2) + Sell ATM Put + Sell ATM Call + Buy OTM Call (+2). Maximum peak profit centered at ATM.",
            legs: compact([
                makeLeg(-2, "PUT", "BUY"),
                makeLeg(0, "PUT", "SELL"),
                makeLeg(0, "CALL", "SELL"),
                makeLeg(2, "CALL", "BUY"),
            ]),
        },
        {
            id: "jade_lizard",
            name: "Jade Lizard (No Upside Risk)",
            category: "Neutral",
            risk: "Downside Only",
            flow: "Net Credit",
            shape: "jade-lizard",
            description: "Sell OTM Put (-2) + Sell OTM Call (+1) + Buy OTM Call (+2). Total credit exceeds spread width, eliminating upside risk.",
            legs: compact([
                makeLeg(-2, "PUT", "SELL"),
                makeLeg(1, "CALL", "SELL"),
                makeLeg(2, "CALL", "BUY"),
            ]),
        },

        // ================================================================
        // 4. VOLATILE / BIG MOVE STRATEGIES
        // ================================================================
        {
            id: "long_straddle",
            name: "Long Straddle (CPI / FOMC Breakout)",
            category: "Volatile",
            risk: "Defined Risk",
            flow: "Net Debit",
            shape: "long-straddle",
            description: "Buy ATM Call + Buy ATM Put. High profit if Bitcoin makes a massive directional breakout in either direction.",
            legs: compact([makeLeg(0, "CALL", "BUY"), makeLeg(0, "PUT", "BUY")]),
        },
        {
            id: "long_strangle",
            name: "Long Strangle (Cheaper Breakout)",
            category: "Volatile",
            risk: "Defined Risk",
            flow: "Low Debit",
            shape: "long-strangle",
            description: "Buy OTM Call (+1) + Buy OTM Put (-1). Cheaper entry cost for volatile unexpected crypto news events.",
            legs: compact([makeLeg(1, "CALL", "BUY"), makeLeg(-1, "PUT", "BUY")]),
        },
        {
            id: "call_ratio_spread",
            name: "Call Ratio Spread (1x2)",
            category: "Volatile",
            risk: "Undefined Upside",
            flow: "Credit / Low Debit",
            shape: "call-ratio-spread",
            description: "Buy 1 ATM Call + Sell 2 OTM Calls (+1). Profits handsomely on moderate upside while minimizing premium decay.",
            legs: compact([makeLeg(0, "CALL", "BUY", 1), makeLeg(1, "CALL", "SELL", 2)]),
        },

        // ================================================================
        // 5. DIRECT FUTURES TRADING
        // ================================================================
        {
            id: "perpetual_future_long",
            name: "Perpetual Future Long (100x)",
            category: "Bullish",
            subCategory: "With Future",
            hasFuture: true,
            risk: "Leveraged Margin",
            flow: "100x Leverage",
            shape: "buy-call",
            badge: "FUTURE",
            description: `Go 100% Long on ${selectedCoin} Perpetual Futures at mark price. Linear upside with Delta = +1.0.`,
            legs: compact([makeFutureLeg("BUY")]),
        },
        {
            id: "perpetual_future_short",
            name: "Perpetual Future Short (100x)",
            category: "Bearish",
            subCategory: "With Future",
            hasFuture: true,
            risk: "Leveraged Margin",
            flow: "100x Leverage",
            shape: "buy-put",
            badge: "FUTURE",
            description: `Go 100% Short on ${selectedCoin} Perpetual Futures at mark price. Linear downside with Delta = -1.0.`,
            legs: compact([makeFutureLeg("SELL")]),
        },
    ];
}

export default function CryptoPresetStrategies({
    chainData,
    atmStrike,
    selectedCoin,
    currentCoinConfig,
    onApply,
    bare = false,
    onClose,
}) {
    const [selectedCategory, setSelectedCategory] = useState("All");
    const [searchQuery, setSearchQuery] = useState("");

    const presets = useMemo(() => {
        return buildCryptoPresets({ chainData, atmStrike, selectedCoin, currentCoinConfig });
    }, [chainData, atmStrike, selectedCoin, currentCoinConfig]);

    const filteredPresets = useMemo(() => {
        return presets.filter((p) => {
            const matchesCat =
                selectedCategory === "All" ||
                p.category === selectedCategory ||
                (selectedCategory === "With Future" && (p.hasFuture || p.subCategory === "With Future"));

            const q = searchQuery.toLowerCase().trim();
            const matchesSearch =
                !q ||
                p.name.toLowerCase().includes(q) ||
                p.description.toLowerCase().includes(q) ||
                p.category.toLowerCase().includes(q) ||
                (p.legs || []).some((l) => l.symbol?.toLowerCase().includes(q) || String(l.strike).includes(q));

            return matchesCat && matchesSearch;
        });
    }, [presets, selectedCategory, searchQuery]);

    const handleApply = (preset) => {
        if (!preset.legs || preset.legs.length === 0) return;
        if (onApply) onApply(preset.legs);
        if (onClose) onClose();
    };

    return (
        <div className={`flex flex-col h-full ${bare ? "bg-[#11141f]" : "bg-[#0e121b] text-white"}`}>
            {/* Header Toolbar */}
            <div className="p-3.5 border-b border-[#3a4560] bg-[#141926]/80 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    <div className="p-1.5 rounded-[5px] bg-amber-500/20 text-amber-300 border border-amber-500/40">
                        <FiZap size={16} />
                    </div>
                    <div>
                        <h3 className="text-xs font-bold text-white flex items-center gap-1.5">
                            Ready-Made Crypto Strategies
                            <span className="text-[0.625rem] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-mono font-semibold">
                                {selectedCoin} · Bazaar Sync Crypto
                            </span>
                        </h3>
                        <p className="text-[0.625rem] text-gray-400 mt-0.5">
                            1-Click multi-leg options & perpetual futures presets mapped to live strikes & premiums
                        </p>
                    </div>
                </div>

                {/* Search Bar */}
                <div className="relative flex-1 sm:max-w-xs min-w-[180px]">
                    <FiSearch size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search strategies (e.g. condor, future, straddle)..."
                        className="w-full pl-8 pr-2.5 py-1.5 rounded-[5px] bg-[#0b0e14] border border-[#3a4560] text-xs text-white placeholder-gray-500 focus:outline-none focus:border-amber-500/70"
                    />
                </div>
            </div>

            {/* Category Filter Pills */}
            <div className="px-3.5 py-2 border-b border-[#3a4560] bg-[#11141f] flex items-center gap-1.5 overflow-x-auto scrollbar-none">
                {CATEGORIES.map((cat) => {
                    const active = selectedCategory === cat;
                    return (
                        <button
                            key={cat}
                            type="button"
                            onClick={() => setSelectedCategory(cat)}
                            className={`px-3 py-1 rounded-[5px] text-xs font-bold whitespace-nowrap transition cursor-pointer border ${
                                active
                                    ? "bg-amber-500 text-black border-amber-400 font-extrabold shadow-sm"
                                    : "bg-[#151926] text-gray-400 hover:text-white border-[#3a4560] hover:border-gray-500"
                            }`}
                        >
                            {cat}
                        </button>
                    );
                })}
            </div>

            {/* Preset Cards Grid */}
            <div className="flex-1 overflow-y-auto p-3.5 custom-scrollbar">
                {filteredPresets.length === 0 ? (
                    <div className="py-12 text-center text-xs text-gray-400">
                        No strategies found matching "{searchQuery}". Try selecting another category.
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {filteredPresets.map((preset) => {
                            const isBullish = preset.category === "Bullish";
                            const isBearish = preset.category === "Bearish";
                            const isNeutral = preset.category === "Neutral";

                            return (
                                <div
                                    key={preset.id}
                                    className="rounded-[6px] bg-[#141926] border border-[#3a4560] hover:border-amber-500/60 p-3.5 flex flex-col justify-between transition-all group shadow-sm hover:shadow-md"
                                >
                                    <div>
                                        {/* Top Header & Badges */}
                                        <div className="flex items-start justify-between gap-2 mb-2">
                                            <div>
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                    <h4 className="text-xs font-bold text-white group-hover:text-amber-300 transition-colors">
                                                        {preset.name}
                                                    </h4>
                                                    {preset.badge && (
                                                        <span className="text-[0.5625rem] px-1 py-0.2 rounded font-mono font-extrabold bg-amber-500 text-black">
                                                            {preset.badge}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-1.5 mt-1 flex-wrap text-[0.625rem]">
                                                    <span
                                                        className={`px-1.5 py-0.2 rounded font-bold border ${
                                                            isBullish
                                                                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                                                                : isBearish
                                                                ? "bg-rose-500/15 text-rose-300 border-rose-500/40"
                                                                : isNeutral
                                                                ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/40"
                                                                : "bg-purple-500/15 text-purple-300 border-purple-500/40"
                                                        }`}
                                                    >
                                                        {preset.category}
                                                    </span>
                                                    <span className="px-1.5 py-0.2 rounded font-mono text-gray-400 bg-black/40 border border-[#3a4560]">
                                                        {preset.risk}
                                                    </span>
                                                    <span className="px-1.5 py-0.2 rounded font-mono text-amber-300/80 bg-amber-500/10 border border-amber-500/20">
                                                        {preset.flow}
                                                    </span>
                                                </div>
                                            </div>

                                            {/* Mini Payoff Icon preview */}
                                            {preset.shape && (
                                                <div className="w-16 h-10 shrink-0 bg-[#0c1017] rounded p-1 border border-[#252b3d] flex items-center justify-center">
                                                    <PayoffIcon shape={preset.shape} />
                                                </div>
                                            )}
                                        </div>

                                        <p className="text-[0.6875rem] text-gray-400 mb-3 line-clamp-2">
                                            {preset.description}
                                        </p>

                                        {/* Legs Breakdown */}
                                        <div className="space-y-1 mb-3 pt-2 border-t border-[#252b3d]">
                                            <div className="text-[0.625rem] font-bold uppercase tracking-wider text-gray-400 flex items-center justify-between">
                                                <span>Planned Legs ({preset.legs.length})</span>
                                                <span className="font-mono text-gray-400">Mark Price</span>
                                            </div>
                                            {preset.legs.map((leg, idx) => (
                                                <div
                                                    key={idx}
                                                    className="flex items-center justify-between text-[0.6875rem] font-mono px-2 py-1 rounded bg-[#0b0e14] border border-[#252b3d]"
                                                >
                                                    <div className="flex items-center gap-1.5 min-w-0">
                                                        <span
                                                            className={`px-1 py-0.2 rounded text-[0.5625rem] font-extrabold ${
                                                                leg.action === "BUY"
                                                                    ? "bg-emerald-500/20 text-emerald-400"
                                                                    : "bg-rose-500/20 text-rose-400"
                                                            }`}
                                                        >
                                                            {leg.action}
                                                        </span>
                                                        <span className="text-gray-300 truncate">
                                                            {leg.type === "FUT"
                                                                ? `${selectedCoin} Perpetual Future`
                                                                : `${leg.strike} ${leg.type}`}
                                                        </span>
                                                    </div>
                                                    <span className="text-white font-bold ml-2 shrink-0">
                                                        ${formatPrice(leg.price)}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>

                                    {/* Action Button */}
                                    <button
                                        type="button"
                                        onClick={() => handleApply(preset)}
                                        className="w-full mt-2 py-2 px-3 rounded-[5px] bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-black font-extrabold text-xs shadow-md transition flex items-center justify-center gap-1.5 cursor-pointer"
                                    >
                                        <span>Apply & Trade Strategy</span>
                                        <FiArrowRight size={13} />
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
