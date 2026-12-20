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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-0 sm:p-4" onClick={onClose}>
            <div
                className="tv-popup font-tv flex h-full w-full flex-col overflow-hidden sm:h-[580px] sm:max-w-[720px] sm:rounded-[6px]"
                onClick={(e) => e.stopPropagation()}
            >
                <div
                    className="flex items-center justify-between border-b px-5 py-3.5"
                    style={{ borderColor: "var(--tv-tb-divider)" }}
                >
                    <span className="text-xl font-semibold leading-7 tracking-normal">Indicators</span>
                    <button
                        type="button"
                        onClick={onClose}
                        className="tv-btn h-8 w-8"
                        aria-label="Close"
                    >
                        <FiX size={20} />
                    </button>
                </div>

                <div
                    className="flex items-center gap-2.5 border-b px-5 py-2.5"
                    style={{ borderColor: "var(--tv-tb-divider)" }}
                >
                    <FiSearch size={16} className="shrink-0" style={{ color: "var(--tv-tb-text-muted)" }} />
                    <input
                        autoFocus
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search"
                        className="w-full bg-transparent text-sm font-normal leading-5 focus:outline-none placeholder:text-[var(--tv-tb-text-muted)]"
                        style={{ color: "var(--tv-tb-text)" }}
                    />
                </div>

                <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
                    <div
                        className="flex shrink-0 gap-1 overflow-x-auto border-b px-2 py-2 scrollbar-none sm:w-44 sm:flex-col sm:gap-0.5 sm:overflow-visible sm:border-b-0 sm:border-r"
                        style={{ borderColor: "var(--tv-tb-divider)" }}
                    >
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
                                    className={`flex shrink-0 items-center justify-between gap-2 whitespace-nowrap rounded-[4px] px-3 py-1.5 text-left text-sm leading-5 sm:w-full cursor-pointer ${
                                        active ? "tv-popup-item-active font-medium" : "tv-popup-item font-normal"
                                    }`}
                                >
                                    <span>{cat.label}</span>
                                    {count > 0 && (
                                        <span
                                            className="tabular-nums text-xs font-normal"
                                            style={{ color: active ? "currentColor" : "var(--tv-tb-text-muted)" }}
                                        >
                                            {count}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
                        {visible.length === 0 ? (
                            <div
                                className="flex h-full items-center justify-center text-sm font-normal"
                                style={{ color: "var(--tv-tb-text-muted)" }}
                            >
                                No indicators match your criteria
                            </div>
                        ) : (
                            <>
                                <div
                                    className="px-3 pb-1.5 pt-3 text-label font-normal uppercase leading-4 tracking-[0.4px]"
                                    style={{ color: "var(--tv-tb-text-muted)" }}
                                >
                                    Script name
                                </div>
                                {visible.map((ind) => {
                                    const isOn = activeIds.includes(ind.id);
                                    return (
                                        <div
                                            key={ind.id}
                                            className={`flex min-h-10 items-center justify-between gap-3 rounded-[4px] px-3 py-2 cursor-pointer ${
                                                isOn ? "tv-popup-item-active" : "tv-popup-item"
                                            }`}
                                            onClick={() => (isOn ? onRemove(ind.id) : onAdd(ind))}
                                        >
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-1.5">
                                                    <span className="text-sm font-normal leading-5">{ind.label}</span>
                                                    {ind.custom && (
                                                        <span
                                                            className="rounded-[3px] px-1.5 py-0.5 text-micro font-medium uppercase leading-none tracking-[0.4px]"
                                                            style={{
                                                                backgroundColor: "var(--tv-tb-active-bg)",
                                                                color: "var(--tv-tb-active-text)",
                                                            }}
                                                        >
                                                            AI
                                                        </span>
                                                    )}
                                                </div>
                                                <div
                                                    className="truncate text-xs font-normal leading-4"
                                                    style={{ color: isOn ? "currentColor" : "var(--tv-tb-text-muted)", opacity: isOn ? 0.85 : 1 }}
                                                >
                                                    {ind.description}
                                                </div>
                                            </div>
                                            {isOn ? (
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        onRemove(ind.id);
                                                    }}
                                                    className="flex min-h-7 shrink-0 items-center gap-1 rounded-[4px] bg-[#2962ff] px-2.5 py-1 text-xs font-medium leading-4 text-white hover:bg-[#1e53e5] cursor-pointer"
                                                >
                                                    <FiCheck size={12} />
                                                    On
                                                </button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        onAdd(ind);
                                                    }}
                                                    className="min-h-7 shrink-0 rounded-[4px] px-2.5 py-1 text-xs font-medium leading-4 border cursor-pointer hover:border-[#2962ff] hover:text-[#2962ff]"
                                                    style={{
                                                        borderColor: "var(--tv-tb-divider)",
                                                        color: "var(--tv-tb-text)",
                                                    }}
                                                >
                                                    Add
                                                </button>
                                            )}
                                        </div>
                                    );
                                })}
                            </>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
