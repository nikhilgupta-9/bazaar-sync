/**
 * dayTrader.js routes
 * All endpoints are strictly gated: requires valid auth AND admin permission (day_trader_access = 1 or role = 'admin').
 */

const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { requireDayTraderAccess } = require("../middleware/requireDayTraderAccess");
const {
    getSession,
    getScanner,
    getNews,
    getEntry,
    getExit,
    runTimeMachine,
    checkRisk,
    calculateBudget,
    stageBrokerTicket,
    executeBrokerTicket,
    getAlerts,
    getAnalyst,
    getFiiDii,
    getDeskSummary,
} = require("../controllers/dayTraderController");

const router = express.Router();

// Strict Gating Middleware: Only Admin or Approved Users with day_trader_access
router.use(requireAuth, requireDayTraderAccess);

// 11 Skills Endpoints + Aggregated Desk Summary
router.get("/summary", getDeskSummary);
router.get("/session", getSession);
router.get("/scanner", getScanner);
router.get("/news", getNews);
router.get("/entry", getEntry);
router.get("/exit", getExit);
router.post("/timemachine", runTimeMachine);
router.post("/risk", checkRisk);
router.get("/budget", calculateBudget);
router.post("/budget", calculateBudget);
router.post("/broker/stage", stageBrokerTicket);
router.post("/broker/execute", executeBrokerTicket);
router.get("/alerts", getAlerts);
router.get("/analyst", getAnalyst);
router.get("/fii-dii", getFiiDii);

module.exports = router;
