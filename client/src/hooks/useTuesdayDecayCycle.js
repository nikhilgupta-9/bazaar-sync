import { useCallback, useEffect, useState } from "react";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5001";

/**
 * Polls `/api/strategies/tuesday-decay/active` every 5s and exposes actions
 * to start a new weekly Tuesday roll cycle or run an immediate tick check.
 */
export function useTuesdayDecayCycle(symbol = "NIFTY", pollMs = 5000) {
    const [cycle, setCycle] = useState(null);
    const [cycles, setCycles] = useState([]);
    const [loading, setLoading] = useState(true);
    const [starting, setStarting] = useState(false);
    const [monitoring, setMonitoring] = useState(false);
    const [error, setError] = useState("");

    const refresh = useCallback(async () => {
        try {
            const url = new URL(`${API_URL}/api/strategies/tuesday-decay/active`);
            if (symbol) url.searchParams.set("symbol", symbol);
            const res = await fetch(url.toString(), {
                headers: { Accept: "application/json" },
                signal: AbortSignal.timeout(15000),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
            setCycle(data?.id ? data : null);
            setCycles(Array.isArray(data?.cycles) ? data.cycles : []);
            setError("");
        } catch (err) {
            setError(err.message || "Failed to load active cycle");
        } finally {
            setLoading(false);
        }
    }, [symbol]);

    useEffect(() => {
        setLoading(true);
        refresh();
        const id = setInterval(refresh, pollMs);
        return () => clearInterval(id);
    }, [refresh, pollMs]);

    const startCycle = useCallback(
        async (targetSymbol = symbol) => {
            setStarting(true);
            setError("");
            try {
                const res = await fetch(`${API_URL}/api/strategies/tuesday-decay/start`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", Accept: "application/json" },
                    body: JSON.stringify({ symbol: targetSymbol }),
                    signal: AbortSignal.timeout(30000),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || `Failed to start cycle (${res.status})`);
                await refresh();
                return data;
            } catch (err) {
                const msg = err.message || "Failed to start Tuesday roll";
                setError(msg);
                throw new Error(msg);
            } finally {
                setStarting(false);
            }
        },
        [symbol, refresh]
    );

    const runMonitor = useCallback(async () => {
        setMonitoring(true);
        setError("");
        try {
            const res = await fetch(`${API_URL}/api/strategies/tuesday-decay/monitor`, {
                method: "POST",
                headers: { Accept: "application/json" },
                signal: AbortSignal.timeout(30000),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `Tick check failed (${res.status})`);
            await refresh();
            return data;
        } catch (err) {
            const msg = err.message || "Tick monitor check failed";
            setError(msg);
            throw new Error(msg);
        } finally {
            setMonitoring(false);
        }
    }, [refresh]);

    return { cycle, cycles, loading, starting, monitoring, error, refresh, startCycle, runMonitor };
}

export default useTuesdayDecayCycle;
