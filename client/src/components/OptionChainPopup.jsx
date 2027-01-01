import { useEffect, useState, useMemo, useCallback, useRef } from "react";
import { FiX, FiRefreshCw, FiMaximize2, FiMinimize2, FiExternalLink } from "react-icons/fi";
import { useTheme } from "../context/ThemeContext";
import { fetchOptionChain } from "../services/optionChainApi";
import { fetchCryptoOptionChain } from "../services/cryptoOptionChainApi";
import { getOptionChainUrl } from "./orderFlowConfig";

function parseSymbol(rawSymbol) {
    const cleaned = String(rawSymbol || "NIFTY")
        .trim()
        .toUpperCase()
        .replace(/^(NSE|BSE|NFO|MCX|CRYPTO|DELTA):/, "");
    const cryptoMatch = cleaned.match(/^(BTC|ETH|SOL|XRP|DOGE|ADA|AVAX|LINK|DOT|MATIC)(USD|USDT|PERP)?$/);
    if (cryptoMatch) return { market: "crypto", symbol: cryptoMatch[1] };
    if (cleaned.includes("BANKNIFTY")) return { market: "indian", symbol: "BANKNIFTY" };
    if (cleaned.includes("FINNIFTY")) return { market: "indian", symbol: "FINNIFTY" };
    if (cleaned.includes("MIDCPNIFTY") || cleaned.includes("MIDCAP")) return { market: "indian", symbol: "MIDCPNIFTY" };
    if (cleaned.includes("SENSEX")) return { market: "indian", symbol: "SENSEX" };
    if (cleaned.includes("NIFTY")) return { market: "indian", symbol: "NIFTY" };
    return { market: "indian", symbol: cleaned };
}

