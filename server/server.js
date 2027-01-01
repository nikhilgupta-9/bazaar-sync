// server.js — Express API + socket.io push + market-worker lifecycle.
//
// Architecture (Phase 6):
//   - This process NEVER receives ticks from Angel One directly. The market
//     worker (workers/marketWorker.js) is a separate OS process, forked from
//     here via services/workerManager.js, that owns the SmartAPI login, the
//     WebSocket feed, tick validation/buffering, and bulk MySQL writes.
//   - The worker sends lightweight latest-tick IPC summaries up to this
//     process, which maintains services/marketCache.js (in-memory Map);
//     services/socketBroadcast.js emits from that cache every ~1s.
//   - Worker lifecycle owners: cron/marketStart.js (08:45 IST fork) and
//     cron/marketStop.js (15:35 IST graceful stop) — both scheduled inside
//     this process. On boot we also start the worker immediately if we're
//     already inside market hours, so an Express restart mid-day recovers
//     the live feed without waiting for tomorrow's cron.

const express = require("express");
const http = require("http");
const path = require("path");
const cors = require("cors");
require("dotenv").config({ path: path.join(__dirname, ".env") });
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const { checkConnection } = require("./config/db");
const cronService = require("./services/cron");
const workerManager = require("./services/workerManager");
const marketCache = require("./services/marketCache");
const socketBroadcast = require("./services/socketBroadcast");
const marketStart = require("./cron/marketStart");
const marketStop = require("./cron/marketStop");
const tuesdayDecayMonitor = require("./cron/tuesdayDecayMonitor");
const { marketHours } = require("./utils/marketUtils");

const helmet = require("helmet");
const compression = require("compression");
const rateLimit = require("express-rate-limit");

const optionChainRoutes = require("./routes/optionChain");
const backtestRoutes = require("./routes/backtest");
const authRoutes = require("./routes/auth");
const strategyRoutes = require("./routes/strategies");
const simulatorRoutes = require("./routes/simulator");
const { warmDatesCache: warmSimulatorDatesCache } = require("./controllers/simulatorController");
const subscriptionRoutes = require("./routes/subscription");
const paperTradeRoutes = require("./routes/paperTrade");
const adminRoutes = require("./routes/admin");
const eventsRoutes = require("./routes/events");
const contentRoutes = require("./routes/content");
const seoRoutes = require("./routes/seo");
const tvDatafeedRoutes = require("./routes/tvDatafeed");
const equityRoutes = require("./routes/equity");
const cryptoRoutes = require("./routes/cryptoRoutes");
const dayTraderRoutes = require("./routes/dayTrader");
const algoRoutes = require("./routes/algo");
const nseDataRoutes = require("./routes/nseData");

const app = express();

// Institute IP allowlist (Phase 11, instituteAccessService.js) reads
// req.ip — behind nginx in production that's the proxy's own IP unless
// Express is told to trust the X-Forwarded-For header from it. Set
// TRUST_PROXY=true in .env only in that deployment; left off (Express
// default) in local dev where there's no reverse proxy.
if (process.env.TRUST_PROXY === "true") {
    app.set("trust proxy", true);
}

// 5174 is the separate admin/ app's dev port (Phase 10) — a genuinely
// different app/deployment from client/'s 5173, not a route inside it. In
// production, set CORS_ORIGINS to include the real admin subdomain
// (e.g. https://admin.bazaarsync.com) alongside the main site's origin.
// Listed explicitly up to 5179 — Vite auto-increments its dev port (5173,
// 5174, 5175, ...) whenever a lower one is already taken by another app/
// orphaned process running locally (see CLAUDE.md's "stale process squats
// on a port" gotcha), so client/ or admin/ can land on any port in this
// range on a given machine, not just 5173/5174.
const DEV_PORTS = [3000, 5173, 5174, 5175, 5176, 5177, 5178, 5179];
const CORS_ORIGINS = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(",").map((s) => s.trim())
    : DEV_PORTS.flatMap((p) => [`http://localhost:${p}`, `http://127.0.0.1:${p}`]);

// Production Hardening & Performance Optimizations
app.use(
    helmet({
        contentSecurityPolicy: false, // Prevents blocking TradingView widget scripts / external charting / fonts
        crossOriginEmbedderPolicy: false,
        crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
        crossOriginResourcePolicy: { policy: "cross-origin" },
    })
);

app.use(
    compression({
        threshold: 1024, // Only compress responses over 1KB
        filter: (req, res) => {
            if (req.headers["x-no-compression"]) return false;
            return compression.filter(req, res);
        },
    })
);

// Rate Limiting: Strict on Auth to prevent brute force; generous on general API;
// explicitly exempting high-frequency Simulator scrubber, TradingView, and uploads.
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many authentication requests. Please try again after 15 minutes." },
});

const generalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5000,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
        // High-frequency endpoints: paper trading, option chain feeds, strategies, simulator scrubber, TradingView, uploads, health
        const url = req.originalUrl || req.url || req.path || "";
        const p = req.path || "";
        return (
            url.startsWith("/api/paper-trade") || p.startsWith("/paper-trade") ||
            url.startsWith("/api/option-chain") || p.startsWith("/option-chain") ||
            url.startsWith("/api/strategy") || p.startsWith("/strategy") ||
            url.startsWith("/api/simulator") || p.startsWith("/simulator") ||
            url.startsWith("/api/market") || p.startsWith("/market") ||
            url.startsWith("/api/tv") || p.startsWith("/tv") ||
            url.startsWith("/uploads") || p.startsWith("/uploads") ||
            url === "/health" || p === "/health" ||
            url === "/health/data" || p === "/health/data"
        );
    },
    message: { error: "Too many requests. Please slow down and try again shortly." },
});


app.use(
    cors({
        origin: CORS_ORIGINS,
        credentials: true,
        methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization"],
    })
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Apply general API rate limiting to all /api routes (with exclusions handled in skip)
app.use("/api", generalLimiter);

// Admin-uploaded content images (Home page hero/about/tool-card pictures —
// see middleware/upload.js). Plain static serving, same box as the API in
// every deployment this project has (README.md's Hostinger VPS guide) — no
// CDN/cloud storage exists here.
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// Request logging middleware
app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
    next();
});

app.get("/api/debug-cache", (req, res) => {
    const raw = marketCache._getRawCacheForDebug ? marketCache._getRawCacheForDebug() : new Map();
    const kinds = {};
    const underlyings = {};
    const options = [];
    for (const [, e] of raw) {
        kinds[e.kind] = (kinds[e.kind] || 0) + 1;
        underlyings[e.underlying] = (underlyings[e.underlying] || 0) + 1;
        if (e.kind === "option" && options.length < 5) {
            options.push({ underlying: e.underlying, expiry: e.expiry, strike: e.strike, right: e.right, ltp: e.ltp, buyQty: e.totalBuyQty, sellQty: e.totalSellQty });
        }
    }
    res.json({ total: raw.size, kinds, underlyings, sampleOptions: options });
});

// Health check endpoint
app.get("/health", async (req, res) => {
    try {
        await checkConnection();
        res.json({
            status: "ok",
            database: "connected",
            marketWorker: workerManager.isRunning() ? "running" : "stopped",
            liveCache: marketCache.getStatus(),
            timestamp: new Date().toISOString(),
        });
    } catch (err) {
        console.error("[Health] Database error:", err);
        res.status(500).json({
            status: "error",
            database: "disconnected",
            message: err.message,
        });
    }
});

// Historical Parquet / DuckDB data-layer health & metrics
app.get("/health/data", (req, res) => {
    try {
        const historyStore = require("./services/historyStore");
        res.json({ status: "ok", ...historyStore.getStatus(), timestamp: new Date().toISOString() });
    } catch (err) {
        res.status(500).json({ status: "error", message: err.message });
    }
});

