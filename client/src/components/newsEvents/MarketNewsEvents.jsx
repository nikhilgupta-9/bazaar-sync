// MarketNewsEvents.jsx — Unified Market News & Events dashboard powering /news and /event-calendar.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
    FiAlertCircle,
    FiBell,
    FiCalendar,
    FiChevronDown,
    FiExternalLink,
    FiMoon,
    FiRefreshCw,
    FiSearch,
    FiSun,
    FiX,
    FiZap,
    FiDroplet,
} from "react-icons/fi";
import { fetchEventCalendar, fetchNews } from "../../services/nseDataApi";
import { useTheme } from "../../context/ThemeContext";
import { useAuth } from "../../context/AuthContext";
import TabSwitcher from "./TabSwitcher";
import FilterChip from "./FilterChip";
import NewsCard from "./NewsCard";
import EventAccordion from "./EventAccordion";
import {
    DATE_RANGES,
    EVENT_TYPES,
    NEWS_CATEGORIES,
    TAB_ITEMS,
    extractCompanyLabel,
    extractTickerInfo,
    formatDisplayDate,
    formatRelativeTime,
    getDateBounds,
    getEventStatus,
    parseNewsDate,
    parseYmd,
    toLocalYmd,
} from "./constants";

const ALERTS_STORAGE_KEY = "bazaar_sync_news_alerts_v1";

function loadSavedAlerts() {
    try {
        const raw = localStorage.getItem(ALERTS_STORAGE_KEY);
        if (!raw) return { All: true };
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : { All: true };
    } catch {
        return { All: true };
    }
}

