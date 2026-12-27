// pages/SectorRotationChart.jsx — Dedicated 100% fullscreen equity/sector chart page
// opened from Sector Rotation (RRG) tail clicks.
// Completely SEPARATE from `/historical-chart` (AI Chart):
//   - Own isolated `contextKey` so indicators/layout NEVER overwrite AI Chart.
//   - Opens 100% fullscreen (`h-dvh w-screen`, no TopNav/Footer).
//   - Defaults ON: ONLY last day's yellow 15m closing candle (`15:15–15:30 IST`) +
//     ONLY the last day's single latest Fair Value Gap (FVG).
//   - Defaults OFF: PDH / PDL (instant 1-click ON/OFF toggle pills right in top strip).

import { useState, useEffect } from "react";
import { useParams, useSearchParams, useNavigate } from "react-router-dom";
import { FiX, FiCompass } from "react-icons/fi";
import TradingViewChart from "../components/TradingViewChart";

export default function SectorRotationChart() {
    const { symbol: routeSymbol } = useParams();
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();

    const decodedSym = decodeURIComponent(routeSymbol || "NIFTY").trim().toUpperCase();
    const displayLabel = searchParams.get("label") || decodedSym;
    const fromPage = searchParams.get("from");
    const closeTarget =
        fromPage === "sector-performance"
            ? "/equity-data/sector-performance"
            : fromPage === "52-week-high-low"
              ? "/equity-data/52-week-high-low"
              : fromPage === "industry-momentum"
                ? "/equity-data/industry-momentum"
                : fromPage === "most-active"
                  ? "/equity-data/most-active"
                  : fromPage === "candlestick-scanner"
                    ? "/equity-data/candlestick-scanner"
                    : fromPage === "prev-day-high"
                      ? "/equity-data/prev-day-high"
                      : fromPage === "prev-day-low"
                        ? "/equity-data/prev-day-low"
                        : "/equity-data/sector-rotation";
    const closeTitle =
        fromPage === "sector-performance"
            ? "Close & return to Sector Performance"
            : fromPage === "52-week-high-low"
              ? "Close & return to 52-Week High / Low"
              : fromPage === "industry-momentum"
                ? "Close & return to Industry Momentum"
                : fromPage === "most-active"
                  ? "Close & return to Most Active"
                  : fromPage === "candlestick-scanner"
                    ? "Close & return to Candlestick Scanner"
                    : fromPage === "prev-day-high"
                      ? "Close & return to Prev Day High"
                      : fromPage === "prev-day-low"
                        ? "Close & return to Prev Day Low"
                        : "Close & return to Sector Rotation";
    const [symbol, setSymbol] = useState(decodedSym);

    // Clean defaults on entry from Sector Rotation:
    // Last day's 15m closing candle (yellow) + PDH/PDL ON; FVG (Last) OFF.
    const [showLast15m, setShowLast15m] = useState(true);
    const [showLastFvg, setShowLastFvg] = useState(false);
    const [showPdhPdl, setShowPdhPdl] = useState(true);

    useEffect(() => {
        setSymbol(decodedSym);
    }, [decodedSym]);

    return (
        <div className="fixed inset-0 z-40 flex h-dvh w-screen flex-col bg-surface text-fg overflow-hidden">
            {/* Slim 100%-fullscreen top bar with 1-click ON/OFF overlay toggles */}
            <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-2.5 sm:px-3 text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                    <FiCompass size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="font-bold text-fg truncate">{displayLabel}</span>
                    {displayLabel !== symbol && (
                        <span className="hidden md:inline text-[11px] font-mono text-fg-subtle">
                            ({symbol})
                        </span>
                    )}
                </div>

                {/* Live 1-Click ON/OFF Overlay Toggles + Top-Right Close Button */}
                <div className="flex items-center gap-1.5 shrink-0">
                    <button
                        type="button"
                        onClick={() => setShowLast15m((v) => !v)}
                        aria-pressed={showLast15m}
                        title="Toggle last day's 15:15–15:30 IST yellow closing candle"
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                            showLast15m
                                ? "border-yellow-500/60 bg-yellow-400/20 text-yellow-700 dark:text-yellow-300 shadow-xs"
                                : "border-line bg-surface-muted text-fg-subtle hover:text-fg"
                        }`}
                    >
                        <span className={`h-2 w-2 rounded-full ${showLast15m ? "bg-yellow-400" : "bg-gray-400/50"}`} />
                        <span>15m Close</span>
                        <span className="hidden sm:inline opacity-80">{showLast15m ? "ON" : "OFF"}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setShowLastFvg((v) => !v)}
                        aria-pressed={showLastFvg}
                        title="Toggle last day's latest Fair Value Gap (FVG)"
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                            showLastFvg
                                ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shadow-xs"
                                : "border-line bg-surface-muted text-fg-subtle hover:text-fg"
                        }`}
                    >
                        <span className={`h-2 w-2 rounded-full ${showLastFvg ? "bg-emerald-500" : "bg-gray-400/50"}`} />
                        <span>FVG (Last)</span>
                        <span className="hidden sm:inline opacity-80">{showLastFvg ? "ON" : "OFF"}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setShowPdhPdl((v) => !v)}
                        aria-pressed={showPdhPdl}
                        title="Toggle PDH / PDL / PWH / PWL / PMH / PML levels"
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                            showPdhPdl
                                ? "border-sky-500/60 bg-sky-500/15 text-sky-700 dark:text-sky-300 shadow-xs"
                                : "border-line bg-surface-muted text-fg-subtle hover:text-fg"
                        }`}
                    >
                        <span className={`h-2 w-2 rounded-full ${showPdhPdl ? "bg-sky-400" : "bg-gray-400/50"}`} />
                        <span>PDH / PDL</span>
                        <span className="hidden sm:inline opacity-80">{showPdhPdl ? "ON" : "OFF"}</span>
                    </button>

                    <span className="mx-0.5 h-4 w-px bg-line shrink-0" aria-hidden="true" />

                    <button
                        type="button"
                        onClick={() => navigate(closeTarget)}
                        title={closeTitle}
                        aria-label="Close chart"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-line bg-surface-muted text-fg-muted hover:border-rose-500/50 hover:bg-rose-500/15 hover:text-rose-500 transition-all cursor-pointer shrink-0"
                    >
                        <FiX size={13} />
                    </button>
                </div>
            </div>

            {/* 100% Fullscreen Isolated TradingView Workstation */}
            <div className="relative z-0 isolate flex-1 min-h-0 w-full bg-surface overflow-hidden">
                <TradingViewChart
                    key={`rrg-chart-view-${decodedSym}`}
                    symbol={symbol}
                    interval="15"
                    studies={["STD;Volume"]}
                    height="100%"
                    className="h-full w-full"
                    contextKey={`rrg-chart-${decodedSym.replace(/[^A-Z0-9_-]/g, "_")}`}
                    onSymbolChange={setSymbol}
                    showLayoutSelector={false}
                    restoreSavedLayout={false}
                    enablePrev15mCloseOverlay={true}
                    prev15mLatestOnly={true}
                    prev15mOpen={showLast15m}
                    onPrev15mClose={() => setShowLast15m(false)}
                    fvgLastOnly={true}
                    fvgOpenOverride={showLastFvg}
                    onFvgClose={() => setShowLastFvg(false)}
                    pdhOpenOverride={showPdhPdl}
                    onPdhClose={() => setShowPdhPdl(false)}
                />
            </div>
        </div>
    );
}
