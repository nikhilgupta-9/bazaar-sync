// MarketNewsEvents.jsx — Unified Market News & Events dashboard powering /news and /event-calendar.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
    FiAlertCircle,
    FiBell,
    FiBellOff,
    FiCalendar,
    FiChevronDown,
    FiExternalLink,
    FiRefreshCw,
    FiSearch,
    FiX,
    FiZap,
} from "react-icons/fi";
import { fetchEventCalendar, fetchNews } from "../../services/nseDataApi";
import { useAuth } from "../../context/AuthContext";
import {
    ALERT_GROUPS,
    ALERTS_UPDATED_EVENT,
    getAlertStatusLabel,
    loadAlertPrefs,
    saveAlertPrefs,
} from "../../utils/newsAlerts";
import TabSwitcher from "./TabSwitcher";
import FilterChip from "./FilterChip";
import NewsCard from "./NewsCard";
import EventAccordion from "./EventAccordion";
import {
    DATE_RANGES,
    EVENT_TYPES,
    NEWS_CATEGORIES,
    TAB_ITEMS,
    classifyEventCategory,
    extractCompanyLabel,
    extractTickerInfo,
    formatDisplayDate,
    formatRelativeTime,
    getDateBounds,
    getEventStatus,
    parseYmd,
    toLocalYmd,
} from "./constants";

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
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-micro font-bold uppercase tracking-wide whitespace-nowrap ${toneCls}`}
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
                        <div className="flex items-center gap-2.5 min-w-[150px] lg:min-w-[200px]">
                            <span className="inline-flex shrink-0 items-center rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-micro font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300">
                                {exchange}
                            </span>
                            <div className="min-w-0">
                                <div className="font-bold text-fg leading-tight">{r.title}</div>
                                <div className="text-label text-fg-muted truncate">{r.description}</div>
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
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-micro font-bold whitespace-nowrap ${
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
                        <div className="text-label text-fg-subtle">{r._date.toLocaleDateString("en-IN", { weekday: "long" })}</div>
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
                            className="inline-flex items-center gap-1 rounded-full border border-brand-border bg-brand-soft px-2.5 py-1 text-label font-bold text-brand-text transition hover:bg-brand hover:text-white whitespace-nowrap"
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
                    <div className="flex items-center gap-2.5 min-w-[160px] lg:min-w-[220px]">
                        <span className="inline-flex shrink-0 items-center rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-micro font-mono tabular-nums font-bold text-amber-700 dark:text-amber-300">
                            NSE/BSE
                        </span>
                        <div className="min-w-0">
                            <div className="font-bold text-fg leading-tight">{r.title.replace(/^Market Holiday\s*[—–-]\s*/i, "")}</div>
                            <div className="text-label text-fg-muted truncate">{r.description}</div>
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
                    <div className="flex items-start gap-2.5 min-w-[180px] max-w-[460px] lg:min-w-[240px]">
                        <span className={`mt-0.5 inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-micro font-mono tabular-nums font-bold ${tagCls}`}>
                            {tk?.ticker || exch}
                        </span>
                        <div className="min-w-0">
                            <div className="font-bold text-fg leading-snug line-clamp-2">{isMacro ? heading : r.title}</div>
                            {r.description && (
                                <div className="mt-0.5 text-label text-fg-muted truncate">{r.description}</div>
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
                    <div className="text-label text-fg-subtle">{r._date.toLocaleDateString("en-IN", { weekday: "short" })}</div>
                </div>
            ),
        },
        {
            key: "source",
            label: "Source",
            sortable: true,
            sortValue: (r) => r.source || "",
            render: (r) => (
                <span className="inline-flex rounded-full border border-line bg-surface-raised px-2.5 py-0.5 text-label font-medium text-fg-muted whitespace-nowrap">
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
                        className="inline-flex items-center gap-1 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-label font-bold text-cyan-700 dark:text-cyan-300 transition hover:bg-cyan-600 hover:text-white whitespace-nowrap"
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
    const location = useLocation();
    const { isPro } = useAuth();
    const alertsPanelRef = useRef(null);

    const [activeTab, setActiveTab] = useState(defaultTab);
    const [alertsHighlight, setAlertsHighlight] = useState(false);

    // News state
    const [newsRows, setNewsRows] = useState([]);
    const [newsSources, setNewsSources] = useState([]);
    const [newsUpdatedAt, setNewsUpdatedAt] = useState(null);
    const [newsLoading, setNewsLoading] = useState(true);
    const [newsError, setNewsError] = useState(null);
    const [newsQuery, setNewsQuery] = useState("");
    const [newsCategory, setNewsCategory] = useState("All");
    const [alerts, setAlerts] = useState(loadAlertPrefs);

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

    // Sync alerts if changed elsewhere (e.g. another tab)
    useEffect(() => {
        const sync = () => setAlerts(loadAlertPrefs());
        window.addEventListener(ALERTS_UPDATED_EVENT, sync);
        return () => window.removeEventListener(ALERTS_UPDATED_EVENT, sync);
    }, []);

    // Jump & softly highlight News Alerts panel when opened via global bell gear icon (/news#alerts)
    useEffect(() => {
        if (location.hash === "#alerts" && activeTab === "news") {
            const t = setTimeout(() => {
                alertsPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                setAlertsHighlight(true);
                setTimeout(() => setAlertsHighlight(false), 1600);
            }, 120);
            return () => clearTimeout(t);
        }
        return undefined;
    }, [location.hash, activeTab]);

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
        if (nextKey === "events") {
            navigate("/event-calendar");
            return;
        }
        setActiveTab(nextKey);
        navigate("/news", { replace: true });
    };

    const toggleAlert = (key) => {
        let next;
        if (key === "All") {
            const enableAll = !alerts.All;
            next = {
                All: enableAll,
                Results: enableAll,
                General: enableAll,
                Global: enableAll,
            };
        } else {
            const toggled = !alerts[key];
            next = { ...alerts, [key]: toggled };
            next.All = next.Results && next.General && next.Global;
        }
        setAlerts(next);
        saveAlertPrefs(next);
    };

    const alertStatusLabel = getAlertStatusLabel(alerts);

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
                const _category = classifyEventCategory(e);
                return {
                    ...e,
                    _date,
                    _category,
                    _ymd: toLocalYmd(_date),
                    _rowKey: `${e.type}-${_category}-${e.date}-${e.symbol || idx}`,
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
            return [ev.title, ev.description, ev.symbol, ev.source, ev.type, ev._category]
                .filter(Boolean)
                .some((v) => String(v).toLowerCase().includes(q));
        });
    }, [normalizedEvents, dateBounds, eventsQuery]);

    const eventTypeCounts = useMemo(() => {
        const c = { all: rangedEvents.length };
        for (const t of EVENT_TYPES) c[t.key] = 0;
        for (const ev of rangedEvents) {
            if (c[ev._category] != null) c[ev._category] += 1;
        }
        return c;
    }, [rangedEvents]);

    const visibleEvents = useMemo(() => {
        if (eventCategory === "all") return rangedEvents;
        return rangedEvents.filter((ev) => ev._category === eventCategory);
    }, [rangedEvents, eventCategory]);

    const visibleEventTypes = useMemo(() => {
        return EVENT_TYPES.filter((t) => {
            if (eventCategory !== "all" && t.key !== eventCategory) return false;
            return rangedEvents.some((ev) => ev._category === t.key);
        });
    }, [eventCategory, rangedEvents]);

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

    return (
        <div className="bs-page-wide">
            <div className="bs-stack pb-12">
                {/* ───────────────── HEADER ───────────────── */}
                <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                        <h1 className="bs-title">
                            Market News &amp; Events
                        </h1>
                        <p className="bs-subtitle mt-1">
                            Real-time Indian market headlines, NSE/BSE F&amp;O expiries, corporate actions &amp; RBI macro calendar.
                        </p>
                    </div>

                    <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-end">
                        {/* Membership status badge */}
                        <span className={isPro ? "bs-badge bs-badge-brand uppercase" : "bs-badge uppercase"}>
                            <span className={`h-1.5 w-1.5 rounded-full ${isPro ? "bg-brand" : "bg-fg-subtle"}`} />
                            {isPro ? "Pro Member" : "Free Tier"}
                        </span>

                        {/* Refresh button */}
                        <button
                            type="button"
                            onClick={handleRefresh}
                            disabled={isRefreshing}
                            title="Refresh live feed"
                            aria-label="Refresh live feed"
                            className="bs-btn-secondary"
                        >
                            <FiRefreshCw size={14} className={isRefreshing ? "animate-spin text-brand-text" : ""} />
                            <span>Refresh</span>
                        </button>
                    </div>
                </header>

                {/* ───────────────── TAB SWITCHER ───────────────── */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <TabSwitcher tabs={tabsWithCounts} activeTab={activeTab} onChange={handleTabChange} />

                    {newsUpdatedAt && activeTab === "news" && (
                        <span className="bs-badge bs-badge-brand self-start sm:self-auto text-label font-medium">
                            <span className="h-1.5 w-1.5 rounded-full bg-brand animate-pulse" />
                            Live · Updated {formatRelativeTime(new Date(newsUpdatedAt))}
                        </span>
                    )}
                </div>

                {/* ───────────────── TAB 1: LIVE NEWS ───────────────── */}
                {activeTab === "news" && (
                    <div key="tab-news" className="bs-stack animate-[fadeIn_220ms_ease-out]">
                        {/* Hero banner card */}
                        <section className="bs-hero-card">
                            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                                <div className="flex items-start gap-3 sm:gap-4">
                                    <div className="flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-cyan-500 text-white shadow-lg shadow-emerald-500/20">
                                        <FiZap size={20} />
                                    </div>
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h2 className="bs-section-title">Live Market News</h2>
                                            <span className="bs-badge bs-badge-brand uppercase">
                                                {newsRows.length} Headlines
                                            </span>
                                        </div>
                                        <p className="bs-subtitle mt-1">
                                            Aggregated real-time headlines from {newsSources.length > 0 ? newsSources.join(", ") : "top Indian financial feeds"}.
                                        </p>
                                    </div>
                                </div>

                                {/* Right-aligned NEWS ALERTS compact panel */}
                                <div
                                    id="alerts"
                                    ref={alertsPanelRef}
                                    className={`bs-card-muted w-full p-3 sm:p-3.5 lg:w-auto lg:max-w-lg transition-all duration-300 ${
                                        alertsHighlight
                                            ? "border-brand ring-2 ring-brand/30 shadow-md"
                                            : ""
                                    }`}
                                >
                                    <div className="flex items-center justify-between gap-3">
                                        <div className="flex items-center gap-1.5 text-label font-extrabold uppercase tracking-wider text-fg-subtle">
                                            <FiBell size={12} className={alertStatusLabel === "All Off" ? "text-fg-subtle" : "text-brand-text"} />
                                            <span>NEWS ALERTS</span>
                                        </div>
                                        <span className={alertStatusLabel === "All Off" ? "bs-badge" : "bs-badge bs-badge-brand"}>
                                            {alertStatusLabel}
                                        </span>
                                    </div>
                                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                                        {ALERT_GROUPS.map((g) => {
                                            const isOn = g.key === "All" ? Boolean(alerts.All) : Boolean(alerts.All || alerts[g.key]);
                                            const AlertIcon = isOn ? FiBell : FiBellOff;
                                            return (
                                                <button
                                                    key={g.key}
                                                    type="button"
                                                    onClick={() => toggleAlert(g.key)}
                                                    aria-pressed={isOn}
                                                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-label font-semibold transition cursor-pointer whitespace-nowrap ${
                                                        isOn
                                                            ? "border-brand-border bg-brand-soft text-brand-text"
                                                            : "border-line bg-surface text-fg-muted hover:text-fg"
                                                    }`}
                                                >
                                                    <AlertIcon size={12} className={isOn ? "text-brand-text" : "text-fg-subtle"} />
                                                    <span>{g.label}</span>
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
                                className="bs-input py-3 pl-11 pr-10"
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

                        {/* Horizontal scrollable category filter chips (wrap cleanly on tablet/desktop) */}
                        <div className="bs-scroll-row bs-scroll-row-wrap">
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
                            <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2 2xl:grid-cols-3">
                                {Array.from({ length: 6 }, (_, i) => (
                                    <div key={i} className="bs-card bs-card-pad animate-pulse space-y-3">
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
                            <div className="bs-card p-10 text-center space-y-3">
                                <p className="text-sm font-bold text-fg">No headlines match your filters.</p>
                                <p className="text-xs text-fg-muted">Try clearing your search keyword or switching category chips.</p>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setNewsCategory("All");
                                        setNewsQuery("");
                                    }}
                                    className="bs-btn-primary"
                                >
                                    Reset Filters
                                </button>
                            </div>
                        )}

                        {/* Full-width responsive feed grid (vertical stack on mobile/tablet, 2–3 cols on wide desktop) */}
                        {filteredNews.length > 0 && (
                            <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2 2xl:grid-cols-3">
                                {filteredNews.map((row, idx) => (
                                    <NewsCard key={`${row.source || "src"}-${idx}-${(row.title || "").slice(0, 24)}`} row={row} />
                                ))}
                            </div>
                        )}

                        {newsSources.length > 0 && (
                            <p className="pt-2 text-center text-label text-fg-subtle">
                                Live feeds: {newsSources.join(" · ")}
                            </p>
                        )}
                    </div>
                )}

                {/* ───────────────── TAB 2: EVENTS CALENDAR ───────────────── */}
                {activeTab === "events" && (
                    <div key="tab-events" className="bs-stack animate-[fadeIn_220ms_ease-out]">
                        {/* Hero banner card (uniform padding, icon size & heading with Tab 1) */}
                        <section className="bs-hero-card">
                            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex items-start gap-3 sm:gap-4">
                                    <div className="flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500 to-blue-600 text-white shadow-lg shadow-cyan-500/20">
                                        <FiCalendar size={20} />
                                    </div>
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h2 className="bs-section-title">Events Calendar</h2>
                                            <span className="bs-badge bs-badge-info uppercase">
                                                {normalizedEvents.length} Total Events
                                            </span>
                                        </div>
                                        <p className="bs-subtitle mt-1">
                                            Track NSE/BSE weekly &amp; monthly F&amp;O expiries, market holidays, corporate filings &amp; RBI policy dates.
                                        </p>
                                    </div>
                                </div>

                                <span className="bs-badge self-start sm:self-auto text-label font-semibold">
                                    <span className="h-2 w-2 rounded-full bg-brand" />
                                    IST (Asia/Kolkata)
                                </span>
                            </div>
                        </section>

                        {/* Segmented date-range selector (uses theme tokens — works in Light, Ocean & Dark) */}
                        <div className="bs-scroll-row">
                            <div className="bs-seg-group" role="group" aria-label="Event date range">
                                {DATE_RANGES.map((dr) => {
                                    const isActive = dateRange === dr.key;
                                    return (
                                        <button
                                            key={dr.key}
                                            type="button"
                                            aria-pressed={isActive}
                                            onClick={() => setDateRange(dr.key)}
                                            className="bs-seg-btn"
                                        >
                                            {dr.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Search input (exact same style & focus token as Tab 1) */}
                        <div className="relative w-full">
                            <FiSearch className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-fg-subtle" size={16} />
                            <input
                                value={eventsQuery}
                                onChange={(e) => setEventsQuery(e.target.value)}
                                placeholder="Search expiries, symbols (NIFTY, BANKNIFTY), companies, holidays…"
                                className="bs-input py-3 pl-11 pr-10"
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
                                    className="inline-flex items-center gap-1 font-bold text-brand-text transition hover:underline cursor-pointer"
                                >
                                    <FiChevronDown
                                        size={14}
                                        className={`transition-transform duration-200 ${allExpanded ? "rotate-180" : ""}`}
                                    />
                                    <span>{allExpanded ? "Collapse all" : "Expand all"}</span>
                                </button>
                            )}
                        </div>

                        {/* Category chip row (wrap cleanly on tablet/desktop) */}
                        <div className="bs-scroll-row bs-scroll-row-wrap">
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
                                    <div key={i} className="bs-card bs-card-pad animate-pulse space-y-4">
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
                            <div className="bs-card p-10 text-center space-y-3">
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
                                        className="bs-btn-secondary"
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
                                        className="bs-btn-primary"
                                    >
                                        View 3 Months
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Accordion sections per event type (unique gradient icon per category, no pagination) */}
                        {visibleEventTypes.length > 0 && (
                            <div className="space-y-4">
                                {visibleEventTypes.map((meta) => {
                                    const sectionRows = rangedEvents.filter((ev) => ev._category === meta.key);
                                    const cols = buildColumnsForType(
                                        meta.key === "expiry" || meta.key === "holiday" || meta.key === "macro"
                                            ? meta.key
                                            : "corporate",
                                        todayStart
                                    );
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
