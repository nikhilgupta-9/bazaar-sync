// EventAccordion.jsx — Standardized collapsible section using theme.css tokens.
import React from "react";
import { FiChevronDown } from "react-icons/fi";
import DataTable from "./DataTable";

export default function EventAccordion({
    icon: Icon,
    gradient = "from-emerald-500 to-cyan-500 text-white",
    title,
    subtitle,
    count = 0,
    isOpen,
    onToggle,
    columns,
    rows,
    defaultSortKey,
    defaultSortDir,
}) {
    return (
        <section className="bs-card overflow-hidden transition-colors">
            <button
                type="button"
                onClick={onToggle}
                aria-expanded={isOpen}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface-hover/50 cursor-pointer sm:gap-4 sm:px-6 sm:py-5"
            >
                <div className="flex min-w-0 items-center gap-3 sm:gap-4">
                    <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${gradient} shadow-md sm:h-11 sm:w-11`}
                    >
                        {Icon && <Icon size={18} className="sm:w-5 sm:h-5" />}
                    </div>

                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <h3 className="bs-card-title">{title}</h3>
                            <span className="inline-flex items-center rounded-full border border-brand-border bg-brand-soft px-2.5 py-0.5 text-label font-mono font-bold tabular-nums text-brand-text">
                                {count}
                            </span>
                        </div>
                        {subtitle && (
                            <p className="mt-0.5 text-xs text-fg-muted line-clamp-2 sm:line-clamp-1">{subtitle}</p>
                        )}
                    </div>
                </div>

                <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface-muted text-fg-muted transition-transform duration-300 ease-out ${
                        isOpen ? "rotate-180 border-brand-border text-brand-text" : ""
                    }`}
                >
                    <FiChevronDown size={16} />
                </span>
            </button>

            {/* Smooth CSS Grid height animation — table completely hidden when collapsed */}
            <div
                aria-hidden={!isOpen}
                className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${
                    isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0 pointer-events-none"
                }`}
            >
                <div className={`overflow-hidden ${isOpen ? "border-t border-line-subtle" : "invisible"}`}>
                    <DataTable
                        columns={columns}
                        rows={rows}
                        defaultSortKey={defaultSortKey}
                        defaultSortDir={defaultSortDir}
                    />
                </div>
            </div>
        </section>
    );
}
