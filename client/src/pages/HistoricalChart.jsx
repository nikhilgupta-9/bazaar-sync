import { useState, useEffect } from "react";
// pages/HistoricalChart.jsx — Fullscreen TradingView Workstation
// Edge-to-edge chart terminal matching stockmojo.in's Historical Chart page: a single slim
// market/symbol bar above the native TradingView charting library, which already supplies
// symbol search, resolution, chart style, indicators (fx), undo/redo, and fullscreen — so we
// don't duplicate any of that in custom chrome, same as the reference site.
import { Link, useSearchParams } from "react-router-dom";
import { fetchSymbolList } from "../services/optionChainApi";
import TradingViewChart from "../components/TradingViewChart";
import OptionChainPopup from "../components/OptionChainPopup";
import { SymbolLogo, MCX_SYMBOLS } from "../utils/symbolIcons";
import ThemeSelect from "../components/ThemeSelect";
import { FiHelpCircle, FiMaximize2, FiMinimize2, FiExternalLink, FiX, FiLayers, FiTrendingUp } from "react-icons/fi";

const CORE_INDIAN_CHIPS = [
    { label: "NIFTY", symbol: "NIFTY" },
    { label: "SENSEX", symbol: "SENSEX" },
    { label: "MIDCAP", symbol: "MIDCPNIFTY" },
];
const DEFAULT_INDICES = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX"];

const CRYPTO_COINS = [
    { symbol: "BTC", name: "Bitcoin", icon: "₿", color: "text-amber-500 dark:text-amber-400" },
    { symbol: "ETH", name: "Ethereum", icon: "Ξ", color: "text-blue-500 dark:text-blue-400" },
    { symbol: "SOL", name: "Solana", icon: "◎", color: "text-purple-500 dark:text-purple-400" },
];

const LAYOUT_STORAGE_KEY = "bs_hist_layout_v1";
const VALID_LAYOUTS = new Set(["s", "2v", "2h", "4"]);
const EXTRA_INDIAN_DEFAULTS = { p2: "BANKNIFTY", p3: "FINNIFTY", p4: "MIDCPNIFTY" };
const EXTRA_CRYPTO_DEFAULTS = { p2: "ETH", p3: "SOL", p4: "BTC" };

function readInitialLayout() {
    try {
        const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
        return raw && VALID_LAYOUTS.has(raw) ? raw : "s";
    } catch {
        return "s";
    }
}

