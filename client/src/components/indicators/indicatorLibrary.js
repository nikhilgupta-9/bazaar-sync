// Indicator catalogue for the custom "Indicators" dialog mounted inside
// TradingViewChart.jsx. Every entry here maps to a REAL built-in study
// shipped in client/public/charting_library's bundled study library —
// confirmed present by grepping the bundled JS for each exact study name
// before adding it (see Phase "Indicators dialog" notes). Nothing here is
// a stub: `tvName` is the literal string chart.createStudy() accepts.
//
// Deliberately NOT included yet (Phase 2, needs separate scoping):
// - Order Flow tools (Footprint, Per-Candle Delta, Big Trades, Session
//   Profile) — need real buy/sell-tagged trade-level tick data that hasn't
//   been confirmed available from any of this app's feeds (Angel One/Kotak/
//   Delta Exchange); building these against fabricated data would violate
//   this project's "no fabricated placeholder" convention.
//
// FVG, EPM Band, Structure BOS/CHoCH, Order Blocks, Auto Fib, Prev Day
// High/Low, MTF EMA, and MTF SMA are now real custom PineJS studies — see
// customStudies.js (wired via TradingViewChart.jsx's custom_indicators_getter).
// They are NOT native built-in studies, so `custom: true` entries below point
// at `tvName` = the custom study's own `metainfo.id` (not a stock
// createStudy() name like every other entry here). All 8 are grouped under
// one "Fx Indicators" category tab (user-requested grouping) rather than split across
// Smart Money/Trend/Multi-Timeframe. TradingView's charting_library.d.ts
// confirms there is no native "box"/"zone" plot type — FVG/Order Blocks
// render as a pair of line plots plus a `filledAreas` shaded region (a real
// documented feature), an honest approximation rather than a pixel-perfect
// native box; see customStudies.js's header comment.

export const INDICATOR_CATEGORIES = [
    { key: "ai_indicators", label: "AI Indicators" },
    { key: "order_flow", label: "Order Flow" },
    { key: "overlays", label: "Overlays" },
    { key: "trend", label: "Trend" },
    { key: "momentum", label: "Momentum" },
    { key: "volatility", label: "Volatility" },
    { key: "volume", label: "Volume" },
];

