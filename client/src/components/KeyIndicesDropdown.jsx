// components/KeyIndicesDropdown.jsx — Full Market Map-style NSE | BSE selector:
//   - KEY INDICES (2-column NSE | BSE)
//   - F&O STOCKS (full-width shortcut)
//   - SECTOR INDICES (scrollable 2-column NSE | BSE)
// Shared cleanly by Sector Performance and 52-Week High / Low Scanner.
import { useEffect, useRef, useState } from "react";
import { FiChevronDown } from "react-icons/fi";

export const KEY_INDICES_NSE = [
    { label: "Nifty 50", symbol: "NIFTY", sectorKey: "NIFTY_50" },
    { label: "Nifty Next 50", symbol: "NIFTYNXT50" },
    { label: "Nifty 100", symbol: "NIFTY 100" },
    { label: "Nifty 200", symbol: "NIFTY 200" },
    { label: "Nifty 500", symbol: "NIFTY 500" },
    { label: "NSE Midcap 100", symbol: "NIFTY MIDCAP 100", sectorKey: "NIFTY_MIDCAP" },
    { label: "NSE Smallcap 100", symbol: "NIFTY SMLCAP 100" },
    { label: "Nifty Alpha 50", symbol: "NIFTY ALPHA 50" },
];

export const KEY_INDICES_BSE = [
    { label: "Sensex", symbol: "SENSEX", sectorKey: "SENSEX" },
    { label: "BSE 100", symbol: "BSE 100" },
    { label: "BSE 200", symbol: "BSE 200" },
    { label: "BSE 500", symbol: "BSE 500" },
    { label: "BSE Midcap", symbol: "BSE MIDCAP" },
    { label: "BSE SmallCap", symbol: "BSE SMALLCAP" },
    { label: "BSE SNSX50", symbol: "BSE SNSX50" },
    { label: "BSE F&O Stocks", route: "/equity-data/52-week-high-low", isFnoShortcut: true },
];

export const FNO_STOCKS_OPTION = {
    label: "F&O STOCKS",
    route: "/equity-data/52-week-high-low",
    isFnoShortcut: true,
};

export const SECTOR_INDICES_NSE = [
    { label: "Nifty Bank", symbol: "BANKNIFTY", sectorKey: "NIFTY_BANK" },
    { label: "Nifty Auto", symbol: "NIFTY AUTO", sectorKey: "NIFTY_AUTO" },
    { label: "Nifty Energy", symbol: "NIFTY ENERGY", sectorKey: "NIFTY_ENERGY" },
    { label: "Nifty Fin Service", symbol: "FINNIFTY", sectorKey: "NIFTY_FINANCIAL_SERVICES" },
    { label: "Nifty FMCG", symbol: "NIFTY FMCG", sectorKey: "NIFTY_FMCG" },
    { label: "Nifty IT", symbol: "NIFTY IT", sectorKey: "NIFTY_IT" },
    { label: "Nifty Media", symbol: "NIFTY MEDIA", sectorKey: "NIFTY_MEDIA" },
    { label: "Nifty Metal", symbol: "NIFTY METAL", sectorKey: "NIFTY_METAL" },
    { label: "Nifty Pharma", symbol: "NIFTY PHARMA", sectorKey: "NIFTY_PHARMA" },
    { label: "Nifty PSU Bank", symbol: "NIFTY PSU BANK", sectorKey: "NIFTY_PSU_BANK" },
    { label: "Nifty Realty", symbol: "NIFTY REALTY", sectorKey: "NIFTY_REALTY" },
    { label: "NIFTY MID SELECT", symbol: "MIDCPNIFTY", sectorKey: "NIFTY_MIDCAP" },
];

export const SECTOR_INDICES_BSE = [
    { label: "BSE Industrials", symbol: "BSE INDUSTRIALS" },
    { label: "BSE IT", symbol: "BSE IT" },
    { label: "BSE Telecom", symbol: "BSE TELECOM" },
    { label: "BSE Auto", symbol: "BSE AUTO" },
    { label: "BSE Bankex", symbol: "BANKEX" },
    { label: "BSE Capital Goods", symbol: "BSE CAPITAL GOODS" },
    { label: "BSE Consumer D...", symbol: "BSE CONSR DURBL" },
    { label: "BSE Metal", symbol: "BSE METAL" },
    { label: "BSE Oil& Gas", symbol: "BSE OIL & GAS" },
    { label: "BSE Power", symbol: "BSE POWER" },
    { label: "BSE Realty", symbol: "BSE REALTY" },
];

