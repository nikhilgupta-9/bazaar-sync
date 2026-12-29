import { useParams, Link, useNavigate, useSearchParams } from "react-router-dom";
import { useEffect, useState, useRef } from "react";
import { FiArrowLeft, FiTrendingUp, FiTrendingDown, FiSearch, FiMaximize2, FiMinimize2 } from "react-icons/fi";
import TradingViewChart from "../../components/TradingViewChart";
import SymbolSearchModal from "../../components/SymbolSearchModal";

const QUICK_CHART_SYMBOLS = [
    { id: "NIFTY", label: "NIFTY 50" },
    { id: "BANKNIFTY", label: "BANKNIFTY" },
    { id: "NIFTY_IT", label: "NIFTY IT" },
    { id: "NIFTY_BANK", label: "BANK INDEX" },
    { id: "NIFTY_DEFENCE", label: "DEFENCE" },
    { id: "SENSEX", label: "SENSEX" },
];

export default function ChartWindow() {
    const { symbol: rawSymbol } = useParams();
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const rootRef = useRef(null);
    const initialSymbol = rawSymbol ? decodeURIComponent(rawSymbol).toUpperCase() : "NIFTY";
    const mode = searchParams.get("mode") === "low" ? "low" : "high";

    const [symbol, setSymbol] = useState(initialSymbol);
    const [searchText, setSearchText] = useState("");
    const [searchModalOpen, setSearchModalOpen] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);

    useEffect(() => {
        if (rawSymbol) setSymbol(decodeURIComponent(rawSymbol).toUpperCase());
    }, [rawSymbol]);

    useEffect(() => {
        const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
        document.addEventListener("fullscreenchange", onFs);
        return () => document.removeEventListener("fullscreenchange", onFs);
    }, []);

    const toggleFullscreen = () => {
        const el = rootRef.current;
        if (!el) return;
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
        } else if (el.requestFullscreen) {
            el.requestFullscreen().catch(() => {});
        }
    };

    const switchSymbol = (nextSym) => {
        const clean = String(nextSym || "").trim().toUpperCase();
        if (!clean) return;
        setSymbol(clean);
        navigate(`/equity-data/chart/${encodeURIComponent(clean)}?mode=${mode}`, { replace: true });
    };

    const onSearchSubmit = (e) => {
        e.preventDefault();
        if (searchText.trim()) {
            switchSymbol(searchText.trim());
            setSearchText("");
        }
    };

    return (
        <div
            ref={rootRef}
            className="fixed inset-0 z-40 flex h-dvh w-screen flex-col overflow-hidden bg-surface text-fg"
        >
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-2.5 py-1.5 shrink-0">
                <div className="flex flex-wrap items-center gap-1.5">
                    <Link
                        to="/equity-data/profit-hunter"
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-fg-muted hover:text-fg hover:bg-surface-hover"
                    >
                        <FiArrowLeft size={13} />
                        <span className="hidden sm:inline">Profit Hunter</span>
                        <span className="sm:hidden">Sectors</span>
                    </Link>
                    <Link
                        to="/equity-data/prev-day-high"
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-xs font-semibold text-fg-muted hover:text-fg hover:bg-surface-hover"
                    >
                        <FiTrendingUp size={12} />
                        <span>PDH</span>
                    </Link>
                    <Link
                        to="/equity-data/prev-day-low"
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-xs font-semibold text-fg-muted hover:text-fg hover:bg-surface-hover"
                    >
                        <FiTrendingDown size={12} />
                        <span>PDL</span>
                    </Link>

                    <form onSubmit={onSearchSubmit} className="relative">
                        <FiSearch className="absolute left-2 top-1/2 -translate-y-1/2 text-fg-subtle" size={12} />
                        <input
                            type="text"
                            value={searchText}
                            onFocus={() => setSearchModalOpen(true)}
                            onClick={() => setSearchModalOpen(true)}
                            onChange={(e) => {
                                setSearchText(e.target.value);
                                setSearchModalOpen(true);
                            }}
                            placeholder="Search Stock / Option Chain…"
                            className="w-40 sm:w-52 rounded-lg border border-line bg-surface-muted py-1 pl-7 pr-2 text-xs text-fg placeholder-fg-subtle focus:border-blue-500 focus:outline-hidden cursor-pointer"
                        />
                    </form>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none max-w-full">
                    {QUICK_CHART_SYMBOLS.map((s) => (
                        <button
                            key={s.id}
                            type="button"
                            onClick={() => switchSymbol(s.id)}
                            className={`px-2 py-1 rounded-lg text-micro font-mono tabular-nums font-semibold border transition cursor-pointer whitespace-nowrap ${
                                symbol === s.id
                                    ? "bg-blue-600 text-white border-blue-600"
                                    : "bg-surface text-fg-muted border-line hover:text-fg"
                            }`}
                        >
                            {s.label}
                        </button>
                    ))}

                    <button
                        type="button"
                        onClick={toggleFullscreen}
                        aria-label={isFullscreen ? "Exit browser fullscreen" : "Browser fullscreen"}
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted px-2 py-1 text-micro font-semibold text-fg hover:bg-surface-hover cursor-pointer shrink-0"
                    >
                        {isFullscreen ? <FiMinimize2 size={12} /> : <FiMaximize2 size={12} />}
                        <span className="hidden sm:inline">{isFullscreen ? "Exit" : "Fullscreen"}</span>
                    </button>
                </div>
            </header>

            <div className="flex-1 flex flex-col min-h-0 w-full">
                <TradingViewChart
                    symbol={symbol}
                    interval="15"
                    height="100%"
                    studies={["Volume@tv-basicstudies", "AI Previous Day High/Low"]}
                    contextKey="equity-chart-window"
                    restoreSavedLayout={true}
                    preserveSymbolProp={true}
                    onSymbolChange={switchSymbol}
                />
            </div>

            <SymbolSearchModal
                open={searchModalOpen}
                currentSymbol={symbol}
                onClose={() => setSearchModalOpen(false)}
                onSelect={(nextSym) => {
                    switchSymbol(nextSym);
                    setSearchText("");
                }}
            />
        </div>
    );
}
