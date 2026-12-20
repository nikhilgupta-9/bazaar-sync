import React from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { subscribeLiveTicks } from "../services/liveSocket";
import { fetchIndexQuotes } from "../services/optionChainApi";
import { formatPrice, formatPercent } from "../utils/format";
import { SymbolLogo } from "../utils/symbolIcons";

// Null, never a fabricated/guessed price — a dash in the UI until the REST
// seed load (real data, see below) or a live tick frame fills it in.
const EMPTY_INDICES = [
    { symbol: "NIFTY", name: "NIFTY 50", price: null, change: null, pChange: null },
    { symbol: "BANKNIFTY", name: "BANK NIFTY", price: null, change: null, pChange: null },
    { symbol: "FINNIFTY", name: "FIN NIFTY", price: null, change: null, pChange: null },
    { symbol: "MIDCPNIFTY", name: "MIDCAP NIFTY", price: null, change: null, pChange: null },
    { symbol: "NIFTYNXT50", name: "NIFTY NEXT 50", price: null, change: null, pChange: null },
    { symbol: "SENSEX", name: "SENSEX", price: null, change: null, pChange: null },
    { symbol: "BANKEX", name: "BANKEX", price: null, change: null, pChange: null },
    { symbol: "INDIAVIX", name: "INDIA VIX", price: null, change: null, pChange: null },
];

// Of the 8, only these 3 ever get a live-ticking "latestTicks" socket frame
// (the worker's token-budget only truly live-subscribes NIFTY/BANKNIFTY/
// FINNIFTY's own option chains — see CLAUDE.md Gotcha #14). The rest stay
// on the REST poll below; that's correct, not a gap.
const LIVE_SOCKET_SYMBOLS = ["NIFTY", "BANKNIFTY", "FINNIFTY"];
const REST_REFRESH_MS = 15000;

function TickerItem({ idx }) {
    const hasChange = idx.change != null;
    const isPositive = hasChange && idx.change >= 0;
    const isVix = idx.symbol === "INDIAVIX";
    return (
        <Link
            to={isVix ? "/option-chain/nifty" : `/option-chain/${idx.symbol.toLowerCase()}`}
            className="flex items-center gap-2 hover:text-white transition-colors group shrink-0 px-5"
        >
            <SymbolLogo symbol={idx.symbol} size="xs" />
            <span className="font-medium text-gray-300 group-hover:text-emerald-400 whitespace-nowrap">{idx.name}</span>
            <span className="font-semibold tabular-nums text-white font-mono whitespace-nowrap">{formatPrice(idx.price)}</span>
            <span
                className={`flex items-center text-[0.6875rem] tabular-nums font-medium font-mono whitespace-nowrap ${
                    !hasChange ? "text-gray-500" : isPositive ? "text-emerald-400" : "text-rose-400"
                }`}
            >
                {hasChange ? `${isPositive ? "+" : ""}${idx.change.toFixed(2)}` : "-"} ({formatPercent(idx.pChange)})
            </span>
        </Link>
    );
}

export default function MarketTickerBar() {
    const [indices, setIndices] = useState(EMPTY_INDICES);

    // REST is the source of truth here — getIndexQuotes (server side)
    // computes change/changePercent off the real previous close for every
    // index, vs the old client-side "diff vs last render" math this bar
    // used to do, which reset to a fake baseline on every page load.
    // Polled every 15s as a fallback for when the live socket isn't
    // streaming (market closed, no Angel One worker in this environment,
    // etc.) — never shown as fake data.
    useEffect(() => {
        let cancelled = false;

        const loadReal = async () => {
            const res = await fetchIndexQuotes().catch(() => null);
            if (cancelled || !res?.indices) return;
            const bySymbol = new Map(res.indices.map((r) => [r.symbol, r]));
            setIndices((prev) =>
                prev.map((item) => {
                    const r = bySymbol.get(item.symbol);
                    if (!r || r.price == null) return item;
                    return { ...item, price: r.price, change: r.change ?? null, pChange: r.changePercent ?? null };
                })
            );
        };

        loadReal();
        const interval = setInterval(loadReal, REST_REFRESH_MS);

        const unsubs = LIVE_SOCKET_SYMBOLS.map((sym) =>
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
                            return { ...item, price: frame.vix };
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

    // Duplicated once so the CSS marquee (translateX 0 -> -50%) loops
    // seamlessly with no visible jump/gap at the loop point.
    const marqueeItems = [...indices, ...indices];

    return (
        <div className="bg-gray-900 text-gray-200 text-xs py-1.5 lg:py-1 border-b border-gray-800 select-none overflow-hidden">
            <div className="market-ticker-track flex items-center w-max">
                {marqueeItems.map((idx, i) => (
                    <TickerItem key={`${idx.symbol}-${i}`} idx={idx} />
                ))}
            </div>
            <style>{`
                @keyframes market-ticker-scroll {
                    from { transform: translateX(0); }
                    to { transform: translateX(-50%); }
                }
                .market-ticker-track {
                    animation: market-ticker-scroll 45s linear infinite;
                }
                .market-ticker-track:hover {
                    animation-play-state: paused;
                }
                @media (prefers-reduced-motion: reduce) {
                    .market-ticker-track {
                        animation: none;
                        overflow-x: auto;
                    }
                }
            `}</style>
        </div>
    );
}
