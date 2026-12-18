/**
 * dayTraderController.js
 * Controller handling the 11 Indian Market Day Trader AI Skills.
 */

const dayTraderService = require("../services/dayTraderService");

async function getSession(req, res) {
    try {
        const data = dayTraderService.getMarketSessionInfo();
        res.json(data);
    } catch (err) {
        console.error("[dayTraderController:getSession]", err);
        res.status(500).json({ error: "Failed to load market session info" });
    }
}

async function getScanner(req, res) {
    try {
        const symbol = req.query.symbol || "NIFTY";
        const data = await dayTraderService.getScannerSetups(symbol);
        res.json(data);
    } catch (err) {
        console.error("[dayTraderController:getScanner]", err);
        res.status(500).json({ error: "Failed to scan setups" });
    }
}

async function getNews(req, res) {
    try {
        const symbol = req.query.symbol || "NIFTY";
        const data = await dayTraderService.getNewsAndSentiment(symbol);
        res.json(data);
    } catch (err) {
        console.error("[dayTraderController:getNews]", err);
        res.status(500).json({ error: "Failed to load news & sentiment" });
    }
}

async function getEntry(req, res) {
    try {
        const symbol = req.query.symbol || "NIFTY";
        const setupType = req.query.setupType || "ORB_BREAKOUT";
        const side = req.query.side || "BUY";
        const data = await dayTraderService.getEntryTrigger(symbol, setupType, side);
        res.json(data);
    } catch (err) {
        console.error("[dayTraderController:getEntry]", err);
        res.status(500).json({ error: "Failed to compute entry trigger" });
    }
}

async function getExit(req, res) {
    try {
        const symbol = req.query.symbol || "NIFTY";
        const entryPrice = req.query.entryPrice ? Number(req.query.entryPrice) : null;
        const side = req.query.side || "BUY";
        const data = await dayTraderService.getExitPlanner(symbol, entryPrice, side);
        res.json(data);
    } catch (err) {
        console.error("[dayTraderController:getExit]", err);
        res.status(500).json({ error: "Failed to compute exit plan" });
    }
}

async function runTimeMachine(req, res) {
    try {
        const params = req.body || {};
        const data = await dayTraderService.runTimeMachineMonteCarlo(params);
        res.json(data);
    } catch (err) {
        console.error("[dayTraderController:runTimeMachine]", err);
        res.status(500).json({ error: "Failed to run Monte Carlo simulation" });
    }
}

async function checkRisk(req, res) {
    try {
        const userId = req.user?.sub;
        const tradePlan = req.body || {};
        const data = await dayTraderService.evaluateRisk(userId, tradePlan);
        res.json(data);
    } catch (err) {
        console.error("[dayTraderController:checkRisk]", err);
        res.status(500).json({ error: "Failed to evaluate risk" });
    }
}

async function calculateBudget(req, res) {
    try {
        const symbol = req.query.symbol || req.body?.symbol || "NIFTY";
        const params = req.method === "POST" ? req.body : req.query;
        const data = await dayTraderService.calculateBudgetLots(symbol, params);
        res.json(data);
    } catch (err) {
        console.error("[dayTraderController:calculateBudget]", err);
        res.status(500).json({ error: "Failed to calculate lot size budget" });
    }
}

async function stageBrokerTicket(req, res) {
    try {
        const userId = req.user?.sub;
        const orderParams = req.body || {};
        const data = await dayTraderService.stageAndExecuteBrokerTicket(userId, orderParams, false);
        res.json(data);
    } catch (err) {
        console.error("[dayTraderController:stageBrokerTicket]", err);
        res.status(500).json({ error: "Failed to stage order ticket" });
    }
}

async function executeBrokerTicket(req, res) {
    try {
        const userId = req.user?.sub;
        const orderParams = req.body || {};
        const data = await dayTraderService.stageAndExecuteBrokerTicket(userId, orderParams, true);
        res.json(data);
    } catch (err) {
        console.error("[dayTraderController:executeBrokerTicket]", err);
        res.status(500).json({ error: "Failed to execute order ticket" });
    }
}

async function getAlerts(req, res) {
    try {
        const userId = req.user?.sub;
        const symbol = req.query.symbol || "NIFTY";
        const data = await dayTraderService.getAlerts(userId, symbol);
        res.json(data);
    } catch (err) {
        console.error("[dayTraderController:getAlerts]", err);
        res.status(500).json({ error: "Failed to load alerts" });
    }
}

async function getAnalyst(req, res) {
    try {
        const symbol = req.query.symbol || "NIFTY";
        const data = await dayTraderService.getAnalystScorecard(symbol);
        res.json(data);
    } catch (err) {
        console.error("[dayTraderController:getAnalyst]", err);
        res.status(500).json({ error: "Failed to load analyst scorecard" });
    }
}

async function getFiiDii(req, res) {
    try {
        const symbol = req.query.symbol || "NIFTY";
        const data = await dayTraderService.getFiiDiiAndBulkDeals(symbol);
        res.json(data);
    } catch (err) {
        console.error("[dayTraderController:getFiiDii]", err);
        res.status(500).json({ error: "Failed to load institutional data" });
    }
}

async function getDeskSummary(req, res) {
    try {
        const symbol = req.query.symbol || "NIFTY";
        const [session, scanner, news, exit, analyst, fiiDii] = await Promise.all([
            dayTraderService.getMarketSessionInfo(),
            dayTraderService.getScannerSetups(symbol),
            dayTraderService.getNewsAndSentiment(symbol),
            dayTraderService.getExitPlanner(symbol),
            dayTraderService.getAnalystScorecard(symbol),
            dayTraderService.getFiiDiiAndBulkDeals(symbol),
        ]);

        res.json({
            symbol,
            session,
            scanner,
            news,
            exit,
            analyst,
            fiiDii,
        });
    } catch (err) {
        console.error("[dayTraderController:getDeskSummary]", err);
        res.status(500).json({ error: "Failed to load desk summary" });
    }
}

module.exports = {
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
};
