// EventsCalendarView.jsx — Clean Corporate Actions & Results Calendar styled strictly
// with Bazaar Sync's unified Light / Ocean / Dark design system (styles/theme.css).
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
    FiAlertCircle,
    FiBarChart2,
    FiCalendar,
    FiChevronDown,
    FiDollarSign,
    FiFileText,
    FiGift,
    FiInfo,
    FiRepeat,
    FiScissors,
    FiSearch,
    FiX,
} from "react-icons/fi";
import { fetchEventCalendar } from "../../services/nseDataApi";
import EventAccordion from "./EventAccordion";
import { DATE_RANGES, getDateBounds, parseYmd } from "./constants";

const CORP_CATEGORIES = [
    {
        key: "stock_split",
        label: "Stock Split",
        subtitle: "Face value changes; share count adjusts in proportion",
        icon: FiScissors,
        dot: "bg-brand",
        gradient: "from-emerald-500 to-teal-600 text-white",
    },
    {
        key: "bonus",
        label: "Bonus Issue",
        subtitle: "Free bonus shares allotted to eligible shareholders",
        icon: FiGift,
        dot: "bg-info",
        gradient: "from-teal-500 to-cyan-600 text-white",
    },
    {
        key: "rights_issue",
        label: "Rights Issue",
        subtitle: "Shareholders get rights to buy new shares at a set price",
        icon: FiFileText,
        dot: "bg-info",
        gradient: "from-cyan-500 to-sky-600 text-white",
    },
    {
        key: "results",
        label: "Results",
        subtitle: "Quarterly & annual financial results board meetings",
        icon: FiBarChart2,
        dot: "bg-fg-subtle",
        gradient: "from-surface-raised to-surface-hover text-fg border border-line",
    },
    {
        key: "buyback",
        label: "Share Buyback",
        subtitle: "Companies repurchasing their own shares from holders",
        icon: FiRepeat,
        dot: "bg-warn",
        gradient: "from-amber-500 to-amber-600 text-white",
    },
    {
        key: "dividend",
        label: "Dividend",
        subtitle: "Interim, final & special cash dividend declarations",
        icon: FiDollarSign,
        dot: "bg-up",
        gradient: "from-emerald-500 to-emerald-600 text-white",
    },
];

function formatShortDate(d) {
    if (!d) return "—";
    const day = String(d.getDate()).padStart(2, "0");
    const mon = d.toLocaleDateString("en-GB", { month: "short" });
    const yr = String(d.getFullYear()).slice(-2);
    return `${day} ${mon} ${yr}`;
}

function formatFv(val) {
    if (val == null || !Number.isFinite(Number(val))) return "—";
    return `₹${Number(val).toFixed(2)}`;
}

function getDayTag(dateObj, todayStart) {
    if (!dateObj) return null;
    const diff = Math.round((dateObj.getTime() - todayStart.getTime()) / 86400000);
    if (diff === 0) return { label: "TODAY", cls: "bs-badge bs-badge-brand" };
    if (diff === 1) return { label: "TOMORROW", cls: "bs-badge bs-badge-info" };
    return null;
}

