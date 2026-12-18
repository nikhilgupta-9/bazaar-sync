// components/BuildupBadge.jsx
//
// Long Buildup / Short Buildup / Short Covering / Long Unwinding — the
// classic 2x2 read of price direction vs OI direction, classified
// server-side (optionChainService.js's classifyBuildup) and passed through
// as row.ce/pe.buildup: "L" | "SC" | "S" | "LU" | null. Re-created
// 2026-11-10 (the original was lost in an earlier cleanup pass) per the
// stockmojo.in visual reference captured in this project's design memory:
// L = solid green, SC = light green, S = pink, LU = amber.
const BUILDUP_STYLES = {
    L: { label: "↗L", className: "bg-emerald-600 text-white", title: "Long Buildup — price up, OI up" },
    SC: { label: "↑SC", className: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300", title: "Short Covering — price up, OI down" },
    S: { label: "↘S", className: "bg-rose-200 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300", title: "Short Buildup — price down, OI up" },
    LU: { label: "↓LU", className: "bg-amber-200 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300", title: "Long Unwinding — price down, OI down" },
};

export default function BuildupBadge({ code }) {
    const style = BUILDUP_STYLES[code];
    if (!style) return <span className="text-fg-subtle">-</span>;
    return (
        <span
            className={`inline-block rounded px-1.5 py-0.5 text-micro font-bold tracking-wide ${style.className}`}
            title={style.title}
        >
            {style.label}
        </span>
    );
}
