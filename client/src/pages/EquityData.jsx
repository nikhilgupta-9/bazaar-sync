import React from "react";
// pages/EquityData.jsx — Equity Data Hub Container supporting Market Map, 52W High/Low, Industry Momentum, and Most Active
import { useParams, Navigate } from "react-router-dom";
import MarketMap from "./equity/MarketMap";
import FiftyTwoWeekHighLow from "./equity/FiftyTwoWeekHighLow";
import IndustryMomentum from "./equity/IndustryMomentum";
import MostActive from "./equity/MostActive";
import CandlestickScanner from "./equity/CandlestickScanner";
import PrevDayHighLow from "./equity/PrevDayHighLow";
import ProfitHunter from "./equity/ProfitHunter";
import FutureHeatmap from "./equity/FutureHeatmap";
import MoneyFlow from "./equity/MoneyFlow";

export default function EquityData() {
    const { tool } = useParams();

    // Default redirect to market-map if no specific tool path or on root
    if (!tool) {
        return <Navigate to="/equity-data/market-map" replace />;
    }

    // Future Heatmap renders full-bleed (no padded container) so its
    // treemap gets every pixel of the viewport's width to work with —
    // every other equity tool keeps the padded container.
    if (tool === "future-heatmap") {
        return <FutureHeatmap />;
    }

    return (
        <div className="mx-auto w-full px-3 py-4 sm:px-6 sm:py-6">
            {/* Tool switching lives in the top nav's "Equity Data" dropdown — no duplicate tab bar here */}

            {/* Active Sub-Tool Rendering */}
            {tool === "market-map" && <MarketMap />}
            {tool === "52-week-high-low" && <FiftyTwoWeekHighLow />}
            {tool === "industry-momentum" && <IndustryMomentum />}
            {tool === "most-active" && <MostActive />}
            {(tool === "candlestick-scanner" || tool === "doji-scanner") && <CandlestickScanner />}
            {tool === "prev-day-high" && <PrevDayHighLow mode="high" />}
            {tool === "prev-day-low" && <PrevDayHighLow mode="low" />}
            {tool === "profit-hunter" && <ProfitHunter />}
            {tool === "money-flow" && <MoneyFlow />}
            {!["market-map", "52-week-high-low", "industry-momentum", "most-active", "candlestick-scanner", "doji-scanner", "prev-day-high", "prev-day-low", "profit-hunter", "future-heatmap", "money-flow"].includes(tool) && (
                <Navigate to="/equity-data/market-map" replace />
            )}
        </div>
    );
}
