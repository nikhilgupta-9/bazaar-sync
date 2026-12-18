// components/landing/BacktestEdgeGrid.jsx — FXReplay-inspired 6-card
// quant & execution capabilities grid, themed via --landing-* tokens.
import {
    FiClock,
    FiSliders,
    FiTrendingUp,
    FiShield,
    FiLayers,
    FiBarChart2,
} from "react-icons/fi";
import { useTilt3D, useRevealOnce } from "./useLandingEffects";

const CAPABILITIES = [
    {
        icon: FiClock,
        tag: "Replay Engine",
        title: "Minute-by-Minute Market Playback",
        desc: "Play, pause, step forward, and adjust playback speed across stored historical trading days — watching option premiums and spot evolve together.",
    },
    {
        icon: FiTrendingUp,
        tag: "Payoff Analytics",
        title: "Expiry & Today MTM Payoff Curves",
        desc: "Visualize exact breakevens, max profit/loss, Probability of Profit (POP), and ±1SD / ±2SD expected price ranges before placing a trade.",
    },
    {
        icon: FiSliders,
        tag: "What-If Engine",
        title: "Black-Scholes Greeks & IV Stress",
        desc: "Inspect net Delta, Gamma, Theta, and Vega across every leg and stress-test Spot shocks, IV spikes, and time decay with live sliders.",
    },
    {
        icon: FiLayers,
        tag: "Risk Rules",
        title: "Stop-Loss, Target & EOD Exits",
        desc: "Simulate strategy behavior with percentage stop-loss, profit targets, and end-of-day or expiry square-off rules backed by minute data.",
    },
    {
        icon: FiShield,
        tag: "Paper Execution",
        title: "₹5,00,000 Virtual Paper Wallet",
        desc: "Validate strategies forward on live Indian and Crypto market streams with long/short margin tracking and zero financial risk.",
    },
    {
        icon: FiBarChart2,
        tag: "Market Breadth",
        title: "Sector Rotation & F&O Scanners",
        desc: "Spot institutional momentum with Relative Rotation Graphs (RRG), Market Map treemaps, 52-week breakouts, and most active F&O strikes.",
    },
];

function EdgeCard({ cap, index, visible }) {
    const tiltProps = useTilt3D(4.5);
    const Icon = cap.icon;
    return (
        <article
            {...tiltProps}
            className={`landing-card tilt-3d-card reveal-3d flex flex-col p-5 sm:p-6 ${
                visible ? "is-visible" : ""
            }`}
            style={{ "--stagger": `${index * 65}ms` }}
        >
            <div className="relative z-10 flex items-center justify-between gap-3">
                <div
                    className="flex h-10 w-10 items-center justify-center rounded-xl"
                    style={{
                        background: "var(--landing-accent-soft)",
                        color: "var(--landing-accent)",
                        border: "1px solid var(--landing-accent-border)",
                    }}
                >
                    <Icon size={18} />
                </div>
                <span
                    className="rounded-full px-2.5 py-0.5 text-micro font-bold uppercase tracking-wider"
                    style={{
                        background: "var(--landing-track)",
                        color: "var(--landing-text-muted)",
                    }}
                >
                    {cap.tag}
                </span>
            </div>
            <h3 className="headline relative z-10 mt-4 text-base sm:text-lg">{cap.title}</h3>
            <p className="relative z-10 mt-2 text-xs leading-relaxed sm:text-sm" style={{ color: "var(--landing-text-muted)" }}>
                {cap.desc}
            </p>
        </article>
    );
}

export default function BacktestEdgeGrid() {
    const [gridRef, visible] = useRevealOnce(0.1);

    return (
        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <div className="mx-auto max-w-3xl text-center">
                <div className="eyebrow">Why Traders Choose Bazaar Sync</div>
                <h2 className="headline mt-2.5 text-2xl sm:text-4xl">
                    <span>Everything You Need to</span>{" "}
                    <span className="headline-muted">Validate Your Edge.</span>
                </h2>
                <p className="mt-3 text-xs leading-relaxed sm:text-sm" style={{ color: "var(--landing-text-muted)" }}>
                    Built to replace fragmented spreadsheets and guesswork with fast, repeatable historical testing and live options modeling.
                </p>
            </div>

            <div ref={gridRef} className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 sm:gap-5">
                {CAPABILITIES.map((cap, idx) => (
                    <EdgeCard key={cap.title} cap={cap} index={idx} visible={visible} />
                ))}
            </div>
        </section>
    );
}
