/**
 * dayTraderApi.js
 * Client API for the 11 Indian Market Day Trader AI Skills.
 */

const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:5001";

async function authedFetch(endpoint, token, options = {}) {
    const headers = {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
    };

    const res = await fetch(`${API_BASE}${endpoint}`, {
        ...options,
        headers,
    });

    const body = await res.json().catch(() => ({}));

    if (!res.ok) {
        const error = new Error(body.message || body.error || `HTTP ${res.status}`);
        error.status = res.status;
        error.code = body.code;
        throw error;
    }

    return body;
}

export async function fetchDeskSummary(token, symbol = "NIFTY") {
    return authedFetch(`/api/day-trader/summary?symbol=${encodeURIComponent(symbol)}`, token);
}

export async function fetchMarketSession(token) {
    return authedFetch("/api/day-trader/session", token);
}

export async function fetchScanner(token, symbol = "NIFTY") {
    return authedFetch(`/api/day-trader/scanner?symbol=${encodeURIComponent(symbol)}`, token);
}

export async function fetchNews(token, symbol = "NIFTY") {
    return authedFetch(`/api/day-trader/news?symbol=${encodeURIComponent(symbol)}`, token);
}

export async function fetchEntry(token, symbol = "NIFTY", setupType = "ORB_BREAKOUT", side = "BUY") {
    return authedFetch(`/api/day-trader/entry?symbol=${encodeURIComponent(symbol)}&setupType=${encodeURIComponent(setupType)}&side=${encodeURIComponent(side)}`, token);
}

export async function fetchExit(token, symbol = "NIFTY", entryPrice = null, side = "BUY") {
    const q = entryPrice ? `&entryPrice=${entryPrice}` : "";
    return authedFetch(`/api/day-trader/exit?symbol=${encodeURIComponent(symbol)}&side=${encodeURIComponent(side)}${q}`, token);
}

export async function runTimeMachine(token, params) {
    return authedFetch("/api/day-trader/timemachine", token, {
        method: "POST",
        body: JSON.stringify(params),
    });
}

export async function checkRisk(token, tradePlan) {
    return authedFetch("/api/day-trader/risk", token, {
        method: "POST",
        body: JSON.stringify(tradePlan),
    });
}

export async function fetchBudget(token, symbol, params = {}) {
    return authedFetch("/api/day-trader/budget", token, {
        method: "POST",
        body: JSON.stringify({ symbol, ...params }),
    });
}

export async function stageOrderTicket(token, params) {
    return authedFetch("/api/day-trader/broker/stage", token, {
        method: "POST",
        body: JSON.stringify(params),
    });
}

export async function executeOrderTicket(token, params) {
    return authedFetch("/api/day-trader/broker/execute", token, {
        method: "POST",
        body: JSON.stringify(params),
    });
}

export async function fetchAlerts(token, symbol = "NIFTY") {
    return authedFetch(`/api/day-trader/alerts?symbol=${encodeURIComponent(symbol)}`, token);
}

export async function fetchAnalyst(token, symbol = "NIFTY") {
    return authedFetch(`/api/day-trader/analyst?symbol=${encodeURIComponent(symbol)}`, token);
}

export async function fetchFiiDii(token, symbol = "NIFTY") {
    return authedFetch(`/api/day-trader/fii-dii?symbol=${encodeURIComponent(symbol)}`, token);
}
