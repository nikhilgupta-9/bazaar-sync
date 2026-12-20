import { useEffect, useState } from "react";
// components/Footer.jsx — Premier International-Standard Financial Market Footer
// Responsive across Mobile, Tablet, and Desktop with a
// product catalog, market analytics links, dynamic admin-managed social links, and clean emerald branding.

import { Link } from "react-router-dom";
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
import { FiShield, FiTrendingUp, FiCpu, FiCheckCircle } from "react-icons/fi";
import Logo from "./Logo";
import { fetchSocialLinks } from "../services/contentApi";

const PRODUCTS = [
    { to: "/strategy-builder", label: "Strategy Builder", badge: "Live" },
    { to: "/simulator", label: "Option Backtesting Engine", badge: "Tick Replay" },
    { to: "/option-chain", label: "Live Option Chain Matrix", badge: "Realtime" },
    { to: "/paper-trade", label: "Virtual Paper Trading", badge: "₹50k Virtual" },
    { to: "/historical-chart", label: "Historical Contract Charts", badge: "1-Min" },
    { to: "/expected-move", label: "Expected Premium Move", badge: "IV-Based" },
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
    const [socialLinks, setSocialLinks] = useState(DEFAULT_SOCIAL_LINKS);
    const [copyrightText, setCopyrightText] = useState(null);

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
        <footer className="border-t border-gray-300 bg-white text-gray-800 dark:border-gray-700 dark:bg-[#070c14] dark:text-gray-100 transition-colors">
            {/* Top Value Proposition Highlights Bar */}
            <div className="w-full border-b border-gray-300 bg-gray-50 py-6 px-4 sm:px-8 lg:px-12 dark:border-gray-700/80 dark:bg-[#0c1422]">
                <div className="w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
                    <div className="flex items-center gap-3.5">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200 dark:bg-emerald-950/50 dark:border-emerald-700/50 dark:text-emerald-400 shadow-xs">
                            <FiTrendingUp size={22} />
                        </div>
                        <div>
                            <div className="text-sm sm:text-base font-bold text-gray-950 dark:text-white">Real-Time NSE Stream</div>
                            <div className="text-sm sm:text-base font-medium text-gray-700 dark:text-gray-100">Live ticks &amp; option Greeks</div>
                        </div>
                    </div>

                    <div className="flex items-center gap-3.5">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200 dark:bg-emerald-950/50 dark:border-emerald-700/50 dark:text-emerald-400 shadow-xs">
                            <FiCpu size={22} />
                        </div>
                        <div>
                            <div className="text-sm sm:text-base font-bold text-gray-950 dark:text-white">0-Latency Backtesting</div>
                            <div className="text-sm sm:text-base font-medium text-gray-700 dark:text-gray-100">Historical minute replay</div>
                        </div>
                    </div>

                    <div className="flex items-center gap-3.5">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200 dark:bg-emerald-950/50 dark:border-emerald-700/50 dark:text-emerald-400 shadow-xs">
                            <FiShield size={22} />
                        </div>
                        <div>
                            <div className="text-sm sm:text-base font-bold text-gray-950 dark:text-white">Risk-Free Paper Trading</div>
                            <div className="text-sm sm:text-base font-medium text-gray-700 dark:text-gray-100">Live forward execution</div>
                        </div>
                    </div>

                    <div className="flex items-center gap-3.5">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200 dark:bg-emerald-950/50 dark:border-emerald-700/50 dark:text-emerald-400 shadow-xs">
                            <FiCheckCircle size={22} />
                        </div>
                        <div>
                            <div className="text-sm sm:text-base font-bold text-gray-950 dark:text-white">Indian Market Focus</div>
                            <div className="text-sm sm:text-base font-medium text-gray-700 dark:text-gray-100">NIFTY, BANKNIFTY &amp; 200+ F&amp;O</div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Main Navigation Matrix */}
            <div className="w-full px-4 pt-12 pb-5 sm:px-8 lg:px-12">
                <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-5">
                    {/* Brand & Mission Column */}
                    <div className="lg:col-span-2 space-y-4">
                        <Logo showTagline />
                        <p className="text-sm sm:text-base leading-relaxed text-gray-800 dark:text-gray-100 max-w-md font-normal">
                            Bazaar Sync is India&apos;s premier options analytics, strategy building, and tick-by-tick backtesting platform. Designed for retail and institutional traders to simulate, analyze, and master derivatives markets with precision.
                        </p>

                        <div className="pt-2 flex flex-wrap items-center gap-2.5 text-xs sm:text-sm">
                            <span className="flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3.5 py-1.5 font-bold text-emerald-800 dark:bg-emerald-950/50 dark:border-emerald-700/50 dark:text-emerald-300 shadow-xs">
                                <span>🇮🇳</span> Made with precision in India
                            </span>
                            <span className="rounded-full bg-gray-100 border border-gray-200 dark:border-gray-700 dark:bg-gray-800/90 px-3.5 py-1.5 text-xs font-bold text-gray-700 dark:text-gray-200 shadow-xs">
                                Real-Time Market Feed
                            </span>
                        </div>
                    </div>

                    {/* Column 2: Products */}
                    <div>
                        <h3 className="text-sm font-bold uppercase tracking-wider text-gray-900 dark:text-white mb-4">
                            Derivatives Tools
                        </h3>
                        <ul className="space-y-3 text-sm sm:text-base">
                            {PRODUCTS.map((p) => (
                                <li key={p.to}>
                                    <Link
                                        to={p.to}
                                        className="group flex items-center justify-between text-gray-800 hover:text-emerald-600 dark:text-gray-100 dark:hover:text-emerald-400 font-medium transition"
                                    >
                                        <span>{p.label}</span>
                                        {p.badge && (
                                            <span className="ml-2 shrink-0 whitespace-nowrap rounded-md bg-emerald-50 px-2 py-0.5 text-[0.7rem] font-bold text-emerald-700 border border-emerald-300 dark:bg-emerald-950/90 dark:border-emerald-600/60 dark:text-emerald-300 group-hover:bg-emerald-600 group-hover:text-white transition">
                                                {p.badge}
                                            </span>
                                        )}
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </div>

                    {/* Column 3: Equity Analytics */}
                    <div>
                        <h3 className="text-sm font-bold uppercase tracking-wider text-gray-900 dark:text-white mb-4">
                            Market Analytics
                        </h3>
                        <ul className="space-y-3 text-sm sm:text-base">
                            {EQUITY_ANALYTICS.map((item) => (
                                <li key={item.to}>
                                    <Link
                                        to={item.to}
                                        className="text-gray-800 hover:text-emerald-600 dark:text-gray-100 dark:hover:text-emerald-400 font-medium transition block"
                                    >
                                        {item.label}
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </div>

                    {/* Column 4: Platform & Legal */}
                    <div>
                        <h3 className="text-sm font-bold uppercase tracking-wider text-gray-900 dark:text-white mb-4">
                            Platform &amp; Legal
                        </h3>
                        <ul className="space-y-3 text-sm sm:text-base">
                            {COMPANY_LINKS.map((item) => (
                                <li key={item.to}>
                                    <Link
                                        to={item.to}
                                        className="text-gray-800 hover:text-emerald-600 dark:text-gray-100 dark:hover:text-emerald-400 font-medium transition block"
                                    >
                                        {item.label}
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </div>
                </div>

                {/* Bottom Bar with Copyright, Creator Credits and Social Connect */}
                <div className="mt-8 flex flex-col items-center justify-between gap-3 border-t border-gray-300 pt-5 text-sm sm:text-base text-gray-800 dark:border-gray-700 dark:text-gray-100 sm:flex-row">
                    <div className="flex flex-col sm:flex-row items-center gap-2 sm:gap-3 text-center sm:text-left font-medium">
                        <span className="text-gray-800 dark:text-gray-100">
                            {copyrightText || `© ${new Date().getFullYear()} Bazaar Sync Technologies. All rights reserved.`}
                        </span>
                        <span className="hidden sm:inline text-gray-400 dark:text-gray-500">•</span>
                        <span className="text-gray-800 dark:text-gray-100">
                            Designed &amp; Developed by{" "}
                            <a
                                href="https://nikhilworks.com"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 dark:hover:text-emerald-300 font-semibold transition-colors"
                            >
                                Nikhil Works
                            </a>
                        </span>
                    </div>

                    {/* Dynamic Social Media Link Icons */}
                    <div className="flex items-center gap-3">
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
                                        className="flex h-9 w-9 items-center justify-center rounded-full border border-gray-300 bg-gray-50 text-gray-700 hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:border-emerald-400 dark:hover:bg-emerald-950/60 dark:hover:text-emerald-300 transition-all shadow-xs"
                                    >
                                        <Icon size={15} />
                                    </a>
                                );
                            })}
                    </div>
                </div>
            </div>
        </footer>
    );
}
