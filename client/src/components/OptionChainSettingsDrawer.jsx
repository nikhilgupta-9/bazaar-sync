import React from "react";
// components/OptionChainSettingsDrawer.jsx
//
// Right-side slide-in drawer for Option Chain page settings.
// Matches StockMojo column customisation, presets, strikes range, and ATM distance options.

const STRIKE_RANGE_OPTIONS = [
    { label: "±10", value: 10 },
    { label: "±20", value: 20 },
    { label: "±30", value: 30 },
    { label: "All", value: null },
];

const PRESETS = [
    { id: "default", label: "Default" },
    { id: "greeks", label: "Greeks" },
    { id: "oiAnalysis", label: "OI & Vol" },
    { id: "all", label: "All Cols" },
];

const COLUMN_GROUPS = [
    {
        title: "Open Interest",
        items: [
            ["epm", "Expected Premium Move (EPM)"],
            ["buildup", "Buildup (Long/Short, Covering/Unwinding)"],
            ["oi", "Open Interest (OI)"],
            ["oiBars", "Visual OI Bars"],
            ["oiChange", "Change in OI"],
            ["showLots", "Display OI in Lots"],
        ],
    },
    {
        title: "Price & Volume",
        items: [
            ["volume", "Trading Volume"],
            ["buyersSellers", "Buyers/Sellers (Buy Qty / Sell Qty)"],
            ["showAtmDistance", "Strike ATM Distance Tag"],
        ],
    },
    {
        title: "Options Greeks",
        items: [
            ["iv", "Implied Volatility (IV)"],
            ["callDelta", "Call Delta (CallΔ)"],
            ["putDelta", "Put Delta (PutΔ)"],
            ["theta", "Theta (Decay)"],
            ["vega", "Vega (IV sensitivity)"],
            ["gamma", "Gamma (Delta rate)"],
        ],
    },
];

export default function OptionChainSettingsDrawer({
    open,
    onClose,
    market = "indian",
    columns,
    onToggleColumn,
    onApplyPreset,
    strikesAroundAtm,
    onStrikesAroundAtmChange,
    onReset,
}) {
    if (!open) return null;
    const isCrypto = market === "crypto";

    return (
        <>
            <div
                className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs transition-opacity"
                onClick={onClose}
                aria-hidden="true"
            />
            <aside
                className="fixed right-0 top-0 z-50 h-full w-full max-w-xs sm:max-w-sm overflow-y-auto bg-surface border-l border-line shadow-2xl flex flex-col"
                role="dialog"
                aria-modal="true"
                aria-label="Option chain settings"
            >
                {/* Header */}
                <div className="sticky top-0 z-10 border-b border-line bg-surface px-4 py-3.5 flex items-center justify-between">
                    <div>
                        <h2 className="text-sm font-bold text-fg">Chain Display Settings</h2>
                        <p className="text-micro text-fg-muted mt-0.5">
                            {isCrypto ? "Crypto Derivatives · BTC / ETH Options" : "NSE / BSE · F&O Stock & Indices"}
                        </p>
                    </div>
                    <button
                        onClick={onClose}
                        className="rounded-[5px] p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg transition-colors"
                        aria-label="Close settings"
                    >
                        ✕
                    </button>
                </div>

                {/* Content */}
                <div className="px-4 py-4 space-y-5 text-xs flex-1">
                    {/* Presets */}
                    <div>
                        <div className="mb-2 font-bold text-fg flex items-center justify-between">
                            <span>Quick Presets</span>
                            {onReset && (
                                <button
                                    onClick={onReset}
                                    className="text-micro font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                                >
                                    Reset to Default
                                </button>
                            )}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                            {PRESETS.map((p) => (
                                <button
                                    key={p.id}
                                    onClick={() => onApplyPreset(p.id)}
                                    className="rounded-[5px] border border-line bg-surface-raised px-2.5 py-1.5 font-semibold text-fg hover:bg-surface-hover hover:border-emerald-500/50 transition-all text-center cursor-pointer shadow-2xs"
                                >
                                    {p.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Visible Strike Ladder Range */}
                    <div>
                        <div className="mb-2 font-bold text-fg">Strikes Around ATM</div>
                        <div className="grid grid-cols-4 gap-1.5">
                            {STRIKE_RANGE_OPTIONS.map((o) => {
                                const active = strikesAroundAtm === o.value;
                                return (
                                    <button
                                        key={o.label}
                                        onClick={() => onStrikesAroundAtmChange(o.value)}
                                        className={`rounded-[5px] border py-1.5 text-xs font-bold transition-all cursor-pointer ${
                                            active
                                                ? "border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shadow-2xs"
                                                : "border-line bg-surface-raised text-fg-muted hover:text-fg hover:bg-surface-hover"
                                        }`}
                                    >
                                        {o.label}
                                    </button>
                                );
                            })}
                        </div>
                        <p className="text-micro text-fg-subtle mt-1.5">
                            Limits strikes visible above and below At-The-Money to keep the table compact.
                        </p>
                    </div>

                    {/* Column Visibility */}
                    <div className="space-y-4 pt-2 border-t border-line">
                        <div className="font-bold text-fg">Visible Columns</div>
                        {COLUMN_GROUPS.map((group) => (
                            <div key={group.title} className="space-y-1.5">
                                <div className="text-micro font-bold uppercase tracking-wider text-fg-subtle">
                                    {group.title}
                                </div>
                                <div className="rounded-[5px] border border-line bg-surface-raised/50 divide-y divide-line p-1">
                                    {group.items.map(([key, label]) => {
                                        const checked = !!columns[key];
                                        return (
                                            <label
                                                key={key}
                                                className="flex items-center justify-between px-2.5 py-1.5 cursor-pointer hover:bg-surface-hover rounded-[5px] transition-colors"
                                            >
                                                <span className="text-xs font-medium text-fg">{label}</span>
                                                <input
                                                    type="checkbox"
                                                    checked={checked}
                                                    onChange={() => onToggleColumn(key)}
                                                    className="h-4 w-4 rounded border-line text-emerald-600 focus:ring-emerald-500 accent-emerald-600 cursor-pointer"
                                                />
                                            </label>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Footer */}
                <div className="sticky bottom-0 border-t border-line bg-surface px-4 py-3">
                    <button
                        onClick={onClose}
                        className="w-full rounded-[5px] bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-2 text-xs shadow-xs transition-colors cursor-pointer"
                    >
                        Apply & Close
                    </button>
                </div>
            </aside>
        </>
    );
}
