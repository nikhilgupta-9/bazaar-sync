import React from "react";
// utils/symbolIcons.jsx — Stock & Index Logos for the symbol picker. When a
// real photo logo (Dhan/Groww CDN) isn't available (every index, VIX, MCX
// commodity, and the rare stock the CDN 404s on), the fallback is the
// symbol's own short ticker label on a themed badge — not a generic
// sector icon glyph, which reads as a placeholder/stock-icon-pack look
// rather than something built for this specific symbol. Colour still comes
// from TYPE_TONE below.

// Theme-consistent badge tones, one per category (bazaar-ui rules.md §3):
// Index -> blue (info/neutral accent), Volatility -> amber (warning/highlight),
// MCX -> warm orange (active live commodity feeds — see MCX_SYMBOLS below),
// Stocks -> emerald (the app's one brand/primary colour). Same 4 tones
// everywhere, not a different hand-picked shade per company.
const TYPE_TONE = {
    Index: "bg-blue-600 text-white",
    Volatility: "bg-amber-600 text-white",
    MCX: "bg-orange-600 text-white",
    Stock: "bg-emerald-600 text-white",
};

// Brand/company metadata for major Indian Indices & F&O stocks — labels and
// sector icons only; colour comes from TYPE_TONE[type] in SymbolLogo below.
const SYMBOL_CONFIG = {
    // Indices
    NIFTY: { label: "N50", name: "NIFTY 50", icon: "index", type: "Index" },
    BANKNIFTY: { label: "BN", name: "BANK NIFTY", icon: "bank", type: "Index" },
    FINNIFTY: { label: "FN", name: "FIN NIFTY", icon: "bank", type: "Index" },
    MIDCPNIFTY: { label: "MC", name: "MIDCAP NIFTY", icon: "index", type: "Index" },
    SENSEX: { label: "SX", name: "BSE SENSEX", icon: "index", type: "Index" },
    BANKEX: { label: "BX", name: "BSE BANKEX", icon: "bank", type: "Index" },
    NIFTYNXT50: { label: "N50", name: "NIFTY NEXT 50", icon: "index", type: "Index" },
    SENSEX50: { label: "S50", name: "BSE SENSEX 50", icon: "index", type: "Index" },
    INDIAVIX: { label: "VIX", name: "INDIA VIX", icon: "volatility", type: "Volatility" },

    // MCX Commodities
    GOLD: { label: "AU", name: "Gold", icon: "mcx", type: "MCX" },
    SILVER: { label: "AG", name: "Silver", icon: "mcx", type: "MCX" },
    COPPER: { label: "CU", name: "Copper", icon: "metal", type: "MCX" },
    CRUDEOIL: { label: "CL", name: "Crude Oil", icon: "mcx", type: "MCX" },
    CRUDEOILM: { label: "CLM", name: "Crude Oil Mini", icon: "mcx", type: "MCX" },
    NATURALGAS: { label: "NG", name: "Natural Gas", icon: "power", type: "MCX" },
    NATGASMINI: { label: "NGM", name: "Natural Gas Mini", icon: "power", type: "MCX" },

    // Bluechip F&O Stocks
    RELIANCE: { label: "R", name: "Reliance Industries", icon: "oilgas", type: "Stock" },
    HDFCBANK: { label: "H", name: "HDFC Bank Ltd", icon: "bank", type: "Stock" },
    ICICIBANK: { label: "IC", name: "ICICI Bank Ltd", icon: "bank", type: "Stock" },
    TCS: { label: "TCS", name: "Tata Consultancy Services", icon: "it", type: "Stock" },
    INFY: { label: "INF", name: "Infosys Ltd", icon: "it", type: "Stock" },
    SBIN: { label: "SBI", name: "State Bank of India", icon: "bank", type: "Stock" },
    BHARTIARTL: { label: "AIR", name: "Bharti Airtel Ltd", icon: "telecom", type: "Stock" },
    ITC: { label: "ITC", name: "ITC Ltd", icon: "fmcg", type: "Stock" },
    KOTAKBANK: { label: "K", name: "Kotak Mahindra Bank", icon: "bank", type: "Stock" },
    LT: { label: "L&T", name: "Larsen & Toubro", icon: "construction", type: "Stock" },
    AXISBANK: { label: "AX", name: "Axis Bank Ltd", icon: "bank", type: "Stock" },
    HINDUNILVR: { label: "HUL", name: "Hindustan Unilever", icon: "fmcg", type: "Stock" },
    BAJFINANCE: { label: "BF", name: "Bajaj Finance Ltd", icon: "bank", type: "Stock" },
    MARUTI: { label: "MS", name: "Maruti Suzuki India", icon: "auto", type: "Stock" },
    TATAMOTORS: { label: "TM", name: "Tata Motors Ltd", icon: "auto", type: "Stock" },
    TATASTEEL: { label: "TS", name: "Tata Steel Ltd", icon: "metal", type: "Stock" },
    SUNPHARMA: { label: "SUN", name: "Sun Pharma Ind", icon: "pharma", type: "Stock" },
    NTPC: { label: "NTPC", name: "NTPC Limited", icon: "power", type: "Stock" },
    POWERGRID: { label: "PG", name: "Power Grid Corp", icon: "power", type: "Stock" },
    ONGC: { label: "ONGC", name: "ONGC Ltd", icon: "oilgas", type: "Stock" },
    TITAN: { label: "TTN", name: "Titan Company Ltd", icon: "consumer", type: "Stock" },
    WIPRO: { label: "WIP", name: "Wipro Ltd", icon: "it", type: "Stock" },
    HCLTECH: { label: "HCL", name: "HCL Technologies", icon: "it", type: "Stock" },
    COALINDIA: { label: "CIL", name: "Coal India Ltd", icon: "metal", type: "Stock" },
    JSWSTEEL: { label: "JSW", name: "JSW Steel Ltd", icon: "metal", type: "Stock" },
    ADANIENT: { label: "ADE", name: "Adani Enterprises", icon: "conglomerate", type: "Stock" },
    ADANIPORTS: { label: "ADP", name: "Adani Ports & SEZ", icon: "ports", type: "Stock" },
};

