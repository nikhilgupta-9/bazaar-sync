import { useEffect, useState, useRef } from "react";
import { FiSearch, FiX, FiChevronDown } from "react-icons/fi";
import { optionTicker, formatReadableContract } from "../lib/tvDatafeed";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5001";

const SEARCH_TABS = [
    { id: "", label: "All" },
    { id: "index", label: "Index" },
    { id: "stock", label: "Stock" },
    { id: "option", label: "Option Chain" },
    { id: "future", label: "Futures" },
    { id: "crypto", label: "Crypto" },
];

const FNO_UNDERLYINGS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"];

export default function SymbolSearchModal({ open, currentSymbol = "NIFTY", onClose, onSelect }) {
    const [tab, setTab] = useState("");
    const [query, setQuery] = useState("");
    const [results, setResults] = useState([]);
    const [loading, setLoading] = useState(false);

    // Interactive Option Chain builder state
    const [chainUnd, setChainUnd] = useState("NIFTY");
    const [chainExpiry, setChainExpiry] = useState("");
    const [chainData, setChainData] = useState(null);
    const [chainLoading, setChainLoading] = useState(false);
    const [expMenuOpen, setExpMenuOpen] = useState(false);

    const inputRef = useRef(null);

    useEffect(() => {
        if (!open) return;
        setQuery("");
        setExpMenuOpen(false);
        const timer = setTimeout(() => inputRef.current?.focus(), 40);
        const baseUnd = String(currentSymbol || "NIFTY").toUpperCase().split("_")[0];
        if (FNO_UNDERLYINGS.includes(baseUnd)) {
            setChainUnd(baseUnd);
        }
        return () => clearTimeout(timer);
    }, [open, currentSymbol]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e) => {
            if (e.key === "Escape") onClose?.();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open, onClose]);

    // Fetch live search results for All / Index / Stock / Futures / Crypto or typed Option queries
    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        const handle = setTimeout(async () => {
            setLoading(true);
            try {
                const params = new URLSearchParams({
                    query: query.trim(),
                    type: tab,
                    limit: "40",
                });
                const res = await fetch(`${API_URL}/api/tv/search?${params}`);
                const data = res.ok ? await res.json() : [];
                if (!cancelled) setResults(Array.isArray(data) ? data : []);
            } catch {
                if (!cancelled) setResults([]);
            } finally {
                if (!cancelled) setLoading(false);
            }
        }, 140);
        return () => {
            cancelled = true;
            clearTimeout(handle);
        };
    }, [open, query, tab]);

    // Fetch live Option Chain strikes when Option Chain tab is active
    useEffect(() => {
        if (!open || tab !== "option") return;
        let cancelled = false;
        setChainLoading(true);
        const expQs = chainExpiry ? `?expiry=${encodeURIComponent(chainExpiry)}` : "";
        fetch(`${API_URL}/api/option-chain/${encodeURIComponent(chainUnd)}${expQs}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                if (cancelled || !data) return;
                setChainData(data);
                if (!chainExpiry && data.selectedExpiry) {
                    setChainExpiry(data.selectedExpiry);
                }
            })
            .catch(() => {})
            .finally(() => {
                if (!cancelled) setChainLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [open, tab, chainUnd, chainExpiry]);

    if (!open) return null;

    const pickTicker = (ticker) => {
        if (!ticker) return;
        onSelect?.(ticker);
        onClose?.();
    };

    const handleSubmit = (e) => {
        e.preventDefault();
        if (results.length > 0) {
            pickTicker(results[0].ticker || results[0].symbol);
        } else if (query.trim()) {
            pickTicker(query.trim().toUpperCase());
        }
    };

    const expiries = chainData?.expiries || [];
    const activeExp = chainExpiry || chainData?.selectedExpiry || expiries[0] || "";
    const atm = Number(chainData?.atmStrike || 0);
    const strikeFilter = query.trim().toUpperCase();
    const chainRows = (chainData?.rows || [])
        .filter((r) => {
            if (!strikeFilter) return true;
            return String(r.strike).includes(strikeFilter);
        })
        .sort((a, b) => Math.abs(Number(a.strike) - atm) - Math.abs(Number(b.strike) - atm))
        .slice(0, 25)
        .sort((a, b) => Number(a.strike) - Number(b.strike));

    const typeBadgeCls = (t) => {
        if (t === "option") return "bg-blue-500/15 text-blue-600 dark:text-blue-400";
        if (t === "future") return "bg-purple-500/15 text-purple-600 dark:text-purple-400";
        if (t === "index") return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400";
        if (t === "crypto") return "bg-amber-500/15 text-amber-600 dark:text-amber-400";
        return "bg-surface-raised text-fg-muted";
    };

    return (
        <div
            className="fixed inset-0 z-[100] flex items-start justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-6 pt-12 sm:pt-16"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) onClose?.();
            }}
        >
            <div className="w-full max-w-2xl rounded-2xl border border-line bg-surface shadow-2xl overflow-hidden flex flex-col max-h-[82vh]">
                {/* Header */}
                <div className="flex items-center justify-between border-b border-line px-4 py-3">
                    <div>
                        <h3 className="text-sm font-bold text-fg">Symbol &amp; Option Chain Search</h3>
                        <p className="text-micro text-fg-subtle">
                            Active: <span className="font-mono tabular-nums font-semibold text-fg">{formatReadableContract(currentSymbol)}</span>
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close symbol search"
                        className="rounded-lg p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer"
                    >
                        <FiX size={16} />
                    </button>
                </div>

                {/* Search Input */}
                <form onSubmit={handleSubmit} className="border-b border-line px-4 py-2.5 bg-surface-muted/40">
                    <div className="relative flex items-center">
                        <FiSearch size={14} className="absolute left-3 text-fg-subtle pointer-events-none" />
                        <input
                            ref={inputRef}
                            type="text"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Search RELIANCE, NIFTY 25950 CE, BANKNIFTY PE, NIFTY FUT…"
                            className="w-full rounded-xl border border-line bg-surface py-2 pl-9 pr-3 text-xs font-medium text-fg placeholder-fg-subtle focus:border-blue-500 focus:outline-hidden"
                        />
                    </div>

                    {/* Category Tabs */}
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {SEARCH_TABS.map((t) => (
                            <button
                                key={t.id || "all"}
                                type="button"
                                onClick={() => setTab(t.id)}
                                className={`rounded-lg px-2.5 py-1 text-micro font-bold transition cursor-pointer ${
                                    tab === t.id
                                        ? "bg-blue-600 text-white"
                                        : "border border-line bg-surface text-fg-muted hover:text-fg hover:bg-surface-hover"
                                }`}
                            >
                                {t.label}
                            </button>
                        ))}
                    </div>
                </form>

                {/* Option Chain Quick Contract Picker when on Option Chain tab & no specific query or browsing */}
                {tab === "option" && !query.trim() ? (
                    <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1">
                                {FNO_UNDERLYINGS.map((u) => (
                                    <button
                                        key={u}
                                        type="button"
                                        onClick={() => {
                                            setChainUnd(u);
                                            setChainExpiry("");
                                        }}
                                        className={`rounded-lg px-2.5 py-1 text-micro font-mono tabular-nums font-bold transition cursor-pointer ${
                                            chainUnd === u
                                                ? "bg-emerald-600 text-white"
                                                : "border border-line bg-surface-muted text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        {u}
                                    </button>
                                ))}
                            </div>

                            {/* Custom Expiry Dropdown */}
                            <div className="relative">
                                <button
                                    type="button"
                                    onClick={() => setExpMenuOpen((v) => !v)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-muted px-2.5 py-1 text-micro font-mono tabular-nums font-bold text-fg hover:bg-surface-hover cursor-pointer"
                                >
                                    <span>Exp: {activeExp || "—"}</span>
                                    <FiChevronDown size={12} />
                                </button>
                                {expMenuOpen && expiries.length > 0 && (
                                    <div className="absolute right-0 top-full mt-1 z-30 w-40 max-h-56 overflow-y-auto rounded-xl border border-line bg-surface shadow-2xl p-1">
                                        {expiries.map((ex) => (
                                            <button
                                                key={ex}
                                                type="button"
                                                onClick={() => {
                                                    setChainExpiry(ex);
                                                    setExpMenuOpen(false);
                                                }}
                                                className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-micro font-mono tabular-nums cursor-pointer ${
                                                    ex === activeExp
                                                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-bold"
                                                        : "text-fg hover:bg-surface-hover"
                                                }`}
                                            >
                                                {ex}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        {chainLoading ? (
                            <div className="py-10 text-center text-xs text-fg-muted">Loading {chainUnd} option strikes…</div>
                        ) : chainRows.length === 0 ? (
                            <div className="py-10 text-center text-xs text-fg-muted">
                                Type a contract like <span className="font-mono tabular-nums font-bold">NIFTY 25950 CE</span> above to search stored option strikes.
                            </div>
                        ) : (
                            <div className="rounded-xl border border-line overflow-hidden">
                                <div className="grid grid-cols-3 bg-surface-muted/70 px-3 py-1.5 text-micro font-bold uppercase text-fg-subtle">
                                    <span>Call (CE)</span>
                                    <span className="text-center">Strike</span>
                                    <span className="text-right">Put (PE)</span>
                                </div>
                                <div className="divide-y divide-line max-h-80 overflow-y-auto">
                                    {chainRows.map((row) => {
                                        const isAtm = Number(row.strike) === atm;
                                        return (
                                            <div
                                                key={row.strike}
                                                className={`grid grid-cols-3 items-center px-3 py-1.5 text-xs ${
                                                    isAtm ? "bg-emerald-500/10" : "hover:bg-surface-hover/60"
                                                }`}
                                            >
                                                <div>
                                                    <button
                                                        type="button"
                                                        onClick={() => pickTicker(optionTicker(chainUnd, activeExp, row.strike, "CE"))}
                                                        className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-micro font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 cursor-pointer"
                                                    >
                                                        <span>CE</span>
                                                        {row.ce?.ltp ? <span>₹{Number(row.ce.ltp).toFixed(1)}</span> : null}
                                                    </button>
                                                </div>
                                                <div className="text-center font-mono tabular-nums font-bold text-fg">
                                                    {row.strike}
                                                    {isAtm && (
                                                        <span className="ml-1 rounded bg-emerald-600 px-1 py-0.2 text-micro text-white">ATM</span>
                                                    )}
                                                </div>
                                                <div className="text-right">
                                                    <button
                                                        type="button"
                                                        onClick={() => pickTicker(optionTicker(chainUnd, activeExp, row.strike, "PE"))}
                                                        className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-micro font-mono tabular-nums font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
                                                    >
                                                        {row.pe?.ltp ? <span>₹{Number(row.pe.ltp).toFixed(1)}</span> : null}
                                                        <span>PE</span>
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </div>
                ) : (
                    /* Search Results List */
                    <div className="flex-1 overflow-y-auto divide-y divide-line">
                        {loading ? (
                            <div className="py-10 text-center text-xs text-fg-muted">Searching symbols &amp; option contracts…</div>
                        ) : results.length === 0 ? (
                            <div className="py-10 text-center text-xs text-fg-muted">
                                No matches for “{query}”. Try <span className="font-mono tabular-nums font-bold">NIFTY 25950 CE</span>,{" "}
                                <span className="font-mono tabular-nums font-bold">BANKNIFTY PE</span>, or switch to the{" "}
                                <button
                                    type="button"
                                    onClick={() => {
                                        setQuery("");
                                        setTab("option");
                                    }}
                                    className="font-bold text-blue-500 underline cursor-pointer"
                                >
                                    Option Chain tab
                                </button>
                                .
                            </div>
                        ) : (
                            results.map((item) => {
                                const ticker = item.ticker || item.symbol;
                                return (
                                    <button
                                        key={`${item.exchange}:${ticker}`}
                                        type="button"
                                        onClick={() => pickTicker(ticker)}
                                        className="flex w-full items-center justify-between px-4 py-2.5 text-left hover:bg-surface-hover transition cursor-pointer"
                                    >
                                        <div className="min-w-0 pr-3">
                                            <div className="text-xs font-bold text-fg truncate">{item.symbol}</div>
                                            <div className="text-micro text-fg-subtle truncate">{item.description || item.full_name}</div>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                            <span className={`rounded-md px-2 py-0.5 text-micro font-bold uppercase ${typeBadgeCls(item.type)}`}>
                                                {item.type || "stock"}
                                            </span>
                                            <span className="font-mono tabular-nums text-micro font-bold text-fg-subtle">{item.exchange || "NSE"}</span>
                                        </div>
                                    </button>
                                );
                            })
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
