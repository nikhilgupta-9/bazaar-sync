// components/landing/useLandingEffects.js — lightweight, GPU-composited 3D scroll
// & pointer-tilt helpers for the landing page. Updates CSS custom properties
// directly via DOM refs to avoid React re-renders during scroll/mousemove.
import { useEffect, useRef, useState } from "react";

const prefersMotion = () =>
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: no-preference)").matches;

const isFinePointer = () =>
    typeof window !== "undefined" &&
    window.matchMedia("(hover: hover) and (pointer: fine)").matches;

/**
 * Drives the Hero 3D terminal perspective flattening (`--hero-tilt` & `--hero-scale`)
 * as the visitor scrolls past the hero, inspired by VolumeLens's 3D horizon effect.
 */
export function useHeroHorizon3D() {
    const ref = useRef(null);

    useEffect(() => {
        const el = ref.current;
        if (!el || !prefersMotion()) return;

        let rafId = 0;
        const update = () => {
            rafId = 0;
            const mobile = window.innerWidth < 768;
            const maxTilt = mobile ? 14 : 26;
            const progress = Math.max(0, Math.min(1, window.scrollY / 460));
            const tilt = maxTilt * (1 - progress);
            const scale = (mobile ? 0.96 : 0.94) + (mobile ? 0.04 : 0.06) * progress;
            el.style.setProperty("--hero-tilt", `${tilt.toFixed(2)}deg`);
            el.style.setProperty("--hero-scale", scale.toFixed(4));
        };

        const onScroll = () => {
            if (!rafId) rafId = requestAnimationFrame(update);
        };

        update();
        window.addEventListener("scroll", onScroll, { passive: true });
        window.addEventListener("resize", onScroll, { passive: true });
        return () => {
            window.removeEventListener("scroll", onScroll);
            window.removeEventListener("resize", onScroll);
            if (rafId) cancelAnimationFrame(rafId);
        };
    }, []);

    return ref;
}

/**
 * Subtle interactive 3D card tilt + specular light glint following the cursor
 * on desktop hover devices. Uses e.currentTarget so no extra ref is needed.
 */
export function useTilt3D(maxDeg = 4.5) {
    const onPointerMove = (e) => {
        const el = e.currentTarget;
        if (!el || !prefersMotion() || !isFinePointer()) return;
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        const rx = (0.5 - py) * 2 * maxDeg;
        const ry = (px - 0.5) * 2 * maxDeg;
        el.style.setProperty("--rx", `${rx.toFixed(2)}deg`);
        el.style.setProperty("--ry", `${ry.toFixed(2)}deg`);
        el.style.setProperty("--glare-x", `${(px * 100).toFixed(1)}%`);
        el.style.setProperty("--glare-y", `${(py * 100).toFixed(1)}%`);
    };

    const onPointerLeave = (e) => {
        const el = e.currentTarget;
        if (!el) return;
        el.style.setProperty("--rx", "0deg");
        el.style.setProperty("--ry", "0deg");
    };

    return { onPointerMove, onPointerLeave };
}

/**
 * Tracks when a container enters the viewport once for staggered scroll reveals.
 */
export function useRevealOnce(threshold = 0.14) {
    const ref = useRef(null);
    const [visible, setVisible] = useState(() => !prefersMotion());

    useEffect(() => {
        if (visible || !prefersMotion()) return;
        const el = ref.current;
        if (!el || typeof IntersectionObserver === "undefined") {
            setVisible(true);
            return;
        }
        const obs = new IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setVisible(true);
                    obs.disconnect();
                }
            },
            { threshold, rootMargin: "0px 0px -40px 0px" }
        );
        obs.observe(el);
        return () => obs.disconnect();
    }, [visible, threshold]);

    return [ref, visible];
}

/**
 * Returns true once the visitor scrolls past the given Y threshold (mobile CTA dock).
 */
export function usePastScroll(thresholdY = 460) {
    const [past, setPast] = useState(false);

    useEffect(() => {
        let rafId = 0;
        const check = () => {
            rafId = 0;
            const next = window.scrollY > thresholdY;
            setPast((prev) => (prev === next ? prev : next));
        };
        const onScroll = () => {
            if (!rafId) rafId = requestAnimationFrame(check);
        };
        check();
        window.addEventListener("scroll", onScroll, { passive: true });
        return () => {
            window.removeEventListener("scroll", onScroll);
            if (rafId) cancelAnimationFrame(rafId);
        };
    }, [thresholdY]);

    return past;
}

/**
 * Scroll-driven scale/opacity + proximity trigger matching VolumeLens's #board
 * (`.lp-show` / `.near`) effect without React churn during scroll frames.
 */
export function useScrollBoardScale() {
    const ref = useRef(null);
    const [isNear, setIsNear] = useState(() => !prefersMotion());

    useEffect(() => {
        const el = ref.current;
        if (!el || !prefersMotion()) {
            setIsNear(true);
            return;
        }

        let rafId = 0;
        const update = () => {
            rafId = 0;
            const rect = el.getBoundingClientRect();
            const vh = window.innerHeight || 800;
            // Progress 0 (just below viewport) -> 1 (top third / centered)
            const raw = (vh - rect.top) / (vh * 0.72);
            const progress = Math.max(0, Math.min(1, raw));
            const sc = 0.90 + 0.10 * progress;
            const op = 0.42 + 0.58 * progress;
            el.style.setProperty("--board-sc", sc.toFixed(3));
            el.style.setProperty("--board-op", op.toFixed(3));
            if (progress >= 0.72) {
                setIsNear(true);
            }
        };

        const onScroll = () => {
            if (!rafId) rafId = requestAnimationFrame(update);
        };

        update();
        window.addEventListener("scroll", onScroll, { passive: true });
        window.addEventListener("resize", onScroll, { passive: true });
        return () => {
            window.removeEventListener("scroll", onScroll);
            window.removeEventListener("resize", onScroll);
            if (rafId) cancelAnimationFrame(rafId);
        };
    }, []);

    return [ref, isNear];
}
