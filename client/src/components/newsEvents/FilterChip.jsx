// FilterChip.jsx — Pill-shaped filter chip with colored dot + label + count badge.
import React from "react";

export default function FilterChip({
    label,
    count,
    dotColor = "bg-emerald-400",
    active = false,
    onClick,
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-pressed={active}
            className={`group inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all duration-200 cursor-pointer whitespace-nowrap ${
                active
                    ? "border-transparent bg-fg text-surface shadow-sm"
                    : "border-line bg-surface-muted/80 text-fg-muted hover:border-emerald-500/35 hover:bg-surface-hover hover:text-fg"
            }`}
        >
            <span
                className={`h-2 w-2 rounded-full shrink-0 transition-transform duration-200 group-hover:scale-110 ${dotColor} ${
                    active ? "ring-2 ring-surface/40" : ""
                }`}
            />
            <span>{label}</span>
            {typeof count === "number" && (
                <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-mono font-bold tabular-nums leading-none ${
                        active
                            ? "bg-surface/15 text-surface"
                            : "bg-surface-raised text-fg-subtle"
                    }`}
                >
                    {count}
                </span>
            )}
        </button>
    );
}
