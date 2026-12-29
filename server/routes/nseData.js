const express = require("express");
const { getNews, getEventCalendar, getFiiDii } = require("../controllers/nseDataController");

const router = express.Router();

// All public — no login needed.
router.get("/news", getNews);
router.get("/event-calendar", getEventCalendar);
router.get("/fii-dii", getFiiDii);

module.exports = router;
