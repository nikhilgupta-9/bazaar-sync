// services/marketCache.js — in-memory live tick cache (Express process).
//
// A Map keyed by instrument token, populated ONLY from the market worker's
// IPC summaries (see services/workerManager.js). Never populated from MySQL
// on a timer — MySQL is the persistence tier, this is the live tier.
//
// Read by services/socketBroadcast.js (socket.io push) and by
// services/optionChainService.js (live REST responses while the market is
// open).

const STALE_MS = Number(process.env.MARKET_CACHE_STALE_MS || 120000); // 2 min

// token -> { kind, underlying, strike, right, expiry, lotSize,
//            ltp, volume, oi, oiChangePercent, timestamp, receivedAt }
const cache = new Map();
const tickListeners = new Set();

let lastUpdateAt = 0;
let feedConnected = false;

function addTickListener(fn) {
    if (typeof fn === "function") {
        tickListeners.add(fn);
        return () => tickListeners.delete(fn);
    }
    return () => {};
}

function applyTicks(ticks) {
    const now = Date.now();
    for (const t of ticks) {
        cache.set(t.token, { ...t, receivedAt: now });
    }
    lastUpdateAt = now;

    for (const fn of tickListeners) {
        try {
            fn(ticks);
        } catch (err) {
            console.error("[marketCache:listenerError]", err.message);
        }
    }
}

function setFeedConnected(connected) {
    feedConnected = connected;
}

function clear() {
    cache.clear();
    lastUpdateAt = 0;
}

/** True when the cache has recent data to serve live views from. */
function isFresh() {
    return lastUpdateAt > 0 && Date.now() - lastUpdateAt < STALE_MS;
}

function getStatus() {
    return { feedConnected, lastUpdateAt, entries: cache.size, fresh: isFresh() };
}

function getSpot(underlying) {
    const sym = (underlying || "").toUpperCase();
    for (const [, e] of cache) {
        if ((e.kind === "index" || e.kind === "stock" || e.kind === "spot") && e.underlying === sym) return e;
    }
    return null;
}

/** India VIX entry ({ ltp, timestamp, ... }), or null if not yet ticked. */
function getVix() {
    for (const [, e] of cache) {
        if (e.kind === "vix") return e;
    }
    return null;
}

/** Nearest-future entry for an underlying ({ ltp, expiry, lotSize, ... }), or null. */
function getFuture(underlying) {
    const sym = underlying.toUpperCase();
    for (const [, e] of cache) {
        if (e.kind === "future" && e.underlying === sym) return e;
    }
    return null;
}

/** lotSize for an underlying's option contracts, from any cached option entry. */
function getLotSize(underlying) {
    const sym = underlying.toUpperCase();
    for (const [, e] of cache) {
        if (e.kind === "option" && e.underlying === sym && e.lotSize) return e.lotSize;
    }
    return null;
}

/** Get tick for a specific instrument token, or null. */
function getTickByToken(token) {
    if (!token) return null;
    return cache.get(String(token)) || null;
}

/** Get list of all expiries currently present in cache for this underlying. */
function getExpiries(underlying) {
    const sym = (underlying || "").toUpperCase();
    const set = new Set();
    for (const [, e] of cache) {
        if (e.kind === "option" && e.underlying === sym && e.expiry) {
            set.add(e.expiry);
        }
    }
    return [...set].sort();
}

/**
 * All live option entries for an underlying, grouped per strike:
 *   { spot, expiry, rows: [{ strike, ce: {...}|null, pe: {...}|null }] }
 * If requestedExpiry is specified, returns rows matching that expiry.
 * Otherwise, defaults to the nearest expiry available in cache.
 * Returns null when the cache holds nothing usable for the symbol.
 */
function getChain(underlying, requestedExpiry = null) {
    const sym = underlying.toUpperCase();
    const spotEntry = getSpot(sym);

    let targetExpiry = requestedExpiry;
    if (!targetExpiry) {
        for (const [, e] of cache) {
            if (e.kind === "option" && e.underlying === sym && e.expiry) {
                if (!targetExpiry || e.expiry < targetExpiry) {
                    targetExpiry = e.expiry;
                }
            }
        }
    }

    const byStrike = new Map();
    for (const [, e] of cache) {
        if (e.kind !== "option" || e.underlying !== sym) continue;
        if (targetExpiry && e.expiry !== targetExpiry) continue;
        let row = byStrike.get(e.strike);
        if (!row) {
            row = { strike: e.strike, ce: null, pe: null };
            byStrike.set(e.strike, row);
        }
        const side = {
            token: e.token,
            ltp: e.ltp,
            volume: e.volume,
            oi: e.oi,
            oiChangePercent: e.oiChangePercent,
            totalBuyQty: e.totalBuyQty,
            totalSellQty: e.totalSellQty,
            timestamp: e.timestamp,
        };
        if (e.right === "CE") row.ce = side;
        else if (e.right === "PE") row.pe = side;
    }

    if (byStrike.size === 0 && !spotEntry) return null;

    return {
        spot: spotEntry ? spotEntry.ltp : null,
        spotTimestamp: spotEntry ? spotEntry.timestamp : null,
        expiry: targetExpiry,
        rows: [...byStrike.values()].sort((a, b) => a.strike - b.strike),
    };
}

/** Compact per-symbol summary used by the socket.io broadcaster. */
function getBroadcastPayload(underlying, requestedExpiry = null) {
    const chain = getChain(underlying, requestedExpiry);
    if (!chain) return null;
    const vix = getVix();
    const future = getFuture(underlying);
    return {
        symbol: underlying.toUpperCase(),
        spot: chain.spot,
        expiry: chain.expiry,
        vix: vix ? vix.ltp : null,
        futurePrice: future ? future.ltp : null,
        futureExpiry: future ? future.expiry : null,
        ticks: chain.rows.map((r) => ({
            strike: r.strike,
            ceLtp: r.ce ? r.ce.ltp : null,
            ceOi: r.ce ? r.ce.oi : null,
            ceVolume: r.ce ? r.ce.volume : null,
            ceBuyQty: r.ce ? r.ce.totalBuyQty : null,
            ceSellQty: r.ce ? r.ce.totalSellQty : null,
            // Per-contract last-tick time (ms epoch) — the frontend flags a
            // contract as "stale" (amber ⚠, carried-forward value) when its
            // own timestamp falls far behind while the feed is otherwise
            // live, e.g. an illiquid strike or one that drifted outside the
            // worker's ±15-strike subscription window.
            ceTs: r.ce ? r.ce.timestamp ?? null : null,
            peLtp: r.pe ? r.pe.ltp : null,
            peOi: r.pe ? r.pe.oi : null,
            peVolume: r.pe ? r.pe.volume : null,
            peBuyQty: r.pe ? r.pe.totalBuyQty : null,
            peSellQty: r.pe ? r.pe.totalSellQty : null,
            peTs: r.pe ? r.pe.timestamp ?? null : null,
        })),
        timestamp: lastUpdateAt,
    };
}

module.exports = {
    applyTicks,
    setFeedConnected,
    clear,
    isFresh,
    getStatus,
    getSpot,
    getVix,
    getFuture,
    getLotSize,
    getTickByToken,
    getExpiries,
    getChain,
    getBroadcastPayload,
    addTickListener,
    _getRawCacheForDebug: () => cache,
};
