// services/candlestickScannerService.js
// Scans all 500 NSE Nifty 500 stocks across 22 single-, two-, and three-candle
// candlestick patterns using Upstox daily OHLC candles + live quote overlay.

const fs = require("fs");
const path = require("path");
const upstoxQuotes = require("./upstoxQuoteService");
const upstoxInstruments = require("./upstoxInstrumentMaster");
const fiftyTwoWeekService = require("./fiftyTwoWeekService");
let dhanMaster = null;
try {
    dhanMaster = require("./dhanInstrumentMaster");
} catch {
    dhanMaster = null;
}

const NIFTY500_CSV_PATH = path.join(__dirname, "..", "data", "nifty500.csv");
const DISK_CACHE_PATH = path.join(__dirname, "..", "data", "candlestick-500-cache.json");
const INTRADAY_DISK_CACHE_PATH = path.join(__dirname, "..", "data", "candlestick-1m-cache.json");
const HTF_DISK_CACHE_PATH = path.join(__dirname, "..", "data", "candlestick-htf-cache.json");
const HTF_TTL_MS = 6 * 60 * 60 * 1000; // 6h for 1W / 1M / 1Y candles
const NIFTY500_URL = "https://archives.nseindia.com/content/indices/ind_nifty500list.csv";

const DISK_HISTORY_TTL_MS = 6 * 60 * 60 * 1000; // 6h for daily history bars
const LIVE_OVERLAY_TTL_MS = 60 * 1000; // 60s live quote overlay cache
const INTRADAY_TTL_MS = 120 * 1000; // 2m intraday candle cache
const INTRADAY_COOLDOWN_MS = 5 * 60 * 1000; // 5m cooldown if Upstox sends 429
const INTRADAY_CONCURRENCY = 5;
const INTRADAY_STAGGER_MS = 60;
const NSE_BHAV_URL = (ddmmyyyy) => `https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${ddmmyyyy}.csv`;

const VALID_TF = {
    "1m": 1,
    "3m": 3,
    "5m": 5,
    "15m": 15,
    "1h": 60,
    "2h": 120,
    "3h": 180,
    "4h": 240,
    "1d": 0,
    "1w": -1,
    "1mo": -2,
    "1y": -3,
};

let cachedPayload = null;
let cachedPayloadAt = 0;
let inflightScan = null;
let cachedUniverse = null;

// Shared intraday caches (reused across 1m/3m/5m/15m and 1h/2h/3h/4h!)
let intraday1mBySymbol = new Map();
let hourly1hBySymbol = new Map();
let intradayLastSessionDate = null;
let intradayFetchedAt = 0;
let intradayRateLimitUntil = 0;
let inflightIntradayFetch = null;
let inflightHourlyFetch = null;
const cachedIntradayTfPayloads = new Map(); // tf -> { payload, at }

// Shared Higher-Timeframe (HTF) cache powered by ONE Upstox /week/ 6-year call per stock -> 1W, 1M, 1Y!
let htfWeeklyBySymbol = new Map(); // sym -> [{ trade_date, open, high, low, close, volume }]
let htfFetchedAt = 0;
let inflightHtfFetch = null;
const cachedHtfTfPayloads = new Map(); // '1w'|'1mo'|'1y' -> { payload, at }

function todayIstStr() {
    const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
}

function shiftDaysStr(ymd, delta) {
    const [y, m, d] = ymd.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + delta));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function istDateFromIso(iso) {
    if (!iso) return null;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return null;
    const ist = new Date(ms + 5.5 * 60 * 60 * 1000);
    return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
}

function parseCsvLine(line) {
    const cells = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            inQuotes = !inQuotes;
        } else if (ch === "," && !inQuotes) {
            cells.push(cur.trim());
            cur = "";
        } else {
            cur += ch;
        }
    }
    cells.push(cur.trim());
    return cells;
}

async function loadNifty500Universe() {
    if (cachedUniverse && cachedUniverse.length >= 490) return cachedUniverse;

    const needsRefresh =
        !fs.existsSync(NIFTY500_CSV_PATH) ||
        Date.now() - fs.statSync(NIFTY500_CSV_PATH).mtimeMs > 7 * 24 * 60 * 60 * 1000;

    if (needsRefresh) {
        try {
            const res = await fetch(NIFTY500_URL, {
                headers: { "User-Agent": "Mozilla/5.0", Accept: "text/csv,*/*" },
                signal: AbortSignal.timeout(10000),
            });
            if (res.ok) {
                const txt = await res.text();
                if (txt.split("\n").length >= 450) {
                    fs.mkdirSync(path.dirname(NIFTY500_CSV_PATH), { recursive: true });
                    fs.writeFileSync(NIFTY500_CSV_PATH, txt, "utf8");
                }
            }
        } catch (err) {
            console.warn("[CandlestickScanner] Nifty 500 CSV refresh failed, using local file:", err.message);
        }
    }

    if (!fs.existsSync(NIFTY500_CSV_PATH)) {
        throw new Error("Missing server/data/nifty500.csv universe file");
    }

    const eqMap = await upstoxInstruments.getEquityInstrumentKeyMap().catch(() => new Map());
    const lines = fs.readFileSync(NIFTY500_CSV_PATH, "utf8").split(/\r?\n/).filter((l) => l.trim());
    const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
    const symIdx = header.findIndex((h) => h === "symbol");
    const nameIdx = header.findIndex((h) => h.includes("company"));
    const indIdx = header.findIndex((h) => h.includes("industry"));
    const isinIdx = header.findIndex((h) => h.includes("isin"));

    const seen = new Set();
    const list = [];
    for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        const symbol = String(cols[symIdx] || "").trim().toUpperCase();
        if (!symbol || seen.has(symbol)) continue;
        seen.add(symbol);
        const isin = String(cols[isinIdx] || "").trim().toUpperCase();
        const instKey = eqMap.get(symbol) || (isin ? `NSE_EQ|${isin}` : null);
        if (!instKey) continue;
        list.push({
            symbol,
            name: cols[nameIdx] || symbol,
            sector: cols[indIdx] || "Equities",
            isin,
            instrumentKey: instKey,
        });
    }

    cachedUniverse = list.slice(0, 500);
    return cachedUniverse;
}

function ymdToDdmmyyyy(ymd) {
    const [y, m, d] = ymd.split("-");
    return `${d}${m}${y}`;
}

