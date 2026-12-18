// services/fxRateService.js — USD → INR rate for converting Delta Exchange's
// USD-denominated crypto option prices into the paper-trade wallet's rupee
// balance (paper_wallets.balance is a single shared INR figure for BOTH
// Indian and Crypto paper trading — see paperTradeConfig.js / CLAUDE.md
// Paper Trade section). Without this, a crypto leg's USD premium/margin would
// be debited/credited against the ₹ wallet 1:1, silently treating dollars as
// rupees. Mirrors the same open.er-api.com source + fallback the client uses
// (client/src/pages/PaperTrade.jsx's FX refresh effect), cached server-side
// so every trade in a window shares one rate instead of one fetch per trade.
const FALLBACK_USD_INR = 86.5;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 min

let cached = { rate: FALLBACK_USD_INR, at: 0 };

async function getUsdInrRate() {
    if (Date.now() - cached.at < CACHE_TTL_MS) return cached.rate;
    try {
        const res = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(3000) });
        if (res.ok) {
            const data = await res.json();
            const rate = Number(data?.rates?.INR);
            if (rate > 0) {
                cached = { rate, at: Date.now() };
                return rate;
            }
        }
    } catch (err) {
        console.warn("[fxRateService] USD/INR fetch failed, using fallback:", err.message);
    }
    // Keep serving the last good rate (or the fallback) without refreshing
    // the timestamp, so a transient outage retries on the next call instead
    // of being cached as "fresh" for the full TTL.
    return cached.rate;
}

module.exports = { getUsdInrRate };
