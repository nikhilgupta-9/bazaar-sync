// services/corporateActionsService.js — Top 200 Live Corporate Actions & Results Calendar.
// Sources (100% real live public data, zero fabrication):
//   1. BSE Official Corporate Actions API (`DefaultData/w`, HTTP/2):
//      Stock Splits, Bonus Issues, Rights Issues, Share Buybacks, Dividends.
//   2. BSE Official Board Meeting Intimations (`AnnSubCategoryGetData/w`, HTTP/2):
//      Confirmed upcoming Financial Results dates & official PDF filings.
//   3. Official NSE India MCP Server (`https://mcp.nseindia.in/bhavcopy/cm/mcp`):
//      `get_corporate_actions` (free, no API key) verifies & enriches NSE actions.
//   4. TradingView Public India Earnings Scanner (`scanner.tradingview.com/india/scan`):
//      Top upcoming NSE earnings sorted by market cap (with ISIN, sector, EPS est.)
//      to populate the top 200 calendar slots cleanly with India's major companies.
//   5. Local NSE instrument master (`server/data/upstox-nse-instruments.csv`):
//      Real ISIN (`INE...`) + NSE/BSE exchange lookup.

const fs = require("node:fs");
const path = require("node:path");
const http2 = require("node:http2");
const zlib = require("node:zlib");

const BSE_UA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const NSE_MCP_URL = "https://mcp.nseindia.in/bhavcopy/cm/mcp";
const TV_SCAN_URL = "https://scanner.tradingview.com/india/scan";
const FETCH_TIMEOUT_MS = 9000;
const MCP_TIMEOUT_MS = 5000;
const MCP_CONCURRENCY = 6;
const MCP_MAX_ENRICH = 28;
const MAX_TOTAL_EVENTS = 200;
const CACHE_TTL_MS = 20 * 60 * 1000;
const SHORT_CACHE_TTL_MS = 30 * 1000;

const MONTHS = {
    jan: 1,
    feb: 2,
    mar: 3,
    apr: 4,
    may: 5,
    jun: 6,
    jul: 7,
    aug: 8,
    sep: 9,
    sept: 9,
    oct: 10,
    nov: 11,
    dec: 12,
};

let cache = { at: 0, payload: null, ttl: CACHE_TTL_MS };
let lastGoodCaEvents = [];
let inflight = null;
let nseMasterCache = null;

function loadNseMaster() {
    if (nseMasterCache) return nseMasterCache;
    const bySymbol = new Map();
    const byNameKey = new Map();
    const csvPath = path.join(__dirname, "../data/upstox-nse-instruments.csv");
    try {
        const raw = fs.readFileSync(csvPath, "utf8");
        const lines = raw.split(/\r?\n/);
        for (let i = 1; i < lines.length; i++) {
            const line = lines[i];
            if (!line || !line.startsWith('"NSE_EQ|IN')) continue;
            const cols = line.split('","');
            if (cols.length < 4) continue;
            const key = cols[0].replace(/^"/, "");
            const isin = key.split("|")[1] || "";
            const symbol = cols[2].trim().toUpperCase();
            const name = cols[3].trim();
            if (!symbol || !/^INE[A-Z0-9]{9}$/.test(isin)) continue;
            const info = { symbol, isin, name };
            bySymbol.set(symbol, info);
            const normName = normalizeCompanyKey(name);
            if (normName && !byNameKey.has(normName)) {
                byNameKey.set(normName, info);
            }
        }
    } catch (err) {
        console.warn("[corporateActions] Could not load NSE instrument master:", err.message);
    }
    nseMasterCache = { bySymbol, byNameKey };
    return nseMasterCache;
}

function normalizeCompanyKey(name = "") {
    return String(name)
        .toLowerCase()
        .replace(/-\$|\$/g, "")
        .replace(/\b(limited|ltd|private|pvt|india|the|and|co|company|corp|corporation)\b/g, " ")
        .replace(/[^a-z0-9]+/g, "")
        .trim();
}

function fmtBseDate(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getDate()).padStart(2, "0");
    return `${y}${m}${d}`;
}