async function fetchNseBhavcopyDay(ymd) {
    const ddmmyyyy = ymdToDdmmyyyy(ymd);
    try {
        const res = await fetch(NSE_BHAV_URL(ddmmyyyy), {
            headers: { "User-Agent": "Mozilla/5.0", Accept: "text/csv,*/*" },
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return null;
        const txt = await res.text();
        const lines = txt.split(/\r?\n/).filter((l) => l.trim());
        if (lines.length < 50) return null;

        const header = parseCsvLine(lines[0]).map((h) => h.trim().toUpperCase());
        const iSym = header.indexOf("SYMBOL");
        const iSer = header.indexOf("SERIES");
        const iOpen = header.indexOf("OPEN_PRICE");
        const iHigh = header.indexOf("HIGH_PRICE");
        const iLow = header.indexOf("LOW_PRICE");
        const iClose = header.indexOf("CLOSE_PRICE");
        const iVol = header.indexOf("TTL_TRD_QNTY");
        if (iSym === -1 || iOpen === -1 || iHigh === -1 || iLow === -1 || iClose === -1) return null;

        const map = new Map();
        for (let i = 1; i < lines.length; i++) {
            const cols = parseCsvLine(lines[i]);
            const sym = String(cols[iSym] || "").trim().toUpperCase();
            const ser = iSer !== -1 ? String(cols[iSer] || "").trim().toUpperCase() : "EQ";
            if (!sym || (ser !== "EQ" && ser !== "BE" && map.has(sym))) continue;
            if (ser !== "EQ" && ser !== "BE" && ser !== "BZ") continue;

            const open = Number(cols[iOpen]);
            const high = Number(cols[iHigh]);
            const low = Number(cols[iLow]);
            const close = Number(cols[iClose]);
            const volume = iVol !== -1 ? Number(cols[iVol]) || 0 : 0;
            if (!(open > 0) || !(high > 0) || !(low > 0) || !(close > 0) || high < low) continue;

            // Prefer EQ series over BE/BZ if both appear
            if (!map.has(sym) || ser === "EQ") {
                map.set(sym, { trade_date: ymd, open, high, low, close, volume });
            }
        }
        return map.size >= 100 ? map : null;
    } catch {
        return null;
    }
}

async function load500DailyHistoryMap(universe, { force = false } = {}) {
    const today = todayIstStr();
    const barsBySymbol = new Map();

    if (!force && fs.existsSync(DISK_CACHE_PATH)) {
        try {
            const raw = JSON.parse(fs.readFileSync(DISK_CACHE_PATH, "utf8"));
            if (
                raw &&
                raw.asOfDate === today &&
                raw.barsBySymbol &&
                Date.now() - Number(raw.savedAt || 0) < DISK_HISTORY_TTL_MS
            ) {
                for (const [sym, bars] of Object.entries(raw.barsBySymbol)) {
                    if (Array.isArray(bars) && bars.length) {
                        barsBySymbol.set(sym, bars);
                    }
                }
                if (barsBySymbol.size >= 450) {
                    return barsBySymbol;
                }
            }
        } catch {
            // rebuild below
        }
    }

    // Build candidate non-weekend calendar dates looking back 12 days and fetch in parallel
    const candidateDates = [];
    for (let offset = 0; offset <= 12; offset++) {
        const ymd = shiftDaysStr(today, -offset);
        const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay();
        if (dow === 0 || dow === 6) continue;
        candidateDates.push(ymd);
    }

    const dayResults = await Promise.all(
        candidateDates.map(async (ymd) => ({ ymd, map: await fetchNseBhavcopyDay(ymd) }))
    );

    // Keep the most recent 5 valid trading days sorted oldest -> newest
    const validDays = dayResults
        .filter((d) => d.map && d.map.size > 0)
        .sort((a, b) => a.ymd.localeCompare(b.ymd))
        .slice(-5);

    for (const stock of universe) {
        const bars = [];
        for (const day of validDays) {
            const bar = day.map.get(stock.symbol);
            if (bar) bars.push(bar);
        }
        if (bars.length) {
            barsBySymbol.set(stock.symbol, bars);
        }
    }

    if (barsBySymbol.size >= 400) {
        try {
            fs.mkdirSync(path.dirname(DISK_CACHE_PATH), { recursive: true });
            fs.writeFileSync(
                DISK_CACHE_PATH,
                JSON.stringify({
                    asOfDate: today,
                    savedAt: Date.now(),
                    count: barsBySymbol.size,
                    barsBySymbol: Object.fromEntries(barsBySymbol),
                })
            );
        } catch (err) {
            console.warn("[CandlestickScanner] Disk cache write failed:", err.message);
        }
    }

    return barsBySymbol;
}

function measureCandle(c) {
    if (!c || !(c.high > 0) || !(c.low > 0) || !(c.open > 0) || !(c.close > 0) || c.high < c.low) return null;
    const range = c.high - c.low;
    if (!(range > 0)) return null;
    const body = Math.abs(c.close - c.open);
    const bodyPct = (body / range) * 100;
    const top = Math.max(c.open, c.close);
    const bottom = Math.min(c.open, c.close);
    const upperWick = c.high - top;
    const lowerWick = bottom - c.low;
    return {
        ...c,
        range,
        body,
        bodyPct: Number(bodyPct.toFixed(2)),
        top,
        bottom,
        upperWick,
        lowerWick,
        isBull: c.close > c.open,
        isBear: c.close < c.open,
        midpoint: (c.open + c.close) / 2,
    };
}

/**
 * Evaluate the 12 core single-, two-, and three-candle patterns on trailing bars `[c2, c1, c0]`.
 * Returns array of matched pattern objects sorted highest-conviction first.
 */
function detectCandlestickPatterns(bars) {
    if (!Array.isArray(bars) || !bars.length) return [];
    const c0 = measureCandle(bars[bars.length - 1]);
    if (!c0) return [];
    const c1 = bars.length >= 2 ? measureCandle(bars[bars.length - 2]) : null;
    const c2 = bars.length >= 3 ? measureCandle(bars[bars.length - 3]) : null;

    const matches = [];
    const add = (id, label, bias, candlesUsed, strength) => {
        matches.push({ id, label, bias, candlesUsed, strength });
    };

    // 1. Three-candle patterns (Morning Star, Evening Star)
    if (c2 && c1) {
        if (
            c2.isBear &&
            c2.body >= c2.range * 0.45 &&
            c1.body <= c2.body * 0.4 &&
            c0.isBull &&
            c0.body >= c0.range * 0.45 &&
            c0.close >= c2.midpoint
        ) {
            add("morning_star", "Morning Star", "bullish", 3, 95);
        }
        if (
            c2.isBull &&
            c2.body >= c2.range * 0.45 &&
            c1.body <= c2.body * 0.4 &&
            c0.isBear &&
            c0.body >= c0.range * 0.45 &&
            c0.close <= c2.midpoint
        ) {
            add("evening_star", "Evening Star", "bearish", 3, 95);
        }
    }

    // 2. Two-candle patterns (Bullish Engulfing, Bearish Engulfing)
    if (c1) {
        if (
            c1.isBear &&
            c0.isBull &&
            c0.body > c1.body &&
            c0.open <= c1.close * 1.002 &&
            c0.close >= c1.open * 0.998
        ) {
            add("bullish_engulfing", "Bullish Engulfing", "bullish", 2, 88);
        }
        if (
            c1.isBull &&
            c0.isBear &&
            c0.body > c1.body &&
            c0.open >= c1.close * 0.998 &&
            c0.close <= c1.open * 1.002
        ) {
            add("bearish_engulfing", "Bearish Engulfing", "bearish", 2, 88);
        }
    }

    // 3. Single-candle patterns (Doji, Dragonfly/Gravestone Doji, Hammer, Inverted Hammer, Shooting Star, Bullish/Bearish Marubozu)
    if (c0.bodyPct <= 10) {
        if (c0.upperWick <= c0.range * 0.1 && c0.lowerWick >= c0.range * 0.6) {
            add("dragonfly_doji", "Dragonfly Doji", "bullish", 1, 80);
        } else if (c0.lowerWick <= c0.range * 0.1 && c0.upperWick >= c0.range * 0.6) {
            add("gravestone_doji", "Gravestone Doji", "bearish", 1, 80);
        } else {
            add("doji", "Doji", "neutral", 1, 70);
        }
    } else if (c0.bodyPct <= 36) {
        if (c0.lowerWick >= c0.body * 2 && c0.upperWick <= c0.range * 0.15) {
            add("hammer", "Hammer", "bullish", 1, 84);
        } else if (c0.upperWick >= c0.body * 2 && c0.lowerWick <= c0.range * 0.15) {
            if (c1 && c1.isBull && c0.high >= c1.high) {
                add("shooting_star", "Shooting Star", "bearish", 1, 84);
            } else {
                add("inverted_hammer", "Inverted Hammer", "bullish", 1, 79);
            }
        }
    } else if (c0.bodyPct >= 84 && c0.upperWick <= c0.range * 0.08 && c0.lowerWick <= c0.range * 0.08) {
        if (c0.isBull) {
            add("bullish_marubozu", "Bullish Marubozu", "bullish", 1, 86);
        } else if (c0.isBear) {
            add("bearish_marubozu", "Bearish Marubozu", "bearish", 1, 86);
        }
    }

    return matches.sort((a, b) => b.strength - a.strength);
}

function normalizeTimeframe(tf) {
    const raw = String(tf || "1d").trim().toLowerCase();
    if (raw === "d" || raw === "day" || raw === "1day" || raw === "daily") return "1d";
    if (raw === "w" || raw === "week" || raw === "1week" || raw === "weekly") return "1w";
    if (raw === "mo" || raw === "month" || raw === "1month" || raw === "monthly" || raw === "1mon") return "1mo";
    if (raw === "y" || raw === "year" || raw === "1year" || raw === "yearly") return "1y";
    if (raw === "60" || raw === "60m") return "1h";
    if (raw === "120" || raw === "120m") return "2h";
    if (raw === "180" || raw === "180m") return "3h";
    if (raw === "240" || raw === "240m") return "4h";
    return Object.prototype.hasOwnProperty.call(VALID_TF, raw) ? raw : "1d";
}

async function getScanExtras(scanPayload) {
    const fnoSet = new Set();
    const indices = [];
    for (const row of scanPayload?.all || []) {
        if (!row?.symbol) continue;
        const sym = row.symbol.toUpperCase();
        if (row.type === "stock" && row.isFno) fnoSet.add(sym);
        if (row.type === "index") {
            indices.push({
                symbol: row.symbol,
                name: row.name,
                exchange: row.exchange,
                price: row.price,
                pChange: row.pChange,
                pdh: row.pdh,
                pdl: row.pdl,
                yearHigh: row.yearHigh,
                yearLow: row.yearLow,
                distFromHigh: row.distFromHigh,
                distFromLow: row.distFromLow,
                isNewHighToday: row.isNewHighToday,
                isNewLowToday: row.isNewLowToday,
                isFno: Boolean(row.isFno),
                tradingDays: row.tradingDays,
                asOfDate: row.asOfDate,
            });
        }
    }
    // Bulletproof fallback: if 52W cache hasn't warmed yet on cold start, load F&O symbols directly from Dhan master
    if (fnoSet.size < 50 && dhanMaster && typeof dhanMaster.listFnoStockSymbols === "function") {
        try {
            const list = await dhanMaster.listFnoStockSymbols();
            for (const s of list || []) {
                if (s) fnoSet.add(String(s).trim().toUpperCase());
            }
        } catch {
            // ignore fallback failure
        }
    }
    return { fnoSet, indices, constituentsByIndex: scanPayload?.constituentsByIndex || {} };
}

async function computeCandlestickScan({ forceHistory = false } = {}) {
    const universe = await loadNifty500Universe();
    const symbols = universe.map((u) => u.symbol);

    const [barsBySymbol, quotes, scanPayload] = await Promise.all([
        load500DailyHistoryMap(universe, { force: forceHistory }),
        upstoxQuotes.getQuotesForSymbols(symbols).catch(() => ({})),
        fiftyTwoWeekService.get52WeekScan({}).catch(() => null),
    ]);
    const { fnoSet, indices, constituentsByIndex } = await getScanExtras(scanPayload);

    const results = [];
    const patternCounts = {};

    for (const stock of universe) {
        const storedBars = [...(barsBySymbol.get(stock.symbol) || [])];
        const q = quotes[stock.symbol] || null;
        const quoteDate = istDateFromIso(q?.lastTradeTime);

        if (q && q.open > 0 && q.high > 0 && q.low > 0 && q.price > 0) {
            const liveBar = {
                trade_date: quoteDate || (storedBars[storedBars.length - 1]?.trade_date || todayIstStr()),
                open: Number(q.open),
                high: Number(q.high),
                low: Number(q.low),
                close: Number(q.price),
                volume: Number(q.volume || 0),
            };
            const last = storedBars[storedBars.length - 1];
            if (!last) {
                storedBars.push(liveBar);
            } else if (liveBar.trade_date > last.trade_date) {
                storedBars.push(liveBar);
            } else if (liveBar.trade_date === last.trade_date) {
                storedBars[storedBars.length - 1] = liveBar;
            }
        }

        if (!storedBars.length) continue;
        const latestBar = storedBars[storedBars.length - 1];
        const prevBar = storedBars.length >= 2 ? storedBars[storedBars.length - 2] : null;
        const measured = measureCandle(latestBar);
        const matches = detectCandlestickPatterns(storedBars);
        const primary = matches[0] || null;

        for (const m of matches) {
            patternCounts[m.id] = (patternCounts[m.id] || 0) + 1;
        }

        const price = Number(q?.price ?? latestBar.close);
        const prevClose = Number(q?.close ?? prevBar?.close ?? latestBar.open);
        const change = q?.change != null ? Number(q.change) : Number((price - prevClose).toFixed(2));
        const pChange =
            q?.pChange != null
                ? Number(q.pChange)
                : prevClose > 0
                  ? Number((((price - prevClose) / prevClose) * 100).toFixed(2))
                  : 0;

        results.push({
            symbol: stock.symbol,
            name: stock.name,
            sector: stock.sector,
            isFno: fnoSet.has(stock.symbol.toUpperCase()),
            tradeDate: latestBar.trade_date,
            open: Number(latestBar.open.toFixed(2)),
            high: Number(latestBar.high.toFixed(2)),
            low: Number(latestBar.low.toFixed(2)),
            close: Number(latestBar.close.toFixed(2)),
            bodyPct: measured ? measured.bodyPct : 0,
            price: Number(price.toFixed(2)),
            change,
            pChange,
            volume: Number(q?.volume ?? latestBar.volume ?? 0),
            pattern: primary ? primary.id : null,
            patternLabel: primary ? primary.label : null,
            bias: primary ? primary.bias : "neutral",
            candlesUsed: primary ? primary.candlesUsed : 1,
            patterns: matches,
            candles: storedBars.slice(-3).map((b) => ({
                date: b.trade_date,
                open: Number(b.open.toFixed(2)),
                high: Number(b.high.toFixed(2)),
                low: Number(b.low.toFixed(2)),
                close: Number(b.close.toFixed(2)),
            })),
        });
    }

    // Sort matched patterns highest-conviction first, then remaining 500 stocks by |pChange|
    results.sort((a, b) => {
        const sa = a.patterns[0]?.strength || 0;
        const sb = b.patterns[0]?.strength || 0;
        if (sb !== sa) return sb - sa;
        return Math.abs(b.pChange || 0) - Math.abs(a.pChange || 0);
    });

    const matchedRows = results.filter((r) => Boolean(r.pattern));
    const bullishCount = matchedRows.filter((r) => r.bias === "bullish").length;
    const bearishCount = matchedRows.filter((r) => r.bias === "bearish").length;
    const neutralCount = matchedRows.filter((r) => r.bias === "neutral").length;

    return {
        status: "success",
        timeframe: "1d",
        timestamp: new Date().toISOString(),
        latestDate: results[0]?.tradeDate || null,
        summary: {
            totalUniverse: universe.length,
            totalScanned: results.length,
            totalMatched: matchedRows.length,
            bullish: bullishCount,
            bearish: bearishCount,
            neutral: neutralCount,
        },
        patternCounts,
        indices,
        constituentsByIndex,
        results,
    };
}

// Parse Upstox candle array `[isoTs, open, high, low, close, volume, oi]` into regular-session IST bars.
// Returns BOTH latest-session `bars1m` (for 1m/3m/5m/15m) AND multi-session `bars1h` (for 1h/2h/3h/4h).
function parseRegularSessionCandles(rawCandles) {
    if (!Array.isArray(rawCandles) || !rawCandles.length) return { bars1m: [], bars1h: [] };
    const byTs = new Map();
    for (const c of rawCandles) {
        const ts = String(c?.[0] || "");
        if (ts.length < 16) continue;
        const ymd = ts.slice(0, 10);
        const hh = Number(ts.slice(11, 13));
        const mm = Number(ts.slice(14, 16));
        const mins = hh * 60 + mm;
        // Strict regular NSE session 09:15–15:29 IST (excludes 15:30+ flat closing auction ticks!)
        if (mins < 555 || mins > 929) continue;
        const open = Number(c[1]);
        const high = Number(c[2]);
        const low = Number(c[3]);
        const close = Number(c[4]);
        const volume = Number(c[5] || 0);
        if (!(open > 0) || !(high > 0) || !(low > 0) || !(close > 0) || high < low) continue;
        const key = `${ymd} ${ts.slice(11, 16)}`;
        byTs.set(key, { trade_date: key, ymd, mins, open, high, low, close, volume });
    }
    const sorted = [...byTs.values()].sort((a, b) => a.trade_date.localeCompare(b.trade_date));
    if (!sorted.length) return { bars1m: [], bars1h: [] };

    const latestYmd = sorted[sorted.length - 1].ymd;
    const sessionBars = sorted.filter((b) => b.ymd === latestYmd);
    const bars1m = sessionBars.length >= 18 ? sessionBars.slice(-120) : sorted.slice(-120);
    const bars1h = aggregateMinutes(sorted, 60).slice(-60);
    return { bars1m, bars1h };
}

function parseRegularSession1m(rawCandles) {
    return parseRegularSessionCandles(rawCandles).bars1m;
}

function aggregateMinutes(bars1m, tfMinutes) {
    if (!Array.isArray(bars1m) || !bars1m.length) return [];
    if (tfMinutes <= 1) return bars1m;
    const buckets = new Map();
    for (const b of bars1m) {
        const bucketIdx = Math.floor((b.mins - 555) / tfMinutes);
        const bucketMins = 555 + bucketIdx * tfMinutes;
        const hh = String(Math.floor(bucketMins / 60)).padStart(2, "0");
        const mm = String(bucketMins % 60).padStart(2, "0");
        const key = `${b.ymd} ${hh}:${mm}`;
        const cur = buckets.get(key);
        if (!cur) {
            buckets.set(key, {
                trade_date: key,
                ymd: b.ymd,
                mins: bucketMins,
                open: b.open,
                high: b.high,
                low: b.low,
                close: b.close,
                volume: b.volume,
            });
        } else {
            if (b.high > cur.high) cur.high = b.high;
            if (b.low < cur.low) cur.low = b.low;
            cur.close = b.close;
            cur.volume += b.volume;
        }
    }
    return [...buckets.values()].sort((a, b) => a.trade_date.localeCompare(b.trade_date));
}

function loadIntradayDiskCache() {
    if (!fs.existsSync(INTRADAY_DISK_CACHE_PATH)) return false;
    try {
        const raw = JSON.parse(fs.readFileSync(INTRADAY_DISK_CACHE_PATH, "utf8"));
        if (!raw || !raw.barsBySymbol || Object.keys(raw.barsBySymbol).length < 50) return false;
        const ageMs = Date.now() - Number(raw.savedAt || 0);
        // Load persisted disk snapshot immediately (fresh within TTL or weekend fallback)
        if (ageMs < 72 * 60 * 60 * 1000) {
            const map = new Map();
            for (const [sym, bars] of Object.entries(raw.barsBySymbol)) {
                if (Array.isArray(bars) && bars.length) map.set(sym, bars);
            }
            const hMap = new Map();
            if (raw.hourlyBarsBySymbol && typeof raw.hourlyBarsBySymbol === "object") {
                for (const [sym, bars] of Object.entries(raw.hourlyBarsBySymbol)) {
                    if (Array.isArray(bars) && bars.length) hMap.set(sym, bars);
                }
            }
            if (map.size >= 50) {
                intraday1mBySymbol = map;
                if (hMap.size > 0) hourly1hBySymbol = hMap;
                intradayLastSessionDate = raw.lastSessionDate || null;
                intradayFetchedAt = ageMs < INTRADAY_TTL_MS ? Number(raw.savedAt || 0) : 0;
                return true;
            }
        }
    } catch {
        // ignore corrupt cache
    }
    return false;
}

function saveIntradayDiskCache() {
    if (intraday1mBySymbol.size < 50 && hourly1hBySymbol.size < 50) return;
    try {
        fs.mkdirSync(path.dirname(INTRADAY_DISK_CACHE_PATH), { recursive: true });
        fs.writeFileSync(
            INTRADAY_DISK_CACHE_PATH,
            JSON.stringify({
                savedAt: Date.now(),
                lastSessionDate: intradayLastSessionDate,
                count: intraday1mBySymbol.size,
                barsBySymbol: Object.fromEntries(intraday1mBySymbol),
                hourlyBarsBySymbol: Object.fromEntries(hourly1hBySymbol),
            })
        );
    } catch (err) {
        console.warn("[CandlestickScanner] Intraday disk cache write failed:", err.message);
    }
}

async function fetchOneIntraday1m(instKey, token) {
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    const encoded = encodeURIComponent(instKey);
    // 1. Try Upstox v3 intraday first (live trading session)
    try {
        const res = await fetch(`https://api.upstox.com/v3/historical-candle/intraday/${encoded}/minutes/1`, {
            headers,
            signal: AbortSignal.timeout(6000),
        });
        if (res.status === 429) return { rateLimited: true, bars: [], bars1h: [] };
        if (res.ok) {
            const json = await res.json();
            const { bars1m, bars1h } = parseRegularSessionCandles(json?.data?.candles);
            if (bars1m.length >= 3) return { rateLimited: false, bars: bars1m, bars1h };
        }
    } catch {
        // fall through to historical fallback
    }

    // 2. Fallback to v2 historical 1minute (last 10 calendar days — gives multi-session bars for 1h-4h!)
    const today = todayIstStr();
    const fromDate = shiftDaysStr(today, -10);
    try {
        const res = await fetch(`https://api.upstox.com/v2/historical-candle/${encoded}/1minute/${today}/${fromDate}`, {
            headers,
            signal: AbortSignal.timeout(7000),
        });
        if (res.status === 429) return { rateLimited: true, bars: [], bars1h: [] };
        if (res.ok) {
            const json = await res.json();
            const { bars1m, bars1h } = parseRegularSessionCandles(json?.data?.candles);
            return { rateLimited: false, bars: bars1m, bars1h };
        }
    } catch {
        // ignore transient symbol error
    }
    return { rateLimited: false, bars: [], bars1h: [] };
}

async function fetchOneHourly30m(instKey, token) {
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    const encoded = encodeURIComponent(instKey);
    const today = todayIstStr();
    const fromDate = shiftDaysStr(today, -20);
    try {
        const res = await fetch(`https://api.upstox.com/v2/historical-candle/${encoded}/30minute/${today}/${fromDate}`, {
            headers,
            signal: AbortSignal.timeout(7000),
        });
        if (res.status === 429) return { rateLimited: true, bars1h: [] };
        if (res.ok) {
            const json = await res.json();
            const { bars1h } = parseRegularSessionCandles(json?.data?.candles);
            return { rateLimited: false, bars1h };
        }
    } catch {
        // ignore
    }
    return { rateLimited: false, bars1h: [] };
}

async function ensureHourly1hCache(stocks, { forceRefresh = false } = {}) {
    if (!hourly1hBySymbol.size) loadIntradayDiskCache();
    const hasEnough = hourly1hBySymbol.size >= 50 && [...hourly1hBySymbol.values()].some((arr) => arr.length >= 12);
    if (!forceRefresh && hasEnough) return hourly1hBySymbol;
    if (Date.now() < intradayRateLimitUntil && hourly1hBySymbol.size > 0) return hourly1hBySymbol;

    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token) return hourly1hBySymbol;

    if (!inflightHourlyFetch) {
        inflightHourlyFetch = (async () => {
            const next = new Map(hourly1hBySymbol);
            let idx = 0;
            let hit429 = false;

            async function worker() {
                while (idx < stocks.length && !hit429) {
                    const myIdx = idx++;
                    const st = stocks[myIdx];
                    if (!forceRefresh && (next.get(st.symbol)?.length || 0) >= 12) continue;
                    await new Promise((r) => setTimeout(r, INTRADAY_STAGGER_MS));
                    const { rateLimited, bars1h } = await fetchOneHourly30m(st.instrumentKey, token);
                    if (rateLimited) {
                        hit429 = true;
                        intradayRateLimitUntil = Date.now() + INTRADAY_COOLDOWN_MS;
                        console.warn("[CandlestickScanner] Upstox 429 during 1h-4h scan — entering 5m cooldown");
                        break;
                    }
                    if (bars1h.length >= 3) next.set(st.symbol, bars1h);
                }
            }

            const workers = Array.from({ length: Math.min(INTRADAY_CONCURRENCY, stocks.length) }, () => worker());
            await Promise.all(workers);

            if (next.size > 0) {
                hourly1hBySymbol = next;
                cachedIntradayTfPayloads.clear();
                saveIntradayDiskCache();
            }
            return hourly1hBySymbol;
        })().finally(() => {
            inflightHourlyFetch = null;
        });
    }
    return inflightHourlyFetch;
}

async function ensureIntraday1mCache(stocks, { forceRefresh = false } = {}) {
    if (!intraday1mBySymbol.size) loadIntradayDiskCache();

    const isFresh = intraday1mBySymbol.size >= Math.min(100, stocks.length * 0.6) && Date.now() - intradayFetchedAt < INTRADAY_TTL_MS;
    if (!forceRefresh && isFresh) return intraday1mBySymbol;
    if (Date.now() < intradayRateLimitUntil && intraday1mBySymbol.size > 0) return intraday1mBySymbol;

    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token) return intraday1mBySymbol;

    if (!inflightIntradayFetch) {
        inflightIntradayFetch = (async () => {
            const next = new Map(intraday1mBySymbol);
            let idx = 0;
            let hit429 = false;
            let latestYmd = intradayLastSessionDate || "";

            async function worker() {
                while (idx < stocks.length && !hit429) {
                    const myIdx = idx++;
                    const st = stocks[myIdx];
                    if (INTRADAY_STAGGER_MS > 0) {
                        await new Promise((r) => setTimeout(r, INTRADAY_STAGGER_MS));
                    }
                    const { rateLimited, bars, bars1h } = await fetchOneIntraday1m(st.instrumentKey, token);
                    if (rateLimited) {
                        hit429 = true;
                        intradayRateLimitUntil = Date.now() + INTRADAY_COOLDOWN_MS;
                        console.warn("[CandlestickScanner] Upstox 429 during intraday 1m scan — entering 5m cooldown");
                        break;
                    }
                    if (bars.length >= 3) {
                        next.set(st.symbol, bars);
                        const ymd = bars[bars.length - 1].ymd;
                        if (ymd > latestYmd) latestYmd = ymd;
                    }
                    if (bars1h && bars1h.length >= 3) {
                        hourly1hBySymbol.set(st.symbol, bars1h);
                    }
                }
            }

            const workers = Array.from({ length: Math.min(INTRADAY_CONCURRENCY, stocks.length) }, () => worker());
            await Promise.all(workers);

            if (next.size > 0) {
                intraday1mBySymbol = next;
                intradayLastSessionDate = latestYmd || todayIstStr();
                intradayFetchedAt = Date.now();
                cachedIntradayTfPayloads.clear();
                saveIntradayDiskCache();
            }
            return intraday1mBySymbol;
        })().finally(() => {
            inflightIntradayFetch = null;
        });
    }
    return inflightIntradayFetch;
}