function fmtNum(v, decimals = 2) {
    if (v == null || !Number.isFinite(Number(v))) return "—";
    return Number(v).toLocaleString("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function fmtCompact(v) {
    if (v == null || !Number.isFinite(Number(v))) return "—";
    const n = Number(v);
    const abs = Math.abs(n);
    const sign = n < 0 ? "−" : "";
    if (abs >= 1e7) return `${sign}${(abs / 1e7).toFixed(2)}Cr`;
    if (abs >= 1e5) return `${sign}${(abs / 1e5).toFixed(2)}L`;
    if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(abs >= 1e4 ? 1 : 2)}K`;
    return `${sign}${Math.round(abs)}`;
}

// Dhan-style same-page Option Chain popup overlay for the TradingView & Footprint charts.
// Uses real live backend APIs (fetchOptionChain / fetchCryptoOptionChain) — never fabricates values.
export default function OptionChainPopup({ open, symbol = "NIFTY", onClose, onSelectContract = null, activeStrike = null, activeRight = "CE", anchor = "center" }) {
    const { isDark } = useTheme();
    const parsed = useMemo(() => parseSymbol(symbol), [symbol]);
    const fullPageUrl = useMemo(() => getOptionChainUrl(symbol), [symbol]);

    const [data, setData] = useState(null);
    const [expiry, setExpiry] = useState("");
    const [loading, setLoading] = useState(false);
    const [err, setErr] = useState("");
    const [windowMode, setWindowMode] = useState(12); // strikes each side of ATM (0 = All)
    const [expanded, setExpanded] = useState(false);
    const atmRowRef = useRef(null);
    const scrollBodyRef = useRef(null);

    const load = useCallback(
        async (targetExpiry = "", forceLive = false) => {
            if (!open) return;
            setLoading(true);
            setErr("");
            try {
                const res =
                    parsed.market === "crypto"
                        ? await fetchCryptoOptionChain(parsed.symbol, targetExpiry || undefined)
                        : await fetchOptionChain(parsed.symbol, targetExpiry || undefined, forceLive);
                setData(res);
                if (res?.selectedExpiry) setExpiry(res.selectedExpiry);
            } catch (e) {
                setErr(e?.message || "Failed to load option chain");
            } finally {
                setLoading(false);
            }
        },
        [open, parsed.market, parsed.symbol]
    );

    // Reset expiry when symbol changes
    useEffect(() => {
        if (!open) return;
        setExpiry("");
        setData(null);
        load("", false);
    }, [open, parsed.market, parsed.symbol, load]);

    // Close on Escape
    useEffect(() => {
        if (!open) return;
        const onKey = (e) => {
            if (e.key === "Escape") onClose?.();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open, onClose]);

    const allRows = useMemo(() => (Array.isArray(data?.rows) ? data.rows : []), [data]);
    const spot = data?.spotPrice != null ? Number(data.spotPrice) : null;
    const atmStrike = useMemo(() => {
        if (data?.atmStrike != null) return Number(data.atmStrike);
        if (spot == null || !allRows.length) return null;
        return allRows.reduce((best, r) => (Math.abs(r.strike - spot) < Math.abs(best.strike - spot) ? r : best)).strike;
    }, [data, spot, allRows]);

    const visibleRows = useMemo(() => {
        if (!allRows.length || windowMode === 0 || atmStrike == null) return allRows;
        const atmIdx = allRows.findIndex((r) => Number(r.strike) === atmStrike);
        if (atmIdx < 0) return allRows;
        return allRows.slice(Math.max(0, atmIdx - windowMode), Math.min(allRows.length, atmIdx + windowMode + 1));
    }, [allRows, windowMode, atmStrike]);

    const maxOi = useMemo(() => {
        let m = 1;
        for (const r of visibleRows) {
            const co = Number(r.ce?.oi) || 0;
            const po = Number(r.pe?.oi) || 0;
            if (co > m) m = co;
            if (po > m) m = po;
        }
        return m;
    }, [visibleRows]);

    // Auto-scroll ATM row into view after data loads
    useEffect(() => {
        if (!open || !visibleRows.length || !atmRowRef.current) return;
        const t = setTimeout(() => {
            atmRowRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
        }, 80);
        return () => clearTimeout(t);
    }, [open, visibleRows.length, expiry]);

    if (!open) return null;

    const spotChg = data?.spotChange != null ? Number(data.spotChange) : null;
    const spotChgPct = data?.spotChangePercent != null ? Number(data.spotChangePercent) : null;
    const isUp = (spotChgPct ?? spotChg ?? 0) >= 0;
    const expiries = Array.isArray(data?.expiries) ? data.expiries : [];
    const currencyPrefix = parsed.market === "crypto" ? "$" : "₹";

    return (
        <div
            className={`font-tv fixed inset-0 z-[999] flex ${
                anchor === "left"
                    ? "items-end sm:items-stretch justify-start sm:p-2.5 bg-black/40"
                    : "items-end sm:items-center justify-center sm:p-4 bg-black/55 backdrop-blur-[1px]"
            }`}
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) onClose?.();
            }}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-label={`${parsed.symbol} Option Chain`}
                className={`tv-popup flex flex-col overflow-hidden w-full transition-all border shadow-2xl ${
                    expanded
                        ? "h-[100dvh] sm:h-[94dvh] max-w-[1440px] sm:rounded-lg"
                        : anchor === "left"
                          ? "h-[92dvh] sm:h-full sm:max-w-[820px] sm:w-[min(820px,62vw)] rounded-t-2xl sm:rounded-xl"
                          : "h-[90dvh] sm:h-[82dvh] sm:max-w-[1040px] rounded-t-2xl sm:rounded-lg"
                }`}
                style={{
                    backgroundColor: "var(--tv-tb-bg)",
                    borderColor: "var(--tv-tb-divider)",
                    color: "var(--tv-tb-text)",
                }}
                onMouseDown={(e) => e.stopPropagation()}
            >
                {/* Dhan-style Top Bar — pinned close button always visible on mobile & desktop */}
                <div
                    className="flex flex-col gap-2 border-b px-3 py-2 shrink-0"
                    style={{ borderColor: "var(--tv-tb-divider)", backgroundColor: "var(--tv-tb-popup-bg)" }}
                >
                    <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span
                                className="inline-flex h-6 items-center rounded-[5px] px-2 text-xs font-extrabold tracking-wide text-white shrink-0"
                                style={{ background: "linear-gradient(135deg, #7c3aed, #2979ff)" }}
                            >
                                OC
                            </span>
                            <span className="text-sm font-bold whitespace-nowrap">{parsed.symbol} Option Chain</span>

                            {spot != null && (
                                <span
                                    className="inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 text-xs font-bold tabular-nums whitespace-nowrap"
                                    style={{
                                        backgroundColor: isUp ? "rgba(0, 200, 83, 0.16)" : "rgba(255, 23, 68, 0.16)",
                                        color: isUp ? (isDark ? "#69f0ae" : "#00702e") : isDark ? "#ff8a80" : "#c51162",
                                    }}
                                >
                                    <span>
                                        {currencyPrefix}
                                        {fmtNum(spot, parsed.market === "crypto" ? 0 : 2)}
                                    </span>
                                    {spotChgPct != null && (
                                        <span>
                                            ({isUp ? "+" : ""}
                                            {spotChgPct.toFixed(2)}%)
                                        </span>
                                    )}
                                </span>
                            )}

                            {data?.pcr != null && (
                                <span
                                    className="hidden sm:inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-micro font-semibold tabular-nums"
                                    style={{ borderColor: "var(--tv-tb-divider)" }}
                                >
                                    <span style={{ color: "var(--tv-tb-text-muted)" }}>PCR</span>
                                    <span style={{ color: data.pcr >= 1 ? "#00c853" : "#ff1744" }}>{Number(data.pcr).toFixed(2)}</span>
                                </span>
                            )}
                            {data?.maxPainStrike != null && (
                                <span
                                    className="hidden md:inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-micro font-semibold tabular-nums"
                                    style={{ borderColor: "var(--tv-tb-divider)" }}
                                >
                                    <span style={{ color: "var(--tv-tb-text-muted)" }}>Max Pain</span>
                                    <span style={{ color: "#ffb300" }}>{data.maxPainStrike}</span>
                                </span>
                            )}
                        </div>

                        {/* Always-pinned top-right Close (×) button on mobile & desktop */}
                        <button
                            type="button"
                            onClick={onClose}
                            title="Close (Esc)"
                            aria-label="Close Option Chain"
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-500/45 bg-rose-500/15 text-rose-500 hover:bg-rose-600 hover:text-white transition cursor-pointer"
                        >
                            <FiX size={18} strokeWidth={2.5} />
                        </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between sm:justify-end gap-1.5 shrink-0">
                        {expiries.length > 0 && (
                            <select
                                value={expiry}
                                onChange={(e) => {
                                    const next = e.target.value;
                                    setExpiry(next);
                                    load(next, false);
                                }}
                                aria-label="Select Expiry"
                                className="h-7 rounded-[4px] border px-2 text-xs font-semibold tabular-nums cursor-pointer focus:outline-none"
                                style={{
                                    backgroundColor: "var(--tv-tb-bg)",
                                    borderColor: "var(--tv-tb-divider)",
                                    color: "var(--tv-tb-text)",
                                }}
                            >
                                {expiries.map((exp) => (
                                    <option key={exp} value={exp}>
                                        {data?.expiryMeta?.[exp]?.label || exp}
                                    </option>
                                ))}
                            </select>
                        )}

                        <div
                            className="flex items-center rounded-[4px] border p-0.5 text-micro"
                            style={{ borderColor: "var(--tv-tb-divider)" }}
                        >
                            {[
                                { val: 8, label: "±8" },
                                { val: 12, label: "±12" },
                                { val: 0, label: "All" },
                            ].map((opt) => (
                                <button
                                    key={opt.val}
                                    type="button"
                                    onClick={() => setWindowMode(opt.val)}
                                    className={`rounded-[3px] px-1.5 py-0.5 font-semibold cursor-pointer ${
                                        windowMode === opt.val ? "bg-[#2979ff] text-white" : ""
                                    }`}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>

                        <div className="flex items-center gap-1">
                            <button
                                type="button"
                                onClick={() => load(expiry, true)}
                                title="Refresh Option Chain"
                                aria-label="Refresh Option Chain"
                                className="tv-btn h-7 w-7"
                            >
                                <FiRefreshCw size={13} className={loading ? "animate-spin" : ""} />
                            </button>
                            <button
                                type="button"
                                onClick={() => setExpanded((v) => !v)}
                                title={expanded ? "Compact Popup" : "Expand Popup"}
                                aria-label={expanded ? "Compact Popup" : "Expand Popup"}
                                className="tv-btn hidden sm:inline-flex h-7 w-7"
                            >
                                {expanded ? <FiMinimize2 size={13} /> : <FiMaximize2 size={13} />}
                            </button>
                            <a
                                href={fullPageUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Open Full Option Chain Page"
                                aria-label="Open Full Option Chain Page"
                                className="tv-btn h-7 w-7"
                            >
                                <FiExternalLink size={13} />
                            </a>
                        </div>
                    </div>
                </div>

                {/* Calls vs Puts Banner */}
                <div
                    className="grid grid-cols-[1fr_auto_1fr] items-center border-b px-3 py-1 text-[0.625rem] font-bold uppercase tracking-wider shrink-0"
                    style={{ borderColor: "var(--tv-tb-divider)", backgroundColor: isDark ? "#0d1624" : "#f8fafc" }}
                >
                    <span style={{ color: isDark ? "#69f0ae" : "#00702e" }}>Calls (CE)</span>
                    <span className="px-3" style={{ color: "var(--tv-tb-text-muted)" }}>
                        Strike Price
                    </span>
                    <span className="text-right" style={{ color: isDark ? "#ff8a80" : "#c51162" }}>
                        Puts (PE)
                    </span>
                </div>

                {/* Option Chain Table Body */}
                <div ref={scrollBodyRef} className="relative flex-1 min-h-0 overflow-auto">
                    {loading && !visibleRows.length ? (
                        <div className="flex h-full items-center justify-center text-sm" style={{ color: "var(--tv-tb-text-muted)" }}>
                            Loading {parsed.symbol} Option Chain…
                        </div>
                    ) : err && !visibleRows.length ? (
                        <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm">
                            <span style={{ color: "#ff1744" }}>{err}</span>
                            <button
                                type="button"
                                onClick={() => load(expiry, false)}
                                className="rounded-[4px] bg-[#2979ff] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                            >
                                Retry
                            </button>
                        </div>
                    ) : !visibleRows.length ? (
                        <div className="flex h-full items-center justify-center text-sm" style={{ color: "var(--tv-tb-text-muted)" }}>
                            No option chain rows available for {parsed.symbol}.
                        </div>
                    ) : (
                        <table className="w-full min-w-[680px] border-collapse text-[0.6875rem] sm:text-xs tabular-nums">
                            <thead
                                className="sticky top-0 z-20 text-[0.625rem] font-bold uppercase tracking-wide"
                                style={{
                                    backgroundColor: isDark ? "#111b2b" : "#f1f5f9",
                                    color: "var(--tv-tb-text-muted)",
                                }}
                            >
                                <tr className="border-b" style={{ borderColor: "var(--tv-tb-divider)" }}>
                                    <th className="py-1.5 px-2 text-right font-semibold">OI</th>
                                    <th className="py-1.5 px-2 text-right font-semibold hidden md:table-cell">Chg OI</th>
                                    <th className="py-1.5 px-2 text-right font-semibold">Vol</th>
                                    <th className="py-1.5 px-2 text-right font-semibold">IV</th>
                                    <th className="py-1.5 px-2.5 text-right font-semibold">LTP</th>
                                    <th
                                        className="sticky left-0 sm:static z-20 py-1.5 px-3 text-center font-extrabold border-x"
                                        style={{
                                            borderColor: "var(--tv-tb-divider)",
                                            backgroundColor: isDark ? "#182438" : "#e2e8f0",
                                            color: isDark ? "#f8fafc" : "#0f172a",
                                        }}
                                    >
                                        STRIKE
                                    </th>
                                    <th className="py-1.5 px-2.5 text-left font-semibold">LTP</th>
                                    <th className="py-1.5 px-2 text-left font-semibold">IV</th>
                                    <th className="py-1.5 px-2 text-left font-semibold">Vol</th>
                                    <th className="py-1.5 px-2 text-left font-semibold hidden md:table-cell">Chg OI</th>
                                    <th className="py-1.5 px-2 text-left font-semibold">OI</th>
                                </tr>
                            </thead>
                            <tbody>
                                {visibleRows.map((row) => {
                                    const strike = Number(row.strike);
                                    const isAtm = atmStrike != null && strike === atmStrike;
                                    const ceItm = spot != null && strike < spot;
                                    const peItm = spot != null && strike > spot;
                                    const ceOi = Number(row.ce?.oi) || 0;
                                    const peOi = Number(row.pe?.oi) || 0;
                                    const ceBarPct = Math.min(100, (ceOi / maxOi) * 100);
                                    const peBarPct = Math.min(100, (peOi / maxOi) * 100);
                                    const ceChg = row.ce?.oiChange;
                                    const peChg = row.pe?.oiChange;

                                    const ceBg = isAtm
                                        ? isDark
                                            ? "rgba(255, 179, 0, 0.14)"
                                            : "rgba(255, 179, 0, 0.18)"
                                        : ceItm
                                          ? isDark
                                              ? "rgba(0, 200, 83, 0.06)"
                                              : "rgba(254, 249, 195, 0.42)"
                                          : "transparent";

                                    const peBg = isAtm
                                        ? isDark
                                            ? "rgba(255, 179, 0, 0.14)"
                                            : "rgba(255, 179, 0, 0.18)"
                                        : peItm
                                          ? isDark
                                              ? "rgba(255, 23, 68, 0.06)"
                                              : "rgba(254, 249, 195, 0.42)"
                                          : "transparent";

                                    return (
                                        <tr
                                            key={strike}
                                            ref={isAtm ? atmRowRef : undefined}
                                            className="border-b transition-colors hover:brightness-110"
                                            style={{
                                                borderColor: isAtm
                                                    ? "rgba(255, 179, 0, 0.65)"
                                                    : isDark
                                                      ? "rgba(255,255,255,0.05)"
                                                      : "rgba(15,23,42,0.06)",
                                            }}
                                        >
                                            {/* CALLS */}
                                            <td className="relative py-1.5 px-2 text-right" style={{ backgroundColor: ceBg }}>
                                                <div
                                                    className="pointer-events-none absolute inset-y-0.5 right-0 rounded-l-[2px]"
                                                    style={{
                                                        width: `${ceBarPct}%`,
                                                        backgroundColor: isDark ? "rgba(0, 200, 83, 0.22)" : "rgba(0, 200, 83, 0.18)",
                                                    }}
                                                />
                                                <span className="relative font-semibold">{fmtCompact(row.ce?.oi)}</span>
                                            </td>
                                            <td
                                                className="py-1.5 px-2 text-right hidden md:table-cell font-medium"
                                                style={{
                                                    backgroundColor: ceBg,
                                                    color:
                                                        ceChg == null
                                                            ? "var(--tv-tb-text-muted)"
                                                            : Number(ceChg) >= 0
                                                              ? isDark
                                                                  ? "#69f0ae"
                                                                  : "#00702e"
                                                              : isDark
                                                                ? "#ff8a80"
                                                                : "#c51162",
                                                }}
                                            >
                                                {ceChg == null ? "—" : `${Number(ceChg) > 0 ? "+" : ""}${fmtCompact(ceChg)}`}
                                            </td>
                                            <td className="py-1.5 px-2 text-right" style={{ backgroundColor: ceBg, color: "var(--tv-tb-text-muted)" }}>
                                                {fmtCompact(row.ce?.volume)}
                                            </td>
                                            <td className="py-1.5 px-2 text-right" style={{ backgroundColor: ceBg, color: "var(--tv-tb-text-muted)" }}>
                                                {row.ce?.iv != null ? Number(row.ce.iv).toFixed(1) : "—"}
                                            </td>
                                            <td
                                                onClick={() =>
                                                    onSelectContract && row.ce?.ltp != null
                                                        ? onSelectContract({ symbol: parsed.symbol, expiry, strike, right: "CE" })
                                                        : undefined
                                                }
                                                title={onSelectContract ? `Load ${parsed.symbol} ${strike} CE on chart` : undefined}
                                                className={`py-1.5 px-2.5 text-right font-bold ${
                                                    onSelectContract
                                                        ? "cursor-pointer hover:underline hover:brightness-125"
                                                        : ""
                                                } ${
                                                    activeStrike != null && Number(activeStrike) === strike && activeRight === "CE"
                                                        ? "ring-2 ring-inset ring-emerald-500"
                                                        : ""
                                                }`}
                                                style={{ backgroundColor: ceBg, color: isDark ? "#69f0ae" : "#00702e" }}
                                            >
                                                {row.ce?.ltp != null ? fmtNum(row.ce.ltp) : "—"}
                                            </td>

                                            {/* CENTER STRIKE */}
                                            <td
                                                onClick={() =>
                                                    onSelectContract
                                                        ? onSelectContract({ symbol: parsed.symbol, expiry, strike, right: activeRight || "CE" })
                                                        : undefined
                                                }
                                                title={onSelectContract ? `Load ${parsed.symbol} ${strike} ${activeRight || "CE"} on chart` : undefined}
                                                className={`sticky left-0 sm:static z-10 py-1.5 px-3 text-center font-extrabold border-x ${
                                                    onSelectContract ? "cursor-pointer hover:brightness-110" : ""
                                                }`}
                                                style={{
                                                    borderColor: isAtm ? "#ffb300" : "var(--tv-tb-divider)",
                                                    backgroundColor: isAtm
                                                        ? "#ffb300"
                                                        : isDark
                                                          ? "#121b29"
                                                          : "#f1f5f9",
                                                    color: isAtm ? "#080c14" : isDark ? "#f1f5f9" : "#0f172a",
                                                }}
                                            >
                                                <span>{strike}</span>
                                                {isAtm && (
                                                    <span className="ml-1 text-[0.5625rem] font-black uppercase tracking-tight opacity-85">
                                                        ATM
                                                    </span>
                                                )}
                                            </td>

                                            {/* PUTS */}
                                            <td
                                                onClick={() =>
                                                    onSelectContract && row.pe?.ltp != null
                                                        ? onSelectContract({ symbol: parsed.symbol, expiry, strike, right: "PE" })
                                                        : undefined
                                                }
                                                title={onSelectContract ? `Load ${parsed.symbol} ${strike} PE on chart` : undefined}
                                                className={`py-1.5 px-2.5 text-left font-bold ${
                                                    onSelectContract
                                                        ? "cursor-pointer hover:underline hover:brightness-125"
                                                        : ""
                                                } ${
                                                    activeStrike != null && Number(activeStrike) === strike && activeRight === "PE"
                                                        ? "ring-2 ring-inset ring-rose-500"
                                                        : ""
                                                }`}
                                                style={{ backgroundColor: peBg, color: isDark ? "#ff8a80" : "#c51162" }}
                                            >
                                                {row.pe?.ltp != null ? fmtNum(row.pe.ltp) : "—"}
                                            </td>
                                            <td className="py-1.5 px-2 text-left" style={{ backgroundColor: peBg, color: "var(--tv-tb-text-muted)" }}>
                                                {row.pe?.iv != null ? Number(row.pe.iv).toFixed(1) : "—"}
                                            </td>
                                            <td className="py-1.5 px-2 text-left" style={{ backgroundColor: peBg, color: "var(--tv-tb-text-muted)" }}>
                                                {fmtCompact(row.pe?.volume)}
                                            </td>
                                            <td
                                                className="py-1.5 px-2 text-left hidden md:table-cell font-medium"
                                                style={{
                                                    backgroundColor: peBg,
                                                    color:
                                                        peChg == null
                                                            ? "var(--tv-tb-text-muted)"
                                                            : Number(peChg) >= 0
                                                              ? isDark
                                                                  ? "#69f0ae"
                                                                  : "#00702e"
                                                              : isDark
                                                                ? "#ff8a80"
                                                                : "#c51162",
                                                }}
                                            >
                                                {peChg == null ? "—" : `${Number(peChg) > 0 ? "+" : ""}${fmtCompact(peChg)}`}
                                            </td>
                                            <td className="relative py-1.5 px-2 text-left" style={{ backgroundColor: peBg }}>
                                                <div
                                                    className="pointer-events-none absolute inset-y-0.5 left-0 rounded-r-[2px]"
                                                    style={{
                                                        width: `${peBarPct}%`,
                                                        backgroundColor: isDark ? "rgba(255, 23, 68, 0.22)" : "rgba(255, 23, 68, 0.18)",
                                                    }}
                                                />
                                                <span className="relative font-semibold">{fmtCompact(row.pe?.oi)}</span>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </div>

                {/* Compact Footer Legend */}
                <div
                    className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-1.5 text-[0.625rem] shrink-0"
                    style={{ borderColor: "var(--tv-tb-divider)", color: "var(--tv-tb-text-muted)" }}
                >
                    <div className="flex items-center gap-3">
                        <span className="inline-flex items-center gap-1">
                            <span className="h-2 w-2 rounded-full bg-[#00c853]" /> Call OI / LTP
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <span className="h-2 w-2 rounded-full bg-[#ff1744]" /> Put OI / LTP
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <span className="h-2 w-2 rounded-full bg-[#ffb300]" /> ATM Strike
                        </span>
                    </div>
                    <span>{onSelectContract ? "Click any Call/Put LTP to load strike · Esc to close" : data?.isLive ? "Live feed" : data?.snapshotDate ? `Snapshot: ${data.snapshotDate}` : parsed.market === "crypto" ? "Delta Exchange" : "Press Esc to close"}</span>
                </div>
            </div>
        </div>
    );
}
