import React, { useState, useMemo, useEffect, useRef } from "react";
import { FiCalendar, FiChevronLeft, FiChevronRight, FiChevronsLeft, FiChevronsRight } from "react-icons/fi";

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function ymdToStr(y, m, d) {
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function parseYm(dateStr) {
    const m = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return { y: Number(m[1]), m: Number(m[2]) };
    const now = new Date();
    return { y: now.getFullYear(), m: now.getMonth() + 1 };
}

function formatDisplay(dateStr) {
    const m = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return "Select Date";
    const [, y, mo, d] = m;
    return `${Number(d)} ${MONTHS_SHORT[Number(mo) - 1]} ${y}`;
}

export default function AlgoDatePicker({
    value,
    recentDates = [],
    backtestDates = [],
    availableDates = [],
    onChange,
}) {
    const [open, setOpen] = useState(false);
    const [ym, setYm] = useState(() => parseYm(value));
    const wrapRef = useRef(null);

    const recentSet = useMemo(() => new Set(recentDates), [recentDates]);
    const backtestSet = useMemo(() => new Set(backtestDates), [backtestDates]);
    const allSet = useMemo(() => {
        const s = new Set([...recentDates, ...backtestDates, ...availableDates]);
        return s;
    }, [recentDates, backtestDates, availableDates]);

    // Sync visible month when the selected date changes externally (e.g. symbol switch).
    useEffect(() => {
        if (value) setYm(parseYm(value));
    }, [value]);

    // Close on Escape or outside click.
    useEffect(() => {
        if (!open) return;
        const onKey = (e) => {
            if (e.key === "Escape") setOpen(false);
        };
        const onDocClick = (e) => {
            if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
        };
        window.addEventListener("keydown", onKey);
        document.addEventListener("mousedown", onDocClick);
        return () => {
            window.removeEventListener("keydown", onKey);
            document.removeEventListener("mousedown", onDocClick);
        };
    }, [open]);

    const calendarCells = useMemo(() => {
        const firstDay = new Date(Date.UTC(ym.y, ym.m - 1, 1)).getUTCDay();
        const daysInMonth = new Date(Date.UTC(ym.y, ym.m, 0)).getUTCDate();
        const prevMonthDays = new Date(Date.UTC(ym.y, ym.m - 1, 0)).getUTCDate();
        const cells = [];

        for (let i = firstDay - 1; i >= 0; i--) {
            const d = prevMonthDays - i;
            const pm = ym.m === 1 ? 12 : ym.m - 1;
            const py = ym.m === 1 ? ym.y - 1 : ym.y;
            cells.push({ y: py, m: pm, day: d, inMonth: false });
        }
        for (let d = 1; d <= daysInMonth; d++) {
            cells.push({ y: ym.y, m: ym.m, day: d, inMonth: true });
        }
        while (cells.length % 7 !== 0) {
            const d = cells.length - (firstDay + daysInMonth) + 1;
            const nm = ym.m === 12 ? 1 : ym.m + 1;
            const ny = ym.m === 12 ? ym.y + 1 : ym.y;
            cells.push({ y: ny, m: nm, day: d, inMonth: false });
        }
        return cells;
    }, [ym]);

    const shiftMonth = (delta) => {
        setYm((cur) => {
            const d = new Date(Date.UTC(cur.y, cur.m - 1 + delta, 1));
            return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1 };
        });
    };

    const shiftYear = (delta) => {
        setYm((cur) => ({ y: cur.y + delta, m: cur.m }));
    };

    const pickDate = (dateStr) => {
        onChange?.(dateStr);
        setOpen(false);
    };

    const isSelectedBacktest = value && !recentSet.has(value) && backtestSet.has(value);

    return (
        <div ref={wrapRef} className="relative inline-block">
            <button
                type="button"
                aria-label="Open calendar date picker"
                onClick={() => {
                    if (!open && value) setYm(parseYm(value));
                    setOpen((v) => !v);
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 text-xs sm:text-sm font-semibold text-fg hover:bg-surface-hover transition cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            >
                <FiCalendar size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="tabular-nums">{formatDisplay(value)}</span>
                {isSelectedBacktest && (
                    <span className="rounded px-1 py-0.2 bg-blue-500/15 text-[9px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                        BT
                    </span>
                )}
            </button>

            {open && (
                <div className="fixed sm:absolute left-3 right-3 sm:left-auto sm:right-0 top-auto sm:top-full z-50 mt-1.5 sm:w-[292px] rounded-xl border border-line bg-surface p-3 shadow-2xl">
                    {/* Month / Year header */}
                    <div className="mb-2.5 flex items-center justify-between">
                        <div className="flex items-center gap-0.5">
                            <button
                                type="button"
                                onClick={() => shiftYear(-1)}
                                className="rounded-md p-1 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer"
                                aria-label="Previous year"
                            >
                                <FiChevronsLeft size={14} />
                            </button>
                            <button
                                type="button"
                                onClick={() => shiftMonth(-1)}
                                className="rounded-md p-1 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer"
                                aria-label="Previous month"
                            >
                                <FiChevronLeft size={14} />
                            </button>
                        </div>

                        <div className="text-sm font-bold text-fg">
                            {MONTHS_SHORT[ym.m - 1]} {ym.y}
                        </div>

                        <div className="flex items-center gap-0.5">
                            <button
                                type="button"
                                onClick={() => shiftMonth(1)}
                                className="rounded-md p-1 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer"
                                aria-label="Next month"
                            >
                                <FiChevronRight size={14} />
                            </button>
                            <button
                                type="button"
                                onClick={() => shiftYear(1)}
                                className="rounded-md p-1 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer"
                                aria-label="Next year"
                            >
                                <FiChevronsRight size={14} />
                            </button>
                        </div>
                    </div>

                    {/* Weekday header */}
                    <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase text-fg-subtle">
                        {WEEKDAYS.map((w, idx) => (
                            <div key={w} className={idx === 0 || idx === 6 ? "text-rose-500/80" : ""}>
                                {w}
                            </div>
                        ))}
                    </div>

                    {/* Days grid */}
                    <div className="grid grid-cols-7 gap-1">
                        {calendarCells.map((cell, i) => {
                            const dateStr = ymdToStr(cell.y, cell.m, cell.day);
                            const dow = new Date(Date.UTC(cell.y, cell.m - 1, cell.day)).getUTCDay();
                            const isWeekend = dow === 0 || dow === 6;
                            const isRecent = cell.inMonth && recentSet.has(dateStr);
                            const isBt = cell.inMonth && !isRecent && backtestSet.has(dateStr);
                            const isAvailable = cell.inMonth && allSet.has(dateStr);
                            const isSelected = dateStr === value;

                            const title = !cell.inMonth
                                ? undefined
                                : isWeekend
                                  ? "Weekend — Market Closed"
                                  : isRecent
                                    ? `${dateStr} — Live / Recent data`
                                    : isBt
                                      ? `${dateStr} — Backtest History (DB)`
                                      : isAvailable
                                        ? dateStr
                                        : "No data available for this date";

                            return (
                                <button
                                    key={i}
                                    type="button"
                                    disabled={!isAvailable}
                                    onClick={() => pickDate(dateStr)}
                                    title={title}
                                    className={`relative rounded-md py-1.5 text-xs font-bold tabular-nums transition ${
                                        !cell.inMonth
                                            ? "text-gray-300 dark:text-gray-700 cursor-default"
                                            : isSelected
                                              ? "bg-emerald-600 text-white shadow-xs cursor-pointer"
                                              : isRecent
                                                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                                                : isBt
                                                  ? "bg-blue-500/10 text-blue-700 dark:text-blue-300 hover:bg-blue-500/20 cursor-pointer"
                                                  : isAvailable
                                                    ? "text-fg hover:bg-surface-hover cursor-pointer"
                                                    : isWeekend
                                                      ? "text-rose-500/60 dark:text-rose-400/50 cursor-not-allowed"
                                                      : "text-gray-300 dark:text-gray-600 cursor-not-allowed"
                                    }`}
                                >
                                    {cell.day}
                                    {!isSelected && (isRecent || isBt) && (
                                        <span
                                            className={`absolute bottom-0.5 left-1/2 -translate-x-1/2 h-1 w-1 rounded-full ${
                                                isRecent ? "bg-emerald-500" : "bg-blue-500"
                                            }`}
                                        />
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    {/* Legend + quick jump */}
                    <div className="mt-2.5 pt-2 border-t border-line flex items-center justify-between gap-2 text-[10px] text-fg-muted">
                        <div className="flex items-center gap-2.5">
                            <span className="inline-flex items-center gap-1">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                                Recent
                            </span>
                            <span className="inline-flex items-center gap-1">
                                <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
                                Backtest
                            </span>
                            <span className="inline-flex items-center gap-1">
                                <span className="h-1.5 w-1.5 rounded-full bg-gray-300 dark:bg-gray-600" />
                                No Data
                            </span>
                        </div>
                        {recentDates[0] && (
                            <button
                                type="button"
                                onClick={() => pickDate(recentDates[0])}
                                className="font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                            >
                                Latest
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
