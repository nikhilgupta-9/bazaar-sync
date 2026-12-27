// pages/News.jsx — Live Indian Market News page (Economic Times, LiveMint, Moneycontrol, Google News).
// Separate from /event-calendar with 1-click cross-navigation.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
    FiExternalLink,
    FiSearch,
    FiAlertCircle,
    FiClock,
    FiRefreshCw,
    FiCalendar,
    FiX,
} from "react-icons/fi";
import { fetchNews } from "../services/nseDataApi";
import PageShell from "../components/PageShell";

const CATEGORIES = ["All", "Indices", "Earnings", "Macro & RBI", "Corporate", "Market"];

const CATEGORY_TINT = {
    Indices: "border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400",
    Earnings: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
    "Macro & RBI": "border-purple-500/30 bg-purple-500/10 text-purple-600 dark:text-purple-400",
    Corporate: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
    Market: "border-line bg-surface-raised text-fg-muted",
};

function parseDate(row) {
    const raw = row.publishedAt || row.an_dt || row.date;
    const d = raw ? new Date(raw) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
}

function formatRelative(d) {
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

export default function News() {
    const [rows, setRows] = useState([]);
    const [sources, setSources] = useState([]);
    const [updatedAt, setUpdatedAt] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [query, setQuery] = useState("");
    const [category, setCategory] = useState("All");
    const [sourceFilter, setSourceFilter] = useState("All");

    const loadNews = useCallback((force = false) => {
        setLoading(true);
        fetchNews({ refresh: force })
            .then((data) => {
                setRows(Array.isArray(data.announcements) ? data.announcements : []);
                setSources(Array.isArray(data.sources) ? data.sources : []);
                setUpdatedAt(data.updatedAt || null);
                setError(null);
            })
            .catch((err) => setError(err.message))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        loadNews(false);
    }, [loadNews]);

    const categoryCounts = useMemo(() => {
        const counts = { All: rows.length };
        for (const r of rows) {
            const cat = r.category || "Market";
            counts[cat] = (counts[cat] || 0) + 1;
        }
        return counts;
    }, [rows]);

    const sourceOptions = useMemo(() => {
        const set = new Set(rows.map((r) => r.source || r.sm_name).filter(Boolean));
        return ["All", ...Array.from(set).sort((a, b) => a.localeCompare(b))];
    }, [rows]);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        return rows.filter((r) => {
            if (category !== "All" && (r.category || "Market") !== category) return false;
            if (sourceFilter !== "All" && (r.source || r.sm_name) !== sourceFilter) return false;
            if (!q) return true;
            return [r.title, r.summary, r.desc, r.source, r.sm_name, r.category]
                .filter(Boolean)
                .some((v) => String(v).toLowerCase().includes(q));
        });
    }, [rows, query, category, sourceFilter]);

    return (
        <PageShell>
            <div className="space-y-5 pb-12">
                {/* Header */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <div className="flex flex-wrap items-center gap-2">
                            <h1 className="text-xl font-extrabold text-fg sm:text-2xl">Market News</h1>
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-micro font-bold text-emerald-700 dark:text-emerald-400">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                Live Feed
                            </span>
                        </div>
                        <p className="mt-1 text-xs text-fg-muted sm:text-sm">
                            Real-time Indian stock market headlines across Nifty, Sensex, earnings, RBI macro &amp; corporate actions.
                            {updatedAt && (
                                <span className="ml-1.5 text-fg-subtle">
                                    · Updated {formatRelative(new Date(updatedAt))}
                                </span>
                            )}
                        </p>
                    </div>

                    <div className="flex items-center gap-2 self-start sm:self-auto">
                        <Link
                            to="/event-calendar"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-bold text-fg hover:bg-surface-hover transition whitespace-nowrap"
                        >
                            <FiCalendar size={13} className="text-blue-500" />
                            <span>Event Calendar</span>
                        </Link>
                        <button
                            type="button"
                            onClick={() => loadNews(true)}
                            disabled={loading}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover disabled:opacity-50 cursor-pointer transition"
                        >
                            <FiRefreshCw size={13} className={loading ? "animate-spin text-emerald-500" : ""} />
                            <span>Refresh</span>
                        </button>
                    </div>
                </div>

                {/* Filters Bar */}
                <div className="rounded-xl border border-line bg-surface p-3 shadow-xs space-y-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                        {CATEGORIES.map((cat) => {
                            const count = categoryCounts[cat] || 0;
                            const active = category === cat;
                            return (
                                <button
                                    key={cat}
                                    type="button"
                                    onClick={() => setCategory(cat)}
                                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                                        active
                                            ? "bg-emerald-600 text-white shadow-xs"
                                            : "border border-line bg-surface-muted text-fg-muted hover:text-fg hover:bg-surface-hover"
                                    }`}
                                >
                                    <span>{cat}</span>
                                    {count > 0 && (
                                        <span
                                            className={`rounded-full px-1.5 py-0.2 text-[10px] font-mono tabular-nums ${
                                                active ? "bg-white/20 text-white" : "bg-surface text-fg-subtle"
                                            }`}
                                        >
                                            {count}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <div className="relative flex-1">
                            <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" size={14} />
                            <input
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="Search headlines, stocks, RBI, Nifty, earnings…"
                                className="w-full rounded-lg border border-line bg-surface-muted py-1.5 pl-9 pr-8 text-xs text-fg placeholder:text-fg-subtle focus:border-emerald-500 focus:outline-none sm:text-sm"
                            />
                            {query && (
                                <button
                                    type="button"
                                    onClick={() => setQuery("")}
                                    aria-label="Clear search"
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg cursor-pointer"
                                >
                                    <FiX size={13} />
                                </button>
                            )}
                        </div>

                        <select
                            value={sourceFilter}
                            onChange={(e) => setSourceFilter(e.target.value)}
                            aria-label="Filter by news source"
                            className="rounded-lg border border-line bg-surface-muted px-3 py-1.5 text-xs font-semibold text-fg outline-none focus:border-emerald-500 cursor-pointer"
                        >
                            {sourceOptions.map((src) => (
                                <option key={src} value={src}>
                                    {src === "All" ? `All Sources (${sourceOptions.length - 1})` : src}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                {/* Loading Skeleton */}
                {loading && rows.length === 0 && (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {Array.from({ length: 6 }, (_, i) => (
                            <div key={i} className="h-32 rounded-xl border border-line bg-surface p-4 animate-pulse space-y-2.5">
                                <div className="h-4 w-28 rounded bg-surface-raised" />
                                <div className="h-4 w-full rounded bg-surface-raised" />
                                <div className="h-3 w-3/4 rounded bg-surface-raised" />
                            </div>
                        ))}
                    </div>
                )}

                {/* Error */}
                {!loading && error && rows.length === 0 && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-700 dark:text-amber-400">
                        <FiAlertCircle className="mt-0.5 shrink-0" size={14} />
                        <span>Market news feeds could not be loaded right now ({error}). Please click Refresh shortly.</span>
                    </div>
                )}

                {/* Empty */}
                {!loading && !error && filtered.length === 0 && (
                    <div className="rounded-xl border border-line bg-surface p-8 text-center text-xs text-fg-muted space-y-2">
                        <p className="font-semibold text-fg">No headlines match your filters.</p>
                        <button
                            type="button"
                            onClick={() => {
                                setCategory("All");
                                setSourceFilter("All");
                                setQuery("");
                            }}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                        >
                            Reset Filters
                        </button>
                    </div>
                )}

                {/* News Card Grid */}
                {filtered.length > 0 && (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {filtered.map((row, idx) => {
                            const date = parseDate(row);
                            const title = row.title || row.desc || "Market update";
                            const summary = row.summary || (row.title && row.desc !== row.title ? row.desc : "");
                            const source = row.source || row.sm_name || "Market Feed";
                            const cat = row.category || "Market";
                            const link = row.link || row.attchmntFile || null;

                            return (
                                <article
                                    key={`${source}-${idx}-${title.slice(0, 20)}`}
                                    className="group flex flex-col justify-between gap-2.5 rounded-xl border border-line bg-surface p-4 shadow-xs hover:border-emerald-500/40 hover:shadow-sm transition"
                                >
                                    <div className="space-y-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${CATEGORY_TINT[cat] || CATEGORY_TINT.Market}`}>
                                                    {cat}
                                                </span>
                                                <span className="rounded-md bg-surface-raised px-2 py-0.5 text-[10px] font-semibold text-fg-muted">
                                                    {source}
                                                </span>
                                            </div>
                                            <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-fg-subtle">
                                                <FiClock size={11} />
                                                {formatRelative(date)}
                                            </span>
                                        </div>

                                        <h2 className="text-sm font-bold leading-snug text-fg group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition">
                                            {link ? (
                                                <a href={link} target="_blank" rel="noopener noreferrer">
                                                    {title}
                                                </a>
                                            ) : (
                                                title
                                            )}
                                        </h2>

                                        {summary && (
                                            <p className="text-xs text-fg-muted leading-relaxed line-clamp-2">
                                                {summary}
                                            </p>
                                        )}
                                    </div>

                                    {link && (
                                        <div className="flex items-center justify-end pt-1 border-t border-line/60">
                                            <a
                                                href={link}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline"
                                            >
                                                <span>Read Article</span>
                                                <FiExternalLink size={11} />
                                            </a>
                                        </div>
                                    )}
                                </article>
                            );
                        })}
                    </div>
                )}

                {sources.length > 0 && (
                    <p className="text-center text-[11px] text-fg-subtle">
                        Sources: {sources.join(" · ")}
                    </p>
                )}
            </div>
        </PageShell>
    );
}
