// pages/EventCalendar.jsx — Real Indian Market Event Calendar:
// NSE/BSE Holidays + Weekly/Monthly F&O Expiries + Corporate & Macro headlines.
// Supports both List Timeline and Interactive Month Calendar Grid views.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
    FiCalendar,
    FiList,
    FiAlertCircle,
    FiBriefcase,
    FiCoffee,
    FiClock,
    FiRefreshCw,
    FiExternalLink,
    FiChevronLeft,
    FiChevronRight,
    FiGlobe,
    FiTrendingUp,
} from "react-icons/fi";
import { fetchEventCalendar } from "../services/nseDataApi";
import PageShell from "../components/PageShell";

const TYPE_META = {
    expiry: {
        label: "F&O Expiry",
        icon: FiTrendingUp,
        dot: "bg-emerald-500",
        tint: "bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-400",
    },
    holiday: {
        label: "Market Holiday",
        icon: FiCoffee,
        dot: "bg-amber-500",
        tint: "bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-400",
    },
    corporate: {
        label: "Corporate",
        icon: FiBriefcase,
        dot: "bg-blue-500",
        tint: "bg-blue-500/10 text-blue-600 border-blue-500/30 dark:text-blue-400",
    },
    macro: {
        label: "Macro & RBI",
        icon: FiGlobe,
        dot: "bg-purple-500",
        tint: "bg-purple-500/10 text-purple-600 border-purple-500/30 dark:text-purple-400",
    },
    webinar: {
        label: "Event",
        icon: FiCalendar,
        dot: "bg-sky-500",
        tint: "bg-sky-500/10 text-sky-600 border-sky-500/30 dark:text-sky-400",
    },
};

function parseYmd(ymd) {
    if (!ymd) return null;
    const clean = String(ymd).slice(0, 10);
    const [y, m, d] = clean.split("-").map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
}

function toLocalYmd(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getCountdown(dateObj) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diff = Math.round((dateObj.getTime() - today.getTime()) / 86400000);
    if (diff === 0) return { label: "Today", cls: "bg-emerald-600 text-white" };
    if (diff === 1) return { label: "Tomorrow", cls: "bg-blue-600 text-white" };
    if (diff > 1 && diff <= 7) return { label: `In ${diff}d`, cls: "bg-blue-500/15 text-blue-600 dark:text-blue-400" };
    if (diff < 0) return { label: "Past", cls: "bg-surface-raised text-fg-subtle" };
    return { label: `In ${diff}d`, cls: "bg-surface-raised text-fg-muted" };
}

