// components/landing/DualMarketsSection.jsx — highlights dual market coverage
// for both Indian F&O traders (NSE/BSE) and International Crypto traders (BTC/ETH).
import { Link } from "react-router-dom";
import { FiArrowRight, FiCheck, FiGlobe, FiTrendingUp } from "react-icons/fi";
import { useTilt3D, useRevealOnce } from "./useLandingEffects";

const MARKETS = [
    {
        id: "india",
        badge: "India • NSE & BSE F&O",
        icon: FiTrendingUp,
        title: "Indian Options & Equities Terminal",
        desc: "Trade and backtest NIFTY, BANKNIFTY, FINNIFTY, SENSEX, and 210+ F&O equities with authentic Indian lot sizes, expiry calendars, and Bazaar Sync real-time market streaming.",
        image: "/images/indian-nse-workspace.jpg",
        imageAlt: "Indian NSE options Iron Condor payoff curve and Open Interest ladder",
        points: [
            "Real-time Option Chain with PCR, Max Pain & OI Buildup",
            "1-Minute historical tick replay across past expiry cycles",
            "Multi-leg Payoff Matrix, ±1SD/±2SD bands & Black-Scholes Greeks",
            "Equity Scanners: RRG Sector Rotation, Heatmaps & 52W Breakouts",
        ],
        primaryCta: { label: "Indian Backtester", to: "/simulator" },
        secondaryCta: { label: "Indian Strategy Builder", to: "/strategy-builder" },
    },
    {
        id: "global",
        badge: "International • 24/7 Crypto Options",
        icon: FiGlobe,
        title: "Global Crypto Options Replay",
        desc: "Practice and stress-test BTC & ETH options 24/7 powered by Bazaar Sync historical 1-minute tick data, live volatility smiles, and institutional margin calculations.",
        image: "/images/global-crypto-replay.jpg",
        imageAlt: "24/7 Crypto options candlestick chart with replay scrubber, equity curve, and volatility smile",
        points: [
            "24/7 BTC & ETH historical options backtest replay",
            "Live Volatility Smile, IV stress sliders & Greeks analysis",
            "Multi-leg Crypto Strategy Builder with payoff wings & POP",
            "Forward Crypto Paper Trading synced with live option chains",
        ],
        primaryCta: { label: "Crypto Backtester", to: "/simulator/crypto" },
        secondaryCta: { label: "Crypto Strategy Builder", to: "/strategy-builder/crypto" },
    },
];

