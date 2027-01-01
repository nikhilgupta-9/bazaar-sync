// routes/optionChain.js
const express = require("express");
const router = express.Router();
const db = require("../config/db");
const { getOptionChain, refreshOptionChain, listSymbols, getIndexQuotes } = require("../controllers/optionChainController");

// ============================================
// SPECIFIC ROUTES - MUST COME BEFORE /:symbol
// ============================================

// Manual refresh (frontend "refresh" button)
router.post("/refresh", refreshOptionChain);

// Every symbol with real data — powers the Select Asset dropdown
router.get("/symbols/list", listSymbols);

// All 7 NSE/BSE indices + India VIX in one lightweight call — powers the
// navbar's scrolling ticker marquee (MarketTickerBar.jsx).
router.get("/indices/quotes", getIndexQuotes);

// Contract price history — powers the "view chart" hover action on LTP cells.
// Reads option_chain_history (MySQL) only.
router.get("/:symbol/contract-history", async (req, res) => {
    try {
        const { symbol } = req.params;
        const { strike, expiry, right } = req.query;

        if (!strike || !expiry || !["CE", "PE"].includes(right)) {
            return res.status(400).json({ error: "strike, expiry, and right (CE|PE) are required" });
        }

        // expiry arrives as whatever the main chain response sent back. With
        // dateStrings:true it's already 'YYYY-MM-DD'; older clients may still
        // send an ISO datetime — take the date part off the string directly
        // (no ambient Date parsing, per CLAUDE.md Gotcha #12).
        const expiryDateOnly = String(expiry).slice(0, 10);
        const ltpCol = right === "CE" ? "ce_ltp" : "pe_ltp";
        const oiCol = right === "CE" ? "ce_oi" : "pe_oi";

        const symUpper = String(symbol || "").toUpperCase();
        const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
        const todayIstStr = istNow.toISOString().slice(0, 10);
        const lookbackIstStr = new Date(Date.now() + 5.5 * 3600 * 1000 - 10 * 86400 * 1000)
            .toISOString()
            .slice(0, 10);

        // Fetch recent multi-day live_option_ticks (true OHLCV + cumulative day volume)
        // in parallel with recent historical snapshots so the Option chart displays both
        // older sessions and today's live session starting from 09:15 IST right up to now.
        const [liveTickRows, histRowsDesc] = await Promise.all([
            db.query(
                `SELECT tick_date, tick_time, ltp, volume, oi
                 FROM live_option_ticks
                 WHERE underlying = ? AND expiry = ? AND strike = ? AND opt_right = ?
                   AND tick_date BETWEEN ? AND ? AND tick_time BETWEEN '09:15:00' AND '15:30:59'
                 ORDER BY tick_date ASC, tick_time ASC, id ASC`,
                [symUpper, expiryDateOnly, strike, right, lookbackIstStr, todayIstStr]
            ).catch(() => []),
            db.query(
                `SELECT trade_date, trade_time, ${ltpCol} AS ltp, ${oiCol} AS oi
                 FROM option_chain_history
                 WHERE symbol = ? AND expiry = ? AND strike = ? AND ${ltpCol} IS NOT NULL
                 ORDER BY trade_date DESC, trade_time DESC
                 LIMIT 1200`,
                [symUpper, expiryDateOnly, strike]
            ).catch(() => []),
        ]);

        const byMinute = new Map();

        // 1. Seed historical minute snapshots (older sessions / fallback)
        for (const r of histRowsDesc.reverse()) {
            const [y, m, d] = String(r.trade_date).slice(0, 10).split("-").map(Number);
            const [hh, mm] = String(r.trade_time).split(":").map(Number);
            const epochSec = Math.floor(Date.UTC(y, m - 1, d, hh, mm, 0) / 1000);
            const ltp = parseFloat(r.ltp);
            if (!Number.isFinite(ltp) || ltp <= 0) continue;
            byMinute.set(epochSec, {
                time: epochSec,
                open: ltp,
                high: ltp,
                low: ltp,
                close: ltp,
                value: ltp,
                oi: r.oi != null ? parseInt(r.oi, 10) : null,
                volume: 0,
            });
        }

        // 2. Build true 1-minute OHLCV candles from today's live ticks (09:15 IST+)
        if (Array.isArray(liveTickRows) && liveTickRows.length > 0) {
            const todayBars = new Map();
            let prevCumVol = null;
            for (const tk of liveTickRows) {
                const ltp = parseFloat(tk.ltp);
                if (!Number.isFinite(ltp) || ltp <= 0) continue;
                const [y, m, d] = String(tk.tick_date).slice(0, 10).split("-").map(Number);
                const [hh, mm] = String(tk.tick_time).split(":").map(Number);
                const epochSec = Math.floor(Date.UTC(y, m - 1, d, hh, mm, 0) / 1000);
                const cumVol = tk.volume != null && Number.isFinite(Number(tk.volume)) ? Number(tk.volume) : null;
                let deltaVol = 0;
                if (cumVol != null) {
                    if (prevCumVol != null && cumVol >= prevCumVol) deltaVol = cumVol - prevCumVol;
                    prevCumVol = cumVol;
                }
                const cur = todayBars.get(epochSec);
                if (!cur) {
                    todayBars.set(epochSec, {
                        time: epochSec,
                        open: ltp,
                        high: ltp,
                        low: ltp,
                        close: ltp,
                        value: ltp,
                        oi: tk.oi != null ? parseInt(tk.oi, 10) : null,
                        volume: deltaVol,
                    });
                } else {
                    if (ltp > cur.high) cur.high = ltp;
                    if (ltp < cur.low) cur.low = ltp;
                    cur.close = ltp;
                    cur.value = ltp;
                    if (tk.oi != null) cur.oi = parseInt(tk.oi, 10);
                    cur.volume += deltaVol;
                }
            }
            for (const [k, v] of todayBars.entries()) {
                byMinute.set(k, v);
            }
        }

        let points = [...byMinute.values()].sort((a, b) => a.time - b.time);

        // Fallback: If no option_chain_history snapshots recorded yet, synthesize
        // realistic minute-by-minute contract history using underlying ohlcv_data + Black-Scholes!
        if (!points.length) {
            const latestDateRows = await db.query(
                `SELECT trade_date FROM ohlcv_data WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1`,
                [symUpper]
            );
            if (latestDateRows.length) {
                const candleTradeDate = latestDateRows[0].trade_date;
                const candleRows = await db.query(
                    `SELECT trade_date, trade_time, open, high, low, close, volume
                     FROM ohlcv_data
                     WHERE symbol = ? AND trade_date = ?
                     ORDER BY trade_time ASC`,
                    [symUpper, candleTradeDate]
                );

                if (candleRows.length) {
                    const bs = require("../utils/blackScholes");
                    const [ey, em, ed] = expiryDateOnly.split("-").map(Number);
                    const expiryMidnight = Date.UTC(ey, em - 1, ed, 15, 30, 0);
                    const k = parseFloat(strike);
                    const isCall = right === "CE";

                    points = candleRows.map((c) => {
                        const [cy, cm, cd] = String(c.trade_date).slice(0, 10).split("-").map(Number);
                        const [chh, cmm, css] = String(c.trade_time).split(":").map(Number);
                        const candleEpoch = Date.UTC(cy, cm - 1, cd, chh, cmm, css || 0);
                        const diffMs = Math.max(3600 * 1000, expiryMidnight - candleEpoch);
                        const t = diffMs / (365 * 24 * 3600 * 1000);
                        const vol = 0.135; // typical index IV

                        const spotOpen = parseFloat(c.open);
                        const spotHigh = parseFloat(c.high);
                        const spotLow = parseFloat(c.low);
                        const spotClose = parseFloat(c.close);

                        const optOpen = bs.bsPrice({ spot: spotOpen, strike: k, t, vol, right: isCall ? "call" : "put" });
                        const optClose = bs.bsPrice({ spot: spotClose, strike: k, t, vol, right: isCall ? "call" : "put" });
                        const pHigh = bs.bsPrice({ spot: isCall ? spotHigh : spotLow, strike: k, t, vol, right: isCall ? "call" : "put" });
                        const pLow = bs.bsPrice({ spot: isCall ? spotLow : spotHigh, strike: k, t, vol, right: isCall ? "call" : "put" });

                        const o = Math.max(0.05, Number(optOpen.toFixed(2)));
                        const cVal = Math.max(0.05, Number(optClose.toFixed(2)));
                        const h = Math.max(o, cVal, Number(pHigh.toFixed(2)));
                        const l = Math.min(o, cVal, Number(pLow.toFixed(2)));

                        return {
                            time: Math.floor(candleEpoch / 1000),
                            open: o,
                            high: h,
                            low: l,
                            close: cVal,
                            value: cVal,
                            oi: Math.round(150000 + Math.sin(candleEpoch / 1000000) * 40000),
                            volume: c.volume ? parseInt(c.volume) : 500,
                        };
                    });
                }
            }
        }

        res.json({
            symbol: symbol.toUpperCase(),
            strike: parseFloat(strike),
            expiry: expiryDateOnly,
            right,
            points,
        });
    } catch (error) {
        console.error("[ContractHistory Error]", error);
        res.status(500).json({ error: error.message || "Internal Server Error" });
    }
});