function StatusPill({ status }) {
    const toneCls =
        status.tone === "emerald"
            ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
            : status.tone === "cyan"
              ? "border-cyan-500/35 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300"
              : status.tone === "amber"
                ? "border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                : "border-line bg-surface-raised text-fg-subtle";
    return (
        <span
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide whitespace-nowrap ${toneCls}`}
        >
            {status.tone === "emerald" && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
            {status.label}
        </span>
    );
}

function buildColumnsForType(typeKey, todayStart) {
    if (typeKey === "expiry") {
        return [
            {
                key: "company",
                label: "Contract",
                sortable: true,
                sortValue: (r) => r.symbol || r.title,
                render: (r) => {
                    const sym = r.symbol || extractTickerInfo(r.title)?.ticker || "IDX";
                    const exchange = sym === "SENSEX" || sym === "BANKEX" ? "BSE" : "NSE";
                    return (
                        <div className="flex items-center gap-2.5 min-w-[200px]">
                            <span className="inline-flex shrink-0 items-center rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-mono font-bold text-emerald-700 dark:text-emerald-300">
                                {exchange}
                            </span>
                            <div className="min-w-0">
                                <div className="font-bold text-fg leading-tight">{r.title}</div>
                                <div className="text-[11px] text-fg-muted truncate">{r.description}</div>
                            </div>
                        </div>
                    );
                },
            },
            {
                key: "cycle",
                label: "Cycle",
                sortable: true,
                sortValue: (r) => (/monthly/i.test(r.title) ? "Monthly" : "Weekly"),
                render: (r) => {
                    const isMonthly = /monthly/i.test(r.title);
                    return (
                        <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-bold whitespace-nowrap ${
                                isMonthly
                                    ? "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                                    : "border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"
                            }`}
                        >
                            {isMonthly ? "Monthly" : "Weekly"}
                        </span>
                    );
                },
            },
            {
                key: "date",
                label: "Expiry Date",
                sortable: true,
                sortValue: (r) => r._date,
                render: (r) => (
                    <div className="whitespace-nowrap">
                        <div className="font-mono font-semibold text-fg tabular-nums">{formatDisplayDate(r._date)}</div>
                        <div className="text-[11px] text-fg-subtle">{r._date.toLocaleDateString("en-IN", { weekday: "long" })}</div>
                    </div>
                ),
            },
            {
                key: "daysLeft",
                label: "Days",
                align: "right",
                sortable: true,
                sortValue: (r) => getEventStatus(r, todayStart).diff,
                render: (r) => {
                    const diff = getEventStatus(r, todayStart).diff;
                    return (
                        <span className="font-mono font-bold tabular-nums text-fg">
                            {diff === 0 ? "0d" : diff > 0 ? `+${diff}d` : `${diff}d`}
                        </span>
                    );
                },
            },
            {
                key: "status",
                label: "Status",
                align: "center",
                sortable: true,
                sortValue: (r) => getEventStatus(r, todayStart).label,
                render: (r) => <StatusPill status={getEventStatus(r, todayStart)} />,
            },
            {
                key: "action",
                label: "Action",
                align: "right",
                sortable: false,
                render: (r) =>
                    r.symbol ? (
                        <Link
                            to={`/option-chain/${encodeURIComponent(r.symbol.toLowerCase())}`}
                            className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 transition hover:bg-emerald-600 hover:text-white whitespace-nowrap"
                        >
                            <span>Chain</span>
                            <FiExternalLink size={10} />
                        </Link>
                    ) : (
                        <span className="text-fg-subtle">—</span>
                    ),
            },
        ];
    }

    if (typeKey === "holiday") {
        return [
            {
                key: "company",
                label: "Occasion / Exchange",
                sortable: true,
                sortValue: (r) => r.title,
                render: (r) => (
                    <div className="flex items-center gap-2.5 min-w-[220px]">
                        <span className="inline-flex shrink-0 items-center rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-mono font-bold text-amber-700 dark:text-amber-300">
                            NSE/BSE
                        </span>
                        <div className="min-w-0">
                            <div className="font-bold text-fg leading-tight">{r.title.replace(/^Market Holiday\s*[—–-]\s*/i, "")}</div>
                            <div className="text-[11px] text-fg-muted truncate">{r.description}</div>
                        </div>
                    </div>
                ),
            },
            {
                key: "date",
                label: "Holiday Date",
                sortable: true,
                sortValue: (r) => r._date,
                render: (r) => (
                    <span className="font-mono font-semibold text-fg tabular-nums whitespace-nowrap">
                        {formatDisplayDate(r._date)}
                    </span>
                ),
            },
            {
                key: "day",
                label: "Weekday",
                sortable: true,
                sortValue: (r) => r._date.toLocaleDateString("en-IN", { weekday: "long" }),
                render: (r) => (
                    <span className="text-fg-muted whitespace-nowrap">
                        {r._date.toLocaleDateString("en-IN", { weekday: "long" })}
                    </span>
                ),
            },
            {
                key: "source",
                label: "Calendar",
                sortable: true,
                sortValue: (r) => r.source || "",
                render: (r) => <span className="text-xs text-fg-muted whitespace-nowrap">{r.source || "NSE Holiday Calendar"}</span>,
            },
            {
                key: "status",
                label: "Status",
                align: "center",
                sortable: true,
                sortValue: (r) => getEventStatus(r, todayStart).label,
                render: (r) => <StatusPill status={getEventStatus(r, todayStart)} />,
            },
        ];
    }

    // corporate & macro share clean rich schema
    const isMacro = typeKey === "macro";
    return [
        {
            key: "company",
            label: isMacro ? "Event / Policy Update" : "Company / Event",
            sortable: true,
            sortValue: (r) => r.title,
            render: (r) => {
                const tk = extractTickerInfo(r.title, r.symbol);
                const exch = tk?.exchange || (isMacro ? "MACRO" : "NSE");
                const tagCls = isMacro
                    ? "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                    : "border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300";
                const heading = isMacro ? r.title : extractCompanyLabel(r.title);
                return (
                    <div className="flex items-start gap-2.5 min-w-[220px] max-w-[360px] lg:max-w-none">
                        <span className={`mt-0.5 inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] font-mono font-bold ${tagCls}`}>
                            {tk?.ticker || exch}
                        </span>
                        <div className="min-w-0">
                            <div className="font-bold text-fg leading-snug line-clamp-2">{isMacro ? heading : r.title}</div>
                            {r.description && (
                                <div className="mt-0.5 text-[11px] text-fg-muted truncate">{r.description}</div>
                            )}
                        </div>
                    </div>
                );
            },
        },
        {
            key: "date",
            label: "Date",
            sortable: true,
            sortValue: (r) => r._date,
            render: (r) => (
                <div className="whitespace-nowrap">
                    <div className="font-mono font-semibold text-fg tabular-nums">{formatDisplayDate(r._date)}</div>
                    <div className="text-[11px] text-fg-subtle">{r._date.toLocaleDateString("en-IN", { weekday: "short" })}</div>
                </div>
            ),
        },
        {
            key: "source",
            label: "Source",
            sortable: true,
            sortValue: (r) => r.source || "",
            render: (r) => (
                <span className="inline-flex rounded-full border border-line bg-surface-raised px-2.5 py-0.5 text-[11px] font-medium text-fg-muted whitespace-nowrap">
                    {r.source || "Market Feed"}
                </span>
            ),
        },
        {
            key: "status",
            label: "Status",
            align: "center",
            sortable: true,
            sortValue: (r) => getEventStatus(r, todayStart).label,
            render: (r) => <StatusPill status={getEventStatus(r, todayStart)} />,
        },
        {
            key: "link",
            label: "Link",
            align: "right",
            sortable: false,
            render: (r) =>
                r.link ? (
                    <a
                        href={r.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-bold text-cyan-700 dark:text-cyan-300 transition hover:bg-cyan-600 hover:text-white whitespace-nowrap"
                    >
                        <span>Source</span>
                        <FiExternalLink size={10} />
                    </a>
                ) : (
                    <span className="text-fg-subtle">—</span>
                ),
        },
    ];
}

