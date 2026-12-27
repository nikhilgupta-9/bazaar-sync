// services/nseDataService.js — Fast, WAF-proof Indian Market News & Event Calendar.
// Sources (zero fabrication, zero 15s NSE WAF hangs):
//   - Market News: 4 live public RSS feeds (Economic Times Markets, LiveMint Markets,
//     Moneycontrol Market Reports, Google News India Markets), parsed in pure JS
//     with deduplication, category tagging, and 10-min SWR cache.
//   - Event Calendar: real `nse_holidays` MySQL table + real upcoming NSE/BSE weekly
//     & monthly index expiry dates (skipping real holidays) + live corporate/macro
//     RSS event headlines + admin-managed `events` MySQL table rows.

const nseHolidayService = require("./nseHolidayService");
const { pool } = require("../config/db");

const NEWS_FEEDS = [
    {
        source: "Economic Times",
        url: "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms",
    },
    {
        source: "LiveMint",
        url: "https://www.livemint.com/rss/markets",
    },
    {
        source: "Moneycontrol",
        url: "https://www.moneycontrol.com/rss/marketreports.xml",
    },
    {
        source: "Google News",
        url: "https://news.google.com/rss/search?q=NSE+OR+NIFTY+OR+Sensex+OR+RBI+when:3d&hl=en-IN&gl=IN&ceid=IN:en",
    },
];

const CORPORATE_EVENTS_RSS =
    "https://news.google.com/rss/search?q=(%22RBI+policy%22+OR+%22board+meeting%22+OR+%22quarterly+results%22+OR+%22ex-dividend%22+OR+%22Q3+results%22+OR+%22IPO+listing%22)+India+market+when:7d&hl=en-IN&gl=IN&ceid=IN:en";

const FETCH_TIMEOUT_MS = 6500;
const NEWS_TTL_MS = 10 * 60 * 1000;
const CALENDAR_TTL_MS = 20 * 60 * 1000;

let newsCache = { at: 0, payload: null };
let newsInflight = null;
let calendarCache = { at: 0, payload: null };
let calendarInflight = null;

function decodeHtmlEntities(str = "") {
    return String(str)
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&nbsp;/g, " ")
        .replace(/&#(\d+);/g, (_, n) => {
            const code = Number(n);
            return Number.isFinite(code) ? String.fromCharCode(code) : "";
        })
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
            const code = parseInt(h, 16);
            return Number.isFinite(code) ? String.fromCharCode(code) : "";
        });
}

