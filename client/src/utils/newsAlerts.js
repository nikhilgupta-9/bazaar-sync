// utils/newsAlerts.js — Shared alert preferences, read-state & classifier for global NotificationBell and Live News Alerts panel.

export const ALERTS_STORAGE_KEY = "bazaar_sync_news_alerts_v2";
export const READ_IDS_STORAGE_KEY = "bazaar_sync_news_read_ids_v1";
export const ALERTS_UPDATED_EVENT = "bs-alerts-updated";

export const ALERT_GROUPS = [
    { key: "All", label: "All" },
    { key: "Results", label: "Results" },
    { key: "General", label: "General" },
    { key: "Global", label: "Global" },
];

export const DEFAULT_ALERTS = {
    All: false,
    Results: false,
    General: false,
    Global: false,
};

export function loadAlertPrefs() {
    try {
        const raw = localStorage.getItem(ALERTS_STORAGE_KEY);
        if (!raw) return { ...DEFAULT_ALERTS };
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object") return { ...DEFAULT_ALERTS };
        return {
            All: Boolean(parsed.All),
            Results: Boolean(parsed.Results),
            General: Boolean(parsed.General),
            Global: Boolean(parsed.Global),
        };
    } catch {
        return { ...DEFAULT_ALERTS };
    }
}

export function saveAlertPrefs(next) {
    try {
        localStorage.setItem(ALERTS_STORAGE_KEY, JSON.stringify(next));
    } catch { /* ignore */ }
    window.dispatchEvent(new Event(ALERTS_UPDATED_EVENT));
}

export function getAlertStatusLabel(prefs) {
    if (prefs?.All) return "All On";
    const enabled = ["Results", "General", "Global"].filter((k) => prefs?.[k]);
    if (enabled.length === 0) return "All Off";
    if (enabled.length === 3) return "All On";
    return `${enabled.length} On`;
}

export function getNewsItemId(row) {
    const base = row?.link || row?.attchmntFile || `${row?.source || "s"}|${row?.publishedAt || row?.an_dt || ""}|${row?.title || row?.desc || ""}`;
    return String(base).slice(0, 180);
}

export function classifyNewsAlertGroup(row) {
    const cat = String(row?.category || "").toLowerCase();
    const text = `${row?.title || ""} ${row?.summary || ""} ${row?.desc || ""}`.toLowerCase();
    if (cat === "earnings" || /\b(q[1-4]\s*results?|earnings|dividend|net profit|revenue|quarterly results|results date)\b/.test(text)) {
        return "Results";
    }
    if (cat === "macro & rbi" || /\b(fed|fomc|us |global|gold|silver|crude|dollar|nasdaq|dow|s&p|tariff|china|europe|japan|rbi|inflation|cpi|gdp|bond yield)\b/.test(text)) {
        return "Global";
    }
    return "General";
}

export function matchesAlertPrefs(row, prefs) {
    if (!prefs) return false;
    if (prefs.All) return true;
    const grp = classifyNewsAlertGroup(row);
    return Boolean(prefs[grp]);
}

export function loadReadIds() {
    try {
        const raw = localStorage.getItem(READ_IDS_STORAGE_KEY);
        if (!raw) return new Set();
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? new Set(arr) : new Set();
    } catch {
        return new Set();
    }
}

export function saveReadIds(set) {
    try {
        const trimmed = Array.from(set).slice(-250);
        localStorage.setItem(READ_IDS_STORAGE_KEY, JSON.stringify(trimmed));
    } catch { /* ignore */ }
    window.dispatchEvent(new Event(ALERTS_UPDATED_EVENT));
}
