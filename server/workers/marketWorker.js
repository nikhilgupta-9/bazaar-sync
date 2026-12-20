// workers/marketWorker.js — dedicated market-data process.
//
// Run standalone (`node workers/marketWorker.js`) or forked from the Express
// process by cron/marketStart.js. This process:
//   1. logs in to Angel One SmartAPI (workers/login.js — TOTP, no manual step)
//   2. connects the WebSocket feed (workers/websocket.js)
//   3. subscribes NIFTY/BANKNIFTY/FINNIFTY spot + their option chains
//      (tokens resolved from the instrument master, strikes around ATM)
//   4. validates every tick, pushes it into the buffer (workers/buffer.js),
//      which bulk-inserts tiered snapshots via workers/databaseWriter.js
//   5. if forked, sends lightweight latest-tick summaries up over IPC
//      (process.send) — never the whole buffer, never any auth token
//
// HARD RULE: nothing here requires express, touches req/res, or serves HTTP.
// The only outbound surfaces are MySQL (own pool — own process) and IPC.
//
// Storage tiers (see schema.sql):
//   live_index_ticks       per symbol, one row/minute (first tick after the
//                          minute rolls over — was every tick until
//                          2026-08-12, a real driver of DB disk growth)
//   live_option_ticks      per option token, one row/minute (same fix; was
//                          "at most every 2s", a fixed-interval throttle,
//                          not minute-aligned)
//   live_greeks_snapshots  per option token, every 5 s (IV/greeks computed here)
//   pcr_snapshots          per symbol, every 60 s
//   oi_summary_snapshots   per symbol+strike, every 60 s

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const { getSession, logout } = require("./login");
const { AngelOneWebSocket, MODE, EXCHANGE } = require("./websocket");
const { TickBuffer } = require("./buffer");
const { closePool } = require("./databaseWriter");
const instrumentMaster = require("../services/instrumentMaster");
const bs = require("../utils/blackScholes");
const { workerLogger } = require("../config/logger");

const DEFAULT_SYMBOLS = "NIFTY,BANKNIFTY,FINNIFTY,MIDCPNIFTY,SENSEX,BANKEX";
const SYMBOLS = (process.env.WORKER_SYMBOLS || DEFAULT_SYMBOLS)
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

// How many strikes either side of ATM to subscribe per symbol. Capped to 20
// strikes per side (±20 ATM window = ~41 strikes = 82 contracts per expiry)
// to strictly respect Angel One's ~1000-token limit across all active indices.
// 20/side (480 option tokens across 6 symbols, ~493 total) was too narrow —
// brokers (Upstox/Angel One's own app) and stockmojo both publish PCR off
// the much wider real NSE OI chain, so a ±20-strike window gave a visibly
// different PCR (found 2026-12-20). 30/side (~733 total, still ~270 under
// quota) widens OI coverage by 50% while staying safely inside the budget.
const STRIKES_PER_SIDE = Number(process.env.WORKER_STRIKES_PER_SIDE || 30);

const GREEKS_INTERVAL_MS = 5000;
const MINUTE_INTERVAL_MS = 60000;
const IPC_SUMMARY_INTERVAL_MS = 1000;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const buffer = new TickBuffer();
const ws = new AngelOneWebSocket(getSession);

// token -> { meta, ltp, volume, oi, oiChangePercent, open, high, low, close,
//            exchangeTimestamp, updatedAt, lastPersistedMinute }
const latest = new Map();
// token -> meta ({ kind:'index'|'option'|'stock'|'future'|'vix', underlying, strike, right, expiry, lotSize })
const tokenMeta = new Map();
// underlying -> latest spot ltp
const spot = new Map();
// underlying -> "YYYY-MM-DD HH:MM" of the last persisted live_index_ticks
const lastPersistedIndexMinute = new Map();
// tokens changed since the last IPC summary
const dirtyTokens = new Set();
// underlyings whose option chain subscription is done/in-flight
const optionsSubscribed = new Set();

let shuttingDown = false;