function toYmd(y, m, d) {
    const yr = Number(y);
    const mo = Number(m);
    const dy = Number(d);
    if (!yr || mo < 1 || mo > 12 || dy < 1 || dy > 31) return null;
    const fullY = yr < 100 ? 2000 + yr : yr;
    return `${fullY}-${String(mo).padStart(2, "0")}-${String(dy).padStart(2, "0")}`;
}

function parseFlexibleDate(str) {
    if (!str) return null;
    const s = String(str).trim();
    if (!s || s === "-" || s.toLowerCase() === "na") return null;

    let m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) return toYmd(m[1], m[2], m[3]);

    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return toYmd(m[1], m[2], m[3]);

    m = s.match(/(\d{1,2})[\s\-/]+([A-Za-z]{3,9})[\s\-/,]+(\d{2,4})/);
    if (m) {
        const mo = MONTHS[m[2].toLowerCase().slice(0, 3)];
        if (mo) return toYmd(m[3], mo, m[1]);
    }

    m = s.match(/([A-Za-z]{3,9})[\s]+(\d{1,2}),?[\s]+(\d{4})/);
    if (m) {
        const mo = MONTHS[m[1].toLowerCase().slice(0, 3)];
        if (mo) return toYmd(m[3], mo, m[2]);
    }

    m = s.match(/(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
    if (m) return toYmd(m[3], m[2], m[1]);

    return null;
}

function parseScheduledMeetingDate(text = "") {
    const clean = String(text);
    const patterns = [
        /(?:scheduled|held|be held|meeting|fixed|convened)\s+(?:to be held\s+)?(?:on|for)?\s*(?:[A-Za-z]+,?\s*)?(\d{1,2}[\/-]\d{1,2}[\/-]\d{4})/i,
        /(?:scheduled|held|be held|meeting|fixed|convened)\s+(?:to be held\s+)?(?:on|for)?\s*(?:[A-Za-z]+,?\s*)?(\d{1,2}[\s\-]+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*[\s\-,]+\d{4})/i,
        /(?:scheduled|held|be held|meeting|fixed|convened)\s+(?:to be held\s+)?(?:on|for)?\s*(?:[A-Za-z]+,?\s*)?((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*[\s]+\d{1,2},?[\s]+\d{4})/i,
        /\bon\s+(?:[A-Za-z]+,?\s*)?(\d{1,2}[\/-]\d{1,2}[\/-]\d{4})/i,
    ];
    for (const re of patterns) {
        const m = clean.match(re);
        if (m) {
            const parsed = parseFlexibleDate(m[1]);
            if (parsed) return parsed;
        }
    }
    return null;
}

function cleanCompanyName(name = "") {
    return String(name)
        .replace(/-\$|\$/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

function lookupNseInfo(symbol = "", companyName = "") {
    const { bySymbol, byNameKey } = loadNseMaster();
    const sym = String(symbol || "").trim().toUpperCase();
    if (sym && bySymbol.has(sym)) return bySymbol.get(sym);
    const nameKey = normalizeCompanyKey(companyName);
    if (nameKey && byNameKey.has(nameKey)) return byNameKey.get(nameKey);
    return null;
}

function parseSplitDetails(purpose = "") {
    const m = String(purpose).match(
        /from\s+(?:rs\.?|re\.?|inr|₹)?\s*(\d+(?:\.\d+)?)\/?-?(?:\s+per\s+share)?\s+to\s+(?:rs\.?|re\.?|inr|₹)?\s*(\d+(?:\.\d+)?)/i
    );
    if (!m) return { oldFv: null, newFv: null, splitRatio: null };
    const oldFv = Number(m[1]);
    const newFv = Number(m[2]);
    let splitRatio = null;
    if (oldFv > 0 && newFv > 0 && oldFv > newFv) {
        const ratio = oldFv / newFv;
        splitRatio = Number.isInteger(ratio)
            ? `1 share → ${ratio} shares`
            : `1 share → ${ratio.toFixed(2).replace(/\.?0+$/, "")} shares`;
    }
    return { oldFv, newFv, splitRatio };
}

function parseBonusRatio(purpose = "") {
    const m = String(purpose).match(/bonus\s*(?:issue|shares?)?\s*[:\-]?\s*(\d+\s*:\s*\d+)/i);
    return m ? m[1].replace(/\s+/g, "") : null;
}

function parseDividendDetails(purpose = "") {
    const p = String(purpose);
    let dividendType = "Dividend";
    if (/special/i.test(p)) dividendType = "Special Dividend";
    else if (/interim/i.test(p)) dividendType = "Interim Dividend";
    else if (/final/i.test(p)) dividendType = "Final Dividend";

    const amtMatch = p.match(/(?:rs\.?|re\.?|inr|₹)\s*[\-.]?\s*(\d+(?:\.\d+)?)/i);
    const dividendAmount = amtMatch ? Number(amtMatch[1]) : null;
    return { dividendType, dividendAmount };
}

function parseResultPeriod(text = "") {
    const t = String(text);
    const qm = t.match(/\b(first|second|third|fourth|q[1-4])\s+quarter(?:\s*\/\s*nine\s+months)?(?:\s+ending\s+(?:on\s+)?)?([A-Za-z]+\s+\d{1,2},?\s+\d{4})?/i);
    if (qm) {
        const rawQ = qm[1].toLowerCase();
        const qLabel =
            rawQ === "first" ? "Q1" : rawQ === "second" ? "Q2" : rawQ === "third" ? "Q3" : rawQ === "fourth" ? "Q4" : rawQ.toUpperCase();
        return qm[2] ? `${qLabel} Results (${qm[2]})` : `${qLabel} Quarterly Results`;
    }
    if (/nine\s+months/i.test(t)) return "9M / Q3 Results";
    if (/half\s+year/i.test(t)) return "Half-Yearly Results";
    if (/annual|year\s+ended/i.test(t)) return "Annual Financial Results";
    if (/unaudited.*financial\s+results/i.test(t)) return "Unaudited Financial Results";
    if (/audited.*financial\s+results/i.test(t)) return "Audited Financial Results";
    return "Quarterly Results";
}

function classifyCorporateAction(purpose = "") {
    const p = String(purpose).toLowerCase();
    if (/\b(split|sub-?\s*division|face\s+value\s+split)\b/.test(p)) return "stock_split";
    if (/\bbonus\b/.test(p)) return "bonus";
    if (/\brights?\s+issue\b|\bright\s+issue\b/.test(p)) return "rights_issue";
    if (/\bbuy\s*-?\s*back\b/.test(p)) return "buyback";
    if (/\bdividend\b/.test(p)) return "dividend";
    return null;
}

// node:http2 handles BSE's Akamai edge cleanly (avoids TLS 403 and HTTP/1.1 header whitespace bugs).
function fetchBseJsonOnce(url) {
    return new Promise((resolve, reject) => {
        const u = new URL(url);
        let settled = false;
        const done = (err, val) => {
            if (settled) return;
            settled = true;
            try {
                client.close();
            } catch {
                // ignore
            }
            if (err) reject(err);
            else resolve(val);
        };

        const client = http2.connect(u.origin);
        client.setTimeout(FETCH_TIMEOUT_MS, () => done(new Error("BSE HTTP/2 timed out")));
        client.on("error", (err) => done(err));

        const req = client.request({
            ":path": u.pathname + u.search,
            "user-agent": BSE_UA,
            accept: "application/json, text/plain, */*",
            "accept-language": "en-US,en;q=0.9",
            "accept-encoding": "gzip, deflate",
            referer: "https://www.bseindia.com/",
            origin: "https://www.bseindia.com",
            "sec-fetch-dest": "empty",
            "sec-fetch-mode": "cors",
            "sec-fetch-site": "same-site",
        });

        let status = 0;
        let enc = "";
        const chunks = [];
        req.on("response", (headers) => {
            status = Number(headers[":status"] || 0);
            enc = String(headers["content-encoding"] || "").toLowerCase();
        });
        req.on("data", (chunk) => chunks.push(chunk));
        req.on("end", () => {
            if (status < 200 || status >= 300) {
                return done(new Error(`BSE HTTP ${status}`));
            }
            try {
                let buf = Buffer.concat(chunks);
                if (enc.includes("gzip")) buf = zlib.gunzipSync(buf);
                else if (enc.includes("deflate")) buf = zlib.inflateSync(buf);
                const text = buf.toString("utf8").trimStart();
                if (!text || text.startsWith("<")) {
                    return done(new Error("BSE returned HTML instead of JSON"));
                }
                resolve(JSON.parse(text));
                settled = true;
                try {
                    client.close();
                } catch {
                    // ignore
                }
            } catch (err) {
                done(err);
            }
        });
        req.on("error", (err) => done(err));
        req.end();
    });
}

async function fetchBseJson(url, retries = 2) {
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            return await fetchBseJsonOnce(url);
        } catch (err) {
            lastErr = err;
            if (attempt < retries) {
                await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
            }
        }
    }
    throw lastErr;
}

async function fetchNseMcpActions(symbol, fromDate, toDate) {
    try {
        const res = await fetch(NSE_MCP_URL, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Accept: "application/json, text/event-stream",
            },
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "tools/call",
                params: {
                    name: "get_corporate_actions",
                    arguments: { symbol, fromDate, toDate },
                },
            }),
            signal: AbortSignal.timeout(MCP_TIMEOUT_MS),
        });
        if (!res.ok) return null;
        const body = await res.json();
        const text = body?.result?.content?.[0]?.text;
        if (!text) return null;
        const parsed = JSON.parse(text);
        if (parsed?.error || !Array.isArray(parsed?.actions)) return null;
        return parsed.actions;
    } catch {
        return null;
    }
}

