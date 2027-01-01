import { useId } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { FaBitcoin } from "react-icons/fa";

/**
 * Circular Indian Tricolour flag icon with Ashoka Chakra.
 * Rendered as a crisp inline SVG so appearance is consistent across every OS/browser.
 */
export function IndiaFlagIcon({ className = "h-4 w-4" }) {
    const clipId = useId();
    return (
        <svg
            viewBox="0 0 24 24"
            className={`shrink-0 rounded-full ${className}`}
            aria-hidden="true"
            focusable="false"
        >
            <defs>
                <clipPath id={clipId}>
                    <circle cx="12" cy="12" r="11" />
                </clipPath>
            </defs>
            <g clipPath={`url(#${clipId})`}>
                <rect x="0" y="0" width="24" height="8" fill="#FF9933" />
                <rect x="0" y="8" width="24" height="8" fill="#FFFFFF" />
                <rect x="0" y="16" width="24" height="8" fill="#138808" />
                <circle cx="12" cy="12" r="2.75" fill="none" stroke="#000080" strokeWidth="0.9" />
                <circle
                    cx="12"
                    cy="12"
                    r="2.1"
                    fill="none"
                    stroke="#000080"
                    strokeWidth="0.5"
                    strokeDasharray="0.55 0.55"
                />
                <circle cx="12" cy="12" r="0.7" fill="#000080" />
            </g>
            <circle cx="12" cy="12" r="11" fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="1" />
        </svg>
    );
}

/**
 * Determines whether the current route represents the Crypto market.
 */
export function isCryptoRoute(location) {
    const { pathname, search } = location;
    if (pathname.startsWith("/option-chain/crypto")) return true;
    if (pathname.startsWith("/strategy-builder/crypto")) return true;
    if (pathname.startsWith("/simulator/crypto") || pathname.startsWith("/simulator/bitcoin")) return true;
    if (pathname.startsWith("/historical-chart") || pathname.startsWith("/paper-trade")) {
        return new URLSearchParams(search).get("market") === "crypto";
    }
    return false;
}

/**
 * Maps the current location to its counterpart path in the target market.
 * Returns null if the user is already in the target market with no swap needed.
 */
export function getMarketSwitchTarget(targetMarket, location) {
    const { pathname, search } = location;
    const params = new URLSearchParams(search);

    if (targetMarket === "crypto") {
        if (pathname.startsWith("/strategy-builder")) return "/strategy-builder/crypto";
        if (pathname.startsWith("/simulator")) return "/simulator/crypto";
        if (pathname.startsWith("/option-chain/crypto")) return null;
        if (pathname.startsWith("/option-chain")) return "/option-chain/crypto/btc";
        if (pathname.startsWith("/paper-trade")) {
            params.set("market", "crypto");
            return `/paper-trade?${params.toString()}`;
        }
        if (pathname.startsWith("/historical-chart")) {
            params.set("market", "crypto");
            params.set("symbol", "BTC");
            return `/historical-chart?${params.toString()}`;
        }
        return "/option-chain/crypto/btc";
    }

    // targetMarket === "indian"
    if (pathname.startsWith("/strategy-builder/crypto")) return "/strategy-builder";
    if (pathname.startsWith("/simulator/crypto") || pathname.startsWith("/simulator/bitcoin")) return "/simulator";
    if (pathname.startsWith("/option-chain/crypto")) return "/option-chain/nifty";
    if (pathname.startsWith("/paper-trade")) {
        params.set("market", "indian");
        return `/paper-trade?${params.toString()}`;
    }
    if (pathname.startsWith("/historical-chart")) {
        params.set("market", "indian");
        params.set("symbol", "NIFTY");
        return `/historical-chart?${params.toString()}`;
    }
    return null;
}

/**
 * MarketSwitcher — Segmented Indian Market / Crypto toggle for the navbar.
 *
 * Variants:
 * - "desktop" (default): Responsive pill — labeled on md–lg and 2xl+, icon-only at xl to keep 1280px nav roomy.
 * - "drawer": Full-width labeled segmented switcher for the mobile navigation drawer.
 * - "compact": Single circular quick-toggle button for narrow mobile headers (< md).
 */
