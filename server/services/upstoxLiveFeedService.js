// services/upstoxLiveFeedService.js
// Real-time Upstox Market Data Feed V3 (WebSocket protobuf) bridge -> socket.io.
//
// - Connects ONLY during active market hours when at least 1 client subscribes to a symbol.
// - Decodes binary FeedResponse protobuf frames directly (zero extra npm deps):
//     ltpc (mode="ltpc") and MarketFullFeed / IndexFullFeed (mode="full").
// - Pushes throttled live `tv:tick` events (~4 ticks/sec max per symbol) to room `tv:<SYMBOL>`.
// - Automatically disconnects after hours / when idle so zero connections are wasted.
// - When market is closed (or WS unavailable), clients transparently display historical
//   minute candles from GET /api/tv/history.

const WebSocket = require("ws");
const upstoxHistorical = require("./upstoxHistorical");
const upstoxQuotes = require("./upstoxQuoteService");
const upstoxInstruments = require("./upstoxInstrumentMaster");
const upstoxOptionChainService = require("./upstoxOptionChainService");
const profitHunterService = require("./profitHunterService");
const mcxOptionChainService = require("./mcxOptionChainService");
const orderFlowDelta = require("./orderFlowDeltaService");

const OPTION_RE = /^([A-Z0-9&-]+)_(\d{4})(\d{2})(\d{2})(?:_(\d+(?:\.\d+)?))?_(CE|PE|FUT)$/;
const MIN_EMIT_GAP_MS = 250; // max ~4 smooth live updates/sec per symbol
const IDLE_CLOSE_MS = 30 * 1000;
const RECONNECT_MAX_MS = 30 * 1000;

let ioRef = null;
let ws = null;
let connecting = false;
let reconnectTimer = null;
let idleTimer = null;
let reconnectAttempt = 0;

// Maps between user symbol (e.g. "NIFTY", "RELIANCE", "NIFTY_20261229_25400_CE")
// and Upstox instrumentKey (e.g. "NSE_INDEX|Nifty 50").
const symbolToKey = new Map();
const keyToSymbols = new Map(); // instrumentKey -> Set<symbol>
const keyRefCount = new Map(); // instrumentKey -> number (active socket rooms count)
const subscribedInWs = new Set(); // instrumentKeys currently subscribed on the live ws
const lastEmitAt = new Map(); // symbol -> ms
const latestTickBySymbol = new Map(); // symbol -> tick payload
const resolvedKeyCache = new Map(); // symbol -> { key, at }

function nowIstParts() {
    const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
    return {
        dow: ist.getUTCDay(), // 0=Sun .. 6=Sat
        mins: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
    };
}

function isMarketOpenForKey(instrumentKey) {
    const { dow, mins } = nowIstParts();
    if (dow === 0 || dow === 6) return false;
    const isMcx = String(instrumentKey || "").startsWith("MCX_");
    if (isMcx) return mins >= 9 * 60 && mins <= 23 * 60 + 55;
    return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 45;
}

function isAnyMarketOpen() {
    const { dow, mins } = nowIstParts();
    if (dow === 0 || dow === 6) return false;
    return mins >= 9 * 60 && mins <= 23 * 60 + 55;
}

// ---------------------------------------------------------------------------
// Minimal pure-JS Protobuf wire decoder for Upstox Market Data Feed V3.
// Verified live against FeedResponse frames (ltpc + MarketFullFeed + IndexFullFeed).
// ---------------------------------------------------------------------------
function readVarint(buf, pos, end) {
    let result = 0n;
    let shift = 0n;
    while (pos < end) {
        const byte = BigInt(buf[pos++]);
        result |= (byte & 0x7fn) << shift;
        if ((byte & 0x80n) === 0n) break;
        shift += 7n;
        if (shift > 70n) break;
    }
    return [result, pos];
}

function skipField(buf, pos, end, wt) {
    if (wt === 0) return readVarint(buf, pos, end)[1];
    if (wt === 1) return Math.min(end, pos + 8);
    if (wt === 2) {
        const [len, next] = readVarint(buf, pos, end);
        return Math.min(end, next + Number(len));
    }
    if (wt === 5) return Math.min(end, pos + 4);
    return end;
}

