// Shared vibrant VolumeLens-inspired visual palette & helpers for Order Flow tools.
export const ORDER_FLOW_VISUALS = {
    volume_bars: {
        color: "#14b8a6",
        lightColor: "#0d9488",
        dotColor: "#14b8a6",
        bg: "rgba(20, 184, 166, 0.16)",
        border: "rgba(20, 184, 166, 0.45)",
        badge: null,
        label: "Volume Bars",
        subtitle: "Shares traded in each candle",
        hasSettings: true,
    },
    of_delta: {
        color: "#22c55e",
        lightColor: "#059669",
        dotColor: "#22c55e",
        bg: "rgba(34, 197, 94, 0.16)",
        border: "rgba(34, 197, 94, 0.45)",
        badge: null,
        label: "Per-Candle Delta",
        subtitle: "Buying minus selling, for each candle",
        hasSettings: true,
    },
    of_cvd: {
        color: "#2979ff",
        lightColor: "#1d4ed8",
        dotColor: "#2979ff",
        bg: "rgba(41, 121, 255, 0.17)",
        border: "rgba(41, 121, 255, 0.48)",
        badge: null,
        label: "Cumulative Delta (CVD)",
        subtitle: "Running sum of buying minus selling",
        hasSettings: true,
    },
    of_big_trades: {
        color: "#06b6d4",
        lightColor: "#0891b2",
        dotColor: "#06b6d4",
        bg: "rgba(6, 182, 212, 0.16)",
        border: "rgba(6, 182, 212, 0.46)",
        badge: null,
        label: "Big Trades",
        subtitle: "Single big orders, as bubbles",
        hasSettings: true,
    },
    of_footprint: {
        color: "#eab308",
        lightColor: "#ca8a04",
        dotColor: "#eab308",
        bg: "rgba(234, 179, 8, 0.18)",
        border: "rgba(234, 179, 8, 0.50)",
        badge: null,
        label: "Footprint",
        subtitle: "Buyers and sellers at every price, inside each candle",
        hasSettings: true,
    },
    of_session_vp: {
        color: "#3b82f6",
        lightColor: "#2563eb",
        dotColor: "#3b82f6",
        bg: "rgba(59, 130, 246, 0.18)",
        border: "rgba(59, 130, 246, 0.48)",
        badge: "SVP",
        label: "Session Profile",
        subtitle: "Where the most shares traded in the session",
        hasSettings: true,
    },
    of_absorption: {
        color: "#ff1744",
        lightColor: "#e11d48",
        dotColor: "#ff1744",
        bg: "rgba(255, 23, 68, 0.16)",
        border: "rgba(255, 23, 68, 0.45)",
        badge: null,
        label: "Absorption & Exhaustion",
        subtitle: "High volume with weak price follow-through",
        hasSettings: true,
    },
    prev_day_hl: {
        color: "#38bdf8",
        lightColor: "#0284c7",
        dotColor: "#38bdf8",
        bg: "rgba(56, 189, 248, 0.16)",
        border: "rgba(56, 189, 248, 0.45)",
        badge: "MTF",
        label: "Multi-Timeframe Analysis",
        subtitle: "Higher-timeframe bias & key levels",
        hasSettings: false,
    },
    option_chain: {
        color: "#c084fc",
        lightColor: "#7e22ce",
        dotColor: "#c084fc",
        bg: "rgba(192, 132, 252, 0.17)",
        border: "rgba(192, 132, 252, 0.46)",
        badge: "OC",
        label: "Option Chain",
        subtitle: "Live strikes, OI & IV popup",
        hasSettings: false,
    },
    of_vr_vp: {
        color: "#f59e0b",
        lightColor: "#d97706",
        dotColor: "#f59e0b",
        bg: "rgba(245, 158, 11, 0.18)",
        border: "rgba(245, 158, 11, 0.48)",
        badge: "FRVP",
        label: "Fixed Range VP",
        subtitle: "Drag across candles to see the volume of that stretch",
        hasSettings: false,
    },
    hide_candles: {
        color: "#fb923c",
        lightColor: "#ea580c",
        dotColor: "#fb923c",
        bg: "rgba(251, 146, 60, 0.16)",
        border: "rgba(251, 146, 60, 0.45)",
        badge: null,
        label: "Hide Candles",
        subtitle: "Show only overlays on the chart",
        hasSettings: false,
    },
};

export function getOptionChainUrl(symbol) {
    const raw = String(symbol || "NIFTY").trim().toUpperCase();
    const cleaned = raw.replace(/^(NSE|BSE|NFO|MCX|CRYPTO|DELTA):/, "");
    if (/(BTC|ETH|SOL|XRP|DOGE|ADA|AVAX|LINK|DOT|MATIC)(USD|USDT|PERP)?$/.test(cleaned)) {
        const coin = cleaned.replace(/(USDT|USD|PERP)$/, "").toLowerCase();
        return `/option-chain/crypto/${coin}`;
    }
    if (cleaned.includes("BANKNIFTY")) return "/option-chain/banknifty";
    if (cleaned.includes("FINNIFTY")) return "/option-chain/finnifty";
    if (cleaned.includes("MIDCPNIFTY") || cleaned.includes("MIDCAP")) return "/option-chain/midcpnifty";
    if (cleaned.includes("SENSEX")) return "/option-chain/sensex";
    if (cleaned.includes("NIFTY")) return "/option-chain/nifty";
    return `/option-chain/${cleaned.toLowerCase()}`;
}
