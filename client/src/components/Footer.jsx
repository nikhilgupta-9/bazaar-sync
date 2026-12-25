import { useEffect, useState } from "react";
// components/Footer.jsx — Premier International-Standard Financial Market Footer
// Responsive across Mobile, Tablet, and Desktop with a
// product catalog, market analytics links, dynamic admin-managed social links, and clean emerald branding.

import { Link, useLocation } from "react-router-dom";
import {
    FaWhatsapp,
    FaTelegram,
    FaXTwitter,
    FaYoutube,
    FaInstagram,
    FaLinkedinIn,
    FaFacebookF,
    FaDiscord,
    FaGithub,
    FaThreads,
    FaRedditAlien,
    FaGlobe,
} from "react-icons/fa6";
import { FiShield, FiTrendingUp, FiCpu, FiCheckCircle, FiChevronDown } from "react-icons/fi";
import Logo from "./Logo";
import { fetchSocialLinks } from "../services/contentApi";

const PRODUCTS = [
    { to: "/strategy-builder", label: "Strategy Builder", badge: "Live" },
    { to: "/simulator", label: "Option Backtesting Engine", badge: "Tick Replay" },
    { to: "/option-chain", label: "Live Option Chain Matrix", badge: "Realtime" },
    { to: "/paper-trade", label: "Virtual Paper Trading", badge: "₹1L Free Trial" },
    { to: "/historical-chart", label: "Historical Contract Charts", badge: "1-Min" },
    { to: "/expected-move", label: "Expected Premium Move", badge: "IV-Based" },
];

const ALGO_STRATEGIES = [
    { to: "/algo-trading", label: "ORB Ratio Spread Algo", badge: "9:15 OR" },
    { to: "/algo-trading/reverse-fib", label: "Reverse Fib 2nd OTM Algo", badge: "11:00 Fib" },
    { to: "/algo-trading/tuesday-decay", label: "Tuesday 50% Decay Algo", badge: "Tue→Mon" },
];

const EQUITY_ANALYTICS = [
    { to: "/equity-data/sector-rotation", label: "Sector Rotation Tracker" },
    { to: "/equity-data/sector-performance", label: "Sector Performance Matrix" },
    { to: "/equity-data/market-map", label: "Live Market Heatmap" },
    { to: "/equity-data/52-week-high-low", label: "52-Week High / Low Breakouts" },
    { to: "/equity-data/industry-momentum", label: "Industry Momentum Stocks" },
    { to: "/equity-data/most-active", label: "High Activity Options" },
    { to: "/equity-data/candlestick-scanner", label: "Candlestick Scanner" },
    { to: "/equity-data/prev-day-high", label: "Prev Day High (PDH) Scanner" },
    { to: "/equity-data/prev-day-low", label: "Prev Day Low (PDL) Scanner" },
    { to: "/equity-data/profit-hunter", label: "Profit Hunter (Sector)" },
    { to: "/equity-data/future-heatmap", label: "Futures Heatmap" },
];

const COMPANY_LINKS = [
    { to: "/pricing", label: "Pro Membership Plans" },
    { to: "/events", label: "Market Events & Expiry Calendar" },
    { to: "/terms", label: "Terms & Conditions" },
    { to: "/privacy-policy", label: "Privacy Policy" },
    { to: "/login", label: "Trader Login / Sign Up" },
];

const ICON_MAP = {
    x: FaXTwitter,
    twitter: FaXTwitter,
    youtube: FaYoutube,
    telegram: FaTelegram,
    whatsapp: FaWhatsapp,
    linkedin: FaLinkedinIn,
    instagram: FaInstagram,
    facebook: FaFacebookF,
    discord: FaDiscord,
    github: FaGithub,
    threads: FaThreads,
    reddit: FaRedditAlien,
    website: FaGlobe,
    globe: FaGlobe,
};

const DEFAULT_SOCIAL_LINKS = [
    { key: "x", label: "X (Twitter)", href: "https://twitter.com", active: true },
    { key: "youtube", label: "YouTube", href: "https://youtube.com", active: true },
    { key: "telegram", label: "Telegram Community", href: "https://t.me", active: true },
    { key: "whatsapp", label: "WhatsApp Channel", href: "https://whatsapp.com", active: true },
    { key: "linkedin", label: "LinkedIn", href: "https://linkedin.com", active: true },
    { key: "instagram", label: "Instagram", href: "https://instagram.com", active: true },
];

