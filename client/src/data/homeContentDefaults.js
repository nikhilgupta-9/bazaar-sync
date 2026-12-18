// data/homeContentDefaults.js — the Home page's default copy, used as the
// fallback for every field the admin panel's Home Page editor
// (admin/src/pages/HomePage.jsx) hasn't touched yet. Home.jsx fetches
// GET /api/content/home (site_content table, slug 'home') and deep-merges
// whatever's stored there over this object — an admin who's never opened
// the editor, or who left a field blank, still gets a complete homepage.
export const HOME_CONTENT_DEFAULTS = {
    hero: {
        eyebrow: "Indian NSE & Global Crypto Backtesting",
        headline: "Backtest & Build Strategies",
        headlineMuted: "on Real Live & Historical Data.",
        subtext:
            "Replay 1-minute option chains, model multi-leg payoff curves with live Black-Scholes Greeks, " +
            "and forward-test with virtual capital — built for Indian F&O and International Crypto traders.",
        ctaLabel: "Start Backtesting",
        ctaLink: "/simulator",
        image: null,
    },
    about: {
        heading: "Built for Indian & Global Options Traders",
        paragraphs: [
            "Bazaar Sync brings institutional-grade backtesting, live option chain analytics, and multi-leg strategy building into one unified web terminal. Indian traders can analyze NIFTY, BANKNIFTY, FINNIFTY, SENSEX, and 210+ F&O equities with Bazaar Sync's real-time market feeds, while international crypto traders can replay and model BTC and ETH options powered by our 24/7 historical 1-minute data engine.",
            "Every simulation runs against authentic stored 1-minute market bars and option chains — paired with Black-Scholes IV & Greeks, ±1SD/±2SD probability zones, automated SL/Target rules, and a risk-free Paper Trading wallet so you can validate every edge before deploying real capital.",
        ],
        image: null,
    },
    tools: {},
};

function pickNonEmpty(defaults, overrides) {
    const out = { ...defaults };
    for (const key of Object.keys(defaults)) {
        const v = overrides?.[key];
        if (v !== null && v !== undefined && v !== "") out[key] = v;
    }
    return out;
}

export function mergeHomeContent(overrides) {
    if (!overrides || typeof overrides !== "object") return HOME_CONTENT_DEFAULTS;
    return {
        hero: pickNonEmpty(HOME_CONTENT_DEFAULTS.hero, overrides.hero),
        about: {
            ...pickNonEmpty(HOME_CONTENT_DEFAULTS.about, overrides.about),
            paragraphs:
                Array.isArray(overrides.about?.paragraphs) && overrides.about.paragraphs.some((p) => p && p.trim())
                    ? overrides.about.paragraphs
                    : HOME_CONTENT_DEFAULTS.about.paragraphs,
        },
        tools: { ...(overrides.tools || {}) },
    };
}
