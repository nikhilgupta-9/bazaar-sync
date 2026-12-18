// data/tools.js — the tool catalog rendered on Home.jsx
export const TOOLS = [
    {
        to: "/simulator",
        title: "Option Backtester",
        badge: "1-Min Tick Replay",
        image: "/images/hero-backtest-terminal.jpg",
        icon: "backtest",
        desc: "Step through real historical trading days minute by minute with multi-strike option chains, SL/Target rules, and live MTM equity curves.",
        highlights: [
            "Real stored Indian F&O & Crypto 1-min option prices",
            "Play, pause, step bar-by-bar & adjust replay speed",
            "Instant MTM payoff tracking, SL/Target & trade logs",
        ],
    },
    {
        to: "/strategy-builder",
        title: "Strategy Builder",
        badge: "Live Greeks & Payoff",
        image: "/images/indian-nse-workspace.jpg",
        icon: "strategy",
        desc: "Construct multi-leg Indian F&O and Crypto option strategies with real-time Black-Scholes Greeks, ±1SD/±2SD bands, and What-If stress sliders.",
        highlights: [
            "11 ready-made presets (Straddle, Condor, Butterfly & more)",
            "Expiry P&L + Today MTM curves with Probability of Profit",
            "Live Spot, IV & Time-to-Expiry what-if simulations",
        ],
    },
    {
        to: "/option-chain",
        title: "Live Option Chain Matrix",
        badge: "NSE & Crypto Live",
        image: "/images/indian-nse-workspace.jpg",
        icon: "chain",
        desc: "High-density real-time option chain with Call/Put Open Interest bars, OI change, PCR, Max Pain, and live IV skew.",
        highlights: [
            "Sub-second Socket.io streaming ticks for NSE & BTC/ETH",
            "Instant OI buildup badges & Call vs Put dominance bars",
            "ATM highlighting, strike filters & Max Pain calculation",
        ],
    },
    {
        to: "/paper-trade",
        title: "Virtual Paper Trading",
        badge: "₹5,00,000 Virtual",
        image: "/images/global-crypto-replay.jpg",
        icon: "papertrade",
        desc: "Forward-test Indian F&O and Crypto options live against real market feeds with virtual capital, margin tracking, and MTM analytics.",
        highlights: [
            "Start with ₹50,000 trial or ₹5,00,000 Pro paper capital",
            "Long & short option execution with live MTM updates",
            "Full position ledger & risk-free strategy validation",
        ],
    },
    {
        to: "/historical-chart",
        title: "Historical Contract Charts",
        badge: "TradingView Charts",
        image: "/images/global-crypto-replay.jpg",
        icon: "historicalchart",
        desc: "Database-backed 1-minute to daily candlestick charts across NSE indices, stocks, and crypto options with full drawing tools.",
        highlights: [
            "Interactive TradingView Charting Library experience",
            "Multi-timeframe 1m, 5m, 15m, 1H & Daily candles",
            "Inspect spot, futures, and individual strike contracts",
        ],
    },
    {
        to: "/equity-data",
        title: "Equity Data & Market Map",
        badge: "210+ F&O Stocks",
        image: "/images/indian-nse-workspace.jpg",
        icon: "equitydata",
        desc: "Track Indian market breadth with Sector Rotation (RRG), Sector Performance heatmaps, 52-Week High/Low breakouts, and Most Active F&O.",
        highlights: [
            "Relative Rotation Graphs (RRG) & sector heatmaps",
            "52-Week High/Low & Industry Momentum scanners",
            "7 Benchmark Indices + 210 F&O universe breadth",
        ],
    },
];

export const POPULAR = ["/simulator", "/strategy-builder", "/option-chain", "/paper-trade", "/historical-chart", "/equity-data"];