// Fallback for any symbol without an explicit entry above (~200 stocks) —
// generic stock icon/tone, initials kept only for the tooltip name.
function getDynamicBadge(sym) {
    const s = (sym || "").toUpperCase();
    const label = s.length <= 4 ? s : s.slice(0, 3);
    return { label, name: s, icon: "stock", type: "Stock" };
}

/**
 * Symbol Logo Badge Component — real icon (react-icons/Font Awesome), coloured
 * by category to match the app's theme palette, not emoji or a per-company
 * rainbow.
 */
// Dhan CDN hosts PNG icons for NSE/BSE indices, India VIX, MCX, and equities.
// Indices/MCX don't exist on Groww's stock logo CDN, so skip the Groww fallback
// for those types to avoid redundant 404s.
const NO_REAL_LOGO_TYPES = new Set(["Crypto"]);
const CRYPTO_TICKERS = new Set(["BTC", "ETH", "SOL", "BTCUSDT", "ETHUSDT", "SOLUSDT"]);
const DHAN_ONLY_TYPES = new Set(["Index", "Volatility", "MCX"]);

// Normalized NSE/Index/MCX symbols where Dhan CDN uses a different slug
const LOGO_SYMBOL_ALIASES = {
    M_M: "M&M",
    GVT_D: "GVT&D",
    BAJAJ_AUTO: "BAJAJ-AUTO",
    NAM_INDIA: "NAM-INDIA",
    TMPV: "TATAMOTORS",
    LTM: "LTIM",
    ICICILIFE: "ICICIPRULI",
    MIDCPNIFTY: "MIDCAP",
    NIFTYNXT50: "NEXT50",
    SENSEX: "BSE",
    BANKEX: "BSE",
    SENSEX50: "BSE",
    GOLD: "MCX",
    SILVER: "MCX",
    COPPER: "MCX",
    CRUDEOIL: "MCX",
    CRUDEOILM: "MCX",
    NATURALGAS: "MCX",
    NATGASMINI: "MCX",
};

// Symbols hosted cleanly on Groww CDN when Dhan returns 403/missing
const GROWW_PRIMARY_SYMBOLS = new Set(["ENRIN", "SAGILITY"]);

const LOADED_LOGO_URLS = new Set();
const FAILED_LOGO_URLS = new Set();

export function dhanLogoUrl(sym) {
    const raw = String(sym || "").toUpperCase();
    const resolved = LOGO_SYMBOL_ALIASES[raw] || raw;
    if (GROWW_PRIMARY_SYMBOLS.has(resolved)) {
        return `https://assets-netstorage.groww.in/stock-assets/logos2/${encodeURIComponent(resolved)}.png`;
    }
    return `https://images.dhan.co/symbol/${encodeURIComponent(resolved)}.png`;
}

