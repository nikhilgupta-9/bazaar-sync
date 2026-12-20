import React from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { subscribeLiveTicks } from "../services/liveSocket";
import { fetchOptionChain } from "../services/optionChainApi";
import { formatPrice, formatPercent } from "../utils/format";
import { SymbolLogo } from "../utils/symbolIcons";

// Null, never a fabricated/guessed price — a dash in the UI until the REST
// seed load (real data, see below) or a live tick frame fills it in.
const EMPTY_INDICES = [
    { symbol: "NIFTY", name: "NIFTY 50", price: null, change: null, pChange: null },
    { symbol: "BANKNIFTY", name: "BANK NIFTY", price: null, change: null, pChange: null },
    { symbol: "FINNIFTY", name: "FIN NIFTY", price: null, change: null, pChange: null },
    { symbol: "INDIAVIX", name: "INDIA VIX", price: null, change: null, pChange: null },
];

const TICKER_SYMBOLS = ["NIFTY", "BANKNIFTY", "FINNIFTY"];
const REST_REFRESH_MS = 30000;

export default function MarketTickerBar() {
    const [indices, setIndices] = useState(EMPTY_INDICES);

    // REST is the source of truth here — it already computes real
    // spotChange/spotChangePercent/vixChangePercent server-side from the
    // actual previous close (optionChainController.js), unlike the old
    // client-side "diff vs last render" math this bar used to do, which
    // reset to a fake baseline on every page load. Polled every 30s as a
    // fallback for when the live socket isn't streaming (market closed, no
    // Angel One worker in this environment, etc.) — never shown as fake data.
    useEffect(() => {
        let cancelled = false;

        const loadReal = async () => {
            const results = await Promise.all(
                TICKER_SYMBOLS.map((sym) => fetchOptionChain(sym).catch(() => null))
            );
            if (cancelled) return;
            setIndices((prev) =>
                prev.map((item) => {
                    if (item.symbol === "INDIAVIX") {
                        const withVix = results.find((r) => r && r.vix != null);
                        if (!withVix) return item;
                        return {
                            ...item,
                            price: withVix.vix,
                            change:
                                withVix.vixPrevClose != null
                                    ? Number((withVix.vix - withVix.vixPrevClose).toFixed(2))
                                    : null,
                            pChange: withVix.vixChangePercent ?? null,
                        };
                    }
                    const idx = TICKER_SYMBOLS.indexOf(item.symbol);
                    const r = results[idx];
                    if (!r || r.spotPrice == null) return item;
                    return {
                        ...item,
                        price: r.spotPrice,
                        change: r.spotChange ?? null,
                        pChange: r.spotChangePercent ?? null,
                    };
                })
            );
        };

        loadReal();
        const interval = setInterval(loadReal, REST_REFRESH_MS);

        const unsubs = TICKER_SYMBOLS.map((sym) =>
            subscribeLiveTicks(sym, (frame) => {
                if (!frame) return;
                setIndices((prev) =>
                    prev.map((item) => {
                        if (item.symbol === sym && frame.spotPrice != null) {
                            const prevPrice = item.price;
                            const diff = prevPrice != null ? frame.spotPrice - prevPrice : null;
                            return {
                                ...item,
                                price: frame.spotPrice,
                                change: diff != null && diff !== 0 ? diff : item.change,
                                pChange:
                                    diff != null && diff !== 0 && prevPrice > 0
                                        ? (diff / prevPrice) * 100
                                        : item.pChange,
                            };
                        }
                        if (item.symbol === "INDIAVIX" && frame.vix != null) {
                            return {
                                ...item,
                                price: frame.vix,
                            };
                        }
                        return item;
                    })
                );
            })
        );

        return () => {
            cancelled = true;
            clearInterval(interval);
            unsubs.forEach((unsub) => unsub && unsub());
        };
    }, []);

    return (
        <div className="bg-gray-900 text-gray-200 text-xs py-1.5 px-4 lg:py-0.5 border-b border-gray-800 overflow-x-auto no-scrollbar select-none">
            <div className="max-w-[1600px] mx-auto flex items-center justify-between gap-6">
                <div className="flex items-center gap-6 shrink-0">
                    <span className="flex items-center gap-1.5 text-[0.6875rem] font-semibold tracking-wider text-gray-400 uppercase">
                        <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                        Market Pulse
                    </span>
                    <div className="flex items-center gap-6">
                        {indices.map((idx) => {
                            const hasChange = idx.change != null;
                            const isPositive = hasChange && idx.change >= 0;
                            const isVix = idx.symbol === "INDIAVIX";
                            return (
                                <Link
                                    key={idx.symbol}
                                    to={isVix ? "/option-chain/nifty" : `/option-chain/${idx.symbol.toLowerCase()}`}
                                    className="flex items-center gap-2 hover:text-white transition-colors group"
                                >
                                    <SymbolLogo symbol={idx.symbol} size="xs" />
                                    <span className="font-medium text-gray-300 group-hover:text-emerald-400">{idx.name}</span>
                                    <span className="font-semibold tabular-nums text-white font-mono">{formatPrice(idx.price)}</span>
                                    <span
                                        className={`flex items-center text-[0.6875rem] tabular-nums font-medium font-mono ${
                                            !hasChange ? "text-gray-500" : isPositive ? "text-emerald-400" : "text-rose-400"
                                        }`}
                                    >
                                        {hasChange ? `${isPositive ? "+" : ""}${idx.change.toFixed(2)}` : "-"} ({formatPercent(idx.pChange)})
                                    </span>
                                </Link>
                            );
                        })}
                    </div>
                </div>

                <div className="hidden lg:flex items-center gap-4 text-[0.6875rem] text-gray-400">
                    <Link to="/pricing" className="text-amber-400 hover:text-amber-300 font-medium">
                        ✦ Upgrade to Pro
                    </Link>
                </div>
            </div>
        </div>
    );
}