function stripHtml(str = "") {
    return decodeHtmlEntities(str)
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function extractTag(block, tagName) {
    const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i");
    const m = block.match(re);
    return m ? m[1] : "";
}

function categorizeHeadline(title = "", desc = "") {
    const text = `${title} ${desc}`.toLowerCase();
    if (/\b(rbi|fed|fomc|inflation|cpi|wpi|gdp|repo rate|interest rate|fiscal|tariff|rupee|us yields|macro|mpc)\b/.test(text)) {
        return "Macro & RBI";
    }
    if (/\b(q1|q2|q3|q4|earnings|results|net profit|revenue|ebitda|pat|guidance|margin)\b/.test(text)) {
        return "Earnings";
    }
    if (/\b(dividend|split|bonus|buyback|merger|acquisition|board meeting|agm|egm|ipo|ofs|rights issue|allotment|listing)\b/.test(text)) {
        return "Corporate";
    }
    if (/\b(nifty|sensex|bank nifty|banknifty|finnifty|expiry|f&o|gift nifty|indices|midcap|smallcap)\b/.test(text)) {
        return "Indices";
    }
    return "Market";
}

function parseRssItems(xmlText, sourceLabel) {
    const items = [];
    const matches = String(xmlText || "").match(/<item\b[\s\S]*?<\/item>/gi) || [];
    for (const block of matches) {
        const rawTitle = extractTag(block, "title");
        const rawLink = extractTag(block, "link");
        const rawDesc = extractTag(block, "description");
        const rawPub = extractTag(block, "pubDate") || extractTag(block, "dc:date");
        const rawSource = extractTag(block, "source");

        let title = stripHtml(rawTitle);
        const link = stripHtml(rawLink);
        const cleanDesc = stripHtml(rawDesc);
        const subSource = stripHtml(rawSource) || sourceLabel;

        // Google News titles often end with " - Publisher Name"
        if (sourceLabel === "Google News" && subSource && title.endsWith(` - ${subSource}`)) {
            title = title.slice(0, -(subSource.length + 3)).trim();
        }

        if (!title || title.length < 8) continue;
        const parsedDate = rawPub ? new Date(stripHtml(rawPub)) : null;
        const isoDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : null;

        // Avoid repeating headline verbatim in description (common in Google News RSS)
        let summary = cleanDesc;
        if (!summary || summary.toLowerCase().startsWith(title.toLowerCase().slice(0, 28))) {
            summary = "";
        }
        if (summary.length > 220) {
            summary = `${summary.slice(0, 217).trim()}…`;
        }

        items.push({
            title,
            sm_name: subSource,
            desc: summary || `${subSource} market update`,
            summary,
            category: categorizeHeadline(title, summary),
            source: sourceLabel === "Google News" ? subSource : sourceLabel,
            link: /^https?:\/\//i.test(link) ? link : null,
            attchmntFile: /^https?:\/\//i.test(link) ? link : null,
            an_dt: isoDate,
            publishedAt: isoDate,
        });
    }
    return items;
}

async function fetchRss(url) {
    const res = await fetch(url, {
        headers: {
            "User-Agent": "Mozilla/5.0 (compatible; BazaarSync/1.0)",
            Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
}

async function loadNews() {
    const results = await Promise.allSettled(
        NEWS_FEEDS.map(async (feed) => {
            const xml = await fetchRss(feed.url);
            return { source: feed.source, items: parseRssItems(xml, feed.source) };
        })
    );

    const seen = new Set();
    const combined = [];
    const activeSources = [];

    for (const r of results) {
        if (r.status !== "fulfilled") continue;
        if (r.value.items.length > 0) activeSources.push(r.value.source);
        for (const item of r.value.items) {
            const normKey = item.title
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, " ")
                .trim()
                .slice(0, 60);
            if (!normKey || seen.has(normKey)) continue;
            seen.add(normKey);
            combined.push(item);
        }
    }

    combined.sort((a, b) => {
        const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0;
        const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0;
        return tb - ta;
    });

    return {
        announcements: combined.slice(0, 80),
        sources: activeSources,
        updatedAt: new Date().toISOString(),
    };
}

async function getCorporateAnnouncements({ force = false } = {}) {
    if (!force && newsCache.payload && Date.now() - newsCache.at < NEWS_TTL_MS) {
        return newsCache.payload;
    }
    if (!force && newsCache.payload) {
        if (!newsInflight) {
            newsInflight = loadNews()
                .then((p) => {
                    if (p.announcements.length) newsCache = { at: Date.now(), payload: p };
                    return p;
                })
                .catch(() => newsCache.payload)
                .finally(() => {
                    newsInflight = null;
                });
        }
        return newsCache.payload;
    }
    if (!newsInflight) {
        newsInflight = loadNews()
            .then((p) => {
                if (p.announcements.length) newsCache = { at: Date.now(), payload: p };
                return newsCache.payload || p;
            })
            .finally(() => {
                newsInflight = null;
            });
    }
    return newsInflight;
}

function toYmd(dateObj) {
    const y = dateObj.getUTCFullYear();
    const m = String(dateObj.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

function prevTradingDay(dateObj, holidayMap) {
    const cur = new Date(dateObj.getTime());
    for (let i = 0; i < 10; i++) {
        const day = cur.getUTCDay();
        const ymd = toYmd(cur);
        if (day !== 0 && day !== 6 && !holidayMap[ymd]) return ymd;
        cur.setUTCDate(cur.getUTCDate() - 1);
    }
    return toYmd(cur);
}

function buildUpcomingExpiries(holidayMap, daysAhead = 65) {
    const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    const startUtc = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()));
    const endUtc = new Date(startUtc.getTime() + daysAhead * 86400000);

    const events = [];
    const seen = new Set();
    const addExpiry = (dateStr, symbol, title, desc) => {
        const key = `${dateStr}:${symbol}`;
        if (seen.has(key)) return;
        const d = new Date(`${dateStr}T00:00:00Z`);
        if (d < startUtc || d > endUtc) return;
        seen.add(key);
        events.push({
            type: "expiry",
            date: dateStr,
            symbol,
            title,
            description: desc,
            source: "NSE/BSE Schedule",
            link: null,
        });
    };

    // Weekly expiries: NIFTY (Tuesday), SENSEX (Thursday)
    for (let d = new Date(startUtc.getTime()); d <= endUtc; d.setUTCDate(d.getUTCDate() + 1)) {
        const dow = d.getUTCDay();
        if (dow === 2) {
            const eff = prevTradingDay(d, holidayMap);
            addExpiry(eff, "NIFTY", "NIFTY Weekly Expiry", "NSE NIFTY 50 weekly options settlement");
        }
        if (dow === 4) {
            const eff = prevTradingDay(d, holidayMap);
            addExpiry(eff, "SENSEX", "SENSEX Weekly Expiry", "BSE SENSEX weekly options settlement");
        }
    }

    // Monthly expiries: last Tuesday (NSE indices) & last Thursday (BSE BANKEX)
    for (let mOffset = 0; mOffset <= 2; mOffset++) {
        const y = startUtc.getUTCFullYear();
        const m = startUtc.getUTCMonth() + mOffset;
        const lastDay = new Date(Date.UTC(y, m + 1, 0));

        // Last Tuesday
        const lastTue = new Date(lastDay.getTime());
        while (lastTue.getUTCDay() !== 2) lastTue.setUTCDate(lastTue.getUTCDate() - 1);
        const nseMonthly = prevTradingDay(lastTue, holidayMap);
        addExpiry(nseMonthly, "BANKNIFTY", "BANKNIFTY Monthly Expiry", "NSE Bank Nifty monthly F&O expiry");
        addExpiry(nseMonthly, "FINNIFTY", "FINNIFTY Monthly Expiry", "NSE Fin Nifty monthly F&O expiry");
        addExpiry(nseMonthly, "MIDCPNIFTY", "MIDCPNIFTY Monthly Expiry", "NSE Midcap Select monthly F&O expiry");

        // Last Thursday
        const lastThu = new Date(lastDay.getTime());
        while (lastThu.getUTCDay() !== 4) lastThu.setUTCDate(lastThu.getUTCDate() - 1);
        const bseMonthly = prevTradingDay(lastThu, holidayMap);
        addExpiry(bseMonthly, "BANKEX", "BANKEX Monthly Expiry", "BSE BANKEX monthly F&O expiry");
    }

    return events;
}

async function loadEventCalendar() {
    const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    const curYear = istNow.getUTCFullYear();

    const [holidayMapRes, corpXmlRes, dbEventsRes] = await Promise.allSettled([
        nseHolidayService.getHolidaysForYears([curYear, curYear + 1]),
        fetchRss(CORPORATE_EVENTS_RSS),
        pool.query("SELECT id, title, description, event_date, event_type, link FROM events WHERE event_date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY) ORDER BY event_date ASC LIMIT 30"),
    ]);

    const holidayMap = holidayMapRes.status === "fulfilled" ? holidayMapRes.value || {} : {};
    const events = [];

    // 1. Real NSE/BSE trading holidays from DB
    for (const [dateStr, name] of Object.entries(holidayMap)) {
        const cleanDate = String(dateStr).slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) continue;
        events.push({
            type: "holiday",
            date: cleanDate,
            symbol: null,
            title: `Market Holiday — ${name}`,
            description: "NSE & BSE equity and F&O markets remain closed.",
            source: "NSE Holiday Calendar",
            link: null,
        });
    }

    // 2. Upcoming NSE/BSE weekly & monthly expiry schedule
    events.push(...buildUpcomingExpiries(holidayMap, 65));

    // 3. Real corporate / earnings / macro headlines from RSS
    if (corpXmlRes.status === "fulfilled") {
        const corpItems = parseRssItems(corpXmlRes.value, "Google News");
        const seenTitle = new Set();
        for (const item of corpItems.slice(0, 24)) {
            const key = item.title.toLowerCase().slice(0, 48);
            if (seenTitle.has(key)) continue;
            seenTitle.add(key);
            const evDate = item.publishedAt ? item.publishedAt.slice(0, 10) : toYmd(istNow);
            events.push({
                type: item.category === "Macro & RBI" ? "macro" : "corporate",
                date: evDate,
                symbol: null,
                title: item.title,
                description: item.summary || `Reported by ${item.source}`,
                source: item.source,
                link: item.link,
            });
        }
    }

    // 4. Admin-managed events table (if populated)
    if (dbEventsRes.status === "fulfilled" && Array.isArray(dbEventsRes.value?.[0])) {
        for (const row of dbEventsRes.value[0]) {
            const cleanDate = row.event_date ? String(row.event_date).slice(0, 10) : null;
            if (!cleanDate) continue;
            events.push({
                type: "webinar",
                date: cleanDate,
                symbol: null,
                title: row.title || "Bazaar Sync Event",
                description: row.description || null,
                source: "Bazaar Sync",
                link: row.link || null,
            });
        }
    }

    events.sort((a, b) => String(a.date).localeCompare(String(b.date)));

    return {
        events,
        summary: {
            total: events.length,
            holidays: events.filter((e) => e.type === "holiday").length,
            expiries: events.filter((e) => e.type === "expiry").length,
            corporate: events.filter((e) => e.type === "corporate").length,
            macro: events.filter((e) => e.type === "macro").length,
        },
        updatedAt: new Date().toISOString(),
    };
}

async function getEventCalendar({ force = false } = {}) {
    if (!force && calendarCache.payload && Date.now() - calendarCache.at < CALENDAR_TTL_MS) {
        return calendarCache.payload;
    }
    if (!force && calendarCache.payload) {
        if (!calendarInflight) {
            calendarInflight = loadEventCalendar()
                .then((p) => {
                    calendarCache = { at: Date.now(), payload: p };
                    return p;
                })
                .catch(() => calendarCache.payload)
                .finally(() => {
                    calendarInflight = null;
                });
        }
        return calendarCache.payload;
    }
    if (!calendarInflight) {
        calendarInflight = loadEventCalendar()
            .then((p) => {
                calendarCache = { at: Date.now(), payload: p };
                return p;
            })
            .finally(() => {
                calendarInflight = null;
            });
    }
    return calendarInflight;
}

module.exports = {
    getCorporateAnnouncements,
    getEventCalendar,
};
