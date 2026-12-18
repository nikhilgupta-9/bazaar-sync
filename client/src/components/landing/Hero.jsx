// components/landing/Hero.jsx — VolumeLens-inspired 3D horizon terminal showcase
// + staggered typographic entrance, adapted strictly to Bazaar Sync's 3-theme tokens
// (Light / Dark / Ocean) and responsive mobile geometry.
import { Link } from "react-router-dom";
import SectionVisual from "./SectionVisual";
import FloatingBadge from "./FloatingBadge";
import { useHeroHorizon3D, useTilt3D, useRevealOnce } from "./useLandingEffects";
import { FiArrowRight, FiPlay, FiActivity, FiCpu, FiGlobe, FiShield, FiSliders, FiZap } from "react-icons/fi";

const MARKET_TAGS = [
    "NIFTY 50",
    "BANKNIFTY",
    "FINNIFTY",
    "SENSEX",
    "210+ F&O Stocks",
    "BTC & ETH Options",
];

const HERO_STATS = [
    {
        value: "1-Min",
        label: "Tick & Candle Replay",
        icon: FiPlay,
    },
    {
        value: "210+ NSE & Global",
        label: "Indian F&O + Crypto Options",
        icon: FiGlobe,
    },
    {
        value: "Live Greeks",
        label: "Delta, Gamma, Theta, Vega & IV",
        icon: FiSliders,
    },
    {
        value: "₹5,00,000",
        label: "Virtual Paper Trading Capital",
        icon: FiShield,
    },
];

function HeroStatCard({ stat, index, visible }) {
    const tiltProps = useTilt3D(4);
    const Icon = stat.icon;
    return (
        <div
            {...tiltProps}
            className={`landing-card tilt-3d-card reveal-3d flex items-center gap-3 p-3.5 text-left sm:p-4 ${
                visible ? "is-visible" : ""
            }`}
            style={{ "--stagger": `${index * 70}ms` }}
        >
            <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{
                    background: "var(--landing-accent-soft)",
                    color: "var(--landing-accent)",
                    border: "1px solid var(--landing-accent-border)",
                }}
            >
                <Icon size={18} />
            </div>
            <div className="min-w-0">
                <div className="truncate text-sm font-extrabold sm:text-base" style={{ color: "var(--landing-text)" }}>
                    {stat.value}
                </div>
                <div className="truncate text-label font-medium sm:text-xs" style={{ color: "var(--landing-text-muted)" }}>
                    {stat.label}
                </div>
            </div>
        </div>
    );
}

