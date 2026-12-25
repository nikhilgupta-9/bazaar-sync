// server/routes/algo.js — ORB Ratio-Spread Algo Trading API (Paper / Simulated only)
//
//   GET /api/algo/symbols
//   GET /api/algo/dates?symbol=NIFTY
//   GET /api/algo/evaluate?symbol=NIFTY&date=YYYY-MM-DD&expiry=...&targetPts=15&stopLossPts=15&lots=1&crossMode=close&scan=1

const express = require("express");
const orbAlgoService = require("../services/orbAlgoService");
const fibAlgoService = require("../services/fibAlgoService");
const tuesdayDecayAlgoService = require("../services/tuesdayDecayAlgoService");

const router = express.Router();

router.get("/symbols", (req, res) => {
    res.json({
        symbols: Object.values(orbAlgoService.SYMBOL_CONFIG),
        executionMode: "PAPER_SIMULATED",
    });
});

router.get("/dates", async (req, res) => {
    try {
        const symbol = req.query.symbol || "NIFTY";
        const data = await orbAlgoService.fetchAvailableAlgoDates(symbol);
        res.json(data);
    } catch (err) {
        console.error("[algo/dates] error:", err.message);
        res.status(500).json({ error: err.message || "Failed to fetch available algo dates" });
    }
});

router.get("/evaluate", async (req, res) => {
    try {
        const {
            symbol = "NIFTY",
            date = null,
            expiry = null,
            targetPts = 15,
            stopLossPts = 15,
            lots = 1,
            crossMode = "close",
            scan = "0",
        } = req.query;

        const result = await orbAlgoService.evaluateSymbolAlgo({
            symbol,
            date: date || null,
            expiry: expiry || null,
            targetPts: Number(targetPts),
            stopLossPts: Number(stopLossPts),
            lotMultiplier: Number(lots),
            crossMode: String(crossMode),
            includeRecentScan: scan === "1" || scan === "true",
        });

        res.json(result);
    } catch (err) {
        console.error("[algo/evaluate] error:", err.message);
        res.status(500).json({ error: err.message || "Failed to evaluate ORB ratio algo" });
    }
});

router.get("/fib-evaluate", async (req, res) => {
    try {
        const {
            symbol = "NIFTY",
            date = null,
            expiry = null,
            lots = 1,
            slMode = "half_zone",
            optionChoice = "BOTH",
        } = req.query;

        const result = await fibAlgoService.evaluateFibAlgo({
            symbol,
            date: date || null,
            expiry: expiry || null,
            lotMultiplier: Number(lots),
            slMode: String(slMode),
            optionChoice: String(optionChoice),
        });

        res.json(result);
    } catch (err) {
        console.error("[algo/fib-evaluate] error:", err.message);
        res.status(500).json({ error: err.message || "Failed to evaluate Reverse Fib algo" });
    }
});

router.get("/tuesday-evaluate", async (req, res) => {
    try {
        const {
            symbol = "NIFTY",
            date = null,
            capitalCap = 400000,
            decayPct = 50,
            hedgeMin = 5,
            hedgeMax = 10,
        } = req.query;

        const result = await tuesdayDecayAlgoService.evaluateTuesdayDecayAlgo({
            symbol,
            date: date || null,
            capitalCap: Number(capitalCap),
            decayPct: Number(decayPct),
            hedgeMin: Number(hedgeMin),
            hedgeMax: Number(hedgeMax),
        });
        res.json(result);
    } catch (err) {
        console.error("[algo/tuesday-evaluate] error:", err.message);
        res.status(500).json({ error: err.message || "Failed to evaluate Tuesday 50% Decay algo" });
    }
});

module.exports = router;