function CompanyCell({ row }) {
    const exchange = row.exchange || "BSE";
    const isNse = exchange === "NSE";
    return (
        <div className="min-w-[160px] max-w-[320px] lg:min-w-[200px]">
            <div className="flex items-center gap-2">
                <span className="font-bold tracking-tight text-fg whitespace-nowrap">{row.symbol}</span>
                <span
                    className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-micro font-semibold leading-none ${
                        isNse
                            ? "border-brand-border bg-brand-soft text-brand-text"
                            : "border-line bg-surface-raised text-fg-muted"
                    }`}
                >
                    {exchange}
                </span>
            </div>
            <div className="mt-0.5 truncate text-label text-fg-muted" title={row.company}>
                {row.company}
            </div>
        </div>
    );
}

function DateWithTagCell({ dateObj, todayStart }) {
    const tag = getDayTag(dateObj, todayStart);
    return (
        <div className="inline-flex items-center gap-2 whitespace-nowrap">
            <span className="font-mono tabular-nums font-medium text-fg">
                {formatShortDate(dateObj)}
            </span>
            {tag && <span className={`${tag.cls} uppercase leading-none`}>{tag.label}</span>}
        </div>
    );
}

function InfoButton({ row, onOpenInfo }) {
    return (
        <button
            type="button"
            onClick={() => onOpenInfo(row)}
            className="inline-flex items-center gap-1 rounded-full border border-brand-border bg-brand-soft px-2.5 py-1 text-label font-semibold text-brand-text transition hover:bg-brand hover:text-white whitespace-nowrap cursor-pointer"
        >
            <FiInfo size={11} />
            <span>Info</span>
        </button>
    );
}

function EventInfoModal({ event, todayStart, onClose }) {
    useEffect(() => {
        if (!event) return undefined;
        const onKey = (e) => {
            if (e.key === "Escape") onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [event, onClose]);

    if (!event) return null;

    const catMeta = CORP_CATEGORIES.find((c) => c.key === event.category);
    const dayTag = getDayTag(event._recordDate || event._date, todayStart);
    const isNse = (event.exchange || "BSE") === "NSE";

    const details = [];
    if (event.category === "results") {
        details.push(
            { label: "Result Date", value: formatShortDate(event._date), mono: true },
            { label: "Period", value: event.resultPeriod || "Quarterly Results" },
            {
                label: "Market Cap",
                value: event.marketCapCr ? `₹${Number(event.marketCapCr).toLocaleString("en-IN")} Cr` : "—",
                mono: true,
            },
            {
                label: "Est. EPS",
                value: event.epsEstimate != null ? `₹${Number(event.epsEstimate).toFixed(2)}` : "—",
                mono: true,
            },
            {
                label: "Est. Revenue",
                value: event.revenueEstimateCr ? `₹${Number(event.revenueEstimateCr).toLocaleString("en-IN")} Cr` : "—",
                mono: true,
            },
            { label: "Sector", value: event.sector || "—" },
            { label: "Announcement Date", value: formatShortDate(event._annDate), mono: true },
            {
                label: "Status",
                value: event.confirmedFiling ? "Confirmed Board Meeting" : "Scheduled Earnings Estimate",
            }
        );
    } else if (event.category === "stock_split") {
        details.push(
            { label: "Old Face Value", value: formatFv(event.oldFv), mono: true },
            { label: "New Face Value", value: formatFv(event.newFv), mono: true },
            { label: "Split Ratio", value: event.splitRatio || "—" },
            { label: "Ex-Date", value: formatShortDate(event._exDate || event._date), mono: true },
            { label: "Record Date", value: formatShortDate(event._recordDate || event._date), mono: true },
            { label: "Announcement Date", value: formatShortDate(event._annDate), mono: true }
        );
    } else if (event.category === "bonus") {
        details.push(
            { label: "Bonus Ratio", value: event.bonusRatio || "—", mono: true },
            { label: "Ex-Date", value: formatShortDate(event._exDate || event._date), mono: true },
            { label: "Record Date", value: formatShortDate(event._recordDate || event._date), mono: true },
            { label: "Purpose", value: event.purpose || "—" }
        );
    } else if (event.category === "dividend") {
        details.push(
            { label: "Dividend Amount", value: event.dividendAmount != null ? `₹${Number(event.dividendAmount).toFixed(2)}` : "Declared", mono: true },
            { label: "Type", value: event.dividendType || "Dividend" },
            { label: "Ex-Date", value: formatShortDate(event._exDate || event._date), mono: true },
            { label: "Record Date", value: formatShortDate(event._recordDate || event._date), mono: true }
        );
    } else {
        details.push(
            { label: "Ex-Date", value: formatShortDate(event._exDate || event._date), mono: true },
            { label: "Record Date", value: formatShortDate(event._recordDate || event._date), mono: true },
            { label: "Details", value: event.purpose || "—" }
        );
    }

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="event-info-title"
            onClick={onClose}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
            <div
                onClick={(e) => e.stopPropagation()}
                className="bs-card w-full max-w-lg overflow-hidden shadow-[var(--bs-shadow-lg)] animate-[fadeIn_160ms_ease-out]"
            >
                {/* Header */}
                <div className="flex items-start justify-between gap-3 border-b border-line bg-surface-muted/60 px-5 py-4">
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <h2 id="event-info-title" className="bs-section-title">
                                {event.symbol}
                            </h2>
                            <span
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-micro font-semibold leading-none ${
                                    isNse
                                        ? "border-brand-border bg-brand-soft text-brand-text"
                                        : "border-line bg-surface-raised text-fg-muted"
                                }`}
                            >
                                {event.exchange || "BSE"}
                            </span>
                            {catMeta && <span className="bs-badge bs-badge-info">{catMeta.label}</span>}
                            {dayTag && <span className={`${dayTag.cls} uppercase leading-none`}>{dayTag.label}</span>}
                        </div>
                        <p className="mt-1 text-xs text-fg-muted">{event.company}</p>
                        {event.isin && (
                            <p className="mt-0.5 font-mono text-micro tabular-nums text-fg-subtle">
                                ISIN: {event.isin}
                            </p>
                        )}
                    </div>

                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close info dialog"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-fg-muted transition hover:border-brand-border hover:text-fg cursor-pointer"
                    >
                        <FiX size={16} />
                    </button>
                </div>

                {/* Structured Details Grid (100% in-app) */}
                <div className="grid grid-cols-2 gap-3 p-5">
                    {details.map((item) => (
                        <div
                            key={item.label}
                            className="rounded-xl border border-line bg-surface-muted/45 px-3 py-2.5"
                        >
                            <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">
                                {item.label}
                            </div>
                            <div
                                className={`mt-1 text-xs font-bold text-fg break-words ${
                                    item.mono ? "font-mono tabular-nums" : ""
                                }`}
                            >
                                {item.value}
                            </div>
                        </div>
                    ))}
                </div>

                {/* Internal Bazaar Sync Actions Only (zero external redirects) */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-muted/40 px-5 py-3.5">
                    <span className="text-micro font-semibold text-fg-subtle">
                        {event.nseVerified ? "NSE MCP Verified" : event.source || "Bazaar Sync Event Data"}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                        {event.symbol && (
                            <Link
                                to={`/option-chain/${encodeURIComponent(event.symbol.toLowerCase())}`}
                                onClick={onClose}
                                className="bs-btn-secondary px-3 py-1.5 text-label"
                            >
                                Option Chain
                            </Link>
                        )}
                        <Link
                            to="/footprint-console"
                            onClick={onClose}
                            className="bs-btn-primary px-3 py-1.5 text-label"
                        >
                            Options Footprint
                        </Link>
                    </div>
                </div>
            </div>
        </div>
    );
}