export default function KeyIndicesDropdown({
    selectedLabel = "Nifty 50",
    onSelect,
    align = "left", // 'left' | 'right'
    className = "",
}) {
    const [open, setOpen] = useState(false);
    const wrapRef = useRef(null);

    useEffect(() => {
        if (!open) return undefined;
        function handleClickOutside(e) {
            if (wrapRef.current && !wrapRef.current.contains(e.target)) {
                setOpen(false);
            }
        }
        function handleEsc(e) {
            if (e.key === "Escape") setOpen(false);
        }
        document.addEventListener("mousedown", handleClickOutside);
        window.addEventListener("keydown", handleEsc);
        return () => {
            document.removeEventListener("mousedown", handleClickOutside);
            window.removeEventListener("keydown", handleEsc);
        };
    }, [open]);

    function pick(item) {
        setOpen(false);
        onSelect?.(item);
    }

    const renderOption = (item) => {
        const active = selectedLabel === item.label;
        return (
            <button
                key={item.label}
                type="button"
                role="menuitem"
                onClick={() => pick(item)}
                className={`w-full px-3 py-1.5 text-left text-xs font-semibold transition cursor-pointer truncate ${
                    active
                        ? "bg-surface-raised text-fg font-bold"
                        : "text-fg-muted hover:bg-surface-hover hover:text-fg"
                }`}
            >
                {item.label}
            </button>
        );
    };

    return (
        <div className={`relative ${className}`} ref={wrapRef}>
            <button
                type="button"
                onClick={() => setOpen((o) => !o)}
                aria-haspopup="menu"
                aria-expanded={open}
                className="inline-flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-muted px-3 py-1.5 text-xs font-bold text-fg hover:bg-surface-hover transition cursor-pointer min-w-[120px] sm:min-w-[150px]"
            >
                <span className="truncate">{selectedLabel}</span>
                <FiChevronDown
                    size={13}
                    className={`text-amber-500 transition-transform shrink-0 ${open ? "rotate-180" : ""}`}
                />
            </button>

            {open && (
                <div
                    role="menu"
                    aria-label="Indices and F&O selector"
                    className={`fixed inset-x-3 top-auto mt-1.5 z-[65] sm:absolute sm:inset-x-auto sm:top-full sm:w-[348px] overflow-hidden rounded-xl border border-line bg-surface shadow-2xl ${
                        align === "right" ? "sm:right-0" : "sm:left-0"
                    }`}
                >
                    {/* NSE | BSE column headers */}
                    <div className="grid grid-cols-2 border-b border-line bg-surface-muted text-center text-[11px] font-bold tracking-wide text-fg-muted">
                        <div className="border-r border-line py-1.5">NSE</div>
                        <div className="py-1.5">BSE</div>
                    </div>

                    {/* Section 1: KEY INDICES */}
                    <div className="border-b border-line bg-surface-raised/60 py-1 text-center text-[10px] font-bold tracking-widest text-fg-subtle uppercase">
                        KEY INDICES
                    </div>
                    <div className="grid grid-cols-2 divide-x divide-line border-b border-line">
                        <div className="py-1">{KEY_INDICES_NSE.map(renderOption)}</div>
                        <div className="py-1">{KEY_INDICES_BSE.map(renderOption)}</div>
                    </div>

                    {/* Section 2: F&O STOCKS full-width bar */}
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => pick(FNO_STOCKS_OPTION)}
                        className={`w-full border-b border-line py-1.5 text-center text-[11px] font-bold tracking-widest uppercase transition cursor-pointer ${
                            selectedLabel === FNO_STOCKS_OPTION.label
                                ? "bg-emerald-600 text-white"
                                : "bg-surface-muted text-fg hover:bg-emerald-500/15 hover:text-emerald-600 dark:hover:text-emerald-400"
                        }`}
                    >
                        {FNO_STOCKS_OPTION.label}
                    </button>

                    {/* Section 3: SECTOR INDICES (scrollable 2-column) */}
                    <div className="border-b border-line bg-surface-raised/60 py-1 text-center text-[10px] font-bold tracking-widest text-fg-subtle uppercase">
                        SECTOR INDICES
                    </div>
                    <div className="grid grid-cols-2 divide-x divide-line max-h-[216px] overflow-y-auto">
                        <div className="py-1">{SECTOR_INDICES_NSE.map(renderOption)}</div>
                        <div className="py-1">{SECTOR_INDICES_BSE.map(renderOption)}</div>
                    </div>
                </div>
            )}
        </div>
    );
}
