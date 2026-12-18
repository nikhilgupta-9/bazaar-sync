import { useCallback, useEffect, useState } from "react";
// components/landing/FeatureCarousel.jsx — responsive horizontal tool
// carousel (Embla) styled with theme-aware tokens and accessible controls.
import useEmblaCarousel from "embla-carousel-react";
import { Link } from "react-router-dom";
import { FiArrowLeft, FiArrowRight } from "react-icons/fi";
import ToolIcon from "../ToolIcon";
import { resolveImageUrl } from "../../services/contentApi";
import { useTilt3D } from "./useLandingEffects";

function CarouselToolCard({ f }) {
    const tiltProps = useTilt3D(3.5);
    return (
        <Link
            {...tiltProps}
            to={f.to}
            className="landing-card tilt-3d-card group flex flex-[0_0_272px] flex-col overflow-hidden sm:flex-[0_0_300px]"
        >
            {f.image ? (
                <div className="relative overflow-hidden border-b" style={{ borderColor: "var(--landing-card-border)" }}>
                    <img
                        src={resolveImageUrl(f.image)}
                        alt=""
                        width={600}
                        height={360}
                        loading="lazy"
                        decoding="async"
                        className="block aspect-[16/10] w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                </div>
            ) : (
                <div
                    className="flex aspect-[16/10] w-full items-center justify-center border-b"
                    style={{
                        background: "var(--landing-track)",
                        borderColor: "var(--landing-card-border)",
                    }}
                >
                    <div className="h-10 w-10">
                        <ToolIcon name={f.icon} />
                    </div>
                </div>
            )}

            <div className="relative z-10 flex flex-1 flex-col p-5">
                <div className="flex items-center gap-2.5">
                    <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                        style={{
                            background: "var(--landing-accent-soft)",
                            color: "var(--landing-accent)",
                        }}
                    >
                        <span className="h-4 w-4">
                            <ToolIcon name={f.icon} />
                        </span>
                    </span>
                    <div className="min-w-0">
                        <div className="truncate text-sm font-bold" style={{ color: "var(--landing-text)" }}>
                            {f.title}
                        </div>
                        {f.badge && (
                            <div className="truncate text-micro font-bold uppercase tracking-wider" style={{ color: "var(--landing-accent)" }}>
                                {f.badge}
                            </div>
                        )}
                    </div>
                </div>

                <p className="mt-3 flex-1 text-xs leading-relaxed" style={{ color: "var(--landing-text-muted)" }}>
                    {f.desc}
                </p>

                <div
                    className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold"
                    style={{ color: "var(--landing-accent)" }}
                >
                    <span>Launch tool</span>
                    <FiArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" />
                </div>
            </div>
        </Link>
    );
}

export default function FeatureCarousel({ features }) {
    const [emblaRef, emblaApi] = useEmblaCarousel({ align: "start", containScroll: "trimSnaps" });
    const [selectedIndex, setSelectedIndex] = useState(0);

    const scrollPrev = useCallback(() => emblaApi?.scrollPrev(), [emblaApi]);
    const scrollNext = useCallback(() => emblaApi?.scrollNext(), [emblaApi]);

    useEffect(() => {
        if (!emblaApi) return;
        const onSelect = () => setSelectedIndex(emblaApi.selectedScrollSnap());
        onSelect();
        emblaApi.on("select", onSelect);
        emblaApi.on("reInit", onSelect);
        return () => {
            emblaApi.off("select", onSelect);
            emblaApi.off("reInit", onSelect);
        };
    }, [emblaApi]);

    return (
        <section className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
                <div>
                    <div className="eyebrow">Explore All Tools</div>
                    <h2 className="headline mt-1.5 text-2xl sm:text-3xl">
                        <span>Jump Straight Into</span>{" "}
                        <span className="headline-muted">Any Workspace.</span>
                    </h2>
                </div>

                <div className="flex items-center gap-3">
                    <span className="text-xs font-bold tabular-nums" style={{ color: "var(--landing-text-muted)" }}>
                        {String(selectedIndex + 1).padStart(2, "0")} / {String(features.length).padStart(2, "0")}
                    </span>
                    <div className="flex gap-2">
                        <button
                            type="button"
                            onClick={scrollPrev}
                            aria-label="Previous tool"
                            className="landing-card flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-sm transition hover:opacity-85"
                            style={{ color: "var(--landing-text)" }}
                        >
                            <FiArrowLeft size={15} />
                        </button>
                        <button
                            type="button"
                            onClick={scrollNext}
                            aria-label="Next tool"
                            className="landing-card flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-sm transition hover:opacity-85"
                            style={{ color: "var(--landing-text)" }}
                        >
                            <FiArrowRight size={15} />
                        </button>
                    </div>
                </div>
            </div>

            <div className="overflow-hidden" ref={emblaRef}>
                <div className="flex gap-4">
                    {features.map((f) => (
                        <CarouselToolCard key={f.to} f={f} />
                    ))}
                </div>
            </div>
        </section>
    );
}
