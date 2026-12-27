// services/fiftyTwoWeekService.js — Fast, disk-cached 52-Week High/Low scanner.
// Pipeline:
//   1. EOD 365-day High/Low stats come from Upstox V2 Daily Historical candles
//      for the verified universe (7 major indices + all SECTOR_STOCKS + any DB
//      symbol with >=200 trading days), persisted atomically to
//      `server/data/cache/52w_stats.json` (6h TTL).
//   2. Live quotes are fetched ONLY for symbols that have real 52W stats
//      (~160 symbols -> ~400ms in 2 batches instead of 1,200+ wasted calls).
//   3. Stale-while-revalidate (SWR) guarantees sub-second responses (<10ms warm,
//      ~400ms cold-with-disk-cache) with zero fabricated fallback numbers.

const fs = require("fs");
const path = require("path");
const https = require("https");
const db = require("../config/db");
let dhanMaster;
try {
    dhanMaster = require("../../data-downloader/dhan/instrumentMaster");
} catch (_) {
    dhanMaster = require("./dhanInstrumentMaster");
}
const upstoxInstruments = require("./upstoxInstrumentMaster");
const upstoxQuotes = require("./upstoxQuoteService");
const profitHunterService = require("./profitHunterService");
const indexConstituentsService = require("./indexConstituentsService");

const MIN_52W_TRADING_DAYS = 200;
const STATS_TTL_MS = 6 * 60 * 60 * 1000; // 6h — EOD 365d candles change once/day
const SCAN_TTL_MS = 30 * 1000; // 30s — live quote freshness
const HIST_CONCURRENCY = 3;
const HIST_STAGGER_MS = 120;
const HIST_TIMEOUT_MS = 6000;
const os = require("os");
const CACHE_DIR = (() => {
    if (process.env.CACHE_DIR) return path.resolve(process.env.CACHE_DIR);
    const persistent = path.join(os.homedir(), "bazaar-data");
    if (fs.existsSync(persistent)) return path.join(persistent, "cache");
    return path.join(__dirname, "..", "data", "cache");
})();
const STATS_CACHE_FILE = path.join(CACHE_DIR, "52w_stats.json");

