// components/SymbolPickerDropdown.jsx — Option Chain 3-Tab Categorized Symbol Picker (Index | MCX | Stocks)
import { useEffect, useMemo, useState } from "react";
import { FiBriefcase, FiChevronDown, FiDroplet, FiStar, FiTrendingUp } from "react-icons/fi";
import { TbChevronLeft, TbChevronRight } from "react-icons/tb";
import { SymbolLogo, getSymbolMeta, MCX_SYMBOLS } from "../utils/symbolIcons";

const DEFAULT_FAVORITES = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"];
const FAVORITES_KEY = "bazaarSync.optionChain.favorites";

function loadFavorites() {
    try {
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
            title={disabled ? "No live/historical data yet — coming soon" : undefined}
            className={`flex items-center justify-between px-3 py-2 transition rounded-[5px] mx-1 my-0.5 ${
                disabled
                    ? "opacity-50 cursor-not-allowed"
                    : active
                    ? "bg-emerald-50/80 text-emerald-900 font-bold dark:bg-emerald-950/50 dark:text-emerald-300 cursor-pointer"
                    : "hover:bg-surface-hover text-fg cursor-pointer"
            }`}
        >
            <div className="flex items-center gap-2.5 min-w-0">
                <SymbolLogo symbol={sym} size="sm" />
                <div className="truncate">
                    <div className="text-xs font-bold leading-tight">{sym}</div>
                    <div className="text-micro text-fg-subtle truncate max-w-[160px]">{meta.name || sym}</div>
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
                        isFav ? "text-amber-500 hover:text-amber-600 scale-110" : "text-fg-subtle hover:text-fg-muted"
                    }`}
                    title={isFav ? "Remove from favorites" : "Add to favorites"}
                    aria-label={isFav ? `Unstar ${sym}` : `Star ${sym}`}
                >
                    <FiStar className={isFav ? "fill-current" : ""} size={13} />
                </button>
            )}
        </div>
    );
}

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
            <span className="text-micro font-normal text-fg-subtle font-mono tabular-nums">({count})</span>
        </button>
    );
}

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

/**
 * Option-Chain parity categorized symbol selector (Index | MCX | Stocks tabs,
 * live search, lot size badge, favorites star, and prev/next quick cycling).
 */
export default function SymbolPickerDropdown({
    symbol,
    symbolList = { indices: DEFAULT_FAVORITES, stocks: [] },
    lotSize = 0,
    onSelect,
    // "left" (default) anchors the panel's left edge to the trigger button —
    // fine when the trigger sits near the left of the page. "right" anchors
    // the panel's right edge instead, so it grows leftward: use this when the
    // trigger sits near the right edge (e.g. ExpectedMove.jsx's toolbar),
    // otherwise the fixed-width panel overflows past the viewport's right edge.
    align = "left",
}) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [activeTab, setActiveTab] = useState("index"); // 'index' | 'mcx' | 'stocks'
    const [favorites, setFavorites] = useState(loadFavorites);

    const upperSym = String(symbol || "NIFTY").toUpperCase();

    useEffect(() => {
        try {
            localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
        } catch {
            /* ignore */
        }
    }, [favorites]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e) => {
            if (e.key === "Escape") setOpen(false);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open]);

    const filteredIndices = useMemo(
        () => (symbolList.indices || []).filter((s) => s.toLowerCase().includes(query.toLowerCase())),
        [symbolList, query]
    );
    const hasStocks = (symbolList.stocks || []).length > 0;
    const filteredStocks = useMemo(
        () => (symbolList.stocks || []).filter((s) => s.toLowerCase().includes(query.toLowerCase())),
        [symbolList, query]
    );
    const filteredMcx = useMemo(
        () => (symbolList.mcx?.length ? symbolList.mcx : MCX_SYMBOLS).filter((s) => s.toLowerCase().includes(query.toLowerCase())),
        [symbolList, query]
    );

    function toggleFavorite(sym) {
        setFavorites((prev) => (prev.includes(sym) ? prev.filter((s) => s !== sym) : [...prev, sym]));
    }

    function pickSymbol(next) {
        setOpen(false);
        setQuery("");
        onSelect?.(next);
    }

    function cycleSymbol(direction) {
        const list = favorites.length ? favorites : DEFAULT_FAVORITES;
        const idx = list.indexOf(upperSym);
        if (idx === -1) {
            onSelect?.(list[0]);
            return;
        }
        const nextIdx = direction === "next" ? (idx + 1) % list.length : (idx - 1 + list.length) % list.length;
        onSelect?.(list[nextIdx]);
    }

    return (
        <div className="relative shrink-0">
            <div className="flex items-center h-8 rounded-[5px] border border-line bg-surface-raised px-1.5 shadow-2xs">
                {lotSize > 0 && (
                    <span
                        className="w-5 h-5 rounded-full bg-fg text-page flex items-center justify-center text-micro font-mono tabular-nums font-bold mr-1.5 shadow-xs shrink-0"
                        title={`Lot size: ${lotSize}`}
                    >
                        {lotSize}
                    </span>
                )}
                <button
                    type="button"
                    onClick={() => {
                        setOpen((v) => {
                            const opening = !v;
                            if (opening) {
                                const mcxList = symbolList.mcx?.length ? symbolList.mcx : MCX_SYMBOLS;
                                if (mcxList.includes(upperSym)) setActiveTab("mcx");
                                else if ((symbolList.stocks || []).includes(upperSym)) setActiveTab("stocks");
                                else setActiveTab("index");
                            }
                            return opening;
                        });
                    }}
                    aria-expanded={open}
                    aria-label="Select symbol"
                    className="font-bold text-xs text-fg flex items-center gap-1 cursor-pointer pr-1 transition hover:text-emerald-600 dark:hover:text-emerald-400"
                >
                    <span>{upperSym}</span>
                    <FiChevronDown size={11} className="text-fg-subtle" />
                </button>
                <div className="flex items-center border-l border-line ml-0.5 pl-0.5">
                    <button
                        type="button"
                        onClick={() => cycleSymbol("prev")}
                        className="h-6 w-4 flex items-center justify-center rounded-[5px] text-fg-subtle hover:text-fg transition cursor-pointer"
                        title="Previous favorite symbol"
                        aria-label="Previous symbol"
                    >
                        <TbChevronLeft size={13} />
                    </button>
                    <button
                        type="button"
                        onClick={() => cycleSymbol("next")}
                        className="h-6 w-4 flex items-center justify-center rounded-[5px] text-fg-subtle hover:text-fg transition cursor-pointer"
                        title="Next favorite symbol"
                        aria-label="Next symbol"
                    >
                        <TbChevronRight size={13} />
                    </button>
                </div>
            </div>

            {open && (
                <>
                    <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
                    <div
                        className={`absolute top-full z-50 mt-1 max-h-[420px] w-[min(22rem,calc(100vw-1.5rem))] sm:w-96 overflow-y-auto rounded-[5px] border border-line bg-surface shadow-lg ${
                            align === "right" ? "right-0" : "left-0"
                        }`}
                    >
                        <div className="sticky top-0 z-20 border-b border-line bg-surface p-2">
                            <input
                                autoFocus
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Search index or stock symbol…"
                                className="w-full rounded-[5px] border border-line bg-surface-muted text-fg px-2.5 py-1.5 text-xs outline-none focus:border-emerald-500"
                            />
                        </div>

                        {query ? (
                            <>
                                {filteredIndices.length > 0 && (
                                    <SymbolCategoryGroup icon={FiTrendingUp} label="Index">
                                        {filteredIndices.map((s) => (
                                            <SymbolOption
                                                key={s}
                                                sym={s}
                                                active={s === upperSym}
                                                isFav={favorites.includes(s)}
                                                onPick={pickSymbol}
                                                onToggleFav={toggleFavorite}
                                            />
                                        ))}
                                    </SymbolCategoryGroup>
                                )}
                                {filteredMcx.length > 0 && (
                                    <SymbolCategoryGroup icon={FiDroplet} label="MCX">
                                        {filteredMcx.map((s) => (
                                            <SymbolOption
                                                key={s}
                                                sym={s}
                                                active={s === upperSym}
                                                isFav={favorites.includes(s)}
                                                onPick={pickSymbol}
                                                onToggleFav={toggleFavorite}
                                            />
                                        ))}
                                    </SymbolCategoryGroup>
                                )}
                                {filteredStocks.length > 0 && (
                                    <SymbolCategoryGroup icon={FiBriefcase} label="Stocks">
                                        {filteredStocks.map((s) => (
                                            <SymbolOption
                                                key={s}
                                                sym={s}
                                                active={s === upperSym}
                                                isFav={favorites.includes(s)}
                                                onPick={pickSymbol}
                                                onToggleFav={toggleFavorite}
                                            />
                                        ))}
                                    </SymbolCategoryGroup>
                                )}
                                {!filteredIndices.length && !filteredMcx.length && !filteredStocks.length && (
                                    <div className="px-3 py-6 text-center text-xs text-fg-subtle">No matches</div>
                                )}
                            </>
                        ) : (
                            <>
                                <div className="sticky top-[45px] z-10 flex border-b border-line bg-surface">
                                    <SymbolTab
                                        icon={FiTrendingUp}
                                        label="Index"
                                        count={filteredIndices.length}
                                        active={activeTab === "index"}
                                        onClick={() => setActiveTab("index")}
                                    />
                                    <SymbolTab
                                        icon={FiDroplet}
                                        label="MCX"
                                        count={filteredMcx.length}
                                        active={activeTab === "mcx"}
                                        onClick={() => setActiveTab("mcx")}
                                    />
                                    {hasStocks && (
                                        <SymbolTab
                                            icon={FiBriefcase}
                                            label="Stocks"
                                            count={filteredStocks.length}
                                            active={activeTab === "stocks"}
                                            onClick={() => setActiveTab("stocks")}
                                        />
                                    )}
                                </div>
                                <div className="py-1">
                                    {activeTab === "index" &&
                                        filteredIndices.map((s) => (
                                            <SymbolOption
                                                key={s}
                                                sym={s}
                                                active={s === upperSym}
                                                isFav={favorites.includes(s)}
                                                onPick={pickSymbol}
                                                onToggleFav={toggleFavorite}
                                            />
                                        ))}
                                    {activeTab === "mcx" &&
                                        filteredMcx.map((s) => (
                                            <SymbolOption
                                                key={s}
                                                sym={s}
                                                active={s === upperSym}
                                                isFav={favorites.includes(s)}
                                                onPick={pickSymbol}
                                                onToggleFav={toggleFavorite}
                                            />
                                        ))}
                                    {activeTab === "stocks" &&
                                        filteredStocks.map((s) => (
                                            <SymbolOption
                                                key={s}
                                                sym={s}
                                                active={s === upperSym}
                                                isFav={favorites.includes(s)}
                                                onPick={pickSymbol}
                                                onToggleFav={toggleFavorite}
                                            />
                                        ))}
                                </div>
                            </>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
