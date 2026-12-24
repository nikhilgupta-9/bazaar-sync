import React, { useState, useEffect } from "react";
import { formatRupees, formatPrice } from "../../utils/format";
import { FiX, FiCheck, FiZap, FiAlertCircle } from "react-icons/fi";
import ThemeSelect from "../ThemeSelect";

export default function OrderModal({
    isOpen,
    onClose,
    symbol = "NIFTY",
    expiry = "",
    expiries = [],
    initialStrike = null,
    initialRight = "CE",
    initialSide = "buy",
    initialPrice = 100,
    lotSize = 65,
    virtualCash = 0,
    isCrypto = false,
    fxRate = 86.5,
    currency = "INR",
    spotPrice = null,
    futurePrice = null,
    futureExpiry = "",
    futuresList = [],
    rowByStrike = null,
    onPlaceOrder,
    loading = false,
}) {
    const [selectedExpiry, setSelectedExpiry] = useState(expiry || expiries[0] || "");
    const [strike, setStrike] = useState(initialStrike || 25000);
    const [instrumentType, setInstrumentType] = useState(initialRight === "FUT" ? "futures" : "options");
    const [optRight, setOptRight] = useState(initialRight === "FUT" ? "CE" : (initialRight || "CE"));
    const [side, setSide] = useState(initialSide || "buy");
    const [orderType, setOrderType] = useState("MARKET");
    const [lots, setLots] = useState(1);
    const [price, setPrice] = useState(initialPrice || 100);
    const [triggerPrice, setTriggerPrice] = useState("");
    const [stopLoss, setStopLoss] = useState("");
    const [targetPrice, setTargetPrice] = useState("");
    const [error, setError] = useState(null);

    useEffect(() => {
        if (expiry) setSelectedExpiry(expiry);
    }, [expiry]);

    useEffect(() => {
        if (initialStrike != null) setStrike(initialStrike);
        if (initialRight) {
            if (initialRight === "FUT") {
                setInstrumentType("futures");
            } else {
                setInstrumentType("options");
                setOptRight(initialRight);
            }
        }
        if (initialSide) setSide(initialSide);
        if (initialPrice != null) setPrice(initialPrice);
    }, [initialStrike, initialRight, initialSide, initialPrice]);

    useEffect(() => {
        if (!isOpen) return;
        const onKey = (e) => { if (e.key === "Escape") onClose?.(); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [isOpen, onClose]);

    if (!isOpen) return null;

    const isFutures = instrumentType === "futures";
    const activeFutureExpiries = !isCrypto && futuresList.length > 0
        ? futuresList.map((f) => String(f.expiry || "").slice(0, 10)).filter(Boolean)
        : [];
    const expiryOptions = isFutures && activeFutureExpiries.length > 0 ? activeFutureExpiries : expiries;

    const handleSwitchInstrument = (nextType) => {
        setInstrumentType(nextType);
        setError(null);
        if (nextType === "futures") {
            const targetExp = activeFutureExpiries.includes(String(selectedExpiry).slice(0, 10))
                ? selectedExpiry
                : (futureExpiry || activeFutureExpiries[0] || selectedExpiry);
            setSelectedExpiry(targetExp);
            const fut = futuresList.find((f) => String(f.expiry).slice(0, 10) === String(targetExp).slice(0, 10));
            const nextPrice = Number(fut?.price || futurePrice || spotPrice || 0);
            if (nextPrice > 0) setPrice(nextPrice);
        } else {
            const optExp = expiries.includes(selectedExpiry) ? selectedExpiry : (expiry || expiries[0] || selectedExpiry);
            setSelectedExpiry(optExp);
            const row = rowByStrike?.get?.(Number(strike));
            const optLtp = Number((optRight === "CE" ? row?.ce?.ltp : row?.pe?.ltp) || initialPrice || 0);
            if (optLtp > 0) setPrice(optLtp);
        }
    };

    const handleExpiryChange = (nextExp) => {
        setSelectedExpiry(nextExp);
        if (isFutures) {
            const fut = futuresList.find((f) => String(f.expiry).slice(0, 10) === String(nextExp).slice(0, 10));
            if (Number(fut?.price) > 0) setPrice(Number(fut.price));
        }
    };

    const handleRightChange = (nextRight) => {
        setOptRight(nextRight);
        const row = rowByStrike?.get?.(Number(strike));
        const optLtp = Number((nextRight === "CE" ? row?.ce?.ltp : row?.pe?.ltp) || 0);
        if (optLtp > 0) setPrice(optLtp);
    };

    const handleStrikeChange = (nextStrike) => {
        const sNum = Number(nextStrike);
        setStrike(sNum);
        const row = rowByStrike?.get?.(sNum);
        const optLtp = Number((optRight === "CE" ? row?.ce?.ltp : row?.pe?.ltp) || 0);
        if (optLtp > 0) setPrice(optLtp);
    };

    const INDEX_SYMS = new Set(["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50", "SENSEX", "BANKEX"]);
    const useUsd = isCrypto && currency === "USD";
    const toInrFactor = isCrypto ? fxRate : 1;
    // initialPrice from PaperTrade crypto chain is USD; display in USD if currency==='USD', else INR
    const displayFactor = isCrypto && currency === "INR" ? fxRate : 1;
    const priceSymbol = useUsd ? "$" : "₹";

    const totalQty = Number((lots * lotSize).toFixed(4));
    const rawDisplayPrice = Number(price || 0) * displayFactor;
    const priceInInr = isCrypto ? Number(price || 0) * fxRate : Number(price || 0);
    const matchedFut = isFutures
        ? futuresList.find((f) => String(f.expiry).slice(0, 10) === String(selectedExpiry).slice(0, 10))
        : null;
    const spotRefRaw = isFutures
        ? Number(matchedFut?.price || futurePrice || price || spotPrice || 25000)
        : Number(spotPrice || strike || 25000);
    const spotInInr = isCrypto ? spotRefRaw * fxRate : spotRefRaw;
    const marginRate = isCrypto
        ? 0.05
        : isFutures
          ? (INDEX_SYMS.has(String(symbol || "").toUpperCase()) ? 0.115 : 0.18)
          : 0.085;

    // Futures block margin on BOTH sides (no premium concept); options only margin the SELL side.
    const estimatedCostInr = isFutures
        ? Math.round(spotInInr * totalQty * marginRate * 100) / 100
        : side === "buy"
            ? Math.round(priceInInr * totalQty * 100) / 100
            : Math.round(spotInInr * totalQty * marginRate * 100) / 100;

    const isInsufficient = virtualCash < estimatedCostInr;

    const handleSubmit = (e) => {
        e.preventDefault();
        setError(null);

        if (!selectedExpiry) {
            setError("Please select an expiry date.");
            return;
        }
        if (!isFutures && (!strike || Number(strike) <= 0)) {
            setError("Please enter a valid strike price.");
            return;
        }
        if (orderType === "LIMIT" && (!price || Number(price) <= 0)) {
            setError("A valid positive limit price is required.");
            return;
        }
        if ((orderType === "SL" || orderType === "SL-M") && (!triggerPrice || Number(triggerPrice) <= 0)) {
            setError("A valid trigger price is required for Stop-Loss orders.");
            return;
        }

        // Convert crypto display prices into INR for the unified ₹ wallet backend
        const convertToInr = (val) => {
            if (val === "" || val == null) return null;
            const n = Number(val);
            if (!(n > 0)) return null;
            return isCrypto ? Math.round(n * (useUsd ? toInrFactor : 1) * 100) / 100 : n;
        };

        const refInr = orderType === "MARKET" ? priceInInr : (convertToInr(price) || priceInInr);
        const slInr = convertToInr(stopLoss);
        const tpInr = convertToInr(targetPrice);

        if (slInr != null) {
            if (side === "buy" && slInr >= refInr) {
                setError(`Stop Loss must be below entry (${formatPrice(refInr)}) for a BUY order.`);
                return;
            }
            if (side === "sell" && slInr <= refInr) {
                setError(`Stop Loss must be above entry (${formatPrice(refInr)}) for a SELL order.`);
                return;
            }
        }
        if (tpInr != null) {
            if (side === "buy" && tpInr <= refInr) {
                setError(`Target must be above entry (${formatPrice(refInr)}) for a BUY order.`);
                return;
            }
            if (side === "sell" && tpInr >= refInr) {
                setError(`Target must be below entry (${formatPrice(refInr)}) for a SELL order.`);
                return;
            }
        }

        // Always send INR prices to backend so placeOrder compares INR vs INR (wallet & live feed are INR)
        const orderPriceInr = orderType === "SL-M"
            ? null
            : orderType === "MARKET"
              ? (priceInInr > 0 ? Math.round(priceInInr * 100) / 100 : null)
              : convertToInr(price);
        const orderTriggerInr = triggerPrice ? convertToInr(triggerPrice) : null;

        onPlaceOrder({
            symbol: String(symbol).toUpperCase(),
            expiry: selectedExpiry,
            strike: isFutures ? 0 : Number(strike),
            optRight: isFutures ? "FUT" : optRight,
            side,
            orderType,
            lots: Number(lots),
            price: orderPriceInr,
            triggerPrice: orderTriggerInr,
            stopLossPrice: slInr,
            targetPrice: tpInr,
        });
    };

    return (
        <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs"
            onClick={onClose}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="order-modal-title"
                className="relative w-full sm:max-w-md max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-surface border-t sm:border border-line shadow-2xl p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-6 text-fg space-y-4"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Mobile Bottom-Sheet Drag Handle */}
                <div className="w-10 h-1 rounded-full bg-line mx-auto sm:hidden" />

                {/* Header */}
                <div className="flex items-center justify-between border-b border-line pb-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`p-2 rounded-xl text-white shrink-0 ${side === "buy" ? "bg-emerald-600" : "bg-rose-600"}`}>
                            <FiZap size={16} />
                        </div>
                        <div className="min-w-0">
                            <h3 id="order-modal-title" className="text-sm sm:text-base font-extrabold flex items-center gap-2 flex-wrap">
                                <span>{side === "buy" ? "Buy" : "Sell"} {symbol}</span>
                                {isFutures ? (
                                    <span className="px-2 py-0.5 rounded-md text-label font-bold bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                                        FUT
                                    </span>
                                ) : (
                                    <span
                                        className={`px-2 py-0.5 rounded-md text-label font-bold ${
                                            optRight === "CE"
                                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                                : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                        }`}
                                    >
                                        {strike} {optRight}
                                    </span>
                                )}
                            </h3>
                            <p className="text-label text-fg-muted">
                                Live Paper Trade Order · {isCrypto ? "Crypto Options" : "NSE F&O"}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close order modal"
                        className="p-1.5 rounded-lg hover:bg-surface-hover text-fg-muted hover:text-fg transition cursor-pointer"
                    >
                        <FiX size={18} />
                    </button>
                </div>

                {error && (
                    <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                        <FiAlertCircle className="shrink-0" />
                        <span>{error}</span>
                    </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
                    {/* Instrument Type */}
                    {!isCrypto && (
                        <div>
                            <label className="text-micro font-bold uppercase tracking-wider text-fg-subtle block mb-1">Instrument</label>
                            <div className="flex rounded-xl border border-line p-0.5 bg-surface-muted">
                                <button
                                    type="button"
                                    onClick={() => handleSwitchInstrument("options")}
                                    className={`flex-1 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                                        !isFutures ? "bg-fg text-surface shadow-xs" : "text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    OPTIONS
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleSwitchInstrument("futures")}
                                    className={`flex-1 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                                        isFutures ? "bg-sky-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    FUTURES
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Side Toggle & Option Right */}
                    <div className={isFutures ? "" : "grid grid-cols-2 gap-2.5"}>
                        <div>
                            <label className="text-micro font-bold uppercase tracking-wider text-fg-subtle block mb-1">Order Side</label>
                            <div className="flex rounded-xl border border-line p-0.5 bg-surface-muted">
                                <button
                                    type="button"
                                    onClick={() => setSide("buy")}
                                    className={`flex-1 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                                        side === "buy" ? "bg-emerald-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    BUY
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setSide("sell")}
                                    className={`flex-1 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                                        side === "sell" ? "bg-rose-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                                    }`}
                                >
                                    SELL
                                </button>
                            </div>
                        </div>

                        {!isFutures && (
                            <div>
                                <label className="text-micro font-bold uppercase tracking-wider text-fg-subtle block mb-1">Option Right</label>
                                <div className="flex rounded-xl border border-line p-0.5 bg-surface-muted">
                                    <button
                                        type="button"
                                        onClick={() => handleRightChange("CE")}
                                        className={`flex-1 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                                            optRight === "CE" ? "bg-emerald-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        CALL (CE)
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleRightChange("PE")}
                                        className={`flex-1 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                                            optRight === "PE" ? "bg-rose-600 text-white shadow-xs" : "text-fg-muted hover:text-fg"
                                        }`}
                                    >
                                        PUT (PE)
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Expiry & Strike */}
                    <div className={isFutures ? "" : "grid grid-cols-2 gap-2.5"}>
                        <div>
                            <label className="text-micro font-bold uppercase tracking-wider text-fg-subtle block mb-1">Expiry</label>
                            {expiryOptions.length > 0 ? (
                                <ThemeSelect
                                    value={selectedExpiry}
                                    onChange={(e) => handleExpiryChange(e.target.value)}
                                    aria-label="Select expiry"
                                    className="w-full h-9 rounded-xl border border-line bg-surface-raised px-2.5 font-bold font-mono tabular-nums text-xs text-fg"
                                >
                                    {expiryOptions.map((exp) => (
                                        <option key={exp} value={exp}>
                                            {String(exp).slice(0, 10)}
                                        </option>
                                    ))}
                                </ThemeSelect>
                            ) : (
                                <input
                                    type="text"
                                    value={selectedExpiry}
                                    onChange={(e) => handleExpiryChange(e.target.value)}
                                    className="w-full h-9 rounded-xl border border-line bg-surface-raised px-2.5 font-bold font-mono text-fg"
                                />
                            )}
                        </div>

                        {!isFutures && (
                            <div>
                                <label className="text-micro font-bold uppercase tracking-wider text-fg-subtle block mb-1">Strike</label>
                                <input
                                    type="number"
                                    value={strike}
                                    onChange={(e) => handleStrikeChange(e.target.value)}
                                    className="w-full h-9 rounded-xl border border-line bg-surface-raised px-2.5 font-bold font-mono text-fg focus:border-emerald-500 focus:outline-none"
                                />
                            </div>
                        )}
                    </div>

                    {/* Order Type & Lots */}
                    <div className="grid grid-cols-2 gap-2.5">
                        <div>
                            <label className="text-micro font-bold uppercase tracking-wider text-fg-subtle block mb-1">Order Type</label>
                            <ThemeSelect
                                value={orderType}
                                onChange={(e) => setOrderType(e.target.value)}
                                aria-label="Order type"
                                className="w-full h-9 rounded-xl border border-line bg-surface-raised px-2.5 font-bold text-xs text-fg"
                            >
                                <option value="MARKET">MARKET</option>
                                <option value="LIMIT">LIMIT</option>
                                <option value="SL">STOP LOSS (SL)</option>
                                <option value="SL-M">STOP LOSS MKT (SL-M)</option>
                            </ThemeSelect>
                        </div>

                        <div>
                            <label className="text-micro font-bold uppercase tracking-wider text-fg-subtle block mb-1">
                                Lots <span className="text-fg-muted normal-case">({totalQty} Qty)</span>
                            </label>
                            <div className="flex items-center h-9 rounded-xl border border-line bg-surface-raised overflow-hidden">
                                <button
                                    type="button"
                                    onClick={() => setLots(Math.max(1, lots - 1))}
                                    className="px-3 h-full font-bold hover:bg-surface-hover transition cursor-pointer"
                                    aria-label="Decrease lots"
                                >
                                    −
                                </button>
                                <input
                                    type="number"
                                    min={1}
                                    max={100}
                                    value={lots}
                                    onChange={(e) => setLots(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
                                    className="flex-1 min-w-0 text-center font-bold font-mono tabular-nums outline-none bg-transparent text-fg"
                                />
                                <button
                                    type="button"
                                    onClick={() => setLots(Math.min(100, lots + 1))}
                                    className="px-3 h-full font-bold hover:bg-surface-hover transition cursor-pointer"
                                    aria-label="Increase lots"
                                >
                                    +
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Price & Trigger */}
                    <div className="grid grid-cols-2 gap-2.5">
                        <div>
                            <label className="text-micro font-bold uppercase tracking-wider text-fg-subtle block mb-1">
                                {orderType === "MARKET" || orderType === "SL-M" ? `Market LTP (${priceSymbol})` : `Limit Price (${priceSymbol})`}
                            </label>
                            <input
                                type="number"
                                step="any"
                                value={orderType === "MARKET" || orderType === "SL-M" ? Number(rawDisplayPrice.toFixed(2)) : price}
                                onChange={(e) => setPrice(Number(e.target.value))}
                                disabled={orderType === "MARKET" || orderType === "SL-M"}
                                className={`w-full h-9 rounded-xl border border-line bg-surface-raised px-2.5 font-bold font-mono tabular-nums text-fg focus:border-emerald-500 focus:outline-none ${
                                    orderType === "MARKET" || orderType === "SL-M" ? "opacity-70" : ""
                                }`}
                            />
                        </div>

                        <div>
                            <label className="text-micro font-bold uppercase tracking-wider text-fg-subtle block mb-1">
                                Trigger ({priceSymbol})
                            </label>
                            <input
                                type="number"
                                step="any"
                                value={triggerPrice}
                                onChange={(e) => setTriggerPrice(e.target.value)}
                                disabled={orderType !== "SL" && orderType !== "SL-M"}
                                placeholder={orderType === "SL" || orderType === "SL-M" ? "Required" : "SL / SL-M only"}
                                className={`w-full h-9 rounded-xl border border-line bg-surface-raised px-2.5 font-bold font-mono tabular-nums text-fg focus:border-emerald-500 focus:outline-none ${
                                    orderType !== "SL" && orderType !== "SL-M" ? "opacity-45" : ""
                                }`}
                            />
                        </div>
                    </div>

                    {/* Optional Stop Loss & Target */}
                    <div className="grid grid-cols-2 gap-2.5 pt-0.5">
                        <div>
                            <label className="text-micro font-bold uppercase tracking-wider text-down block mb-1">
                                Stop Loss ({priceSymbol} Optional)
                            </label>
                            <input
                                type="number"
                                step="any"
                                value={stopLoss}
                                onChange={(e) => setStopLoss(e.target.value)}
                                placeholder={`${priceSymbol} Exit SL`}
                                className="w-full h-9 rounded-xl border border-line bg-surface-raised px-2.5 font-bold font-mono tabular-nums text-down focus:border-rose-500 focus:outline-none"
                            />
                        </div>
                        <div>
                            <label className="text-micro font-bold uppercase tracking-wider text-up block mb-1">
                                Target ({priceSymbol} Optional)
                            </label>
                            <input
                                type="number"
                                step="any"
                                value={targetPrice}
                                onChange={(e) => setTargetPrice(e.target.value)}
                                placeholder={`${priceSymbol} Exit Target`}
                                className="w-full h-9 rounded-xl border border-line bg-surface-raised px-2.5 font-bold font-mono tabular-nums text-up focus:border-emerald-500 focus:outline-none"
                            />
                        </div>
                    </div>

                    {/* Financial Summary Strip (Always in shared ₹ Wallet) */}
                    <div className="rounded-xl border border-line bg-surface-muted p-3 space-y-1.5 font-mono tabular-nums text-label">
                        <div className="flex justify-between text-fg-muted">
                            <span>{!isFutures && side === "buy" ? "Required Premium:" : "Est. Margin Block:"}</span>
                            <span className="font-bold text-fg">{formatRupees(estimatedCostInr)}</span>
                        </div>
                        <div className="flex justify-between text-fg-muted">
                            <span>Available Wallet Cash:</span>
                            <span className="font-bold text-up">{formatRupees(virtualCash)}</span>
                        </div>
                        {isInsufficient && (
                            <div className="text-down font-sans font-bold text-label pt-1">
                                Insufficient wallet balance. Reduce lots or refill capital.
                            </div>
                        )}
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2.5 pt-1">
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 min-h-[44px] py-2 rounded-xl border border-line font-bold text-fg-muted hover:bg-surface-hover hover:text-fg transition cursor-pointer"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={loading || isInsufficient}
                            className={`flex-1 min-h-[44px] py-2 rounded-xl font-extrabold text-white shadow-sm transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 ${
                                side === "buy" ? "bg-emerald-600 hover:bg-emerald-700" : "bg-rose-600 hover:bg-rose-700"
                            }`}
                        >
                            <FiCheck size={14} />
                            <span>{loading ? "Placing…" : `Place ${side.toUpperCase()} Order`}</span>
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