async function computeIntradayCandlestickScan(timeframe, { forceRefresh = false } = {}) {
    const tfMinutes = VALID_TF[timeframe] || 5;
    const [universe, scanPayload] = await Promise.all([
        loadNifty500Universe(),
        fiftyTwoWeekService.get52WeekScan({}).catch(() => null),
    ]);
    const { fnoSet, indices, constituentsByIndex } = await getScanExtras(scanPayload);

    // Intraday fetches all F&O stocks (~218) + index constituents (capped cleanly inside Nifty 500)
    const fnoStocks = universe.filter((u) => fnoSet.has(u.symbol.toUpperCase()));
    const targetStocks = fnoStocks.length >= 50 ? fnoStocks : universe.slice(0, 210);

    const isHourly = tfMinutes >= 60;
    let sourceBarsMap;
    if (isHourly) {
        const hMap = await ensureHourly1hCache(targetStocks, { forceRefresh });
        // Fall back to existing 1m cache if hourly cache is empty for a symbol (e.g. during 429 cooldown)
        if (!hMap.size) {
            sourceBarsMap = await ensureIntraday1mCache(targetStocks, { forceRefresh: false });
        } else {
            sourceBarsMap = hMap;
        }
    } else {
        sourceBarsMap = await ensureIntraday1mCache(targetStocks, { forceRefresh });
    }
    const scanBySym = new Map();
    for (const row of scanPayload?.all || []) {
        if (row?.symbol) scanBySym.set(row.symbol.toUpperCase(), row);
    }

    const results = [];
    const patternCounts = {};

    for (const stock of targetStocks) {
        const rawBars = sourceBarsMap.get(stock.symbol) || (isHourly ? intraday1mBySymbol.get(stock.symbol) : null);
        if (!rawBars || rawBars.length < 2) continue;
        const aggBars = aggregateMinutes(rawBars, tfMinutes);
        if (!aggBars.length) continue;

        const latestBar = aggBars[aggBars.length - 1];
        const prevBar = aggBars.length >= 2 ? aggBars[aggBars.length - 2] : null;
        const measured = measureCandle(latestBar);
        const matches = detectCandlestickPatterns(aggBars);
        const primary = matches[0] || null;

        for (const m of matches) {
            patternCounts[m.id] = (patternCounts[m.id] || 0) + 1;
        }

        const scan = scanBySym.get(stock.symbol.toUpperCase()) || null;
        const price = Number(latestBar.close || scan?.price || 0);
        const prevClose = Number(prevBar?.close ?? latestBar.open);
        const change = scan?.change != null ? Number(scan.change) : Number((price - prevClose).toFixed(2));
        const pChange =
            scan?.pChange != null
                ? Number(scan.pChange)
                : prevClose > 0
                  ? Number((((price - prevClose) / prevClose) * 100).toFixed(2))
                  : 0;

        results.push({
            symbol: stock.symbol,
            name: stock.name,
            sector: stock.sector,
            isFno: fnoSet.has(stock.symbol.toUpperCase()),
            tradeDate: latestBar.trade_date,
            open: Number(latestBar.open.toFixed(2)),
            high: Number(latestBar.high.toFixed(2)),
            low: Number(latestBar.low.toFixed(2)),
            close: Number(latestBar.close.toFixed(2)),
            bodyPct: measured ? measured.bodyPct : 0,
            price: Number(price.toFixed(2)),
            change,
            pChange,
            volume: Number(latestBar.volume || 0),
            pattern: primary ? primary.id : null,
            patternLabel: primary ? primary.label : null,
            bias: primary ? primary.bias : "neutral",
            candlesUsed: primary ? primary.candlesUsed : 1,
            patterns: matches,
            candles: aggBars.slice(-3).map((b) => ({
                date: b.trade_date,
                open: Number(b.open.toFixed(2)),
                high: Number(b.high.toFixed(2)),
                low: Number(b.low.toFixed(2)),
                close: Number(b.close.toFixed(2)),
            })),
        });
    }

    results.sort((a, b) => {
        const sa = a.patterns[0]?.strength || 0;
        const sb = b.patterns[0]?.strength || 0;
        if (sb !== sa) return sb - sa;
        return Math.abs(b.pChange || 0) - Math.abs(a.pChange || 0);
    });

    const matchedRows = results.filter((r) => Boolean(r.pattern));
    return {
        status: "success",
        timeframe,
        timestamp: new Date().toISOString(),
        latestDate: results[0]?.tradeDate || intradayLastSessionDate || null,
        summary: {
            totalUniverse: targetStocks.length,
            totalScanned: results.length,
            totalMatched: matchedRows.length,
            bullish: matchedRows.filter((r) => r.bias === "bullish").length,
            bearish: matchedRows.filter((r) => r.bias === "bearish").length,
            neutral: matchedRows.filter((r) => r.bias === "neutral").length,
        },
        patternCounts,
        indices,
        constituentsByIndex,
        results,
    };
}

