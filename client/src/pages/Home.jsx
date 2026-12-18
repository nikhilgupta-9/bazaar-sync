import { useEffect, useState } from "react";
// pages/Home.jsx — FXReplay-inspired backtesting & strategy-building landing page.
// Uses `.landing-page` scoped tokens in components/landing/theme.css so Light,
// Ocean, and Dark modes switch seamlessly across every section.
// Preserves admin-editable overrides from GET /api/content/home via mergeHomeContent().
import { Link } from "react-router-dom";
import { FiArrowRight, FiCheckCircle, FiPlay, FiAward } from "react-icons/fi";
import "../components/landing/theme.css";
import Hero from "../components/landing/Hero";
import BulkMoneyFlowSection from "../components/landing/BulkMoneyFlowSection";
import SmartMoneyBoardSection from "../components/landing/SmartMoneyBoardSection";
import InteractiveWorkspacePreview from "../components/landing/InteractiveWorkspacePreview";
import DualMarketsSection from "../components/landing/DualMarketsSection";
import BacktestEdgeGrid from "../components/landing/BacktestEdgeGrid";
import FeatureCarousel from "../components/landing/FeatureCarousel";
import { TOOLS } from "../data/tools";
import { HOME_CONTENT_DEFAULTS, mergeHomeContent } from "../data/homeContentDefaults";
import { fetchHomeContent, resolveImageUrl } from "../services/contentApi";
import { useTilt3D, useRevealOnce, usePastScroll } from "../components/landing/useLandingEffects";

const WORKFLOW_STEPS = [
    {
        step: "01",
        title: "Choose Market & Historical Date",
        desc: "Select NIFTY, BANKNIFTY, FINNIFTY, 210+ NSE F&O stocks, or 24/7 BTC/ETH options and pick any stored historical date or live stream.",
    },
    {
        step: "02",
        title: "Construct Multi-Leg Strategies",
        desc: "Pick strikes directly from the option chain or load 11 ready-made presets (Straddle, Iron Condor, Butterfly, Spreads) with live Greeks.",
    },
    {
        step: "03",
        title: "Replay, Stress-Test & Paper Trade",
        desc: "Scrub 1-minute historical bars with SL/Target tracking, run What-If spot/IV simulations, and forward-test risk-free with virtual capital.",
    },
];

function buildToolCards(toolOverrides) {
    return TOOLS.map((t) => {
        const o = toolOverrides[t.to] || {};
        return {
            ...t,
            title: o.title || t.title,
            desc: o.desc || t.desc,
            image: o.image || t.image || null,
            icon: t.icon || "chain",
        };
    });
}

function WorkflowStepCard({ item, index, visible }) {
    const tiltProps = useTilt3D(4);
    return (
        <div
            {...tiltProps}
            className={`landing-card tilt-3d-card reveal-3d p-6 text-left ${visible ? "is-visible" : ""}`}
            style={{ "--stagger": `${index * 95}ms` }}
        >
            <div className="relative z-10 flex items-center justify-between">
                <span
                    className="rounded-lg px-2.5 py-1 font-mono tabular-nums text-xs font-extrabold"
                    style={{
                        background: "var(--landing-accent-soft)",
                        color: "var(--landing-accent)",
                        border: "1px solid var(--landing-accent-border)",
                    }}
                >
                    STEP {item.step}
                </span>
                <FiCheckCircle size={16} style={{ color: "var(--landing-accent)" }} />
            </div>
            <h3 className="headline relative z-10 mt-4 text-lg">{item.title}</h3>
            <p className="relative z-10 mt-2 text-xs leading-relaxed sm:text-sm" style={{ color: "var(--landing-text-muted)" }}>
                {item.desc}
            </p>
        </div>
    );
}

