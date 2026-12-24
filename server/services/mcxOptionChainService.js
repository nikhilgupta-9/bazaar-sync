// services/mcxOptionChainService.js
//
// Live option chain, futures, lot sizes, Black-Scholes IV/Greeks, and
// candlestick bars for MCX commodities using Upstox's public MCX instrument
// master (MCX.csv.gz) + live /v2/market-quote/quotes & historical-candle APIs.

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const bs = require("../utils/blackScholes");

const MCX_SYMBOLS = ["GOLD", "SILVER", "COPPER", "CRUDEOIL", "CRUDEOILM", "NATURALGAS", "NATGASMINI"];
const MCX_SYMBOL_SET = new Set(MCX_SYMBOLS);

const MCX_MASTER_URL =
    process.env.UPSTOX_MCX_INSTRUMENTS_URL || "https://assets.upstox.com/market-quote/instruments/exchange/MCX.csv.gz";
const MCX_MASTER_CACHE_FILE = path.join(__dirname, "..", "data", "upstox-mcx-instruments.csv");
const MASTER_TTL_MS = 12 * 60 * 60 * 1000;
const CHAIN_CACHE_TTL_MS = 4 * 1000; // 4s micro-cache so rapid polls don't spam Upstox
const CANDLE_CACHE_TTL_MS = 10 * 1000;
const DAILY_SNAP_CACHE_TTL_MS = 10 * 60 * 1000; // 10m cache for previous-day EOD closing candles

let parsedMaster = null; // { loadedAt, bySymbol: Map }
let masterLoadPromise = null;
const chainCache = new Map(); // `${sym}|${exp}` -> { at, payload }
const chainInflight = new Map();
const oiBaseline = new Map(); // instrument_key -> { date, firstOi }
const candleCache = new Map(); // key -> { at, bars }
const dailySnapCache = new Map(); // instrument_key -> { at, latest, prev }

function isMcxSymbol(sym) {
    return MCX_SYMBOL_SET.has(String(sym || "").trim().toUpperCase());
}

