// utils/format.js
// Indian numbering (lakh/crore) is a hard project rule — see CLAUDE.md.
// Matches the Cr/L notation used across stockmojo.in's option chain tables.
export function formatOi(value) {
    if (value == null || Number.isNaN(value)) return "-";
    const abs = Math.abs(value);
    if (abs >= 1e7) return (value / 1e7).toFixed(2) + " Cr";
    if (abs >= 1e5) return (value / 1e5).toFixed(2) + " L";
    if (abs >= 1e3) return (value / 1e3).toFixed(2) + " K";
    return String(value);
}

export function formatPrice(value) {
    if (value == null || Number.isNaN(value)) return "-";
    return value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatPercent(value) {
    if (value == null || Number.isNaN(value)) return "-";
    const sign = value > 0 ? "+" : "";
    return `${sign}${value.toFixed(2)}%`;
}

export function formatRupees(value) {
    if (value == null || Number.isNaN(value)) return "-";
    return "₹" + formatPrice(value);
}

// Add these helper functions
export function formatDateTime(dateString) {
    if (!dateString) return "-";
    try {
        const date = new Date(dateString);
        return date.toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: true,
        });
    } catch {
        return dateString;
    }
}

export function formatIstShortDateTime(dateString) {
    if (!dateString) return "—";
    try {
        const date = new Date(dateString);
        if (Number.isNaN(date.getTime())) return String(dateString);
        const formatted = date
            .toLocaleString("en-IN", {
                timeZone: "Asia/Kolkata",
                day: "2-digit",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                hour12: true,
            })
            .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
        return `${formatted} IST`;
    } catch {
        return String(dateString);
    }
}

export function formatIstDateLabel(ymdStr) {
    if (!ymdStr) return "—";
    const clean = String(ymdStr).slice(0, 10);
    const [y, m, d] = clean.split("-").map(Number);
    if (!y || !m || !d) return clean;
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${String(d).padStart(2, "0")} ${months[m - 1]} ${y}`;
}

export function formatTime12h(hhmmss) {
    if (!hhmmss) return "";
    const [hh, mm] = String(hhmmss).split(":").map(Number);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return "";
    const suffix = hh >= 12 ? "PM" : "AM";
    const h12 = hh % 12 === 0 ? 12 : hh % 12;
    return `${String(h12).padStart(2, "0")}:${String(mm).padStart(2, "0")} ${suffix}`;
}

export function formatNumber(value) {
    if (value == null || Number.isNaN(value)) return "-";
    return value.toLocaleString("en-IN");
}