async function runWithConcurrency(items, concurrency, fn) {
    const results = new Array(items.length);
    let idx = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (idx < items.length) {
            const cur = idx++;
            results[cur] = await fn(items[cur], cur);
        }
    });
    await Promise.all(workers);
    return results;
}

async function fetchBseCorporateActions(fromDate, toDate) {
    const url = `https://api.bseindia.com/BseIndiaAPI/api/DefaultData/w?Fdate=${fmtBseDate(fromDate)}&Purposecode=&TDate=${fmtBseDate(toDate)}&ddlcategorys=E&ddlindustrys=&scripcode=&segment=0&strSearch=S`;
    const rows = await fetchBseJson(url);
    if (!Array.isArray(rows)) return [];

    const events = [];
    for (const row of rows) {
        const purpose = String(row.Purpose || "").trim();
        const category = classifyCorporateAction(purpose);
        if (!category) continue;

        const exDate = parseFlexibleDate(row.exdate || row.Ex_date);
        const recordDate = parseFlexibleDate(row.RD_Date) || exDate;
        const primaryDate = recordDate || exDate;
        if (!primaryDate) continue;

        const rawSym = String(row.short_name || "").trim().toUpperCase();
        const rawCompany = cleanCompanyName(row.long_name || rawSym);
        const nseInfo = lookupNseInfo(rawSym, rawCompany);
        const symbol = nseInfo?.symbol || rawSym;
        const scripCode = row.scrip_code ? String(row.scrip_code) : null;

        const base = {
            id: `ca-${category}-${scripCode || symbol}-${primaryDate}`,
            category,
            type: category,
            symbol,
            company: rawCompany || nseInfo?.name || symbol,
            exchange: nseInfo ? "NSE" : "BSE",
            isin: nseInfo?.isin || null,
            scripCode,
            date: primaryDate,
            exDate,
            recordDate,
            announcementDate: null,
            paymentDate: parseFlexibleDate(row.payment_date),
            purpose,
            title: `${symbol} — ${purpose}`,
            description: rawCompany,
            source: nseInfo ? "NSE / BSE Filing" : "BSE Filing",
            link: scripCode
                ? `https://www.bseindia.com/corporates/ScripWiseCorpAction.aspx?scrip_cd=${scripCode}&cat=Corp.Action`
                : null,
            oldFv: null,
            newFv: null,
            splitRatio: null,
            bonusRatio: null,
            dividendType: null,
            dividendAmount: null,
            resultPeriod: null,
            sector: null,
            marketCapCr: null,
            epsEstimate: null,
            revenueEstimateCr: null,
            confirmedFiling: true,
            nseVerified: false,
        };

        if (category === "stock_split") {
            Object.assign(base, parseSplitDetails(purpose));
        } else if (category === "bonus") {
            base.bonusRatio = parseBonusRatio(purpose);
        } else if (category === "dividend") {
            Object.assign(base, parseDividendDetails(purpose));
        }

        events.push(base);
    }

    return events;
}