export default function Footer() {
    const location = useLocation();
    const hasMobileBottomNav = location.pathname.startsWith("/paper-trade");
    const [socialLinks, setSocialLinks] = useState(DEFAULT_SOCIAL_LINKS);
    const [copyrightText, setCopyrightText] = useState(null);
    const [algoMenuOpen, setAlgoMenuOpen] = useState(false);

    useEffect(() => {
        let isMounted = true;
        fetchSocialLinks()
            .then((data) => {
                if (!isMounted || !data) return;
                if (Array.isArray(data.links)) {
                    setSocialLinks(data.links);
                } else if (typeof data === "object") {
                    const links = data.links || [];
                    if (Array.isArray(links) && links.length > 0) {
                        setSocialLinks(links);
                    }
                }
                if (data.copyrightText) {
                    setCopyrightText(data.copyrightText);
                }
            })
            .catch(() => {});
        return () => {
            isMounted = false;
        };
    }, []);

    return (
        <footer className="border-t border-line bg-surface text-fg transition-colors">
            {/* Top Value Proposition Highlights Bar */}
            <div className="w-full border-b border-line bg-surface-muted py-4 px-4 sm:px-6 lg:px-10">
                <div className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
                    <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-up border border-emerald-500/25">
                            <FiTrendingUp size={17} />
                        </div>
                        <div className="min-w-0">
                            <div className="text-xs font-bold text-fg leading-snug">Real-Time NSE Stream</div>
                            <div className="text-[11px] text-fg-muted leading-snug">Live ticks &amp; option Greeks</div>
                        </div>
                    </div>

                    <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-up border border-emerald-500/25">
                            <FiCpu size={17} />
                        </div>
                        <div className="min-w-0">
                            <div className="text-xs font-bold text-fg leading-snug">0-Latency Backtesting</div>
                            <div className="text-[11px] text-fg-muted leading-snug">Historical minute replay</div>
                        </div>
                    </div>

                    <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-up border border-emerald-500/25">
                            <FiShield size={17} />
                        </div>
                        <div className="min-w-0">
                            <div className="text-xs font-bold text-fg leading-snug">Risk-Free Paper Trading</div>
                            <div className="text-[11px] text-fg-muted leading-snug">Live forward execution</div>
                        </div>
                    </div>

                    <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-up border border-emerald-500/25">
                            <FiCheckCircle size={17} />
                        </div>
                        <div className="min-w-0">
                            <div className="text-xs font-bold text-fg leading-snug">Indian Market Focus</div>
                            <div className="text-[11px] text-fg-muted leading-snug">NIFTY, BANKNIFTY &amp; 200+ F&amp;O</div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Main Navigation Matrix */}
            <div className={`w-full px-4 pt-8 sm:px-6 lg:px-10 ${hasMobileBottomNav ? "pb-[calc(5rem+env(safe-area-inset-bottom))] xl:pb-5" : "pb-5"}`}>
                <div className="grid grid-cols-2 gap-x-6 gap-y-7 sm:grid-cols-2 lg:grid-cols-5 lg:gap-8">
                    {/* Brand & Mission Column */}
                    <div className="col-span-2 space-y-3">
                        <Logo showTagline />
                        <p className="text-xs leading-relaxed text-fg-muted max-w-sm">
                            Bazaar Sync is India&apos;s premier options analytics, strategy building, and tick-by-tick backtesting platform. Designed for retail and institutional traders to simulate, analyze, and master derivatives markets with precision.
                        </p>

                        <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1 font-semibold text-up">
                                <span>🇮🇳</span> Made with precision in India
                            </span>
                            <span className="rounded-full bg-surface-raised border border-line px-2.5 py-1 font-semibold text-fg-muted">
                                Real-Time Market Feed
                            </span>
                        </div>
                    </div>

                    {/* Column 2: Products */}
                    <div className="col-span-2 sm:col-span-1">
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-fg mb-3">
                            Derivatives Tools
                        </h3>
                        <ul className="space-y-2 text-xs">
                            {PRODUCTS.map((p) => (
                                <li key={p.to}>
                                    <Link
                                        to={p.to}
                                        className="group flex items-center justify-between gap-2 text-fg-muted hover:text-up font-medium transition"
                                    >
                                        <span className="leading-snug">{p.label}</span>
                                        {p.badge && (
                                            <span className="shrink-0 whitespace-nowrap rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-up border border-emerald-500/25 group-hover:bg-emerald-600 group-hover:text-white transition">
                                                {p.badge}
                                            </span>
                                        )}
                                    </Link>
                                </li>
                            ))}
                            <li className="pt-0.5">
                                <button
                                    type="button"
                                    onClick={() => setAlgoMenuOpen((v) => !v)}
                                    aria-expanded={algoMenuOpen}
                                    className="group w-full flex items-center justify-between gap-2 text-fg-muted hover:text-up font-medium transition cursor-pointer"
                                >
                                    <span className="inline-flex items-center gap-1 leading-snug">
                                        Algo Strategy
                                        <FiChevronDown
                                            size={13}
                                            className={`transition-transform ${algoMenuOpen ? "rotate-180 text-up" : "text-fg-subtle"}`}
                                        />
                                    </span>
                                    <span className="shrink-0 whitespace-nowrap rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-up border border-emerald-500/25">
                                        {ALGO_STRATEGIES.length} Algos
                                    </span>
                                </button>
                                {algoMenuOpen && (
                                    <ul className="mt-1.5 ml-2.5 space-y-1.5 border-l border-line pl-2.5">
                                        {ALGO_STRATEGIES.map((a) => (
                                            <li key={a.to}>
                                                <Link
                                                    to={a.to}
                                                    onClick={() => setAlgoMenuOpen(false)}
                                                    className="group flex items-center justify-between gap-2 text-[11px] text-fg-muted hover:text-up font-medium transition"
                                                >
                                                    <span className="leading-snug">{a.label}</span>
                                                    <span className="shrink-0 whitespace-nowrap rounded bg-surface-raised px-1.5 py-0.5 text-[9.5px] font-bold text-fg-muted border border-line group-hover:border-emerald-500/40 group-hover:text-up transition">
                                                        {a.badge}
                                                    </span>
                                                </Link>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </li>
                        </ul>
                    </div>

                    {/* Column 3: Equity Analytics */}
                    <div className="col-span-1">
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-fg mb-3">
                            Market Analytics
                        </h3>
                        <ul className="space-y-2 text-xs">
                            {EQUITY_ANALYTICS.map((item) => (
                                <li key={item.to}>
                                    <Link
                                        to={item.to}
                                        className="text-fg-muted hover:text-up font-medium transition block leading-snug"
                                    >
                                        {item.label}
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </div>

                    {/* Column 4: Platform & Legal */}
                    <div className="col-span-1">
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-fg mb-3">
                            Platform &amp; Legal
                        </h3>
                        <ul className="space-y-2 text-xs">
                            {COMPANY_LINKS.map((item) => (
                                <li key={item.to}>
                                    <Link
                                        to={item.to}
                                        className="text-fg-muted hover:text-up font-medium transition block leading-snug"
                                    >
                                        {item.label}
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </div>
                </div>

                {/* Bottom Bar with Copyright, Creator Credits and Social Connect */}
                <div className="mt-7 flex flex-col items-center justify-between gap-3 border-t border-line pt-4 text-[11px] text-fg-muted sm:flex-row">
                    <div className="flex flex-col sm:flex-row items-center gap-1 sm:gap-2.5 text-center sm:text-left font-medium">
                        <span>
                            {copyrightText || `© ${new Date().getFullYear()} Bazaar Sync Technologies. All rights reserved.`}
                        </span>
                        <span className="hidden sm:inline text-fg-subtle">•</span>
                        <span>
                            Designed &amp; Developed by{" "}
                            <a
                                href="https://nikhilworks.com"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-up hover:underline font-semibold transition-colors"
                            >
                                Nikhil Works
                            </a>
                        </span>
                    </div>

                    {/* Dynamic Social Media Link Icons */}
                    <div className="flex flex-wrap items-center justify-center gap-2">
                        {socialLinks
                            .filter((s) => s.active !== false && s.href && s.href.trim() !== "")
                            .map((s) => {
                                const Icon = ICON_MAP[s.key?.toLowerCase()] || FaGlobe;
                                return (
                                    <a
                                        key={s.key || s.label}
                                        href={s.href}
                                        target="_blank"
                                        rel="noreferrer"
                                        title={s.label}
                                        className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-surface-raised text-fg-muted hover:border-emerald-500/60 hover:bg-emerald-500/10 hover:text-up transition-all"
                                    >
                                        <Icon size={13} />
                                    </a>
                                );
                            })}
                    </div>
                </div>
            </div>
        </footer>
    );
}