export default function MarketSwitcher({ variant = "desktop", onSwitch }) {
    const location = useLocation();
    const navigate = useNavigate();
    const isCrypto = isCryptoRoute(location);

    const handleSelect = (target) => {
        if ((target === "crypto" && isCrypto) || (target === "indian" && !isCrypto)) {
            onSwitch?.(target);
            return;
        }
        const nextPath = getMarketSwitchTarget(target, location);
        if (nextPath) {
            navigate(nextPath);
        }
        onSwitch?.(target);
    };

    if (variant === "compact") {
        const nextTarget = isCrypto ? "indian" : "crypto";
        const label = isCrypto ? "Switch to Indian Market" : "Switch to Crypto Market";
        return (
            <button
                type="button"
                onClick={() => handleSelect(nextTarget)}
                aria-label={label}
                title={label}
                className={`relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-all duration-200 motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 ${
                    isCrypto
                        ? "border-amber-400/70 bg-gradient-to-br from-amber-500 via-orange-500 to-amber-600 text-white shadow-[0_0_12px_rgba(245,158,11,0.4)] focus-visible:outline-amber-500"
                        : "border-emerald-500/40 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/35 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/60 focus-visible:outline-emerald-500"
                }`}
            >
                {isCrypto ? (
                    <FaBitcoin className="h-4 w-4 text-white drop-shadow-xs" aria-hidden="true" />
                ) : (
                    <IndiaFlagIcon className="h-4 w-4 shadow-xs" />
                )}
            </button>
        );
    }

    const isDrawer = variant === "drawer";
    const labelVisibility = isDrawer ? "inline" : "inline xl:hidden 2xl:inline";

    return (
        <div
            role="group"
            aria-label="Market mode"
            className={`relative grid grid-cols-2 items-center rounded-full border p-0.5 transition-all duration-200 motion-reduce:transition-none shrink-0 ${
                isDrawer ? "w-full h-10" : "h-8"
            } ${
                isCrypto
                    ? "border-amber-500/45 bg-amber-50/90 shadow-[0_0_14px_rgba(245,158,11,0.2)] dark:border-amber-400/35 dark:bg-[#1b1407]"
                    : "border-line bg-surface-raised shadow-2xs"
            }`}
        >
            {/* Sliding active pill indicator */}
            <span
                aria-hidden="true"
                className={`pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-full transition-all duration-200 ease-out motion-reduce:transition-none ${
                    isCrypto
                        ? "translate-x-full bg-gradient-to-r from-amber-500 via-orange-500 to-amber-500 shadow-[0_2px_10px_rgba(245,158,11,0.45)] ring-1 ring-amber-300/60"
                        : "translate-x-0 bg-emerald-600 shadow-xs ring-1 ring-emerald-400/40"
                }`}
            />

            <button
                type="button"
                aria-pressed={!isCrypto}
                aria-label="Indian Market"
                title="Indian Market (NSE / BSE)"
                onClick={() => handleSelect("indian")}
                className={`relative z-10 inline-flex h-full items-center justify-center gap-1.5 rounded-full font-bold whitespace-nowrap cursor-pointer transition-colors duration-200 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 ${
                    isDrawer ? "px-3 text-xs" : "px-2.5 xl:px-2 2xl:px-2.5 text-xs"
                } ${
                    !isCrypto
                        ? "text-white"
                        : "text-amber-900/70 hover:text-amber-950 dark:text-amber-200/70 dark:hover:text-amber-100"
                }`}
            >
                <IndiaFlagIcon className={isDrawer ? "h-4 w-4" : "h-3.5 w-3.5"} />
                <span className={labelVisibility}>{isDrawer ? "Indian Market" : "India"}</span>
            </button>

            <button
                type="button"
                aria-pressed={isCrypto}
                aria-label="Crypto Market"
                title="Crypto Market (BTC / ETH / SOL)"
                onClick={() => handleSelect("crypto")}
                className={`relative z-10 inline-flex h-full items-center justify-center gap-1.5 rounded-full font-bold whitespace-nowrap cursor-pointer transition-colors duration-200 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 ${
                    isDrawer ? "px-3 text-xs" : "px-2.5 xl:px-2 2xl:px-2.5 text-xs"
                } ${
                    isCrypto
                        ? "text-white drop-shadow-xs"
                        : "text-fg-muted hover:text-amber-600 dark:hover:text-amber-400"
                }`}
            >
                <FaBitcoin
                    className={`shrink-0 ${isDrawer ? "h-4 w-4" : "h-3.5 w-3.5"} ${
                        isCrypto ? "text-white" : "text-amber-500 dark:text-amber-400"
                    }`}
                    aria-hidden="true"
                />
                <span className={labelVisibility}>{isDrawer ? "Crypto Market" : "Crypto"}</span>
            </button>
        </div>
    );
}
