import { useEffect, useState, useRef } from "react";
import { FiSearch, FiX, FiChevronDown } from "react-icons/fi";
import { optionTicker, formatReadableContract } from "../lib/tvDatafeed";
import { MCX_SYMBOLS } from "../utils/symbolIcons";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5001";

const SEARCH_TABS = [
    { id: "", label: "All" },
    { id: "index", label: "Index" },
    { id: "stock", label: "Stock" },
    { id: "option", label: "Option Chain" },
    { id: "future", label: "Futures" },
    { id: "crypto", label: "Crypto" },
];

const FNO_UNDERLYINGS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", ...MCX_SYMBOLS];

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
            className="fixed inset-0 z-[100] flex items-start justify-center bg-black/55 p-3 sm:p-6 pt-12 sm:pt-16"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) onClose?.();
            }}
        >
            <div className="tv-popup font-tv w-full max-w-[720px] sm:rounded-[6px] overflow-hidden flex flex-col max-h-[82vh]">
                {/* Header */}
                <div
                    className="flex items-center justify-between border-b px-5 py-3.5"
                    style={{ borderColor: "var(--tv-tb-divider)" }}
                >
                    <div className="flex items-baseline gap-2.5 min-w-0">
                        <h3 className="text-xl font-semibold leading-7">Symbol Search</h3>
                        <span className="truncate text-xs tabular-nums" style={{ color: "var(--tv-tb-text-muted)" }}>
                            {formatReadableContract(currentSymbol)}
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close symbol search"
                        className="tv-btn h-8 w-8 shrink-0"
                    >
                        <FiX size={20} />
                    </button>
                </div>

                {/* Search Input & Tabs */}
                <form
                    onSubmit={handleSubmit}
                    className="border-b"
                    style={{ borderColor: "var(--tv-tb-divider)" }}
                >
                    <div className="relative flex items-center px-5 py-2.5 border-b" style={{ borderColor: "var(--tv-tb-divider)" }}>
                        <FiSearch size={16} className="shrink-0 mr-2.5 pointer-events-none" style={{ color: "var(--tv-tb-text-muted)" }} />
                        <input
                            ref={inputRef}
                            type="text"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Search RELIANCE, NIFTY 25950 CE, BANKNIFTY PE, NIFTY FUT…"
                            className="w-full bg-transparent text-sm font-normal leading-5 focus:outline-none uppercase placeholder:normal-case placeholder:text-[var(--tv-tb-text-muted)]"
                            style={{ color: "var(--tv-tb-text)" }}
                        />
                    </div>

                    {/* Category Tabs (TradingView-style pill tabs) */}
                    <div className="flex flex-wrap items-center gap-1.5 px-5 py-2.5">
                        {SEARCH_TABS.map((t) => (
                            <button
                                key={t.id || "all"}
                                type="button"
                                onClick={() => setTab(t.id)}
                                className={`rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer ${
                                    tab === t.id ? "text-white" : "tv-popup-item border"
                                }`}
                                style={
                                    tab === t.id
                                        ? { backgroundColor: "var(--tv-accent-solid)" }
                                        : { borderColor: "var(--tv-tb-divider)" }
                                }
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
                    <div className="flex-1 overflow-y-auto divide-y divide-[var(--tv-tb-divider)]">
                        {loading ? (
                            <div className="py-10 text-center text-sm" style={{ color: "var(--tv-tb-text-muted)" }}>
                                Searching symbols &amp; option contracts…
                            </div>
                        ) : results.length === 0 ? (
                            <div className="py-10 text-center text-sm" style={{ color: "var(--tv-tb-text-muted)" }}>
                                {query.trim() ? (
                                    <>No matches for “{query}”. </>
                                ) : (
                                    <>Start typing a symbol or contract. </>
                                )}
                                Try <span className="tabular-nums font-medium" style={{ color: "var(--tv-tb-text)" }}>NIFTY 25950 CE</span>,{" "}
                                <span className="tabular-nums font-medium" style={{ color: "var(--tv-tb-text)" }}>BANKNIFTY PE</span>, or switch to the{" "}
                                <button
                                    type="button"
                                    onClick={() => {
                                        setQuery("");
                                        setTab("option");
                                    }}
                                    className="font-medium underline cursor-pointer"
                                    style={{ color: "var(--tv-tb-active-text)" }}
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
                                        className="tv-popup-item flex w-full items-center justify-between px-5 py-2.5 text-left cursor-pointer"
                                        style={{ borderColor: "var(--tv-tb-divider)" }}
                                    >
                                        <div className="min-w-0 pr-3 flex items-baseline gap-3">
                                            <span className="text-sm font-medium shrink-0">{item.symbol}</span>
                                            <span className="text-xs truncate" style={{ color: "var(--tv-tb-text-muted)" }}>
                                                {item.description || item.full_name}
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                            <span className={`rounded-[3px] px-1.5 py-0.5 text-micro font-medium uppercase tracking-[0.4px] ${typeBadgeCls(item.type)}`}>
                                                {item.type || "stock"}
                                            </span>
                                            <span className="tabular-nums text-xs" style={{ color: "var(--tv-tb-text-muted)" }}>
                                                {item.exchange || "NSE"}
                                            </span>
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
