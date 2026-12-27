// components/NotificationBell.jsx — Global header notification bell + dropdown (applies across all pages).
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FiBell, FiClock, FiExternalLink, FiSettings } from "react-icons/fi";
import { fetchNews } from "../services/nseDataApi";
import {
    ALERTS_UPDATED_EVENT,
    classifyNewsAlertGroup,
    getNewsItemId,
    loadAlertPrefs,
    loadReadIds,
    matchesAlertPrefs,
    saveReadIds,
} from "../utils/newsAlerts";

function formatRelative(raw) {
    if (!raw) return "—";
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return "—";
    const diffMs = Date.now() - d.getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins >= 0 && mins < 1) return "Just now";
    if (mins > 0 && mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs > 0 && hrs < 24) return `${hrs}h ago`;
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export default function NotificationBell() {
    const navigate = useNavigate();
    const rootRef = useRef(null);
    const [open, setOpen] = useState(false);
    const [mobileTop, setMobileTop] = useState(104);
    const [newsRows, setNewsRows] = useState([]);
    const [prefs, setPrefs] = useState(loadAlertPrefs);
    const [readIds, setReadIds] = useState(loadReadIds);

    const syncFromStorage = useCallback(() => {
        setPrefs(loadAlertPrefs());
        setReadIds(loadReadIds());
    }, []);

    useEffect(() => {
        let alive = true;
        fetchNews({ refresh: false })
            .then((data) => {
                if (alive && Array.isArray(data?.announcements)) {
                    setNewsRows(data.announcements);
                }
            })
            .catch(() => { /* silent background fetch for bell */ });
        const interval = setInterval(() => {
            fetchNews({ refresh: false })
                .then((data) => {
                    if (alive && Array.isArray(data?.announcements)) {
                        setNewsRows(data.announcements);
                    }
                })
                .catch(() => {});
        }, 180000);
        return () => {
            alive = false;
            clearInterval(interval);
        };
    }, []);

    useEffect(() => {
        window.addEventListener(ALERTS_UPDATED_EVENT, syncFromStorage);
        window.addEventListener("storage", syncFromStorage);
        return () => {
            window.removeEventListener(ALERTS_UPDATED_EVENT, syncFromStorage);
            window.removeEventListener("storage", syncFromStorage);
        };
    }, [syncFromStorage]);

    useEffect(() => {
        if (!open) return undefined;
        const onClickOutside = (e) => {
            if (rootRef.current && !rootRef.current.contains(e.target)) {
                setOpen(false);
            }
        };
        const onKey = (e) => {
            if (e.key === "Escape") setOpen(false);
        };
        window.addEventListener("mousedown", onClickOutside);
        window.addEventListener("keydown", onKey);
        return () => {
            window.removeEventListener("mousedown", onClickOutside);
            window.removeEventListener("keydown", onKey);
        };
    }, [open]);

    const hasAnyPrefOn = prefs.All || prefs.Results || prefs.General || prefs.Global;

    const notifications = useMemo(() => {
        // When user has enabled alert prefs, show matching alerts; when All Off, still show latest 8 headlines so the bell dropdown is informative.
        const pool = hasAnyPrefOn ? newsRows.filter((r) => matchesAlertPrefs(r, prefs)) : newsRows;
        return pool.slice(0, 12).map((row) => {
            const id = getNewsItemId(row);
            return {
                id,
                title: row.title || row.desc || "Market update",
                source: row.source || row.sm_name || "Market Feed",
                group: classifyNewsAlertGroup(row),
                time: formatRelative(row.publishedAt || row.an_dt || row.date),
                link: row.link || row.attchmntFile || null,
                unread: !readIds.has(id),
            };
        });
    }, [newsRows, prefs, hasAnyPrefOn, readIds]);

    const unreadCount = useMemo(
        () => notifications.filter((n) => n.unread).length,
        [notifications]
    );

    const markRead = (id) => {
        const next = new Set(readIds);
        next.add(id);
        setReadIds(next);
        saveReadIds(next);
    };

    const markAllRead = () => {
        const next = new Set(readIds);
        for (const n of notifications) next.add(n.id);
        setReadIds(next);
        saveReadIds(next);
    };

    return (
        <div ref={rootRef} className="relative">
            <button
                type="button"
                onClick={() => {
                    if (!open && rootRef.current) {
                        const rect = rootRef.current.getBoundingClientRect();
                        setMobileTop(Math.round(rect.bottom + 8));
                    }
                    setOpen((o) => !o);
                }}
                title="Notifications"
                aria-label="Notifications"
                aria-expanded={open}
                className="relative inline-flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-line bg-surface-raised/60 text-fg-muted transition hover:border-emerald-500/40 hover:bg-surface-hover hover:text-fg cursor-pointer"
            >
                <FiBell size={15} />
                {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 inline-flex min-w-[17px] items-center justify-center rounded-full bg-gradient-to-r from-emerald-500 to-cyan-500 px-1 py-0.5 text-[9px] font-mono font-extrabold text-white shadow-sm leading-none">
                        {unreadCount > 9 ? "9+" : unreadCount}
                    </span>
                )}
            </button>

            {open && (
                <div
                    role="dialog"
                    aria-label="Notifications"
                    style={{ "--notif-mobile-top": `${mobileTop}px` }}
                    className="fixed inset-x-3 top-[var(--notif-mobile-top)] z-[90] overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[390px]"
                >
                    {/* Dropdown header */}
                    <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-muted/80 px-4 py-3">
                        <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-bold text-fg">Notifications</span>
                            <span
                                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-mono font-bold tabular-nums ${
                                    unreadCount > 0
                                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                                        : "bg-surface-raised text-fg-subtle"
                                }`}
                            >
                                {unreadCount} unread
                            </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                            <Link
                                to="/news"
                                onClick={() => setOpen(false)}
                                className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap"
                            >
                                View all
                            </Link>
                            <button
                                type="button"
                                onClick={() => {
                                    setOpen(false);
                                    navigate("/news#alerts");
                                }}
                                title="Alert settings"
                                aria-label="Alert settings"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line bg-surface text-fg-muted transition hover:border-emerald-500/40 hover:text-fg cursor-pointer"
                            >
                                <FiSettings size={13} />
                            </button>
                        </div>
                    </div>

                    {/* Alert status note when All Off */}
                    {!hasAnyPrefOn && (
                        <div className="flex items-center justify-between gap-2 border-b border-line/70 bg-surface-muted/40 px-4 py-2 text-[11px] text-fg-muted">
                            <span>News Alerts: <strong className="text-fg">All Off</strong> (showing latest headlines)</span>
                            <button
                                type="button"
                                onClick={() => {
                                    setOpen(false);
                                    navigate("/news#alerts");
                                }}
                                className="font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap"
                            >
                                Configure
                            </button>
                        </div>
                    )}

                    {/* Notification list */}
                    <div className="max-h-[360px] divide-y divide-line/60 overflow-y-auto thin-scrollbar">
                        {notifications.length === 0 ? (
                            <p className="px-4 py-8 text-center text-xs text-fg-muted">
                                No notifications yet.
                            </p>
                        ) : (
                            notifications.map((item) => (
                                <div
                                    key={item.id}
                                    onClick={() => markRead(item.id)}
                                    className={`flex items-start gap-2.5 px-4 py-3 transition cursor-pointer ${
                                        item.unread
                                            ? "bg-emerald-500/[0.04] hover:bg-emerald-500/[0.08]"
                                            : "bg-surface hover:bg-surface-hover/50"
                                    }`}
                                >
                                    {/* Unread indicator dot */}
                                    <span
                                        aria-label={item.unread ? "Unread" : "Read"}
                                        className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                                            item.unread
                                                ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]"
                                                : "bg-line"
                                        }`}
                                    />

                                    <div className="min-w-0 flex-1">
                                        <p
                                            className={`text-xs leading-snug line-clamp-2 ${
                                                item.unread ? "font-bold text-fg" : "font-medium text-fg-muted"
                                            }`}
                                        >
                                            {item.title}
                                        </p>
                                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                            <div className="flex items-center gap-1.5 text-fg-subtle min-w-0">
                                                <span className="truncate font-medium text-fg-muted">{item.source}</span>
                                                <span>·</span>
                                                <span className="inline-flex items-center gap-1 font-mono tabular-nums whitespace-nowrap">
                                                    <FiClock size={10} />
                                                    {item.time}
                                                </span>
                                            </div>
                                            {item.link && (
                                                <a
                                                    href={item.link}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        markRead(item.id);
                                                    }}
                                                    className="inline-flex shrink-0 items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap"
                                                >
                                                    <span>Read more</span>
                                                    <FiExternalLink size={10} />
                                                </a>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            ))
                        )}
                    </div>

                    {/* Footer */}
                    {unreadCount > 0 && (
                        <div className="flex items-center justify-end border-t border-line bg-surface-muted/60 px-4 py-2">
                            <button
                                type="button"
                                onClick={markAllRead}
                                className="text-[11px] font-bold text-fg-muted hover:text-emerald-600 dark:hover:text-emerald-400 transition cursor-pointer"
                            >
                                Mark all as read
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