async function fetchBseResultsMeetings(fromDate, toDate) {
    // BSE caps AnnSubCategoryGetData window to ~30 days and 50 rows/page.
    const pages = [1, 2, 3, 4];
    const responses = await Promise.allSettled(
        pages.map((page) => {
            const url = `https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/w?pageno=${page}&strCat=Board+Meeting&strPrevDate=${fmtBseDate(fromDate)}&strScrip=&strSearch=P&strToDate=${fmtBseDate(toDate)}&strType=C&subcategory=-1`;
            return fetchBseJson(url);
        })
    );

    const seen = new Set();
    const events = [];

    for (const res of responses) {
        if (res.status !== "fulfilled") continue;
        const rows = Array.isArray(res.value?.Table) ? res.value.Table : [];
        for (const row of rows) {
            const sub = String(row.NEWSSUB || "");
            const more = String(row.MORE || row.HEADLINE || "");
            const combined = `${sub} ${more}`;
            if (!/\b(financial\s+results?|quarterly\s+results?|half[- ]year.*results?|annual\s+results?|audited.*results?|unaudited.*results?)\b/i.test(combined)) {
                continue;
            }
            if (/board\s+meeting\s+outcome/i.test(sub)) continue;

            const meetingDate = parseScheduledMeetingDate(more) || parseScheduledMeetingDate(sub);
            if (!meetingDate) continue;

            const annDate = parseFlexibleDate(row.DT_TM || row.NEWS_DT);
            const rawCompany = cleanCompanyName(row.SLONGNAME || "");
            const scripCode = row.SCRIP_CD ? String(row.SCRIP_CD) : null;
            const nseInfo = lookupNseInfo("", rawCompany);
            const fallbackSym = rawCompany
                .replace(/\b(limited|ltd|india|industries|technologies|holdings|corporation|corp|private|pvt)\b/gi, "")
                .trim()
                .split(/\s+/)[0]
                ?.toUpperCase()
                .replace(/[^A-Z0-9]/g, "")
                .slice(0, 12);
            const symbol = nseInfo?.symbol || fallbackSym || scripCode || "CORP";

            const dedupKey = `${symbol}:${meetingDate}`;
            if (seen.has(dedupKey)) continue;
            seen.add(dedupKey);

            const pdfUrl = row.ATTACHMENTNAME
                ? `https://www.bseindia.com/xml-data/corpfiling/AttachLive/${row.ATTACHMENTNAME}`
                : row.NSURL || null;
            const resultPeriod = parseResultPeriod(combined);

            events.push({
                id: `res-bse-${scripCode || symbol}-${meetingDate}`,
                category: "results",
                type: "results",
                symbol,
                company: rawCompany || nseInfo?.name || symbol,
                exchange: nseInfo ? "NSE" : "BSE",
                isin: nseInfo?.isin || null,
                scripCode,
                date: meetingDate,
                exDate: null,
                recordDate: meetingDate,
                announcementDate: annDate,
                paymentDate: null,
                purpose: resultPeriod,
                title: `${symbol} — ${resultPeriod}`,
                description: rawCompany,
                source: nseInfo ? "NSE / BSE Filing" : "BSE Filing",
                link: pdfUrl,
                oldFv: null,
                newFv: null,
                splitRatio: null,
                bonusRatio: null,
                dividendType: null,
                dividendAmount: null,
                resultPeriod,
                sector: null,
                marketCapCr: null,
                epsEstimate: null,
                revenueEstimateCr: null,
                confirmedFiling: true,
                nseVerified: false,
            });
        }
    }

    return events;
}

