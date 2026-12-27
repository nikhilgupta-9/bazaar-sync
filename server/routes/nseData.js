const express = require("express");
const { getNews, getEventCalendar } = require("../controllers/nseDataController");

const router = express.Router();

// Both public — no login needed, same as /api/events.
router.get("/news", getNews);
router.get("/event-calendar", getEventCalendar);

module.exports = router;