export default function MarketNewsEvents({ defaultTab = "news" }) {
    const navigate = useNavigate();
    const { theme, toggleTheme, isDark } = useTheme();
    const { isPro } = useAuth();

    const [activeTab, setActiveTab] = useState(defaultTab);
    const [notifOpen, setNotifOpen] = useState(false);
    const notifRef = useRef(null);

    // News state
    const [newsRows, setNewsRows] = useState([]);
    const [newsSources, setNewsSources] = useState([]);
    const [newsUpdatedAt, setNewsUpdatedAt] = useState(null);
    const [newsLoading, setNewsLoading] = useState(true);
    const [newsError, setNewsError] = useState(null);
    const [newsQuery, setNewsQuery] = useState("");
    const [newsCategory, setNewsCategory] = useState("All");
    const [alerts, setAlerts] = useState(loadSavedAlerts);

    // Events state
    const [eventsRaw, setEventsRaw] = useState([]);
    const [eventsLoading, setEventsLoading] = useState(true);
    const [eventsError, setEventsError] = useState(null);
    const [eventsQuery, setEventsQuery] = useState("");
    const [dateRange, setDateRange] = useState("1m");
    const [eventCategory, setEventCategory] = useState("all");
    const [openAccordions, setOpenAccordions] = useState(() =>
        Object.fromEntries(EVENT_TYPES.map((t) => [t.key, true]))
    );

    useEffect(() => {
        setActiveTab(defaultTab);
    }, [defaultTab]);

    // Close notifications popover on outside click
    useEffect(() => {
        if (!notifOpen) return undefined;
        const onClick = (e) => {
            if (notifRef.current && !notifRef.current.contains(e.target)) {
                setNotifOpen(false);
            }
        };
        window.addEventListener("mousedown", onClick);
        return () => window.removeEventListener("mousedown", onClick);
    }, [notifOpen]);

    const loadNews = useCallback((force = false) => {
        setNewsLoading(true);
        fetchNews({ refresh: force })
            .then((data) => {
                setNewsRows(Array.isArray(data.announcements) ? data.announcements : []);
                setNewsSources(Array.isArray(data.sources) ? data.sources : []);
                setNewsUpdatedAt(data.updatedAt || null);
                setNewsError(null);
            })
            .catch((err) => setNewsError(err.message))
            .finally(() => setNewsLoading(false));
    }, []);

    const loadCalendar = useCallback((force = false) => {
        setEventsLoading(true);
        fetchEventCalendar({ refresh: force })
            .then((data) => {
                setEventsRaw(Array.isArray(data.events) ? data.events : []);
                setEventsError(null);
            })
            .catch((err) => setEventsError(err.message))
            .finally(() => setEventsLoading(false));
    }, []);

    useEffect(() => {
        loadNews(false);
        loadCalendar(false);
    }, [loadNews, loadCalendar]);

    const handleTabChange = (nextKey) => {
        setActiveTab(nextKey);
        navigate(nextKey === "events" ? "/event-calendar" : "/news", { replace: true });
    };

    const toggleAlert = (key) => {
        setAlerts((prev) => {
            const next = { ...prev };
            if (key === "All") {
                const enableAll = !prev.All;
                return { All: enableAll };
            }
            next.All = false;
            next[key] = !prev[key];
            try {
                localStorage.setItem(ALERTS_STORAGE_KEY, JSON.stringify(next));
            } catch { /* ignore */ }
            return next;
        });
    };

    useEffect(() => {
        try {
            localStorage.setItem(ALERTS_STORAGE_KEY, JSON.stringify(alerts));
        } catch { /* ignore */ }
    }, [alerts]);

    // ---------- NEWS DERIVED ----------
    const newsCategoryCounts = useMemo(() => {
        const counts = { All: newsRows.length };
        for (const r of newsRows) {
            const cat = r.category || "Market";
            counts[cat] = (counts[cat] || 0) + 1;
        }
        return counts;
    }, [newsRows]);

    const filteredNews = useMemo(() => {
        const q = newsQuery.trim().toLowerCase();
        return newsRows.filter((r) => {
            const cat = r.category || "Market";
            if (newsCategory !== "All" && cat !== newsCategory) return false;
            if (!q) return true;
            return [r.title, r.summary, r.desc, r.source, r.sm_name, cat]
                .filter(Boolean)
                .some((v) => String(v).toLowerCase().includes(q));
        });
    }, [newsRows, newsQuery, newsCategory]);

    // Alert-matching items for notification bell badge
    const alertNotifications = useMemo(() => {
        const matchingNews = newsRows
            .filter((r) => alerts.All || alerts[r.category || "Market"])
            .slice(0, 5)
            .map((r, i) => ({
                id: `n-${i}`,
                kind: r.category || "Market",
                title: r.title || r.desc,
                time: formatRelativeTime(parseNewsDate(r)),
                link: r.link || r.attchmntFile || null,
            }));
        return matchingNews;
    }, [newsRows, alerts]);

    const activeAlertCount = alerts.All
        ? newsRows.length > 0
            ? Math.min(newsRows.length, 99)
            : 0
        : newsRows.filter((r) => alerts[r.category || "Market"]).length;

    // ---------- EVENTS DERIVED ----------
    const todayStart = useMemo(() => {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        return d;
    }, []);

    const dateBounds = useMemo(() => getDateBounds(dateRange), [dateRange]);

    const normalizedEvents = useMemo(() => {
        return eventsRaw
            .map((e, idx) => {
                const _date = parseYmd(e.date);
                if (!_date) return null;
                return {
                    ...e,
                    _date,
                    _ymd: toLocalYmd(_date),
                    _rowKey: `${e.type}-${e.date}-${e.symbol || idx}`,
                };
            })
            .filter(Boolean)
            .sort((a, b) => a._date - b._date);
    }, [eventsRaw]);

    const rangedEvents = useMemo(() => {
        const q = eventsQuery.trim().toLowerCase();
        return normalizedEvents.filter((ev) => {
            if (ev._date < dateBounds.start || ev._date > dateBounds.end) return false;
            if (!q) return true;
            return [ev.title, ev.description, ev.symbol, ev.source, ev.type]
                .filter(Boolean)
                .some((v) => String(v).toLowerCase().includes(q));
        });
    }, [normalizedEvents, dateBounds, eventsQuery]);

    const eventTypeCounts = useMemo(() => {
        const c = { all: rangedEvents.length };
        for (const t of EVENT_TYPES) c[t.key] = 0;
        for (const ev of rangedEvents) {
            if (c[ev.type] != null) c[ev.type] += 1;
        }
        return c;
    }, [rangedEvents]);

    const visibleEvents = useMemo(() => {
        if (eventCategory === "all") return rangedEvents;
        return rangedEvents.filter((ev) => ev.type === eventCategory);
    }, [rangedEvents, eventCategory]);

    const visibleEventTypes = useMemo(() => {
        return EVENT_TYPES.filter((t) => {
            if (eventCategory !== "all" && t.key !== eventCategory) return false;
            return rangedEvents.some((ev) => ev.type === t.key);
        });
    }, [EVENT_TYPES, eventCategory, rangedEvents]);

    const allExpanded = useMemo(() => {
        if (visibleEventTypes.length === 0) return true;
        return visibleEventTypes.every((t) => openAccordions[t.key] !== false);
    }, [visibleEventTypes, openAccordions]);

    const handleToggleAllAccordions = () => {
        const nextVal = !allExpanded;
        setOpenAccordions(Object.fromEntries(EVENT_TYPES.map((t) => [t.key, nextVal])));
    };

    const isRefreshing = activeTab === "news" ? newsLoading : eventsLoading;
    const handleRefresh = () => {
        if (activeTab === "news") loadNews(true);
        else loadCalendar(true);
    };

    const tabsWithCounts = useMemo(
        () => [
            { ...TAB_ITEMS[0], count: newsRows.length || undefined },
            { ...TAB_ITEMS[1], count: rangedEvents.length || undefined },
        ],
        [newsRows.length, rangedEvents.length]
    );

    const ThemeIcon = theme === "light" ? FiMoon : theme === "ocean" ? FiDroplet : FiSun;

    return (
        <div className="w-full px-3.5 py-5 sm:px-6 sm:py-7 lg:px-8 xl:px-10">
            <div className="space-y-5 sm:space-y-6 pb-12">
                {/* ───────────────── HEADER ───────────────── */}
                <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                        <h1 className="text-2xl font-extrabold tracking-tight text-fg sm:text-3xl">
                            Market News &amp; Events
                        </h1>
                        <p className="mt-1 text-xs text-fg-muted sm:text-sm">
                            Real-time Indian market headlines, NSE/BSE F&amp;O expiries, corporate actions &amp; RBI macro calendar.
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                        {/* Membership status badge */}
                        <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-wider ${
                                isPro
                                    ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                    : "border-line bg-surface-raised text-fg-muted"
                            }`}
                        >
                            <span className={`h-1.5 w-1.5 rounded-full ${isPro ? "bg-emerald-400" : "bg-fg-subtle"}`} />
                            {isPro ? "Pro Member" : "Free Tier"}
                        </span>

                        {/* Refresh button */}
                        <button
                            type="button"
                            onClick={handleRefresh}
                            disabled={isRefreshing}
                            title="Refresh live feed"
                            aria-label="Refresh live feed"
                            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-fg-muted transition hover:border-emerald-500/40 hover:bg-surface-hover hover:text-fg disabled:opacity-50 cursor-pointer"
                        >
                            <FiRefreshCw size={15} className={isRefreshing ? "animate-spin text-emerald-500" : ""} />
                        </button>

                        {/* Theme toggle button */}
                        <button
                            type="button"
                            onClick={toggleTheme}
                            title={`Switch theme (current: ${theme})`}
                            aria-label="Toggle color theme"
                            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-fg-muted transition hover:border-emerald-500/40 hover:bg-surface-hover hover:text-fg cursor-pointer"
                        >
                            <ThemeIcon size={15} />
                        </button>

                        {/* Notifications button with count badge */}
                        <div ref={notifRef} className="relative">
                            <button
                                type="button"
                                onClick={() => setNotifOpen((o) => !o)}
                                title="News alerts"
                                aria-label="View news alerts"
                                aria-expanded={notifOpen}
                                className="relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-fg-muted transition hover:border-emerald-500/40 hover:bg-surface-hover hover:text-fg cursor-pointer"
                            >
                                <FiBell size={15} />
                                {activeAlertCount > 0 && (
                                    <span className="absolute -top-1 -right-1 inline-flex min-w-[18px] items-center justify-center rounded-full bg-gradient-to-r from-emerald-500 to-cyan-500 px-1 py-0.5 text-[9px] font-mono font-extrabold text-white shadow-sm leading-none">
                                        {activeAlertCount > 9 ? "9+" : activeAlertCount}
                                    </span>
                                )}
                            </button>

                            {notifOpen && (
                                <div className="absolute right-0 mt-2 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-line bg-surface p-3 shadow-2xl">
                                    <div className="flex items-center justify-between border-b border-line pb-2">
                                        <span className="text-xs font-bold text-fg">Active Alerts</span>
                                        <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                            {activeAlertCount} matching
                                        </span>
                                    </div>
                                    <div className="mt-2 max-h-64 space-y-2 overflow-y-auto pr-0.5">
                                        {alertNotifications.length === 0 ? (
                                            <p className="py-4 text-center text-xs text-fg-muted">
                                                No alert categories enabled. Toggle chips in the Alerts panel below.
                                            </p>
                                        ) : (
                                            alertNotifications.map((n) => (
                                                <a
                                                    key={n.id}
                                                    href={n.link || undefined}
                                                    target={n.link ? "_blank" : undefined}
                                                    rel={n.link ? "noopener noreferrer" : undefined}
                                                    onClick={() => setNotifOpen(false)}
                                                    className="block rounded-xl border border-line/70 bg-surface-muted/60 p-2.5 transition hover:border-emerald-500/40 hover:bg-surface-hover"
                                                >
                                                    <div className="flex items-center justify-between text-[10px]">
                                                        <span className="font-bold text-emerald-600 dark:text-emerald-400">{n.kind}</span>
                                                        <span className="font-mono text-fg-subtle">{n.time}</span>
                                                    </div>
                                                    <p className="mt-1 text-xs font-semibold text-fg line-clamp-2">{n.title}</p>
                                                </a>
                                            ))
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </header>

                {/* ───────────────── TAB SWITCHER ───────────────── */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <TabSwitcher tabs={tabsWithCounts} activeTab={activeTab} onChange={handleTabChange} />

                    {newsUpdatedAt && activeTab === "news" && (
                        <span className="inline-flex items-center gap-1.5 self-start rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 sm:self-auto">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                            Live · Updated {formatRelativeTime(new Date(newsUpdatedAt))}
                        </span>
                    )}
                </div>

                {/* ───────────────── TAB 1: LIVE NEWS ───────────────── */}
                {activeTab === "news" && (
                    <div key="tab-news" className="space-y-5 animate-[fadeIn_220ms_ease-out]">
                        {/* Hero banner card */}
                        <section className="rounded-2xl border border-line bg-gradient-to-br from-surface via-surface to-emerald-500/[0.06] p-4 sm:p-6 shadow-sm">
                            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                                <div className="flex items-start gap-3 sm:gap-4">
                                    <div className="flex h-10 w-10 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-xl sm:rounded-2xl bg-gradient-to-br from-emerald-500 to-cyan-500 text-white shadow-lg shadow-emerald-500/20">
                                        <FiZap size={20} className="sm:h-[22px] sm:w-[22px]" />
                                    </div>
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h2 className="text-base font-extrabold text-fg sm:text-xl">Live Market News</h2>
                                            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                                                {newsRows.length} Headlines
                                            </span>
                                        </div>
                                        <p className="mt-1 text-xs text-fg-muted sm:text-sm">
                                            Aggregated real-time headlines from {newsSources.length > 0 ? newsSources.join(", ") : "top Indian financial feeds"}.
                                        </p>
                                    </div>
                                </div>

                                {/* Right-aligned Alerts panel */}
                                <div className="w-full rounded-2xl border border-line bg-surface-muted/80 p-3 sm:p-3.5 lg:w-auto lg:max-w-xl">
                                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-fg-subtle">
                                        <FiBell size={12} className="text-emerald-500" />
                                        <span>Alerts</span>
                                    </div>
                                    <div className="mt-2 flex flex-wrap gap-1.5">
                                        {NEWS_CATEGORIES.map((c) => {
                                            const isOn = c.key === "All" ? Boolean(alerts.All) : Boolean(alerts.All || alerts[c.key]);
                                            return (
                                                <button
                                                    key={c.key}
                                                    type="button"
                                                    onClick={() => toggleAlert(c.key)}
                                                    aria-pressed={isOn}
                                                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                                                        isOn
                                                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                                            : "border-line bg-surface text-fg-subtle hover:text-fg"
                                                    }`}
                                                >
                                                    <span className={`h-1.5 w-1.5 rounded-full ${isOn ? "bg-emerald-400" : "bg-fg-subtle/50"}`} />
                                                    <span>{c.key === "All" ? "All" : c.label}</span>
                                                    <span className="text-[9px] font-mono uppercase opacity-75">{isOn ? "ON" : "OFF"}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        </section>

                        {/* Full-width rounded search input */}
                        <div className="relative w-full">
                            <FiSearch className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-fg-subtle" size={16} />
                            <input
                                value={newsQuery}
                                onChange={(e) => setNewsQuery(e.target.value)}
                                placeholder="Search headlines, tickers (NIFTY, HCLTECH, RBI), sources…"
                                className="w-full rounded-2xl border border-line bg-surface-muted/90 py-3 pl-11 pr-10 text-sm text-fg placeholder:text-fg-subtle transition focus:border-emerald-500/60 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-emerald-500/15"
                            />
                            {newsQuery && (
                                <button
                                    type="button"
                                    onClick={() => setNewsQuery("")}
                                    aria-label="Clear search"
                                    className="absolute right-3.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-fg-subtle hover:bg-surface-hover hover:text-fg cursor-pointer"
                                >
                                    <FiX size={15} />
                                </button>
                            )}
                        </div>

                        {/* Horizontal scrollable category filter chips */}
                        <div className="-mx-3.5 px-3.5 sm:mx-0 sm:px-0 flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                            {NEWS_CATEGORIES.map((c) => (
                                <FilterChip
                                    key={c.key}
                                    label={c.label}
                                    dotColor={c.dot}
                                    count={newsCategoryCounts[c.key] || 0}
                                    active={newsCategory === c.key}
                                    onClick={() => setNewsCategory(c.key)}
                                />
                            ))}
                        </div>

                        {/* Error banner */}
                        {!newsLoading && newsError && newsRows.length === 0 && (
                            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 text-xs text-amber-700 dark:text-amber-300">
                                <FiAlertCircle className="mt-0.5 shrink-0" size={15} />
                                <span>Market news feeds could not be loaded ({newsError}). Click Refresh to retry.</span>
                            </div>
                        )}

                        {/* Loading skeleton */}
                        {newsLoading && newsRows.length === 0 && (
                            <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2">
                                {Array.from({ length: 6 }, (_, i) => (
                                    <div key={i} className="rounded-2xl border border-line bg-surface p-4 sm:p-6 animate-pulse space-y-3">
                                        <div className="flex justify-between gap-3">
                                            <div className="flex gap-2">
                                                <div className="h-5 w-20 rounded-full bg-surface-raised" />
                                                <div className="h-5 w-16 rounded-full bg-surface-raised" />
                                                <div className="h-5 w-24 rounded-full bg-surface-raised" />
                                            </div>
                                            <div className="h-4 w-16 rounded bg-surface-raised" />
                                        </div>
                                        <div className="h-5 w-4/5 rounded bg-surface-raised" />
                                        <div className="h-4 w-full rounded bg-surface-raised" />
                                    </div>
                                ))}
                            </div>
                        )}

                        {/* Empty state */}
                        {!newsLoading && !newsError && filteredNews.length === 0 && (
                            <div className="rounded-2xl border border-line bg-surface p-10 text-center space-y-3">
                                <p className="text-sm font-bold text-fg">No headlines match your filters.</p>
                                <p className="text-xs text-fg-muted">Try clearing your search keyword or switching category chips.</p>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setNewsCategory("All");
                                        setNewsQuery("");
                                    }}
                                    className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 cursor-pointer"
                                >
                                    Reset Filters
                                </button>
                            </div>
                        )}

                        {/* Responsive news card feed (single-column mobile/tablet, 2-col wide desktop) */}
                        {filteredNews.length > 0 && (
                            <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2">
                                {filteredNews.map((row, idx) => (
                                    <NewsCard key={`${row.source || "src"}-${idx}-${(row.title || "").slice(0, 24)}`} row={row} />
                                ))}
                            </div>
                        )}

                        {newsSources.length > 0 && (
                            <p className="pt-2 text-center text-[11px] text-fg-subtle">
                                Live feeds: {newsSources.join(" · ")}
                            </p>
                        )}
                    </div>
                )}

                {/* ───────────────── TAB 2: EVENTS CALENDAR ───────────────── */}
                {activeTab === "events" && (
                    <div key="tab-events" className="space-y-5 animate-[fadeIn_220ms_ease-out]">
                        {/* Hero banner card */}
                        <section className="rounded-2xl border border-line bg-gradient-to-br from-surface via-surface to-cyan-500/[0.06] p-4 sm:p-6 shadow-sm">
                            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex items-start gap-4">
                                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500 to-blue-600 text-white shadow-lg shadow-cyan-500/20">
                                        <FiCalendar size={22} />
                                    </div>
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h2 className="text-lg font-extrabold text-fg sm:text-xl">Events Calendar</h2>
                                            <span className="rounded-full border border-cyan-500/30 bg-cyan-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase text-cyan-700 dark:text-cyan-300">
                                                {normalizedEvents.length} Total Events
                                            </span>
                                        </div>
                                        <p className="mt-1 text-xs text-fg-muted sm:text-sm">
                                            Track NSE/BSE weekly &amp; monthly F&amp;O expiries, market holidays, corporate filings &amp; RBI policy dates.
                                        </p>
                                    </div>
                                </div>

                                <span className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border border-line bg-surface-muted px-3 py-1.5 text-[11px] font-semibold text-fg-muted sm:self-auto">
                                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                                    IST (Asia/Kolkata)
                                </span>
                            </div>
                        </section>

                        {/* Segmented date-range selector */}
                        <div className="-mx-3.5 px-3.5 sm:mx-0 sm:px-0 flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                            <div className="inline-flex shrink-0 rounded-full border border-line bg-surface-raised p-1">
                                {DATE_RANGES.map((dr) => {
                                    const isActive = dateRange === dr.key;
                                    return (
                                        <button
                                            key={dr.key}
                                            type="button"
                                            onClick={() => setDateRange(dr.key)}
                                            className={`shrink-0 rounded-full px-3 sm:px-4 py-1.5 text-xs font-bold transition-all duration-200 cursor-pointer whitespace-nowrap ${
                                                isActive
                                                    ? "bg-white text-gray-900 shadow-sm"
                                                    : "text-fg-muted hover:text-fg"
                                            }`}
                                        >
                                            {dr.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Search input (exact same style as Tab 1) */}
                        <div className="relative w-full">
                            <FiSearch className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-fg-subtle" size={16} />
                            <input
                                value={eventsQuery}
                                onChange={(e) => setEventsQuery(e.target.value)}
                                placeholder="Search expiries, symbols (NIFTY, BANKNIFTY), companies, holidays…"
                                className="w-full rounded-2xl border border-line bg-surface-muted/90 py-3 pl-11 pr-10 text-sm text-fg placeholder:text-fg-subtle transition focus:border-cyan-500/60 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-cyan-500/15"
                            />
                            {eventsQuery && (
                                <button
                                    type="button"
                                    onClick={() => setEventsQuery("")}
                                    aria-label="Clear search"
                                    className="absolute right-3.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-fg-subtle hover:bg-surface-hover hover:text-fg cursor-pointer"
                                >
                                    <FiX size={15} />
                                </button>
                            )}
                        </div>

                        {/* Summary row */}
                        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                            <p className="text-fg-muted">
                                Showing{" "}
                                <strong className="font-mono text-fg tabular-nums">{visibleEvents.length}</strong>{" "}
                                {visibleEvents.length === 1 ? "event" : "events"} for{" "}
                                <strong className="text-fg">{formatDisplayDate(dateBounds.start)}</strong> to{" "}
                                <strong className="text-fg">{formatDisplayDate(dateBounds.end)}</strong>
                            </p>

                            {visibleEventTypes.length > 0 && (
                                <button
                                    type="button"
                                    onClick={handleToggleAllAccordions}
                                    className="inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400 transition hover:underline cursor-pointer"
                                >
                                    <FiChevronDown
                                        size={14}
                                        className={`transition-transform duration-200 ${allExpanded ? "rotate-180" : ""}`}
                                    />
                                    <span>{allExpanded ? "Collapse all" : "Expand all"}</span>
                                </button>
                            )}
                        </div>

                        {/* Category chip row */}
                        <div className="-mx-3.5 px-3.5 sm:mx-0 sm:px-0 flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                            <FilterChip
                                label="All Events"
                                dotColor="bg-emerald-400"
                                count={eventTypeCounts.all || 0}
                                active={eventCategory === "all"}
                                onClick={() => setEventCategory("all")}
                            />
                            {EVENT_TYPES.map((t) => (
                                <FilterChip
                                    key={t.key}
                                    label={t.label}
                                    dotColor={t.dot}
                                    count={eventTypeCounts[t.key] || 0}
                                    active={eventCategory === t.key}
                                    onClick={() => setEventCategory(eventCategory === t.key ? "all" : t.key)}
                                />
                            ))}
                        </div>

                        {/* Loading skeleton */}
                        {eventsLoading && eventsRaw.length === 0 && (
                            <div className="space-y-4">
                                {Array.from({ length: 3 }, (_, i) => (
                                    <div key={i} className="rounded-2xl border border-line bg-surface p-5 animate-pulse space-y-4">
                                        <div className="flex items-center gap-3">
                                            <div className="h-11 w-11 rounded-xl bg-surface-raised" />
                                            <div className="space-y-2 flex-1">
                                                <div className="h-4 w-40 rounded bg-surface-raised" />
                                                <div className="h-3 w-64 rounded bg-surface-raised" />
                                            </div>
                                        </div>
                                        <div className="h-24 w-full rounded-xl bg-surface-muted" />
                                    </div>
                                ))}
                            </div>
                        )}

                        {/* Error state */}
                        {!eventsLoading && eventsError && eventsRaw.length === 0 && (
                            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 text-xs text-amber-700 dark:text-amber-300">
                                <FiAlertCircle className="mt-0.5 shrink-0" size={15} />
                                <span>Could not load event calendar ({eventsError}). Click Refresh to retry.</span>
                            </div>
                        )}

                        {/* Empty state */}
                        {!eventsLoading && !eventsError && visibleEventTypes.length === 0 && (
                            <div className="rounded-2xl border border-line bg-surface p-10 text-center space-y-3">
                                <p className="text-sm font-bold text-fg">
                                    No events found for this date range &amp; filter.
                                </p>
                                <p className="text-xs text-fg-muted">
                                    Try switching to <strong>Past Week</strong> for recent corporate/macro updates or <strong>3 Months</strong> for upcoming expiries &amp; holidays.
                                </p>
                                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setDateRange("past_week");
                                            setEventCategory("all");
                                            setEventsQuery("");
                                        }}
                                        className="rounded-full border border-line bg-surface-muted px-4 py-1.5 text-xs font-bold text-fg hover:bg-surface-hover cursor-pointer"
                                    >
                                        View Past Week
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setDateRange("3m");
                                            setEventCategory("all");
                                            setEventsQuery("");
                                        }}
                                        className="rounded-full bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
                                    >
                                        View 3 Months
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Accordion sections per event type */}
                        {visibleEventTypes.length > 0 && (
                            <div className="space-y-4">
                                {visibleEventTypes.map((meta) => {
                                    const sectionRows = rangedEvents.filter((ev) => ev.type === meta.key);
                                    const cols = buildColumnsForType(meta.key, todayStart);
                                    return (
                                        <EventAccordion
                                            key={meta.key}
                                            icon={meta.icon}
                                            gradient={meta.gradient}
                                            title={meta.label}
                                            subtitle={meta.subtitle}
                                            count={sectionRows.length}
                                            isOpen={openAccordions[meta.key] !== false}
                                            onToggle={() =>
                                                setOpenAccordions((prev) => ({
                                                    ...prev,
                                                    [meta.key]: !(prev[meta.key] !== false),
                                                }))
                                            }
                                            columns={cols}
                                            rows={sectionRows}
                                            defaultSortKey="date"
                                            defaultSortDir={dateRange === "past_week" ? "desc" : "asc"}
                                        />
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
