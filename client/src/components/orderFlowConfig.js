// Shared vibrant VolumeLens-inspired visual palette & helpers for Order Flow tools.
export const ORDER_FLOW_VISUALS = {
    volume_bars: {
        color: "#00c853",
        lightColor: "#009940",
        bg: "rgba(0, 200, 83, 0.16)",
        border: "rgba(0, 200, 83, 0.45)",
        badge: null,
        label: "Volume Bars",
    },
    of_delta: {
        color: "#00e676",
        lightColor: "#059669",
        bg: "rgba(0, 230, 118, 0.16)",
        border: "rgba(0, 230, 118, 0.45)",
        badge: null,
        label: "Per-Candle Delta",
    },
    of_cvd: {
        color: "#2979ff",
        lightColor: "#1d4ed8",
        bg: "rgba(41, 121, 255, 0.17)",
        border: "rgba(41, 121, 255, 0.48)",
        badge: null,
        label: "Cumulative Delta (CVD)",
    },
    of_big_trades: {
        color: "#00e5ff",
        lightColor: "#0284c7",
        bg: "rgba(0, 229, 255, 0.16)",
        border: "rgba(0, 229, 255, 0.46)",
        badge: null,
        label: "Big Trades",
    },
    of_footprint: {
        color: "#ffb300",
        lightColor: "#d97706",
        bg: "rgba(255, 179, 0, 0.18)",
        border: "rgba(255, 179, 0, 0.50)",
        badge: null,
        label: "Footprint",
    },
    of_session_vp: {
        color: "#818cf8",
        lightColor: "#4f46e5",
        bg: "rgba(129, 140, 248, 0.18)",
        border: "rgba(129, 140, 248, 0.48)",
        badge: "SVP",
        label: "Session Profile",
    },
    of_absorption: {
        color: "#ff1744",
        lightColor: "#e11d48",
        bg: "rgba(255, 23, 68, 0.16)",
        border: "rgba(255, 23, 68, 0.45)",
        badge: null,
        label: "Absorption & Exhaustion",
    },
    prev_day_hl: {
        color: "#38bdf8",
        lightColor: "#0284c7",
        bg: "rgba(56, 189, 248, 0.16)",
        border: "rgba(56, 189, 248, 0.45)",
        badge: "MTF",
        label: "Multi-Timeframe Analysis",
    },
    option_chain: {
        color: "#c084fc",
        lightColor: "#7e22ce",
        bg: "rgba(192, 132, 252, 0.17)",
        border: "rgba(192, 132, 252, 0.46)",
        badge: "OC",
        label: "Option Chain",
    },
    of_vr_vp: {
        color: "#fbbf24",
        lightColor: "#b45309",
        bg: "rgba(251, 191, 36, 0.18)",
        border: "rgba(251, 191, 36, 0.48)",
        badge: "FRVP",
        label: "Fixed Range VP",
    },
    hide_candles: {
        color: "#fb923c",
        lightColor: "#ea580c",
        bg: "rgba(251, 146, 60, 0.16)",
        border: "rgba(251, 146, 60, 0.45)",
        badge: null,
        label: "Hide Candles",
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
