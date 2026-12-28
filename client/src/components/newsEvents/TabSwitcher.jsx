// TabSwitcher.jsx — Standardized segmented tab control using theme.css tokens.
import React from "react";

export default function TabSwitcher({ tabs = [], activeTab, onChange }) {
    const activeIndex = Math.max(0, tabs.findIndex((t) => t.key === activeTab));
    const count = Math.max(1, tabs.length);
    const widthPct = 100 / count;

    return (
        <div
            role="tablist"
            aria-label="Market News and Events sections"
            style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
            className="bs-tab-list"
        >
            {/* Animated sliding active pill */}
            <div
                aria-hidden="true"
                style={{
                    width: `calc(${widthPct}% - ${12 / count}px)`,
                    transform: `translateX(${activeIndex * 100}%)`,
                }}
                className="bs-tab-indicator"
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
                        className="bs-tab"
                    >
                        {Icon && (
                            <Icon
                                size={15}
                                className={
                                    isActive
                                        ? "shrink-0 text-brand-text transition-colors"
                                        : "shrink-0 text-fg-subtle transition-colors"
                                }
                            />
                        )}
                        <span className="truncate">{tab.label}</span>
                        {typeof tab.count === "number" && (
                            <span className="bs-tab-badge">{tab.count}</span>
                        )}
                    </button>
                );
            })}
        </div>
    );
}