function MarketCard({ m, index, visible }) {
    const tiltProps = useTilt3D(4.5);
    const Icon = m.icon;
    const isLeft = index === 0;
    return (
        <article
            {...tiltProps}
            className={`landing-card tilt-3d-card dual-card-enter group flex flex-col overflow-hidden ${
                visible ? "is-visible" : ""
            }`}
            style={{
                "--stagger": `${index * 160}ms`,
                "--slide-x": isLeft ? "-36px" : "36px",
                "--slide-rot": isLeft ? "-1.4deg" : "1.4deg",
            }}
        >
            {/* Animated Top Rim Shimmer */}
            <div className="relative h-[2px] w-full overflow-hidden" style={{ background: "var(--landing-card-border)" }}>
                <div
                    className="dual-shimmer-bar absolute inset-y-0 w-1/2 rounded-full"
                    style={{
                        background: "linear-gradient(90deg, transparent, var(--landing-accent), var(--landing-accent-2), transparent)",
                    }}
                />
            </div>

            <div
                className="relative overflow-hidden border-b"
                style={{ borderColor: "var(--landing-card-border)" }}
            >
                <img
                    src={m.image}
                    alt={m.imageAlt}
                    width={1280}
                    height={720}
                    loading="lazy"
                    decoding="async"
                    className="block aspect-video w-full object-cover transition-transform duration-700 group-hover:scale-[1.05]"
                />
                {/* Soft Dark Gradient & Animated Live Market Wave Overlay */}
                <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-16"
                    style={{ background: "linear-gradient(to top, rgba(7, 14, 23, 0.78), transparent)" }}
                />
                <svg
                    aria-hidden="true"
                    viewBox="0 0 240 40"
                    className="pointer-events-none absolute bottom-2 right-3 h-8 w-36 opacity-85"
                >
                    <path
                        d={
                            isLeft
                                ? "M0,30 Q30,26 55,18 T115,22 T175,10 T240,6"
                                : "M0,26 Q35,10 70,22 T140,14 T195,20 T240,8"
                        }
                        fill="none"
                        stroke="#34d399"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        className="dual-spark-line"
                    />
                </svg>

                <div className="absolute left-3 top-3">
                    <span
                        className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-label font-bold uppercase tracking-wider backdrop-blur-md shadow-md"
                        style={{
                            background: "rgba(7, 14, 23, 0.84)",
                            color: "#34d399",
                            border: "1px solid rgba(52, 211, 153, 0.36)",
                        }}
                    >
                        <Icon size={12} />
                        <span>{m.badge}</span>
                    </span>
                </div>

                {/* Live Floating Telemetry Pill */}
                <div className="absolute bottom-2.5 left-3 flex items-center gap-1.5 rounded-full px-2.5 py-1 text-micro font-mono tabular-nums font-bold backdrop-blur-md"
                    style={{
                        background: "rgba(7, 14, 23, 0.82)",
                        color: "#e2e8f0",
                        border: "1px solid rgba(52, 211, 153, 0.3)",
                    }}
                >
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                    <span>{isLeft ? "IST • Live F&O Replay" : "24×7 Global Stream"}</span>
                </div>
            </div>

            <div className="relative z-10 flex flex-1 flex-col p-5 sm:p-7">
                <h3 className="headline text-lg sm:text-2xl">{m.title}</h3>
                <p className="mt-2.5 text-xs leading-relaxed sm:text-sm" style={{ color: "var(--landing-text-muted)" }}>
                    {m.desc}
                </p>

                <ul className="mt-5 space-y-2.5 text-xs sm:text-sm">
                    {m.points.map((pt, ptIdx) => (
                        <li
                            key={pt}
                            className="dual-check-item flex items-start gap-2.5"
                            style={{
                                color: "var(--landing-text)",
                                "--item-delay": `${260 + index * 140 + ptIdx * 80}ms`,
                            }}
                        >
                            <span
                                className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
                                style={{
                                    background: "var(--landing-accent-soft)",
                                    color: "var(--landing-accent)",
                                }}
                            >
                                <FiCheck size={11} />
                            </span>
                            <span>{pt}</span>
                        </li>
                    ))}
                </ul>

                <div className="mt-6 flex flex-wrap gap-3 pt-2">
                    <Link
                        to={m.primaryCta.to}
                        className="landing-cta inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold sm:text-sm"
                    >
                        <span>{m.primaryCta.label}</span>
                        <FiArrowRight size={14} />
                    </Link>
                    <Link
                        to={m.secondaryCta.to}
                        className="landing-secondary-btn inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold sm:text-sm"
                    >
                        <span>{m.secondaryCta.label}</span>
                    </Link>
                </div>
            </div>
        </article>
    );
}

export default function DualMarketsSection() {
    const [gridRef, visible] = useRevealOnce(0.12);

    return (
        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <div className="mx-auto max-w-3xl text-center">
                <div className="eyebrow">Multi-Market Coverage</div>
                <h2 className="headline mt-2.5 text-2xl sm:text-4xl">
                    <span>Built for Indian</span>{" "}
                    <span className="headline-muted">&amp; International Traders.</span>
                </h2>
                <p className="mt-3 text-xs leading-relaxed sm:text-sm" style={{ color: "var(--landing-text-muted)" }}>
                    Whether you trade weekly NIFTY expiries during IST market hours or 24/7 Bitcoin options globally, backtest and build on the exact same high-speed workspace.
                </p>
            </div>

            <div ref={gridRef} className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-2">
                {MARKETS.map((m, idx) => (
                    <MarketCard key={m.id} m={m} index={idx} visible={visible} />
                ))}
            </div>
        </section>
    );
}
