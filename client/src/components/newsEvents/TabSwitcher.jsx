// TabSwitcher.jsx — Pill-style segmented tab control with smooth sliding indicator.
import React from "react";

export default function TabSwitcher({ tabs = [], activeTab, onChange }) {
    const activeIndex = Math.max(0, tabs.findIndex((t) => t.key === activeTab));
    const widthPct = tabs.length > 0 ? 100 / tabs.length : 100;

    return (
        <div
            role="tablist"
            aria-label="Market News and Events sections"
            className="relative grid w-full sm:max-w-md grid-cols-2 rounded-2xl border border-line bg-surface-muted p-1.5 shadow-sm"
        >
            {/* Animated sliding active pill */}
            <div
                aria-hidden="true"
                style={{
                    width: `calc(${widthPct}% - 6px)`,
                    transform: `translateX(calc(${activeIndex * 100}% + ${activeIndex * 6}px))`,
                }}
                className="pointer-events-none absolute top-1.5 bottom-1.5 left-1.5 rounded-xl border border-emerald-500/35 bg-gradient-to-r from-emerald-500/18 to-cyan-500/12 shadow-sm transition-transform duration-300 ease-out"
            />

            {tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = tab.key === activeTab;
                return (
                    <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => onChange(tab.key)}
                        className={`relative z-10 inline-flex min-w-0 items-center justify-center gap-1.5 sm:gap-2 rounded-xl px-2.5 sm:px-4 py-2.5 text-xs font-bold transition-colors duration-200 cursor-pointer whitespace-nowrap sm:text-sm ${
                            isActive
                                ? "text-emerald-600 dark:text-emerald-300"
                                : "text-fg-muted hover:text-fg"
                        }`}
                    >
                        {Icon && (
                            <Icon
                                size={15}
                                className={
                                    isActive
                                        ? "shrink-0 text-emerald-600 dark:text-emerald-400 transition-colors"
                                        : "shrink-0 text-fg-subtle transition-colors"
                                }
                            />
                        )}
                        <span className="truncate">{tab.label}</span>
                        {typeof tab.count === "number" && (
                            <span
                                className={`rounded-full px-1.5 py-0.5 text-[10px] font-mono tabular-nums transition-colors ${
                                    isActive
                                        ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-200"
                                        : "bg-surface-raised text-fg-subtle"
                                }`}
                            >
                                {tab.count}
                            </span>
                        )}
                    </button>
                );
            })}
        </div>
    );
}