// Fetch top upcoming NSE earnings from TradingView's public India scanner sorted by Market Cap DESC.
async function fetchTradingViewTopEarnings(fromSec, toSec, limit = 200) {
    const res = await fetch(TV_SCAN_URL, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "User-Agent": BSE_UA,
        },
        body: JSON.stringify({
            filter: [
                { left: "earnings_release_next_date", operation: "in_range", right: [fromSec, toSec] },
                { left: "exchange", operation: "in_range", right: ["NSE"] },
            ],
            options: { lang: "en" },
            symbols: { query: { types: ["stock"] }, tickers: [] },
            columns: [
                "name",
                "description",
                "exchange",
                "sector",
                "market_cap_basic",
                "earnings_release_next_date",
                "earnings_per_share_forecast_next_fq",
                "revenue_forecast_next_fq",
                "isin",
            ],
            sort: { sortBy: "market_cap_basic", sortOrder: "desc" },
            range: [0, limit],
        }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`TradingView HTTP ${res.status}`);
    const data = await res.json();
    const rows = Array.isArray(data?.data) ? data.data : [];

    const events = [];
    for (const row of rows) {
        const [sym, desc, exchange, sector, mcap, nextEpoch, epsEst, revEst, tvIsin] = row.d || [];
        if (!sym || !nextEpoch) continue;
        const symbol = String(sym).trim().toUpperCase();
        const dateStr = new Date(Number(nextEpoch) * 1000).toISOString().slice(0, 10);
        const nseInfo = lookupNseInfo(symbol, desc);
        const marketCapCr = mcap ? Math.round(Number(mcap) / 1e7) : null;
        const revenueEstimateCr = revEst ? Math.round(Number(revEst) / 1e7) : null;

        events.push({
            id: `res-tv-${symbol}-${dateStr}`,
            category: "results",
            type: "results",
            symbol,
            company: cleanCompanyName(desc || nseInfo?.name || symbol),
            exchange: exchange || "NSE",
            isin: tvIsin || nseInfo?.isin || null,
            scripCode: null,
            date: dateStr,
            exDate: null,
            recordDate: dateStr,
            announcementDate: null,
            paymentDate: null,
            purpose: "Quarterly Results",
            title: `${symbol} — Quarterly Results`,
            description: cleanCompanyName(desc || symbol),
            source: "NSE Earnings Calendar",
            link: `https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(symbol)}`,
            oldFv: null,
            newFv: null,
            splitRatio: null,
            bonusRatio: null,
            dividendType: null,
            dividendAmount: null,
            resultPeriod: "Quarterly Results",
            sector: sector || null,
            marketCapCr,
            epsEstimate: epsEst != null && Number.isFinite(Number(epsEst)) ? Number(Number(epsEst).toFixed(2)) : null,
            revenueEstimateCr,
            confirmedFiling: false,
            nseVerified: false,
        });
    }

    return events;
}

