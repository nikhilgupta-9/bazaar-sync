const express = require("express");
const router = express.Router();
const { listDates, getChainAtTime, replay, getCandles, getFuturesList, getHolidays } = require("../controllers/simulatorController");

router.get("/dates/:symbol", listDates);
router.get("/chain/:symbol", getChainAtTime);
router.get("/candles/:symbol", getCandles);
router.get("/futures/:symbol", getFuturesList);
router.get("/holidays", getHolidays);
router.post("/replay/:symbol", replay);

module.exports = router;