function loadHtfDiskCache() {
    if (!fs.existsSync(HTF_DISK_CACHE_PATH)) return false;
    try {
        const raw = JSON.parse(fs.readFileSync(HTF_DISK_CACHE_PATH, "utf8"));
        if (!raw || !raw.barsBySymbol || Object.keys(raw.barsBySymbol).length < 50) return false;
        const ageMs = Date.now() - Number(raw.savedAt || 0);
        if (ageMs < 7 * 24 * 60 * 60 * 1000) {
            const map = new Map();
            for (const [sym, bars] of Object.entries(raw.barsBySymbol)) {
                if (Array.isArray(bars) && bars.length) map.set(sym, bars);
            }
            if (map.size >= 50) {
                htfWeeklyBySymbol = map;
                htfFetchedAt = ageMs < HTF_TTL_MS ? Number(raw.savedAt || 0) : 0;
                return true;
            }
        }
    } catch {
        // ignore corrupt cache
    }
    return false;
}

function saveHtfDiskCache() {
    if (htfWeeklyBySymbol.size < 50) return;
    try {
        fs.mkdirSync(path.dirname(HTF_DISK_CACHE_PATH), { recursive: true });
        fs.writeFileSync(
            HTF_DISK_CACHE_PATH,
            JSON.stringify({
                savedAt: Date.now(),
                count: htfWeeklyBySymbol.size,
                barsBySymbol: Object.fromEntries(htfWeeklyBySymbol),
            })
        );
    } catch (err) {
        console.warn("[CandlestickScanner] HTF disk cache write failed:", err.message);
    }
}