export default function Hero({ eyebrow, headline, headlineMuted, subtext, ctaLabel, ctaLink, image }) {
    const heroImage = image || "/images/hero-backtest-terminal.jpg";
    const horizonRef = useHeroHorizon3D();
    const [statsRef, statsVisible] = useRevealOnce(0.1);

    const leadWords = String(headline || "Backtest & Build Strategies").trim().split(/\s+/);
    const accentWords = String(headlineMuted || "on Real Live & Historical Data.").trim().split(/\s+/);

    return (
        <section className="relative overflow-hidden px-4 pt-9 pb-14 sm:px-6 sm:pt-14 sm:pb-20 lg:pt-18">
            {/* Architectural grid + dual animated ambient horizon glows */}
            <div aria-hidden="true" className="hero-grid-bg pointer-events-none absolute inset-0" />
            <div
                aria-hidden="true"
                className="hero-ambient-orb pointer-events-none absolute left-1/2 top-0 h-[420px] w-[min(94vw,820px)] -translate-x-1/2 rounded-full blur-[120px]"
                style={{ background: "radial-gradient(circle, var(--landing-glow) 0%, var(--landing-glow-2) 55%, transparent 100%)" }}
            />
            <div
                aria-hidden="true"
                className="hero-ambient-orb pointer-events-none absolute left-1/2 top-[340px] h-[280px] w-[min(96vw,960px)] -translate-x-1/2 rounded-full blur-[95px]"
                style={{ background: "radial-gradient(closest-side, var(--landing-glow) 0%, transparent 72%)" }}
            />

            <div className="relative mx-auto max-w-6xl text-center">
                {/* Eyebrow Pill */}
                <div
                    className="landing-pill-badge hero-rise inline-flex max-w-full items-center gap-2 rounded-full px-3.5 py-1.5 text-label font-bold uppercase tracking-wider backdrop-blur-md sm:px-4 sm:text-xs"
                    style={{ "--delay": "0ms" }}
                >
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: "var(--landing-accent)" }} />
                    <span className="truncate">{eyebrow || "Indian NSE & Global Crypto Backtesting"}</span>
                </div>

                {/* Staggered Word-by-Word Display Headline */}
                <h1 className="headline hero-display mx-auto mt-5 max-w-4xl">
                    {leadWords.map((word, idx) => (
                        <span key={`lead-${idx}`}>
                            <span
                                className="hero-word"
                                style={{ "--word-delay": `${60 + idx * 55}ms` }}
                            >
                                {word}
                            </span>{" "}
                        </span>
                    ))}
                    <span className="block sm:inline">
                        {accentWords.map((word, idx) => (
                            <span key={`acc-${idx}`}>
                                <span
                                    className="hero-word headline-accent"
                                    style={{ "--word-delay": `${60 + (leadWords.length + idx) * 55}ms` }}
                                >
                                    {word}
                                </span>
                                {idx < accentWords.length - 1 ? " " : ""}
                            </span>
                        ))}
                    </span>
                </h1>

                {/* Concise Subtext */}
                <p
                    className="hero-rise mx-auto mt-4 max-w-2xl text-sm leading-relaxed sm:mt-5 sm:text-base"
                    style={{ color: "var(--landing-text-muted)", "--delay": "300ms" }}
                >
                    {subtext ||
                        "Replay 1-minute option chains, model multi-leg payoff curves with live Black-Scholes Greeks, and forward-test with virtual capital — built for Indian F&O and International Crypto traders."}
                </p>

                {/* Primary & Secondary Action Cluster */}
                <div
                    className="hero-rise mt-6 flex flex-col items-stretch justify-center gap-2.5 sm:mt-7 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3.5"
                    style={{ "--delay": "380ms" }}
                >
                    <Link
                        to={ctaLink || "/simulator"}
                        className="landing-cta inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-bold"
                    >
                        <FiPlay size={15} />
                        <span>{ctaLabel || "Start Backtesting"}</span>
                        <FiArrowRight size={15} />
                    </Link>

                    <Link
                        to="/strategy-builder"
                        className="landing-secondary-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold"
                    >
                        <span>Launch Strategy Builder</span>
                    </Link>

                    <Link
                        to="/simulator/crypto"
                        className="landing-secondary-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold"
                    >
                        <span>Crypto Replay (BTC/ETH)</span>
                        <FiArrowRight size={14} />
                    </Link>
                </div>

                {/* Supported Market Pills */}
                <div
                    className="hero-rise mx-auto mt-5 flex max-w-3xl flex-wrap items-center justify-center gap-2 sm:mt-6"
                    style={{ "--delay": "450ms" }}
                >
                    {MARKET_TAGS.map((tag) => (
                        <span
                            key={tag}
                            className="rounded-lg px-2.5 py-1 text-label font-semibold"
                            style={{
                                background: "var(--landing-card-bg)",
                                border: "1px solid var(--landing-card-border)",
                                color: "var(--landing-text-muted)",
                            }}
                        >
                            {tag}
                        </span>
                    ))}
                </div>

                {/* VolumeLens-Inspired Scroll-Flattening 3D Perspective Terminal Showcase */}
                <div className="mockup-3d-wrapper hero-dawn relative mx-auto mt-9 max-w-5xl sm:mt-12">
                    <div
                        ref={horizonRef}
                        className="mockup-3d-card hero-horizon-mask relative overflow-hidden rounded-2xl p-2 sm:p-3"
                    >
                        {/* Clean Terminal Status Strip */}
                        <div
                            className="mb-2 flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs sm:px-3.5 sm:py-2"
                            style={{
                                background: "var(--landing-card-raised)",
                                border: "1px solid var(--landing-card-border)",
                            }}
                        >
                            <div className="flex items-center gap-2 min-w-0">
                                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: "var(--landing-accent)" }} />
                                <span
                                    className="truncate font-mono tabular-nums text-label font-semibold"
                                    style={{ color: "var(--landing-text)" }}
                                >
                                    Bazaar Sync Terminal
                                </span>
                                <span
                                    className="hidden text-label sm:inline"
                                    style={{ color: "var(--landing-text-muted)" }}
                                >
                                    • 3D Horizon Live &amp; Replay Engine
                                </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <span className="landing-pill-badge rounded-md px-2 py-0.5 text-micro font-bold uppercase tracking-wider">
                                    NSE • BTC • ETH
                                </span>
                                <span
                                    className="hidden items-center gap-1 rounded-md px-2 py-0.5 text-micro font-bold sm:inline-flex"
                                    style={{
                                        background: "var(--landing-track)",
                                        color: "var(--landing-text-muted)",
                                    }}
                                >
                                    1-Min Tick Engine
                                </span>
                            </div>
                        </div>

                        <SectionVisual
                            image={heroImage}
                            variant={0}
                            priority
                            alt="Bazaar Sync multi-asset options backtesting workspace showing candlestick replay toolbar, strike open interest ladder, and payoff metrics"
                        />
                    </div>

                    {/* Floating Animated Callout Pins (desktop only) */}
                    <FloatingBadge
                        icon={<FiActivity size={15} />}
                        label="Live & Historical Sync"
                        sublabel="NSE • BSE • 24/7 Crypto"
                        delayMs={260}
                        className="-left-5 top-20 hidden lg:flex"
                    />
                    <FloatingBadge
                        icon={<FiZap size={15} />}
                        label="AI Order Flow + SMC"
                        sublabel="FVG, Footprint & Delta"
                        delayMs={420}
                        className="-right-5 top-16 hidden lg:flex"
                    />
                    <FloatingBadge
                        icon={<FiCpu size={15} />}
                        label="Real Option Chain Replay"
                        sublabel="SL, Target & EOD Simulation"
                        delayMs={580}
                        className="-right-5 bottom-10 hidden lg:flex"
                    />
                </div>

                {/* Compact 4-Metric Trust Strip with 3D Tilt & Stagger */}
                <div ref={statsRef} className="mx-auto mt-8 grid max-w-5xl grid-cols-2 gap-3 lg:grid-cols-4 sm:gap-4">
                    {HERO_STATS.map((stat, idx) => (
                        <HeroStatCard key={stat.label} stat={stat} index={idx} visible={statsVisible} />
                    ))}
                </div>
            </div>
        </section>
    );
}
