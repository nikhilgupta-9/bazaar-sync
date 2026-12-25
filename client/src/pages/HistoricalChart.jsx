import { useState, useEffect } from "react";
// pages/HistoricalChart.jsx — Fullscreen TradingView Workstation (AI Chart)
// Edge-to-edge native TradingView charting library sitting cleanly right beneath the main
// navbar, with zero redundant chrome above it (symbol search, resolution, style, indicators,
// undo/redo, settings, and fullscreen all live inside TradingView's native toolbar).
import { useSearchParams } from "react-router-dom";
import TradingViewChart from "../components/TradingViewChart";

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

    const [symbol, setSymbol] = useState(initialSymbol);
    const [chartLayout, setChartLayout] = useState(readInitialLayout);
    const [extraPaneSymbols, setExtraPaneSymbols] = useState(
        initialMarket === "crypto" ? EXTRA_CRYPTO_DEFAULTS : EXTRA_INDIAN_DEFAULTS
    );
    const [fullscreenPaneId, setFullscreenPaneId] = useState(null);

    // Sync symbol & extra pane defaults whenever URL query params change (e.g. marquee chart icon)
    const paramMarket = searchParams.get("market");
    const paramSymbol = searchParams.get("symbol");
    useEffect(() => {
        if (paramMarket === "crypto" || paramMarket === "indian") {
            setExtraPaneSymbols(paramMarket === "crypto" ? EXTRA_CRYPTO_DEFAULTS : EXTRA_INDIAN_DEFAULTS);
        }
        if (paramSymbol) {
            setSymbol(paramSymbol.toUpperCase());
        }
    }, [paramMarket, paramSymbol]);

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

    const chartHeight = "calc(100dvh - 92px)";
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
        <div className="flex w-full flex-col bg-surface text-fg transition-colors overflow-hidden">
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
        </div>
    );
}
