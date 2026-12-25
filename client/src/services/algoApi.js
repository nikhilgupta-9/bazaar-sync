// client/src/services/algoApi.js
const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5001";

export async function fetchAlgoSymbols() {
    const res = await fetch(`${API_URL}/api/algo/symbols`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Failed to load symbols (${res.status})`);
    return res.json();
}

export async function fetchAlgoEvaluation({
    symbol = "NIFTY",
    date = "",
    expiry = "",
    targetPts = 15,
    stopLossPts = 15,
    lots = 1,
    crossMode = "close",
    scan = true,
} = {}) {
    const url = new URL(`${API_URL}/api/algo/evaluate`);
    url.searchParams.set("symbol", symbol);
    if (date) url.searchParams.set("date", date);
    if (expiry) url.searchParams.set("expiry", expiry);
    url.searchParams.set("targetPts", String(targetPts));
    url.searchParams.set("stopLossPts", String(stopLossPts));
    url.searchParams.set("lots", String(lots));
    url.searchParams.set("crossMode", crossMode);
    if (scan) url.searchParams.set("scan", "1");

    const res = await fetch(url.toString(), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(30000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(body.error || `Request failed (${res.status})`);
    }
    return body;
}

export async function fetchFibAlgoEvaluation({
    symbol = "NIFTY",
    date = "",
    expiry = "",
    lots = 1,
    slMode = "half_zone",
    optionChoice = "BOTH",
} = {}) {
    const url = new URL(`${API_URL}/api/algo/fib-evaluate`);
    url.searchParams.set("symbol", symbol);
    if (date) url.searchParams.set("date", date);
    if (expiry) url.searchParams.set("expiry", expiry);
    url.searchParams.set("lots", String(lots));
    url.searchParams.set("slMode", slMode);
    url.searchParams.set("optionChoice", optionChoice);

    const res = await fetch(url.toString(), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(30000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(body.error || `Request failed (${res.status})`);
    }
    return body;
}

export async function fetchTuesdayAlgoEvaluation({
    symbol = "NIFTY",
    date = "",
    capitalCap = 400000,
    decayPct = 50,
    hedgeMin = 5,
    hedgeMax = 10,
} = {}) {
    const url = new URL(`${API_URL}/api/algo/tuesday-evaluate`);
    url.searchParams.set("symbol", symbol);
    if (date) url.searchParams.set("date", date);
    url.searchParams.set("capitalCap", String(capitalCap));
    url.searchParams.set("decayPct", String(decayPct));
    url.searchParams.set("hedgeMin", String(hedgeMin));
    url.searchParams.set("hedgeMax", String(hedgeMax));

    const res = await fetch(url.toString(), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(45000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(body.error || `Request failed (${res.status})`);
    }
    return body;
}