// ---------------------------------------------------------------------------
// Time helpers — IST date/time strings from an epoch-ms value, computed via
// explicit UTC arithmetic (project rule: no local-timezone Date methods).
// ---------------------------------------------------------------------------

function istParts(epochMs) {
    const d = new Date(epochMs + 5.5 * 60 * 60 * 1000);
    const date = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    const time = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}:${String(d.getUTCSeconds()).padStart(2, "0")}`;
    return { date, time };
}

// ---------------------------------------------------------------------------
// Subscription setup
// ---------------------------------------------------------------------------

async function subscribeIndices() {
    const nseTokens = [];
    const bseTokens = [];
    for (const sym of SYMBOLS) {
        const spotInfo = await instrumentMaster.getSpotToken(sym);
        if (!spotInfo || !spotInfo.token) {
            workerLogger.error(`No index token configured for ${sym} — skipping`);
            continue;
        }
        tokenMeta.set(spotInfo.token, { kind: "index", underlying: sym });
        if (spotInfo.exch === "BSE_CM" || spotInfo.exchSeg === "BSE") {
            bseTokens.push(spotInfo.token);
        } else {
            nseTokens.push(spotInfo.token);
        }
    }
    // QUOTE mode gives OHLC alongside LTP for the index tiles
    if (nseTokens.length) ws.subscribe(MODE.QUOTE, EXCHANGE.NSE_CM, nseTokens);
    if (bseTokens.length) ws.subscribe(MODE.QUOTE, EXCHANGE.BSE_CM, bseTokens);
}

// India VIX — single persistent index, no per-symbol expiry logic needed.
function subscribeVix() {
    const token = instrumentMaster.getVixToken();
    if (!token) {
        workerLogger.error("No India VIX token configured — skipping");
        return;
    }
    tokenMeta.set(token, { kind: "vix", underlying: "INDIAVIX" });
    ws.subscribe(MODE.QUOTE, EXCHANGE.NSE_CM, [token]);
}

// Nearest (front-month) future contract per symbol — resolved once at
// startup from the scrip master (no spot price needed, unlike options).
async function subscribeFutures() {
    for (const sym of SYMBOLS) {
        try {
            const future = await instrumentMaster.getNearestFuture(sym);
            if (!future) {
                workerLogger.debug(`No future contract found for ${sym} — skipping`);
                continue;
            }
            tokenMeta.set(future.token, {
                kind: "future",
                underlying: sym,
                expiry: future.expiry,
                lotSize: future.lotSize,
            });
            const exch = future.exchSeg === "BFO" ? EXCHANGE.BSE_FO : EXCHANGE.NSE_FO;
            ws.subscribe(MODE.QUOTE, exch, [future.token]);
            workerLogger.info(`${sym}: subscribed future contract (expiry ${future.expiry})`);
        } catch (err) {
            workerLogger.error(`Future subscription failed for ${sym}: ${err.message}`);
        }
    }
}

/**
 * Once we know an index/stock's spot price, pick the nearest
 * expiries (top 3 or requested expiry) and subscribe strikes around ATM in SnapQuote mode (needed for OI).
 */
async function subscribeOptionsFor(underlying, spotPrice, specificExpiry = null) {
    try {
        const expiries = await instrumentMaster.getExpiries(underlying);
        if (!expiries.length) {
            workerLogger.error(`No live expiries in scrip master for ${underlying}`);
            return;
        }

        // Subscribe requested expiry or nearest active expiries (top 2 for NIFTY/BANKNIFTY, top 1 for others)
        // to stay safely within Angel One's ~1000-token per-connection budget.
        const defaultCount = (underlying === "NIFTY" || underlying === "BANKNIFTY") ? 2 : 1;
        const targetExpiries = specificExpiry
            ? (expiries.includes(specificExpiry) ? [specificExpiry] : [])
            : expiries.slice(0, Math.min(defaultCount, expiries.length));

        for (const exp of targetExpiries) {
            const subKey = `${underlying}:${exp}`;
            if (optionsSubscribed.has(subKey)) continue;
            optionsSubscribed.add(subKey);

            try {
                const contracts = await instrumentMaster.getOptionContracts(underlying, exp, {
                    centerPrice: spotPrice,
                    strikesPerSide: STRIKES_PER_SIDE,
                });

                if (!contracts || !contracts.length) continue;

                const nseTokens = [];
                const bseTokens = [];

                for (const c of contracts) {
                    tokenMeta.set(c.token, {
                        kind: "option",
                        underlying,
                        strike: c.strike,
                        right: c.right,
                        expiry: c.expiry,
                        lotSize: c.lotSize,
                    });
                    if (c.exchSeg === "BFO") bseTokens.push(c.token);
                    else nseTokens.push(c.token);
                }

                // Batch subscriptions in chunks of 400 to respect frame limits
                const CHUNK_SIZE = 400;
                for (let i = 0; i < nseTokens.length; i += CHUNK_SIZE) {
                    const chunk = nseTokens.slice(i, i + CHUNK_SIZE);
                    ws.subscribe(MODE.SNAP_QUOTE, EXCHANGE.NSE_FO, chunk);
                }
                for (let i = 0; i < bseTokens.length; i += CHUNK_SIZE) {
                    const chunk = bseTokens.slice(i, i + CHUNK_SIZE);
                    ws.subscribe(MODE.SNAP_QUOTE, EXCHANGE.BSE_FO, chunk);
                }

                workerLogger.info(
                    `${underlying}: subscribed ${contracts.length} option contracts (expiry ${exp}, ATM ~${spotPrice})`
                );
            } catch (innerErr) {
                workerLogger.error(`Option subscription failed for ${underlying} ${exp}: ${innerErr.message}`);
                optionsSubscribed.delete(subKey);
            }
        }
    } catch (err) {
        workerLogger.error(`Option discovery failed for ${underlying}: ${err.message}`);
    }
}

/**
 * Dynamic on-demand subscription for any F&O symbol (indices or stocks) and optional expiry
 */
async function subscribeSymbol(symbol, expiry = null) {
    const sym = (symbol || "").toUpperCase();
    if (!sym) return;
    try {
        const spotInfo = await instrumentMaster.getSpotToken(sym);
        if (spotInfo && spotInfo.token) {
            const isIndex = spotInfo.exchSeg === "BSE" || sym.includes("NIFTY") || sym === "SENSEX" || sym === "BANKEX";
            tokenMeta.set(spotInfo.token, { kind: isIndex ? "index" : "stock", underlying: sym });
            const exch = spotInfo.exch === "BSE_CM" || spotInfo.exchSeg === "BSE" ? EXCHANGE.BSE_CM : EXCHANGE.NSE_CM;
            ws.subscribe(MODE.QUOTE, exch, [spotInfo.token]);
        }

        const future = await instrumentMaster.getNearestFuture(sym);
        if (future) {
            tokenMeta.set(future.token, {
                kind: "future",
                underlying: sym,
                expiry: future.expiry,
                lotSize: future.lotSize,
            });
            const futExch = future.exchSeg === "BFO" ? EXCHANGE.BSE_FO : EXCHANGE.NSE_FO;
            ws.subscribe(MODE.QUOTE, futExch, [future.token]);
        }

        const knownSpot = spot.get(sym);
        if (knownSpot) {
            await subscribeOptionsFor(sym, knownSpot, expiry);
        }
    } catch (err) {
        workerLogger.error(`Dynamic subscribe failed for ${sym}: ${err.message}`);
    }
}

// ---------------------------------------------------------------------------
// Tick handling
// ---------------------------------------------------------------------------

function isValidTick(tick) {
    if (!tick || !tick.token) return false;
    if (!Number.isFinite(tick.ltp) || tick.ltp <= 0) return false;
    if (tick.oi != null && (!Number.isFinite(tick.oi) || tick.oi < 0)) return false;
    if (tick.volume != null && (!Number.isFinite(tick.volume) || tick.volume < 0)) return false;
    return true;
}

ws.on("tick", (tick) => {
    if (!isValidTick(tick)) {
        workerLogger.debug(`Rejected malformed tick for token ${tick && tick.token}`);
        return;
    }
    const meta = tokenMeta.get(tick.token);
    if (!meta) return; // tick for something we didn't (knowingly) subscribe

    const now = Date.now();
    const ts = tick.exchangeTimestamp > 0 ? tick.exchangeTimestamp : now;
    const prev = latest.get(tick.token);
    const entry = {
        meta,
        ltp: tick.ltp,
        volume: tick.volume ?? (prev ? prev.volume : null),
        oi: tick.oi ?? (prev ? prev.oi : null),
        oiChangePercent: tick.oiChangePercent ?? (prev ? prev.oiChangePercent : null),
        // Real "number of buyers/sellers" proxy — Angel One's own WS 2.0
        // QUOTE-mode payload carries total pending buy/sell quantity at the
        // best bid/ask (parseBinaryTick already decodes these at offsets
        // 75/83), but they were parsed and immediately discarded here —
        // never stored on `entry`, never sent over IPC, so the option chain
        // had no way to show them even though the broker already provides
        // them. Not a headcount of literal buyers/sellers (brokers don't
        // expose that), but the standard exchange-level buy-side vs
        // sell-side quantity figure for this contract.
        totalBuyQty: tick.totalBuyQty ?? (prev ? prev.totalBuyQty : null),
        totalSellQty: tick.totalSellQty ?? (prev ? prev.totalSellQty : null),
        open: tick.open ?? (prev ? prev.open : null),
        high: tick.high ?? (prev ? prev.high : null),
        low: tick.low ?? (prev ? prev.low : null),
        close: tick.close ?? (prev ? prev.close : null),
        exchangeTimestamp: ts,
        updatedAt: now,
        lastPersistedMinute: prev ? prev.lastPersistedMinute : null,
    };
    latest.set(tick.token, entry);
    dirtyTokens.add(tick.token);

    const { date, time } = istParts(ts);
    const minuteKey = `${date} ${time.slice(0, 5)}`;

    if (meta.kind === "index" || meta.kind === "stock") {
        spot.set(meta.underlying, tick.ltp);
        if (lastPersistedIndexMinute.get(meta.underlying) !== minuteKey) {
            lastPersistedIndexMinute.set(meta.underlying, minuteKey);
            buffer.push(
                "live_index_ticks",
                ["symbol", "tick_date", "tick_time", "ltp", "open", "high", "low", "close", "volume", "exchange_ts"],
                [meta.underlying, date, time, tick.ltp, entry.open, entry.high, entry.low, entry.close, entry.volume, ts]
            );
        }
        // Spot price triggers/updates option-chain subscription
        subscribeOptionsFor(meta.underlying, tick.ltp);
    } else if (meta.kind === "vix") {
        // Persisted into the same live_index_ticks table (symbol="INDIAVIX")
        // as indices/stocks — previously cache/IPC-only (see CLAUDE.md
        // Gotcha #13), which meant optionChainService.getPreviousDayClose
        // had no real intraday fallback for VIX the way NIFTY/BANKNIFTY do,
        // and was stuck reading a stale ohlcv_data row (nightly cron gap).
        // Reusing the existing table/columns, not a new schema tier.
        if (lastPersistedIndexMinute.get(meta.underlying) !== minuteKey) {
            lastPersistedIndexMinute.set(meta.underlying, minuteKey);
            buffer.push(
                "live_index_ticks",
                ["symbol", "tick_date", "tick_time", "ltp", "open", "high", "low", "close", "volume", "exchange_ts"],
                [meta.underlying, date, time, tick.ltp, entry.open, entry.high, entry.low, entry.close, entry.volume, ts]
            );
        }
    } else if (meta.kind === "future") {
        // Cached in `latest` (above) + sent over IPC (sendTickSummary) only
    } else {
        if (entry.lastPersistedMinute !== minuteKey) {
            entry.lastPersistedMinute = minuteKey;
            buffer.push(
                "live_option_ticks",
                ["underlying", "expiry", "strike", "opt_right", "tick_date", "tick_time", "ltp", "volume", "oi", "oi_change_percent"],
                [meta.underlying, meta.expiry, meta.strike, meta.right, date, time, tick.ltp, entry.volume, entry.oi, entry.oiChangePercent]
            );
        }
    }
});

ws.on("open", () => sendIpc({ type: "worker:status", status: "feed-connected" }));
ws.on("close", () => sendIpc({ type: "worker:status", status: "feed-disconnected" }));

// ---------------------------------------------------------------------------
// Tier 3: greeks every 5 s
// ---------------------------------------------------------------------------

function snapshotGreeks() {
    const now = Date.now();
    const { date, time } = istParts(now);
    for (const [, entry] of latest) {
        const m = entry.meta;
        if (m.kind !== "option") continue;
        if (now - entry.updatedAt > 2 * GREEKS_INTERVAL_MS) continue; // stale token, skip
        const spotPrice = spot.get(m.underlying);
        if (!spotPrice) continue;

        const t = bs.yearsToExpiry(m.expiry);
        const right = m.right === "CE" ? "call" : "put";
        const iv = bs.impliedVolatility({ marketPrice: entry.ltp, spot: spotPrice, strike: m.strike, t, right });
        if (!iv) continue;
        const g = bs.greeks({ spot: spotPrice, strike: m.strike, t, vol: iv, right });

        buffer.push(
            "live_greeks_snapshots",
            ["underlying", "expiry", "strike", "opt_right", "snap_date", "snap_time", "ltp", "spot", "iv", "delta", "gamma", "theta", "vega"],
            [
                m.underlying, m.expiry, m.strike, m.right, date, time,
                entry.ltp, spotPrice,
                Number((iv * 100).toFixed(2)),
                Number(g.delta.toFixed(4)),
                Number(g.gamma.toFixed(6)),
                Number(g.theta.toFixed(4)),
                Number(g.vega.toFixed(4)),
            ]
        );
    }
}

// ---------------------------------------------------------------------------
// Tiers 4+5: PCR and OI summary, every 60 s
// ---------------------------------------------------------------------------

function snapshotMinuteAggregates() {
    const now = Date.now();
    const { date, time } = istParts(now);

    for (const sym of SYMBOLS) {
        // strike -> { ceOi, peOi, ceLtp, peLtp, expiry }
        const byStrike = new Map();
        let totalCeOi = 0;
        let totalPeOi = 0;

        for (const [, entry] of latest) {
            const m = entry.meta;
            if (m.kind !== "option" || m.underlying !== sym) continue;
            let row = byStrike.get(m.strike);
            if (!row) {
                row = { ceOi: null, peOi: null, ceLtp: null, peLtp: null, expiry: m.expiry };
                byStrike.set(m.strike, row);
            }
            if (m.right === "CE") {
                row.ceOi = entry.oi;
                row.ceLtp = entry.ltp;
                totalCeOi += entry.oi || 0;
            } else {
                row.peOi = entry.oi;
                row.peLtp = entry.ltp;
                totalPeOi += entry.oi || 0;
            }
        }
        if (byStrike.size === 0) continue;

        const pcr = totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(4)) : null;
        buffer.push(
            "pcr_snapshots",
            ["symbol", "snap_date", "snap_time", "pcr", "total_ce_oi", "total_pe_oi", "spot"],
            [sym, date, time, pcr, totalCeOi, totalPeOi, spot.get(sym) ?? null]
        );

        for (const [strike, row] of byStrike) {
            buffer.push(
                "oi_summary_snapshots",
                ["symbol", "expiry", "strike", "snap_date", "snap_time", "ce_oi", "pe_oi", "ce_ltp", "pe_ltp"],
                [sym, row.expiry, strike, date, time, row.ceOi, row.peOi, row.ceLtp, row.peLtp]
            );
        }
    }
}

// ---------------------------------------------------------------------------
// IPC: lightweight latest-tick summaries to the parent (Express) process.
// Only sent when actually forked (process.send exists). Auth tokens are
// never included — only market data + instrument metadata.
// ---------------------------------------------------------------------------

function sendIpc(msg) {
    if (typeof process.send === "function") {
        try {
            process.send(msg);
        } catch (_) {
            /* parent gone — the crons/PM2 own our lifecycle, keep running */
        }
    }
}

function sendTickSummary() {
    if (dirtyTokens.size === 0) return;
    const ticks = [];
    for (const token of dirtyTokens) {
        const entry = latest.get(token);
        if (!entry) continue;
        const m = entry.meta;
        ticks.push({
            token,
            kind: m.kind,
            underlying: m.underlying,
            strike: m.strike ?? null,
            right: m.right ?? null,
            expiry: m.expiry ?? null,
            lotSize: m.lotSize ?? null,
            ltp: entry.ltp,
            volume: entry.volume,
            oi: entry.oi,
            oiChangePercent: entry.oiChangePercent,
            totalBuyQty: entry.totalBuyQty,
            totalSellQty: entry.totalSellQty,
            // Broker-reported previous close — only meaningful for
            // index/stock/vix kinds (optionChainController reads
            // marketCache.getVix().close for a live-sourced vixPrevClose;
            // previously this was dropped from the IPC summary entirely, so
            // that field was always undefined in the Express process even
            // though the worker itself had it in `entry.close`).
            close: entry.close,
            timestamp: entry.exchangeTimestamp,
        });
    }
    dirtyTokens.clear();
    if (ticks.length) sendIpc({ type: "worker:ticks", ticks });
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

const timers = [];

async function shutdown(origin) {
    if (shuttingDown) return;
    shuttingDown = true;
    workerLogger.info(`Market worker shutting down (${origin})`);
    sendIpc({ type: "worker:status", status: "shutting-down" });

    for (const t of timers) clearInterval(t);
    ws.close();
    buffer.stop();
    try {
        await buffer.flush("shutdown"); // drain any partial batch
    } catch (err) {
        workerLogger.error(`Final flush failed: ${err.message}`);
    }
    await logout().catch(() => {});
    await closePool().catch(() => {});
    workerLogger.info("Market worker exited cleanly");
    process.exit(0);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("message", async (msg) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "shutdown") shutdown("IPC shutdown message");
    if (msg.type === "worker:subscribe_symbol" && msg.symbol) {
        await subscribeSymbol(msg.symbol, msg.expiry);
    }
});
process.on("uncaughtException", (err) => {
    workerLogger.error(`Uncaught exception: ${err.stack || err.message}`);
    // Let the parent's refork logic / PM2 restart us in a clean state
    shutdown("uncaughtException");
});
process.on("unhandledRejection", (reason) => {
    workerLogger.error(`Unhandled rejection: ${reason && reason.stack ? reason.stack : reason}`);
});

async function main() {
    workerLogger.info(`Market worker starting (pid ${process.pid}, symbols: ${SYMBOLS.join(", ")})`);
    sendIpc({ type: "worker:status", status: "starting" });

    buffer.start();

    // Warm the instrument master before connecting — but a failure here must
    // not kill the process; option discovery retries on later index ticks.
    try {
        await instrumentMaster.ensureLoaded();
    } catch (err) {
        workerLogger.error(`Instrument master load failed (will retry on demand): ${err.message}`);
    }

    await subscribeIndices(); // remembered; actually sent once the socket opens
    subscribeVix();
    await subscribeFutures();
    await ws.connect(); // login failures inside are logged + retried with backoff

    timers.push(setInterval(snapshotGreeks, GREEKS_INTERVAL_MS));
    timers.push(setInterval(snapshotMinuteAggregates, MINUTE_INTERVAL_MS));
    timers.push(setInterval(sendTickSummary, IPC_SUMMARY_INTERVAL_MS));

    sendIpc({ type: "worker:status", status: "started" });
}

main().catch((err) => {
    workerLogger.error(`Market worker failed to start: ${err.stack || err.message}`);
    shutdown("startup failure");
});
