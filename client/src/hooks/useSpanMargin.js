// client/src/hooks/useSpanMargin.js — exchange margin for a basket of NSE/BSE option legs,
// priced server-side from NSE Clearing's SPAN risk file (POST /api/margin/calculate,
// see server/services/spanMarginService.js).
//
// Returns the server result only while it still matches the current legs (null while a
// new quote is in flight, for crypto/empty baskets, or when SPAN can't price the legs), so
// callers fall back to their local estimate instead of showing a stale number.
//
// Network-error retry (2026-11-02): a `fetch` that throws (backend unreachable,
// transient network blip — distinct from the backend successfully responding
// with `{available:false}` because SPAN genuinely has no data for these
// strikes) used to be cached as a permanent miss for that leg combination —
// the effect only re-runs when `symbol`/`legs` change, so a user who leaves
// the same strategy open across a network outage got stuck on the local
// "Estimate" fallback forever, even after connectivity came back, until they
// edited a leg. Now a network-error result retries on a fixed interval
// (RETRY_MS) until it succeeds or the legs actually change.
import { useEffect, useMemo, useRef, useState } from "react";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5001";
const RETRY_MS = 5000;

/**
 * @param {string} symbol
 * @param {number} spot          only sent along; changes in spot alone don't re-quote
 * @param {Array<{expiry, strike, type, action, lots, lotSize}>} legs  [] disables the hook
 * @returns {{ margin, standaloneMargin, perLeg, file, ... } | null}
 */
export function useSpanMargin(symbol, spot, legs) {
    const [quote, setQuote] = useState(null);
    const reqRef = useRef(0);
    const spotRef = useRef(spot);
    useEffect(() => {
        spotRef.current = spot;
    }, [spot]);
    const key = useMemo(() => JSON.stringify([symbol, legs]), [symbol, legs]);

    useEffect(() => {
        if (!symbol || !legs?.length) return undefined;
        const id = ++reqRef.current;
        let retryTimer = null;

        const fetchQuote = (delay) => {
            const timer = setTimeout(async () => {
                let result = { available: false };
                let networkError = false;
                try {
                    const res = await fetch(`${API_BASE}/api/margin/calculate`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ symbol, spot: spotRef.current, legs }),
                    });
                    result = await res.json();
                } catch {
                    // backend/network unreachable — distinct from a successful
                    // {available:false} response, which means SPAN legitimately
                    // has no data for these strikes and retrying is pointless.
                    networkError = true;
                }
                if (id !== reqRef.current) return;
                setQuote({ key, result });
                if (networkError) retryTimer = fetchQuote(RETRY_MS);
            }, delay);
            return timer;
        };

        const firstTimer = fetchQuote(300);
        return () => {
            clearTimeout(firstTimer);
            if (retryTimer) clearTimeout(retryTimer);
        };
    }, [key, symbol, legs]);

    return quote?.key === key && quote.result?.available ? quote.result : null;
}

/** "NSE SPAN · 20261019.i3" label for a SPAN result, or the fallback label. */
export function spanSourceLabel(span, fallback = "Estimate") {
    return span ? `NSE SPAN · ${span.file?.replace(/^nsccl\./, "") || ""}` : fallback;
}
