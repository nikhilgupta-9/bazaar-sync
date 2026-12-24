import React, { useEffect, useRef, useState } from "react";
import { FiBarChart2, FiChevronDown, FiCrosshair, FiSettings, FiZap, FiX, FiTrash2 } from "react-icons/fi";
import LotsInput from "../strategy/LotsInput";
import OiBar from "../OiBar";
import StaleBadge from "../strategy/StaleBadge";
import { daysUntilExpiry } from "../../utils/blackScholes";
import { formatOi, formatPrice } from "../../utils/format";
import ThemeSelect from "../ThemeSelect";

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatExpiryShort(sqlDate) {
    if (!sqlDate) return "";
    const parts = String(sqlDate).slice(0, 10).split("-");
    if (parts.length < 3) return sqlDate;
    const [, m, d] = parts.map(Number);
    return `${d} ${MONTHS_SHORT[m - 1] || ""}`;
}

function formatDelta(value) {
    return value == null || Number.isNaN(value) ? "-" : Number(value).toFixed(2);
}

export default function PaperOptionChain({
    activeSymbol,
    isCrypto,
    chainData,
    chainError,
    displayChainRows,
    spotPrice,
    effectiveAtmStrike,
    strikeGap,
    lotSize,
    maxCeOi,
    maxPeOi,
    columns,
    toggleColumn,
    atmBasis,
    setAtmBasis,
    showAtmDistance,
    setShowAtmDistance,
    resetChainSettings,
    enabledColumnCount,
    totalColumnCount,
    strikeAsc,
    setStrikeAsc,
    changeExpiry,
    formatChainPrice,
    legsAt,
    netPositionAt,
    addLeg,
    updateLeg,
    updateQty,
    removeLeg,
    openDirectOrder,
    openPositions,
    onCloseRealPosition,
    closingPositionId,
    setChartModal,
    staleOpts,
    contractStaleness,
    chainScrollRef,
    atmRowRef,
    scrollToAtm,
    hasBasketLegs = false,
    futuresList = [],
    onAddFutureLeg,
    basketLegs = [],
}) {
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [futureDropdownOpen, setFutureDropdownOpen] = useState(false);
    const futureDropdownRef = useRef(null);
    // Touch/tap quick-action bottom sheet for mobile & tablet users (no hover required)
    const [tappedCell, setTappedCell] = useState(null); // { strike, right, row }

    useEffect(() => {
        if (!futureDropdownOpen) return;
        const onClickOutside = (e) => {
            if (futureDropdownRef.current && !futureDropdownRef.current.contains(e.target)) {
                setFutureDropdownOpen(false);
            }
        };
        document.addEventListener("mousedown", onClickOutside);
        return () => document.removeEventListener("mousedown", onClickOutside);
    }, [futureDropdownOpen]);

    useEffect(() => {
        if (!tappedCell && !settingsOpen && !futureDropdownOpen) return;
        const onKeyDown = (e) => {
            if (e.key === "Escape") {
                setTappedCell(null);
                setSettingsOpen(false);
                setFutureDropdownOpen(false);
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [tappedCell, settingsOpen, futureDropdownOpen]);

    // Find an already-OPEN real position (not just a draft basket leg) matching this
    // strike/right/side, so B/S can toggle into a "square off" action for it instead
    // of blindly adding another basket leg on top of a position that's already live.
    const findOpenPosition = (strikeNum, right, side) => {
        if (!Array.isArray(openPositions) || !openPositions.length) return null;
        const expiry = chainData?.selectedExpiry ? String(chainData.selectedExpiry).slice(0, 10) : null;
        return openPositions.find((p) => (
            String(p.symbol).toUpperCase() === String(activeSymbol).toUpperCase() &&
            (!expiry || String(p.expiry).slice(0, 10) === expiry) &&
            Number(p.strike) === strikeNum &&
            p.option_type === right &&
            p.side === side
        )) || null;
    };

    const renderActionButtons = (row, sideData, right) => {
        const sNum = Number(row.strike);
        const ltp = Number(sideData?.ltp || 0);
        const openLong = findOpenPosition(sNum, right, "long");
        const openShort = findOpenPosition(sNum, right, "short");
        const closingThis = (pos) => pos && String(closingPositionId) === String(pos.id);

        const handleBuyClick = (e) => {
            e.stopPropagation();
            if (openLong) {
                if (!closingThis(openLong)) onCloseRealPosition?.(openLong);
            } else {
                addLeg(row, right, "buy");
            }
            setTappedCell(null);
        };
        const handleSellClick = (e) => {
            e.stopPropagation();
            if (openShort) {
                if (!closingThis(openShort)) onCloseRealPosition?.(openShort);
            } else {
                addLeg(row, right, "sell");
            }
            setTappedCell(null);
        };

        return (
            <div className="flex items-center justify-center gap-1">
                <button
                    type="button"
                    onClick={handleBuyClick}
                    disabled={closingThis(openLong)}
                    className={`rounded-md px-2 py-1 text-micro font-extrabold transition cursor-pointer disabled:opacity-50 disabled:cursor-wait ${
                        openLong
                            ? "bg-surface-raised border border-emerald-600 text-emerald-600 hover:bg-emerald-600 hover:text-white"
                            : "bg-emerald-600 text-white hover:bg-emerald-700"
                    }`}
                    title={openLong ? "Square off this open BUY position" : "Add BUY leg to strategy basket"}
                >
                    {closingThis(openLong) ? "…" : openLong ? <FiX size={11} /> : "B"}
                </button>
                <button
                    type="button"
                    onClick={handleSellClick}
                    disabled={closingThis(openShort)}
                    className={`rounded-md px-2 py-1 text-micro font-extrabold transition cursor-pointer disabled:opacity-50 disabled:cursor-wait ${
                        openShort
                            ? "bg-surface-raised border border-rose-600 text-rose-600 hover:bg-rose-600 hover:text-white"
                            : "bg-rose-600 text-white hover:bg-rose-700"
                    }`}
                    title={openShort ? "Square off this open SELL position" : "Add SELL leg to strategy basket"}
                >
                    {closingThis(openShort) ? "…" : openShort ? <FiX size={11} /> : "S"}
                </button>
                <button
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        openDirectOrder(sNum, right, "buy", ltp);
                        setTappedCell(null);
                    }}
                    className="rounded-md bg-surface-raised border border-line text-fg hover:bg-surface-hover px-1.5 py-1 text-micro font-extrabold transition cursor-pointer"
                    title="Direct Paper Order"
                >
                    <FiZap size={11} />
                </button>
                <button
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        setChartModal({ strike: row.strike, right });
                        setTappedCell(null);
                    }}
                    className="rounded-md border border-line bg-surface px-1.5 py-1 text-fg-muted hover:text-fg hover:bg-surface-hover transition cursor-pointer"
                    title="Contract Chart"
                >
                    <FiBarChart2 size={11} />
                </button>
            </div>
        );
    };

    return (
        <div className="flex flex-col w-full">
            {/* Option Chain Top Banner */}
            <div className="relative mb-2 rounded-xl border border-line bg-surface shadow-xs overflow-visible">
                {/* Row 1: SPOT, VIX, FUT */}
                <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2 text-xs">
                    {chainData ? (
                        <div className="flex items-center gap-2 sm:gap-3 flex-wrap min-w-0">
                            <div className="flex items-center gap-1">
                                <span className="text-fg-subtle font-semibold text-label">SPOT:</span>
                                <span className="font-mono font-extrabold text-fg tabular-nums">
                                    {formatChainPrice(chainData.spotPrice)}
                                </span>
                                {chainData.spotChangePercent != null && (
                                    <span className={`text-label font-bold font-mono tabular-nums ${chainData.spotChangePercent >= 0 ? "text-up" : "text-down"}`}>
                                        {chainData.spotChangePercent >= 0 ? "+" : ""}{Number(chainData.spotChangePercent).toFixed(2)}%
                                    </span>
                                )}
                            </div>
                            {!isCrypto && (
                                <>
                                    <div className="h-3 w-px bg-line" />
                                    <div>
                                        <span className="text-fg-subtle font-semibold text-label">VIX: </span>
                                        <span className="font-mono font-bold text-fg tabular-nums">
                                            {chainData.vix != null ? Number(chainData.vix).toFixed(2) : "—"}
                                        </span>
                                    </div>
                                </>
                            )}
                            {!isCrypto && (futuresList.length > 0 || chainData.futurePrice != null) && (
                                <>
                                    <div className="h-3 w-px bg-line" />
                                    <div ref={futureDropdownRef} className="relative">
                                        <button
                                            type="button"
                                            onClick={() => setFutureDropdownOpen((v) => !v)}
                                            aria-expanded={futureDropdownOpen}
                                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 border text-label font-semibold transition cursor-pointer ${
                                                basketLegs.some((l) => l.type === "FUT")
                                                    ? "border-sky-500/60 bg-sky-500/15 text-sky-700 dark:text-sky-300"
                                                    : "border-line bg-surface-raised text-fg hover:bg-surface-hover"
                                            }`}
                                            title="Click to Buy / Sell Futures contracts"
                                        >
                                            <span className="text-fg-subtle">
                                                FUT{(chainData.futureExpiry || futuresList[0]?.expiry) ? ` (${formatExpiryShort(chainData.futureExpiry || futuresList[0]?.expiry)})` : ""}:
                                            </span>
                                            <span className="font-mono font-bold text-fg tabular-nums">
                                                {formatPrice(futuresList[0]?.price ?? chainData.futurePrice)}
                                            </span>
                                            <FiChevronDown size={12} className={`text-fg-subtle transition-transform ${futureDropdownOpen ? "rotate-180 text-sky-500" : ""}`} />
                                        </button>

                                        {futureDropdownOpen && (
                                            <div className="fixed inset-x-3 top-36 sm:inset-auto sm:absolute sm:left-0 sm:top-full z-40 sm:mt-1.5 sm:w-[300px] rounded-xl border border-line bg-surface p-2 shadow-2xl text-xs space-y-1.5">
                                                <div className="flex items-center justify-between px-1.5 pb-1 border-b border-line">
                                                    <span className="font-bold text-fg">{activeSymbol} Futures</span>
                                                    <span className="text-[10px] text-fg-muted">Near / Next / Far</span>
                                                </div>
                                                {(futuresList.length > 0
                                                    ? futuresList
                                                    : [{ expiry: chainData.futureExpiry || chainData.selectedExpiry, price: Number(chainData.futurePrice) }]
                                                ).map((fut, idx) => {
                                                    const futLeg = basketLegs.find((l) => l.type === "FUT" && l.expiry === fut.expiry);
                                                    const monthLabel = idx === 0 ? "Near" : idx === 1 ? "Next" : "Far";
                                                    return (
                                                        <div
                                                            key={fut.expiry || idx}
                                                            className="flex items-center justify-between gap-2 rounded-lg px-2 py-2 hover:bg-surface-hover transition"
                                                        >
                                                            <div className="min-w-0">
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className="font-bold text-fg">{formatExpiryShort(fut.expiry)}</span>
                                                                    <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[10px] font-semibold text-fg-muted">
                                                                        {monthLabel}
                                                                    </span>
                                                                </div>
                                                                <div className="font-mono font-bold text-fg tabular-nums text-[11px]">
                                                                    {formatPrice(fut.price)}
                                                                </div>
                                                            </div>
                                                            <div className="flex items-center gap-1 shrink-0">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        onAddFutureLeg?.("buy", fut.expiry, fut.price);
                                                                        setFutureDropdownOpen(false);
                                                                    }}
                                                                    className={`rounded-md px-2 py-1 text-[10px] font-extrabold transition cursor-pointer ${
                                                                        futLeg?.action === "buy"
                                                                            ? "bg-emerald-700 text-white ring-1 ring-emerald-400"
                                                                            : "bg-emerald-600 hover:bg-emerald-700 text-white"
                                                                    }`}
                                                                    title="Add Buy Future to basket"
                                                                >
                                                                    B
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        onAddFutureLeg?.("sell", fut.expiry, fut.price);
                                                                        setFutureDropdownOpen(false);
                                                                    }}
                                                                    className={`rounded-md px-2 py-1 text-[10px] font-extrabold transition cursor-pointer ${
                                                                        futLeg?.action === "sell"
                                                                            ? "bg-rose-700 text-white ring-1 ring-rose-400"
                                                                            : "bg-rose-600 hover:bg-rose-700 text-white"
                                                                    }`}
                                                                    title="Add Sell Future to basket"
                                                                >
                                                                    S
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        openDirectOrder(0, "FUT", "buy", fut.price, fut.expiry);
                                                                        setFutureDropdownOpen(false);
                                                                    }}
                                                                    className="rounded-md border border-line bg-surface-raised hover:bg-surface-hover px-1.5 py-1 text-fg transition cursor-pointer"
                                                                    title="Direct Future Paper Order"
                                                                >
                                                                    <FiZap size={11} />
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setChartModal({ strike: null, right: "FUT", expiry: fut.expiry, price: fut.price });
                                                                        setFutureDropdownOpen(false);
                                                                    }}
                                                                    className="rounded-md border border-line bg-surface hover:bg-surface-hover px-1.5 py-1 text-fg-muted hover:text-fg transition cursor-pointer"
                                                                    title="Future Chart"
                                                                >
                                                                    <FiBarChart2 size={11} />
                                                                </button>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                </>
                            )}
                            {isCrypto && (
                                <>
                                    <div className="h-3 w-px bg-line" />
                                    <span className="inline-flex items-center gap-1.5 text-label font-extrabold text-amber-500">
                                        <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
                                        <span>24/7 Live Feed</span>
                                    </span>
                                </>
                            )}
                        </div>
                    ) : (
                        <span className="text-fg-muted">Loading live chain…</span>
                    )}
                </div>

                {/* Row 2: Expiry Dropdown + Tap hint + Settings Cog */}
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-surface-muted rounded-b-xl">
                    <div className="flex items-center gap-2 min-w-0">
                        {chainData?.expiries && chainData.expiries.length > 0 ? (
                            <ThemeSelect
                                value={chainData.selectedExpiry || ""}
                                onChange={(e) => changeExpiry(activeSymbol, e.target.value)}
                                className="shrink-0 rounded-lg border border-line bg-surface px-2.5 py-1 text-label font-bold text-fg"
                                aria-label="Select option expiry"
                            >
                                {chainData.expiries.map((exp) => (
                                    <option key={exp} value={exp}>
                                        {formatExpiryShort(exp)} ({daysUntilExpiry(exp)}d)
                                    </option>
                                ))}
                            </ThemeSelect>
                        ) : (
                            <div className="text-xs font-bold text-fg">Option Chain</div>
                        )}
                        <span className="text-micro text-fg-subtle">
                            <span className="sm:hidden">Tap any strike to Buy / Sell</span>
                            <span className="hidden sm:inline">Tap any LTP to Buy / Sell / Order</span>
                        </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0 relative">
                        <button
                            type="button"
                            onClick={() => setSettingsOpen((v) => !v)}
                            className="rounded-lg min-h-[34px] min-w-[34px] flex items-center justify-center p-1.5 text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer transition"
                            aria-label="Option chain settings"
                            aria-expanded={settingsOpen}
                        >
                            <FiSettings size={15} />
                        </button>

                        {settingsOpen && (
                            <>
                                <div className="fixed inset-0 z-20" onClick={() => setSettingsOpen(false)} />
                                <div className="absolute right-0 top-full z-30 mt-1 w-72 max-w-[calc(100vw-1.5rem)] rounded-xl border border-line bg-surface text-fg p-3.5 shadow-2xl text-xs space-y-3">
                                    <div className="flex items-center justify-between">
                                        <span className="font-bold">Chain Settings</span>
                                        <span className="text-label text-fg-muted">{enabledColumnCount}/{totalColumnCount} columns</span>
                                    </div>

                                    <div>
                                        <div className="mb-1.5 font-semibold text-fg-muted">ATM Based On</div>
                                        <div className="flex gap-3">
                                            {[["spot", "Spot"], ["future", "Future"], ["synth", "Synth"]].map(([key, label]) => (
                                                <label key={key} className="flex items-center gap-1 cursor-pointer">
                                                    <input type="radio" name="atmBasis" checked={atmBasis === key} onChange={() => setAtmBasis(key)} className="accent-emerald-600" />
                                                    <span>{label}</span>
                                                </label>
                                            ))}
                                        </div>
                                    </div>

                                    <label className="flex items-center justify-between cursor-pointer">
                                        <span className="font-semibold text-fg-muted">ATM Distance</span>
                                        <input type="checkbox" checked={showAtmDistance} onChange={() => setShowAtmDistance((v) => !v)} className="accent-emerald-600" />
                                    </label>

                                    <div>
                                        <div className="mb-1.5 font-semibold text-fg-muted">Open Interest</div>
                                        <div className="flex gap-3">
                                            <label className="flex items-center gap-1 cursor-pointer">
                                                <input type="checkbox" checked={columns.oi} onChange={() => toggleColumn("oi")} className="accent-emerald-600" /> OI
                                            </label>
                                            <label className="flex items-center gap-1 cursor-pointer">
                                                <input type="checkbox" checked={columns.lot} onChange={() => toggleColumn("lot")} className="accent-emerald-600" /> Lot
                                            </label>
                                        </div>
                                    </div>

                                    <div>
                                        <div className="mb-1.5 font-semibold text-fg-muted">Delta &amp; IV</div>
                                        <div className="flex gap-3">
                                            <label className="flex items-center gap-1 cursor-pointer">
                                                <input type="checkbox" checked={columns.callDelta} onChange={() => toggleColumn("callDelta")} className="accent-emerald-600" /> Call Δ
                                            </label>
                                            <label className="flex items-center gap-1 cursor-pointer">
                                                <input type="checkbox" checked={columns.putDelta} onChange={() => toggleColumn("putDelta")} className="accent-emerald-600" /> Put Δ
                                            </label>
                                            <label className="flex items-center gap-1 cursor-pointer">
                                                <input type="checkbox" checked={columns.iv} onChange={() => toggleColumn("iv")} className="accent-emerald-600" /> IV
                                            </label>
                                        </div>
                                    </div>

                                    <div>
                                        <div className="mb-1.5 font-semibold text-fg-muted">Greeks</div>
                                        <div className="flex gap-3">
                                            <label className="flex items-center gap-1 cursor-pointer">
                                                <input type="checkbox" checked={columns.theta} onChange={() => toggleColumn("theta")} className="accent-emerald-600" /> Theta
                                            </label>
                                            <label className="flex items-center gap-1 cursor-pointer">
                                                <input type="checkbox" checked={columns.vega} onChange={() => toggleColumn("vega")} className="accent-emerald-600" /> Vega
                                            </label>
                                            <label className="flex items-center gap-1 cursor-pointer">
                                                <input type="checkbox" checked={columns.gamma} onChange={() => toggleColumn("gamma")} className="accent-emerald-600" /> Gamma
                                            </label>
                                        </div>
                                    </div>

                                    <button type="button" onClick={resetChainSettings} className="text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer">
                                        Reset to defaults
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            </div>

            {chainError && (
                <div className="mb-2 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-down">
                    {chainError}
                </div>
            )}

            {/* Desktop / Tablet Inline Quick Strike Bar (hidden on mobile where bottom sheet renders) */}
            {tappedCell && (
                <div className="hidden md:flex mb-2 items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-950/40 px-3 py-2 text-xs">
                    <div className="font-bold text-fg truncate">
                        <span>{activeSymbol} {tappedCell.strike} {tappedCell.right}</span>
                        <span className="ml-2 font-mono text-fg-muted">
                            {formatChainPrice(tappedCell.right === "CE" ? tappedCell.row.ce?.ltp : tappedCell.row.pe?.ltp)}
                        </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                        {renderActionButtons(tappedCell.row, tappedCell.right === "CE" ? tappedCell.row.ce : tappedCell.row.pe, tappedCell.right)}
                        <button
                            type="button"
                            onClick={() => setTappedCell(null)}
                            className="p-1 text-fg-muted hover:text-fg cursor-pointer"
                            aria-label="Close quick strike bar"
                        >
                            <FiX size={14} />
                        </button>
                    </div>
                </div>
            )}

            {/* Dhan-Style Mobile Quick-Trade Bottom Sheet (< md) */}
            {tappedCell && (() => {
                const sNum = Number(tappedCell.strike);
                const right = tappedCell.right;
                const row = tappedCell.row;
                const sideData = right === "CE" ? row.ce : row.pe;
                const ltp = Number(sideData?.ltp || 0);
                const openLong = findOpenPosition(sNum, right, "long");
                const openShort = findOpenPosition(sNum, right, "short");
                const existingLeg = legsAt(sNum, right)[0] || null;
                const closingThis = (pos) => pos && String(closingPositionId) === String(pos.id);

                return (
                    <div
                        className="md:hidden fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-xs"
                        onClick={() => setTappedCell(null)}
                    >
                        <div
                            role="dialog"
                            aria-modal="true"
                            aria-labelledby="mobile-strike-sheet-title"
                            onClick={(e) => e.stopPropagation()}
                            className="w-full rounded-t-2xl border-t border-line bg-surface px-4 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl space-y-3.5 text-xs"
                        >
                            <div className="w-10 h-1 rounded-full bg-line mx-auto" />

                            <div className="flex items-start justify-between gap-3">
                                <div>
                                    <div className="flex items-center gap-2">
                                        <h3 id="mobile-strike-sheet-title" className="text-base font-bold text-fg">
                                            {activeSymbol} {sNum}
                                        </h3>
                                        <span className={`px-2 py-0.5 rounded-md text-micro font-bold uppercase ${
                                            right === "CE"
                                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                                : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                        }`}>
                                            {right === "CE" ? "CALL (CE)" : "PUT (PE)"}
                                        </span>
                                    </div>
                                    <div className="mt-1 flex items-center gap-3 text-label text-fg-muted font-mono tabular-nums">
                                        <span>LTP: <strong className="text-fg">{formatChainPrice(sideData?.ltp)}</strong></span>
                                        {sideData?.iv != null && <span>IV: <strong className="text-fg">{Number(sideData.iv).toFixed(1)}%</strong></span>}
                                        {sideData?.delta != null && <span>Δ: <strong className="text-fg">{formatDelta(sideData.delta)}</strong></span>}
                                        {sideData?.oi != null && <span>OI: <strong className="text-fg">{formatOi(sideData.oi)}</strong></span>}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setTappedCell(null)}
                                    aria-label="Close strike action sheet"
                                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-fg-muted hover:bg-surface-hover hover:text-fg cursor-pointer"
                                >
                                    <FiX size={18} />
                                </button>
                            </div>

                            {existingLeg && (
                                <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-50/50 dark:bg-emerald-950/30 px-3 py-2.5">
                                    <div className="font-semibold text-fg">
                                        In Basket:{" "}
                                        <span className={existingLeg.action === "buy" ? "text-up font-bold" : "text-down font-bold"}>
                                            {existingLeg.action === "buy" ? "BUY" : "SELL"} {existingLeg.qty} {existingLeg.qty === 1 ? "Lot" : "Lots"}
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <LotsInput
                                            value={existingLeg.qty}
                                            onChange={(n) => updateQty(existingLeg.id, n)}
                                            onDecrementAtMin={() => {
                                                removeLeg(existingLeg.id);
                                                setTappedCell(null);
                                            }}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => {
                                                removeLeg(existingLeg.id);
                                                setTappedCell(null);
                                            }}
                                            aria-label="Remove leg from basket"
                                            className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-down cursor-pointer"
                                        >
                                            <FiTrash2 size={14} />
                                        </button>
                                    </div>
                                </div>
                            )}

                            {/* Primary Dhan BUY / SELL Basket Actions */}
                            <div className="grid grid-cols-2 gap-2.5">
                                <button
                                    type="button"
                                    disabled={closingThis(openLong)}
                                    onClick={() => {
                                        if (openLong) {
                                            if (!closingThis(openLong)) onCloseRealPosition?.(openLong);
                                        } else {
                                            addLeg(row, right, "buy");
                                        }
                                        setTappedCell(null);
                                    }}
                                    className="min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm transition cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
                                >
                                    <span>{closingThis(openLong) ? "Squaring Off…" : openLong ? "Square Off BUY" : existingLeg?.action === "buy" ? "Remove BUY Leg" : "+ BUY (Basket)"}</span>
                                </button>
                                <button
                                    type="button"
                                    disabled={closingThis(openShort)}
                                    onClick={() => {
                                        if (openShort) {
                                            if (!closingThis(openShort)) onCloseRealPosition?.(openShort);
                                        } else {
                                            addLeg(row, right, "sell");
                                        }
                                        setTappedCell(null);
                                    }}
                                    className="min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-sm transition cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
                                >
                                    <span>{closingThis(openShort) ? "Squaring Off…" : openShort ? "Square Off SELL" : existingLeg?.action === "sell" ? "Remove SELL Leg" : "+ SELL (Basket)"}</span>
                                </button>
                            </div>

                            {/* Secondary Actions: Direct Instant Order + Contract Chart */}
                            <div className="grid grid-cols-2 gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => {
                                        openDirectOrder(sNum, right, "buy", ltp);
                                        setTappedCell(null);
                                    }}
                                    className="min-h-[42px] rounded-xl border border-line bg-surface-raised hover:bg-surface-hover text-fg font-bold text-xs transition cursor-pointer flex items-center justify-center gap-1.5"
                                >
                                    <FiZap size={14} className="text-emerald-600 dark:text-emerald-400" />
                                    <span>Instant Order</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setChartModal({ strike: row.strike, right });
                                        setTappedCell(null);
                                    }}
                                    className="min-h-[42px] rounded-xl border border-line bg-surface-raised hover:bg-surface-hover text-fg font-bold text-xs transition cursor-pointer flex items-center justify-center gap-1.5"
                                >
                                    <FiBarChart2 size={14} className="text-fg-muted" />
                                    <span>Contract Chart</span>
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Option Chain Table */}
            {chainData && chainData.rows && (
                <div className="relative">
                    <div
                        ref={chainScrollRef}
                        tabIndex={0}
                        role="region"
                        aria-label={`${activeSymbol} live option chain`}
                        className={`${hasBasketLegs ? "max-h-[54dvh]" : "max-h-[64dvh]"} sm:max-h-[72vh] xl:max-h-[76vh] w-full max-w-full overflow-x-auto overflow-y-auto rounded-xl border border-line bg-surface shadow-xs`}
                    >
                        <table className="w-full min-w-[320px] sm:min-w-[420px] border-collapse text-xs">
                            <thead className="sticky top-0 bg-surface-muted border-b border-line z-20 shadow-xs">
                                {/* Dhan-style CALLS | STRIKE | PUTS super-header */}
                                <tr className="border-b border-line text-micro font-bold uppercase tracking-wider bg-surface-muted">
                                    <th
                                        colSpan={
                                            1 +
                                            (columns.oi ? 1 : 0) +
                                            (columns.iv ? 1 : 0) +
                                            (columns.gamma ? 1 : 0) +
                                            (columns.vega ? 1 : 0) +
                                            (columns.theta ? 1 : 0)
                                        }
                                        className={`py-1.5 px-2 text-center text-up bg-surface-muted ${columns.callDelta ? "sm:hidden" : ""}`}
                                    >
                                        CALLS
                                    </th>
                                    {columns.callDelta && (
                                        <th
                                            colSpan={
                                                2 +
                                                (columns.oi ? 1 : 0) +
                                                (columns.iv ? 1 : 0) +
                                                (columns.gamma ? 1 : 0) +
                                                (columns.vega ? 1 : 0) +
                                                (columns.theta ? 1 : 0)
                                            }
                                            className="hidden sm:table-cell py-1.5 px-2 text-center text-up bg-surface-muted"
                                        >
                                            CALLS
                                        </th>
                                    )}
                                    <th className="py-1.5 px-1.5 text-center text-fg-subtle bg-surface-raised border-x border-line">
                                        STRIKE
                                    </th>
                                    <th
                                        colSpan={
                                            1 +
                                            (columns.oi ? 1 : 0) +
                                            (columns.iv ? 1 : 0) +
                                            (columns.gamma ? 1 : 0) +
                                            (columns.vega ? 1 : 0) +
                                            (columns.theta ? 1 : 0)
                                        }
                                        className={`py-1.5 px-2 text-center text-down bg-surface-muted ${columns.putDelta ? "sm:hidden" : ""}`}
                                    >
                                        PUTS
                                    </th>
                                    {columns.putDelta && (
                                        <th
                                            colSpan={
                                                2 +
                                                (columns.oi ? 1 : 0) +
                                                (columns.iv ? 1 : 0) +
                                                (columns.gamma ? 1 : 0) +
                                                (columns.vega ? 1 : 0) +
                                                (columns.theta ? 1 : 0)
                                            }
                                            className="hidden sm:table-cell py-1.5 px-2 text-center text-down bg-surface-muted"
                                        >
                                            PUTS
                                        </th>
                                    )}
                                </tr>
                                <tr className="text-fg-subtle text-micro font-bold uppercase tracking-wider bg-surface-muted">
                                    {columns.theta && <th className="px-1.5 py-2 text-center">Theta</th>}
                                    {columns.vega && <th className="px-1.5 py-2 text-center">Vega</th>}
                                    {columns.gamma && <th className="px-1.5 py-2 text-center">Gamma</th>}
                                    {columns.iv && <th className="px-1.5 py-2 text-center">IV</th>}
                                    {columns.callDelta && <th className="hidden sm:table-cell px-1.5 py-2 text-center">Call Δ</th>}
                                    <th className="px-1.5 sm:px-2 py-2 text-right">Call LTP</th>
                                    {columns.oi && <th className="px-1 sm:px-1.5 py-2 text-right">OI{columns.lot ? "/Lot" : ""}</th>}
                                    <th
                                        className="py-2 px-1 sm:px-1.5 text-center font-bold text-fg bg-surface-raised border-x border-line cursor-pointer select-none"
                                        onClick={() => setStrikeAsc((v) => !v)}
                                        title="Sort strikes"
                                    >
                                        Strike {strikeAsc ? "↑" : "↓"}
                                    </th>
                                    {columns.oi && <th className="px-1 sm:px-1.5 py-2 text-left">OI{columns.lot ? "/Lot" : ""}</th>}
                                    <th className="px-1.5 sm:px-2 py-2 text-left">Put LTP</th>
                                    {columns.putDelta && <th className="hidden sm:table-cell px-1.5 py-2 text-center">Put Δ</th>}
                                    {columns.iv && <th className="px-1.5 py-2 text-center">IV</th>}
                                    {columns.gamma && <th className="px-1.5 py-2 text-center">Gamma</th>}
                                    {columns.vega && <th className="px-1.5 py-2 text-center">Vega</th>}
                                    {columns.theta && <th className="px-1.5 py-2 text-center">Theta</th>}
                                </tr>
                            </thead>
                            <tbody>
                                {displayChainRows.map((row) => {
                                    const sNum = Number(row.strike);
                                    const ceItm = spotPrice ? sNum < spotPrice : false;
                                    const peItm = spotPrice ? sNum > spotPrice : false;
                                    const isAtm = sNum === effectiveAtmStrike;
                                    const atmOffset = effectiveAtmStrike != null ? Math.round((sNum - effectiveAtmStrike) / strikeGap) : 0;
                                    const lotsCount = lotSize ? Math.round((Number(row.ce?.oi) || 0) / lotSize) : null;
                                    const putLotsCount = lotSize ? Math.round((Number(row.pe?.oi) || 0) / lotSize) : null;

                                    const ceLeg = legsAt(sNum, "CE")[0] || null;
                                    const peLeg = legsAt(sNum, "PE")[0] || null;
                                    const ceNet = netPositionAt(sNum, "CE");
                                    const peNet = netPositionAt(sNum, "PE");
                                    const ceStale = contractStaleness(row.ce, staleOpts);
                                    const peStale = contractStaleness(row.pe, staleOpts);
                                    const ceAge = staleOpts.now - (row.ce?._tickAt || 0);
                                    const peAge = staleOpts.now - (row.pe?._tickAt || 0);
                                    const hasActiveLeg = ceLeg != null || peLeg != null;

                                    return (
                                        <tr
                                            key={row.strike}
                                            ref={isAtm ? atmRowRef : null}
                                            className={`border-b border-line transition-colors ${
                                                hasActiveLeg
                                                    ? "bg-emerald-50/70 dark:bg-emerald-950/30 font-semibold"
                                                    : "hover:bg-surface-hover"
                                            } ${isAtm ? "relative z-[1] ring-1 ring-inset ring-emerald-500/70" : ""}`}
                                        >
                                            {columns.theta && <td className="px-1.5 py-1.5 text-center tabular-nums text-fg-subtle">{row.ce?.theta ?? "-"}</td>}
                                            {columns.vega && <td className="px-1.5 py-1.5 text-center tabular-nums text-fg-subtle">{row.ce?.vega ?? "-"}</td>}
                                            {columns.gamma && <td className="px-1.5 py-1.5 text-center tabular-nums text-fg-subtle">{row.ce?.gamma ?? "-"}</td>}
                                            {columns.iv && <td className="px-1.5 py-1.5 text-center tabular-nums text-fg-subtle">{row.ce?.iv ?? "-"}</td>}
                                            {columns.callDelta && (
                                                <td className={`hidden sm:table-cell px-1.5 py-1.5 text-center tabular-nums text-fg-muted ${ceItm ? "bg-amber-50/50 dark:bg-amber-950/15" : ""}`}>
                                                    {formatDelta(row.ce?.delta)}
                                                    <StaleBadge stale={ceStale.greeksStale} ageMs={staleOpts.now - staleOpts.dataLoadedAt} />
                                                </td>
                                            )}

                                            {/* CALL LTP & ACTIONS */}
                                            <td
                                                onClick={() => row.ce && setTappedCell({ strike: sNum, right: "CE", row })}
                                                className={`group px-1.5 sm:px-2 py-2 sm:py-1.5 text-right tabular-nums relative cursor-pointer ${ceItm ? "bg-amber-50/50 dark:bg-amber-950/15" : ""}`}
                                            >
                                                {ceLeg ? (
                                                    <div className="flex flex-col items-end justify-center py-0.5 gap-0.5">
                                                        <div className="flex items-center gap-1">
                                                            <span className={`text-micro font-bold px-1 rounded-full border bg-surface leading-tight ${ceLeg.action === "buy" ? "border-emerald-500 text-up" : "border-rose-500 text-down"}`}>
                                                                {ceLeg.action === "buy" ? `+${ceLeg.qty}` : `-${ceLeg.qty}`}
                                                            </span>
                                                            <span className="font-bold text-fg font-mono tabular-nums text-xs">
                                                                {formatChainPrice(row.ce?.ltp)}
                                                            </span>
                                                            <div className="hidden sm:flex items-center gap-0.5 ml-0.5">
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => { e.stopPropagation(); updateLeg(ceLeg.id, { action: "buy" }); }}
                                                                    className={`rounded px-1.5 py-0.5 text-micro font-extrabold cursor-pointer ${ceLeg.action === "buy" ? "bg-emerald-600 text-white" : "border border-emerald-500 text-up"}`}
                                                                >
                                                                    B
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => { e.stopPropagation(); updateLeg(ceLeg.id, { action: "sell" }); }}
                                                                    className={`rounded px-1.5 py-0.5 text-micro font-extrabold cursor-pointer ${ceLeg.action === "sell" ? "bg-rose-600 text-white" : "border border-rose-500 text-down"}`}
                                                                >
                                                                    S
                                                                </button>
                                                            </div>
                                                        </div>
                                                        <div className="flex items-center gap-1">
                                                            <div className="flex sm:hidden items-center gap-0.5">
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => { e.stopPropagation(); updateLeg(ceLeg.id, { action: "buy" }); }}
                                                                    className={`rounded px-1 py-0.5 text-micro font-bold cursor-pointer ${ceLeg.action === "buy" ? "bg-emerald-600 text-white" : "border border-emerald-500 text-up"}`}
                                                                >
                                                                    B
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => { e.stopPropagation(); updateLeg(ceLeg.id, { action: "sell" }); }}
                                                                    className={`rounded px-1 py-0.5 text-micro font-bold cursor-pointer ${ceLeg.action === "sell" ? "bg-rose-600 text-white" : "border border-rose-500 text-down"}`}
                                                                >
                                                                    S
                                                                </button>
                                                            </div>
                                                            <LotsInput
                                                                size="xs"
                                                                value={ceLeg.qty}
                                                                onChange={(n) => updateQty(ceLeg.id, n)}
                                                                onDecrementAtMin={() => removeLeg(ceLeg.id)}
                                                            />
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <>
                                                        {ceNet !== 0 && (
                                                            <span className={`absolute -top-0.5 right-0.5 z-[1] rounded-full border bg-surface px-1 text-micro font-bold leading-tight ${ceNet > 0 ? "border-emerald-500 text-up" : "border-rose-500 text-down"}`}>
                                                                {ceNet > 0 ? `+${ceNet}` : ceNet}
                                                            </span>
                                                        )}
                                                        <span className="font-mono tabular-nums font-semibold text-fg xl:group-hover:invisible">
                                                            {formatChainPrice(row.ce?.ltp)}
                                                            <StaleBadge stale={ceStale.priceStale} ageMs={ceAge} />
                                                        </span>
                                                        <div className="hidden xl:flex invisible group-hover:visible absolute inset-0 items-center justify-center bg-surface/95">
                                                            {renderActionButtons(row, row.ce, "CE")}
                                                        </div>
                                                    </>
                                                )}
                                            </td>

                                            {columns.oi && (
                                                <td className={`relative p-0 tabular-nums ${ceItm ? "bg-amber-50/50 dark:bg-amber-950/15" : ""}`}>
                                                    <OiBar value={row.ce?.oi} max={maxCeOi} side="ce" />
                                                    {columns.lot && <div className="px-1 pb-0.5 text-micro text-fg-subtle text-right">{lotsCount ?? "-"}</div>}
                                                </td>
                                            )}

                                            {/* STRIKE PRICE */}
                                            <td className="py-1.5 px-1.5 text-center font-bold text-fg bg-surface-muted border-x border-line text-xs tabular-nums font-mono">
                                                {isAtm ? (
                                                    <span className="inline-block px-2 py-0.5 rounded-full font-extrabold bg-emerald-600 text-white shadow-xs">
                                                        {row.strike}
                                                    </span>
                                                ) : (
                                                    row.strike
                                                )}
                                                {showAtmDistance && (
                                                    <div className="text-micro font-sans font-normal text-fg-subtle">
                                                        {atmOffset === 0 ? "ATM" : `ATM${atmOffset > 0 ? "+" : ""}${atmOffset}`}
                                                    </div>
                                                )}
                                            </td>

                                            {columns.oi && (
                                                <td className={`relative p-0 tabular-nums ${peItm ? "bg-amber-50/50 dark:bg-amber-950/15" : ""}`}>
                                                    <OiBar value={row.pe?.oi} max={maxPeOi} side="pe" />
                                                    {columns.lot && <div className="px-1 pb-0.5 text-micro text-fg-subtle">{putLotsCount ?? "-"}</div>}
                                                </td>
                                            )}

                                            {/* PUT LTP & ACTIONS */}
                                            <td
                                                onClick={() => row.pe && setTappedCell({ strike: sNum, right: "PE", row })}
                                                className={`group px-1.5 sm:px-2 py-2 sm:py-1.5 text-left tabular-nums relative cursor-pointer ${peItm ? "bg-amber-50/50 dark:bg-amber-950/15" : ""}`}
                                            >
                                                {peLeg ? (
                                                    <div className="flex flex-col items-start justify-center py-0.5 gap-0.5">
                                                        <div className="flex items-center gap-1">
                                                            <div className="hidden sm:flex items-center gap-0.5 mr-0.5">
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => { e.stopPropagation(); updateLeg(peLeg.id, { action: "buy" }); }}
                                                                    className={`rounded px-1.5 py-0.5 text-micro font-extrabold cursor-pointer ${peLeg.action === "buy" ? "bg-emerald-600 text-white" : "border border-emerald-500 text-up"}`}
                                                                >
                                                                    B
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => { e.stopPropagation(); updateLeg(peLeg.id, { action: "sell" }); }}
                                                                    className={`rounded px-1.5 py-0.5 text-micro font-extrabold cursor-pointer ${peLeg.action === "sell" ? "bg-rose-600 text-white" : "border border-rose-500 text-down"}`}
                                                                >
                                                                    S
                                                                </button>
                                                            </div>
                                                            <span className="font-bold text-fg font-mono tabular-nums text-xs">
                                                                {formatChainPrice(row.pe?.ltp)}
                                                            </span>
                                                            <span className={`text-micro font-bold px-1 rounded-full border bg-surface leading-tight ${peLeg.action === "buy" ? "border-emerald-500 text-up" : "border-rose-500 text-down"}`}>
                                                                {peLeg.action === "buy" ? `+${peLeg.qty}` : `-${peLeg.qty}`}
                                                            </span>
                                                        </div>
                                                        <div className="flex items-center gap-1">
                                                            <LotsInput
                                                                size="xs"
                                                                value={peLeg.qty}
                                                                onChange={(n) => updateQty(peLeg.id, n)}
                                                                onDecrementAtMin={() => removeLeg(peLeg.id)}
                                                            />
                                                            <div className="flex sm:hidden items-center gap-0.5">
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => { e.stopPropagation(); updateLeg(peLeg.id, { action: "buy" }); }}
                                                                    className={`rounded px-1 py-0.5 text-micro font-bold cursor-pointer ${peLeg.action === "buy" ? "bg-emerald-600 text-white" : "border border-emerald-500 text-up"}`}
                                                                >
                                                                    B
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => { e.stopPropagation(); updateLeg(peLeg.id, { action: "sell" }); }}
                                                                    className={`rounded px-1 py-0.5 text-micro font-bold cursor-pointer ${peLeg.action === "sell" ? "bg-rose-600 text-white" : "border border-rose-500 text-down"}`}
                                                                >
                                                                    S
                                                                </button>
                                                            </div>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <>
                                                        {peNet !== 0 && (
                                                            <span className={`absolute -top-0.5 left-0.5 z-[1] rounded-full border bg-surface px-1 text-micro font-bold leading-tight ${peNet > 0 ? "border-emerald-500 text-up" : "border-rose-500 text-down"}`}>
                                                                {peNet > 0 ? `+${peNet}` : peNet}
                                                            </span>
                                                        )}
                                                        <span className="font-mono tabular-nums font-semibold text-fg xl:group-hover:invisible">
                                                            {formatChainPrice(row.pe?.ltp)}
                                                            <StaleBadge stale={peStale.priceStale} ageMs={peAge} />
                                                        </span>
                                                        <div className="hidden xl:flex invisible group-hover:visible absolute inset-0 items-center justify-center bg-surface/95">
                                                            {renderActionButtons(row, row.pe, "PE")}
                                                        </div>
                                                    </>
                                                )}
                                            </td>

                                            {columns.putDelta && (
                                                <td className={`hidden sm:table-cell px-1.5 py-1.5 text-center tabular-nums text-fg-muted ${peItm ? "bg-amber-50/50 dark:bg-amber-950/15" : ""}`}>
                                                    {formatDelta(row.pe?.delta)}
                                                    <StaleBadge stale={peStale.greeksStale} ageMs={staleOpts.now - staleOpts.dataLoadedAt} />
                                                </td>
                                            )}
                                            {columns.iv && <td className="px-1.5 py-1.5 text-center tabular-nums text-fg-subtle">{row.pe?.iv ?? "-"}</td>}
                                            {columns.gamma && <td className="px-1.5 py-1.5 text-center tabular-nums text-fg-subtle">{row.pe?.gamma ?? "-"}</td>}
                                            {columns.vega && <td className="px-1.5 py-1.5 text-center tabular-nums text-fg-subtle">{row.pe?.vega ?? "-"}</td>}
                                            {columns.theta && <td className="px-1.5 py-1.5 text-center tabular-nums text-fg-subtle">{row.pe?.theta ?? "-"}</td>}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    {/* Clean bottom ATM bar (never covers strike rows!) */}
                    <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-fg-muted">
                        <span>Tap any LTP to Buy / Sell</span>
                        <button
                            type="button"
                            onClick={() => scrollToAtm("smooth")}
                            className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-label font-bold text-fg hover:bg-surface-hover cursor-pointer transition"
                            title="Scroll to ATM strike"
                        >
                            <span>Go to ATM</span>
                            <FiCrosshair size={12} className="text-emerald-600 dark:text-emerald-400" />
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
