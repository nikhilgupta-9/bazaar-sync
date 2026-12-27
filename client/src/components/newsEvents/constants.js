// constants.js — Shared metadata, color tokens, and pure helpers for Market News & Events.
import {
    FiTrendingUp,
    FiBriefcase,
    FiGlobe,
    FiCoffee,
    FiZap,
    FiBarChart2,
    FiLayers,
} from "react-icons/fi";

// Primary accent: Bazaar Sync Emerald (#07b36a / #2ee08e)
// Secondary accent: Cyan / Sky (#06b6d4 / #38bdf8)
export const NEWS_CATEGORIES = [
    { key: "All", label: "All News", dot: "bg-emerald-400", chipTint: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
    { key: "Indices", label: "Indices", dot: "bg-cyan-400", chipTint: "border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300" },
    { key: "Earnings", label: "Earnings", dot: "bg-emerald-400", chipTint: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
    { key: "Macro & RBI", label: "Macro & RBI", dot: "bg-violet-400", chipTint: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300" },
    { key: "Corporate", label: "Corporate", dot: "bg-amber-400", chipTint: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300" },
    { key: "Market", label: "Market", dot: "bg-sky-400", chipTint: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300" },
];

export const NEWS_CAT_MAP = Object.fromEntries(NEWS_CATEGORIES.map((c) => [c.key, c]));

export const EVENT_TYPES = [
    {
        key: "expiry",
        label: "F&O Expiries",
        shortLabel: "F&O Expiry",
        subtitle: "Weekly & monthly index/derivatives settlement dates",
        icon: FiTrendingUp,
        dot: "bg-emerald-400",
        gradient: "from-emerald-500 to-teal-500",
        badgeTint: "border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
    },
    {
        key: "corporate",
        label: "Corporate Actions",
        shortLabel: "Corporate",
        subtitle: "Results, IPOs, board meetings, dividends & filings",
        icon: FiBriefcase,
        dot: "bg-cyan-400",
        gradient: "from-cyan-500 to-blue-500",
        badgeTint: "border-cyan-500/30 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300",
    },
    {
        key: "macro",
        label: "Macro & RBI",
        shortLabel: "Macro & RBI",
        subtitle: "Monetary policy, inflation, global & fiscal updates",
        icon: FiGlobe,
        dot: "bg-violet-400",
        gradient: "from-violet-500 to-indigo-500",
        badgeTint: "border-violet-500/30 bg-violet-500/12 text-violet-700 dark:text-violet-300",
    },
    {
        key: "holiday",
        label: "Market Holidays",
        shortLabel: "Holiday",
        subtitle: "NSE & BSE equity and F&O non-trading sessions",
        icon: FiCoffee,
        dot: "bg-amber-400",
        gradient: "from-amber-500 to-orange-500",
        badgeTint: "border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300",
    },
];

export const EVENT_TYPE_MAP = Object.fromEntries(EVENT_TYPES.map((t) => [t.key, t]));

export const DATE_RANGES = [
    { key: "this_week", label: "This Week" },
    { key: "1m", label: "1 Month" },
    { key: "3m", label: "3 Months" },
    { key: "past_week", label: "Past Week" },
];

export const TAB_ITEMS = [
    { key: "news", label: "Live News", icon: FiZap },
    { key: "events", label: "Events Calendar", icon: FiLayers },
];

export const CATEGORY_ICONS = {
    Indices: FiBarChart2,
    Earnings: FiTrendingUp,
    "Macro & RBI": FiGlobe,
    Corporate: FiBriefcase,
    Market: FiZap,
};

export function parseNewsDate(row) {
    const raw = row?.publishedAt || row?.an_dt || row?.date;
    const d = raw ? new Date(raw) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
}

export function formatRelativeTime(d) {
    if (!d) return "—";
    const diffMs = Date.now() - d.getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins >= 0 && mins < 1) return "Just now";
    if (mins > 0 && mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs > 0 && hrs < 24) return `${hrs}h ago`;
    return d.toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
    });
}

export function parseYmd(ymd) {
    if (!ymd) return null;
    const clean = String(ymd).slice(0, 10);
    const [y, m, d] = clean.split("-").map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
}

export function toLocalYmd(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function formatDisplayDate(d) {
    if (!d) return "—";
    return d.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
    });
}

export function getDateBounds(rangeKey) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = new Date(today);
    const end = new Date(today);

    if (rangeKey === "past_week") {
        start.setDate(today.getDate() - 7);
        end.setDate(today.getDate());
    } else if (rangeKey === "this_week") {
        start.setDate(today.getDate());
        end.setDate(today.getDate() + 7);
    } else if (rangeKey === "1m") {
        start.setDate(today.getDate());
        end.setMonth(today.getMonth() + 1);
    } else {
        // 3m
        start.setDate(today.getDate());
        end.setMonth(today.getMonth() + 3);
    }
    end.setHours(23, 59, 59, 999);
    return { start, end };
}