function buildColumns(categoryKey, todayStart, onOpenInfo) {
    if (categoryKey === "stock_split") {
        return [
            {
                key: "company",
                label: "Company",
                sortable: true,
                sortValue: (r) => r.symbol,
                render: (r) => <CompanyCell row={r} />,
            },
            {
                key: "oldFv",
                label: "Old FV",
                sortable: true,
                sortValue: (r) => (r.oldFv != null ? Number(r.oldFv) : -1),
                render: (r) => (
                    <span className="font-mono tabular-nums text-fg-muted whitespace-nowrap">
                        {formatFv(r.oldFv)}
                    </span>
                ),
            },
            {
                key: "newFv",
                label: "New FV",
                sortable: true,
                sortValue: (r) => (r.newFv != null ? Number(r.newFv) : -1),
                render: (r) => (
                    <div className="whitespace-nowrap">
                        <div className="font-mono tabular-nums font-bold text-fg">
                            {formatFv(r.newFv)}
                        </div>
                        {r.splitRatio && (
                            <div className="mt-0.5 text-label font-medium text-brand-text">
                                {r.splitRatio}
                            </div>
                        )}
                    </div>
                ),
            },
            {
                key: "announcementDate",
                label: "Announcement Date",
                sortable: true,
                sortValue: (r) => r._annDate || new Date(0),
                render: (r) => (
                    <span className="font-mono tabular-nums text-fg-muted whitespace-nowrap">
                        {formatShortDate(r._annDate)}
                    </span>
                ),
            },
            {
                key: "recordDate",
                label: "Record Date",
                sortable: true,
                sortValue: (r) => r._recordDate || r._date,
                render: (r) => <DateWithTagCell dateObj={r._recordDate || r._date} todayStart={todayStart} />,
            },
        ];
    }

    if (categoryKey === "bonus") {
        return [
            {
                key: "company",
                label: "Company",
                sortable: true,
                sortValue: (r) => r.symbol,
                render: (r) => <CompanyCell row={r} />,
            },
            {
                key: "bonusRatio",
                label: "Ratio",
                sortable: true,
                sortValue: (r) => r.bonusRatio || "",
                render: (r) => (
                    <span className="bs-badge bs-badge-info font-mono tabular-nums text-xs">
                        {r.bonusRatio || "—"}
                    </span>
                ),
            },
            {
                key: "exDate",
                label: "Ex-Date",
                sortable: true,
                sortValue: (r) => r._exDate || r._date,
                render: (r) => (
                    <span className="font-mono tabular-nums text-fg-muted whitespace-nowrap">
                        {formatShortDate(r._exDate || r._date)}
                    </span>
                ),
            },
            {
                key: "recordDate",
                label: "Record Date",
                sortable: true,
                sortValue: (r) => r._recordDate || r._date,
                render: (r) => <DateWithTagCell dateObj={r._recordDate || r._date} todayStart={todayStart} />,
            },
            {
                key: "info",
                label: "Info",
                align: "right",
                sortable: false,
                render: (r) => <InfoButton row={r} onOpenInfo={onOpenInfo} />,
            },
        ];
    }

    if (categoryKey === "dividend") {
        return [
            {
                key: "company",
                label: "Company",
                sortable: true,
                sortValue: (r) => r.symbol,
                render: (r) => <CompanyCell row={r} />,
            },
            {
                key: "dividendAmount",
                label: "Dividend",
                sortable: true,
                sortValue: (r) => (r.dividendAmount != null ? Number(r.dividendAmount) : -1),
                render: (r) => (
                    <span className="font-mono tabular-nums font-bold text-up whitespace-nowrap">
                        {r.dividendAmount != null ? `₹${Number(r.dividendAmount).toFixed(2)}` : "Declared"}
                    </span>
                ),
            },
            {
                key: "dividendType",
                label: "Type",
                sortable: true,
                sortValue: (r) => r.dividendType || "",
                render: (r) => (
                    <span className="bs-badge bs-badge-brand text-label font-semibold">
                        {r.dividendType || "Dividend"}
                    </span>
                ),
            },
            {
                key: "exDate",
                label: "Ex-Date",
                sortable: true,
                sortValue: (r) => r._exDate || r._date,
                render: (r) => (
                    <span className="font-mono tabular-nums text-fg-muted whitespace-nowrap">
                        {formatShortDate(r._exDate || r._date)}
                    </span>
                ),
            },
            {
                key: "recordDate",
                label: "Record Date",
                sortable: true,
                sortValue: (r) => r._recordDate || r._date,
                render: (r) => <DateWithTagCell dateObj={r._recordDate || r._date} todayStart={todayStart} />,
            },
        ];
    }

    if (categoryKey === "results") {
        return [
            {
                key: "company",
                label: "Company",
                sortable: true,
                sortValue: (r) => r.symbol,
                render: (r) => <CompanyCell row={r} />,
            },
            {
                key: "marketCapCr",
                label: "Market Cap",
                align: "right",
                sortable: true,
                sortValue: (r) => r.marketCapCr || 0,
                render: (r) => (
                    <span className="font-mono tabular-nums text-fg-muted whitespace-nowrap">
                        {r.marketCapCr ? `₹${Number(r.marketCapCr).toLocaleString("en-IN")} Cr` : "—"}
                    </span>
                ),
            },
            {
                key: "epsEstimate",
                label: "Est. EPS",
                align: "right",
                sortable: true,
                sortValue: (r) => (r.epsEstimate != null ? Number(r.epsEstimate) : -99999),
                render: (r) => (
                    <span className="font-mono tabular-nums font-medium text-fg whitespace-nowrap">
                        {r.epsEstimate != null ? `₹${Number(r.epsEstimate).toFixed(2)}` : "—"}
                    </span>
                ),
            },
            {
                key: "recordDate",
                label: "Result Date",
                sortable: true,
                sortValue: (r) => r._date,
                render: (r) => <DateWithTagCell dateObj={r._date} todayStart={todayStart} />,
            },
            {
                key: "info",
                label: "Info",
                align: "right",
                sortable: false,
                render: (r) => <InfoButton row={r} onOpenInfo={onOpenInfo} />,
            },
        ];
    }

    // rights_issue & buyback
    return [
        {
            key: "company",
            label: "Company",
            sortable: true,
            sortValue: (r) => r.symbol,
            render: (r) => <CompanyCell row={r} />,
        },
        {
            key: "purpose",
            label: "Details",
            sortable: true,
            sortValue: (r) => r.purpose || "",
            render: (r) => (
                <span className="text-xs font-medium text-fg-secondary line-clamp-2 max-w-[300px]">
                    {r.purpose || "—"}
                </span>
            ),
        },
        {
            key: "exDate",
            label: "Ex-Date",
            sortable: true,
            sortValue: (r) => r._exDate || r._date,
            render: (r) => (
                <span className="font-mono tabular-nums text-fg-muted whitespace-nowrap">
                    {formatShortDate(r._exDate || r._date)}
                </span>
            ),
        },
        {
            key: "recordDate",
            label: "Record Date",
            sortable: true,
            sortValue: (r) => r._recordDate || r._date,
            render: (r) => <DateWithTagCell dateObj={r._recordDate || r._date} todayStart={todayStart} />,
        },
        {
            key: "info",
            label: "Info",
            align: "right",
            sortable: false,
            render: (r) => <InfoButton row={r} onOpenInfo={onOpenInfo} />,
        },
    ];
}

