// constants.js — Shared metadata, color tokens, and pure helpers for Market News & Events.
import {
    FiTrendingUp,
    FiBriefcase,
    FiGlobe,
    FiCoffee,
    FiZap,
    FiBarChart2,
    FiLayers,
    FiScissors,
    FiFileText,
    FiAward,
    FiRepeat,
    FiDollarSign,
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
        key: "stock_split",
        label: "Stock Split",
        shortLabel: "Split",
        subtitle: "Share face-value sub-divisions & ratio announcements",
        icon: FiScissors,
        dot: "bg-purple-400",
        gradient: "from-purple-500 to-violet-600 text-white",
        badgeTint: "border-purple-500/30 bg-purple-500/12 text-purple-700 dark:text-purple-300",
    },
    {
        key: "rights_issue",
        label: "Rights Issue",
        shortLabel: "Rights",
        subtitle: "Existing shareholder rights offerings & entitlement dates",
        icon: FiFileText,
        dot: "bg-cyan-400",
        gradient: "from-cyan-500 to-blue-600 text-white",
        badgeTint: "border-cyan-500/30 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300",
    },
    {
        key: "results",
        label: "Results",
        shortLabel: "Results",
        subtitle: "Quarterly & annual financial earnings announcements",
        icon: FiBarChart2,
        dot: "bg-slate-300",
        gradient: "from-white to-slate-300 text-slate-900 border border-slate-300/60",
        badgeTint: "border-slate-400/40 bg-slate-500/12 text-slate-700 dark:text-slate-200",
    },
    {
        key: "buyback",
        label: "Share Buyback",
        shortLabel: "Buyback",
        subtitle: "Open-market & tender-offer share repurchase programs",
        icon: FiRepeat,
        dot: "bg-orange-400",
        gradient: "from-orange-500 to-amber-600 text-white",
        badgeTint: "border-orange-500/30 bg-orange-500/12 text-orange-700 dark:text-orange-300",
    },
    {
        key: "dividend",
        label: "Dividend",
        shortLabel: "Dividend",
        subtitle: "Interim, final & special cash dividend declarations",
        icon: FiDollarSign,
        dot: "bg-emerald-400",
        gradient: "from-emerald-500 to-green-600 text-white",
        badgeTint: "border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
    },
    {
        key: "expiry",
        label: "F&O Expiries",
        shortLabel: "F&O Expiry",
        subtitle: "Weekly & monthly index/derivatives settlement dates",
        icon: FiTrendingUp,
        dot: "bg-teal-400",
        gradient: "from-teal-500 to-emerald-600 text-white",
        badgeTint: "border-teal-500/30 bg-teal-500/12 text-teal-700 dark:text-teal-300",
    },
    {
        key: "corporate",
        label: "Corporate Actions",
        shortLabel: "Corporate",
        subtitle: "IPOs, listings, board meetings & regulatory filings",
        icon: FiBriefcase,
        dot: "bg-sky-400",
        gradient: "from-sky-500 to-indigo-600 text-white",
        badgeTint: "border-sky-500/30 bg-sky-500/12 text-sky-700 dark:text-sky-300",
    },
    {
        key: "macro",
        label: "Macro & RBI",
        shortLabel: "Macro & RBI",
        subtitle: "Monetary policy, inflation, global & fiscal updates",
        icon: FiGlobe,
        dot: "bg-fuchsia-400",
        gradient: "from-fuchsia-500 to-indigo-600 text-white",
        badgeTint: "border-fuchsia-500/30 bg-fuchsia-500/12 text-fuchsia-700 dark:text-fuchsia-300",
    },
    {
        key: "holiday",
        label: "Market Holidays",
        shortLabel: "Holiday",
        subtitle: "NSE & BSE equity and F&O non-trading sessions",
        icon: FiCoffee,
        dot: "bg-amber-400",
        gradient: "from-amber-400 to-rose-500 text-white",
        badgeTint: "border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300",
    },
];

export const EVENT_TYPE_MAP = Object.fromEntries(EVENT_TYPES.map((t) => [t.key, t]));

/**
 * Maps raw backend events into specific unique-gradient accordion categories
 * without inventing any fake records.
 */
export function classifyEventCategory(ev) {
    const rawType = String(ev?.type || "").toLowerCase();
    if (rawType === "expiry") return "expiry";
    if (rawType === "holiday") return "holiday";
    if (rawType === "macro") return "macro";

    const text = `${ev?.title || ""} ${ev?.description || ""}`.toLowerCase();
    if (/\b(stock\s+split|share\s+split|sub-?division)\b/.test(text)) return "stock_split";
    if (/\b(rights?\s+issue)\b/.test(text)) return "rights_issue";
    if (/\b(buyback|buy-?back|tender\s+offer)\b/.test(text)) return "buyback";
    if (/\b(dividend)\b/.test(text) && !/\b(q[1-4]\s+results?|earnings\s+result)\b/.test(text)) return "dividend";
    if (/\b(q[1-4]\s+results?|earnings\s+result|financial\s+results?|quarterly\s+results?|results\s+date)\b/.test(text)) return "results";
    if (/\b(dividend)\b/.test(text)) return "dividend";
    return "corporate";
}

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