export function getEventStatus(ev, todayStart) {
    const diff = Math.round((ev._date.getTime() - todayStart.getTime()) / 86400000);
    if (ev.type === "holiday") {
        if (diff === 0) return { label: "CLOSED", tone: "amber", diff };
        if (diff > 0) return { label: diff === 1 ? "TOMORROW" : `IN ${diff}D`, tone: "amber", diff };
        return { label: "CLOSED", tone: "muted", diff };
    }
    if (diff === 0) return { label: "OPEN", tone: "emerald", diff };
    if (diff === 1) return { label: "TOMORROW", tone: "cyan", diff };
    if (diff > 1 && diff <= 7) return { label: "UPCOMING", tone: "emerald", diff };
    if (diff > 7) return { label: `IN ${diff}D`, tone: "cyan", diff };
    return { label: "REPORTED", tone: "muted", diff };
}

const KNOWN_TICKERS = [
    ["BANKNIFTY", "Bank Nifty"],
    ["FINNIFTY", "Fin Nifty"],
    ["MIDCPNIFTY", "Midcap Nifty"],
    ["NIFTY", "Nifty 50"],
    ["SENSEX", "Sensex"],
    ["RELIANCE", "Reliance Ind."],
    ["TCS", "TCS"],
    ["INFY", "Infosys"],
    ["HDFCBANK", "HDFC Bank"],
    ["HDFC", "HDFC Bank"],
    ["ICICIBANK", "ICICI Bank"],
    ["ICICI", "ICICI Bank"],
    ["SBIN", "SBI"],
    ["HCLTECH", "HCL Tech"],
    ["WIPRO", "Wipro"],
    ["ITC", "ITC"],
    ["BHARTIARTL", "Bharti Airtel"],
    ["AIRTEL", "Bharti Airtel"],
    ["TATAMOTORS", "Tata Motors"],
    ["TATASTEEL", "Tata Steel"],
    ["ADANI", "Adani Group"],
    ["ZOMATO", "Zomato"],
    ["PAYTM", "Paytm"],
    ["JIO", "Jio Financial"],
    ["MCX", "MCX"],
    ["RBI", "Reserve Bank of India"],
    ["SEBI", "SEBI"],
    ["IPO", "IPO Watch"],
    ["FED", "US Federal Reserve"],
];

/**
 * Extracts a real ticker/topic chip from a headline without inventing data.
 */
export function extractTickerInfo(title = "", explicitSymbol = null) {
    if (explicitSymbol) {
        const sym = String(explicitSymbol).trim().toUpperCase();
        return { ticker: sym, exchange: sym === "SENSEX" || sym === "BANKEX" ? "BSE" : "NSE" };
    }
    const upper = String(title || "").toUpperCase();
    for (const [token, name] of KNOWN_TICKERS) {
        const re = new RegExp(`\\b${token}\\b`);
        if (re.test(upper)) {
            return {
                ticker: token,
                name,
                exchange: token === "SENSEX" ? "BSE" : ["RBI", "SEBI", "FED", "IPO"].includes(token) ? "MACRO" : "NSE",
            };
        }
    }
    return null;
}

export function extractCompanyLabel(title = "") {
    const clean = String(title || "").trim();
    const parts = clean.split(/[:\-—–]/);
    if (parts[0] && parts[0].trim().length >= 3 && parts[0].trim().length <= 42) {
        return parts[0].trim();
    }
    return clean.slice(0, 42);
}