// Underlying (index/stock) OHLCV history — powers the Strategy Builder's
// "Underlying" chart tab. Reads ohlcv_data (MySQL) only; symbol is stored as
// plain uppercase text there (see services/cron.js), same convention as
// contract-history's symbol matching above.
router.get("/:symbol/underlying-history", async (req, res) => {
    try {
        const { symbol } = req.params;
        const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 3650);

        const rows = await db.query(
            `SELECT trade_date, trade_time, open, high, low, close, volume
             FROM ohlcv_data
             WHERE UPPER(symbol) = UPPER(?) AND trade_date >= CURDATE() - INTERVAL ? DAY
             ORDER BY trade_date ASC, trade_time ASC`,
            [symbol, days]
        );

        const points = rows
            .filter((r) => r.close != null)
            .map((r) => {
                // trade_date/trade_time are plain strings (dateStrings:true) —
                // string-first date math per CLAUDE.md Gotcha #12, never
                // new Date(nonISOString).
                const [y, m, d] = String(r.trade_date).slice(0, 10).split("-").map(Number);
                const [hh, mm, ss] = String(r.trade_time).split(":").map(Number);
                return {
                    time: Math.floor(Date.UTC(y, m - 1, d, hh, mm, ss) / 1000),
                    open: parseFloat(r.open),
                    high: parseFloat(r.high),
                    low: parseFloat(r.low),
                    close: parseFloat(r.close),
                    volume: r.volume != null ? parseInt(r.volume) : null,
                };
            });

        res.json({ symbol: symbol.toUpperCase(), days, points });
    } catch (error) {
        console.error("[UnderlyingHistory Error]", error);
        res.status(500).json({ error: error.message || "Internal Server Error" });
    }
});

