const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5001";

async function handle(res) {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    return body;
}

// Public — live Indian market news (ET, LiveMint, Moneycontrol, Google News).
export async function fetchNews({ refresh = false } = {}) {
    const qs = refresh ? "?refresh=1" : "";
    return handle(
        await fetch(`${API_URL}/api/nse/news${qs}`, {
            signal: AbortSignal.timeout(15000),
        })
    );
}

// Public — NSE/BSE corporate actions & top 200 results calendar.
export async function fetchEventCalendar({ refresh = false } = {}) {
    const qs = refresh ? "?refresh=1" : "";
    return handle(
        await fetch(`${API_URL}/api/nse/event-calendar${qs}`, {
            signal: AbortSignal.timeout(15000),
        })
    );
}

// Public — Live NSE/BSE FII & DII Cash + F&O institutional flows (₹ Cr).
export async function fetchFiiDii({ refresh = false } = {}) {
    const qs = refresh ? "?refresh=1" : "";
    return handle(
        await fetch(`${API_URL}/api/nse/fii-dii${qs}`, {
            signal: AbortSignal.timeout(15000),
        })
    );
}
