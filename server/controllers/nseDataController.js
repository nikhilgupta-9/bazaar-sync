// controllers/nseDataController.js — public, read-only endpoints backing
// the /news and /event-calendar pages.
const nseDataService = require("../services/nseDataService");
const fiiDiiService = require("../services/fiiDiiService");

async function getNews(req, res) {
    try {
        const force = req.query.refresh === "1";
        const payload = await nseDataService.getCorporateAnnouncements({ force });
        res.json(payload);
    } catch (err) {
        console.error("[nseData:getNews]", err.message);
        res.status(502).json({ error: "Market news feed is temporarily unavailable", announcements: [] });
    }
}

async function getEventCalendar(req, res) {
    try {
        const force = req.query.refresh === "1";
        const payload = await nseDataService.getEventCalendar({ force });
        res.json(payload);
    } catch (err) {
        console.error("[nseData:getEventCalendar]", err.message);
        res.status(502).json({ error: "Event calendar is temporarily unavailable", events: [] });
    }
}

async function getFiiDii(req, res) {
    try {
        const force = req.query.refresh === "1";
        const payload = await fiiDiiService.getFiiDiiActivity({ force });
        res.json(payload);
    } catch (err) {
        console.error("[nseData:getFiiDii]", err.message);
        res.status(502).json({ error: "FII/DII activity data is temporarily unavailable", history: [] });
    }
}

module.exports = { getNews, getEventCalendar, getFiiDii };
