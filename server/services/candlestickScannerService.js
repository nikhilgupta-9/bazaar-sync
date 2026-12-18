// services/candlestickScannerService.js
// Scans all 500 NSE Nifty 500 stocks across 22 single-, two-, and three-candle
// candlestick patterns using Upstox daily OHLC candles + live quote overlay.

const fs = require("fs");
const path = require("path");
const upstoxQuotes = require("./upstoxQuoteService");
const upstoxInstruments = require("./upstoxInstrumentMaster");

const NIFTY500_CSV_PATH = path.join(__dirname, "..", "data", "nifty500.csv");
const DISK_CACHE_PATH = path.join(__dirname, "..", "data", "candlestick-500-cache.json");
const NIFTY500_URL = "https://archives.nseindia.com/content/indices/ind_nifty500list.csv";

const DISK_HISTORY_TTL_MS = 6 * 60 * 60 * 1000; // 6h for daily history bars
const LIVE_OVERLAY_TTL_MS = 60 * 1000; // 60s live quote overlay cache
const NSE_BHAV_URL = (ddmmyyyy) => `https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${ddmmyyyy}.csv`;

let cachedPayload = null;
let cachedPayloadAt = 0;
let inflightScan = null;
let cachedUniverse = null;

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

async function computeCandlestickScan({ forceHistory = false } = {}) {
    const universe = await loadNifty500Universe();
    const symbols = universe.map((u) => u.symbol);

    const [barsBySymbol, quotes] = await Promise.all([
        load500DailyHistoryMap(universe, { force: forceHistory }),
        upstoxQuotes.getQuotesForSymbols(symbols).catch(() => ({})),
    ]);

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
        results,
    };
}

async function getCandlestickScan({ forceRefresh = false } = {}) {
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