async function fetchOneWeekly6Y(instKey, token) {
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    const encoded = encodeURIComponent(instKey);
    const today = todayIstStr();
    const fromDate = `${Number(today.slice(0, 4)) - 5}-01-01`;
    try {
        const res = await fetch(`https://api.upstox.com/v2/historical-candle/${encoded}/week/${today}/${fromDate}`, {
            headers,
            signal: AbortSignal.timeout(8000),
        });
        if (res.status === 429) return { rateLimited: true, bars: [] };
        if (res.ok) {
            const json = await res.json();
            const raw = json?.data?.candles || [];
            const bars = [];
            for (const c of raw) {
                const ymd = String(c?.[0] || "").slice(0, 10);
                if (ymd.length !== 10) continue;
                const open = Number(c[1]);
                const high = Number(c[2]);
                const low = Number(c[3]);
                const close = Number(c[4]);
                const volume = Number(c[5] || 0);
                if (!(open > 0) || !(high > 0) || !(low > 0) || !(close > 0) || high < low) continue;
                bars.push({ trade_date: ymd, open, high, low, close, volume });
            }
            bars.sort((a, b) => a.trade_date.localeCompare(b.trade_date));
            return { rateLimited: false, bars };
        }
    } catch {
        // ignore transient symbol error
    }
    return { rateLimited: false, bars: [] };
}

