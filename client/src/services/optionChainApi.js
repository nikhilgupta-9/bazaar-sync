// services/optionChainApi.js
const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5001";

/**
 * Fetch option chain data with market awareness
 */
export async function fetchOptionChain(symbol, expiry, forceLive = false) {
    try {
        const url = new URL(`${API_URL}/api/option-chain/${symbol.toLowerCase()}`);
        if (expiry) url.searchParams.set("expiry", expiry);
        if (forceLive) url.searchParams.set("forceLive", "true");

        console.log(`[API] Fetching: ${url.toString()}`);
        
        const res = await fetch(url, {
            method: 'GET',
            headers: {
                'Accept': 'application/json',
            },
            // Add timeout
            signal: AbortSignal.timeout(30000)
        });
        
        if (!res.ok) {
            let errorMessage = `Request failed (${res.status})`;
            try {
                const body = await res.json();
                errorMessage = body.error || errorMessage;
            } catch {
                // If response is not JSON
                const text = await res.text();
                errorMessage = text || errorMessage;
            }
            throw new Error(errorMessage);
        }
        
        return await res.json();
    } catch (err) {
        // AbortSignal.timeout() rejects with a DOMException named
        // 'TimeoutError', not 'AbortError' — checking only 'AbortError' let
        // the raw browser message ("signal timed out") leak straight to the
        // UI instead of this friendly one. A manual AbortController().abort()
        // elsewhere would still be 'AbortError', so both are checked.
        if (err.name === 'AbortError' || err.name === 'TimeoutError') {
            throw new Error('Request timeout - server took too long to respond', { cause: err });
        }
        if (err.code === 'ECONNREFUSED' || (err.message && err.message.includes('Failed to fetch'))) {
            throw new Error('Cannot connect to server. Please check if the backend is running on port 5001', { cause: err });
        }
        throw err;
    }
}

/**
 * Every symbol with real data in option_chain_history (indices + stocks),
 * for the Select Asset dropdown — replaces the old hardcoded 3-symbol list
 * now that Bhavcopy/Breeze backfills cover ~280 symbols.
 */
export async function fetchSymbolList() {
    const res = await fetch(`${API_URL}/api/option-chain/symbols/list`, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`Symbol list fetch failed (${res.status})`);
    return res.json(); // { indices: [...], stocks: [...], liveSymbols: [...] }
}

/**
 * All 7 NSE/BSE F&O indices + India VIX in one lightweight call — powers
 * the navbar's scrolling ticker marquee. See optionChainController.js's
 * getIndexQuotes for why this exists instead of calling fetchOptionChain
 * 8 times (that endpoint computes the full option chain/ATM/max-pain per
 * call — far heavier than this needs).
 */
export async function fetchIndexQuotes() {
    const res = await fetch(`${API_URL}/api/option-chain/indices/quotes`, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`Index quotes fetch failed (${res.status})`);
    return res.json(); // { indices: [{ symbol, name, price, prevClose, change, changePercent }] }
}

/**
 * Force refresh and save snapshot
 */
export async function refreshOptionChain(symbol, expiry = null) {
    try {
        const url = new URL(`${API_URL}/api/option-chain/refresh`);
        const res = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
            },
            body: JSON.stringify({ symbol, expiry }),
        });
        
        if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || `Refresh failed (${res.status})`);
        }
        return res.json();
    } catch (err) {
        if (err.message && err.message.includes('Failed to fetch')) {
            throw new Error('Cannot connect to server. Please check if the backend is running', { cause: err });
        }
        throw err;
    }
}

/**
 * Fetch LTP history for a single contract (strike + expiry + right), for the
 * hover "view chart" action on the option chain LTP cells.
 */
/**
 * Fetch today's 1-minute intraday index price series (live_index_ticks,
 * falling back to the last trading day's ohlcv_data close when the market's
 * closed / worker hasn't started today) — powers Strategy Builder's
 * "Strategy Chart" / "NIFTY Chart" / "Strategy Chart + NIFTY Chart" tabs.
 * See server/routes/optionChain.js's GET /:symbol/intraday.
 */
export async function fetchIntraday(symbol) {
    const res = await fetch(`${API_URL}/api/option-chain/${symbol.toLowerCase()}/intraday`, {
        headers: { Accept: "application/json" },
    });
    if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Intraday fetch failed (${res.status})`);
    }
    return res.json();
}

export async function fetchContractHistory(symbol, { strike, expiry, right }) {
    const url = new URL(`${API_URL}/api/option-chain/${symbol.toLowerCase()}/contract-history`);
    url.searchParams.set("strike", strike);
    url.searchParams.set("expiry", expiry);
    url.searchParams.set("right", right);

    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Contract history fetch failed (${res.status})`);
    }
    return res.json();
}

export async function fetchEpmAnalysis(symbol, { expiry, strike, right, horizon = "expiry", calibrated = true } = {}) {
    const url = new URL(`${API_URL}/api/option-chain/${encodeURIComponent(symbol.toLowerCase())}/epm`);
    if (expiry) url.searchParams.set("expiry", expiry);
    if (strike != null) url.searchParams.set("strike", strike);
    if (right) url.searchParams.set("right", right);
    if (horizon) url.searchParams.set("horizon", horizon);
    url.searchParams.set("calibrated", String(Boolean(calibrated)));

    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `EPM analysis fetch failed (${res.status})`);
    }
    return res.json();
}

/**
 * Fetch aligned MultiStrike / Straddle Chart series + 5m/15m/1h footprint data.
 * strikes: array of { strike, right } or "25300:CE,25300:PE" string.
 */
export async function fetchMultistrikeData(symbol, { expiry, strikes = [], mode = "live", date = null, timeframe = "1m", prevDay = true } = {}) {
    const url = new URL(`${API_URL}/api/option-chain/${encodeURIComponent(symbol.toLowerCase())}/multistrike`);
    if (expiry) url.searchParams.set("expiry", expiry);
    const strikesParam = Array.isArray(strikes)
        ? strikes.map((s) => (typeof s === "string" ? s : `${s.strike}:${s.right}`)).join(",")
        : String(strikes || "");
    if (strikesParam) url.searchParams.set("strikes", strikesParam);
    if (mode) url.searchParams.set("mode", mode);
    if (date) url.searchParams.set("date", date);
    if (timeframe) url.searchParams.set("timeframe", timeframe);
    url.searchParams.set("prevDay", String(Boolean(prevDay)));

    const res = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `MultiStrike fetch failed (${res.status})`);
    }
    return res.json();
}

/**
 * Fetch stored OHLCV history for the underlying (index/stock), for the
 * Strategy Builder's "Underlying Chart" tab. Reads ohlcv_data only — see
 * server/routes/optionChain.js's /:symbol/underlying-history.
 */
export async function fetchUnderlyingHistory(symbol, days = 30) {
    const url = new URL(`${API_URL}/api/option-chain/${symbol.toLowerCase()}/underlying-history`);
    url.searchParams.set("days", days);

    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Underlying history fetch failed (${res.status})`);
    }
    return res.json();
}

/**
 * Test connection to backend
 */
export async function testConnection() {
    try {
        const res = await fetch(`${API_URL}/health`);
        if (!res.ok) throw new Error(`Health check failed (${res.status})`);
        return await res.json();
    } catch (err) {
        throw new Error(`Cannot connect to server: ${err.message}`, { cause: err });
    }
}

// Live streaming moved to socket.io — see services/liveSocket.js
// (subscribeLiveTicks). The old raw-WebSocket path was removed so there is
// exactly one live-data path in the codebase.