function decodeLtpc(buf, start, end) {
    let pos = start;
    let ltp = null;
    let lttMs = null;
    let ltq = 0;
    let cp = null;
    while (pos < end) {
        const [tag, p1] = readVarint(buf, pos, end);
        pos = p1;
        const field = Number(tag >> 3n);
        const wt = Number(tag & 7n);
        if (field === 1 && wt === 1 && pos + 8 <= end) {
            ltp = buf.readDoubleLE(pos);
            pos += 8;
        } else if (field === 2 && wt === 0) {
            const [v, p2] = readVarint(buf, pos, end);
            lttMs = Number(v);
            pos = p2;
        } else if (field === 3 && wt === 0) {
            const [v, p2] = readVarint(buf, pos, end);
            ltq = Number(v);
            pos = p2;
        } else if (field === 4 && wt === 1 && pos + 8 <= end) {
            cp = buf.readDoubleLE(pos);
            pos += 8;
        } else {
            pos = skipField(buf, pos, end, wt);
        }
    }
    return ltp != null && ltp > 0 ? { ltp, lttMs, ltq, cp } : null;
}

function decodeBidAskQuote(buf, start, end) {
    let pos = start;
    let bidQ = 0;
    let bidP = null;
    let askQ = 0;
    let askP = null;
    while (pos < end) {
        const [tag, p1] = readVarint(buf, pos, end);
        pos = p1;
        const field = Number(tag >> 3n);
        const wt = Number(tag & 7n);
        if (field === 1 && wt === 0) {
            const [v, p2] = readVarint(buf, pos, end);
            bidQ = Number(v);
            pos = p2;
        } else if (field === 2 && wt === 1 && pos + 8 <= end) {
            bidP = buf.readDoubleLE(pos);
            pos += 8;
        } else if (field === 3 && wt === 0) {
            const [v, p2] = readVarint(buf, pos, end);
            askQ = Number(v);
            pos = p2;
        } else if (field === 4 && wt === 1 && pos + 8 <= end) {
            askP = buf.readDoubleLE(pos);
            pos += 8;
        } else {
            pos = skipField(buf, pos, end, wt);
        }
    }
    return { bidQ, bidP, askQ, askP };
}

function decodeMarketLevel(buf, start, end) {
    let pos = start;
    const quotes = [];
    while (pos < end) {
        const [tag, p1] = readVarint(buf, pos, end);
        pos = p1;
        const field = Number(tag >> 3n);
        const wt = Number(tag & 7n);
        if (field === 1 && wt === 2) {
            const [len, p2] = readVarint(buf, pos, end);
            const subEnd = Math.min(end, p2 + Number(len));
            quotes.push(decodeBidAskQuote(buf, p2, subEnd));
            pos = subEnd;
        } else {
            pos = skipField(buf, pos, end, wt);
        }
    }
    return quotes;
}

function decodeMarketFullFeed(buf, start, end) {
    let pos = start;
    let ltpc = null;
    let vtt = null;
    let quotes = null;
    while (pos < end) {
        const [tag, p1] = readVarint(buf, pos, end);
        pos = p1;
        const field = Number(tag >> 3n);
        const wt = Number(tag & 7n);
        if (field === 1 && wt === 2) {
            const [len, p2] = readVarint(buf, pos, end);
            const subEnd = Math.min(end, p2 + Number(len));
            ltpc = decodeLtpc(buf, p2, subEnd);
            pos = subEnd;
        } else if (field === 2 && wt === 2) {
            // Upstox V3 MarketFullFeed.marketLevel (verified live: repeated field 1 = bidAskQuote)
            const [len, p2] = readVarint(buf, pos, end);
            const subEnd = Math.min(end, p2 + Number(len));
            quotes = decodeMarketLevel(buf, p2, subEnd);
            pos = subEnd;
        } else if (field === 6 && wt === 0) {
            const [v, p2] = readVarint(buf, pos, end);
            vtt = Number(v);
            pos = p2;
        } else {
            pos = skipField(buf, pos, end, wt);
        }
    }
    const top = quotes && quotes.length ? quotes[0] : null;
    return ltpc
        ? {
              ...ltpc,
              vtt,
              bidP: top && top.bidP > 0 ? top.bidP : null,
              bidQ: top ? top.bidQ : 0,
              askP: top && top.askP > 0 ? top.askP : null,
              askQ: top ? top.askQ : 0,
          }
        : null;
}