async function ensureHtfWeeklyCache(stocks, { forceRefresh = false } = {}) {
    if (!htfWeeklyBySymbol.size) loadHtfDiskCache();
    const isFresh = htfWeeklyBySymbol.size >= Math.min(100, stocks.length * 0.7) && Date.now() - htfFetchedAt < HTF_TTL_MS;
    if (!forceRefresh && isFresh) return htfWeeklyBySymbol;
    if (Date.now() < intradayRateLimitUntil && htfWeeklyBySymbol.size > 0) return htfWeeklyBySymbol;

    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token) return htfWeeklyBySymbol;

    if (!inflightHtfFetch) {
        inflightHtfFetch = (async () => {
            const next = new Map(htfWeeklyBySymbol);
            let idx = 0;
            let hit429 = false;

            async function worker() {
                while (idx < stocks.length && !hit429) {
                    const myIdx = idx++;
                    const st = stocks[myIdx];
                    if (!forceRefresh && (next.get(st.symbol)?.length || 0) >= 20) continue;
                    await new Promise((r) => setTimeout(r, INTRADAY_STAGGER_MS));
                    const { rateLimited, bars } = await fetchOneWeekly6Y(st.instrumentKey, token);
                    if (rateLimited) {
                        hit429 = true;
                        intradayRateLimitUntil = Date.now() + INTRADAY_COOLDOWN_MS;
                        console.warn("[CandlestickScanner] Upstox 429 during HTF weekly scan — entering 5m cooldown");
                        break;
                    }
                    if (bars.length >= 3) next.set(st.symbol, bars);
                }
            }

            const workers = Array.from({ length: Math.min(INTRADAY_CONCURRENCY, stocks.length) }, () => worker());
            await Promise.all(workers);

            if (next.size > 0) {
                htfWeeklyBySymbol = next;
                htfFetchedAt = Date.now();
                cachedHtfTfPayloads.clear();
                saveHtfDiskCache();
            }
            return htfWeeklyBySymbol;
        })().finally(() => {
            inflightHtfFetch = null;
        });
    }
    return inflightHtfFetch;
}