// Each entry: id (stable key for "on this chart"), label, description,
// category, tvName (exact createStudy() name for a built-in, or the custom
// study's metainfo.id when `custom: true`), forceOverlay (true pins a
// pane-type study onto the main price pane; left false lets the study use
// its own documented default pane).
export const INDICATORS = [
    {
        id: "vwap",
        label: "VWAP",
        description: "Volume Weighted Average Price",
        category: "overlays",
        tvName: "VWAP",
        forceOverlay: false,
    },
    {
        id: "anchored_vwap",
        label: "Anchored VWAP (AVWAP)",
        description: "Session/Week/Swing anchored VWAP with ±1σ Standard Deviation bands",
        category: "overlays",
        tvName: "Anchored VWAP",
        custom: true,
        forceOverlay: true,
    },
    {
        id: "ema",
        label: "EMA",
        description: "Exponential Moving Average",
        category: "trend",
        tvName: "Moving Average Exponential",
        forceOverlay: false,
    },
    {
        id: "sma",
        label: "SMA",
        description: "Simple Moving Average",
        category: "trend",
        tvName: "Moving Average",
        forceOverlay: false,
    },
    {
        id: "supertrend",
        label: "Supertrend",
        description: "ST (10, 3)",
        category: "trend",
        tvName: "SuperTrend",
        forceOverlay: false,
    },
    {
        id: "ichimoku",
        label: "Ichimoku",
        description: "Tenkan, Kijun, Cloud",
        category: "trend",
        tvName: "Ichimoku Cloud",
        forceOverlay: false,
    },
    {
        id: "psar",
        label: "PSAR",
        description: "Parabolic SAR",
        category: "trend",
        tvName: "Parabolic SAR",
        forceOverlay: false,
    },
    {
        id: "pivots",
        label: "Pivots",
        // Cosmetic text only — the bundled study's "Pivot Points Standard"
        // input does support a Camarilla type (confirmed via grep for
        // "Camarilla" in the bundled library JS), but which input id/index
        // selects it was not verified, so no default input value is forced
        // here (see CLAUDE.md Gotcha #13/#14: "test it before trusting it").
        description: "Camarilla R/S Levels",
        category: "trend",
        tvName: "Pivot Points Standard",
        forceOverlay: false,
    },
    {
        id: "rsi",
        label: "RSI",
        description: "Relative Strength Index",
        category: "momentum",
        tvName: "Relative Strength Index",
        forceOverlay: false,
    },
    {
        id: "macd",
        label: "MACD",
        description: "(12, 26, 9)",
        category: "momentum",
        tvName: "MACD",
        forceOverlay: false,
    },
    {
        id: "stochastic",
        label: "Stochastic",
        description: "(14, 3, 3)",
        category: "momentum",
        tvName: "Stochastic",
        forceOverlay: false,
    },
    {
        id: "adx",
        label: "ADX/DMI",
        description: "Directional Index",
        category: "momentum",
        tvName: "Directional Movement",
        forceOverlay: false,
    },
    {
        id: "cci",
        label: "CCI",
        description: "Commodity Channel Index",
        category: "momentum",
        tvName: "Commodity Channel Index",
        forceOverlay: false,
    },
    {
        id: "williams_r",
        label: "Williams %R",
        description: "Percent Range",
        category: "momentum",
        tvName: "Williams %R",
        forceOverlay: false,
    },
    {
        id: "mfi",
        label: "MFI",
        description: "Money Flow Index",
        category: "momentum",
        tvName: "Money Flow Index",
        forceOverlay: false,
    },
    {
        id: "bollinger",
        label: "Bollinger Bands",
        description: "BB (20, 2)",
        category: "volatility",
        tvName: "Bollinger Bands",
        forceOverlay: false,
    },
    {
        id: "atr",
        label: "ATR",
        description: "Average True Range",
        category: "volatility",
        tvName: "Average True Range",
        forceOverlay: false,
    },
    {
        id: "obv",
        label: "OBV",
        description: "On-Balance Volume",
        category: "volume",
        tvName: "On Balance Volume",
        forceOverlay: false,
    },
    {
        id: "volume_bars",
        label: "Volume Bars",
        description: "Session volume histogram",
        category: "order_flow",
        tvName: "Volume",
        forceOverlay: false,
    },
    {
        id: "of_delta",
        label: "AI Per-Candle Delta",
        description: "Buy vs Sell volume delta oscillator",
        category: "order_flow",
        tvName: "AI Order Flow: Per-Candle Delta",
        custom: true,
        forceOverlay: false,
    },
    {
        id: "of_cvd",
        label: "AI CVD",
        description: "Cumulative Volume Delta (session-anchored)",
        category: "order_flow",
        tvName: "AI Order Flow: Cumulative Volume Delta (CVD)",
        custom: true,
        forceOverlay: false,
    },
    {
        id: "of_big_trades",
        label: "AI Big Trades",
        description: "Institutional volume spike markers",
        category: "order_flow",
        tvName: "AI Order Flow: Big Trades",
        custom: true,
        forceOverlay: true,
    },
    {
        id: "of_footprint",
        label: "AI Footprint",
        description: "Bar POC & buy/sell imbalance signals",
        category: "order_flow",
        tvName: "AI Order Flow: Footprint POC & Imbalance",
        custom: true,
        forceOverlay: true,
    },
    {
        id: "of_session_vp",
        label: "AI Session Profile",
        description: "Session Volume Profile (POC / VAH / VAL)",
        category: "order_flow",
        tvName: "AI Order Flow: Session Volume Profile",
        custom: true,
        forceOverlay: true,
    },
    {
        id: "of_absorption",
        label: "AI Absorption & Exhaustion",
        description: "High-volume narrow-body absorption markers",
        category: "order_flow",
        tvName: "AI Order Flow: Absorption & Exhaustion",
        custom: true,
        forceOverlay: true,
    },
    {
        id: "of_vr_vp",
        label: "Visible Range VP",
        description: "Volume Profile Visible Range",
        category: "order_flow",
        tvName: "Volume Profile Visible Range",
        forceOverlay: true,
    },
    {
        id: "epm_band",
        label: "AI EPM Band",
        description: "Realized-vol expected move band, computed from this chart's own candles (on/off toggle)",
        category: "ai_indicators",
        tvName: "AI EPM Band",
        custom: true,
        forceOverlay: true,
    },
    {
        id: "fvg",
        label: "AI Fair Value Gap (FVG)",
        description: "Unfilled 3-candle price imbalance zones",
        category: "ai_indicators",
        tvName: "AI Fair Value Gap",
        custom: true,
        forceOverlay: true,
    },
    {
        id: "structure",
        label: "AI Market Structure",
        description: "BOS / CHoCH breakout signals",
        category: "ai_indicators",
        tvName: "AI Market Structure (BOS/CHoCH)",
        custom: true,
        forceOverlay: true,
    },
    {
        id: "order_blocks",
        label: "AI Order Blocks",
        description: "Institutional supply & demand blocks",
        category: "ai_indicators",
        tvName: "AI Order Blocks",
        custom: true,
        forceOverlay: true,
    },
    {
        id: "auto_fib",
        label: "AI Auto Fib",
        description: "Automatic Fibonacci retracement levels",
        category: "ai_indicators",
        tvName: "AI Auto Fib Retracement",
        custom: true,
        forceOverlay: true,
    },
    {
        id: "prev_day_hl",
        label: "AI Prev Day High/Low",
        description: "Previous session's high & low levels",
        category: "ai_indicators",
        tvName: "AI Previous Day High/Low",
        custom: true,
        forceOverlay: true,
    },
    {
        id: "mtf_ema",
        label: "AI MTF EMA",
        description: "EMA computed on higher timeframe",
        category: "ai_indicators",
        tvName: "AI MTF EMA",
        custom: true,
        forceOverlay: true,
    },
    {
        id: "mtf_sma",
        label: "AI MTF SMA",
        description: "SMA computed on higher timeframe",
        category: "ai_indicators",
        tvName: "AI MTF SMA",
        custom: true,
        forceOverlay: true,
    },
];

export const INDICATOR_TEMPLATES = [
    {
        id: "order_flow_pro",
        name: "Order Flow Pro",
        description: "Volume, Per-Candle Delta, CVD, Big Trades, Footprint & Session Profile",
        ids: ["volume_bars", "of_delta", "of_cvd", "of_big_trades", "of_footprint", "of_session_vp"],
    },
    {
        id: "smart_money",
        name: "Smart Money (SMC)",
        description: "Fair Value Gap, Order Blocks, Market Structure & Prev Day H/L",
        ids: ["fvg", "order_blocks", "structure", "prev_day_hl"],
    },
    {
        id: "intraday_scalper",
        name: "Intraday Scalper",
        description: "VWAP, EMA, SuperTrend, RSI & Absorption markers",
        ids: ["vwap", "ema", "supertrend", "rsi", "of_absorption"],
    },
    {
        id: "momentum_volatility",
        name: "Momentum & Volatility",
        description: "Bollinger Bands, MACD, ATR & OBV",
        ids: ["bollinger", "macd", "atr", "obv"],
    },
];

export function findIndicator(id) {
    return INDICATORS.find((i) => i.id === id) || null;
}
