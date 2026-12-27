// services/equityApi.js — Client service for real-time and DB equity data endpoints
const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5001";

async function request(endpoint, { timeoutMs = 15000 } = {}) {
    const url = `${API_URL}/api/equity${endpoint}`;
    const res = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
        let message = `HTTP ${res.status}`;
        try {
            const body = await res.json();
            message = body.error || message;
        } catch {
            // non-json
        }
        throw new Error(message);
    }
    return await res.json();
}

export async function fetchMarketMap() {
    return request("/market-map");
}

export async function fetch52WeekHighLow() {
    return request("/52-week-high-low", { timeoutMs: 30000 });
}

export async function fetchIndustryMomentum() {
    return request("/industry-momentum");
}

export async function fetchMostActive() {
    return request("/most-active");
}

export async function fetchMoneyFlow({ refresh = false } = {}) {
    const qs = refresh ? "?refresh=1" : "";
    return request(`/money-flow${qs}`, { timeoutMs: 30000 });
}

export async function fetchSectorIndices() {
    return request("/sectors");
}

export async function fetchSectorPerformance({ mode = "live", date = "" } = {}) {
    const qs = new URLSearchParams();
    qs.set("mode", mode === "historical" ? "historical" : "live");
    if (mode === "historical" && date) qs.set("date", date);
    return request(`/sector-performance?${qs.toString()}`, { timeoutMs: 30000 });
}

export async function fetchRrgSnapshot({ timeframe = "weekly", benchmark = "NIFTY-INDEX" } = {}) {
    return request(
        `/rrg-snapshot?timeframe=${encodeURIComponent(timeframe)}&benchmark=${encodeURIComponent(benchmark)}`,
        { timeoutMs: 30000 }
    );
}

export async function fetchCandlestickScanner({ refresh = false, timeframe = "1d" } = {}) {
    const params = new URLSearchParams();
    if (timeframe) params.set("tf", timeframe);
    if (refresh) params.set("refresh", "1");
    const qs = params.toString() ? `?${params.toString()}` : "";
    return request(`/candlestick-scanner${qs}`, { timeoutMs: 45000 });
}

export async function fetchDojiScanner() {
    return fetchCandlestickScanner();
}

export async function fetchPrevDayHighLow() {
    return request("/prev-day-high-low");
}

export async function fetchProfitHunter() {
    return request("/profit-hunter");
}

export async function fetchProfitHunterSectorStocks(sectorId, { date = "" } = {}) {
    const qs = date ? `?date=${encodeURIComponent(date)}` : "";
    return request(`/profit-hunter/${encodeURIComponent(sectorId)}/stocks${qs}`, { timeoutMs: 25000 });
}

export async function fetchFutureHeatmap(expiry = "") {
    const qs = expiry ? `?expiry=${encodeURIComponent(expiry)}` : "";
    return request(`/future-heatmap${qs}`, { timeoutMs: 25000 });
}

export async function fetchSmcChart(symbol, tf = "15m") {
    return request(`/smc-chart/${encodeURIComponent(String(symbol || "NIFTY").toUpperCase())}?tf=${encodeURIComponent(tf)}`);
}

export async function fetchCryptoTickers() {
    const res = await fetch(`${API_URL}/api/crypto/tickers`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    return body.result || [];
}