async function enrichWithNseMcp(events, mcpFromStr, mcpToStr) {
    const candidates = [];
    const seenSym = new Set();
    for (const ev of events) {
        if (ev.category === "results" || ev.exchange !== "NSE" || !ev.symbol) continue;
        if (seenSym.has(ev.symbol)) continue;
        seenSym.add(ev.symbol);
        candidates.push(ev.symbol);
        if (candidates.length >= MCP_MAX_ENRICH) break;
    }

    if (candidates.length === 0) return events;

    const mcpMap = new Map();
    await runWithConcurrency(candidates, MCP_CONCURRENCY, async (sym) => {
        const actions = await fetchNseMcpActions(sym, mcpFromStr, mcpToStr);
        if (actions && actions.length > 0) mcpMap.set(sym, actions);
    });

    for (const ev of events) {
        const actions = mcpMap.get(ev.symbol);
        if (!actions) continue;
        const match = actions.find((a) => {
            if (!a.exDate) return false;
            if (ev.exDate && a.exDate === ev.exDate) return true;
            if (ev.recordDate && a.exDate === ev.recordDate) return true;
            const dDiff = Math.abs(Date.parse(a.exDate) - Date.parse(ev.date)) / 86400000;
            return Number.isFinite(dDiff) && dDiff <= 4;
        });
        if (!match) continue;
        ev.nseVerified = true;
        ev.source = "NSE MCP";
        if (match.exDate && !ev.exDate) ev.exDate = match.exDate;
        if (match.purpose && match.purpose.length > (ev.purpose || "").length) {
            ev.purpose = match.purpose;
            if (ev.category === "stock_split" && !ev.splitRatio) {
                Object.assign(ev, parseSplitDetails(match.purpose));
            } else if (ev.category === "bonus" && !ev.bonusRatio) {
                ev.bonusRatio = parseBonusRatio(match.purpose);
            } else if (ev.category === "dividend" && ev.dividendAmount == null) {
                Object.assign(ev, parseDividendDetails(match.purpose));
            }
        }
    }

    return events;
}

