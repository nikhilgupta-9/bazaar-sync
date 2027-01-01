// services/liveSocket.js — the ONE live-data path for the frontend.
//
// React talks only to our own backend's socket.io server (VITE_API_URL) —
// never to the broker, never to MySQL. The backend broadcasts "latestTicks"
// frames (built from its in-memory market cache) roughly once a second per
// subscribed symbol, plus "marketStatus" heartbeats.
//
// One shared socket per tab; ref-counted per symbol so unsubscribing in one
// component never kicks other active subscribers out of the server room.

import { io } from "socket.io-client";

const RAW_API_URL = import.meta.env.VITE_API_URL || "http://localhost:5001";

// Socket.IO treats a path segment (like "/api") as a namespace name, not a base
// path — our server only listens on the default "/" namespace. Always connect
// to the HTTP(S) origin so VITE_API_URL ending in "/api" never breaks live ticks.
function resolveSocketUrl(raw) {
    const normalized = String(raw || "")
        .trim()
        .replace(/^ws:\/\//i, "http://")
        .replace(/^wss:\/\//i, "https://")
        .replace(/\/+$/, "");
    try {
        return new URL(normalized).origin;
    } catch {
        return normalized.replace(/\/api$/i, "") || "http://localhost:5001";
    }
}

const SOCKET_URL = resolveSocketUrl(RAW_API_URL);

let socket = null;
const symbolRefCounts = new Map();

export function getLiveSocket() {
    if (!socket) {
        socket = io(SOCKET_URL, {
            // Polling first lets Socket.IO connect reliably behind live proxies/CDNs
            // that mishandle initial WS upgrades, then automatically upgrades to WS.
            transports: ["polling", "websocket"],
            reconnection: true,
            reconnectionDelay: 2000,
            reconnectionDelayMax: 30000,
        });
        socket.on("connect", () => {
            for (const [sym, count] of symbolRefCounts.entries()) {
                if (count > 0) socket.emit("subscribe", { symbol: sym });
            }
        });
    }
    return socket;
}

/**
 * Subscribe to one symbol's live frames.
 * @param {string} symbol  NIFTY | BANKNIFTY | FINNIFTY | ...
 * @param {(frame: object) => void} onTicks       "latestTicks" frames for this symbol
 * @param {(status: object) => void} [onStatus]   "marketStatus" heartbeats
 * @returns {() => void} unsubscribe/cleanup function
 */
export function subscribeLiveTicks(symbol, onTicks, onStatus) {
    const s = getLiveSocket();
    const sym = String(symbol || "").trim().toUpperCase();
    if (!sym) return () => {};

    const prevCount = symbolRefCounts.get(sym) || 0;
    symbolRefCounts.set(sym, prevCount + 1);

    const handleTicks = (frame) => {
        if (frame && String(frame.symbol || "").trim().toUpperCase() === sym) onTicks(frame);
    };
    const handleStatus = (status) => {
        if (onStatus) onStatus(status);
    };

    s.on("latestTicks", handleTicks);
    if (onStatus) s.on("marketStatus", handleStatus);
    if (prevCount === 0 && s.connected) {
        s.emit("subscribe", { symbol: sym });
    }

    let cleanedUp = false;
    return () => {
        if (cleanedUp) return;
        cleanedUp = true;
        s.off("latestTicks", handleTicks);
        if (onStatus) s.off("marketStatus", handleStatus);

        const nextCount = (symbolRefCounts.get(sym) || 1) - 1;
        if (nextCount <= 0) {
            symbolRefCounts.delete(sym);
            s.emit("unsubscribe", { symbol: sym });
        } else {
            symbolRefCounts.set(sym, nextCount);
        }
    };
}
