import { useMemo, useState } from "react";
import { FiSearch, FiX, FiCheck } from "react-icons/fi";
import { INDICATOR_CATEGORIES, INDICATORS } from "./indicatorLibrary";

// Custom-styled Indicators dialog for the TradingView Charting Library chart
// (client/public/charting_library). Replaces the library's default study
// search dialog with one matching this app's own design system, while every
// "Add"/"Turn on" action still calls the library's real chart.createStudy().
export default function IndicatorsModal({ open, onClose, activeIds, onAdd, onRemove }) {
    const [query, setQuery] = useState("");
    const [activeCategory, setActiveCategory] = useState("all");

    const visible = useMemo(() => {
        const q = query.trim().toLowerCase();
        return INDICATORS.filter((ind) => {
            if (activeCategory === "on_chart" && !activeIds.includes(ind.id)) return false;
            if (activeCategory !== "all" && activeCategory !== "on_chart" && ind.category !== activeCategory) return false;
            if (!q) return true;
            return ind.label.toLowerCase().includes(q) || ind.description.toLowerCase().includes(q);
        });
    }, [query, activeCategory, activeIds]);

    if (!open) return null;

    const categoryTabs = [
        { key: "on_chart", label: "On this chart" },
        { key: "all", label: "All indicators" },
        ...INDICATOR_CATEGORIES,
    ];

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-0 sm:p-4" onClick={onClose}>
            <div
                className="flex h-full w-full flex-col overflow-hidden bg-surface shadow-xl sm:h-[560px] sm:max-w-2xl sm:rounded-2xl sm:border sm:border-line"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex items-center justify-between border-b border-line px-4 py-3">
                    <span className="text-sm sm:text-base font-bold text-fg">Indicators</span>
                    <button
                        type="button"
                        onClick={onClose}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-hover"
                        aria-label="Close"
                    >
                        <FiX size={16} />
                    </button>
                </div>

                <div className="border-b border-line px-4 py-3">
                    <div className="flex items-center gap-2 rounded-lg border border-line bg-surface-raised px-3 py-2">
                        <FiSearch size={14} className="text-fg-subtle" />
                        <input
                            autoFocus
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Search — EMA, Supertrend, VWAP, RSI..."
                            className="w-full bg-transparent text-xs text-fg placeholder:text-fg-subtle focus:outline-none"
                        />
                    </div>
                </div>

                <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
                    <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-line px-3 py-2 scrollbar-none sm:w-40 sm:flex-col sm:gap-0.5 sm:overflow-visible sm:border-b-0 sm:border-r sm:px-2 sm:py-3">
                        {categoryTabs.map((cat) => {
                            const count = cat.key === "on_chart"
                                ? activeIds.length
                                : cat.key === "all"
                                ? INDICATORS.length
                                : INDICATORS.filter((i) => i.category === cat.key).length;
                            const active = activeCategory === cat.key;
                            return (
                                <button
                                    key={cat.key}
                                    type="button"
                                    onClick={() => setActiveCategory(cat.key)}
                                    className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-left text-xs font-semibold transition-colors sm:w-full ${
                                        active
                                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400"
                                            : "text-fg-muted hover:bg-surface-hover"
                                    }`}
                                >
                                    {cat.label}
                                    {count > 0 && <span className="ml-1.5 text-fg-subtle">{count}</span>}
                                </button>
                            );
                        })}
                    </div>

                    <div className="min-h-0 flex-1 overflow-y-auto p-2">
                        {visible.length === 0 ? (
                            <div className="flex h-full items-center justify-center text-xs text-fg-subtle">
                                No indicators match "{query}"
                            </div>
                        ) : (
                            visible.map((ind) => {
                                const isOn = activeIds.includes(ind.id);
                                return (
                                    <div
                                        key={ind.id}
                                        className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 hover:bg-surface-hover"
                                    >
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-1.5">
                                                <span className="text-xs font-bold text-fg">{ind.label}</span>
                                                {ind.custom && (
                                                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-micro font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                                                        AI
                                                    </span>
                                                )}
                                            </div>
                                            <div className="truncate text-label text-fg-muted">{ind.description}</div>
                                        </div>
                                        {isOn ? (
                                            <button
                                                type="button"
                                                onClick={() => onRemove(ind.id)}
                                                className="flex shrink-0 items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-label font-bold text-emerald-700 hover:bg-rose-50 hover:text-rose-700 dark:bg-emerald-950/60 dark:text-emerald-400 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                                            >
                                                <FiCheck size={12} />
                                                On
                                            </button>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => onAdd(ind)}
                                                className="shrink-0 rounded-lg bg-surface-raised px-2.5 py-1.5 text-label font-bold text-fg-muted hover:bg-emerald-600 hover:text-white"
                                            >
                                                Add
                                            </button>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