export default function HistoricalChart() {
    const [searchParams] = useSearchParams();
    const initialMarket = searchParams.get("market") === "crypto" ? "crypto" : "indian";
    const initialSymbol = searchParams.get("symbol") || (initialMarket === "crypto" ? "BTC" : "NIFTY");

    const [marketType, setMarketType] = useState(initialMarket);
    const [symbolList, setSymbolList] = useState({ indices: DEFAULT_INDICES, stocks: [], mcx: MCX_SYMBOLS });
    const [symbol, setSymbol] = useState(initialSymbol);
    const [chartLayout, setChartLayout] = useState(readInitialLayout);
    const [extraPaneSymbols, setExtraPaneSymbols] = useState(
        initialMarket === "crypto" ? EXTRA_CRYPTO_DEFAULTS : EXTRA_INDIAN_DEFAULTS
    );
    const [fullscreenPaneId, setFullscreenPaneId] = useState(null);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [showShortcutsModal, setShowShortcutsModal] = useState(false);
    const [optionChainOpen, setOptionChainOpen] = useState(false);

    useEffect(() => {
        const onKey = (e) => {
            if (e.key !== "Escape") return;
            if (showShortcutsModal) {
                setShowShortcutsModal(false);
            } else if (isFullscreen) {
                setIsFullscreen(false);
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [showShortcutsModal, isFullscreen]);

    // Sync symbol & market whenever URL query params change (e.g. clicking marquee chart icon)
    const paramMarket = searchParams.get("market");
    const paramSymbol = searchParams.get("symbol");
    useEffect(() => {
        if (paramMarket === "crypto" || paramMarket === "indian") {
            setMarketType(paramMarket);
        }
        if (paramSymbol) {
            setSymbol(paramSymbol.toUpperCase());
        }
    }, [paramMarket, paramSymbol]);

    useEffect(() => {
        fetchSymbolList()
            .then((res) => {
                setSymbolList({
                    indices: res.indices?.length ? res.indices : DEFAULT_INDICES,
                    stocks: res.stocks || [],
                    mcx: res.mcx?.length ? res.mcx : MCX_SYMBOLS,
                });
            })
            .catch(() => {});
    }, []);

    const handleMarketTypeChange = (type) => {
        setMarketType(type);
        setSymbol(type === "crypto" ? "BTC" : "NIFTY");
        setExtraPaneSymbols(type === "crypto" ? EXTRA_CRYPTO_DEFAULTS : EXTRA_INDIAN_DEFAULTS);
    };

    const handleLayoutChange = (nextLayout) => {
        const valid = VALID_LAYOUTS.has(nextLayout) ? nextLayout : "s";
        setChartLayout(valid);
        try {
            localStorage.setItem(LAYOUT_STORAGE_KEY, valid);
        } catch {
            /* ignore storage quota errors */
        }
        setTimeout(() => window.dispatchEvent(new Event("resize")), 60);
    };

    const isCrypto = marketType === "crypto";
    const chartHeight = isFullscreen ? "calc(100dvh - 44px)" : "calc(100dvh - 136px)";
    const extraPaneKeys = chartLayout === "4" ? ["p2", "p3", "p4"] : chartLayout === "2v" || chartLayout === "2h" ? ["p2"] : [];
    const gridClass =
        chartLayout === "4"
            ? "grid-cols-1 md:grid-cols-2 grid-rows-4 md:grid-rows-2"
            : chartLayout === "2v"
              ? "grid-cols-1 md:grid-cols-2 grid-rows-2 md:grid-rows-1"
              : chartLayout === "2h"
                ? "grid-cols-1 grid-rows-2"
                : "grid-cols-1 grid-rows-1";

    return (
        <div
            className={`flex w-full flex-col bg-surface text-fg transition-colors overflow-hidden ${
                isFullscreen ? "fixed inset-0 z-50 h-dvh w-screen" : "w-full"
            }`}
        >
            {/* SLIM MARKET / SYMBOL BAR — everything else (search, resolution, style, indicators,
                undo/redo, fullscreen) is the native TradingView toolbar rendered inside the chart. */}
            <div className="flex h-11 shrink-0 items-center justify-between border-b border-line bg-surface px-3 text-xs">
                <div className="flex items-center gap-2 overflow-x-auto py-1 no-scrollbar">
                    {/* Active Symbol Logo */}
                    <SymbolLogo symbol={symbol} size="sm" className="shrink-0" />

                    {/* Market Switcher */}
                    <div className="flex shrink-0 rounded-lg border border-line bg-surface-raised p-0.5">
                        <button
                            onClick={() => handleMarketTypeChange("indian")}
                            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-bold transition-all ${
                                marketType === "indian"
                                    ? "bg-emerald-600 text-white shadow-xs"
                                    : "text-fg-muted hover:text-fg"
                            }`}
                            title="Indian Markets (NSE / BSE Indices & Equities)"
                        >
                            <span>🇮🇳</span>
                            <span className="hidden sm:inline">Indian Market</span>
                        </button>
                        <button
                            onClick={() => handleMarketTypeChange("crypto")}
                            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-bold transition-all ${
                                marketType === "crypto"
                                    ? "bg-purple-600 text-white shadow-xs"
                                    : "text-fg-muted hover:text-fg"
                            }`}
                            title="Cryptocurrency (BTC, ETH, SOL)"
                        >
                            <span>⚡</span>
                            <span className="hidden sm:inline">Crypto</span>
                        </button>
                    </div>

                    <span className="text-line">|</span>

                    {/* Quick Symbol Chips */}
                    {isCrypto ? (
                        <div className="flex shrink-0 items-center gap-1.5">
                            {CRYPTO_COINS.map((c) => (
                                <button
                                    key={c.symbol}
                                    onClick={() => setSymbol(c.symbol)}
                                    className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold transition-all ${
                                        symbol === c.symbol
                                            ? "border-purple-600 bg-purple-600 text-white shadow-xs"
                                            : "border-line bg-surface text-fg-muted hover:border-fg-subtle hover:text-fg"
                                    }`}
                                >
                                    <span className={symbol === c.symbol ? "text-white" : c.color}>{c.icon}</span>
                                    <span>{c.name}</span>
                                </button>
                            ))}
                        </div>
                    ) : (
                        <div className="flex shrink-0 items-center gap-1.5">
                            {CORE_INDIAN_CHIPS.map((chip) => {
                                const isActive =
                                    symbol === chip.symbol ||
                                    (chip.symbol === "MIDCPNIFTY" && (symbol === "MIDCAP" || symbol === "MIDCPNIFTY"));
                                return (
                                    <button
                                        key={chip.symbol}
                                        onClick={() => setSymbol(chip.symbol)}
                                        className={`rounded-md border px-2.5 py-1 text-xs font-bold transition-all ${
                                            isActive
                                                ? "border-emerald-600 bg-emerald-600 text-white shadow-xs"
                                                : "border-line bg-surface text-fg-muted hover:border-fg-subtle hover:text-fg"
                                        }`}
                                    >
                                        {chip.label}
                                    </button>
                                );
                            })}
                            <ThemeSelect
                                value={symbol}
                                onChange={(e) => setSymbol(e.target.value)}
                                aria-label="Select chart symbol"
                                className="shrink-0 rounded-md border border-line bg-surface px-2.5 py-1 text-xs font-bold text-fg shadow-xs"
                            >
                                <optgroup label="Other Indices">
                                    {symbolList.indices
                                        .filter((s) => !["NIFTY", "SENSEX", "MIDCPNIFTY"].includes(s))
                                        .map((s) => (
                                            <option key={s} value={s}>{s}</option>
                                        ))}
                                </optgroup>
                                {(symbolList.mcx?.length ? symbolList.mcx : MCX_SYMBOLS).length > 0 && (
                                    <optgroup label="MCX Commodities">
                                        {(symbolList.mcx?.length ? symbolList.mcx : MCX_SYMBOLS).map((s) => (
                                            <option key={s} value={s}>{s} (MCX)</option>
                                        ))}
                                    </optgroup>
                                )}
                                {symbolList.stocks.length > 0 && (
                                    <optgroup label="F&O Stocks">
                                        {symbolList.stocks.map((s) => (
                                            <option key={s} value={s}>{s}</option>
                                        ))}
                                    </optgroup>
                                )}
                                <optgroup label="Core Indices">
                                    <option value="NIFTY">NIFTY</option>
                                    <option value="SENSEX">SENSEX</option>
                                    <option value="MIDCPNIFTY">MIDCAP (MIDCPNIFTY)</option>
                                </optgroup>
                            </ThemeSelect>
                        </div>
                    )}
                </div>

                {/* Right: Quick Navigation, Shortcuts & Fullscreen */}
                <div className="flex shrink-0 items-center gap-1.5 pl-2">
                    {isCrypto ? (
                        <Link
                            to="/strategy-builder/crypto"
                            className="hidden items-center gap-1 rounded-md border border-purple-500/30 bg-purple-500/10 px-2 py-1 text-xs font-semibold text-purple-700 hover:border-purple-500 sm:flex dark:text-purple-300"
                        >
                            <span>Builder</span>
                            <FiExternalLink className="h-3 w-3" />
                        </Link>
                    ) : (
                        <>
                            <button
                                type="button"
                                onClick={() => setOptionChainOpen(true)}
                                className="hidden items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-xs font-medium text-fg-muted hover:border-emerald-500 hover:text-emerald-600 md:flex cursor-pointer"
                                title="Open Option Chain popup on same page"
                            >
                                <span>Chain</span>
                            </button>
                            <Link
                                to="/strategy-builder"
                                className="hidden items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-xs font-medium text-fg-muted hover:border-emerald-500 hover:text-emerald-600 sm:flex"
                            >
                                <span>Builder</span>
                                <FiExternalLink className="h-3 w-3" />
                            </Link>
                        </>
                    )}

                    <button
                        onClick={() => setShowShortcutsModal(true)}
                        className="flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-xs font-semibold text-fg-muted shadow-2xs hover:bg-surface-hover"
                        title="Drawing Tools & Keyboard Shortcuts"
                    >
                        <FiHelpCircle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span className="hidden xl:inline">Hotkeys</span>
                    </button>

                    <button
                        onClick={() => setIsFullscreen(!isFullscreen)}
                        className={`flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-bold shadow-2xs transition-all ${
                            isFullscreen
                                ? "border-rose-600 bg-rose-600 text-white hover:bg-rose-700"
                                : "border-line bg-surface text-fg-muted hover:bg-surface-hover"
                        }`}
                        title={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
                    >
                        {isFullscreen ? (
                            <>
                                <FiMinimize2 className="h-3.5 w-3.5" />
                                <span>Exit</span>
                            </>
                        ) : (
                            <>
                                <FiMaximize2 className="h-3.5 w-3.5" />
                                <span className="hidden sm:inline">Fullscreen</span>
                            </>
                        )}
                    </button>
                </div>
            </div>

            {/* CHART WORKSTATION BODY — CSS-grid multi-chart layout powered strictly by local /charting_library/ */}
            <div
                className={`relative grid w-full bg-surface ${fullscreenPaneId ? "z-[9999]" : "z-0 isolate overflow-hidden"} ${gridClass} ${extraPaneKeys.length ? "gap-px bg-line" : ""}`}
                style={{ height: chartHeight }}
            >
                <div
                    className={`relative min-h-0 min-w-0 h-full w-full bg-surface ${
                        fullscreenPaneId === "p0" ? "z-[9999]" : !fullscreenPaneId ? "focus-within:z-30" : ""
                    }`}
                >
                    <TradingViewChart
                        key="hist-pane-0"
                        symbol={symbol}
                        interval="D"
                        studies={["STD;EMA", "STD;RSI", "STD;MACD", "STD;Bollinger_Bands", "STD;Average_True_Range", "STD;Volume"]}
                        height="100%"
                        className="h-full w-full"
                        contextKey="historical-chart"
                        onSymbolChange={setSymbol}
                        layout={chartLayout}
                        onLayoutChange={handleLayoutChange}
                        showLayoutSelector={true}
                        restoreSavedLayout={!paramSymbol}
                        compactToolbar={extraPaneKeys.length > 0 && fullscreenPaneId !== "p0"}
                        onFullscreenChange={(open) => setFullscreenPaneId((cur) => (open ? "p0" : cur === "p0" ? null : cur))}
                    />
                </div>
                {extraPaneKeys.map((paneId) => (
                    <div
                        key={`hist-pane-${paneId}`}
                        className={`relative min-h-0 min-w-0 h-full w-full bg-surface ${
                            fullscreenPaneId === paneId ? "z-[9999]" : !fullscreenPaneId ? "focus-within:z-30" : ""
                        }`}
                    >
                        <TradingViewChart
                            symbol={extraPaneSymbols[paneId]}
                            interval="D"
                            studies={["STD;Volume"]}
                            height="100%"
                            className="h-full w-full"
                            contextKey={`historical-chart-${paneId}`}
                            onSymbolChange={(nextSym) =>
                                setExtraPaneSymbols((prev) => ({ ...prev, [paneId]: nextSym }))
                            }
                            layout={chartLayout}
                            onLayoutChange={handleLayoutChange}
                            showLayoutSelector={true}
                            restoreSavedLayout={true}
                            compactToolbar={fullscreenPaneId !== paneId}
                            onFullscreenChange={(open) =>
                                setFullscreenPaneId((cur) => (open ? paneId : cur === paneId ? null : cur))
                            }
                        />
                    </div>
                ))}
            </div>

            {/* SHORTCUTS & TRICKS MODAL */}
            <OptionChainPopup
                open={optionChainOpen}
                symbol={symbol}
                onClose={() => setOptionChainOpen(false)}
            />

            {showShortcutsModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
                    <div className="w-full max-w-2xl rounded-2xl border border-line bg-surface p-5 shadow-2xl sm:p-6">
                        <div className="flex items-center justify-between border-b border-line pb-3">
                            <div className="flex items-center gap-2">
                                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-600 text-sm font-bold text-white">
                                    ⚡
                                </span>
                                <div>
                                    <h2 className="text-base font-extrabold text-fg">
                                        TradingView Hotkeys & Drawing Shortcuts
                                    </h2>
                                    <p className="text-xs text-fg-muted">Quick shortcuts to speed up your technical chart analysis</p>
                                </div>
                            </div>
                            <button
                                onClick={() => setShowShortcutsModal(false)}
                                className="rounded-lg p-1.5 text-fg-subtle hover:bg-surface-hover"
                            >
                                <FiX className="h-5 w-5" />
                            </button>
                        </div>

                        <div className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
                            <div className="rounded-xl border border-line bg-surface-muted p-3.5">
                                <h4 className="mb-2 flex items-center gap-1.5 font-bold text-emerald-600 dark:text-emerald-400">
                                    <FiLayers className="h-4 w-4" /> Pro Drawing Tools & Hotkeys
                                </h4>
                                <ul className="space-y-1.5 text-fg-muted">
                                    <li className="flex justify-between">
                                        <span>Trendline:</span> <kbd className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[0.625rem]">Alt + T</kbd>
                                    </li>
                                    <li className="flex justify-between">
                                        <span>Horizontal Level:</span> <kbd className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[0.625rem]">Alt + H</kbd>
                                    </li>
                                    <li className="flex justify-between">
                                        <span>Fibonacci Retracement:</span> <kbd className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[0.625rem]">Alt + F</kbd>
                                    </li>
                                    <li className="flex justify-between">
                                        <span>Demand/Supply Zone:</span> <kbd className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[0.625rem]">Alt + R</kbd>
                                    </li>
                                    <li className="flex justify-between">
                                        <span>Long Risk:Reward (R:R):</span> <kbd className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[0.625rem]">Alt + L</kbd>
                                    </li>
                                    <li className="flex justify-between">
                                        <span>Short Risk:Reward (R:R):</span> <kbd className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[0.625rem]">Alt + S</kbd>
                                    </li>
                                    <li className="flex justify-between">
                                        <span>Price Range (Ruler):</span> <kbd className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[0.625rem]">Alt + M</kbd>
                                    </li>
                                    <li className="flex justify-between">
                                        <span>Undo / Redo:</span> <kbd className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[0.625rem]">Ctrl + Z / Y</kbd>
                                    </li>
                                </ul>
                            </div>

                            <div className="rounded-xl border border-line bg-surface-muted p-3.5">
                                <h4 className="mb-2 flex items-center gap-1.5 font-bold text-emerald-600 dark:text-emerald-400">
                                    <FiTrendingUp className="h-4 w-4" /> Chart Navigation & Tools
                                </h4>
                                <ul className="space-y-1.5 text-fg-muted">
                                    <li className="flex justify-between">
                                        <span>Drawing Toolbar:</span> <span className="font-medium text-emerald-600 dark:text-emerald-400">Left Sidebar</span>
                                    </li>
                                    <li className="flex justify-between">
                                        <span>Technical Indicators:</span> <span className="font-medium text-emerald-600 dark:text-emerald-400">Top fx Button</span>
                                    </li>
                                    <li className="flex justify-between">
                                        <span>Take Screenshot:</span> <span className="font-medium">Camera Icon (PNG)</span>
                                    </li>
                                    <li className="flex justify-between">
                                        <span>Fullscreen Mode:</span> <span className="font-medium">Top Bar Button</span>
                                    </li>
                                    <li className="flex justify-between">
                                        <span>Cancel Tool / Deselect:</span> <kbd className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[0.625rem]">Esc</kbd>
                                    </li>
                                    <li className="flex justify-between">
                                        <span>Delete Selected:</span> <kbd className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[0.625rem]">Delete</kbd>
                                    </li>
                                </ul>
                            </div>
                        </div>

                        <div className="mt-5 flex justify-end">
                            <button
                                onClick={() => setShowShortcutsModal(false)}
                                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                            >
                                Got it
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