function decodeIndexFullFeed(buf, start, end) {
    let pos = start;
    let ltpc = null;
    while (pos < end) {
        const [tag, p1] = readVarint(buf, pos, end);
        pos = p1;
        const field = Number(tag >> 3n);
        const wt = Number(tag & 7n);
        if (field === 1 && wt === 2) {
            const [len, p2] = readVarint(buf, pos, end);
            const subEnd = Math.min(end, p2 + Number(len));
            ltpc = decodeLtpc(buf, p2, subEnd);
            pos = subEnd;
        } else {
            pos = skipField(buf, pos, end, wt);
        }
    }
    return ltpc ? { ...ltpc, vtt: null } : null;
}

function decodeFeed(buf, start, end) {
    let pos = start;
    let tick = null;
    while (pos < end) {
        const [tag, p1] = readVarint(buf, pos, end);
        pos = p1;
        const field = Number(tag >> 3n);
        const wt = Number(tag & 7n);
        if (field === 1 && wt === 2) {
            // ltpc mode
            const [len, p2] = readVarint(buf, pos, end);
            const subEnd = Math.min(end, p2 + Number(len));
            const ltpc = decodeLtpc(buf, p2, subEnd);
            if (ltpc) tick = { ...ltpc, vtt: null };
            pos = subEnd;
        } else if (field === 2 && wt === 2) {
            // fullFeed (field 1 = marketFF, field 2 = indexFF)
            const [len, p2] = readVarint(buf, pos, end);
            const subEnd = Math.min(end, p2 + Number(len));
            let fp = p2;
            while (fp < subEnd) {
                const [ftag, fp1] = readVarint(buf, fp, subEnd);
                fp = fp1;
                const ff = Number(ftag >> 3n);
                const fwt = Number(ftag & 7n);
                if (fwt === 2 && (ff === 1 || ff === 2)) {
                    const [flen, fp2] = readVarint(buf, fp, subEnd);
                    const fEnd = Math.min(subEnd, fp2 + Number(flen));
                    const decoded = ff === 1 ? decodeMarketFullFeed(buf, fp2, fEnd) : decodeIndexFullFeed(buf, fp2, fEnd);
                    if (decoded) tick = decoded;
                    fp = fEnd;
                } else {
                    fp = skipField(buf, fp, subEnd, fwt);
                }
            }
            pos = subEnd;
        } else {
            pos = skipField(buf, pos, end, wt);
        }
    }
    return tick;
}

function decodeFeedResponse(buf) {
    const out = [];
    if (!buf || !buf.length) return out;
    let pos = 0;
    const end = buf.length;
    while (pos < end) {
        const [tag, p1] = readVarint(buf, pos, end);
        pos = p1;
        const field = Number(tag >> 3n);
        const wt = Number(tag & 7n);
        if (field === 2 && wt === 2) {
            // map entry { f1: string key, f2: Feed value }
            const [len, p2] = readVarint(buf, pos, end);
            const entryEnd = Math.min(end, p2 + Number(len));
            let ep = p2;
            let key = null;
            let tick = null;
            while (ep < entryEnd) {
                const [etag, ep1] = readVarint(buf, ep, entryEnd);
                ep = ep1;
                const ef = Number(etag >> 3n);
                const ewt = Number(etag & 7n);
                if (ef === 1 && ewt === 2) {
                    const [klen, ep2] = readVarint(buf, ep, entryEnd);
                    const kEnd = Math.min(entryEnd, ep2 + Number(klen));
                    key = buf.slice(ep2, kEnd).toString("utf8");
                    ep = kEnd;
                } else if (ef === 2 && ewt === 2) {
                    const [vlen, ep2] = readVarint(buf, ep, entryEnd);
                    const vEnd = Math.min(entryEnd, ep2 + Number(vlen));
                    tick = decodeFeed(buf, ep2, vEnd);
                    ep = vEnd;
                } else {
                    ep = skipField(buf, ep, entryEnd, ewt);
                }
            }
            if (key && tick) out.push({ instrumentKey: key, ...tick });
            pos = entryEnd;
        } else {
            pos = skipField(buf, pos, end, wt);
        }
    }
    return out;
}