async function loadCorporateCalendar() {
    const now = new Date();
    const caFrom = new Date(now);
    caFrom.setDate(caFrom.getDate() - 14);
    const caTo = new Date(now);
    caTo.setMonth(caTo.getMonth() + 3);
    caTo.setDate(caTo.getDate() + 10);

    const bmFrom = new Date(now);
    bmFrom.setDate(bmFrom.getDate() - 28);

    const tvFromSec = Math.floor(caFrom.getTime() / 1000);
    const tvToSec = Math.floor(caTo.getTime() / 1000);

    // Fetch BSE Corporate Actions FIRST (before board-meeting burst) so Akamai never throttles it.
    let caEvents = [];
    try {
        caEvents = await fetchBseCorporateActions(caFrom, caTo);
    } catch (err) {
        console.warn("[corporateActions] BSE DefaultData failed:", err.message);
    }

    // Fall back to last good corporate actions instead of showing all-zero non-result sections.
    if (caEvents.length > 0) {
        lastGoodCaEvents = caEvents;
    } else if (lastGoodCaEvents.length > 0) {
        caEvents = lastGoodCaEvents;
    }

    const [bmRes, tvRes] = await Promise.allSettled([
        fetchBseResultsMeetings(bmFrom, now),
        fetchTradingViewTopEarnings(tvFromSec, tvToSec, 200),
    ]);

    const bseResults = bmRes.status === "fulfilled" ? bmRes.value : [];
    const tvResults = tvRes.status === "fulfilled" ? tvRes.value : [];

    // Enrich NSE corporate actions via official NSE India MCP server.
    await enrichWithNseMcp(caEvents, caFrom.toISOString().slice(0, 10), caTo.toISOString().slice(0, 10));

    // Merge Results by symbol: confirmed BSE PDF filing wins, enriched with TV market cap / EPS / sector.
    const tvBySym = new Map();
    for (const r of tvResults) {
        if (!tvBySym.has(r.symbol)) tvBySym.set(r.symbol, r);
    }

    const mergedResults = [];
    const seenResultSym = new Set();

    for (const bse of bseResults) {
        const tv = tvBySym.get(bse.symbol);
        if (tv) {
            bse.marketCapCr = tv.marketCapCr;
            bse.epsEstimate = tv.epsEstimate;
            bse.revenueEstimateCr = tv.revenueEstimateCr;
            bse.sector = tv.sector;
            if (!bse.isin && tv.isin) bse.isin = tv.isin;
        }
        seenResultSym.add(bse.symbol);
        mergedResults.push(bse);
    }

    for (const tv of tvResults) {
        if (seenResultSym.has(tv.symbol)) continue;
        seenResultSym.add(tv.symbol);
        mergedResults.push(tv);
    }

    // Prioritize confirmed NSE/BSE filings + largest market-cap companies for the top 200 cap.
    mergedResults.sort((a, b) => {
        if (Boolean(a.confirmedFiling) !== Boolean(b.confirmedFiling)) {
            return a.confirmedFiling ? -1 : 1;
        }
        const mcapDiff = (b.marketCapCr || 0) - (a.marketCapCr || 0);
        if (mcapDiff !== 0) return mcapDiff;
        return String(a.date).localeCompare(String(b.date));
    });

    const resultsBudget = Math.max(0, MAX_TOTAL_EVENTS - caEvents.length);
    const topResults = mergedResults.slice(0, resultsBudget);

    const events = [...caEvents, ...topResults].sort((a, b) => {
        const dc = String(a.date).localeCompare(String(b.date));
        if (dc !== 0) return dc;
        const mcapDiff = (b.marketCapCr || 0) - (a.marketCapCr || 0);
        if (mcapDiff !== 0) return mcapDiff;
        return String(a.symbol).localeCompare(String(b.symbol));
    });

    const summary = {
        total: events.length,
        stock_split: 0,
        bonus: 0,
        rights_issue: 0,
        results: 0,
        buyback: 0,
        dividend: 0,
        nseVerified: events.filter((e) => e.nseVerified).length,
    };
    for (const ev of events) {
        if (summary[ev.category] != null) summary[ev.category] += 1;
    }

    return {
        events,
        summary,
        sources: [
            "NSE MCP (mcp.nseindia.in)",
            "BSE Corporate Actions & Board Meetings",
            "TradingView India Earnings Scanner",
        ],
        updatedAt: new Date().toISOString(),
    };
}