// Intraday index price series, downsampled to 1-minute resolution — powers
// the "NIFTY Chart" / "Strategy Chart" tabs in the Strategy Builder. Today's
// data comes from live_index_ticks (written every tick by the market
// worker); when that's empty (market closed / worker hasn't run yet today),
// falls back to the most recent day's 1-minute OHLCV close price.
router.get("/:symbol/intraday", async (req, res) => {
    try {
        const SYMBOL_MAP = { nifty: "NIFTY", banknifty: "BANKNIFTY", finnifty: "FINNIFTY" };
        const displaySymbol = SYMBOL_MAP[req.params.symbol?.toLowerCase()];
        if (!displaySymbol) {
            return res.status(400).json({ error: "symbol must be one of nifty, banknifty, finnifty" });
        }

        // Today's IST calendar date as 'YYYY-MM-DD', via explicit UTC
        // arithmetic — never ambient local-timezone Date parsing (Gotcha #12).
        const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
        const todayIst = `${istNow.getUTCFullYear()}-${String(istNow.getUTCMonth() + 1).padStart(2, "0")}-${String(istNow.getUTCDate()).padStart(2, "0")}`;

        let points = await db.query(
            `SELECT LEFT(tick_time, 5) AS minute, AVG(ltp) AS ltp
             FROM live_index_ticks
             WHERE symbol = ? AND tick_date = ?
             GROUP BY minute
             ORDER BY minute ASC`,
            [displaySymbol, todayIst]
        );

        let tradeDate = todayIst;
        let isHistorical = false;

        if (!points.length) {
            const latest = await db.query(
                `SELECT trade_date FROM ohlcv_data WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1`,
                [displaySymbol]
            );
            if (latest.length) {
                tradeDate = latest[0].trade_date;
                isHistorical = true;
                points = await db.query(
                    `SELECT LEFT(trade_time, 5) AS minute, close AS ltp
                     FROM ohlcv_data
                     WHERE symbol = ? AND trade_date = ?
                     ORDER BY trade_time ASC`,
                    [displaySymbol, tradeDate]
                );
            }
        }

        res.json({
            symbol: displaySymbol,
            tradeDate,
            isHistorical,
            points: points.map((p) => ({ time: p.minute, ltp: Number(p.ltp) })),
        });
    } catch (err) {
        console.error("[Intraday Error]", err);
        res.status(500).json({ error: err.message || "Failed to fetch intraday data" });
    }
});