// ---------------------------------------------------------------------------
// Symbol -> Upstox instrument key resolution
// ---------------------------------------------------------------------------
async function resolveInstrumentKey(symbol) {
    const clean = String(symbol || "").toUpperCase().replace(/^(NSE|BSE|NFO|BFO|MCX):/, "").trim();
    if (!clean) return null;
    if (["BTC", "ETH", "SOL", "BTCUSDT", "ETHUSDT", "SOLUSDT"].includes(clean)) return null;

    const cached = resolvedKeyCache.get(clean);
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.key;

    let key = null;
    const optMatch = OPTION_RE.exec(clean);
    if (optMatch) {
        const [, und, y, mo, d, strike, right] = optMatch;
        const expiry = `${y}-${mo}-${d}`;
        if (!mcxOptionChainService.isMcxSymbol(und)) {
            if (right === "FUT") {
                key = await upstoxOptionChainService.resolveFutureInstrumentKey(und, expiry).catch(() => null);
            } else {
                key = await upstoxOptionChainService.resolveOptionInstrumentKey(und, expiry, Number(strike), right).catch(() => null);
            }
        }
    } else if (!mcxOptionChainService.isMcxSymbol(clean)) {
        const sectorMeta = profitHunterService.resolveSectorMeta(clean);
        if (sectorMeta) {
            key = upstoxQuotes.SECTOR_INDEX_KEYS[sectorMeta.quoteKey || sectorMeta.label] || null;
        } else {
            key =
                upstoxHistorical.UNDERLYING_KEYS?.[clean] ||
                upstoxQuotes.SECTOR_INDEX_KEYS[clean] ||
                (await upstoxInstruments.resolveInstrumentKey(clean).catch(() => null));
        }
    }

    if (key) {
        resolvedKeyCache.set(clean, { key, at: Date.now() });
    }
    return key;
}

function sendSubMethod(method, keys) {
    if (!ws || ws.readyState !== WebSocket.OPEN || !keys.length) return;
    const indexKeys = keys.filter((k) => k.startsWith("NSE_INDEX|") || k.startsWith("BSE_INDEX|"));
    const fullKeys = keys.filter((k) => !k.startsWith("NSE_INDEX|") && !k.startsWith("BSE_INDEX|"));
    if (indexKeys.length) {
        ws.send(Buffer.from(JSON.stringify({ guid: `bs-${Date.now()}-idx`, method, data: { mode: "ltpc", instrumentKeys: indexKeys } })));
    }
    if (fullKeys.length) {
        ws.send(Buffer.from(JSON.stringify({ guid: `bs-${Date.now()}-full`, method, data: { mode: "full", instrumentKeys: fullKeys } })));
    }
}

function scheduleIdleClose() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
        if (keyRefCount.size === 0 && ws) {
            try {
                ws.close();
            } catch {
                /* safe */
            }
            ws = null;
            subscribedInWs.clear();
        }
    }, IDLE_CLOSE_MS);
}

function scheduleReconnect() {
    if (reconnectTimer || keyRefCount.size === 0 || !isAnyMarketOpen()) return;
    const delay = Math.min(RECONNECT_MAX_MS, 2000 * 2 ** reconnectAttempt);
    reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        ensureConnected();
    }, delay);
}

