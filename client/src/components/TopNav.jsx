import React, { useState, useEffect, useRef } from "react";
import { NavLink, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import {
    FiSun,
    FiMoon,
    FiDroplet,
    FiMenu,
    FiX,
    FiChevronDown,
    FiClock,
    FiCpu,
    FiRefreshCw,
    FiPieChart,
    FiTrendingUp,
    FiTrendingDown,
    FiGrid,
    FiZap,
    FiActivity,
    FiAward,
    FiBarChart2,
    FiCalendar,
    FiTarget,
} from "react-icons/fi";
import Logo from "./Logo";
import NotificationBell from "./NotificationBell";
import MarketTickerBar from "./MarketTickerBar";
import MarketSwitcher, { isCryptoRoute } from "./MarketSwitcher";

// Cycles Light -> Ocean -> Dark -> Light on each click (single-button UX,
// same as before — not a 3-way picker). Icon + tooltip always name the
// theme you'll land on next, not the one you're currently in.
const THEME_NEXT_LABEL = { light: "ocean", ocean: "dark", dark: "light" };

function ThemeToggle() {
    const { theme, toggleTheme } = useTheme();
    const nextLabel = THEME_NEXT_LABEL[theme] || "light";
    return (
        <button
            type="button"
            onClick={toggleTheme}
            className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200 transition cursor-pointer"
            aria-label={`Switch to ${nextLabel} theme`}
            title={`Switch to ${nextLabel} theme`}
        >
            {theme === "light" && <FiMoon size={18} />}
            {theme === "ocean" && <FiDroplet size={18} className="text-teal-400" />}
            {theme === "dark" && <FiSun size={18} className="text-amber-400" />}
        </button>
    );
}

const STRATEGY_BUILDER_LINKS = [
    { to: "/strategy-builder", label: "Indian Strategy Builder", end: true },
    { to: "/strategy-builder/crypto", label: "Crypto Strategy Builder" },
];

const SIMULATOR_LINKS = [
    {
        to: "/simulator",
        label: "Indian Options Backtest",
        desc: "1-Min Tick Replay • Multi-leg MTM & Greeks",
        badge: "TICK REPLAY",
        badgeColor: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20",
        icon: FiClock,
        end: true,
    },
    {
        to: "/simulator/crypto",
        label: "Crypto Options Backtest",
        desc: "1-Min Historical Crypto Options Replay",
        badge: "CRYPTO REPLAY",
        badgeColor: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20",
        icon: FiCpu,
    },
];

const isHistoricalOptionChain = (loc) =>
    loc.pathname.startsWith("/option-chain") && new URLSearchParams(loc.search).get("mode") === "historical";

const isLiveOptionChain = (loc) =>
    loc.pathname.startsWith("/option-chain") && new URLSearchParams(loc.search).get("mode") !== "historical";

const OPTION_RADAR_LINKS = [
    {
        to: "/option-chain/nifty?mode=historical",
        label: "Option Chain",
        desc: "Past trading days snapshot, OI buildup & Greeks",
        badge: "Historical",
        badgeColor: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20",
        icon: FiBarChart2,
        isActiveMatch: isHistoricalOptionChain,
    },
    {
        to: "/buyers-sellers/nifty",
        label: "Buyers vs Sellers",
        desc: "Call/Put writing battle & intraday OI flow",
        badge: "FLOW",
        badgeColor: "bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20",
        icon: FiActivity,
    },
    {
        to: "/expected-move",
        label: "EPM (Expected Move)",
        desc: "Implied straddle range & expected price band",
        badge: "EPM",
        badgeColor: "bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-500/20",
        icon: FiTarget,
    },
    {
        to: "/footprint-console",
        label: "Options Footprint",
        desc: "Option & Cash Bid×Ask footprint & delta",
        badge: "ORDER FLOW",
        badgeColor: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20",
        icon: FiGrid,
    },
    {
        to: "/straddle-chart/nifty",
        label: "Straddle Chart",
        desc: "Multi-strike straddle chart with OI & footprint",
        badge: "STRADDLE",
        badgeColor: "bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border-cyan-500/20",
        icon: FiTrendingUp,
    },
];

const NEWS_EVENTS_LINKS = [
    {
        to: "/news",
        label: "Market News",
        desc: "Live Indian market headlines & alerts",
        badge: "LIVE",
        badgeColor: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20",
        icon: FiZap,
    },
    {
        to: "/event-calendar",
        label: "Event Calendar",
        desc: "Results, dividends, splits, bonus & buybacks",
        badge: "EVENTS",
        badgeColor: "bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20",
        icon: FiCalendar,
    },
    {
        to: "/fii-dii",
        label: "FII DII Activity",
        desc: "Daily institutional cash & F&O flows",
        badge: "FLOWS",
        badgeColor: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20",
        icon: FiTrendingUp,
    },
];

const EQUITY_DATA_LINKS = [
    {
        to: "/equity-data/sector-rotation",
        label: "Sector Rotation",
        desc: "Relative Rotation Graphs (RRG) across sectors",
        badge: "RRG",
        badgeColor: "bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20",
        icon: FiRefreshCw,
    },
    {
        to: "/equity-data/sector-performance",
        label: "Sector Performance",
        desc: "Heatmap & sector relative strength performance",
        badge: "HEATMAP",
        badgeColor: "bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-500/20",
        icon: FiPieChart,
    },
    {
        to: "/equity-data/52-week-high-low",
        label: "52 Week High / Low",
        desc: "Institutional breakout scans & 52-week levels",
        badge: "BREAKOUT",
        badgeColor: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20",
        icon: FiTrendingUp,
    },
    {
        to: "/equity-data/industry-momentum",
        label: "Industry Momentum Stocks",
        desc: "Leading momentum stocks grouped by industry",
        badge: "MOMENTUM",
        badgeColor: "bg-orange-500/10 text-orange-700 dark:text-orange-400 border-orange-500/20",
        icon: FiZap,
    },
    {
        to: "/equity-data/most-active",
        label: "High Activity Options",
        desc: "Most active strikes by volume & open interest",
        badge: "ACTIVE OI",
        badgeColor: "bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/20",
        icon: FiActivity,
    },
    {
        to: "/equity-data/money-flow",
        label: "Bulk Money Flow",
        desc: "Institutional buying/selling rupee flow & volume spikes",
        badge: "MONEY FLOW",
        badgeColor: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20",
        icon: FiTrendingUp,
    },
    {
        to: "/equity-data/candlestick-scanner",
        label: "Candlestick Scanner",
        desc: "12 candlestick patterns across Nifty 500 stocks",
        badge: "500 STOCKS",
        badgeColor: "bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-500/20",
        icon: FiBarChart2,
    },
    {
        to: "/equity-data/prev-day-high",
        label: "Prev Day High (PDH)",
        desc: "Symbols trading near or above yesterday's high — Indian & Crypto",
        badge: "PDH",
        badgeColor: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20",
        icon: FiTrendingUp,
    },
    {
        to: "/equity-data/prev-day-low",
        label: "Prev Day Low (PDL)",
        desc: "Symbols trading near or below yesterday's low — Indian & Crypto",
        badge: "PDL",
        badgeColor: "bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/20",
        icon: FiTrendingDown,
    },
    {
        to: "/equity-data/profit-hunter",
        label: "Profit Hunter (Sector)",
        desc: "All 25 Sector Performance indices on PDH / PDL, Week & Month levels",
        badge: "25 Sectors",
        badgeColor: "bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20",
        icon: FiTarget,
    },
    {
        to: "/equity-data/future-heatmap",
        label: "Futures Heatmap",
        desc: "F&O stock futures buildup & unwinding map (EOD OI)",
        badge: "FUT",
        badgeColor: "bg-violet-500/10 text-violet-700 dark:text-violet-400 border-violet-500/20",
        icon: FiGrid,
    },
];

const links = [
    { dropdown: "strategy-builder", label: "Strategy Builder" },
    { dropdown: "simulator", label: "Option Backtesting" },
    { to: "/option-chain/nifty", label: "Option Chain", isActiveMatch: isLiveOptionChain },
    { dropdown: "option-radar", label: "Option Radar" },
    { to: "/paper-trade", label: "Paper Trade" },
    { to: "/historical-chart", label: "AI Chart" },
];

// Professional dropdown with smooth hover intent, hitbox bridge, and fintech styling
function NavDropdown({ label, basePath, basePaths, isActiveMatch, items, widthClass = "w-80", isCrypto = false }) {
    const [open, setOpen] = useState(false);
    const location = useLocation();
    const paths = Array.isArray(basePaths) && basePaths.length ? basePaths : basePath ? [basePath] : [];
    const isActive = isActiveMatch
        ? isActiveMatch(location)
        : paths.some((p) => location.pathname.startsWith(p));
    const timeoutRef = useRef(null);

    const handleMouseEnter = () => {
        if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
            timeoutRef.current = null;
        }
        setOpen(true);
    };

    const handleMouseLeave = () => {
        timeoutRef.current = setTimeout(() => {
            setOpen(false);
        }, 180);
    };

    const handleToggle = () => {
        setOpen((v) => !v);
    };

    useEffect(() => {
        return () => {
            if (timeoutRef.current) clearTimeout(timeoutRef.current);
        };
    }, []);

    useEffect(() => {
        setOpen(false);
    }, [location.pathname]);

    const activeBtnClass = isCrypto
        ? "text-amber-600 font-bold bg-amber-50/80 dark:bg-amber-950/40 dark:text-amber-400"
        : "text-emerald-600 font-bold bg-emerald-50/80 dark:bg-emerald-950/40 dark:text-emerald-400";
    const activeChevronClass = isCrypto ? "text-amber-500" : "text-emerald-500";
    const activeItemClass = isCrypto
        ? "bg-amber-50 text-amber-900 font-bold dark:bg-amber-950/60 dark:text-amber-200 ring-1 ring-amber-500/30"
        : "bg-emerald-50 text-emerald-900 font-bold dark:bg-emerald-950/60 dark:text-emerald-200 ring-1 ring-emerald-500/30";
    const iconHoverClass = isCrypto
        ? "group-hover:bg-amber-100 group-hover:text-amber-700 dark:group-hover:bg-amber-900/60 dark:group-hover:text-amber-300"
        : "group-hover:bg-emerald-100 group-hover:text-emerald-700 dark:group-hover:bg-emerald-900/60 dark:group-hover:text-emerald-300";

    return (
        <div
            className="relative py-1"
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
        >
            <button
                type="button"
                onClick={handleToggle}
                className={`group flex items-center gap-1 rounded-lg px-2 2xl:px-2.5 py-1.5 text-xs 2xl:text-sm font-semibold transition-all cursor-pointer ${
                    isActive
                        ? activeBtnClass
                        : "text-gray-600 hover:text-gray-900 hover:bg-gray-100/70 dark:text-gray-300 dark:hover:text-white dark:hover:bg-gray-800/60"
                }`}
                aria-expanded={open}
            >
                <span>{label}</span>
                <svg
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className={`h-3.5 w-3.5 transition-transform duration-200 text-gray-400 group-hover:text-gray-600 dark:group-hover:text-gray-200 ${
                        open ? `rotate-180 ${activeChevronClass}` : ""
                    }`}
                >
                    <path
                        fillRule="evenodd"
                        d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                        clipRule="evenodd"
                    />
                </svg>
            </button>

            {/* Invisible Hitbox Bridge between button and dropdown card */}
            <div className="absolute left-0 top-full h-2 w-full pointer-events-auto" />

            {open && (
                <div
                    className={`absolute left-0 top-[calc(100%+4px)] z-50 ${widthClass} rounded-2xl border border-line bg-surface-overlay p-1.5 shadow-[var(--bs-shadow-lg)] backdrop-blur-xl ring-1 ring-line-subtle transition-all duration-200 animate-in fade-in zoom-in-95`}
                >
                    <div className="flex flex-col gap-1">
                        {items.map((link) => (
                            <NavLink
                                key={link.to}
                                to={link.to}
                                end={link.end}
                                onClick={() => setOpen(false)}
                                className={({ isActive: linkActive }) => {
                                    const active = link.isActiveMatch ? link.isActiveMatch(location) : linkActive;
                                    return `group flex items-center gap-3 rounded-xl transition-all ${link.icon ? "p-2.5" : "px-3 py-2"} ${
                                        active
                                            ? activeItemClass
                                            : "hover:bg-surface-hover text-fg-secondary hover:text-fg"
                                    }`;
                                }}
                            >
                                {link.icon && (
                                    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-raised text-fg-secondary group-hover:scale-105 ${iconHoverClass} transition-all`}>
                                        <link.icon size={14} />
                                    </span>
                                )}
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center justify-between gap-1.5">
                                        <span className="text-xs font-bold truncate">
                                            {link.label}
                                        </span>
                                        {link.badge && (
                                            <span
                                                className={`rounded px-1.5 py-0.5 text-micro font-extrabold tracking-wider uppercase border shrink-0 ${
                                                    link.badgeColor ||
                                                    "bg-surface-raised text-fg-muted border-line"
                                                }`}
                                            >
                                                {link.badge}
                                            </span>
                                        )}
                                    </div>
                                    {link.desc && (
                                        <p className="mt-0.5 text-[0.6875rem] leading-tight text-gray-500 dark:text-gray-400 line-clamp-1">
                                            {link.desc}
                                        </p>
                                    )}
                                </div>
                            </NavLink>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

function StrategyBuilderMenu({ isCrypto }) {
    return <NavDropdown label="Strategy Builder" basePath="/strategy-builder" items={STRATEGY_BUILDER_LINKS} widthClass="w-52" isCrypto={isCrypto} />;
}

function SimulatorMenu({ isCrypto }) {
    return <NavDropdown label="Option Backtest" basePath="/simulator" items={SIMULATOR_LINKS} widthClass="w-80" isCrypto={isCrypto} />;
}

function OptionRadarMenu({ isCrypto }) {
    return (
        <NavDropdown
            label="Option Radar"
            isActiveMatch={(loc) =>
                isHistoricalOptionChain(loc) ||
                loc.pathname.startsWith("/buyers-sellers") ||
                loc.pathname.startsWith("/expected-move") ||
                loc.pathname.startsWith("/footprint-console") ||
                loc.pathname.startsWith("/straddle-chart")
            }
            items={OPTION_RADAR_LINKS}
            widthClass="w-80"
            isCrypto={isCrypto}
        />
    );
}

function NewsEventsMenu({ isCrypto }) {
    return (
        <NavDropdown
            label="News & Events"
            isActiveMatch={(loc) =>
                loc.pathname.startsWith("/news") ||
                loc.pathname.startsWith("/event-calendar") ||
                loc.pathname.startsWith("/fii-dii")
            }
            items={NEWS_EVENTS_LINKS}
            widthClass="w-80"
            isCrypto={isCrypto}
        />
    );
}

function EquityDataMenu({ isCrypto }) {
    return <NavDropdown label="Equity Data" basePath="/equity-data" items={EQUITY_DATA_LINKS} widthClass="w-88" isCrypto={isCrypto} />;
}

export default function TopNav() {
    const { user, isPro, logout, loading } = useAuth();
    const navigate = useNavigate();
    const topNavLocation = useLocation();
    const [mobileOpen, setMobileOpen] = useState(false);
    const headerRef = useRef(null);
    const isCrypto = isCryptoRoute(topNavLocation);

    const navLinks = links.map((link) => {
        if (!isCrypto) return link;
        if (link.to === "/option-chain/nifty") {
            return { ...link, to: "/option-chain/crypto/btc", isActiveMatch: (loc) => loc.pathname.startsWith("/option-chain/crypto") };
        }
        if (link.to === "/paper-trade") {
            return { ...link, to: "/paper-trade?market=crypto" };
        }
        if (link.to === "/historical-chart") {
            return { ...link, to: "/historical-chart?market=crypto&symbol=BTC" };
        }
        return link;
    });

    const activeNavTextClass = isCrypto
        ? "text-amber-600 font-bold dark:text-amber-400"
        : "text-emerald-600 font-bold dark:text-emerald-400";
    const activeMobileItemClass = isCrypto
        ? "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 ring-1 ring-amber-500/30"
        : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 ring-1 ring-emerald-500/30";
    const activeMobilePlainClass = isCrypto
        ? "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
        : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300";

    // stockmojo.in's Strategy Builder header has no ticker bar — keep it
    // everywhere else, hide it just on this route to match that page.
    const hideTicker = topNavLocation.pathname.startsWith("/strategy-builder");

    // Close on navigation (covers browser back/forward and any link whose
    // onClick handler didn't explicitly close it) — same pattern NavDropdown
    // already uses for its desktop dropdowns, just applied to the mobile panel.
    useEffect(() => {
        setMobileOpen(false);
    }, [topNavLocation.pathname]);

    // Close on outside click/tap and on Escape — previously the only way to
    // close was tapping a link or the hamburger button itself; tapping
    // anywhere else on the page (or the page behind it) left it open.
    useEffect(() => {
        if (!mobileOpen) return;
        const handlePointerDown = (e) => {
            if (headerRef.current && !headerRef.current.contains(e.target)) {
                setMobileOpen(false);
            }
        };
        const handleKeyDown = (e) => {
            if (e.key === "Escape") setMobileOpen(false);
        };
        document.addEventListener("pointerdown", handlePointerDown);
        document.addEventListener("keydown", handleKeyDown);
        return () => {
            document.removeEventListener("pointerdown", handlePointerDown);
            document.removeEventListener("keydown", handleKeyDown);
        };
    }, [mobileOpen]);

    // Lock page scroll behind the open panel — it has its own overflow-y-auto,
    // so without this the page scrolls underneath it too.
    useEffect(() => {
        if (!mobileOpen) return;
        const prev = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => {
            document.body.style.overflow = prev;
        };
    }, [mobileOpen]);

    return (
        <header
            ref={headerRef}
            className={`sticky top-0 z-[70] border-b bg-white/95 dark:bg-gray-900/95 backdrop-blur-md transition-colors duration-200 ${
                isCrypto
                    ? "border-amber-500/35 dark:border-amber-500/30"
                    : "border-gray-200 dark:border-gray-800"
            }`}
        >
            {!hideTicker && <MarketTickerBar />}
            <div className="flex items-center justify-between gap-2 px-3 py-2.5 sm:px-6 lg:py-1.5">
                <NavLink to="/" onClick={() => setMobileOpen(false)} className="shrink-0">
                    <Logo size="sm" compactIcon />
                </NavLink>

                {/* Full nav — hidden below xl: up to 1279px a logged-in user's
                    chip + Log out pushed it ~50px past the viewport (see mobile
                    <nav> panel below for the collapsed equivalent). */}
                {/* text-xs matches the dropdown triggers' own size (NavDropdown's
                    button, below) — this used to be text-sm, so a plain link like
                    "Simulator" rendered visibly bigger than "Strategy Builder" ▾
                    sitting right next to it in the same row. */}
                <nav className="hidden items-center gap-2 2xl:gap-4 whitespace-nowrap text-xs 2xl:text-sm font-semibold text-gray-600 dark:text-gray-300 xl:flex">
                    {navLinks.map((link) =>
                        link.dropdown === "strategy-builder" ? (
                            <StrategyBuilderMenu key="strategy-builder" isCrypto={isCrypto} />
                        ) : link.dropdown === "simulator" ? (
                            <SimulatorMenu key="simulator" isCrypto={isCrypto} />
                        ) : link.dropdown === "option-radar" ? (
                            <OptionRadarMenu key="option-radar" isCrypto={isCrypto} />
                        ) : (
                            <NavLink
                                key={link.to}
                                to={link.to}
                                className={({ isActive }) => {
                                    const active = link.isActiveMatch ? link.isActiveMatch(topNavLocation) : isActive;
                                    return active
                                        ? activeNavTextClass
                                        : "hover:text-gray-900 dark:hover:text-white";
                                }}
                            >
                                {link.label}
                            </NavLink>
                        )
                    )}
                    <EquityDataMenu isCrypto={isCrypto} />
                    <NewsEventsMenu isCrypto={isCrypto} />
                </nav>

                <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5 2xl:gap-3">
                    <div className="hidden md:flex items-center">
                        <MarketSwitcher variant="desktop" />
                    </div>
                    <div className="flex md:hidden items-center">
                        <MarketSwitcher variant="compact" />
                    </div>
                    <NotificationBell />
                    <ThemeToggle />
                    {loading ? (
                        <div className="w-20" />
                    ) : user ? (
                        <div className="flex items-center gap-2 text-sm sm:gap-2.5">
                            {/* Only a FREE user gets an actual upgrade action here —
                                a Pro user just sees the passive PRO badge inside the
                                profile chip below, no button. */}
                            {!isPro && (
                                <NavLink
                                    to="/pricing"
                                    className="hidden sm:flex items-center gap-1 rounded-[5px] bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 px-2.5 py-1 text-xs font-bold text-white shadow-xs transition"
                                >
                                    <FiAward size={12} />
                                    <span>Upgrade to Pro</span>
                                </NavLink>
                            )}
                            <NavLink
                                to="/profile"
                                className="flex items-center gap-2 rounded-[5px] border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs font-bold text-gray-700 hover:border-emerald-500/50 hover:bg-white dark:border-gray-800 dark:bg-gray-800/80 dark:text-gray-200 dark:hover:bg-gray-800 transition"
                            >
                                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-[0.625rem] font-black text-white overflow-hidden shrink-0">
                                    {user.avatar_url ? (
                                        <img src={user.avatar_url} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                                    ) : (
                                        user.name ? user.name.charAt(0).toUpperCase() : "U"
                                    )}
                                </span>
                                <span className="hidden sm:inline max-w-[100px] truncate">{user.name}</span>
                                <span className={`rounded px-1.5 py-0.2 text-[0.5625rem] font-black uppercase ${isPro ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" : "bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300"}`}>
                                    {isPro ? "PRO" : "FREE"}
                                </span>
                            </NavLink>
                            <button
                                onClick={logout}
                                className="hidden text-xs font-semibold text-gray-400 hover:text-rose-600 dark:hover:text-rose-400 sm:inline transition"
                            >
                                Log out
                            </button>
                        </div>
                    ) : (
                        <button
                            type="button"
                            onClick={() => navigate("/login")}
                            className="rounded-xl bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 shadow-xs transition sm:px-4 whitespace-nowrap"
                        >
                            Login
                        </button>
                    )}

                    <button
                        type="button"
                        onClick={() => setMobileOpen((v) => !v)}
                        className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 xl:hidden"
                        aria-label={mobileOpen ? "Close menu" : "Open menu"}
                    >
                        {mobileOpen ? <FiX size={20} /> : <FiMenu size={20} />}
                    </button>
                </div>
            </div>

            {mobileOpen && (
                <nav className="flex flex-col border-t border-gray-200 bg-white px-4 py-3 text-sm font-medium text-gray-600 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-300 xl:hidden max-h-[calc(100vh-65px)] overflow-y-auto">
                    <div className="mb-2 border-b border-gray-100 pb-3 dark:border-gray-800">
                        <div className="mb-1.5 px-1 text-[0.6875rem] font-black uppercase tracking-wider text-gray-400">
                            Market Mode
                        </div>
                        <MarketSwitcher variant="drawer" onSwitch={() => setMobileOpen(false)} />
                    </div>
                    {navLinks.map((link) =>
                        link.dropdown === "strategy-builder" ? (
                            <div key="strategy-builder" className="border-t border-gray-100 py-2 dark:border-gray-800">
                                <div className="px-2 py-1 text-[0.6875rem] font-black uppercase tracking-wider text-gray-400">Strategy Builder</div>
                                <div className="flex flex-col gap-1 mt-1">
                                    {STRATEGY_BUILDER_LINKS.map((sub) => (
                                        <NavLink
                                            key={sub.to}
                                            to={sub.to}
                                            end={sub.end}
                                            onClick={() => setMobileOpen(false)}
                                            className={({ isActive }) => {
                                                const active = sub.isActiveMatch ? sub.isActiveMatch(topNavLocation) : isActive;
                                                return `flex items-center justify-between rounded-xl px-3 py-2 text-xs font-bold transition ${
                                                    active
                                                        ? activeMobileItemClass
                                                        : "hover:bg-gray-50 text-gray-700 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white"
                                                }`;
                                            }}
                                        >
                                            <span>{sub.label}</span>
                                        </NavLink>
                                    ))}
                                </div>
                            </div>
                        ) : link.dropdown === "simulator" ? (
                            <div key="simulator" className="border-t border-gray-100 py-2 dark:border-gray-800">
                                <div className="px-2 py-1 text-[0.6875rem] font-black uppercase tracking-wider text-gray-400">Option Backtesting</div>
                                <div className="flex flex-col gap-1 mt-1">
                                    {SIMULATOR_LINKS.map((sub) => (
                                        <NavLink
                                            key={sub.to}
                                            to={sub.to}
                                            end={sub.end}
                                            onClick={() => setMobileOpen(false)}
                                            className={({ isActive }) => {
                                                const active = sub.isActiveMatch ? sub.isActiveMatch(topNavLocation) : isActive;
                                                return `flex items-center justify-between rounded-xl px-3 py-2 text-xs font-bold transition ${
                                                    active
                                                        ? activeMobileItemClass
                                                        : "hover:bg-gray-50 text-gray-700 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white"
                                                }`;
                                            }}
                                        >
                                            <span className="flex items-center gap-2.5">
                                                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300">
                                                    {sub.icon && <sub.icon size={13} />}
                                                </span>
                                                <span>{sub.label}</span>
                                            </span>
                                            {sub.badge && (
                                                <span className={`rounded px-1.5 py-0.5 text-[0.5625rem] font-extrabold uppercase border ${sub.badgeColor}`}>
                                                    {sub.badge}
                                                </span>
                                            )}
                                        </NavLink>
                                    ))}
                                </div>
                            </div>
                        ) : link.dropdown === "option-radar" ? (
                            <div key="option-radar" className="border-t border-gray-100 py-2 dark:border-gray-800">
                                <div className="px-2 py-1 text-[0.6875rem] font-black uppercase tracking-wider text-gray-400">Option Radar</div>
                                <div className="flex flex-col gap-1 mt-1">
                                    {OPTION_RADAR_LINKS.map((sub) => (
                                        <NavLink
                                            key={sub.to}
                                            to={sub.to}
                                            onClick={() => setMobileOpen(false)}
                                            className={({ isActive }) => {
                                                const active = sub.isActiveMatch ? sub.isActiveMatch(topNavLocation) : isActive;
                                                return `flex items-center justify-between rounded-xl px-3 py-2 text-xs font-bold transition ${
                                                    active
                                                        ? activeMobileItemClass
                                                        : "hover:bg-gray-50 text-gray-700 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white"
                                                }`;
                                            }}
                                        >
                                            <span className="flex items-center gap-2.5">
                                                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300">
                                                    {sub.icon && <sub.icon size={13} />}
                                                </span>
                                                <span>{sub.label}</span>
                                            </span>
                                            {sub.badge && (
                                                <span className={`rounded px-1.5 py-0.5 text-[0.5625rem] font-extrabold uppercase border ${sub.badgeColor}`}>
                                                    {sub.badge}
                                                </span>
                                            )}
                                        </NavLink>
                                    ))}
                                </div>
                            </div>
                        ) : (
                            <NavLink
                                key={link.to}
                                to={link.to}
                                onClick={() => setMobileOpen(false)}
                                className={({ isActive }) => {
                                    const active = link.isActiveMatch ? link.isActiveMatch(topNavLocation) : isActive;
                                    return `rounded-xl px-3 py-2 text-xs font-bold ${
                                        active
                                            ? activeMobilePlainClass
                                            : "hover:bg-gray-50 text-gray-700 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white"
                                    }`;
                                }}
                            >
                                {link.label}
                            </NavLink>
                        )
                    )}
                    <div className="mt-1 border-t border-gray-100 pt-2 dark:border-gray-800">
                        <div className="px-2 py-1 text-label font-bold uppercase tracking-wider text-fg-subtle">News &amp; Events</div>
                        <div className="flex flex-col gap-1 mt-1">
                            {NEWS_EVENTS_LINKS.map((link) => (
                                <NavLink
                                    key={link.to}
                                    to={link.to}
                                    onClick={() => setMobileOpen(false)}
                                    className={({ isActive }) =>
                                        `flex items-center justify-between rounded-xl px-3 py-2 text-xs font-bold transition ${
                                            isActive
                                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                                : "hover:bg-surface-hover text-fg-secondary hover:text-fg"
                                        }`
                                    }
                                >
                                    <span className="flex items-center gap-2.5">
                                        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface-raised text-fg-secondary">
                                            {link.icon && <link.icon size={13} />}
                                        </span>
                                        <span>{link.label}</span>
                                    </span>
                                    {link.badge && (
                                        <span className={`rounded px-1.5 py-0.5 text-micro font-bold uppercase border ${link.badgeColor}`}>
                                            {link.badge}
                                        </span>
                                    )}
                                </NavLink>
                            ))}
                        </div>
                    </div>
                    <div className="mt-1 border-t border-gray-100 pt-2 dark:border-gray-800">
                        <div className="px-2 py-1 text-[0.6875rem] font-black uppercase tracking-wider text-gray-400">Equity Analytics</div>
                        <div className="flex flex-col gap-1 mt-1">
                            {EQUITY_DATA_LINKS.map((link) => (
                                <NavLink
                                    key={link.to}
                                    to={link.to}
                                    onClick={() => setMobileOpen(false)}
                                    className={({ isActive }) =>
                                        `flex items-center justify-between rounded-xl px-3 py-2 text-xs font-bold transition ${
                                            isActive
                                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                                : "hover:bg-gray-50 text-gray-700 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white"
                                        }`
                                    }
                                >
                                    <span className="flex items-center gap-2.5">
                                        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300">
                                            {link.icon && <link.icon size={13} />}
                                        </span>
                                        <span>{link.label}</span>
                                    </span>
                                    {link.badge && (
                                        <span className={`rounded px-1.5 py-0.5 text-[0.5625rem] font-extrabold uppercase border ${link.badgeColor}`}>
                                            {link.badge}
                                        </span>
                                    )}
                                </NavLink>
                            ))}
                        </div>
                    </div>
                    {user && (
                        <div className="mt-2 flex flex-col gap-2 border-t border-gray-100 pt-2 dark:border-gray-800 sm:hidden">
                            <NavLink
                                to="/profile"
                                onClick={() => setMobileOpen(false)}
                                className="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2 text-xs font-bold text-gray-700 dark:bg-gray-800 dark:text-gray-200"
                            >
                                <span className="flex items-center gap-2">
                                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-[0.625rem] font-black text-white overflow-hidden shrink-0">
                                        {user.avatar_url ? (
                                            <img src={user.avatar_url} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                                        ) : (
                                            user.name ? user.name.charAt(0).toUpperCase() : "U"
                                        )}
                                    </span>
                                    <span>My Profile ({user.name})</span>
                                </span>
                                <span className={`rounded px-1.5 py-0.2 text-[0.5625rem] font-black uppercase ${isPro ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" : "bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300"}`}>
                                    {isPro ? "PRO" : "FREE"}
                                </span>
                            </NavLink>
                            <button
                                onClick={() => { setMobileOpen(false); logout(); }}
                                className="w-full text-left px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                            >
                                Log out
                            </button>
                        </div>
                    )}
                </nav>
            )}
        </header>
    );
}
