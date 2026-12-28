// FilterChip.jsx — Standardized pill filter chip using theme.css tokens.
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
            className="bs-chip group"
        >
            <span
                className={`h-2 w-2 rounded-full shrink-0 transition-transform duration-200 group-hover:scale-110 ${dotColor} ${
                    active ? "ring-2 ring-current/30" : ""
                }`}
            />
            <span>{label}</span>
            {typeof count === "number" && (
                <span className="bs-chip-badge">{count}</span>
            )}
        </button>
    );
}
