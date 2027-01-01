import React from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import TopNav from "./components/TopNav";
import Footer from "./components/Footer";
import Home from "./pages/Home";
import OptionChain from "./pages/OptionChain";
import BuyersSellers from "./pages/BuyersSellers";
import ExpectedMove from "./pages/ExpectedMove";
import FootprintConsole from "./pages/FootprintConsole";
import StraddleChart from "./pages/StraddleChart";
import StrategyBuilder from "./pages/StrategyBuilder";
import CryptoStrategyBuilder from "./pages/CryptoStrategyBuilder";
import Simulator from "./pages/Simulator";
import PaperTrade from "./pages/PaperTrade";
import AlgoTrading from "./pages/AlgoTrading";
import FibAlgoTrading from "./pages/FibAlgoTrading";
import TuesdayAlgoTrading from "./pages/TuesdayAlgoTrading";
import HistoricalChart from "./pages/HistoricalChart";
import EquityData from "./pages/EquityData";
import SectorRotation from "./pages/SectorRotation";
import SectorRotationChart from "./pages/SectorRotationChart";
import SectorPerformance from "./pages/SectorPerformance";
import ChartWindow from "./pages/equity/ChartWindow";
import Pricing from "./pages/Pricing";
import EventsPage from "./pages/Events";
import News from "./pages/News";
import EventCalendar from "./pages/EventCalendar";
import FiiDiiActivity from "./pages/FiiDiiActivity";
import Terms from "./pages/Terms";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import Auth from "./pages/Auth";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import Profile from "./pages/Profile";
import { usePageSeo } from "./hooks/usePageSeo";

function App() {
    usePageSeo();
    const location = useLocation();
    const isDedicatedChartWindow =
        location.pathname.startsWith("/equity-data/chart") ||
        location.pathname.startsWith("/equity-data/sector-rotation/chart");
    const isChartPage = location.pathname.startsWith("/historical-chart") || isDedicatedChartWindow;
    const isStrategyBuilderPage = location.pathname.startsWith("/strategy-builder");
    const isFootprintPage = location.pathname.startsWith("/footprint-console");
    // Option Chain now shows the Footer (2026-11-10 request) — it used to be
    // hidden here along with the other full-height tool pages, but Option
    // Chain now has real content below the table (OptionChainContent) that a
    // footer makes sense to close out.
    const hideFooter = isChartPage || isStrategyBuilderPage || isFootprintPage;

    return (
        <div className="flex min-h-dvh flex-col bg-page text-fg transition-colors">
            {!isDedicatedChartWindow && <TopNav />}
            <div className="flex-1 flex flex-col">
                <Routes>
                    <Route path="/" element={<Home />} />
                    <Route path="/option-chain" element={<Navigate to="/option-chain/nifty" replace />} />
                    <Route path="/option-chain/:symbol" element={<OptionChain />} />
                    <Route path="/option-chain/crypto" element={<Navigate to="/option-chain/crypto/btc" replace />} />
                    <Route path="/option-chain/crypto/:coin" element={<OptionChain />} />
                    <Route path="/buyers-sellers" element={<Navigate to="/buyers-sellers/nifty" replace />} />
                    <Route path="/buyers-sellers/:symbol" element={<BuyersSellers />} />
                    <Route path="/expected-move/:symbol" element={<ExpectedMove />} />
                    <Route path="/expected-move" element={<ExpectedMove />} />
                    <Route path="/footprint-console" element={<FootprintConsole />} />
                    <Route path="/straddle-chart" element={<Navigate to="/straddle-chart/nifty" replace />} />
                    <Route path="/straddle-chart/:symbol" element={<StraddleChart />} />
                    <Route path="/strategy-builder" element={<StrategyBuilder />} />
                    <Route path="/strategy-builder/crypto" element={<CryptoStrategyBuilder />} />
                    <Route path="/simulator" element={<Simulator />} />
                    {/* Crypto backtester = the crypto Strategy Builder in historical-replay mode (real Delta Exchange history) */}
                    <Route path="/simulator/crypto" element={<CryptoStrategyBuilder key="historical" historical />} />
                    <Route path="/simulator/bitcoin" element={<Navigate to="/simulator/crypto" replace />} />
                    <Route path="/paper-trade" element={<PaperTrade />} />
                    <Route path="/algo-trading" element={<AlgoTrading />} />
                    <Route path="/algo-trading/reverse-fib" element={<FibAlgoTrading />} />
                    <Route path="/algo-trading/tuesday-decay" element={<TuesdayAlgoTrading />} />
                    <Route path="/historical-chart" element={<HistoricalChart />} />
                    <Route path="/equity-data" element={<EquityData />} />
                    <Route path="/equity-data/sector-rotation" element={<SectorRotation />} />
                    <Route path="/equity-data/sector-rotation/chart/:symbol" element={<SectorRotationChart />} />
                    <Route path="/equity-data/sector-performance" element={<SectorPerformance />} />
                    <Route path="/equity-data/chart/:symbol" element={<ChartWindow />} />
                    <Route path="/equity-data/chart" element={<ChartWindow />} />
                    <Route path="/equity-data/:tool" element={<EquityData />} />
                    <Route path="/pricing" element={<Pricing />} />
                    <Route path="/events" element={<EventsPage />} />
                    <Route path="/news" element={<News />} />
                    <Route path="/event-calendar" element={<EventCalendar />} />
                    <Route path="/fii-dii" element={<FiiDiiActivity />} />
                    <Route path="/terms" element={<Terms />} />
                    <Route path="/privacy-policy" element={<PrivacyPolicy />} />
                    <Route path="/privacy" element={<Navigate to="/privacy-policy" replace />} />
                    <Route path="/login" element={<Auth />} />
                    <Route path="/profile" element={<Profile />} />
                    <Route path="/forgot-password" element={<ForgotPassword />} />
                    <Route path="/reset-password" element={<ResetPassword />} />
                    <Route path="*" element={<Navigate to="/option-chain" replace />} />
                </Routes>
            </div>
            {!hideFooter && <Footer />}
        </div>
    );
}

export default App;