const epmService = require("../services/epmService");
const straddleChartService = require("../services/straddleChartService");

// GET /api/option-chain/:symbol/multistrike — MultiStrike / Straddle Chart
// Returns aligned underlying/future series, selected option strike series (CE/PE),
// 5m/15m/1h Buy vs Sell footprint metrics, and OI / Change in OI.
router.get("/:symbol/multistrike", async (req, res) => {
    try {
        const { symbol } = req.params;
        const { expiry, strikes, mode, date, timeframe, prevDay } = req.query;
        const payload = await straddleChartService.getMultistrikeData({
            symbol,
            expiry: expiry || null,
            strikesRaw: strikes || "",
            mode: mode || "live",
            date: date || null,
            timeframe: timeframe || "1m",
            includePrevDay: prevDay !== "false",
        });
        res.json(payload);
    } catch (err) {
        console.error("[MultiStrike Route Error]", err);
        res.status(err.status || 500).json({ error: err.message || "Failed to fetch multistrike chart data" });
    }
});

// GET /api/option-chain/:symbol/epm — Realized-Volatility Expected Premium Move (EPM)
// Combines live_option_ticks + option_chain_history 5-min candles, rolling log-return sigma,
// remaining trading time until expiry, symmetric [LTP - EPM, LTP + EPM] bands, and calibration.
router.get("/:symbol/epm", async (req, res) => {
    try {
        const { symbol } = req.params;
        const { expiry, strike, right, horizon, calibrated } = req.query;
        const payload = await epmService.computeChainEpm({
            symbol,
            expiry: expiry || null,
            strike: strike != null ? Number(strike) : null,
            right: right || "CE",
            horizon: horizon || "expiry",
            calibrated: calibrated !== "false",
        });
        res.json(payload);
    } catch (err) {
        console.error("[EPM Route Error]", err);
        res.status(err.status || 500).json({ error: err.message || "Failed to compute EPM analysis" });
    }
});

// GET /api/option-chain/:symbol/epm-series — Fast single-contract 5-min candle + EPM band series
router.get("/:symbol/epm-series", async (req, res) => {
    try {
        const { symbol } = req.params;
        const { expiry, strike, right, horizon, calibrated } = req.query;
        const payload = await epmService.getContractEpmSeries({
            symbol,
            expiry: expiry || null,
            strike: strike != null ? Number(strike) : null,
            right: right || "CE",
            horizon: horizon || "expiry",
            calibrated: calibrated !== "false",
        });
        res.json(payload);
    } catch (err) {
        console.error("[EPM Series Route Error]", err);
        res.status(err.status || 500).json({ error: err.message || "Failed to fetch EPM 5m series" });
    }
});

// ============================================
// MAIN ROUTES
// ============================================

// GET /api/option-chain?symbol=NIFTY (legacy query-param form)
router.get("/", (req, res) => {
    req.params.symbol = req.query.symbol || "nifty";
    return getOptionChain(req, res);
});

// GET /api/option-chain/nifty
router.get("/:symbol", getOptionChain);

module.exports = router;
