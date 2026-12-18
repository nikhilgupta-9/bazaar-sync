// routes/equity.js — Express routes for Equity Hub
const express = require("express");
const {
    getMarketMap,
    get52WeekHighLow,
    getIndustryMomentum,
    getMostActive,
    getSectorIndices,
    getSectorPerformance,
    getRrgSnapshot,
    getCandlestickScanner,
    getDojiScanner,
    getPrevDayHighLow,
    getFutureHeatmap,
    getSmcChart,
    getProfitHunter,
    getProfitHunterSectorStocks,
    getMoneyFlow,
} = require("../controllers/equityController");

const router = express.Router();

router.get("/market-map", getMarketMap);
router.get("/52-week-high-low", get52WeekHighLow);
router.get("/industry-momentum", getIndustryMomentum);
router.get("/most-active", getMostActive);
router.get("/money-flow", getMoneyFlow);
router.get("/sectors", getSectorIndices);
router.get("/sector-performance", getSectorPerformance);
router.get("/rrg-snapshot", getRrgSnapshot);
router.get("/candlestick-scanner", getCandlestickScanner);
router.get("/doji-scanner", getCandlestickScanner);
router.get("/prev-day-high-low", getPrevDayHighLow);
router.get("/profit-hunter", getProfitHunter);
router.get("/profit-hunter/:sectorId/stocks", getProfitHunterSectorStocks);
router.get("/future-heatmap", getFutureHeatmap);
router.get("/smc-chart/:symbol", getSmcChart);

module.exports = router;
