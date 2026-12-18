import { useState } from "react";
// components/landing/InteractiveWorkspacePreview.jsx — FXReplay-style
// interactive tabbed platform tour. Replaces the heavy scroll-pinned block
// with instant, responsive tab switching on mobile, tablet, and desktop.
import { Link } from "react-router-dom";
import { FiArrowRight, FiCheckCircle } from "react-icons/fi";
import ToolIcon from "../ToolIcon";
import SectionVisual from "./SectionVisual";

export default function InteractiveWorkspacePreview({ tools }) {
    const [activeIdx, setActiveIdx] = useState(0);
    const activeTool = tools[activeIdx] || tools[0];

    if (!activeTool) return null;

    const showCryptoShortcut = activeTool.to === "/simulator" || activeTool.to === "/strategy-builder";
    const cryptoShortcutTo = activeTool.to === "/simulator" ? "/simulator/crypto" : "/strategy-builder/crypto";

    return (
        <section className="landing-surface-muted py-14 sm:py-20">
            <div className="mx-auto max-w-6xl px-4 sm:px-6">
                <div className="mx-auto max-w-3xl text-center">
                    <div className="eyebrow">Platform Tour</div>
                    <h2 className="headline mt-2.5 text-2xl sm:text-4xl">
                        <span>One Unified Terminal,</span>{" "}
                        <span className="headline-muted">Six Precision Modules.</span>
                    </h2>
                    <p className="mt-3 text-xs leading-relaxed sm:text-sm" style={{ color: "var(--landing-text-muted)" }}>
                        Switch between historical 1-minute backtesting, live options strategy modeling, real-time option chains, and paper execution without leaving your workflow.
                    </p>
                </div>

                {/* Swipeable on mobile, centered wrap on desktop */}
                <div
                    role="tablist"
                    aria-label="Platform tool modules"
                    className="-mx-4 mt-8 flex gap-2 overflow-x-auto px-4 pb-2 scrollbar-none sm:mx-0 sm:flex-wrap sm:justify-center sm:overflow-visible sm:px-0"
                >
                    {tools.map((tool, i) => {
                        const isActive = i === activeIdx;
                        return (
                            <button
                                key={tool.to}
                                role="tab"
                                type="button"
                                aria-selected={isActive}
                                onClick={() => setActiveIdx(i)}
                                className={`walkthrough-tab flex shrink-0 cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-bold whitespace-nowrap ${
                                    isActive ? "active-tab" : ""
                                }`}
                            >
                                <span className="flex h-5 w-5 items-center justify-center rounded-md opacity-90">
                                    <ToolIcon name={tool.icon} />
                                </span>
                                <span>{tool.title}</span>
                            </button>
                        );
                    })}
                </div>

                {/* Active Module Detail Card with 3D Depth & Smooth Tab Swap */}
                <div
                    role="tabpanel"
                    className="landing-card scroll-depth-frame relative mt-6 grid grid-cols-1 items-center gap-6 overflow-hidden p-5 sm:gap-8 sm:p-8 lg:grid-cols-12"
                >
                    <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full blur-[95px]"
                        style={{ background: "var(--landing-glow)" }}
                    />
                    <div key={`detail-${activeTool.to}`} className="tab-panel-swap relative text-left lg:col-span-5">
                        <div className="landing-pill-badge inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-label font-bold uppercase tracking-wider">
                            {activeTool.badge || "Module"}
                        </div>
                        <h3 className="headline mt-3 text-xl sm:text-3xl">{activeTool.title}</h3>
                        <p className="mt-3 text-sm leading-relaxed" style={{ color: "var(--landing-text-muted)" }}>
                            {activeTool.desc}
                        </p>

                        {Array.isArray(activeTool.highlights) && activeTool.highlights.length > 0 && (
                            <ul className="mt-5 space-y-2.5">
                                {activeTool.highlights.map((item) => (
                                    <li key={item} className="flex items-start gap-2.5 text-xs sm:text-sm" style={{ color: "var(--landing-text)" }}>
                                        <FiCheckCircle
                                            size={16}
                                            className="mt-0.5 shrink-0"
                                            style={{ color: "var(--landing-accent)" }}
                                        />
                                        <span>{item}</span>
                                    </li>
                                ))}
                            </ul>
                        )}

                        <div className="mt-6 flex flex-wrap items-center gap-3">
                            <Link
                                to={activeTool.to}
                                className="landing-cta inline-flex min-h-[40px] items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold sm:text-sm"
                            >
                                <span>Open {activeTool.title}</span>
                                <FiArrowRight size={15} />
                            </Link>

                            {showCryptoShortcut && (
                                <Link
                                    to={cryptoShortcutTo}
                                    className="landing-secondary-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold sm:text-sm"
                                >
                                    <span>Crypto Version</span>
                                    <FiArrowRight size={14} />
                                </Link>
                            )}
                        </div>
                    </div>

                    <div key={`visual-${activeTool.to}`} className="tab-panel-swap relative lg:col-span-7">
                        <div
                            className="overflow-hidden rounded-xl p-1.5 sm:p-2 shadow-xl"
                            style={{
                                background: "var(--landing-card-raised)",
                                border: "1px solid var(--landing-accent-border)",
                            }}
                        >
                            <SectionVisual
                                image={activeTool.image}
                                variant={activeIdx}
                                alt={`${activeTool.title} preview on Bazaar Sync`}
                            />
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
}