function aggregateByKey(bars, keyFn) {
    const map = new Map();
    for (const b of bars) {
        const key = keyFn(b.trade_date);
        const cur = map.get(key);
        if (!cur) {
            map.set(key, {
                trade_date: key,
                open: b.open,
                high: b.high,
                low: b.low,
                close: b.close,
                volume: b.volume,
            });
        } else {
            if (b.high > cur.high) cur.high = b.high;
            if (b.low < cur.low) cur.low = b.low;
            cur.close = b.close;
            cur.volume += b.volume;
        }
    }
    return [...map.values()].sort((a, b) => a.trade_date.localeCompare(b.trade_date));
}

async function computeHtfCandlestickScan(timeframe, { forceRefresh = false } = {}) {
    const [universe, scanPayload] = await Promise.all([
        loadNifty500Universe(),
        fiftyTwoWeekService.get52WeekScan({}).catch(() => null),
    ]);
    const { fnoSet, indices, constituentsByIndex } = await getScanExtras(scanPayload);

    const fnoStocks = universe.filter((u) => fnoSet.has(u.symbol.toUpperCase()));
    const targetStocks = fnoStocks.length >= 50 ? fnoStocks : universe.slice(0, 210);

    const weeklyMap = await ensureHtfWeeklyCache(targetStocks, { forceRefresh });
    const scanBySym = new Map();
    for (const row of scanPayload?.all || []) {
        if (row?.symbol) scanBySym.set(row.symbol.toUpperCase(), row);
    }

    const results = [];
    const patternCounts = {};

    for (const stock of targetStocks) {
        const weeklyBars = weeklyMap.get(stock.symbol);
        if (!weeklyBars || weeklyBars.length < 2) continue;

        let bars;
        if (timeframe === "1w") {
            bars = weeklyBars.slice(-16);
        } else if (timeframe === "1mo") {
            bars = aggregateByKey(weeklyBars, (d) => d.slice(0, 7)).slice(-18);
        } else {
            // '1y' — aggregate by calendar year
            bars = aggregateByKey(weeklyBars, (d) => d.slice(0, 4)).slice(-6);
        }
        if (!bars.length) continue;

        const latestBar = bars[bars.length - 1];
        const prevBar = bars.length >= 2 ? bars[bars.length - 2] : null;
        const measured = measureCandle(latestBar);
        const matches = detectCandlestickPatterns(bars);
        const primary = matches[0] || null;

        for (const m of matches) {
            patternCounts[m.id] = (patternCounts[m.id] || 0) + 1;
        }

        const scan = scanBySym.get(stock.symbol.toUpperCase()) || null;
        const price = Number(scan?.price || latestBar.close || 0);
        const refClose = Number(prevBar?.close ?? latestBar.open);
        const change = Number((price - refClose).toFixed(2));
        const pChange = refClose > 0 ? Number((((price - refClose) / refClose) * 100).toFixed(2)) : 0;

        results.push({
            symbol: stock.symbol,
            name: stock.name,
            sector: stock.sector,
            isFno: fnoSet.has(stock.symbol.toUpperCase()),
            tradeDate: latestBar.trade_date,
            open: Number(latestBar.open.toFixed(2)),
            high: Number(latestBar.high.toFixed(2)),
            low: Number(latestBar.low.toFixed(2)),
            close: Number(latestBar.close.toFixed(2)),
            bodyPct: measured ? measured.bodyPct : 0,
            price: Number(price.toFixed(2)),
            change,
            pChange,
            volume: Number(latestBar.volume || 0),
            pattern: primary ? primary.id : null,
            patternLabel: primary ? primary.label : null,
            bias: primary ? primary.bias : "neutral",
            candlesUsed: primary ? primary.candlesUsed : 1,
            patterns: matches,
            candles: bars.slice(-3).map((b) => ({
                date: b.trade_date,
                open: Number(b.open.toFixed(2)),
                high: Number(b.high.toFixed(2)),
                low: Number(b.low.toFixed(2)),
                close: Number(b.close.toFixed(2)),
            })),
        });
    }

    results.sort((a, b) => {
        const sa = a.patterns[0]?.strength || 0;
        const sb = b.patterns[0]?.strength || 0;
        if (sb !== sa) return sb - sa;
        return Math.abs(b.pChange || 0) - Math.abs(a.pChange || 0);
    });

    const matchedRows = results.filter((r) => Boolean(r.pattern));
    return {
        status: "success",
        timeframe,
        timestamp: new Date().toISOString(),
        latestDate: results[0]?.tradeDate || null,
        summary: {
            totalUniverse: targetStocks.length,
            totalScanned: results.length,
            totalMatched: matchedRows.length,
            bullish: matchedRows.filter((r) => r.bias === "bullish").length,
            bearish: matchedRows.filter((r) => r.bias === "bearish").length,
            neutral: matchedRows.filter((r) => r.bias === "neutral").length,
        },
        patternCounts,
        indices,
        constituentsByIndex,
        results,
    };
}