export default function Home() {
    const [content, setContent] = useState(HOME_CONTENT_DEFAULTS);
    const [stepsRef, stepsVisible] = useRevealOnce(0.12);
    const showMobileDock = usePastScroll(520);

    useEffect(() => {
        let cancelled = false;
        fetchHomeContent()
            .then((overrides) => {
                if (!cancelled) setContent(mergeHomeContent(overrides));
            })
            .catch(() => {
                /* keep defaults — graceful fallback when offline or unconfigured */
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const toolCards = buildToolCards(content.tools);

    return (
        <main className="landing-page flex-1">
            {/* 1. FXReplay-inspired Hero + Terminal Showcase + Trust Strip */}
            <Hero {...content.hero} />

            {/* 1b. Live Bulk Money Flow Radar (institutional buying/selling inflow) */}
            <BulkMoneyFlowSection />

            {/* 1c. VolumeLens-Inspired "Every F&O stock. One screen." Smart Money Board */}
            <SmartMoneyBoardSection />

            {/* 2. Interactive Tabbed Workspace Tour (no scroll trap, mobile-first) */}
            <InteractiveWorkspacePreview tools={toolCards} />

            {/* 3. Indian NSE/BSE & International Crypto Markets Showcase */}
            <DualMarketsSection />

            {/* 4. Quant & Execution Edge Bento Grid */}
            <BacktestEdgeGrid />

            {/* 5. 3-Step Trader Workflow */}
            <section className="landing-surface-muted py-14 sm:py-20">
                <div className="mx-auto max-w-6xl px-4 sm:px-6">
                    <div className="mx-auto max-w-3xl text-center">
                        <div className="eyebrow">How It Works</div>
                        <h2 className="headline mt-2.5 text-2xl sm:text-4xl">
                            <span>From Idea to Verified Edge</span>{" "}
                            <span className="headline-muted">in Three Steps.</span>
                        </h2>
                    </div>

                    <div ref={stepsRef} className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3">
                        {WORKFLOW_STEPS.map((item, idx) => (
                            <WorkflowStepCard key={item.step} item={item} index={idx} visible={stepsVisible} />
                        ))}
                    </div>
                </div>
            </section>

            {/* 6. Horizontal Tool Strip Carousel */}
            <div className="py-14 sm:py-20">
                <FeatureCarousel features={toolCards} />
            </div>

            {/* 7. Conversion CTA Banner */}
            <section className="mx-auto max-w-6xl px-4 pb-12 sm:px-6">
                <div
                    className="landing-card scroll-depth-frame relative overflow-hidden p-6 sm:p-10"
                    style={{ borderColor: "var(--landing-accent-border)" }}
                >
                    <div
                        aria-hidden="true"
                        className="hero-ambient-orb pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full blur-[90px]"
                        style={{ background: "var(--landing-glow)" }}
                    />
                    <div className="relative flex flex-col items-start justify-between gap-6 lg:flex-row lg:items-center">
                        <div className="max-w-2xl">
                            <div className="eyebrow">Ready to Test Your Strategy?</div>
                            <h2 className="headline mt-2 text-2xl sm:text-3xl">
                                <span>Start Replaying Indian &amp; Crypto</span>{" "}
                                <span className="headline-muted">Markets Today.</span>
                            </h2>
                            <p className="mt-2.5 text-xs leading-relaxed sm:text-sm" style={{ color: "var(--landing-text-muted)" }}>
                                Jump straight into the 1-minute Option Backtester, build a multi-leg strategy on live chains, or unlock ₹5,00,000 Paper Trading capital with Pro.
                            </p>
                        </div>

                        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap">
                            <Link
                                to="/simulator"
                                className="landing-cta inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-bold"
                            >
                                <FiPlay size={15} />
                                <span>Launch Backtester</span>
                                <FiArrowRight size={15} />
                            </Link>
                            <Link
                                to="/pricing"
                                className="landing-secondary-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold"
                            >
                                <FiAward size={15} />
                                <span>View Pro Plans</span>
                            </Link>
                        </div>
                    </div>
                </div>
            </section>

            {/* 8. Admin-Editable About Bazaar Sync Section */}
            <section className="mx-auto max-w-6xl px-4 pb-24 pt-2 sm:px-6 sm:pb-24">
                <div className="landing-card scroll-depth-frame overflow-hidden p-6 sm:p-8">
                    {content.about.image && (
                        <img
                            src={resolveImageUrl(content.about.image)}
                            alt="About Bazaar Sync"
                            loading="lazy"
                            decoding="async"
                            className="-mx-6 -mt-6 mb-6 aspect-[21/9] w-[calc(100%+3rem)] object-cover sm:-mx-8 sm:-mt-8 sm:w-[calc(100%+4rem)]"
                        />
                    )}
                    <div className="eyebrow">Platform Overview</div>
                    <h2 className="headline mt-1.5 text-xl sm:text-2xl">{content.about.heading}</h2>
                    <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                        {content.about.paragraphs.map((p, i) => (
                            <p
                                key={i}
                                className="text-xs leading-relaxed sm:text-sm"
                                style={{ color: "var(--landing-text-muted)" }}
                            >
                                {p}
                            </p>
                        ))}
                    </div>
                </div>
            </section>

            {/* Mobile Sticky Quick-Launch Dock (appears cleanly once scrolled past Hero) */}
            <div className={`mobile-cta-dock ${showMobileDock ? "is-open" : ""}`}>
                <div
                    className="landing-card flex items-center justify-between gap-2 rounded-2xl p-2 shadow-2xl"
                    style={{ borderColor: "var(--landing-accent-border)" }}
                >
                    <Link
                        to="/simulator"
                        className="landing-cta inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold"
                    >
                        <FiPlay size={13} />
                        <span>Start Backtesting</span>
                        <FiArrowRight size={13} />
                    </Link>
                    <Link
                        to="/strategy-builder"
                        className="landing-secondary-btn inline-flex min-h-[42px] items-center justify-center rounded-xl px-3.5 py-2 text-xs font-semibold"
                    >
                        <span>Builder</span>
                    </Link>
                </div>
            </div>
        </main>
    );
}
