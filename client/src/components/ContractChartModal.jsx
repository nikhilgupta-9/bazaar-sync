// components/ContractChartModal.jsx
//
// Full-width chart modal for an option contract (strike + expiry + CE/PE) or spot,
// opened from the chart icon next to an LTP in Option Chain / Strategy Builder /
// Simulator. Rendered with the local TradingView Charting Library
// (client/public/charting_library) with all native drawing tools, 100+ indicators,
// multi-timeframe resolution, and real-time bars.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FiMaximize, FiMinimize, FiX, FiPlus, FiMinus, FiLayers } from "react-icons/fi";
import TradingViewChart from "./TradingViewChart";
import BuildupBadge from "./BuildupBadge";
import { optionTicker } from "../lib/tvDatafeed";
import { useTheme } from "../context/ThemeContext";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function formatExpiry(expiry) {
    const [y, m, d] = String(expiry || "").slice(0, 10).split("-").map(Number);
    if (!y || !m || !d) return expiry || "";
    return `${d} ${MONTHS[m - 1]} ${y}`;
}

export default function ContractChartModal({ symbol, strike, expiry, right, ceBuildup = null, peBuildup = null, onClose, onAddLeg = null }) {
    const { isDark } = useTheme();
    const [open, setOpen] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);

    // Slide up on mount, slide down before closing
    useEffect(() => {
        const raf = requestAnimationFrame(() => setOpen(true));
        return () => cancelAnimationFrame(raf);
    }, []);

    function handleClose() {
        setOpen(false);
        setTimeout(onClose, 200);
    }

    // Esc closes — the chart iframe keeps its own keyboard shortcuts while focused.
    useEffect(() => {
        const onKey = (e) => e.key === "Escape" && handleClose();
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const isCall = right === "CE";
    const isFut = right === "FUT";
    const ticker = optionTicker(symbol, expiry, strike, right);

    const [chartMode, setChartMode] = useState("contract"); // "contract" | "spot"
    const activeSymbol = chartMode === "contract" ? ticker : symbol;

    return (
        <div
            className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 dark:bg-black/80 backdrop-blur-sm transition-opacity duration-200 ${
                open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
            }`}
            onClick={handleClose}
        >
            <div
                className={`w-screen max-w-none transition-all duration-300 ease-out flex flex-col overflow-hidden bg-surface-muted border-t border-line shadow-2xl ${
                    isFullscreen
                        ? "fixed inset-0 h-screen w-screen rounded-none z-50"
                        : "h-[95dvh] sm:h-[96dvh] w-full rounded-t-[5px] sm:rounded-t-[5px]"
                } ${open ? "translate-y-0" : "translate-y-full"}`}
                onClick={(e) => e.stopPropagation()}
            >
                {/* Drag handle on mobile */}
                <div className="w-12 h-1 rounded-full bg-gray-300 dark:bg-white/20 mx-auto mt-2 shrink-0 sm:hidden" />

                {/* Header: contract, expiry, mode switch, leg actions, fullscreen, close */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-muted/95 px-3 sm:px-5 py-1.5 shrink-0">
                    <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
                        {/* Segmented Mode Switcher: Option/Future Contract vs Spot Index */}
                        <div className="flex items-center rounded-[5px] border border-line bg-surface-muted p-0.5 shadow-xs">
                            <button
                                onClick={() => setChartMode("contract")}
                                className={`rounded-[5px] px-3 py-1 text-xs font-bold transition-all cursor-pointer ${
                                    chartMode === "contract"
                                        ? isFut
                                            ? "bg-blue-600 text-white shadow-xs"
                                            : isCall
                                                ? "bg-emerald-600 text-white shadow-xs"
                                                : "bg-rose-600 text-white shadow-xs"
                                        : "text-fg-muted hover:text-gray-900 dark:hover:text-white"
                                }`}
                            >
                                {symbol} {isFut ? "FUT" : `${strike} ${right}`}
                            </button>
                            <button
                                onClick={() => setChartMode("spot")}
                                className={`rounded-[5px] px-3 py-1 text-xs font-bold transition-all cursor-pointer ${
                                    chartMode === "spot"
                                        ? "bg-blue-600 text-white shadow-xs"
                                        : "text-fg-muted hover:text-gray-900 dark:hover:text-white"
                                }`}
                            >
                                {symbol} Spot
                            </button>
                        </div>

                        {chartMode === "contract" && (
                            <span className="rounded-[5px] border border-line bg-surface-raised px-2.5 py-1 text-[0.6875rem] font-semibold text-fg-muted shadow-2xs">
                                Exp: {formatExpiry(expiry)}
                            </span>
                        )}
                        {chartMode === "contract" && !isFut && (ceBuildup || peBuildup) && (
                            <span className="flex items-center gap-1.5 rounded-[5px] border border-line bg-surface-raised px-2.5 py-1 text-[0.6875rem] font-semibold text-fg-muted shadow-2xs">
                                <span className="flex items-center gap-1">
                                    <span className="text-emerald-600 dark:text-emerald-400">CE</span>
                                    <BuildupBadge code={ceBuildup} />
                                </span>
                                <span className="text-gray-300 dark:text-gray-700">|</span>
                                <span className="flex items-center gap-1">
                                    <span className="text-rose-600 dark:text-rose-400">PE</span>
                                    <BuildupBadge code={peBuildup} />
                                </span>
                            </span>
                        )}
                        <span className="hidden sm:inline text-[0.71875rem] font-medium text-fg-muted">
                            TradingView · Real-time ticks &amp; 100+ indicators
                        </span>
                    </div>

                    <div className="flex items-center gap-1.5 sm:gap-2">
                        {!isFut && expiry && strike != null && (
                            <Link
                                to={`/footprint-console?symbol=${encodeURIComponent(symbol)}&expiry=${encodeURIComponent(String(expiry).slice(0, 10))}&strike=${encodeURIComponent(strike)}&right=${encodeURIComponent(right)}&view=footprint`}
                                onClick={handleClose}
                                className="flex items-center gap-1.5 rounded-[5px] border border-teal-500/50 bg-teal-500/15 px-2.5 py-1.5 text-xs font-bold text-teal-700 dark:text-teal-300 shadow-xs transition hover:bg-teal-600 hover:text-white cursor-pointer whitespace-nowrap"
                                title="Open in Options Footprint Console"
                            >
                                <FiLayers size={13} />
                                <span>Options Footprint</span>
                            </Link>
                        )}
                        {onAddLeg && chartMode === "contract" && (
                            <div className="mr-1 flex items-center gap-1.5">
                                <button
                                    onClick={() => {
                                        if (typeof onAddLeg === "function") {
                                            onAddLeg.length >= 2 ? onAddLeg(right, "buy") : onAddLeg("buy");
                                        }
                                    }}
                                    className="flex items-center gap-1 rounded-[5px] bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-700 cursor-pointer"
                                >
                                    <FiPlus size={14} />
                                    <span>Buy {isFut ? "Future" : "Leg"}</span>
                                </button>
                                <button
                                    onClick={() => {
                                        if (typeof onAddLeg === "function") {
                                            onAddLeg.length >= 2 ? onAddLeg(right, "sell") : onAddLeg("sell");
                                        }
                                    }}
                                    className="flex items-center gap-1 rounded-[5px] bg-rose-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-rose-700 cursor-pointer"
                                >
                                    <FiMinus size={14} />
                                    <span>Sell {isFut ? "Future" : "Leg"}</span>
                                </button>
                            </div>
                        )}
                        <button
                            onClick={() => setIsFullscreen((f) => !f)}
                            className="rounded-[5px] border border-line bg-surface-muted p-2 text-fg-muted shadow-xs transition hover:bg-surface-hover hover:text-gray-900 dark:hover:text-white cursor-pointer"
                            title={isFullscreen ? "Dock Chart" : "Expand Fullscreen"}
                        >
                            {isFullscreen ? <FiMinimize size={16} /> : <FiMaximize size={16} />}
                        </button>
                        <button
                            onClick={handleClose}
                            className="rounded-[5px] border border-line bg-surface-muted p-2 text-fg-muted shadow-xs transition hover:bg-surface-hover hover:text-gray-900 dark:hover:text-white cursor-pointer"
                            title="Close Chart"
                        >
                            <FiX size={18} />
                        </button>
                    </div>
                </div>

                {/* TradingView terminal — full screen width */}
                <div className="min-h-0 flex-1 w-full bg-surface">
                    <TradingViewChart key={`${activeSymbol}_${isDark ? "dark" : "light"}`} symbol={activeSymbol} interval="5" height="100%" contextKey="contract-modal" />
                </div>
            </div>
        </div>
    );
}