function todayIstStr() {
    const d = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function istClockNow() {
    const d = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    return {
        day: d.getUTCDay(), // 0 Sun .. 6 Sat
        minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
        dateStr: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`,
    };
}

function isMcxMarketOpen() {
    const { day, minutes } = istClockNow();
    if (day === 0 || day === 6) return false;
    // MCX trades 09:00 to 23:30/23:55 IST Mon-Fri
    return minutes >= 9 * 60 && minutes <= 23 * 60 + 55;
}

function getNextMcxOpen() {
    const d = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    const cur = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()));
    if (cur.getUTCDay() >= 1 && cur.getUTCDay() <= 5 && cur.getUTCHours() < 9) {
        cur.setUTCHours(9, 0, 0, 0);
        return new Date(cur.getTime() - 5.5 * 60 * 60 * 1000).toISOString();
    }
    do {
        cur.setUTCDate(cur.getUTCDate() + 1);
    } while (cur.getUTCDay() === 0 || cur.getUTCDay() === 6);
    cur.setUTCHours(9, 0, 0, 0);
    return new Date(cur.getTime() - 5.5 * 60 * 60 * 1000).toISOString();
}

function utcMidnight(dateStr) {
    const [y, m, d] = String(dateStr).slice(0, 10).split("-").map(Number);
    return Date.UTC(y, m - 1, d);
}

function daysToExpiry(expirySql, fromDateStr) {
    if (!expirySql || !fromDateStr) return null;
    return Math.max(0, Math.round((utcMidnight(expirySql) - utcMidnight(fromDateStr)) / 86400000));
}

function yearsToMcxExpiry(expiryDate) {
    if (!expiryDate) return 1 / (365 * 24);
    const [y, m, d] = String(expiryDate).slice(0, 10).split("-").map(Number);
    // 23:30 IST = 18:00 UTC
    const expiryUtcMs = Date.UTC(y, m - 1, d, 18, 0, 0);
    const ms = expiryUtcMs - Date.now();
    return Math.max(ms / (365 * 24 * 60 * 60 * 1000), 1 / (365 * 24 * 4));
}

function parseCsvLine(line) {
    return line.split(",").map((cell) => cell.trim().replace(/^"(.*)"$/, "$1"));
}

async function ensureMcxCsvFile(force = false) {
    if (!force && fs.existsSync(MCX_MASTER_CACHE_FILE)) {
        const age = Date.now() - fs.statSync(MCX_MASTER_CACHE_FILE).mtimeMs;
        if (age < MASTER_TTL_MS && fs.statSync(MCX_MASTER_CACHE_FILE).size > 10000) {
            return MCX_MASTER_CACHE_FILE;
        }
    }

    const res = await fetch(MCX_MASTER_URL, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) {
        if (fs.existsSync(MCX_MASTER_CACHE_FILE)) return MCX_MASTER_CACHE_FILE;
        throw new Error(`Upstox MCX master download failed: HTTP ${res.status}`);
    }
    const rawBuf = Buffer.from(await res.arrayBuffer());
    const csvBuf = rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b ? zlib.gunzipSync(rawBuf) : rawBuf;

    const dir = path.dirname(MCX_MASTER_CACHE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(MCX_MASTER_CACHE_FILE, csvBuf);
    return MCX_MASTER_CACHE_FILE;
}

function buildMasterIndex(csvText) {
    const lines = csvText.split(/\r?\n/);
    if (lines.length < 2) return new Map();

    const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
    const idxKey = header.indexOf("instrument_key");
    const idxSym = header.indexOf("tradingsymbol");
    const idxLtp = header.indexOf("last_price");
    const idxExp = header.indexOf("expiry");
    const idxStrike = header.indexOf("strike");
    const idxTick = header.indexOf("tick_size");
    const idxLot = header.indexOf("lot_size");
    const idxType = header.indexOf("instrument_type");
    const idxOptType = header.indexOf("option_type");

    // Longest names first only for reference; anchored prefix handles CRUDEOIL vs CRUDEOILM cleanly
    const symRegex = new RegExp(`^(${MCX_SYMBOLS.join("|")})(\\d{2}[A-Z]{3})(.*)$`);
    const bySymbol = new Map();
    for (const sym of MCX_SYMBOLS) {
        bySymbol.set(sym, {
            symbol: sym,
            futures: [],
            optionsByExpiry: new Map(),
            expiries: [],
            lotSize: null,
        });
    }

    for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (!line || !line.startsWith("\"MCX_FO|")) continue;
        const cols = parseCsvLine(line);
        const tradingsymbol = (cols[idxSym] || "").toUpperCase();
        const m = symRegex.exec(tradingsymbol);
        if (!m) continue;

        const sym = m[1];
        const contractToken = m[2]; // e.g. "27JAN"
        const instType = (cols[idxType] || "").toUpperCase();
        const instrumentKey = cols[idxKey];
        const expiry = String(cols[idxExp] || "").slice(0, 10);
        const lastPrice = Number(cols[idxLtp]) || 0;
        const lotSize = Number(cols[idxLot]) || null;
        const tickSize = Number(cols[idxTick]) || 1;
        const entry = bySymbol.get(sym);
        if (!entry || !expiry) continue;

        if (!entry.lotSize && lotSize) entry.lotSize = lotSize;

        if (instType === "FUTCOM") {
            entry.futures.push({
                instrumentKey,
                tradingsymbol,
                contractToken,
                expiry,
                lastPrice,
                lotSize,
                tickSize,
            });
        } else if (instType === "OPTFUT") {
            const strike = Number(cols[idxStrike]);
            const optType = (cols[idxOptType] || "").toUpperCase();
            if (!Number.isFinite(strike) || (optType !== "CE" && optType !== "PE")) continue;
            let expBucket = entry.optionsByExpiry.get(expiry);
            if (!expBucket) {
                expBucket = {
                    expiry,
                    contractToken,
                    lotSize,
                    strikes: new Map(),
                };
                entry.optionsByExpiry.set(expiry, expBucket);
            }
            let row = expBucket.strikes.get(strike);
            if (!row) {
                row = { strike, ce: null, pe: null };
                expBucket.strikes.set(strike, row);
            }
            const contractObj = {
                instrumentKey,
                tradingsymbol,
                contractToken,
                expiry,
                strike,
                right: optType,
                lastPrice,
                lotSize,
                tickSize,
            };
            if (optType === "CE") row.ce = contractObj;
            else row.pe = contractObj;
        }
    }

    const today = todayIstStr();
    for (const entry of bySymbol.values()) {
        entry.futures.sort((a, b) => a.expiry.localeCompare(b.expiry));
        const allExps = [...entry.optionsByExpiry.keys()].sort();
        const activeExps = allExps.filter((e) => e >= today);
        entry.expiries = activeExps.length ? activeExps : allExps;
    }

    return bySymbol;
}

async function getMaster(force = false) {
    if (!force && parsedMaster && Date.now() - parsedMaster.loadedAt < MASTER_TTL_MS) {
        return parsedMaster.bySymbol;
    }
    if (masterLoadPromise && !force) return masterLoadPromise;

    masterLoadPromise = (async () => {
        try {
            const file = await ensureMcxCsvFile(force);
            const csvText = fs.readFileSync(file, "utf8");
            const bySymbol = buildMasterIndex(csvText);
            parsedMaster = { loadedAt: Date.now(), bySymbol };
            return bySymbol;
        } finally {
            masterLoadPromise = null;
        }
    })();
    return masterLoadPromise;
}

async function fetchUpstoxQuotes(instrumentKeys) {
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token) throw new Error("UPSTOX_ACCESS_TOKEN is not configured");
    const uniqueKeys = [...new Set(instrumentKeys.filter(Boolean))];
    if (!uniqueKeys.length) return new Map();

    const quoteMap = new Map();
    const BATCH_SIZE = 200;

    for (let i = 0; i < uniqueKeys.length; i += BATCH_SIZE) {
        const chunk = uniqueKeys.slice(i, i + BATCH_SIZE);
        const url = `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(chunk.join(","))}`;
        const res = await fetch(url, {
            headers: {
                Accept: "application/json",
                Authorization: `Bearer ${token}`,
            },
            signal: AbortSignal.timeout(10000),
        });
        const text = await res.text();
        if (!res.ok) {
            throw new Error(`Upstox quotes HTTP ${res.status}: ${text.slice(0, 200)}`);
        }
        const json = JSON.parse(text);
        if (json?.status !== "success" || !json.data) continue;

        for (const [respKey, val] of Object.entries(json.data)) {
            if (!val) continue;
            quoteMap.set(respKey, val);
            if (val.instrument_token) quoteMap.set(val.instrument_token, val);
        }
    }

    return quoteMap;
}

function pctChange(current, previous) {
    if (current == null || previous == null || !previous) return null;
    return Number((((current - previous) / previous) * 100).toFixed(1));
}

// Matches BuildupBadge.jsx & optionChainService.js short codes: L | SC | S | LU
function classifyBuildup(priceChangePct, oiChangePct) {
    if (priceChangePct == null || oiChangePct == null) return null;
    if (priceChangePct >= 0) return oiChangePct >= 0 ? "L" : "SC";
    return oiChangePct >= 0 ? "S" : "LU";
}

async function fetchContractDailySnapshot(instrumentKey, today) {
    const cached = dailySnapCache.get(instrumentKey);
    if (cached && Date.now() - cached.at < DAILY_SNAP_CACHE_TTL_MS) {
        return cached;
    }
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token || !instrumentKey) return { at: Date.now(), latest: null, prev: null };
    const fromDt = new Date(Date.now() - 25 * 86400000).toISOString().slice(0, 10);
    const url = `https://api.upstox.com/v2/historical-candle/${encodeURIComponent(instrumentKey)}/day/${today}/${fromDt}`;
    try {
        const res = await fetch(url, {
            headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
            const miss = { at: Date.now(), latest: null, prev: null };
            dailySnapCache.set(instrumentKey, miss);
            return miss;
        }
        const json = await res.json();
        const candles = Array.isArray(json?.data?.candles) ? json.data.candles : [];
        // Upstox returns newest-first: [tsIso, open, high, low, close, volume, oi]
        const parse = (c) =>
            c && c.length >= 5
                ? {
                      date: String(c[0]).slice(0, 10),
                      close: c[4] != null ? Number(c[4]) : null,
                      volume: c[5] != null ? Number(c[5]) : null,
                      oi: c[6] != null ? Number(c[6]) : null,
                  }
                : null;
        const latest = parse(candles[0]);
        const prev = parse(candles[1]);
        const out = { at: Date.now(), latest, prev };
        dailySnapCache.set(instrumentKey, out);
        return out;
    } catch {
        const miss = { at: Date.now(), latest: null, prev: null };
        dailySnapCache.set(instrumentKey, miss);
        return miss;
    }
}

async function fetchDailySnapshotsBatched(keys, today, concurrency = 14) {
    const out = new Map();
    const unique = [...new Set(keys.filter(Boolean))];
    for (let i = 0; i < unique.length; i += concurrency) {
        const chunk = unique.slice(i, i + concurrency);
        const results = await Promise.all(chunk.map((k) => fetchContractDailySnapshot(k, today)));
        chunk.forEach((k, idx) => out.set(k, results[idx]));
    }
    return out;
}

function computeAtmStrike(strikes, spot) {
    if (!strikes.length || spot == null) return null;
    return strikes.reduce((best, s) => (Math.abs(s - spot) < Math.abs(best - spot) ? s : best), strikes[0]);
}

function computeMaxPain(strikesData) {
    if (!strikesData.length) return null;
    let minPain = Infinity;
    let maxPainStrike = strikesData[0].strike;
    for (const candidate of strikesData) {
        let pain = 0;
        for (const s of strikesData) {
            if (candidate.strike > s.strike) pain += (candidate.strike - s.strike) * (s.ceOi || 0);
            if (candidate.strike < s.strike) pain += (s.strike - candidate.strike) * (s.peOi || 0);
        }
        if (pain < minPain) {
            minPain = pain;
            maxPainStrike = candidate.strike;
        }
    }
    return maxPainStrike;
}

function computePcr(rows) {
    let ce = 0;
    let pe = 0;
    for (const r of rows) {
        ce += r.ceOi || 0;
        pe += r.peOi || 0;
    }
    return ce > 0 ? Number((pe / ce).toFixed(2)) : null;
}

function trackOiChange(instrumentKey, currentOi) {
    if (currentOi == null || !Number.isFinite(currentOi)) return { oiChange: null, oiChangePercent: null };
    const today = todayIstStr();
    const cur = oiBaseline.get(instrumentKey);
    if (!cur || cur.date !== today) {
        oiBaseline.set(instrumentKey, { date: today, firstOi: currentOi });
        return { oiChange: 0, oiChangePercent: 0 };
    }
    const diff = currentOi - cur.firstOi;
    const pct = cur.firstOi > 0 ? Number(((diff / cur.firstOi) * 100).toFixed(1)) : 0;
    return { oiChange: diff, oiChangePercent: pct };
}

function parseQuoteSide(contract, quote, dailySnap = null, today = todayIstStr()) {
    if (!contract) {
        return {
            ltp: null,
            ts: null,
            changePercent: null,
            oi: null,
            oiChange: null,
            oiChangePercent: null,
            volume: null,
            buyQty: null,
            sellQty: null,
            iv: null,
            ivChangePercent: null,
            delta: null,
            gamma: null,
            theta: null,
            vega: null,
            buildup: null,
            isClosingFallback: false,
            closingDate: null,
        };
    }

    const q = quote;
    const liveLtp = q && Number(q.last_price) > 0 ? Number(q.last_price) : null;
    const ohlcClose = q?.ohlc?.close && Number(q.ohlc.close) > 0 ? Number(q.ohlc.close) : null;
    const csvLtp = contract.lastPrice > 0 ? Number(contract.lastPrice) : null;
    const latestDay = dailySnap?.latest || null;
    const prevDay = dailySnap?.prev || null;
    // Reference previous trading session: if the latest candle IS today (or we're showing
    // the latest completed session on weekend/closed hours), compare against prevDay;
    // if live trading day is newer than latestDay.date, compare against latestDay.
    const quoteDay = q?.last_trade_time
        ? new Date(Number(q.last_trade_time) + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
        : null;
    const compareDay =
        latestDay && quoteDay && quoteDay > latestDay.date
            ? latestDay
            : prevDay || latestDay;

    // Best real price: live trade price -> last closing candle -> quote close -> instrument master last settlement
    const ltp = liveLtp ?? latestDay?.close ?? ohlcClose ?? csvLtp;

    let changePercent = null;
    if (liveLtp != null && q.net_change != null && Number(q.net_change) !== 0) {
        const prev = liveLtp - Number(q.net_change);
        if (prev > 0) changePercent = Number(((Number(q.net_change) / prev) * 100).toFixed(1));
    }
    if (changePercent == null && ltp != null && compareDay?.close > 0) {
        changePercent = pctChange(ltp, compareDay.close);
    }

    let oi = q?.oi != null && Number(q.oi) > 0 ? Number(q.oi) : null;
    let volume = q?.volume != null && Number(q.volume) > 0 ? Number(q.volume) : null;
    let isClosingFallback = false;

    // Never leave OI or Volume blank if the previous closing candle has real data
    if (oi == null && latestDay?.oi != null) {
        oi = latestDay.oi;
        isClosingFallback = true;
    } else if (oi == null && q?.oi != null) {
        oi = Number(q.oi);
    }
    if (volume == null && latestDay?.volume != null) {
        volume = latestDay.volume;
        isClosingFallback = true;
    } else if (volume == null && q?.volume != null) {
        volume = Number(q.volume);
    }

    const buyQty = q?.total_buy_quantity != null ? Number(q.total_buy_quantity) : null;
    const sellQty = q?.total_sell_quantity != null ? Number(q.total_sell_quantity) : null;
    const ts = q?.last_trade_time ? Number(q.last_trade_time) : null;

    // Prefer REAL previous-day closing OI delta from Upstox daily candles;
    // fall back to intraday in-memory tracker only when no daily candle exists.
    let oiChange = null;
    let oiChangePercent = null;
    if (oi != null && compareDay?.oi != null && compareDay.oi > 0 && compareDay !== latestDay || (oi != null && compareDay === latestDay && quoteDay && latestDay && quoteDay > latestDay.date && compareDay.oi > 0)) {
        oiChange = oi - compareDay.oi;
        oiChangePercent = Number(((oiChange / compareDay.oi) * 100).toFixed(1));
    } else if (oi != null && latestDay?.oi != null && prevDay?.oi != null && prevDay.oi > 0) {
        oiChange = oi - prevDay.oi;
        oiChangePercent = Number(((oiChange / prevDay.oi) * 100).toFixed(1));
    } else {
        const tracked = trackOiChange(contract.instrumentKey, oi);
        oiChange = tracked.oiChange;
        oiChangePercent = tracked.oiChangePercent;
    }

    const closingDate = latestDay?.date || (quoteDay && quoteDay < today ? quoteDay : null);

    return {
        ltp: ltp != null ? Number(ltp.toFixed(2)) : null,
        ts,
        changePercent,
        oi,
        oiChange,
        oiChangePercent,
        volume,
        buyQty,
        sellQty,
        iv: null,
        ivChangePercent: null,
        delta: null,
        gamma: null,
        theta: null,
        vega: null,
        buildup: classifyBuildup(changePercent, oiChangePercent),
        isClosingFallback,
        closingDate,
    };
}

function enrichBlackScholes(side, { spotPrice, strike, tYears, right }) {
    if (!side || side.ltp == null || side.ltp <= 0 || !spotPrice || spotPrice <= 0) return;
    // Futures underlying: Black-76 uses r=0 (futures already embed carry)
    const sigma = bs.impliedVolatility({
        marketPrice: side.ltp,
        spot: spotPrice,
        strike,
        t: tYears,
        right,
        r: 0,
    });
    if (sigma && Number.isFinite(sigma)) {
        side.iv = Number((sigma * 100).toFixed(2));
        const g = bs.greeks({
            spot: spotPrice,
            strike,
            t: tYears,
            vol: sigma,
            right,
            r: 0,
        });
        if (g) {
            side.delta = Number(g.delta.toFixed(3));
            side.gamma = Number(g.gamma.toFixed(6));
            side.theta = Number(g.theta.toFixed(3));
            side.vega = Number(g.vega.toFixed(3));
        }
    }
}

async function getMcxOptionChain(symbol, requestedExpiry, forceLive = false) {
    const sym = String(symbol || "").trim().toUpperCase();
    const cacheKey = `${sym}|${requestedExpiry || ""}`;

    if (!forceLive) {
        const cached = chainCache.get(cacheKey);
        if (cached && Date.now() - cached.at < CHAIN_CACHE_TTL_MS) {
            return cached.payload;
        }
    }

    if (chainInflight.has(cacheKey)) {
        return chainInflight.get(cacheKey);
    }

    const promise = (async () => {
        const master = await getMaster();
        const meta = master.get(sym);
        if (!meta) {
            const err = new Error(`MCX instrument master unavailable for ${sym}`);
            err.status = 404;
            throw err;
        }

        const today = todayIstStr();
        const expiries = meta.expiries;
        const selectedExpiry =
            requestedExpiry && meta.optionsByExpiry.has(requestedExpiry)
                ? requestedExpiry
                : expiries[0] || [...meta.optionsByExpiry.keys()].sort()[0];

        if (!selectedExpiry || !meta.optionsByExpiry.has(selectedExpiry)) {
            const err = new Error(`No option contracts listed for ${sym}`);
            err.status = 404;
            throw err;
        }

        const activeFutures = meta.futures.filter((f) => f.expiry >= today);
        const futListMeta = (activeFutures.length ? activeFutures : meta.futures).slice(0, 6);

        const expBucket = meta.optionsByExpiry.get(selectedExpiry);
        const optToken = expBucket.contractToken;
        const matchedFutureMeta =
            futListMeta.find((f) => f.contractToken === optToken) ||
            futListMeta.find((f) => f.expiry >= selectedExpiry) ||
            futListMeta[0] ||
            null;

        // Step 1: Fetch all active futures live quotes (<= 6 keys) to pinpoint live future price & ATM
        const futKeys = futListMeta.map((f) => f.instrumentKey);
        const futQuotes = await fetchUpstoxQuotes(futKeys).catch(() => new Map());

        const futures = futListMeta.map((f) => {
            const q = futQuotes.get(f.instrumentKey);
            const liveLtp = q && Number(q.last_price) > 0 ? Number(q.last_price) : null;
            const ohlcClose = q?.ohlc?.close && Number(q.ohlc.close) > 0 ? Number(q.ohlc.close) : null;
            const price = liveLtp ?? ohlcClose ?? (f.lastPrice > 0 ? Number(f.lastPrice) : null);
            const oi = q?.oi != null ? Number(q.oi) : null;
            return {
                expiry: f.expiry,
                tradingsymbol: f.tradingsymbol,
                price: price != null ? Number(price.toFixed(2)) : null,
                oi,
                lastDate: today,
            };
        });

        const matchedFutOut =
            (matchedFutureMeta && futures.find((f) => f.expiry === matchedFutureMeta.expiry)) || futures[0] || null;
        const matchedFutQuote = matchedFutureMeta ? futQuotes.get(matchedFutureMeta.instrumentKey) : null;

        const futurePrice = matchedFutOut?.price ?? null;
        const futureExpiry = matchedFutOut?.expiry ?? selectedExpiry;
        const spotPrice = futurePrice;

        let spotPrevClose = null;
        let spotChange = null;
        let spotChangePercent = null;
        if (matchedFutQuote && futurePrice != null && matchedFutQuote.net_change != null && Number(matchedFutQuote.last_price) > 0) {
            spotChange = Number(Number(matchedFutQuote.net_change).toFixed(2));
            spotPrevClose = Number((futurePrice - spotChange).toFixed(2));
            if (spotPrevClose > 0) {
                spotChangePercent = Number(((spotChange / spotPrevClose) * 100).toFixed(2));
            }
        }

        // Step 2: Select ±25 strikes centered around live future price so one batch covers all active strikes cleanly
        const allStrikes = [...expBucket.strikes.keys()].sort((a, b) => a - b);
        let selectedStrikes = allStrikes;
        if (allStrikes.length > 52 && spotPrice != null) {
            let nearestIdx = 0;
            let bestDiff = Infinity;
            for (let i = 0; i < allStrikes.length; i++) {
                const diff = Math.abs(allStrikes[i] - spotPrice);
                if (diff < bestDiff) {
                    bestDiff = diff;
                    nearestIdx = i;
                }
            }
            const start = Math.max(0, nearestIdx - 25);
            const end = Math.min(allStrikes.length, nearestIdx + 26);
            selectedStrikes = allStrikes.slice(start, end);
        }

        const optKeys = [];
        for (const s of selectedStrikes) {
            const pair = expBucket.strikes.get(s);
            if (pair?.ce?.instrumentKey) optKeys.push(pair.ce.instrumentKey);
            if (pair?.pe?.instrumentKey) optKeys.push(pair.pe.instrumentKey);
        }

        const [optQuotes, dailySnaps] = await Promise.all([
            fetchUpstoxQuotes(optKeys).catch(() => new Map()),
            fetchDailySnapshotsBatched(optKeys, today, 14).catch(() => new Map()),
        ]);
        const tYears = yearsToMcxExpiry(selectedExpiry);

        let latestClosingDate = null;
        let usedClosingFallback = false;

        const rows = selectedStrikes.map((strike) => {
            const pair = expBucket.strikes.get(strike);
            const ceQuote = pair?.ce ? optQuotes.get(pair.ce.instrumentKey) : null;
            const peQuote = pair?.pe ? optQuotes.get(pair.pe.instrumentKey) : null;
            const ceSnap = pair?.ce ? dailySnaps.get(pair.ce.instrumentKey) : null;
            const peSnap = pair?.pe ? dailySnaps.get(pair.pe.instrumentKey) : null;

            const ce = parseQuoteSide(pair?.ce, ceQuote, ceSnap, today);
            const pe = parseQuoteSide(pair?.pe, peQuote, peSnap, today);

            if (ce.isClosingFallback || pe.isClosingFallback) usedClosingFallback = true;
            if (ce.closingDate && (!latestClosingDate || ce.closingDate > latestClosingDate)) latestClosingDate = ce.closingDate;
            if (pe.closingDate && (!latestClosingDate || pe.closingDate > latestClosingDate)) latestClosingDate = pe.closingDate;

            enrichBlackScholes(ce, { spotPrice, strike, tYears, right: "call" });
            enrichBlackScholes(pe, { spotPrice, strike, tYears, right: "put" });

            return {
                strike,
                ce,
                pe,
            };
        });

        const atmStrike = computeAtmStrike(
            rows.map((r) => r.strike),
            spotPrice
        );
        const maxPainStrike = computeMaxPain(
            rows.map((r) => ({ strike: r.strike, ceOi: r.ce.oi, peOi: r.pe.oi }))
        );
        const pcr = computePcr(rows.map((r) => ({ ceOi: r.ce.oi, peOi: r.pe.oi })));

        // Derive ATM IV as reference volatility when no dedicated VIX applies to commodities
        const atmRow = atmStrike != null ? rows.find((r) => r.strike === atmStrike) : null;
        const atmIv = atmRow?.ce?.iv || atmRow?.pe?.iv || null;

        const lotSize = expBucket.lotSize || matchedFutureMeta?.lotSize || meta.lotSize || 1;
        const mcOpen = isMcxMarketOpen();
        const isLastDayFallback = !mcOpen || usedClosingFallback;
        const dataAsOfDate = latestClosingDate || today;
        const dataAlert = isLastDayFallback
            ? `MCX market closed — showing last trading day closing data (${dataAsOfDate}). OI change & buildup are computed vs the prior session close.`
            : null;

        const payload = {
            symbol: sym,
            isMcx: true,
            exchange: "MCX",
            spotPrice,
            spotPrevClose,
            spotChange,
            spotChangePercent,
            futurePrice,
            futureExpiry,
            futures,
            lotSize,
            vix: atmIv,
            vixPrevClose: null,
            vixChangePercent: null,
            atmStrike,
            maxPainStrike,
            pcr,
            expiries,
            selectedExpiry,
            daysToExpiry: daysToExpiry(selectedExpiry, today),
            rows,
            isHistorical: false,
            isLastDayFallback,
            dataAsOfDate,
            dataAlert,
            notice: dataAlert,
            tradeDate: dataAsOfDate,
            marketStatus: {
                isOpen: mcOpen,
                isMcx: true,
                nextOpen: getNextMcxOpen(),
                feedConnected: true,
                liveDataFresh: optQuotes.size > 0 || futQuotes.size > 0,
                timestamp: new Date().toISOString(),
            },
            timestamp: new Date().toISOString(),
        };

        chainCache.set(cacheKey, { at: Date.now(), payload });
        return payload;
    })();

    chainInflight.set(cacheKey, promise);
    try {
        return await promise;
    } finally {
        chainInflight.delete(cacheKey);
    }
}

async function getMcxExpiries(symbol) {
    const master = await getMaster();
    return master.get(String(symbol || "").toUpperCase())?.expiries || [];
}

async function getMcxLotSize(symbol) {
    const master = await getMaster();
    return master.get(String(symbol || "").toUpperCase())?.lotSize || null;
}

async function getMcxContractKey({ underlying, expiry, strike, right }) {
    const sym = String(underlying || "").toUpperCase();
    const master = await getMaster();
    const meta = master.get(sym);
    if (!meta) return null;

    if (right === "FUT") {
        const expClean = expiry ? String(expiry).slice(0, 10) : null;
        const today = todayIstStr();
        const hit =
            (expClean && meta.futures.find((f) => f.expiry === expClean)) ||
            meta.futures.find((f) => f.expiry >= today) ||
            meta.futures[0];
        return hit?.instrumentKey || null;
    }

    const expClean = expiry ? String(expiry).slice(0, 10) : meta.expiries[0];
    const bucket = meta.optionsByExpiry.get(expClean);
    const pair = bucket?.strikes.get(Number(strike));
    if (!pair) return null;
    return right === "CE" ? pair.ce?.instrumentKey || null : pair.pe?.instrumentKey || null;
}

function parseUpstoxCandleArray(candles) {
    if (!Array.isArray(candles)) return [];
    const out = [];
    for (const c of candles) {
        // [timestampIso, open, high, low, close, volume, oi]
        if (!Array.isArray(c) || c.length < 5) continue;
        const dt = new Date(c[0]);
        if (Number.isNaN(dt.getTime())) continue;
        // tvDatafeed expects IST wall-clock epoch in raw.t + date UTC midnight in raw.tday
        const istMs = dt.getTime() + 5.5 * 60 * 60 * 1000;
        const ist = new Date(istMs);
        const y = ist.getUTCFullYear();
        const mo = ist.getUTCMonth() + 1;
        const d = ist.getUTCDate();
        const hh = ist.getUTCHours();
        const mm = ist.getUTCMinutes();
        const ss = ist.getUTCSeconds();
        const t = Math.floor(Date.UTC(y, mo - 1, d, hh, mm, ss) / 1000);
        const tday = Math.floor(Date.UTC(y, mo - 1, d) / 1000);
        out.push({
            t,
            tday,
            day: `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
            o: Number(c[1]),
            h: Number(c[2]),
            l: Number(c[3]),
            c: Number(c[4]),
            v: Number(c[5]) || 0,
            isDailyMarker: false,
        });
    }
    out.sort((a, b) => a.t - b.t);
    return out;
}

async function fetchUpstoxInstrumentBars(instrumentKey, isIntraday) {
    if (!instrumentKey) return [];
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    if (!token) return [];

    const cacheKey = `${instrumentKey}|${isIntraday ? "1m" : "1d"}`;
    const cached = candleCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CANDLE_CACHE_TTL_MS) {
        return cached.bars;
    }

    const encodedKey = encodeURIComponent(instrumentKey);
    const today = todayIstStr();
    const daysBack = isIntraday ? 12 : 365;
    const fromDt = new Date(Date.now() - daysBack * 86400000).toISOString().slice(0, 10);

    const urls = [];
    if (isIntraday) {
        urls.push(`https://api.upstox.com/v2/historical-candle/${encodedKey}/1minute/${today}/${fromDt}`);
        urls.push(`https://api.upstox.com/v2/historical-candle/intraday/${encodedKey}/1minute`);
    } else {
        urls.push(`https://api.upstox.com/v2/historical-candle/${encodedKey}/day/${today}/${fromDt}`);
    }

    const results = await Promise.all(
        urls.map((u) =>
            fetch(u, {
                headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(10000),
            })
                .then((r) => (r.ok ? r.json() : null))
                .catch(() => null)
        )
    );

    const byTime = new Map();
    for (const json of results) {
        const parsed = parseUpstoxCandleArray(json?.data?.candles);
        for (const bar of parsed) {
            byTime.set(bar.t, bar);
        }
    }

    if (!isIntraday && results[0]?.data?.candles?.length) {
        // Also fold today's intraday close as latest daily candle if intraday exists
        const intraJson = await fetch(`https://api.upstox.com/v2/historical-candle/intraday/${encodedKey}/1minute`, {
            headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(8000),
        })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);
        const intraBars = parseUpstoxCandleArray(intraJson?.data?.candles);
        if (intraBars.length) {
            const first = intraBars[0];
            let o = first.o,
                h = first.h,
                l = first.l,
                c = first.c,
                v = 0;
            for (const b of intraBars) {
                h = Math.max(h, b.h);
                l = Math.min(l, b.l);
                c = b.c;
                v += b.v || 0;
            }
            byTime.set(first.tday, {
                t: first.tday,
                tday: first.tday,
                day: first.day,
                o,
                h,
                l,
                c,
                v,
                isDailyMarker: true,
            });
        }
    }

    const bars = [...byTime.values()].sort((a, b) => a.t - b.t);
    candleCache.set(cacheKey, { at: Date.now(), bars });
    return bars;
}

async function getMcxUnderlyingBars(symbol, isIntraday) {
    const key = await getMcxContractKey({ underlying: symbol, right: "FUT" });
    return fetchUpstoxInstrumentBars(key, isIntraday);
}

async function getMcxContractBars(opt, isIntraday) {
    const key = await getMcxContractKey(opt);
    return fetchUpstoxInstrumentBars(key, isIntraday);
}

module.exports = {
    MCX_SYMBOLS,
    isMcxSymbol,
    isMcxMarketOpen,
    getMcxOptionChain,
    getMcxExpiries,
    getMcxLotSize,
    getMcxContractKey,
    getMcxUnderlyingBars,
    getMcxContractBars,
};