// API Routes
app.use("/api/option-chain", optionChainRoutes);
app.use("/api/backtest", backtestRoutes);
app.use("/api/auth", authLimiter, authRoutes);
app.use("/api/strategies", strategyRoutes);
app.use("/api/simulator", simulatorRoutes);
app.use("/api/subscription", subscriptionRoutes);
app.use("/api/paper-trade", paperTradeRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/events", eventsRoutes);
app.use("/api/content", contentRoutes);
app.use("/api/seo", seoRoutes);
app.use("/api/tv", tvDatafeedRoutes);
app.use("/api/equity", equityRoutes);
app.use("/api/crypto", cryptoRoutes);
app.use("/api/day-trader", dayTraderRoutes);
app.use("/api/algo", algoRoutes);
app.use("/api/margin", require("./routes/margin"));
app.use("/api/nse", nseDataRoutes);
// warm the NSE SPAN file in the background so the first margin request is instant
setTimeout(() => require("./services/spanMarginService").ensureLoaded().catch((e) => console.warn("[span] warm-up failed:", e.message)), 5000);

// 404 handler
app.use((req, res) => {
    res.status(404).json({ error: `Route ${req.originalUrl} not found` });
});

// Global error handler
app.use((err, req, res, next) => {
    console.error("[Global Error]", err);
    res.status(500).json({
        error: err.message || "Internal server error",
        timestamp: new Date().toISOString(),
    });
});

const PORT = process.env.PORT || 5001;

// Express 5 + socket.io need an explicit http.Server (socket.io attaches to
// the raw server, not the Express app).
const server = http.createServer(app);

const { Server: SocketIOServer } = require("socket.io");
const io = new SocketIOServer(server, {
    cors: { origin: CORS_ORIGINS, credentials: true },
});
socketBroadcast.attach(io);

server.listen(PORT, () => {
    console.log(`✅ Server running on port ${PORT}`);
    console.log(`📍 Health check: http://localhost:${PORT}/health`);
    console.log(`📍 API base: http://localhost:${PORT}/api`);

    // Nightly historical pull (23:00 IST Mon-Fri)
    cronService.start();

    // Pre-compute the Simulator's per-symbol date list for the common index
    // symbols so the first page load never waits on the cold ~3s scan
    // (stale-while-revalidate + disk cache handle everything after this).
    warmSimulatorDatesCache();
    // Same idea for the Strategy Builder / Option Chain "Select Asset" list.
    require("./services/optionChainService").refreshSymbolList();
    // And the 52-Week High/Low scan (cold scan is 3-15s — past the client timeout).
    require("./controllers/equityController").refresh52WScan()
        .catch((err) => console.warn("[Boot] 52W scan warm failed:", err.message));
    // And the Expected Premium Move page's calibration backtest (up to 3
    // expiries x ~25k-row history scans + a rolling-window vol backtest —
    // a multi-second cold cost, same class of fix as the Simulator dates
    // scan above). See epmService.js's warmCalibrationCache() header comment.
    require("./services/epmService").warmCalibrationCache()
        .catch((err) => console.warn("[Boot] EPM calibration warm failed:", err.message));

    // Admin Data Extraction jobs still "running" from a previous process
    // life (restart/crash mid-job) can never self-update — mark them so the
    // admin UI doesn't show a stale job as live forever. See
    // dataDownloaderRunner.js's reconcileOrphanedJobs() header comment.
    require("./services/dataDownloaderRunner").reconcileOrphanedJobs().catch((err) => {
        console.error("[server] failed to reconcile orphaned extraction jobs:", err.message);
    });

    // Pre-warm the admin Data-section's coverage/expiry/Greeks caches (each
    // one a multi-second-or-more full-table scan) so the first admin to open
    // one of those pages doesn't eat that cost live — see
    // dataCoverageService.js's warmCoverageCache() header comment.
    require("./services/dataCoverageService").warmCoverageCache();

    // Pre-warm the crypto option-chain's Delta Exchange ticker/product caches
    // — Delta's /v2/products response alone is ~1.2MB and routinely takes
    // 5-10s to arrive, so the first Crypto Strategy Builder load shouldn't
    // pay that cost live. See deltaExchangeService.js's warmCryptoCache().
    require("./services/deltaExchangeService").warmCryptoCache()
        .catch((err) => console.warn("[Boot] Crypto Delta cache warm failed:", err.message));

    // Market worker lifecycle crons (08:45 fork / 15:35 graceful stop, IST)
    marketStart.schedule();
    marketStop.schedule();
    // Tuesday Decay auto-monitor (every 2 min, Mon–Fri 09:15–15:30 IST)
    tuesdayDecayMonitor.schedule();

    // Start background continuous Google Drive Auto-Upload Daemon
    // Paused via DISABLE_AUTO_UPLOAD_DAEMON=true on 2026-12-13 for client
    // testing — this daemon auto-prunes local MySQL rows right after
    // upload, which would delete the Nov/Dec data being downloaded today
    // for the client to test against. Remove the env var (or flip it back
    // to false) once testing is done to resume normal archival.
    if (process.env.DISABLE_AUTO_UPLOAD_DAEMON === "true") {
        console.log("[server] autoUploadDaemon disabled via DISABLE_AUTO_UPLOAD_DAEMON=true");
    } else {
        try {
            require("./services/autoUploadDaemon").start();
        } catch (daemonErr) {
            console.error("[server] failed to start autoUploadDaemon:", daemonErr.message);
        }
    }

    // Start automated 7-Day Rolling Minute Data Retention & Fallback Loop
    try {
        require("./services/sevenDayRollingDataService").start();
    } catch (rollErr) {
        console.error("[server] failed to start sevenDayRollingDataService:", rollErr.message);
    }

    // Mid-day Express restart: bring the live feed back immediately instead
    // of waiting for the next 08:45 cron.
    if (marketHours.isTradingTime() || marketHours.isExtendedHours()) {
        workerManager.start("server boot inside market hours");
    }
});

server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
        console.error(`❌ Port ${PORT} is already in use. Please free it up or use a different port.`);
        process.exit(1);
    } else {
        console.error("❌ Server error:", err);
        process.exit(1);
    }
});

// Graceful shutdown — stop the worker first (it flushes its buffer), then
// close socket.io and HTTP.
async function shutdown(signal) {
    console.log(`${signal} received: shutting down`);
    try {
        await workerManager.stop(signal);
    } catch (err) {
        console.error("Worker stop failed:", err.message);
    }
    socketBroadcast.detach();
    cronService.stop();
    marketStart.unschedule();
    marketStop.unschedule();
    tuesdayDecayMonitor.unschedule();
    io.close();
    server.close(() => {
        console.log("HTTP server closed");
        process.exit(0);
    });
    // Hard exit fallback if something keeps the loop alive
    setTimeout(() => process.exit(0), 10000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

module.exports = app;