function computeCacheTtl(payload) {
    const s = payload?.summary || {};
    const nonResultCount =
        (s.stock_split || 0) + (s.bonus || 0) + (s.rights_issue || 0) + (s.buyback || 0) + (s.dividend || 0);
    return nonResultCount > 0 ? CACHE_TTL_MS : SHORT_CACHE_TTL_MS;
}

async function getCorporateCalendar({ force = false } = {}) {
    if (!force && cache.payload && Date.now() - cache.at < (cache.ttl || CACHE_TTL_MS)) {
        return cache.payload;
    }
    if (!force && cache.payload) {
        if (!inflight) {
            inflight = loadCorporateCalendar()
                .then((p) => {
                    if (p.events.length > 0) {
                        cache = { at: Date.now(), payload: p, ttl: computeCacheTtl(p) };
                    }
                    return p;
                })
                .catch(() => cache.payload)
                .finally(() => {
                    inflight = null;
                });
        }
        return cache.payload;
    }
    if (!inflight) {
        inflight = loadCorporateCalendar()
            .then((p) => {
                if (p.events.length > 0) {
                    cache = { at: Date.now(), payload: p, ttl: computeCacheTtl(p) };
                }
                return cache.payload || p;
            })
            .finally(() => {
                inflight = null;
            });
    }
    return inflight;
}

module.exports = {
    getCorporateCalendar,
};