async function getCandlestickScan({ forceRefresh = false, timeframe = "1d" } = {}) {
    const tf = normalizeTimeframe(timeframe);
    if (tf === "1w" || tf === "1mo" || tf === "1y") {
        const cached = cachedHtfTfPayloads.get(tf);
        if (!forceRefresh && cached && Date.now() - cached.at < HTF_TTL_MS) {
            return cached.payload;
        }
        const payload = await computeHtfCandlestickScan(tf, { forceRefresh });
        cachedHtfTfPayloads.set(tf, { payload, at: Date.now() });
        return payload;
    }

    if (tf !== "1d") {
        const cached = cachedIntradayTfPayloads.get(tf);
        if (!forceRefresh && cached && Date.now() - cached.at < INTRADAY_TTL_MS) {
            return cached.payload;
        }
        const payload = await computeIntradayCandlestickScan(tf, { forceRefresh });
        cachedIntradayTfPayloads.set(tf, { payload, at: Date.now() });
        return payload;
    }

    if (!forceRefresh && cachedPayload && Date.now() - cachedPayloadAt < LIVE_OVERLAY_TTL_MS) {
        return cachedPayload;
    }
    if (!inflightScan) {
        inflightScan = computeCandlestickScan({ forceHistory: forceRefresh })
            .then((payload) => {
                cachedPayload = payload;
                cachedPayloadAt = Date.now();
                return payload;
            })
            .finally(() => {
                inflightScan = null;
            });
    }
    return inflightScan;
}

module.exports = {
    getCandlestickScan,
    detectCandlestickPatterns,
    loadNifty500Universe,
    load500DailyHistoryMap,
};
