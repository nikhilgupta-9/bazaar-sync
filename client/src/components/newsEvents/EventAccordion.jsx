// EventAccordion.jsx — Smoothly expanding/collapsing accordion section for each event type.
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
        <section className="rounded-2xl border border-line bg-surface shadow-xs overflow-hidden transition-colors hover:border-line">
            <button
                type="button"
                onClick={onToggle}
                aria-expanded={isOpen}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface-hover/50 cursor-pointer sm:gap-4 sm:px-6 sm:py-5"
            >
                <div className="flex min-w-0 items-center gap-3 sm:gap-4">
                    <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${gradient} shadow-md sm:h-12 sm:w-12`}
                    >
                        {Icon && <Icon size={18} className="sm:w-5 sm:h-5" />}
                    </div>

                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-bold text-fg sm:text-base">{title}</h3>
                            <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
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
                        isOpen ? "rotate-180 text-emerald-500 border-emerald-500/30" : ""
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
                <div className={`overflow-hidden ${isOpen ? "border-t border-line/70" : "invisible"}`}>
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