export default function EventsCalendarView() {
    const [rawEvents, setRawEvents] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [dateRange, setDateRange] = useState("3m");
    const [query, setQuery] = useState("");
    const [selectedCategory, setSelectedCategory] = useState(null);
    const [openMap, setOpenMap] = useState({ stock_split: true });
    const [activeEvent, setActiveEvent] = useState(null);

    const load = useCallback((force = false) => {
        setLoading(true);
        fetchEventCalendar({ refresh: force })
            .then((data) => {
                setRawEvents(Array.isArray(data.events) ? data.events : []);
                setError(null);
            })
            .catch((err) => setError(err.message))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        load(false);
    }, [load]);

    const todayStart = useMemo(() => {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        return d;
    }, []);

    const dateBounds = useMemo(() => getDateBounds(dateRange), [dateRange]);

    const normalized = useMemo(() => {
        return rawEvents
            .map((e, idx) => {
                const _date = parseYmd(e.date);
                if (!_date) return null;
                const category = e.category || e.type;
                if (!CORP_CATEGORIES.some((c) => c.key === category)) return null;
                return {
                    ...e,
                    category,
                    _date,
                    _exDate: parseYmd(e.exDate),
                    _recordDate: parseYmd(e.recordDate),
                    _annDate: parseYmd(e.announcementDate),
                    _rowKey: e.id || `${category}-${e.symbol}-${e.date}-${idx}`,
                };
            })
            .filter(Boolean)
            .sort((a, b) => a._date - b._date);
    }, [rawEvents]);

    const rangedEvents = useMemo(() => {
        const q = query.trim().toLowerCase();
        return normalized.filter((ev) => {
            if (ev._date < dateBounds.start || ev._date > dateBounds.end) return false;
            if (!q) return true;
            return [ev.symbol, ev.company, ev.isin, ev.scripCode, ev.purpose]
                .filter(Boolean)
                .some((v) => String(v).toLowerCase().includes(q));
        });
    }, [normalized, dateBounds, query]);

    const categoryCounts = useMemo(() => {
        const counts = {};
        for (const c of CORP_CATEGORIES) counts[c.key] = 0;
        for (const ev of rangedEvents) {
            counts[ev.category] = (counts[ev.category] || 0) + 1;
        }
        return counts;
    }, [rangedEvents]);

    const chipsCategories = useMemo(
        () => CORP_CATEGORIES.filter((c) => categoryCounts[c.key] > 0),
        [categoryCounts]
    );

    const visibleCategories = useMemo(() => {
        if (selectedCategory) {
            return chipsCategories.filter((c) => c.key === selectedCategory);
        }
        return chipsCategories;
    }, [chipsCategories, selectedCategory]);

    useEffect(() => {
        if (selectedCategory && !categoryCounts[selectedCategory]) {
            setSelectedCategory(null);
        }
    }, [selectedCategory, categoryCounts]);

    useEffect(() => {
        if (visibleCategories.length > 0) {
            const hasAnyOpen = visibleCategories.some((c) => openMap[c.key]);
            if (!hasAnyOpen) {
                setOpenMap((prev) => ({ ...prev, [visibleCategories[0].key]: true }));
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visibleCategories.map((c) => c.key).join(",")]);

    const totalVisibleEvents = useMemo(() => {
        if (!selectedCategory) return rangedEvents.length;
        return categoryCounts[selectedCategory] || 0;
    }, [rangedEvents.length, selectedCategory, categoryCounts]);

    const allExpanded = useMemo(() => {
        if (visibleCategories.length === 0) return false;
        return visibleCategories.every((c) => Boolean(openMap[c.key]));
    }, [visibleCategories, openMap]);

    const handleToggleAll = () => {
        const next = !allExpanded;
        setOpenMap(Object.fromEntries(CORP_CATEGORIES.map((c) => [c.key, next])));
    };

    return (
        <div className="bs-page-wide">
            <div className="bs-stack pb-12">
                {/* ───────────────── HEADER CARD (Bazaar Sync Theme) ───────────────── */}
                <section className="bs-hero-card">
                    <div className="flex items-center gap-3.5 sm:gap-4">
                        <div
                            style={{
                                background: "linear-gradient(135deg, var(--bs-brand), var(--bs-accent-2))",
                            }}
                            className="flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-2xl text-white shadow-md"
                        >
                            <FiCalendar size={20} />
                        </div>
                        <div className="min-w-0">
                            <h1 className="bs-title">Events Calendar</h1>
                            <p className="bs-subtitle mt-0.5">
                                Results, dividends, splits, bonus, rights and buybacks.
                            </p>
                        </div>
                    </div>
                </section>

                {/* ───────────────── DATE PILLS + SEARCH ROW ───────────────── */}
                <div className="flex flex-col gap-3 md:flex-row md:items-center">
                    <div className="bs-scroll-row shrink-0 md:pb-0">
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

                    <div className="relative min-w-0 flex-1">
                        <FiSearch
                            className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-fg-subtle"
                            size={16}
                        />
                        <input
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Search by stock, company name or ISIN..."
                            className="bs-input py-2.5 pl-11 pr-10"
                        />
                        {query && (
                            <button
                                type="button"
                                onClick={() => setQuery("")}
                                aria-label="Clear search"
                                className="absolute right-3.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-fg-subtle hover:bg-surface-hover hover:text-fg cursor-pointer"
                            >
                                <FiX size={15} />
                            </button>
                        )}
                    </div>
                </div>

                {/* ───────────────── SUMMARY + EXPAND ALL ───────────────── */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                    <p className="text-fg-muted">
                        Showing{" "}
                        <strong className="font-mono tabular-nums text-fg">{totalVisibleEvents}</strong>{" "}
                        {totalVisibleEvents === 1 ? "event" : "events"} for{" "}
                        <strong className="font-semibold text-fg">{formatShortDate(dateBounds.start)}</strong> to{" "}
                        <strong className="font-semibold text-fg">{formatShortDate(dateBounds.end)}</strong>
                    </p>

                    {visibleCategories.length > 0 && (
                        <button
                            type="button"
                            onClick={handleToggleAll}
                            className="inline-flex items-center gap-1.5 font-semibold text-brand-text transition hover:underline cursor-pointer"
                        >
                            <FiChevronDown
                                size={14}
                                className={`transition-transform duration-200 ${allExpanded ? "rotate-180" : ""}`}
                            />
                            <span>{allExpanded ? "Collapse all" : "Expand all"}</span>
                        </button>
                    )}
                </div>

                {/* ───────────────── CATEGORY CHIPS ───────────────── */}
                {chipsCategories.length > 0 && (
                    <div className="bs-scroll-row bs-scroll-row-wrap">
                        {chipsCategories.map((c) => {
                            const isActive = selectedCategory === c.key;
                            return (
                                <button
                                    key={c.key}
                                    type="button"
                                    aria-pressed={isActive}
                                    onClick={() => setSelectedCategory(isActive ? null : c.key)}
                                    className="bs-chip group"
                                >
                                    <span className={`h-2 w-2 shrink-0 rounded-full ${c.dot}`} />
                                    <span>{c.label}</span>
                                    <span className="bs-chip-badge">{categoryCounts[c.key]}</span>
                                </button>
                            );
                        })}
                    </div>
                )}

                {/* ───────────────── LOADING SKELETON ───────────────── */}
                {loading && rawEvents.length === 0 && (
                    <div className="space-y-4">
                        {Array.from({ length: 3 }, (_, i) => (
                            <div key={i} className="bs-card bs-card-pad animate-pulse space-y-4">
                                <div className="flex items-center gap-3">
                                    <div className="h-11 w-11 rounded-xl bg-surface-raised" />
                                    <div className="flex-1 space-y-2">
                                        <div className="h-4 w-36 rounded bg-surface-raised" />
                                        <div className="h-3 w-64 rounded bg-surface-raised" />
                                    </div>
                                </div>
                                <div className="h-28 w-full rounded-xl bg-surface-muted" />
                            </div>
                        ))}
                    </div>
                )}

                {/* ───────────────── ERROR STATE ───────────────── */}
                {!loading && error && rawEvents.length === 0 && (
                    <div className="bs-card flex items-start justify-between gap-3 border-warn/30 bg-warn/10 p-5 text-xs text-fg">
                        <div className="flex items-start gap-2.5">
                            <FiAlertCircle className="mt-0.5 shrink-0 text-warn" size={15} />
                            <span>Could not load corporate events ({error}).</span>
                        </div>
                        <button type="button" onClick={() => load(true)} className="bs-btn-secondary">
                            Retry
                        </button>
                    </div>
                )}

                {/* ───────────────── EMPTY STATE ───────────────── */}
                {!loading && !error && visibleCategories.length === 0 && (
                    <div className="bs-card p-10 text-center space-y-3">
                        <p className="text-sm font-bold text-fg">
                            No corporate events found for this range &amp; filter.
                        </p>
                        <p className="text-xs text-fg-muted">
                            Try switching to <strong>3 Months</strong> or <strong>Past Week</strong>, or clearing your search.
                        </p>
                        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                            <button
                                type="button"
                                onClick={() => {
                                    setDateRange("past_week");
                                    setSelectedCategory(null);
                                    setQuery("");
                                }}
                                className="bs-btn-secondary"
                            >
                                Past Week
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setDateRange("3m");
                                    setSelectedCategory(null);
                                    setQuery("");
                                }}
                                className="bs-btn-primary"
                            >
                                3 Months
                            </button>
                        </div>
                    </div>
                )}

                {/* ───────────────── ACCORDION SECTIONS ───────────────── */}
                {visibleCategories.length > 0 && (
                    <div className="space-y-4">
                        {visibleCategories.map((cat) => {
                            const sectionRows = rangedEvents.filter((ev) => ev.category === cat.key);
                            const columns = buildColumns(cat.key, todayStart, setActiveEvent);
                            const defaultSortKey =
                                cat.key === "stock_split" || cat.key === "dividend" || cat.key === "results"
                                    ? "recordDate"
                                    : "exDate";
                            return (
                                <EventAccordion
                                    key={cat.key}
                                    icon={cat.icon}
                                    gradient={cat.gradient}
                                    title={cat.label}
                                    subtitle={cat.subtitle}
                                    count={sectionRows.length}
                                    isOpen={Boolean(openMap[cat.key])}
                                    onToggle={() =>
                                        setOpenMap((prev) => ({
                                            ...prev,
                                            [cat.key]: !prev[cat.key],
                                        }))
                                    }
                                    columns={columns}
                                    rows={sectionRows}
                                    defaultSortKey={defaultSortKey}
                                    defaultSortDir={dateRange === "past_week" ? "desc" : "asc"}
                                />
                            );
                        })}
                    </div>
                )}
            </div>

            <EventInfoModal
                event={activeEvent}
                todayStart={todayStart}
                onClose={() => setActiveEvent(null)}
            />
        </div>
    );
}
