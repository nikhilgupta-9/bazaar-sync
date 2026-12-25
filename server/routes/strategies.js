const express = require("express");
const { createStrategy, listStrategies, deleteStrategy } = require("../controllers/strategiesController");
const { requireAuth } = require("../middleware/auth");
const { requirePro } = require("../middleware/requirePro");
const tuesdayDecayService = require("../services/tuesdayDecayService");

const router = express.Router();

// Tuesday Decay Roll Strategy (Weekly 0.3-Delta Strangle) — Paper / Simulated cycle tracker
router.post("/tuesday-decay/start", async (req, res) => {
    try {
        const symbol = String(req.body?.symbol || req.query?.symbol || "NIFTY").toUpperCase();
        const cycle = await tuesdayDecayService.executeTuesdayRoll(symbol);
        res.status(201).json(cycle);
    } catch (err) {
        console.error("[tuesday-decay/start] error:", err.message);
        res.status(500).json({ error: err.message || "Failed to start Tuesday Decay cycle" });
    }
});

router.post("/tuesday-decay/monitor", async (req, res) => {
    try {
        const result = await tuesdayDecayService.monitorOpenLegs();
        res.json(result);
    } catch (err) {
        console.error("[tuesday-decay/monitor] error:", err.message);
        res.status(500).json({ error: err.message || "Failed to monitor open legs" });
    }
});

router.get("/tuesday-decay/active", async (req, res) => {
    try {
        const symbol = req.query?.symbol ? String(req.query.symbol).toUpperCase() : null;
        const [active, cycles] = await Promise.all([
            tuesdayDecayService.getActiveCycle(symbol),
            tuesdayDecayService.listCycles(symbol, 10),
        ]);
        res.json(active ? { ...active, cycles } : { cycle: null, cycles });
    } catch (err) {
        console.error("[tuesday-decay/active] error:", err.message);
        res.status(500).json({ error: err.message || "Failed to fetch active Tuesday Decay cycle" });
    }
});

router.get("/tuesday-decay/:cycleId", async (req, res) => {
    try {
        const id = Number(req.params.cycleId);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: "Invalid cycleId" });
        }
        const cycle = await tuesdayDecayService.getCycleById(id);
        if (!cycle) return res.status(404).json({ error: "Cycle not found" });
        res.json(cycle);
    } catch (err) {
        console.error("[tuesday-decay/:cycleId] error:", err.message);
        res.status(500).json({ error: err.message || "Failed to fetch Tuesday Decay cycle" });
    }
});

router.post("/", requireAuth, requirePro, createStrategy);
router.get("/", requireAuth, listStrategies);
router.delete("/:id", requireAuth, deleteStrategy);

module.exports = router;
