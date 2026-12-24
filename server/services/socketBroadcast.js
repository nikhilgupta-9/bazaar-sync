// services/socketBroadcast.js — socket.io push to the React frontend.
//
// React connects ONLY to this socket.io server — never to Angel One, never
// to MySQL. Every 500ms-1s (configurable) the broadcaster reads the
// in-memory marketCache (never a DB query on a timer) and emits the latest
// tick summary per symbol to clients subscribed to that symbol's room.
//
// Events:
//   client -> server  "subscribe"   { symbol: "NIFTY" | "BANKNIFTY" | "FINNIFTY" }
//   client -> server  "unsubscribe" { symbol }
//   server -> client  "latestTicks" { symbol, spot, expiry, ticks: [...], timestamp }
//   server -> client  "marketStatus" { feedConnected, fresh, marketOpen }

const marketCache = require("./marketCache");
const workerManager = require("./workerManager");
const upstoxLiveFeed = require("./upstoxLiveFeedService");
const { marketHours } = require("../utils/marketUtils");
const { socketLogger } = require("../config/logger");

const BROADCAST_INTERVAL_MS = Math.min(
    Math.max(Number(process.env.SOCKET_BROADCAST_MS || 1000), 500),
    5000
);

let interval = null;

function roomFor(symbol) {
    return `sym:${symbol.toUpperCase()}`;
}

let ioInstance = null;

function attach(io) {
    ioInstance = io;
    upstoxLiveFeed.attach(io);
    io.on("connection", (socket) => {
        const tvSubs = new Set();
        socketLogger.info(`Client connected: ${socket.id}`);

        socket.emit("marketStatus", {
            ...publicStatus(),
        });

        // User room for targeted paper trading notifications
        socket.on("join_user", (payload) => {
            const uid = payload && (payload.userId || payload.user_id);
            if (uid) {
                socket.join(`user:${uid}`);
                socketLogger.debug(`Socket ${socket.id} joined user:${uid}`);
            }
        });

        socket.on("subscribe", (payload) => {
            const symbol = String((payload && payload.symbol) || "").trim().toUpperCase();
            if (!symbol) return;
            socket.join(roomFor(symbol));
            socketLogger.debug(`${socket.id} subscribed ${symbol}`);

            const expiry = payload && payload.expiry ? String(payload.expiry).trim() : null;
            // Request worker to ensure this symbol is subscribed
            workerManager.subscribeSymbol(symbol, expiry);

            // Immediate first frame so the client doesn't wait a full interval
            const frame = marketCache.getBroadcastPayload(symbol, expiry);
            if (frame) socket.emit("latestTicks", frame);
        });

        socket.on("unsubscribe", (payload) => {
            const symbol = String((payload && payload.symbol) || "").trim().toUpperCase();
            if (!symbol) return;
            socket.leave(roomFor(symbol));
        });

        // Per-second live candle stream for Historical Chart (Upstox WS V3 during market hours;
        // clients automatically serve historical minute candles when marketOpen is false).
        socket.on("tv:subscribe", async (payload) => {
            const symbol = String((payload && payload.symbol) || "").toUpperCase().replace(/^(NSE|BSE|NFO|BFO|MCX):/, "").trim();
            if (!symbol) return;
            const room = `tv:${symbol}`;
            socket.join(room);
            if (!tvSubs.has(symbol)) {
                tvSubs.add(symbol);
                const status = await upstoxLiveFeed.subscribe(symbol).catch(() => ({ live: false, marketOpen: false }));
                socket.emit("tv:status", { symbol, live: !!status.live, marketOpen: !!status.marketOpen });
                if (status.latest && status.live) {
                    socket.emit("tv:tick", status.latest);
                }
            }
        });

        socket.on("tv:unsubscribe", (payload) => {
            const symbol = String((payload && payload.symbol) || "").toUpperCase().replace(/^(NSE|BSE|NFO|BFO|MCX):/, "").trim();
            if (!symbol) return;
            socket.leave(`tv:${symbol}`);
            if (tvSubs.has(symbol)) {
                tvSubs.delete(symbol);
                upstoxLiveFeed.unsubscribe(symbol);
            }
        });

        socket.on("disconnect", (reason) => {
            for (const sym of tvSubs) {
                upstoxLiveFeed.unsubscribe(sym);
            }
            tvSubs.clear();
            socketLogger.debug(`Client disconnected: ${socket.id} (${reason})`);
        });
    });

    interval = setInterval(() => {
        const rooms = io.sockets.adapter.rooms;
        for (const [roomName, clientSet] of rooms) {
            if (!roomName.startsWith("sym:") || !clientSet || clientSet.size === 0) continue;
            const symbol = roomName.slice(4);
            const expiries = marketCache.getExpiries(symbol);
            if (expiries && expiries.length) {
                for (const exp of expiries) {
                    const frame = marketCache.getBroadcastPayload(symbol, exp);
                    if (frame && frame.ticks && frame.ticks.length) io.to(roomName).emit("latestTicks", frame);
                }
            } else {
                const frame = marketCache.getBroadcastPayload(symbol);
                if (frame) io.to(roomName).emit("latestTicks", frame);
            }
        }
        io.emit("marketStatus", publicStatus());
    }, BROADCAST_INTERVAL_MS);

    socketLogger.info(`Socket broadcast attached (every ${BROADCAST_INTERVAL_MS}ms)`);
}

function publicStatus() {
    const status = marketCache.getStatus();
    return {
        feedConnected: status.feedConnected,
        fresh: status.fresh,
        marketOpen: marketHours.isTradingTime(),
        timestamp: new Date().toISOString(),
    };
}

function detach() {
    if (interval) {
        clearInterval(interval);
        interval = null;
    }
    upstoxLiveFeed.detach();
    ioInstance = null;
}

function emitPaperEvent(event, data) {
    if (ioInstance) {
        ioInstance.emit(event, data);
        if (data && data.userId) {
            ioInstance.to(`user:${data.userId}`).emit(event, data);
        }
    }
}

function emitUserEvent(userId, event, data) {
    if (ioInstance && userId) {
        ioInstance.to(`user:${userId}`).emit(event, data);
    }
}

module.exports = { attach, detach, emitPaperEvent, emitUserEvent, BROADCAST_INTERVAL_MS };