function getLogoCandidates(sym, type) {
    const raw = String(sym || "").toUpperCase();
    const resolved = LOGO_SYMBOL_ALIASES[raw] || raw;
    if (GROWW_PRIMARY_SYMBOLS.has(resolved)) {
        return [
            `https://assets-netstorage.groww.in/stock-assets/logos2/${encodeURIComponent(resolved)}.png`,
        ];
    }
    const urls = [`https://images.dhan.co/symbol/${encodeURIComponent(resolved)}.png`];
    if (!DHAN_ONLY_TYPES.has(type)) {
        urls.push(`https://assets-netstorage.groww.in/stock-assets/logos2/${encodeURIComponent(resolved)}.png`);
    }
    return urls.filter((u) => !FAILED_LOGO_URLS.has(u));
}

export function hasRealLogo(symbol) {
    const sym = (symbol || "").toUpperCase();
    const config = SYMBOL_CONFIG[sym] || getDynamicBadge(sym);
    return !NO_REAL_LOGO_TYPES.has(config.type);
}

export function SymbolLogo({ symbol, size = "md", className = "" }) {
    const sym = (symbol || "").toUpperCase();
    const config = SYMBOL_CONFIG[sym] || getDynamicBadge(sym);
    const tone = TYPE_TONE[config.type] || TYPE_TONE.Stock;
    const badgeLabel = (config.label || sym).slice(0, 4);

    const candidates = React.useMemo(
        () => (NO_REAL_LOGO_TYPES.has(config.type) || CRYPTO_TICKERS.has(sym) ? [] : getLogoCandidates(sym, config.type)),
        [sym, config.type]
    );

    const [candidateIdx, setCandidateIdx] = React.useState(0);
    const activeUrl = candidates[candidateIdx] || null;
    const [loadedUrl, setLoadedUrl] = React.useState(() =>
        activeUrl && LOADED_LOGO_URLS.has(activeUrl) ? activeUrl : null
    );
    const imgRef = React.useRef(null);

    React.useEffect(() => {
        setCandidateIdx(0);
    }, [sym]);

    React.useLayoutEffect(() => {
        if (!activeUrl) return;
        if (LOADED_LOGO_URLS.has(activeUrl)) {
            setLoadedUrl(activeUrl);
            return;
        }
        const el = imgRef.current;
        if (el && el.complete && el.naturalWidth > 0) {
            LOADED_LOGO_URLS.add(activeUrl);
            setLoadedUrl(activeUrl);
        }
    }, [activeUrl]);

    const sizeClasses = {
        xs: "h-5 w-5 rounded-sm",
        sm: "h-6 w-6 rounded-md",
        md: "h-7 w-7 rounded-lg shadow-xs",
        lg: "h-9 w-9 rounded-xl shadow-sm",
    };
    const labelTextSizes = { xs: "text-[0.375rem]", sm: "text-[0.4375rem]", md: "text-[0.5rem]", lg: "text-[0.5625rem]" };

    const isLoaded = Boolean(activeUrl && loadedUrl === activeUrl);

    if (activeUrl) {
        return (
            <span
                className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden select-none ${sizeClasses[size] || sizeClasses.md} ${
                    isLoaded ? "border border-line bg-white" : tone
                } ${className}`}
                title={config.name || sym}
            >
                {!isLoaded && (
                    <span className={`font-bold leading-none ${labelTextSizes[size] || labelTextSizes.md}`}>{badgeLabel}</span>
                )}
                <img
                    key={activeUrl}
                    ref={imgRef}
                    src={activeUrl}
                    alt={sym}
                    decoding="async"
                    onLoad={() => {
                        LOADED_LOGO_URLS.add(activeUrl);
                        setLoadedUrl(activeUrl);
                    }}
                    onError={() => {
                        FAILED_LOGO_URLS.add(activeUrl);
                        setCandidateIdx((prev) => prev + 1);
                    }}
                    className={`h-full w-full object-contain ${isLoaded ? "opacity-100" : "opacity-0 absolute inset-0 pointer-events-none"}`}
                />
            </span>
        );
    }

    return (
        <span
            className={`inline-flex shrink-0 items-center justify-center select-none ${sizeClasses[size] || sizeClasses.md} ${tone} ${className}`}
            title={config.name || sym}
        >
            <span className={`font-bold leading-none ${labelTextSizes[size] || labelTextSizes.md}`}>{badgeLabel}</span>
        </span>
    );
}

export function getSymbolMeta(sym) {
    return SYMBOL_CONFIG[sym?.toUpperCase()] || getDynamicBadge(sym);
}

// MCX commodity symbols backed by live Upstox MCX option chain & futures feeds.
export const MCX_SYMBOLS = ["GOLD", "SILVER", "COPPER", "CRUDEOIL", "CRUDEOILM", "NATURALGAS", "NATGASMINI"];