export default function EventCalendar() {
    const [events, setEvents] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [filter, setFilter] = useState("all"); // 'all' | 'expiry' | 'holiday' | 'corporate' | 'macro'
    const [scope, setScope] = useState("upcoming"); // 'upcoming' | 'all'
    const [viewMode, setViewMode] = useState("list"); // 'list' | 'calendar'
    const [selectedDay, setSelectedDay] = useState(null);
    const [monthCursor, setMonthCursor] = useState(() => {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), 1);
    });

    const loadCalendar = useCallback((force = false) => {
        setLoading(true);
        fetchEventCalendar({ refresh: force })
            .then((data) => {
                setEvents(Array.isArray(data.events) ? data.events : []);
                setError(null);
            })
            .catch((err) => setError(err.message))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        loadCalendar(false);
    }, [loadCalendar]);

    const todayStart = useMemo(() => {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        return d;
    }, []);

    const normalized = useMemo(() => {
        return events
            .map((e) => {
                const _date = parseYmd(e.date);
                return _date ? { ...e, _date, _ymd: toLocalYmd(_date) } : null;
            })
            .filter(Boolean)
            .sort((a, b) => a._date - b._date);
    }, [events]);

    const scoped = useMemo(() => {
        if (scope === "all") return normalized;
        return normalized.filter((e) => e._date >= todayStart || e.type === "corporate" || e.type === "macro");
    }, [normalized, scope, todayStart]);

    const counts = useMemo(() => {
        const c = { all: scoped.length, expiry: 0, holiday: 0, corporate: 0, macro: 0 };
        for (const e of scoped) {
            if (e.type === "expiry") c.expiry++;
            else if (e.type === "holiday") c.holiday++;
            else if (e.type === "corporate") c.corporate++;
            else if (e.type === "macro") c.macro++;
        }
        return c;
    }, [scoped]);

    const filtered = useMemo(() => {
        return scoped.filter((e) => {
            if (filter !== "all" && e.type !== filter) return false;
            if (viewMode === "calendar" && selectedDay && e._ymd !== selectedDay) return false;
            return true;
        });
    }, [scoped, filter, viewMode, selectedDay]);

    // Group events by Month Year for List timeline
    const groupedByMonth = useMemo(() => {
        const groups = new Map();
        for (const ev of filtered) {
            const key = ev._date.toLocaleString("en-IN", { month: "long", year: "numeric" });
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(ev);
        }
        return Array.from(groups.entries());
    }, [filtered]);

    // Month Grid cells
    const calendarCells = useMemo(() => {
        const year = monthCursor.getFullYear();
        const month = monthCursor.getMonth();
        const firstDay = new Date(year, month, 1).getDay();
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        const byDay = new Map();
        for (const ev of normalized) {
            if (filter !== "all" && ev.type !== filter) continue;
            if (ev._date.getFullYear() === year && ev._date.getMonth() === month) {
                const list = byDay.get(ev._ymd) || [];
                list.push(ev);
                byDay.set(ev._ymd, list);
            }
        }
        const cells = [];
        for (let i = 0; i < firstDay; i++) cells.push(null);
        for (let d = 1; d <= daysInMonth; d++) {
            const dt = new Date(year, month, d);
            const ymd = toLocalYmd(dt);
            cells.push({ day: d, ymd, events: byDay.get(ymd) || [], isToday: ymd === toLocalYmd(todayStart) });
        }
        return cells;
    }, [monthCursor, normalized, filter, todayStart]);

    return (
        <PageShell>
            <div className="space-y-5 pb-12">
                {/* Header */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <h1 className="text-xl font-extrabold text-fg sm:text-2xl">Event Calendar</h1>
                        <p className="mt-1 text-xs text-fg-muted sm:text-sm">
                            NSE/BSE market holidays, upcoming weekly &amp; monthly F&amp;O expiries, corporate &amp; RBI macro events.
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                        <div className="inline-flex rounded-xl border border-line bg-surface p-0.5">
                            <button
                                type="button"
                                onClick={() => {
                                    setViewMode("list");
                                    setSelectedDay(null);
                                }}
                                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer transition ${
                                    viewMode === "list" ? "bg-surface-raised text-fg shadow-xs" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                <FiList size={13} /> List
                            </button>
                            <button
                                type="button"
                                onClick={() => setViewMode("calendar")}
                                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer transition ${
                                    viewMode === "calendar" ? "bg-surface-raised text-fg shadow-xs" : "text-fg-muted hover:text-fg"
                                }`}
                            >
                                <FiCalendar size={13} /> Calendar
                            </button>
                        </div>

                        <Link
                            to="/news"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-bold text-fg hover:bg-surface-hover transition whitespace-nowrap"
                        >
                            <FiClock size={13} className="text-emerald-500" />
                            <span>Market News</span>
                        </Link>
                        <button
                            type="button"
                            onClick={() => loadCalendar(true)}
                            disabled={loading}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-fg hover:bg-surface-hover disabled:opacity-50 cursor-pointer transition"
                        >
                            <FiRefreshCw size={13} className={loading ? "animate-spin text-emerald-500" : ""} />
                            <span>Refresh</span>
                        </button>
                    </div>
                </div>

                {/* KPI Summary Cards */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {[
                        { id: "expiry", label: "F&O Expiries", val: counts.expiry, cls: "text-emerald-600 dark:text-emerald-400" },
                        { id: "holiday", label: "Market Holidays", val: counts.holiday, cls: "text-amber-600 dark:text-amber-400" },
                        { id: "corporate", label: "Corporate Events", val: counts.corporate, cls: "text-blue-600 dark:text-blue-400" },
                        { id: "macro", label: "Macro & RBI", val: counts.macro, cls: "text-purple-600 dark:text-purple-400" },
                    ].map((card) => (
                        <button
                            key={card.id}
                            type="button"
                            onClick={() => setFilter(filter === card.id ? "all" : card.id)}
                            className={`rounded-xl border p-3.5 text-left transition cursor-pointer ${
                                filter === card.id
                                    ? "border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/40"
                                    : "border-line bg-surface hover:bg-surface-hover"
                            }`}
                        >
                            <div className="text-xs font-medium text-fg-muted">{card.label}</div>
                            <div className={`mt-1 text-xl font-bold font-mono tabular-nums sm:text-2xl ${card.cls}`}>
                                {card.val}
                            </div>
                        </button>
                    ))}
                </div>

                {/* Filters Row */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                        {[
                            { key: "all", label: `All (${counts.all})` },
                            { key: "expiry", label: "F&O Expiries" },
                            { key: "holiday", label: "Market Holidays" },
                            { key: "corporate", label: "Corporate" },
                            { key: "macro", label: "Macro & RBI" },
                        ].map((f) => (
                            <button
                                key={f.key}
                                type="button"
                                onClick={() => setFilter(f.key)}
                                className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                                    filter === f.key
                                        ? "bg-emerald-600 text-white"
                                        : "border border-line bg-surface text-fg-muted hover:bg-surface-hover hover:text-fg"
                                }`}
                            >
                                {f.label}
                            </button>
                        ))}
                    </div>

                    <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-xs">
                        <button
                            type="button"
                            onClick={() => setScope("upcoming")}
                            className={`rounded-md px-2.5 py-1 font-semibold cursor-pointer ${
                                scope === "upcoming" ? "bg-surface-raised text-fg" : "text-fg-muted"
                            }`}
                        >
                            Upcoming
                        </button>
                        <button
                            type="button"
                            onClick={() => setScope("all")}
                            className={`rounded-md px-2.5 py-1 font-semibold cursor-pointer ${
                                scope === "all" ? "bg-surface-raised text-fg" : "text-fg-muted"
                            }`}
                        >
                            All 2026–27
                        </button>
                    </div>
                </div>

                {/* Interactive Month Calendar Grid */}
                {viewMode === "calendar" && (
                    <div className="rounded-xl border border-line bg-surface p-3.5 sm:p-4 shadow-xs space-y-3">
                        <div className="flex items-center justify-between">
                            <button
                                type="button"
                                onClick={() => setMonthCursor(new Date(monthCursor.getFullYear(), monthCursor.getMonth() - 1, 1))}
                                className="rounded-lg border border-line p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer"
                                aria-label="Previous month"
                            >
                                <FiChevronLeft size={16} />
                            </button>
                            <div className="text-sm font-bold text-fg">
                                {monthCursor.toLocaleString("en-IN", { month: "long", year: "numeric" })}
                            </div>
                            <button
                                type="button"
                                onClick={() => setMonthCursor(new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 1))}
                                className="rounded-lg border border-line p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer"
                                aria-label="Next month"
                            >
                                <FiChevronRight size={16} />
                            </button>
                        </div>

                        <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase text-fg-subtle">
                            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                                <div key={d} className="py-1">{d}</div>
                            ))}
                        </div>

                        <div className="grid grid-cols-7 gap-1">
                            {calendarCells.map((cell, i) =>
                                cell ? (
                                    <button
                                        key={cell.ymd}
                                        type="button"
                                        onClick={() => setSelectedDay(selectedDay === cell.ymd ? null : cell.ymd)}
                                        className={`min-h-[54px] sm:min-h-[68px] rounded-lg border p-1.5 text-left transition cursor-pointer flex flex-col justify-between ${
                                            selectedDay === cell.ymd
                                                ? "border-emerald-500 bg-emerald-500/15 ring-1 ring-emerald-500/40"
                                                : cell.isToday
                                                  ? "border-blue-500/50 bg-blue-500/5"
                                                  : "border-line bg-surface-muted/40 hover:bg-surface-hover"
                                        }`}
                                    >
                                        <span className={`text-xs font-mono font-bold ${cell.isToday ? "text-blue-600 dark:text-blue-400" : "text-fg"}`}>
                                            {cell.day}
                                        </span>
                                        {cell.events.length > 0 && (
                                            <div className="flex flex-wrap items-center gap-1 mt-1">
                                                {cell.events.slice(0, 3).map((ev, idx) => (
                                                    <span
                                                        key={idx}
                                                        className={`h-2 w-2 rounded-full ${(TYPE_META[ev.type] || TYPE_META.corporate).dot}`}
                                                        title={ev.title}
                                                    />
                                                ))}
                                                {cell.events.length > 3 && (
                                                    <span className="text-[9px] font-bold text-fg-subtle">+{cell.events.length - 3}</span>
                                                )}
                                            </div>
                                        )}
                                    </button>
                                ) : (
                                    <div key={`empty-${i}`} />
                                )
                            )}
                        </div>

                        {selectedDay && (
                            <div className="flex items-center justify-between pt-2 border-t border-line text-xs">
                                <span className="text-fg-muted">
                                    Showing events on <strong className="text-fg">{selectedDay}</strong>
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setSelectedDay(null)}
                                    className="font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                                >
                                    Show all dates
                                </button>
                            </div>
                        )}
                    </div>
                )}

                {/* Loading / Error / Empty */}
                {loading && events.length === 0 && (
                    <div className="rounded-xl border border-line bg-surface p-6 text-center text-xs text-fg-muted">
                        Loading event calendar…
                    </div>
                )}

                {!loading && error && events.length === 0 && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-700 dark:text-amber-400">
                        <FiAlertCircle className="mt-0.5 shrink-0" size={14} />
                        <span>Could not load event calendar ({error}). Click Refresh to retry.</span>
                    </div>
                )}

                {!loading && !error && filtered.length === 0 && (
                    <div className="rounded-xl border border-line bg-surface p-6 text-center text-xs text-fg-muted">
                        No events found for this filter.
                    </div>
                )}

                {/* Month-Grouped Event List */}
                {groupedByMonth.map(([monthTitle, items]) => (
                    <section key={monthTitle} className="space-y-2">
                        <h2 className="text-xs font-bold uppercase tracking-wider text-fg-subtle px-1">
                            {monthTitle} ({items.length})
                        </h2>
                        <ul className="space-y-2">
                            {items.map((ev, idx) => {
                                const meta = TYPE_META[ev.type] || TYPE_META.corporate;
                                const Icon = meta.icon;
                                const cd = getCountdown(ev._date);
                                return (
                                    <li
                                        key={`${ev.type}-${ev._ymd}-${ev.symbol || idx}`}
                                        className="flex items-start gap-3 rounded-xl border border-line bg-surface p-3.5 sm:p-4 shadow-xs hover:border-emerald-500/30 transition"
                                    >
                                        <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-lg border border-line bg-surface-raised">
                                            <span className="text-[10px] font-bold text-fg-subtle uppercase">
                                                {ev._date.toLocaleString("en-IN", { month: "short" })}
                                            </span>
                                            <span className="text-sm font-extrabold font-mono text-fg">{ev._date.getDate()}</span>
                                        </div>

                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${meta.tint}`}>
                                                    <Icon size={10} /> {meta.label}
                                                </span>
                                                <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${cd.cls}`}>
                                                    {cd.label}
                                                </span>
                                                <span className="text-[11px] text-fg-subtle">
                                                    {ev._date.toLocaleString("en-IN", { weekday: "short" })}
                                                </span>
                                                {ev.source && (
                                                    <span className="text-[11px] text-fg-subtle">· {ev.source}</span>
                                                )}
                                            </div>

                                            <p className="mt-1 text-xs font-bold text-fg sm:text-sm leading-snug">
                                                {ev.link ? (
                                                    <a href={ev.link} target="_blank" rel="noopener noreferrer" className="hover:text-emerald-600 dark:hover:text-emerald-400">
                                                        {ev.title}
                                                    </a>
                                                ) : (
                                                    ev.title
                                                )}
                                            </p>
                                            {ev.description && (
                                                <p className="mt-0.5 text-xs text-fg-muted leading-relaxed line-clamp-2">
                                                    {ev.description}
                                                </p>
                                            )}
                                        </div>

                                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                                            {ev.symbol && ev.type === "expiry" && (
                                                <Link
                                                    to={`/option-chain/${encodeURIComponent(ev.symbol.toLowerCase())}`}
                                                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600 hover:text-white transition whitespace-nowrap"
                                                >
                                                    <span>{ev.symbol} Chain</span>
                                                    <FiExternalLink size={10} />
                                                </Link>
                                            )}
                                            {ev.link && (
                                                <a
                                                    href={ev.link}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                                                >
                                                    <span>Source</span>
                                                    <FiExternalLink size={10} />
                                                </a>
                                            )}
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    </section>
                ))}
            </div>
        </PageShell>
    );
}
