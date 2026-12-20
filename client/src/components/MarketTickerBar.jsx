import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiBarChart2 } from "react-icons/fi";
import { subscribeLiveTicks } from "../services/liveSocket";
import { fetchIndexQuotes } from "../services/optionChainApi";
import { formatPrice, formatPercent } from "../utils/format";
import { SymbolLogo } from "../utils/symbolIcons";

// Null, never a fabricated/guessed price — a dash in the UI until the REST
// seed load (real data, see below) or a live tick frame fills it in.
const EMPTY_INDICES = [
    { symbol: "NIFTY", name: "NIFTY 50", price: null, prevClose: null, change: null, pChange: null },
    { symbol: "BANKNIFTY", name: "BANK NIFTY", price: null, prevClose: null, change: null, pChange: null },
    { symbol: "FINNIFTY", name: "FIN NIFTY", price: null, prevClose: null, change: null, pChange: null },
    { symbol: "MIDCPNIFTY", name: "MIDCAP NIFTY", price: null, prevClose: null, change: null, pChange: null },
    { symbol: "NIFTYNXT50", name: "NIFTY NEXT 50", price: null, prevClose: null, change: null, pChange: null },
    { symbol: "SENSEX", name: "SENSEX", price: null, prevClose: null, change: null, pChange: null },
    { symbol: "BANKEX", name: "BANKEX", price: null, prevClose: null, change: null, pChange: null },
    { symbol: "INDIAVIX", name: "INDIA VIX", price: null, prevClose: null, change: null, pChange: null },
];

// Of the 8, only these 3 ever get a live-ticking "latestTicks" socket frame
// (the worker's token-budget only truly live-subscribes NIFTY/BANKNIFTY/
// FINNIFTY's own option chains — see CLAUDE.md Gotcha #14). The rest stay
// on the REST poll below; that's correct, not a gap.
const LIVE_SOCKET_SYMBOLS = ["NIFTY", "BANKNIFTY", "FINNIFTY"];
const REST_REFRESH_MS = 15000;

function TickerItem({ idx, onOpenChart }) {
    const hasChange = idx.change != null;
    const isPositive = hasChange && idx.change >= 0;
    const chartUrl = `/historical-chart?symbol=${encodeURIComponent(idx.symbol)}`;
    return (
        <div className="relative z-10 flex items-center gap-2 hover:bg-gray-800/80 rounded-md transition-colors group shrink-0 px-4 py-0.5 select-none">
            <SymbolLogo symbol={idx.symbol} size="xs" />
            <span className="font-semibold text-gray-200 whitespace-nowrap">{idx.name}</span>
            <span className="font-bold tabular-nums text-white whitespace-nowrap">{formatPrice(idx.price)}</span>
            <span
                className={`flex items-center text-[0.75rem] tabular-nums font-semibold whitespace-nowrap ${
                    !hasChange ? "text-gray-400" : isPositive ? "text-emerald-400" : "text-rose-400"
                }`}
            >
                {hasChange ? `${isPositive ? "+" : ""}${idx.change.toFixed(2)}` : "—"} ({formatPercent(idx.pChange)})
            </span>
            <button
                type="button"
                onClick={(e) => {
                    e.stopPropagation();
                    onOpenChart(chartUrl);
                }}
                title={`Open ${idx.name} Candlestick Chart`}
                aria-label={`Open ${idx.name} Candlestick Chart`}
                className="inline-flex h-5 w-5 items-center justify-center rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/50 hover:bg-emerald-500 hover:text-white transition-all cursor-pointer opacity-0 scale-90 group-hover:opacity-100 group-hover:scale-100 focus-visible:opacity-100 focus-visible:scale-100"
            >
                <FiBarChart2 size={12} strokeWidth={2.5} />
            </button>
        </div>
    );
}

export default function MarketTickerBar() {
    const navigate = useNavigate();
    const [indices, setIndices] = useState(EMPTY_INDICES);
    const [paused, setPaused] = useState(false);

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
                    return {
                        ...item,
                        price: r.price,
                        prevClose: r.prevClose ?? item.prevClose ?? null,
                        change: r.change ?? null,
                        pChange: r.changePercent ?? null,
                    };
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
                            const spot = Number(frame.spotPrice);
                            const base = item.prevClose != null && item.prevClose > 0 ? item.prevClose : null;
                            const diff = base != null ? Number((spot - base).toFixed(2)) : item.change;
                            const pct = base != null ? Number((((spot - base) / base) * 100).toFixed(2)) : item.pChange;
                            return { ...item, price: spot, change: diff, pChange: pct };
                        }
                        if (item.symbol === "INDIAVIX" && frame.vix != null) {
                            const vix = Number(frame.vix);
                            const base = item.prevClose != null && item.prevClose > 0 ? item.prevClose : null;
                            const diff = base != null ? Number((vix - base).toFixed(2)) : item.change;
                            const pct = base != null ? Number((((vix - base) / base) * 100).toFixed(2)) : item.pChange;
                            return { ...item, price: vix, change: diff, pChange: pct };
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
        <div
            className="relative z-[60] bg-gray-900 text-gray-100 text-xs py-1.5 border-b border-gray-800 select-none overflow-hidden"
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onTouchStart={() => setPaused(true)}
            onTouchEnd={() => setPaused(false)}
        >
            <div
                className="market-ticker-track flex items-center gap-2 w-max"
                style={{ animationPlayState: paused ? "paused" : "running" }}
            >
                {marqueeItems.map((idx, i) => (
                    <TickerItem key={`${idx.symbol}-${i}`} idx={idx} onOpenChart={(url) => navigate(url)} />
                ))}
            </div>
            <style>{`
                @keyframes market-ticker-scroll {
                    from { transform: translateX(0); }
                    to { transform: translateX(-50%); }
                }
                .market-ticker-track {
                    animation: market-ticker-scroll 48s linear infinite;
                    will-change: transform;
                }
                .market-ticker-track:hover,
                .market-ticker-track:active,
                .market-ticker-track:focus-within {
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