async function ensureConnected() {
    if (!ioRef || connecting || (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING))) {
        return;
    }
    if (!isAnyMarketOpen()) return;
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token) return;

    connecting = true;
    try {
        const res = await fetch("https://api.upstox.com/v3/feed/market-data-feed/authorize", {
            headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(8000),
        });
        const json = await res.json().catch(() => null);
        const uri = json?.data?.authorized_redirect_uri || json?.data?.authorizedRedirectUri;
        if (!res.ok || !uri) {
            connecting = false;
            scheduleReconnect();
            return;
        }

        const socket = new WebSocket(uri, { followRedirects: true });
        ws = socket;

        socket.on("open", () => {
            connecting = false;
            reconnectAttempt = 0;
            subscribedInWs.clear();
            const wanted = [...keyRefCount.keys()].filter((k) => isMarketOpenForKey(k));
            if (wanted.length) {
                wanted.forEach((k) => subscribedInWs.add(k));
                sendSubMethod("sub", wanted);
            }
        });

        socket.on("message", (buf) => {
            if (!ioRef || !Buffer.isBuffer(buf)) return;
            const ticks = decodeFeedResponse(buf);
            if (!ticks.length) return;
            const now = Date.now();
            for (const tk of ticks) {
                const syms = keyToSymbols.get(tk.instrumentKey);
                if (!syms || !syms.size) continue;
                for (const sym of syms) {
                    // Feed EVERY unthrottled tick (with exchange lttMs + L1 bid/ask + vtt)
                    // into the Quote-Rule / Lee-Ready Per-Candle Delta aggregator so zero
                    // ticks or partial fills are lost to the UI emit throttle.
                    const deltaInfo = orderFlowDelta.ingestTick(sym, tk);
                    const prev = lastEmitAt.get(sym) || 0;
                    const payload = {
                        symbol: sym,
                        instrumentKey: tk.instrumentKey,
                        ltp: tk.ltp,
                        lttMs: tk.lttMs || now,
                        ltq: tk.ltq || 0,
                        vtt: tk.vtt != null ? tk.vtt : null,
                        cp: tk.cp != null ? tk.cp : null,
                        bidP: tk.bidP != null ? tk.bidP : null,
                        bidQ: tk.bidQ != null ? tk.bidQ : 0,
                        askP: tk.askP != null ? tk.askP : null,
                        askQ: tk.askQ != null ? tk.askQ : 0,
                        deltaSide: deltaInfo?.side || null,
                        deltaMethod: deltaInfo?.method || null,
                        mode: "live",
                    };
                    latestTickBySymbol.set(sym, payload);
                    if (now - prev >= MIN_EMIT_GAP_MS) {
                        lastEmitAt.set(sym, now);
                        ioRef.to(`tv:${sym}`).emit("tv:tick", payload);
                    }
                }
            }
        });

        socket.on("close", () => {
            if (ws === socket) ws = null;
            connecting = false;
            subscribedInWs.clear();
            scheduleReconnect();
        });

        socket.on("error", () => {
            if (ws === socket) {
                try {
                    socket.close();
                } catch {
                    /* safe */
                }
            }
        });
    } catch {
        connecting = false;
        scheduleReconnect();
    }
}

function attach(io) {
    ioRef = io;
    orderFlowDelta.attach(io);
}

function detach() {
    orderFlowDelta.detach();
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
    if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
    }
    if (ws) {
        try {
            ws.close();
        } catch {
            /* safe */
        }
        ws = null;
    }
    subscribedInWs.clear();
    keyRefCount.clear();
    keyToSymbols.clear();
    symbolToKey.clear();
    ioRef = null;
}

async function subscribe(symbol) {
    const clean = String(symbol || "").toUpperCase().replace(/^(NSE|BSE|NFO|BFO|MCX):/, "").trim();
    if (!clean) return { live: false, marketOpen: false };
    const key = await resolveInstrumentKey(clean);
    if (!key) return { live: false, marketOpen: false };

    const marketOpen = isMarketOpenForKey(key);
    symbolToKey.set(clean, key);
    if (!keyToSymbols.has(key)) keyToSymbols.set(key, new Set());
    keyToSymbols.get(key).add(clean);
    keyRefCount.set(key, (keyRefCount.get(key) || 0) + 1);

    if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
    }

    if (marketOpen) {
        await ensureConnected();
        if (ws && ws.readyState === WebSocket.OPEN && !subscribedInWs.has(key)) {
            subscribedInWs.add(key);
            sendSubMethod("sub", [key]);
        }
    }

    const latest = latestTickBySymbol.get(clean) || null;
    return { live: marketOpen, marketOpen, instrumentKey: key, latest };
}

function unsubscribe(symbol) {
    const clean = String(symbol || "").toUpperCase().replace(/^(NSE|BSE|NFO|BFO|MCX):/, "").trim();
    const key = symbolToKey.get(clean);
    if (!key) return;
    const nextCount = (keyRefCount.get(key) || 1) - 1;
    if (nextCount <= 0) {
        keyRefCount.delete(key);
        const syms = keyToSymbols.get(key);
        if (syms) {
            syms.delete(clean);
            if (!syms.size) keyToSymbols.delete(key);
        }
        if (subscribedInWs.has(key)) {
            subscribedInWs.delete(key);
            sendSubMethod("unsub", [key]);
        }
        if (keyRefCount.size === 0) scheduleIdleClose();
    } else {
        keyRefCount.set(key, nextCount);
    }
}

module.exports = {
    attach,
    detach,
    subscribe,
    unsubscribe,
    isMarketOpenForKey,
};
