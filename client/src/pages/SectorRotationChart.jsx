// pages/SectorRotationChart.jsx — Dedicated 100% fullscreen equity/sector AI Chart page.
// Completely SEPARATE from `/historical-chart` (AI Chart):
//   - Own isolated `contextKey` so indicators/layout NEVER overwrite main AI Chart.
//   - True 100% fullscreen (`h-dvh w-screen`, no top strip, floating top-right Close button).
//   - Defaults ON: PDH / PDL + last day's yellow 15m closing candle; FVG (Last) OFF.

import { useState, useEffect } from "react";
import { useParams, useSearchParams, useNavigate } from "react-router-dom";
import { FiX } from "react-icons/fi";
import TradingViewChart from "../components/TradingViewChart";

export default function SectorRotationChart() {
    const { symbol: routeSymbol } = useParams();
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();

    const decodedSym = decodeURIComponent(routeSymbol || "NIFTY").trim().toUpperCase();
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
                        : fromPage === "profit-hunter"
                          ? "/equity-data/profit-hunter"
                          : fromPage === "future-heatmap"
                            ? "/equity-data/future-heatmap"
                            : fromPage === "money-flow"
                              ? "/equity-data/money-flow"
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
                        : fromPage === "profit-hunter"
                          ? "Close & return to Profit Hunter"
                          : fromPage === "future-heatmap"
                            ? "Close & return to Future Heatmap"
                            : fromPage === "money-flow"
                              ? "Close & return to Money Flow"
                              : "Close & return to Sector Rotation";
    const [symbol, setSymbol] = useState(decodedSym);

    // Defaults ON for every stock/index: PDH/PDL + yellow 15m close candle; FVG (Last) OFF.
    const [showLast15m, setShowLast15m] = useState(true);
    const [showLastFvg, setShowLastFvg] = useState(false);
    const [showPdhPdl, setShowPdhPdl] = useState(true);

    useEffect(() => {
        setSymbol(decodedSym);
        setShowPdhPdl(true);
    }, [decodedSym]);

    return (
        <div className="fixed inset-0 z-40 flex h-dvh w-screen flex-col bg-surface text-fg overflow-hidden">
            {/* 100% Fullscreen Isolated TradingView Workstation (no top strip bar; Close button sits cleanly in chart toolbar) */}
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
                    toolbarEndSlot={
                        <>
                            <span className="mx-1 h-4 w-px bg-line shrink-0" aria-hidden="true" />
                            <button
                                type="button"
                                onClick={() => navigate(closeTarget)}
                                title={closeTitle}
                                aria-label="Close AI Chart"
                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-surface-muted text-fg-muted hover:border-rose-500/60 hover:bg-rose-500/15 hover:text-rose-500 transition-colors cursor-pointer"
                            >
                                <FiX size={14} />
                            </button>
                        </>
                    }
                />
            </div>
        </div>
    );
}