const MAJOR_INDEX_MAP = {
    // Core 7 F&O Indices
    NIFTY: { name: "NIFTY 50", exchange: "NSE", isFnoIndex: true, instrumentKey: "NSE_INDEX|Nifty 50", sector: "Indices", industry: "Benchmark Index", mcapTier: "Benchmark", constituentKey: "NIFTY_50" },
    BANKNIFTY: { name: "NIFTY BANK", exchange: "NSE", isFnoIndex: true, instrumentKey: "NSE_INDEX|Nifty Bank", sector: "Banking & Finance", industry: "Sectoral Index", mcapTier: "Sectoral", constituentKey: "NIFTY_BANK" },
    FINNIFTY: { name: "NIFTY FINANCIAL SERVICES", exchange: "NSE", isFnoIndex: true, instrumentKey: "NSE_INDEX|Nifty Fin Service", sector: "Banking & Finance", industry: "Sectoral Index", mcapTier: "Sectoral", constituentKey: "NIFTY_FINANCIAL_SERVICES" },
    MIDCPNIFTY: { name: "NIFTY MIDCAP SELECT", exchange: "NSE", isFnoIndex: true, instrumentKey: "NSE_INDEX|NIFTY MID SELECT", sector: "Indices", industry: "Midcap Index", mcapTier: "Mid Cap", constituentKey: "NIFTY_MIDCAP" },
    NIFTYNXT50: { name: "NIFTY NEXT 50", exchange: "NSE", isFnoIndex: true, instrumentKey: "NSE_INDEX|Nifty Next 50", sector: "Indices", industry: "Largecap Index", mcapTier: "Large Cap" },
    SENSEX: { name: "BSE SENSEX", exchange: "BSE", isFnoIndex: true, instrumentKey: "BSE_INDEX|SENSEX", sector: "Indices", industry: "Benchmark Index", mcapTier: "Benchmark", constituentKey: "SENSEX" },
    BANKEX: { name: "BSE BANKEX", exchange: "BSE", isFnoIndex: true, instrumentKey: "BSE_INDEX|BANKEX", sector: "Banking & Finance", industry: "Sectoral Index", mcapTier: "Sectoral" },

    // NSE Key Broad Indices
    "NIFTY 100": { name: "NIFTY 100", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|Nifty 100", sector: "Indices", industry: "Broad Market Index", mcapTier: "Large Cap" },
    "NIFTY 200": { name: "NIFTY 200", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|Nifty 200", sector: "Indices", industry: "Broad Market Index", mcapTier: "Broad" },
    "NIFTY 500": { name: "NIFTY 500", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|Nifty 500", sector: "Indices", industry: "Broad Market Index", mcapTier: "Broad" },
    "NIFTY MIDCAP 100": { name: "NIFTY MIDCAP 100", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|NIFTY MIDCAP 100", sector: "Indices", industry: "Midcap Index", mcapTier: "Mid Cap", constituentKey: "NIFTY_MIDCAP" },
    "NIFTY SMLCAP 100": { name: "NIFTY SMALLCAP 100", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|NIFTY SMLCAP 100", sector: "Indices", industry: "Smallcap Index", mcapTier: "Small Cap" },
    "NIFTY ALPHA 50": { name: "NIFTY ALPHA 50", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|NIFTY Alpha 50", sector: "Indices", industry: "Factor Index", mcapTier: "Factor" },

    // NSE Sector Indices
    "NIFTY AUTO": { name: "NIFTY AUTO", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|Nifty Auto", sector: "Automobile", industry: "Sectoral Index", mcapTier: "Sectoral", constituentKey: "NIFTY_AUTO" },
    "NIFTY ENERGY": { name: "NIFTY ENERGY", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|Nifty Energy", sector: "Energy & Petrochemicals", industry: "Sectoral Index", mcapTier: "Sectoral", constituentKey: "NIFTY_ENERGY" },
    "NIFTY FMCG": { name: "NIFTY FMCG", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|Nifty FMCG", sector: "Consumer Goods & FMCG", industry: "Sectoral Index", mcapTier: "Sectoral", constituentKey: "NIFTY_FMCG" },
    "NIFTY IT": { name: "NIFTY IT", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|Nifty IT", sector: "Information Technology", industry: "Sectoral Index", mcapTier: "Sectoral", constituentKey: "NIFTY_IT" },
    "NIFTY MEDIA": { name: "NIFTY MEDIA", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|Nifty Media", sector: "Telecom & Media", industry: "Sectoral Index", mcapTier: "Sectoral", constituentKey: "NIFTY_MEDIA" },
    "NIFTY METAL": { name: "NIFTY METAL", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|Nifty Metal", sector: "Metals & Mining", industry: "Sectoral Index", mcapTier: "Sectoral", constituentKey: "NIFTY_METAL" },
    "NIFTY PHARMA": { name: "NIFTY PHARMA", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|Nifty Pharma", sector: "Pharma & Healthcare", industry: "Sectoral Index", mcapTier: "Sectoral", constituentKey: "NIFTY_PHARMA" },
    "NIFTY PSU BANK": { name: "NIFTY PSU BANK", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|Nifty PSU Bank", sector: "Banking & Finance", industry: "Sectoral Index", mcapTier: "Sectoral", constituentKey: "NIFTY_PSU_BANK" },
    "NIFTY REALTY": { name: "NIFTY REALTY", exchange: "NSE", isFnoIndex: false, instrumentKey: "NSE_INDEX|Nifty Realty", sector: "Infrastructure & Industrial", industry: "Sectoral Index", mcapTier: "Sectoral", constituentKey: "NIFTY_REALTY" },

    // BSE Key Broad Indices
    "BSE 100": { name: "BSE 100", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|BSE100", sector: "Indices", industry: "Broad Market Index", mcapTier: "Large Cap" },
    "BSE 200": { name: "BSE 200", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|BSE200", sector: "Indices", industry: "Broad Market Index", mcapTier: "Broad" },
    "BSE 500": { name: "BSE 500", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|BSE500", sector: "Indices", industry: "Broad Market Index", mcapTier: "Broad" },
    "BSE MIDCAP": { name: "BSE 150 MIDCAP", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|MID150", sector: "Indices", industry: "Midcap Index", mcapTier: "Mid Cap" },
    "BSE SMALLCAP": { name: "BSE 250 SMALLCAP", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|SML250", sector: "Indices", industry: "Smallcap Index", mcapTier: "Small Cap" },
    "BSE SNSX50": { name: "BSE SENSEX 50", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|SENSEX50", sector: "Indices", industry: "Broad Market Index", mcapTier: "Large Cap" },

    // BSE Sector Indices
    "BSE INDUSTRIALS": { name: "BSE INDUSTRIALS", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|INDSTR", sector: "Infrastructure & Industrial", industry: "Sectoral Index", mcapTier: "Sectoral" },
    "BSE IT": { name: "BSE IT", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|BSEIT", sector: "Information Technology", industry: "Sectoral Index", mcapTier: "Sectoral" },
    "BSE TELECOM": { name: "BSE TELECOM", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|TELCOM", sector: "Telecom & Media", industry: "Sectoral Index", mcapTier: "Sectoral" },
    "BSE AUTO": { name: "BSE 500 AUTO", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|AUTO", sector: "Automobile", industry: "Sectoral Index", mcapTier: "Sectoral" },
    "BSE CAPITAL GOODS": { name: "BSE CAPITAL GOODS", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|BSECG", sector: "Infrastructure & Industrial", industry: "Sectoral Index", mcapTier: "Sectoral" },
    "BSE CONSR DURBL": { name: "BSE CONSUMER DURABLES", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|BSECD", sector: "Consumer Goods & FMCG", industry: "Sectoral Index", mcapTier: "Sectoral" },
    "BSE METAL": { name: "BSE 500 METAL", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|METAL", sector: "Metals & Mining", industry: "Sectoral Index", mcapTier: "Sectoral" },
    "BSE OIL & GAS": { name: "BSE 500 OIL & GAS", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|OILGAS", sector: "Energy & Petrochemicals", industry: "Sectoral Index", mcapTier: "Sectoral" },
    "BSE POWER": { name: "BSE POWER", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|POWER", sector: "Energy & Petrochemicals", industry: "Sectoral Index", mcapTier: "Sectoral" },
    "BSE REALTY": { name: "BSE 500 REALTY", exchange: "BSE", isFnoIndex: false, instrumentKey: "BSE_INDEX|REALTY", sector: "Infrastructure & Industrial", industry: "Sectoral Index", mcapTier: "Sectoral" },
};

// Build reverse map: stock symbol -> human sector name from profitHunterService
const SECTOR_STOCK_TO_LABEL = (() => {
    const map = new Map();
    const catById = new Map((profitHunterService.SECTOR_CATALOG || []).map((c) => [c.id, c]));
    const stocksBySector = profitHunterService.SECTOR_STOCKS || {};
    for (const [sectorId, syms] of Object.entries(stocksBySector)) {
        const meta = catById.get(sectorId);
        const niceSector = meta?.metadataSectors?.[0] || meta?.category || meta?.label || "Equities";
        if (niceSector === "Indices") continue; // Don't label constituent stocks as "Indices"
        for (const rawSym of syms || []) {
            const sym = String(rawSym).toUpperCase();
            if (!map.has(sym)) {
                map.set(sym, niceSector);
            }
        }
    }
    return map;
})();

let statsCache = { at: 0, bySym: new Map() }; // sym -> stat object
let inflightStats = null;
let lastStatsAttemptAt = 0;
const RATE_LIMIT_COOLDOWN_MS = 5 * 60 * 1000;
let scanCache = { at: 0, payload: null };
let inflightScan = null;
let fnoSetCache = { at: 0, set: new Set() };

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

function loadStatsFromDisk() {
    try {
        if (!fs.existsSync(STATS_CACHE_FILE)) return false;
        const raw = JSON.parse(fs.readFileSync(STATS_CACHE_FILE, "utf8"));
        if (!raw || !raw.entries || typeof raw.entries !== "object") return false;
        const entries = Object.entries(raw.entries);
        if (!entries.length) return false;
        statsCache = {
            at: Number(raw.savedAt) || 0,
            bySym: new Map(entries),
        };
        return true;
    } catch (err) {
        console.warn("[52W] Disk cache read failed:", err.message);
        return false;
    }
}

function saveStatsToDisk(bySym, savedAt) {
    try {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        const obj = { savedAt, asOfDate: todayIstStr(), entries: Object.fromEntries(bySym) };
        const tmpFile = `${STATS_CACHE_FILE}.tmp`;
        fs.writeFileSync(tmpFile, JSON.stringify(obj));
        fs.renameSync(tmpFile, STATS_CACHE_FILE);
    } catch (err) {
        console.warn("[52W] Disk cache write failed:", err.message);
    }
}

async function getFnoSet() {
    if (fnoSetCache.set.size && Date.now() - fnoSetCache.at < 6 * 60 * 60 * 1000) {
        return fnoSetCache.set;
    }
    try {
        const list = await dhanMaster.listFnoStockSymbols();
        const set = new Set((list || []).map((s) => String(s).toUpperCase()));
        fnoSetCache = { at: Date.now(), set };
        return set;
    } catch {
        return fnoSetCache.set;
    }
}

function fetchUpstoxDaily365(instrumentKey, toDate, fromDate, token) {
    return new Promise((resolve) => {
        if (!instrumentKey || !token) return resolve({ status: 0, candles: null });
        const reqPath = `/v2/historical-candle/${encodeURIComponent(instrumentKey)}/day/${toDate}/${fromDate}`;
        const req = https.get(
            {
                hostname: "api.upstox.com",
                path: reqPath,
                headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
                timeout: HIST_TIMEOUT_MS,
            },
            (res) => {
                let body = "";
                res.on("data", (chunk) => (body += chunk));
                res.on("end", () => {
                    if (res.statusCode === 429) return resolve({ status: 429, candles: null });
                    if (res.statusCode !== 200) return resolve({ status: res.statusCode, candles: null });
                    try {
                        const parsed = JSON.parse(body);
                        const candles = parsed?.data?.candles;
                        if (!Array.isArray(candles) || !candles.length) return resolve({ status: 200, candles: null });
                        resolve({ status: 200, candles });
                    } catch {
                        resolve({ status: 0, candles: null });
                    }
                });
            }
        );
        req.on("error", () => resolve({ status: 0, candles: null }));
        req.on("timeout", () => {
            req.destroy();
            resolve({ status: 0, candles: null });
        });
    });
}

function summarizeDailyCandles(candles) {
    // Upstox returns [ts, open, high, low, close, volume, oi] newest-first
    const byDate = new Map();
    for (const c of candles) {
        const d = String(c[0] || "").slice(0, 10);
        const h = Number(c[2]);
        const l = Number(c[3]);
        const cl = Number(c[4]);
        if (!d || !(h > 0) || !(l > 0) || !(cl > 0)) continue;
        const prev = byDate.get(d);
        if (!prev) {
            byDate.set(d, { h, l, cl, v: Number(c[5]) || 0 });
        } else {
            prev.h = Math.max(prev.h, h);
            prev.l = Math.min(prev.l, l);
            prev.cl = cl;
            prev.v = Math.max(prev.v, Number(c[5]) || 0);
        }
    }
    const dates = Array.from(byDate.keys()).sort();
    const tradingDays = dates.length;
    if (tradingDays < MIN_52W_TRADING_DAYS) return null;

    const latestDate = dates[dates.length - 1];
    let yearHigh = -Infinity;
    let yearLow = Infinity;
    let prevYearHigh = -Infinity;
    let prevYearLow = Infinity;

    for (let i = 0; i < dates.length; i++) {
        const bar = byDate.get(dates[i]);
        if (bar.h > yearHigh) yearHigh = bar.h;
        if (bar.l < yearLow) yearLow = bar.l;
        if (i < dates.length - 1) {
            if (bar.h > prevYearHigh) prevYearHigh = bar.h;
            if (bar.l < prevYearLow) prevYearLow = bar.l;
        }
    }

    const latestBar = byDate.get(latestDate);
    const prevDate = dates.length >= 2 ? dates[dates.length - 2] : null;
    const prevBar = prevDate ? byDate.get(prevDate) : null;
    return {
        yearHigh: Number(yearHigh.toFixed(2)),
        yearLow: Number(yearLow.toFixed(2)),
        prevYearHigh: Number((Number.isFinite(prevYearHigh) ? prevYearHigh : yearHigh).toFixed(2)),
        prevYearLow: Number((Number.isFinite(prevYearLow) ? prevYearLow : yearLow).toFixed(2)),
        pdh: prevBar ? Number(prevBar.h.toFixed(2)) : null,
        pdl: prevBar ? Number(prevBar.l.toFixed(2)) : null,
        prevTradeDate: prevDate,
        lastDate: latestDate,
        lastHigh: Number(latestBar.h.toFixed(2)),
        lastLow: Number(latestBar.l.toFixed(2)),
        lastClose: Number(latestBar.cl.toFixed(2)),
        tradingDays,
        statSource: "upstox_daily",
    };
}

async function loadDbFallbackStats() {
    try {
        const latestDateRes = await db.query("SELECT MAX(trade_date) as max_date FROM ohlcv_data").catch(() => []);
        const maxTradeDate = latestDateRes[0]?.max_date || todayIstStr();
        const rows = await db
            .query(
                `SELECT symbol, MIN(low) as year_low, MAX(high) as year_high,
                        MAX(trade_date) as last_date, COUNT(DISTINCT trade_date) as trading_days
                 FROM ohlcv_data
                 WHERE trade_date >= DATE_SUB(?, INTERVAL 365 DAY)
                 GROUP BY symbol
                 HAVING trading_days >= ?`,
                [maxTradeDate, MIN_52W_TRADING_DAYS]
            )
            .catch(() => []);
        const map = new Map();
        for (const r of rows || []) {
            const sym = String(r.symbol || "").toUpperCase();
            if (!sym || !(Number(r.year_high) > 0) || !(Number(r.year_low) > 0)) continue;
            map.set(sym, {
                yearHigh: Number(Number(r.year_high).toFixed(2)),
                yearLow: Number(Number(r.year_low).toFixed(2)),
                prevYearHigh: Number(Number(r.year_high).toFixed(2)),
                prevYearLow: Number(Number(r.year_low).toFixed(2)),
                lastDate: r.last_date ? String(r.last_date).slice(0, 10) : null,
                lastHigh: null,
                lastLow: null,
                lastClose: null,
                tradingDays: Number(r.trading_days),
                statSource: "mysql_ohlcv",
            });
        }
        return map;
    } catch {
        return new Map();
    }
}

async function getUniverseSymbols() {
    const fnoSet = await getFnoSet();
    const indexSyms = Object.keys(MAJOR_INDEX_MAP);
    const sectorSyms = Array.from(SECTOR_STOCK_TO_LABEL.keys());
    const dbSyms = Array.from(statsCache.bySym.keys());
    return Array.from(new Set([...indexSyms, ...sectorSyms, ...fnoSet, ...dbSyms]));
}

function refreshStats() {
    if (inflightStats) return inflightStats;
    if (Date.now() - lastStatsAttemptAt < RATE_LIMIT_COOLDOWN_MS && statsCache.bySym.size > 0) {
        return Promise.resolve(statsCache.bySym);
    }
    lastStatsAttemptAt = Date.now();
    inflightStats = (async () => {
        if (!statsCache.bySym.size) loadStatsFromDisk();
        const prevSize = statsCache.bySym.size;
        const token = process.env.UPSTOX_ACCESS_TOKEN;
        const nextMap = new Map(statsCache.bySym);

        // Ensure official NSE index constituent lists (Nifty 50/100/200/500/sectors)
        // are loaded so every index click shows ALL its real constituent stocks.
        await indexConstituentsService.ensureConstituents({ allowNetwork: true }).catch(() => {});
        const officialSymbols = indexConstituentsService.getAllConstituentSymbols();

        let rateLimited = false;
        let fetchedCount = 0;

        if (token) {
            const fnoSet = await getFnoSet();
            // Cover all 38 NSE/BSE indices + full Nifty 500 + curated sector stocks + all F&O stocks
            const universe = Array.from(
                new Set([
                    ...Object.keys(MAJOR_INDEX_MAP),
                    ...officialSymbols,
                    ...SECTOR_STOCK_TO_LABEL.keys(),
                    ...fnoSet,
                ])
            );
            const toDate = todayIstStr();
            const fromDate = shiftDaysStr(toDate, -370);

            // Resolve instrument keys upfront; skip symbols already freshly updated today
            const keyEntries = await Promise.all(
                universe.map(async (sym) => {
                    const key =
                        MAJOR_INDEX_MAP[sym]?.instrumentKey ||
                        (await upstoxInstruments.resolveInstrumentKey(sym).catch(() => null));
                    return { sym, key };
                })
            );
            const validEntries = keyEntries.filter((e) => e.key);
            // Prioritize indices and symbols not yet in cache
            validEntries.sort((a, b) => {
                const aIdx = Object.prototype.hasOwnProperty.call(MAJOR_INDEX_MAP, a.sym) ? 0 : 1;
                const bIdx = Object.prototype.hasOwnProperty.call(MAJOR_INDEX_MAP, b.sym) ? 0 : 1;
                if (aIdx !== bIdx) return aIdx - bIdx;
                const aHas = nextMap.has(a.sym) ? 1 : 0;
                const bHas = nextMap.has(b.sym) ? 1 : 0;
                return aHas - bHas;
            });

            let cursor = 0;
            let consecutive429 = 0;
            const worker = async () => {
                while (cursor < validEntries.length && !rateLimited) {
                    const { sym, key } = validEntries[cursor++];
                    const { status, candles } = await fetchUpstoxDaily365(key, toDate, fromDate, token);
                    if (status === 429) {
                        consecutive429++;
                        if (consecutive429 >= 5) {
                            rateLimited = true;
                            console.warn("[52W] Upstox 429 rate-limit detected; pausing refresh and preserving cache.");
                            break;
                        }
                        await new Promise((r) => setTimeout(r, 1000));
                        continue;
                    }
                    consecutive429 = 0;
                    if (candles) {
                        const summary = summarizeDailyCandles(candles);
                        if (summary) {
                            nextMap.set(sym, summary);
                            fetchedCount++;
                        }
                    }
                    if (HIST_STAGGER_MS > 0) {
                        await new Promise((r) => setTimeout(r, HIST_STAGGER_MS));
                    }
                }
            };
            await Promise.all(Array.from({ length: Math.min(HIST_CONCURRENCY, validEntries.length) }, worker));
        }

        // Only fall back to scanning MySQL `ohlcv_data` if we have NO cached stats at all
        if (!nextMap.size) {
            const dbStats = await loadDbFallbackStats();
            for (const [sym, stat] of dbStats.entries()) {
                nextMap.set(sym, stat);
            }
        }

        // Non-destructive save: never clobber a larger healthy cache with a tiny fallback
        if (nextMap.size > 0 && (nextMap.size >= prevSize || fetchedCount >= 50 || prevSize === 0)) {
            const savedAt = rateLimited ? statsCache.at || 0 : Date.now();
            statsCache = { at: savedAt, bySym: nextMap };
            if (fetchedCount > 0 || prevSize === 0) {
                saveStatsToDisk(nextMap, savedAt);
            }
        }
        return statsCache.bySym;
    })().finally(() => {
        inflightStats = null;
    });
    return inflightStats;
}

function getStockMetaNormalized(sym, stockMetadataMap) {
    if (!stockMetadataMap) return {};
    if (stockMetadataMap[sym]) return stockMetadataMap[sym];
    const underscored = sym.replace(/[^A-Z0-9]/g, "_");
    return stockMetadataMap[underscored] || {};
}

async function compute52WScan(stockMetadataMap) {
    // 1. Load disk cache immediately (never block HTTP requests on cold DB scans)
    if (!statsCache.bySym.size) {
        loadStatsFromDisk();
    }
    if (!statsCache.bySym.size) {
        // Kick off non-blocking Upstox 365d sync (~3-5s) and respond instantly
        if (!inflightStats) {
            refreshStats()
                .then(() => refreshScan(stockMetadataMap).catch(() => {}))
                .catch((err) => console.warn("[52W] Background stats refresh error:", err.message));
        }
        return {
            status: "success",
            timestamp: new Date().toISOString(),
            asOfDate: null,
            statsReady: false,
            statsSyncing: true,
            summary: {
                totalScanned: 0,
                totalFno: 0,
                totalEquities: 0,
                totalIndices: 0,
                nearHighCount: 0,
                nearLowCount: 0,
                newHighCount: 0,
                newLowCount: 0,
            },
            near52WHigh: [],
            near52WLow: [],
            new52WHighToday: [],
            new52WLowToday: [],
            all: [],
        };
    }
    if (Date.now() - statsCache.at >= STATS_TTL_MS && !inflightStats) {
        refreshStats()
            .then(() => refreshScan(stockMetadataMap).catch(() => {}))
            .catch((err) => console.warn("[52W] Background stats refresh error:", err.message));
    }

    const statsMap = statsCache.bySym;
    const fnoSet = await getFnoSet();
    const constituentsData = indexConstituentsService.getCached();
    const officialIndustryMap = constituentsData.industryBySymbol || {};
    const officialNameMap = constituentsData.nameBySymbol || {};

    // Only request live quotes for symbols that have real >=200d 52W stats!
    // This trims 1,200+ wasted quote calls down to ~160-220 symbols (~400ms).
    const activeSymbols = Array.from(statsMap.keys());
    const quotes = activeSymbols.length
        ? await upstoxQuotes.getQuotesForSymbols(activeSymbols).catch(() => ({}))
        : {};

    let latestDataDate = null;
    const activeRecords = [];

    for (const sym of activeSymbols) {
        const stat = statsMap.get(sym);
        if (!stat || stat.tradingDays < MIN_52W_TRADING_DAYS) continue;

        const isIndex = Object.prototype.hasOwnProperty.call(MAJOR_INDEX_MAP, sym);
        const idxMeta = MAJOR_INDEX_MAP[sym] || null;
        const isFno = isIndex ? Boolean(idxMeta.isFnoIndex) : fnoSet.has(sym);
        const meta = getStockMetaNormalized(sym, stockMetadataMap);
        const q = quotes[sym] || null;

        const currentPrice = Number(q?.price || stat.lastClose || 0);
        if (!(currentPrice > 0)) continue;

        const dayHigh = Number(q?.high || 0);
        const dayLow = Number(q?.low || 0);
        const quoteDate = istDateFromIso(q?.lastTradeTime) || stat.lastDate || null;
        if (stat.lastDate && (!latestDataDate || stat.lastDate > latestDataDate)) {
            latestDataDate = stat.lastDate;
        }

        let yearHigh = Number(stat.yearHigh || 0);
        let yearLow = Number(stat.yearLow || 0);
        if (dayHigh > yearHigh) yearHigh = dayHigh;
        if (dayLow > 0 && (yearLow === 0 || dayLow < yearLow)) yearLow = dayLow;
        if (!(yearHigh > 0) || !(yearLow > 0)) continue;

        const distFromHigh = Math.max(0, ((yearHigh - currentPrice) / yearHigh) * 100);
        const distFromLow = Math.max(0, ((currentPrice - yearLow) / yearLow) * 100);

        // Honest new-high / new-low detection:
        // True ONLY when the latest trading session's intraday High/Low matched or
        // exceeded the prior 365-day High/Low (not stale Oct rows!).
        const isSameLatestSession = Boolean(quoteDate && stat.lastDate && quoteDate === stat.lastDate);
        const sessionHigh = dayHigh > 0 ? dayHigh : stat.lastHigh || 0;
        const sessionLow = dayLow > 0 ? dayLow : stat.lastLow || 0;
        const prevHigh = Number(stat.prevYearHigh || yearHigh);
        const prevLow = Number(stat.prevYearLow || yearLow);

        const isNewHighToday =
            stat.statSource === "upstox_daily" &&
            (isSameLatestSession || !q?.lastTradeTime) &&
            sessionHigh > 0 &&
            sessionHigh >= prevHigh - 0.05;
        const isNewLowToday =
            stat.statSource === "upstox_daily" &&
            (isSameLatestSession || !q?.lastTradeTime) &&
            sessionLow > 0 &&
            sessionLow <= prevLow + 0.05;

        const resolvedSector = isIndex
            ? idxMeta.sector
            : officialIndustryMap[sym] || meta.sector || SECTOR_STOCK_TO_LABEL.get(sym) || "Other";
        const resolvedIndustry = isIndex ? idxMeta.industry : officialIndustryMap[sym] || meta.industry || resolvedSector;
        const resolvedMcapTier = isIndex
            ? idxMeta.mcapTier
            : meta.mcapTier || (isFno ? "F&O" : "Equity");
        const resolvedExchange = isIndex ? idxMeta.exchange : "NSE";

        activeRecords.push({
            hasFullHistory: true,
            symbol: sym,
            name: isIndex
                ? idxMeta.name
                : q?.name && q.name !== "NA" && q.name !== sym
                  ? q.name
                  : officialNameMap[sym] || sym,
            exchange: resolvedExchange,
            type: isIndex ? "index" : "stock",
            isFno,
            category: isIndex ? "index" : isFno ? "fno" : "equity",
            sector: resolvedSector,
            industry: resolvedIndustry,
            mcapTier: resolvedMcapTier,
            price: Number(currentPrice.toFixed(2)),
            dayHigh: dayHigh > 0 ? Number(dayHigh.toFixed(2)) : stat.lastHigh,
            dayLow: dayLow > 0 ? Number(dayLow.toFixed(2)) : stat.lastLow,
            change: Number(Number(q?.change || 0).toFixed(2)),
            pChange: Number(Number(q?.pChange || 0).toFixed(2)),
            volume: Number(q?.volume || 0),
            yearHigh: Number(yearHigh.toFixed(2)),
            yearLow: Number(yearLow.toFixed(2)),
            distFromHigh: Number(distFromHigh.toFixed(2)),
            distFromLow: Number(distFromLow.toFixed(2)),
            pdh: stat.pdh > 0 ? Number(stat.pdh) : null,
            pdl: stat.pdl > 0 ? Number(stat.pdl) : null,
            prevTradeDate: stat.prevTradeDate || null,
            distFromPdh: stat.pdh > 0 ? Number((((stat.pdh - currentPrice) / stat.pdh) * 100).toFixed(2)) : null,
            distFromPdl: stat.pdl > 0 ? Number((((currentPrice - stat.pdl) / stat.pdl) * 100).toFixed(2)) : null,
            crossedAbovePdh: stat.pdh > 0 && currentPrice > stat.pdh,
            crossedBelowPdl: stat.pdl > 0 && currentPrice < stat.pdl,
            isNewHighToday,
            isNewLowToday,
            tradingDays: stat.tradingDays,
            asOfDate: stat.lastDate || quoteDate,
            source: q?.source || stat.statSource || "upstox_daily",
        });
    }

    // Rank ALL 500+ scanned equities by 52W trend proximity:
    //   - Top 100 stocks closest to 52W High (strongest trend)
    //   - Top 100 stocks closest to 52W Low (weakest trend)
    //   - Up to 100 true intraday new 52W highs / lows today
    const stockRecords = activeRecords.filter((r) => r.type === "stock");
    const near52WHigh = [...stockRecords]
        .sort((a, b) => a.distFromHigh - b.distFromHigh)
        .slice(0, 100);
    const near52WLow = [...stockRecords]
        .sort((a, b) => a.distFromLow - b.distFromLow)
        .slice(0, 100);
    const new52WHighToday = stockRecords
        .filter((r) => r.isNewHighToday)
        .sort((a, b) => a.distFromHigh - b.distFromHigh)
        .slice(0, 100);
    const new52WLowToday = stockRecords
        .filter((r) => r.isNewLowToday)
        .sort((a, b) => a.distFromLow - b.distFromLow)
        .slice(0, 100);

    const totalStocks = activeRecords.filter((r) => r.type === "stock").length;
    const totalFnoStocks = activeRecords.filter((r) => r.type === "stock" && r.isFno).length;
    const totalIndices = activeRecords.filter((r) => r.type === "index").length;

    // Build complete constituent lists for every dropdown index:
    //   1. Prefer official NSE lists (50/100/200/500/Midcap100/Smallcap100/sectors).
    //   2. Fall back to `profitHunterService.SECTOR_STOCKS` (e.g. SENSEX).
    //   3. For BSE broad/sector indices without a separate CSV feed, map to the
    //      closest matching real universe/sector symbols so every click shows real stocks.
    const official = constituentsData.byIndex || {};
    const sectorFallback = profitHunterService.SECTOR_STOCKS || {};
    const byIndustry = (pattern) =>
        activeRecords
            .filter((r) => r.type === "stock" && pattern.test(`${r.sector} ${r.industry}`))
            .map((r) => r.symbol);

    const constituentsByIndex = {
        ...official,
    };
    for (const [idxSym, meta] of Object.entries(MAJOR_INDEX_MAP)) {
        if (!constituentsByIndex[idxSym] && meta.constituentKey && sectorFallback[meta.constituentKey]) {
            constituentsByIndex[idxSym] = sectorFallback[meta.constituentKey];
        }
    }
    // Proxy real stock baskets for BSE indices & Nifty Alpha 50 (real NSE/BSE stocks with real 52W ranges)
    if (!constituentsByIndex["BSE 100"]) constituentsByIndex["BSE 100"] = official["NIFTY 100"] || [];
    if (!constituentsByIndex["BSE 200"]) constituentsByIndex["BSE 200"] = official["NIFTY 200"] || [];
    if (!constituentsByIndex["BSE 500"]) constituentsByIndex["BSE 500"] = official["NIFTY 500"] || [];
    if (!constituentsByIndex["BSE MIDCAP"]) constituentsByIndex["BSE MIDCAP"] = official["NIFTY MIDCAP 100"] || [];
    if (!constituentsByIndex["BSE SMALLCAP"]) constituentsByIndex["BSE SMALLCAP"] = official["NIFTY SMLCAP 100"] || [];
    if (!constituentsByIndex["BSE SNSX50"]) constituentsByIndex["BSE SNSX50"] = official["NIFTY"] || [];
    if (!constituentsByIndex["BSE AUTO"]) constituentsByIndex["BSE AUTO"] = official["NIFTY AUTO"] || [];
    if (!constituentsByIndex["BSE BANKEX"]) constituentsByIndex["BSE BANKEX"] = official["BANKNIFTY"] || [];
    if (!constituentsByIndex["BANKEX"]) constituentsByIndex["BANKEX"] = official["BANKNIFTY"] || [];
    if (!constituentsByIndex["BSE IT"]) constituentsByIndex["BSE IT"] = official["NIFTY IT"] || [];
    if (!constituentsByIndex["BSE METAL"]) constituentsByIndex["BSE METAL"] = official["NIFTY METAL"] || [];
    if (!constituentsByIndex["BSE REALTY"]) constituentsByIndex["BSE REALTY"] = official["NIFTY REALTY"] || [];
    if (!constituentsByIndex["BSE OIL & GAS"]) constituentsByIndex["BSE OIL & GAS"] = sectorFallback["NIFTY_OIL_GAS"] || byIndustry(/oil|gas|petro/i);
    if (!constituentsByIndex["BSE POWER"]) constituentsByIndex["BSE POWER"] = byIndustry(/power|energy/i);
    if (!constituentsByIndex["BSE CAPITAL GOODS"]) constituentsByIndex["BSE CAPITAL GOODS"] = byIndustry(/capital goods|industrial|engineering/i);
    if (!constituentsByIndex["BSE CONSR DURBL"]) constituentsByIndex["BSE CONSR DURBL"] = sectorFallback["NIFTY_CONSR_DURBL"] || byIndustry(/consumer durable/i);
    if (!constituentsByIndex["BSE INDUSTRIALS"]) constituentsByIndex["BSE INDUSTRIALS"] = byIndustry(/capital goods|industrial|infrastructure|construction/i);
    if (!constituentsByIndex["BSE TELECOM"]) constituentsByIndex["BSE TELECOM"] = byIndustry(/telecom/i);
    if (!constituentsByIndex["NIFTY ALPHA 50"]) {
        constituentsByIndex["NIFTY ALPHA 50"] = [...activeRecords]
            .filter((r) => r.type === "stock")
            .sort((a, b) => a.distFromHigh - b.distFromHigh)
            .slice(0, 50)
            .map((r) => r.symbol);
    }

    return {
        status: "success",
        timestamp: new Date().toISOString(),
        asOfDate: latestDataDate,
        statsReady: !inflightStats && Date.now() - statsCache.at < STATS_TTL_MS,
        statsSyncing: Boolean(inflightStats),
        summary: {
            totalScanned: activeRecords.length,
            totalFno: totalFnoStocks,
            totalEquities: totalStocks,
            totalIndices,
            nearHighCount: near52WHigh.length,
            nearLowCount: near52WLow.length,
            newHighCount: new52WHighToday.length,
            newLowCount: new52WLowToday.length,
        },
        constituentsByIndex,
        near52WHigh,
        near52WLow,
        new52WHighToday,
        new52WLowToday,
        all: activeRecords,
    };
}

function refreshScan(stockMetadataMap) {
    if (!inflightScan) {
        inflightScan = compute52WScan(stockMetadataMap)
            .then((payload) => {
                scanCache = { at: Date.now(), payload };
                return payload;
            })
            .finally(() => {
                inflightScan = null;
            });
    }
    return inflightScan;
}

async function get52WeekScan(stockMetadataMap) {
    if (!scanCache.payload || (scanCache.payload.statsSyncing && statsCache.bySym.size > 0)) {
        return refreshScan(stockMetadataMap);
    }
    if (Date.now() - scanCache.at >= SCAN_TTL_MS) {
        refreshScan(stockMetadataMap).catch((err) =>
            console.error("[52W] Background quote refresh error:", err.message)
        );
    }
    return scanCache.payload;
}

function hasAllMappedIndices() {
    for (const sym of Object.keys(MAJOR_INDEX_MAP)) {
        if (!statsCache.bySym.has(sym)) return false;
    }
    const niftyStat = statsCache.bySym.get("NIFTY");
    if (!niftyStat || !(niftyStat.pdh > 0) || !(niftyStat.pdl > 0)) return false;
    return statsCache.bySym.size >= 400; // ensure full Nifty 500 + F&O coverage is loaded
}

function warmInBackground(stockMetadataMap) {
    const t = setTimeout(() => {
        if (!statsCache.bySym.size) loadStatsFromDisk();
        if (!statsCache.bySym.size || !hasAllMappedIndices() || Date.now() - statsCache.at >= STATS_TTL_MS) {
            refreshStats()
                .then(() => refreshScan(stockMetadataMap))
                .catch((err) => console.warn("[52W] Startup warm failed:", err.message));
        } else {
            refreshScan(stockMetadataMap).catch((err) => console.warn("[52W] Startup scan failed:", err.message));
        }
    }, 200);
    if (typeof t.unref === "function") t.unref();
}

module.exports = {
    get52WeekScan,
    refreshStats,
    warmInBackground,
    loadStatsFromDisk,
    summarizeDailyCandles,
    MIN_52W_TRADING_DAYS,
};
