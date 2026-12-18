// components/landing/FloatingBadge.jsx — theme-aware pill badge positioned
// around the hero terminal showcase with scroll reveal and gentle levitation.
import useInView from "./useInView";

export default function FloatingBadge({ icon, label, sublabel, delayMs = 240, className = "" }) {
    const [ref, inView] = useInView({ threshold: 0.1, delayMs: 40 });

    return (
        <div
            ref={ref}
            className={`landing-card float-badge pointer-events-none absolute z-10 flex items-center gap-2.5 rounded-xl px-3.5 py-2 text-xs font-semibold shadow-xl ${
                inView ? "in-view" : ""
            } ${className}`}
            style={{
                "--badge-delay": `${delayMs}ms`,
                background: "var(--landing-card-bg)",
                borderColor: "var(--landing-accent-border)",
            }}
        >
            {icon && (
                <span
                    aria-hidden="true"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-sm"
                    style={{ background: "var(--landing-accent-soft)", color: "var(--landing-accent)" }}
                >
                    {icon}
                </span>
            )}
            <div className="text-left leading-tight">
                <div className="font-bold" style={{ color: "var(--landing-text)" }}>{label}</div>
                {sublabel && (
                    <div className="text-label font-medium" style={{ color: "var(--landing-text-muted)" }}>
                        {sublabel}
                    </div>
                )}
            </div>
        </div>
    );
}
