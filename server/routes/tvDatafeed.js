// routes/tvDatafeed.js — a UDF (Universal Data Feed) datafeed for the
// TradingView Charting Library, serving Bazaar Sync's OWN stored ohlcv_data.
//
// The Charting Library (licensed, obtained from TradingView — NOT on npm;
// see client/public/charting_library/README.md) calls these REST endpoints
// through its bundled `Datafeeds.UDFCompatibleDatafeed`, or through
// client/src/lib/tvDatafeed.js here. All the drawing tools / 100+ indicators
// live inside the library itself; this file only feeds it bars.
//
//   GET /api/tv/time                     -> server unix seconds (plain text)
//   GET /api/tv/config                   -> capabilities
//   GET /api/tv/symbols?symbol=NSE:NIFTY -> one symbol's metadata
//   GET /api/tv/search?query=&type=&limit=
//   GET /api/tv/history?symbol=&resolution=&from=&to=&countback=
//
// Data notes:
//   • ohlcv_data holds a MIX of 1-minute and EOD (15:30:00) rows depending
//     on the backfill source. Intraday resolutions use only the real minute
//     rows; a symbol with EOD-only history returns no_data for intraday.
//   • trade_date / trade_time are IST wall-clock strings. Internally bars are
//     built treating the wall-clock digits as UTC; on the way out INTRADAY
//     bars are shifted to true epoch seconds (−5:30) and symbols declare
//     timezone "Asia/Kolkata", so the axis reads 09:15–15:30 whatever
//     timezone the widget displays. Daily/weekly/monthly bars stay at 00:00
//     UTC of their date, which is what the library expects for D/W/M.
const express = require("express");
const router = express.Router();
const db = require("../config/db");
const optionChainService = require("../services/optionChainService");
const profitHunterService = require("../services/profitHunterService");
const mcxOptionChainService = require("../services/mcxOptionChainService");
const upstoxOptionChainService = require("../services/upstoxOptionChainService");
const orderFlowDelta = require("../services/orderFlowDeltaService");

const INTRADAY_MIN = {
    1: 1,
    2: 2,
    3: 3,
    4: 4,
    5: 5,
    10: 10,
    15: 15,
    20: 20,
    25: 25,
    30: 30,
    45: 45,
    60: 60,
    75: 75,
    120: 120,
    125: 125,
    180: 180,
    240: 240,
};
const SUPPORTED_RESOLUTIONS = [
    "1", "2", "3", "4", "5", "10", "15", "20", "25", "30", "45",
    "60", "75", "120", "125", "180", "240",
    "1D", "1W", "1M", "3M", "6M", "12M",
];
const INTRADAY_MULTIPLIERS = Object.keys(INTRADAY_MIN);
const MAX_ROWS = 200000;
const IST_OFFSET_SEC = 5.5 * 3600;

// High-speed 24/7 Crypto Indices via Delta Exchange (FIU registered, sub-300ms, accessible in India)
const CRYPTO_COINS = {
    BTC: { deltaSymbol: "BTCUSD", spotFallback: ".DEXBTUSD", name: "Bitcoin", scale: 100 },
    ETH: { deltaSymbol: "ETHUSD", spotFallback: ".DEETHUSD", name: "Ethereum", scale: 100 },
    SOL: { deltaSymbol: "SOLUSD", spotFallback: ".DESOLUSD", name: "Solana", scale: 1000 },
};

const cryptoHistoryCache = new Map();
const CRYPTO_CACHE_TTL_MS = 15000; // 15s in-memory cache for ultra-responsive pan/zoom

function mapDeltaResolution(resolution) {
    const r = String(resolution || "1D").toUpperCase();
    if (r === "1") return "1m";
    if (r === "5") return "5m";
    if (r === "15") return "15m";
    if (r === "30") return "30m";
    if (r === "60") return "1h";
    if (r === "120") return "2h";
    if (r === "240") return "4h";
    if (r === "1D" || r === "D") return "1d";
    if (r === "1W" || r === "W") return "1w";
    return "1d";
}

async function getCryptoHistory(symbol, resolution, from, to) {
    const coin = CRYPTO_COINS[symbol];
    if (!coin) return { s: "no_data" };

    const deltaRes = mapDeltaResolution(resolution);
    const nowSec = Math.floor(Date.now() / 1000);
    // Never request future bars from Delta Exchange — TradingView's getBars often
    // passes `to = now + 86400`, which previously caused Delta to emit a tomorrow
    // (UTC+1d) daily candle while live polls asked for `now + 60` and got today's
    // candle, triggering `putToCacheNewBar: time violation` and freezing BTC 1D.
    const endSec = Math.min(to > 0 ? to : nowSec, nowSec + 60);
    const MIN_CRYPTO_START = Math.floor(new Date("2023-10-01").getTime() / 1000);

    // Bucket cache key so 2.5s live polls hit cache instead of busting on every 1s `now` tick.
    const bucket = endSec >= nowSec - 120 ? 15 : 60;
    const cacheKey = `${symbol}_${resolution}_${Math.floor((from > 0 ? from : 0) / bucket)}_${Math.floor(endSec / bucket)}`;
    const cached = cryptoHistoryCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CRYPTO_CACHE_TTL_MS) {
        return cached.data;
    }
    
    // Bounds check max window per resolution to avoid Delta API limits
    const maxWindowSec = {
        "1m": 2 * 86400,
        "5m": 7 * 86400,
        "15m": 25 * 86400,
        "30m": 45 * 86400,
        "1h": 90 * 86400,
        "2h": 180 * 86400,
        "4h": 365 * 86400,
        "1d": 3 * 365 * 86400,
        "1w": 3 * 365 * 86400,
    }[deltaRes] || (365 * 86400);

    const rawFrom = from > 0 ? from : endSec - 180 * 86400;
    const startSec = Math.max(MIN_CRYPTO_START, Math.max(rawFrom, endSec - maxWindowSec));

    const endpoints = [
        "https://api.india.delta.exchange",
        "https://api.delta.exchange",
    ];

    let candles = [];
    const symbolsToTry = [coin.deltaSymbol, coin.spotFallback].filter(Boolean);

    for (const testSym of symbolsToTry) {
        for (const base of endpoints) {
            try {
                const url = `${base}/v2/history/candles?resolution=${deltaRes}&symbol=${testSym}&start=${startSec}&end=${endSec}`;
                const res = await fetch(url, {
                    headers: { Accept: "application/json", "User-Agent": "BazaarSync/1.0" },
                    signal: AbortSignal.timeout(4000),
                });
                if (!res.ok) continue;
                const json = await res.json();
                if (json && Array.isArray(json.result) && json.result.length > 0) {
                    candles = json.result;
                    break;
                }
            } catch (_) {}
        }
        if (candles.length > 0) break;
    }

    if (!candles.length) {
        return { s: "no_data" };
    }

    // Delta returns newest-first; sort ascending (oldest-first) and drop any future candle beyond now.
    candles = candles.filter((c) => c.time <= nowSec + 60).sort((a, b) => a.time - b.time);

    const payload = {
        s: "ok",
        t: candles.map((c) => c.time),
        o: candles.map((c) => round2(c.open)),
        h: candles.map((c) => round2(c.high)),
        l: candles.map((c) => round2(c.low)),
        c: candles.map((c) => round2(c.close)),
        // Real exchange volume only; a candle without it reports 0 rather
        // than an invented number.
        v: candles.map((c) => (c.volume != null && Number(c.volume) > 0 ? Math.round(Number(c.volume)) : 0)),
    };

    cryptoHistoryCache.set(cacheKey, { at: Date.now(), data: payload });
    if (cryptoHistoryCache.size > 200) {
        const oldestKey = cryptoHistoryCache.keys().next().value;
        cryptoHistoryCache.delete(oldestKey);
    }

    return payload;
}

function round2(x) {
    return Math.round(x * 100) / 100;
}
function parseDateParts(val) {
    if (!val) return [1970, 1, 1];
    if (val instanceof Date) {
        return [val.getFullYear(), val.getMonth() + 1, val.getDate()];
    }
    const s = String(val).trim();
    if (s.includes("-")) {
        const parts = s.slice(0, 10).split("-").map(Number);
        if (parts.length === 3 && !isNaN(parts[0])) return parts;
    }
    const dt = new Date(val);
    if (!isNaN(dt.getTime())) {
        return [dt.getFullYear(), dt.getMonth() + 1, dt.getDate()];
    }
    return [1970, 1, 1];
}
function toYmdStr(val) {
    const [y, m, d] = parseDateParts(val);
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
function epochToDateStr(epochSec) {
    return new Date(epochSec * 1000).toISOString().slice(0, 10);
}

// -- /time ------------------------------------------------------------------
router.get("/time", (req, res) => {
    res.set("Content-Type", "text/plain").send(String(Math.floor(Date.now() / 1000)));
});

// -- /config --------------------------------------------------------------
router.get("/config", (req, res) => {
    res.json({
        supported_resolutions: SUPPORTED_RESOLUTIONS,
        supports_search: true,
        supports_group_request: false,
        supports_marks: false,
        supports_timescale_marks: false,
        supports_time: true,
        exchanges: [
            { value: "", name: "All", desc: "" },
            { value: "NSE", name: "NSE", desc: "Bazaar Sync Equity & Indices" },
            { value: "NFO", name: "NFO", desc: "Options & Futures Chain" },
            { value: "MCX", name: "MCX", desc: "MCX Commodities Futures & Options" },
            { value: "CRYPTO", name: "CRYPTO", desc: "Crypto 24/7 Spot Indices" },
        ],
        symbols_types: [
            { name: "All", value: "" },
            { name: "Index", value: "index" },
            { name: "Stock", value: "stock" },
            { name: "Option", value: "option" },
            { name: "Future", value: "future" },
            { name: "Crypto", value: "crypto" },
        ],
    });
});

// -- symbol universe (cached) --------------------------------------------
let symbolCache = null;
async function symbolUniverse() {
    if (symbolCache && Date.now() - symbolCache.at < 5 * 60 * 1000) return symbolCache.list;
    const { indices = [], stocks = [] } = await optionChainService.listSymbols();
    const seen = new Set();
    const list = [];
    for (const s of indices) {
        seen.add(s);
        list.push({ symbol: s, type: "index" });
    }
    for (const sec of profitHunterService.SECTOR_CATALOG) {
        if (!seen.has(sec.id)) {
            seen.add(sec.id);
            list.push({ symbol: sec.id, description: sec.label, type: "index" });
        }
    }
    for (const s of stocks) {
        if (!seen.has(s)) {
            seen.add(s);
            list.push({ symbol: s, type: "stock" });
        }
    }
    for (const s of mcxOptionChainService.MCX_SYMBOLS) {
        if (!seen.has(s)) {
            seen.add(s);
            list.push({ symbol: s, description: `${s} Futures (MCX)`, type: "future", exchange: "MCX" });
        }
    }
    symbolCache = { list, at: Date.now() };
    return list;
}
// -- option contracts -----------------------------------------------------
// Option & Future contract tickers (NIFTY_20261019_23150_CE / NIFTY_20261123_FUT) — see
// server/routes/tvDatafeed.js. Built from the contract's strike/expiry/right.
const CONTRACT_TICKER_RE = /^([A-Z0-9&-]+)_(\d{4})(\d{2})(\d{2})(?:_(\d+(?:\.\d+)?))?_(CE|PE|FUT)$/;
const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DEFAULT_OPTION_UNDERLYINGS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"];
const optionCatalogCache = new Map();

function formatOptionLabel(underlying, y, mo, d, strike, right) {
    const mon = MONTH_ABBR[Number(mo) - 1] || mo;
    return right === "FUT"
        ? `${underlying} ${Number(d)} ${mon} ${y} FUT`
        : `${underlying} ${Number(d)} ${mon} ${y} ${strike} ${right}`;
}

function parseOptionTicker(raw) {
    const clean = String(raw || "").toUpperCase().replace(/^(NFO|BFO|NSE|BSE|MCX):/, "").trim();
    const m = CONTRACT_TICKER_RE.exec(clean);
    if (!m) return null;
    const [, underlying, y, mo, d, strikeRaw, right] = m;
    const strike = strikeRaw != null && strikeRaw !== "" ? Number(strikeRaw) : null;
    const expiry = `${y}-${mo}-${d}`;
    const label = formatOptionLabel(underlying, y, mo, d, strike, right);
    return {
        ticker: clean,
        underlying,
        expiry,
        strike,
        right,
        label,
    };
}

async function getOptionContractsForUnderlying(underlying) {
    const key = String(underlying || "NIFTY").toUpperCase();
    const cached = optionCatalogCache.get(key);
    if (cached && Date.now() - cached.at < 3 * 60 * 1000) return cached.items;

    const items = [];
    const seen = new Set();
    const pushContract = (expYmd, strike, right, extraDesc = "") => {
        const expClean = String(expYmd || "").slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(expClean)) return;
        const [y, mo, d] = expClean.split("-");
        const ymd = `${y}${mo}${d}`;
        const ticker = right === "FUT" ? `${key}_${ymd}_FUT` : `${key}_${ymd}_${Number(strike)}_${right}`;
        if (seen.has(ticker)) return;
        seen.add(ticker);
        const label = formatOptionLabel(key, y, mo, d, Number(strike), right);
        items.push({
            symbol: label,
            full_name: `NFO:${ticker}`,
            description: extraDesc ? `${label} · ${extraDesc}` : `${label} (${right === "FUT" ? "Future" : "Option"})`,
            exchange: "NFO",
            ticker,
            type: right === "FUT" ? "future" : "option",
            underlying: key,
            expiry: expClean,
            strike: right === "FUT" ? null : Number(strike),
            right,
        });
    };

    try {
        const chain = await optionChainService.getOptionChain(key).catch(() => null);
        if (chain) {
            const exp = chain.selectedExpiry || chain.expiries?.[0];
            const rows = chain.rows || [];
            if (exp && rows.length) {
                for (const r of rows) {
                    if (r.strike == null) continue;
                    const ceLtp = r.ce?.ltp ? `CE ₹${r.ce.ltp}` : "Call Option";
                    const peLtp = r.pe?.ltp ? `PE ₹${r.pe.ltp}` : "Put Option";
                    pushContract(exp, r.strike, "CE", ceLtp);
                    pushContract(exp, r.strike, "PE", peLtp);
                }
            }
            if (chain.futureExpiry) {
                pushContract(chain.futureExpiry, null, "FUT", chain.futurePrice ? `₹${chain.futurePrice}` : "Current Futures");
            }
            if (Array.isArray(chain.futures)) {
                for (const f of chain.futures) {
                    if (f.expiry) pushContract(f.expiry, null, "FUT", f.ltp ? `₹${f.ltp}` : "Futures");
                }
            }
        }
    } catch (_) {}

    try {
        const [liveRows, histRows, futRows] = await Promise.all([
            db.query(
                `SELECT DISTINCT expiry, strike FROM live_option_ticks
                 WHERE underlying = ? ORDER BY expiry DESC, strike ASC LIMIT 240`,
                [key]
            ).catch(() => []),
            db.query(
                `SELECT DISTINCT expiry, strike FROM option_chain_history
                 WHERE symbol = ? ORDER BY expiry DESC, strike ASC LIMIT 160`,
                [key]
            ).catch(() => []),
            db.query(
                `SELECT DISTINCT expiry FROM futures_history
                 WHERE symbol = ? ORDER BY expiry DESC LIMIT 12`,
                [key]
            ).catch(() => []),
        ]);
        for (const r of [...(liveRows || []), ...(histRows || [])]) {
            const exp = toYmdStr(r.expiry);
            const st = Number(r.strike);
            if (!Number.isFinite(st)) continue;
            pushContract(exp, st, "CE");
            pushContract(exp, st, "PE");
        }
        for (const f of futRows || []) {
            pushContract(toYmdStr(f.expiry), null, "FUT");
        }
    } catch (_) {}

    optionCatalogCache.set(key, { at: Date.now(), items });
    return items;
}

async function resolveHumanOptionInput(raw) {
    const direct = parseOptionTicker(raw);
    if (direct) return direct;
    const upper = String(raw || "").toUpperCase().replace(/^(NFO|BFO|NSE|BSE|MCX):/, "").trim();
    if (!upper) return null;
    // Match human text like "NIFTY 25950 CE", "NIFTY 15 DEC 2026 25950 PE", "BANKNIFTY FUT"
    const mFut = /^([A-Z0-9&-]+)\s+(?:(\d{1,2}\s+[A-Z]{3}\s+\d{4})\s+)?FUT$/.exec(upper);
    const mOpt = /^([A-Z0-9&-]+)\s+(?:(\d{1,2}\s+[A-Z]{3}(?:\s+\d{4})?)\s+)?(\d+(?:\.\d+)?)\s*(CE|PE)$/.exec(upper);
    if (!mFut && !mOpt) return null;
    const underlying = (mOpt ? mOpt[1] : mFut[1]).trim();
    const list = await getOptionContractsForUnderlying(underlying);
    if (mFut) {
        const dateToken = mFut[2] ? mFut[2].replace(/\s+/g, " ") : "";
        const hit = list.find((c) => c.right === "FUT" && (!dateToken || c.symbol.toUpperCase().includes(dateToken)));
        return hit ? parseOptionTicker(hit.ticker) : null;
    }
    const targetStrike = Number(mOpt[3]);
    const targetRight = mOpt[4];
    const dateToken = mOpt[2] ? mOpt[2].replace(/\s+/g, " ") : "";
    const hit = list.find(
        (c) =>
            c.right === targetRight &&
            Number(c.strike) === targetStrike &&
            (!dateToken || c.symbol.toUpperCase().includes(dateToken))
    );
    return hit ? parseOptionTicker(hit.ticker) : null;
}

async function searchContractsByQuery(rawQuery, typeFilter, limit) {
    const q = String(rawQuery || "").toUpperCase().replace(/[^A-Z0-9&._ -]/g, " ").trim();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const universe = await symbolUniverse().catch(() => []);
    const knownUnds = new Set([...DEFAULT_OPTION_UNDERLYINGS, ...universe.map((s) => s.symbol)]);
    const explicitUnd = tokens.find((t) => knownUnds.has(t));
    const underlyings = explicitUnd
        ? [explicitUnd]
        : tokens.length === 1 && tokens[0].length >= 2
          ? DEFAULT_OPTION_UNDERLYINGS.filter((u) => u.includes(tokens[0]))
          : [];
    const targetUnds = underlyings.length ? underlyings : (typeFilter === "option" || typeFilter === "future" || /\b(CE|PE|FUT|\d{3,5})\b/.test(q) ? ["NIFTY", "BANKNIFTY"] : []);

    const pools = await Promise.all(targetUnds.slice(0, 2).map((u) => getOptionContractsForUnderlying(u)));
    const all = pools.flat();
    return all
        .filter((c) => {
            if (typeFilter === "option" && c.type !== "option") return false;
            if (typeFilter === "future" && c.type !== "future") return false;
            if (!tokens.length) return true;
            const hay = `${c.symbol} ${c.ticker} ${c.description}`.toUpperCase();
            return tokens.every((tk) => hay.includes(tk));
        })
        .slice(0, limit);
}

async function futureMinuteRows(fut, fromDate, toDate) {
    // Exactly this contract (symbol + expiry). The old fallbacks matched any
    // expiry via `symbol LIKE 'NIFTY%'` (which also caught NIFTYNXT50) and,
    // failing that, served the SPOT index under the future's name — a future
    // chart now shows only that future's own data, or nothing.
    const rows = await db.query(
        `SELECT trade_date AS d, trade_time AS tm, open, high, low, close, volume
         FROM futures_history
         WHERE symbol = ? AND expiry = ? AND trade_date >= ? AND trade_date <= ?
           AND trade_time BETWEEN ? AND ?
         ORDER BY trade_date ASC, trade_time ASC
         LIMIT ${MAX_ROWS}`,
        [fut.underlying, fut.expiry, fromDate, toDate, SESSION_START, SESSION_END]
    );

    if (!rows || !rows.length) return [];

    return rows.map((r) => {
        const [y, m, d] = parseDateParts(r.d);
        const [hh, mm, ss] = String(r.tm || "00:00:00").split(":").map(Number);
        const t = Math.floor(Date.UTC(y, m - 1, d, hh, mm, ss || 0) / 1000);
        return {
            t,
            tday: Math.floor(Date.UTC(y, m - 1, d) / 1000),
            day: toYmdStr(r.d),
            o: +r.open,
            h: +r.high,
            l: +r.low,
            c: +r.close,
            v: r.volume != null ? +r.volume : 0,
            isDailyMarker: false,
        };
    });
}

// Minute OHLCV for one contract from REAL stored data only:
//   • live_option_ticks — the market worker's ticks (≈ every 2s per contract)
//   • option_chain_history — per-minute snapshots from the backfill sources
// Each stored point is a traded price, so a minute's OHLC is built from the
// points inside it. Volume in both tables is the contract's cumulative day
// volume, so a bar's volume is the increase across it. Ticks outside the
// 09:15–15:30 session (the worker's pre-open/after-close snapshot of the
// previous price) are dropped. Nothing is synthesised: a contract with no
// stored data returns no_data.
const SESSION_START = "09:15:00";
const SESSION_END = "15:29:59";
async function optionMinuteRows(opt, fromDate, toDate) {
    const ltpCol = opt.right === "CE" ? "ce_ltp" : "pe_ltp";
    const volCol = opt.right === "CE" ? "ce_volume" : "pe_volume";
    const [ticks, snaps] = await Promise.all([
        db.query(
            `SELECT d, tm, ltp, volume FROM (
                 SELECT tick_date AS d, tick_time AS tm, ltp, volume
                 FROM live_option_ticks
                 WHERE underlying = ? AND expiry = ? AND strike = ? AND opt_right = ?
                   AND tick_date >= ? AND tick_date <= ? AND tick_time BETWEEN ? AND ?
                 ORDER BY tick_date DESC, tick_time DESC
                 LIMIT ${MAX_ROWS}
             ) newest ORDER BY d ASC, tm ASC`,
            [opt.underlying, opt.expiry, opt.strike, opt.right, fromDate, toDate, SESSION_START, SESSION_END]
        ),
        db.query(
            `SELECT trade_date AS d, trade_time AS tm, ${ltpCol} AS ltp, ${volCol} AS volume
             FROM option_chain_history
             WHERE symbol = ? AND expiry = ? AND strike = ? AND trade_date >= ? AND trade_date <= ?
               AND trade_time BETWEEN ? AND ? AND ${ltpCol} IS NOT NULL
             ORDER BY trade_date ASC, trade_time ASC
             LIMIT ${MAX_ROWS}`,
            [opt.underlying, opt.expiry, opt.strike, fromDate, toDate, SESSION_START, SESSION_END]
        ),
    ]);

    const toPoint = (r) => {
        const [y, m, d] = parseDateParts(r.d);
        const [hh, mm, ss] = String(r.tm || "00:00:00").split(":").map(Number);
        return {
            t: Math.floor(Date.UTC(y, m - 1, d, hh, mm, ss || 0) / 1000),
            day: toYmdStr(r.d),
            p: +r.ltp,
            cumVol: r.volume != null ? +r.volume : null,
        };
    };
    // Live ticks win for any minute they cover; history fills the rest.
    const tickPts = (ticks || []).map(toPoint).filter((x) => x.p > 0);
    const tickMinutes = new Set(tickPts.map((x) => Math.floor(x.t / 60)));
    const histPts = (snaps || []).map(toPoint).filter((x) => x.p > 0 && !tickMinutes.has(Math.floor(x.t / 60)));
    const pts = [...tickPts, ...histPts].sort((a, b) => a.t - b.t);

    const bars = new Map();
    let prevDay = null;
    let prevCum = null;
    for (const x of pts) {
        if (x.day !== prevDay) {
            prevDay = x.day;
            prevCum = null;
        }
        let dv = 0;
        if (x.cumVol != null) {
            dv = prevCum != null ? Math.max(0, x.cumVol - prevCum) : 0;
            prevCum = x.cumVol;
        }
        const key = Math.floor(x.t / 60) * 60;
        const b = bars.get(key);
        if (!b) bars.set(key, { t: key, tday: Math.floor(Date.UTC(...x.day.split("-").map((n, i) => (i === 1 ? Number(n) - 1 : Number(n)))) / 1000), o: x.p, h: x.p, l: x.p, c: x.p, v: dv, isDailyMarker: false });
        else {
            b.h = Math.max(b.h, x.p);
            b.l = Math.min(b.l, x.p);
            b.c = x.p;
            b.v += dv;
        }
    }
    return [...bars.values()];
}

function cleanSymbol(raw) {
    const s = String(raw || "").toUpperCase().replace(/^NSE:/, "").replace(/^BSE:/, "").replace(/^MCX:/, "").replace(/^BINANCE:/, "").replace(/^CRYPTO:/, "").trim();
    if (s === "MIDCAP" || s === "NIFTY MIDCAP" || s === "NIFTY_MID_SELECT") return "MIDCPNIFTY";
    if (s === "NIFTY 50" || s === "NIFTY50") return "NIFTY";
    if (s === "BANK NIFTY" || s === "NIFTY BANK") return "BANKNIFTY";
    if (s === "BTCUSDT" || s === "BTC/USDT") return "BTC";
    if (s === "ETHUSDT" || s === "ETH/USDT") return "ETH";
    if (s === "SOLUSDT" || s === "SOL/USDT") return "SOL";
    return s;
}

// -- /symbols -----------------------------------------------------------
router.get("/symbols", async (req, res) => {
    try {
        const opt = await resolveHumanOptionInput(req.query.symbol);
        if (opt) {
            const optEx = mcxOptionChainService.isMcxSymbol(opt.underlying) ? "MCX" : "NFO";
            return res.json({
                name: opt.ticker,
                ticker: opt.ticker,
                full_name: `${optEx}:${opt.ticker}`,
                description: opt.label,
                "exchange-traded": optEx,
                "exchange-listed": optEx,
                exchange: optEx,
                listed_exchange: optEx,
                type: "option",
                session: optEx === "MCX" ? "0900-2355" : opt.right !== "FUT" ? "0915-1545" : "0915-1530",
                timezone: "Asia/Kolkata",
                minmov: 5,
                pricescale: 100,
                has_intraday: true,
                has_daily: true,
                has_weekly_and_monthly: true,
                intraday_multipliers: ["1", "5", "15", "60"],
                supported_resolutions: SUPPORTED_RESOLUTIONS,
                volume_precision: 0,
                data_status: "streaming",
            });
        }
        const name = cleanSymbol(req.query.symbol);
        if (mcxOptionChainService.isMcxSymbol(name)) {
            return res.json({
                name,
                ticker: name,
                full_name: `MCX:${name}`,
                description: `${name} Futures (MCX)`,
                "exchange-traded": "MCX",
                "exchange-listed": "MCX",
                exchange: "MCX",
                listed_exchange: "MCX",
                type: "future",
                session: "0900-2355",
                timezone: "Asia/Kolkata",
                minmov: 1,
                pricescale: 100,
                has_intraday: true,
                has_daily: true,
                has_weekly_and_monthly: true,
                intraday_multipliers: INTRADAY_MULTIPLIERS,
                supported_resolutions: SUPPORTED_RESOLUTIONS,
                volume_precision: 0,
                data_status: "streaming",
            });
        }
        const cryptoCoin = CRYPTO_COINS[name];
        if (cryptoCoin) {
            return res.json({
                name,
                ticker: name,
                full_name: `CRYPTO:${name}`,
                description: `${cryptoCoin.name} / USD Index`,
                "exchange-traded": "CRYPTO",
                "exchange-listed": "CRYPTO",
                exchange: "CRYPTO",
                listed_exchange: "CRYPTO",
                type: "crypto",
                session: "24x7",
                timezone: "Asia/Kolkata",
                minmov: 1,
                pricescale: cryptoCoin.scale,
                has_intraday: true,
                has_daily: true,
                has_weekly_and_monthly: true,
                intraday_multipliers: ["1", "5", "15", "60"],
                supported_resolutions: SUPPORTED_RESOLUTIONS,
                volume_precision: 2,
                data_status: "streaming",
            });
        }
        const universe = await symbolUniverse();
        const hit = universe.find((s) => s.symbol === name);
        res.json({
            name,
            ticker: name,
            full_name: `NSE:${name}`,
            description: name,
            "exchange-traded": "NSE",
            "exchange-listed": "NSE",
            exchange: "NSE",
            listed_exchange: "NSE",
            type: hit?.type || "stock",
            session: "0915-1530",
            timezone: "Asia/Kolkata",
            minmov: 1,
            pricescale: 100,
            has_intraday: true,
            has_daily: true,
            has_weekly_and_monthly: true,
            intraday_multipliers: INTRADAY_MULTIPLIERS,
            supported_resolutions: SUPPORTED_RESOLUTIONS,
            volume_precision: 0,
            data_status: "streaming",
        });
    } catch (e) {
        res.status(500).json({ s: "error", errmsg: e.message });
    }
});

// -- /search ----------------------------------------------------------
router.get("/search", async (req, res) => {
    try {
        const query = String(req.query.query || "").toUpperCase().trim();
        const type = String(req.query.type || "").toLowerCase();
        const limit = Math.min(parseInt(req.query.limit, 10) || 30, 60);

        const cryptoMatches = (!type || type === "crypto")
            ? [
                { symbol: "BTC", full_name: "CRYPTO:BTC", description: "Bitcoin / USD Index", exchange: "CRYPTO", ticker: "BTC", type: "crypto" },
                { symbol: "ETH", full_name: "CRYPTO:ETH", description: "Ethereum / USD Index", exchange: "CRYPTO", ticker: "ETH", type: "crypto" },
                { symbol: "SOL", full_name: "CRYPTO:SOL", description: "Solana / USD Index", exchange: "CRYPTO", ticker: "SOL", type: "crypto" },
            ].filter((c) => !query || c.symbol.includes(query) || c.description.toUpperCase().includes(query))
            : [];

        const contractMatches = (!type || type === "option" || type === "future")
            ? await searchContractsByQuery(query, type, limit).catch(() => [])
            : [];

        const INDEX_ALIAS_DUPLICATES = {
            NIFTY_50: "NIFTY",
            NIFTY_BANK: "BANKNIFTY",
            NIFTY_FINANCIAL_SERVICES: "FINNIFTY",
            NIFTY_MIDCAP_SELECT: "MIDCPNIFTY",
            NIFTY_NEXT_50: "NIFTYNXT50",
        };
        const universe = await symbolUniverse();
        const universeSet = new Set(universe.map((u) => u.symbol));
        const stockMatches = (!type || type === "stock" || type === "index")
            ? universe
                .filter((s) => {
                    if (type && s.type !== type) return false;
                    const canon = INDEX_ALIAS_DUPLICATES[s.symbol];
                    if (canon && universeSet.has(canon) && !query.includes("_")) return false;
                    return !query || s.symbol.includes(query) || String(s.description || "").toUpperCase().includes(query);
                })
                .slice(0, limit)
                .map((s) => ({
                    symbol: s.symbol,
                    full_name: `${s.exchange || "NSE"}:${s.symbol}`,
                    description: s.description || s.symbol,
                    exchange: s.exchange || "NSE",
                    ticker: s.symbol,
                    type: s.type,
                }))
            : [];

        // If query explicitly targets an option/future token (CE/PE/FUT/strike number), put contracts first!
        // On generic "All" searches, show Indian indices/stocks before Crypto so Indian mode feels native.
        const prefersContracts = type === "option" || type === "future" || /\b(CE|PE|FUT)\b|\d{3,5}/.test(query);
        const prefersCrypto = type === "crypto" || /^(BTC|ETH|SOL|BITCOIN|ETHEREUM|SOLANA)/.test(query);
        const combined = prefersContracts
            ? [...contractMatches, ...stockMatches, ...cryptoMatches]
            : prefersCrypto
              ? [...cryptoMatches, ...stockMatches, ...contractMatches]
              : [...stockMatches, ...contractMatches, ...cryptoMatches];

        res.json(combined.slice(0, limit));
    } catch (e) {
        res.status(500).json({ s: "error", errmsg: e.message });
    }
});

// Group ascending {t,o,h,l,c,v} rows into buckets keyed by bucketFn(t).
function bucketize(rows, bucketFn) {
    const map = new Map();
    for (const r of rows) {
        const key = bucketFn(r.t);
        const g = map.get(key);
        if (!g) map.set(key, { time: key, open: r.o, high: r.h, low: r.l, close: r.c, volume: r.v || 0 });
        else {
            g.high = Math.max(g.high, r.h);
            g.low = Math.min(g.low, r.l);
            g.close = r.c;
            g.volume += r.v || 0;
        }
    }
    return [...map.values()].sort((a, b) => a.time - b.time);
}

// NSE/BSE spot indices carry 0 direct traded volume. Map REAL front-month Futures
// traded volume bar-by-bar by timestamp so Volume, VWAP, OBV, MFI, Big Trades &
// Order Flow show authentic market participation (never synthetic/fake numbers).
const INDEX_VOLUME_SYMBOLS = new Set([
    "NIFTY",
    "BANKNIFTY",
    "FINNIFTY",
    "MIDCPNIFTY",
    "NIFTYNXT50",
    "SENSEX",
    "BANKEX",
]);
const indexFutVolCache = new Map(); // `${sym}|${intraday}|${fromDate}|${toDate}` -> { at, map: Map<number, number> }

async function getIndexFrontFutureVolumeMap(indexSymbol, intraday, fromDate, toDate) {
    const sym = String(indexSymbol || "").toUpperCase();
    if (!INDEX_VOLUME_SYMBOLS.has(sym)) return null;
    const cacheKey = `${sym}|${intraday ? "1m" : "1d"}|${fromDate}|${toDate}`;
    const ttlMs = intraday ? 30 * 1000 : 5 * 60 * 1000;
    const cached = indexFutVolCache.get(cacheKey);
    if (cached && Date.now() - cached.at < ttlMs && cached.map.size > 0) {
        return cached.map;
    }

    try {
        let futExpiry = null;
        try {
            const chain = await optionChainService.getOptionChain(sym);
            futExpiry = chain?.futureExpiry || (Array.isArray(chain?.futures) && chain.futures[0]?.expiry) || null;
        } catch {
            futExpiry = null;
        }
        if (!futExpiry) {
            const rows = await db.query(
                `SELECT DISTINCT expiry FROM futures_history WHERE symbol = ? AND expiry >= CURDATE() ORDER BY expiry ASC LIMIT 1`,
                [sym]
            ).catch(() => []);
            if (rows?.[0]?.expiry) futExpiry = toYmdStr(rows[0].expiry);
        }

        const futSpec = futExpiry
            ? {
                  underlying: sym,
                  expiry: toYmdStr(futExpiry),
                  right: "FUT",
                  ticker: `${sym}_${toYmdStr(futExpiry).replace(/-/g, "")}_FUT`,
              }
            : null;

        // Pull continuous active front-month futures volumes across contract rolls inside [fromDate, toDate]
        // (so pre-Dec bars keep their true front-month volume from Nov/Oct/Sep expiries instead of dropping to 0!)
        const dbVolPromise = intraday
            ? db.query(
                  `SELECT trade_date, trade_time, volume
                   FROM futures_history
                   WHERE symbol = ? AND trade_date >= ? AND trade_date <= ? AND expiry >= trade_date AND volume > 0
                   ORDER BY trade_date ASC, trade_time ASC, expiry ASC
                   LIMIT ${MAX_ROWS}`,
                  [sym, fromDate, toDate]
              ).catch(() => [])
            : db.query(
                  `SELECT trade_date, expiry, SUM(volume) AS vol
                   FROM futures_history
                   WHERE symbol = ? AND trade_date >= ? AND trade_date <= ? AND expiry >= trade_date AND volume > 0
                   GROUP BY trade_date, expiry
                   ORDER BY trade_date ASC, expiry ASC`,
                  [sym, fromDate, toDate]
              ).catch(() => []);

        const [upstoxBars, dbVolRows] = await Promise.all([
            futSpec ? upstoxOptionChainService.getUpstoxFutureContractBars(futSpec, intraday).catch(() => []) : [],
            dbVolPromise,
        ]);

        const map = new Map();
        if (intraday) {
            // Track highest real volume at each minute across rolled contracts (front-month wins automatically).
            for (const r of dbVolRows || []) {
                const v = Number(r?.volume) || 0;
                if (!(v > 0)) continue;
                const [y, m, d] = parseDateParts(r.trade_date);
                const [hh, mm, ss] = String(r.trade_time || "00:00:00").split(":").map(Number);
                const key = Math.floor(Date.UTC(y, m - 1, d, hh, mm, ss || 0) / 1000);
                if (v > (map.get(key) || 0)) map.set(key, v);
            }
            for (const b of upstoxBars || []) {
                const v = Number(b?.v) || 0;
                if (v > 0) map.set(b.t, v);
            }
        } else {
            // Pick highest-volume (active front-month) expiry per trading day — no double-counting!
            const bestByDay = new Map();
            for (const r of dbVolRows || []) {
                const v = Number(r?.vol) || 0;
                if (!(v > 0)) continue;
                const [y, m, d] = parseDateParts(r.trade_date);
                const key = Math.floor(Date.UTC(y, m - 1, d) / 1000);
                if (v > (bestByDay.get(key) || 0)) bestByDay.set(key, v);
            }
            for (const [k, v] of bestByDay.entries()) map.set(k, v);
            if (Array.isArray(upstoxBars) && upstoxBars.length) {
                const uDay = new Map();
                for (const b of upstoxBars) {
                    const v = Number(b?.v) || 0;
                    if (v > 0) uDay.set(b.tday, (uDay.get(b.tday) || 0) + v);
                }
                for (const [k, v] of uDay.entries()) map.set(k, v);
            }
        }

        indexFutVolCache.set(cacheKey, { at: Date.now(), map });
        if (indexFutVolCache.size > 60) {
            indexFutVolCache.delete(indexFutVolCache.keys().next().value);
        }
        return map;
    } catch {
        return null;
    }
}

// Index minute bars rebuilt from the market worker's live_index_ticks —
// ohlcv_data is mostly EOD markers, so without this an index's 1m/5m chart
// had nothing for the recent sessions the worker recorded.
async function liveIndexMinuteRows(symbol, fromDate, toDate) {
    const ticks = await db.query(
        // Newest rows first, then re-sorted: with ASC + LIMIT a large window
        // dropped TODAY's ticks (the newest) once it held > MAX_ROWS rows.
        `SELECT d, tm, ltp FROM (
             SELECT tick_date AS d, tick_time AS tm, ltp FROM live_index_ticks
             WHERE symbol = ? AND tick_date >= ? AND tick_date <= ? AND tick_time BETWEEN ? AND ?
             ORDER BY tick_date DESC, tick_time DESC
             LIMIT ${MAX_ROWS}
         ) newest ORDER BY d ASC, tm ASC`,
        [symbol, fromDate, toDate, SESSION_START, SESSION_END]
    ).catch(() => []);
    const bars = new Map();
    for (const r of ticks || []) {
        const p = +r.ltp;
        if (!(p > 0)) continue;
        const [y, m, d] = parseDateParts(r.d);
        const [hh, mm] = String(r.tm || "00:00:00").split(":").map(Number);
        const t = Math.floor(Date.UTC(y, m - 1, d, hh, mm) / 1000);
        const b = bars.get(t);
        if (!b) bars.set(t, { t, tday: Math.floor(Date.UTC(y, m - 1, d) / 1000), day: toYmdStr(r.d), o: p, h: p, l: p, c: p, v: 0, isDailyMarker: false });
        else {
            b.h = Math.max(b.h, p);
            b.l = Math.min(b.l, p);
            b.c = p;
        }
    }
    return [...bars.values()];
}

async function ohlcvRows(symbol, fromDate, toDate, intraday) {
    const [stored, live] = await Promise.all([storedOhlcvRows(symbol, fromDate, toDate), liveIndexMinuteRows(symbol, fromDate, toDate)]);
    if (!live.length) return stored;
    // Live minutes only fill what ohlcv_data lacks. Intraday: any minute
    // without a stored minute bar. Daily: only days with no stored row at
    // all, so a day's EOD candle is never mixed with (or doubled by) ticks.
    let extra;
    if (intraday) {
        const storedMinutes = new Set(stored.filter((r) => !r.isDailyMarker).map((r) => r.t));
        extra = live.filter((r) => !storedMinutes.has(r.t));
    } else {
        const storedDays = new Set(stored.map((r) => r.tday));
        extra = live.filter((r) => !storedDays.has(r.tday));
    }
    return [...stored, ...extra].sort((a, b) => a.t - b.t);
}

async function storedOhlcvRows(symbol, fromDate, toDate) {
    const rows = await db.query(
        `SELECT trade_date, trade_time, open, high, low, close, volume
         FROM ohlcv_data
         WHERE symbol = ? AND trade_date >= ? AND trade_date <= ?
         ORDER BY trade_date ASC, trade_time ASC
         LIMIT ${MAX_ROWS}`,
        [symbol, fromDate, toDate]
    );
    return (rows || [])
        .filter((r) => r.close != null)
        .map((r) => {
            const [y, m, d] = parseDateParts(r.trade_date);
            const timeStr = String(r.trade_time || "00:00:00");
            const [hh, mm, ss] = timeStr.split(":").map(Number);
            return {
                t: Math.floor(Date.UTC(y, m - 1, d, hh, mm, ss || 0) / 1000),
                tday: Math.floor(Date.UTC(y, m - 1, d) / 1000),
                // A "daily marker" row is a whole-day EOD candle stored
                // with a placeholder time (Bhavcopy/Angel-cron use
                // 00:00:00 or 15:30:00). Anything else is a real
                // intraday bar. ohlcv_data in practice is mostly daily
                // markers — intraday resolutions return what little real
                // minute data exists, else no_data (TV handles that).
                isDailyMarker: timeStr === "00:00:00" || timeStr === "15:30:00",
                o: +r.open, h: +r.high, l: +r.low, c: +r.close,
                v: r.volume != null ? +r.volume : 0,
            };
        });
}

// Latest stored timestamp before a date — only consulted when the 45-day
// buffer around a window held nothing at all (long gaps in the data).
async function lastBarTimeBefore(opt, symbol, beforeDate) {
    let row;
    if (opt) {
        if (opt.right === "FUT") {
            const rows = await db.query(
                `SELECT trade_date AS d, trade_time AS tm FROM futures_history
                 WHERE symbol = ? AND expiry = ? AND trade_date < ?
                 ORDER BY trade_date DESC, trade_time DESC LIMIT 1`,
                [opt.underlying, opt.expiry, beforeDate]
            );
            row = rows && rows[0];
        } else {
            const rows = await db.query(
                `SELECT tick_date AS d, MAX(tick_time) AS tm FROM live_option_ticks
                 WHERE underlying = ? AND expiry = ? AND strike = ? AND opt_right = ? AND tick_date < ?
                   AND tick_time BETWEEN ? AND ?
                 GROUP BY tick_date ORDER BY tick_date DESC LIMIT 1`,
                [opt.underlying, opt.expiry, opt.strike, opt.right, beforeDate, SESSION_START, SESSION_END]
            );
            row = rows && rows[0];
        }
    } else {
        const rows = await db.query(
            `SELECT trade_date AS d, trade_time AS tm FROM ohlcv_data
             WHERE symbol = ? AND trade_date < ?
             ORDER BY trade_date DESC, trade_time DESC LIMIT 1`,
            [symbol, beforeDate]
        );
        row = rows && rows[0];
        if (!row?.d) {
            const liveRows = await db.query(
                `SELECT tick_date AS d, MAX(tick_time) AS tm FROM live_index_ticks
                 WHERE symbol = ? AND tick_date < ? AND tick_time BETWEEN ? AND ?
                 GROUP BY tick_date ORDER BY tick_date DESC LIMIT 1`,
                [symbol, beforeDate, SESSION_START, SESSION_END]
            ).catch(() => []);
            row = liveRows && liveRows[0];
        }
    }
    if (!row?.d) return null;
    const [y, m, d] = parseDateParts(row.d);
    const [hh, mm] = String(row.tm || "00:00:00").split(":").map(Number);
    return {
        day: Math.floor(Date.UTC(y, m - 1, d) / 1000),
        wall: Math.floor(Date.UTC(y, m - 1, d, hh, mm) / 1000),
    };
}

// -- /history ---------------------------------------------------------
router.get("/history", async (req, res) => {
    try {
        const opt = await resolveHumanOptionInput(req.query.symbol);
        const symbol = opt ? opt.ticker : cleanSymbol(req.query.symbol);
        const resolution = String(req.query.resolution || "1D");
        const from = parseInt(req.query.from, 10) || 0;
        const to = parseInt(req.query.to, 10) || Math.floor(Date.now() / 1000);

        // Instant Crypto support via Delta Exchange with in-memory caching
        if (CRYPTO_COINS[symbol]) {
            const data = await getCryptoHistory(symbol, resolution, from, to);
            return res.json(data);
        }

        const intradayMin = INTRADAY_MIN[resolution] ?? (/^\d+$/.test(resolution) ? Math.max(1, parseInt(resolution, 10)) : null);
        const isMcx = opt ? mcxOptionChainService.isMcxSymbol(opt.underlying) : mcxOptionChainService.isMcxSymbol(symbol);

        // Date-bounded pull with a buffer so weekly/monthly rollups near the
        // window edge still have their full source days.
        // Intraday only needs a short lookback (long weekends/holidays for
        // nextTime); the 45-day buffer is for weekly/monthly rollups. Using
        // 45 days on every 15s live poll made each poll scan weeks of ticks.
        const bufferDays = intradayMin != null ? 7 : 45;
        const fromDate = epochToDateStr(Math.max(0, from - bufferDays * 86400));
        const toDate = epochToDateStr(to + 2 * 86400);
        let raw;
        if (isMcx) {
            raw = opt
                ? await mcxOptionChainService.getMcxContractBars(opt, intradayMin != null)
                : await mcxOptionChainService.getMcxUnderlyingBars(symbol, intradayMin != null);
        } else if (opt) {
            if (opt.right === "FUT") {
                // Live + recent candles come from Upstox for the exact contract
                // (futures_history is only filled by the nightly cron/backfills,
                // so on its own a future chart never moved during the session).
                const [upstoxBars, dbBars] = await Promise.all([
                    upstoxOptionChainService.getUpstoxFutureContractBars(opt, intradayMin != null).catch(() => []),
                    futureMinuteRows(opt, fromDate, toDate).catch(() => []),
                ]);
                if (upstoxBars.length && dbBars.length) {
                    // Merge per-minute so any single missing minute in Upstox is filled from DB ticks.
                    const byMin = new Map();
                    for (const b of dbBars) byMin.set(b.t, b);
                    for (const b of upstoxBars) byMin.set(b.t, b);
                    raw = [...byMin.values()].sort((a, b) => a.t - b.t);
                } else {
                    raw = upstoxBars.length ? upstoxBars : dbBars;
                }
            } else {
                const [upstoxBars, dbBars] = await Promise.all([
                    upstoxOptionChainService.getUpstoxOptionContractBars(opt, intradayMin != null).catch(() => []),
                    optionMinuteRows(opt, fromDate, toDate).catch(() => []),
                ]);
                if (upstoxBars.length > 0) {
                    if (dbBars.length > 0 && intradayMin != null) {
                        // Prefer Upstox's 1-minute candles per minute, filling any missing minutes from live DB ticks.
                        const byMin = new Map();
                        for (const b of dbBars) byMin.set(b.t, b);
                        for (const b of upstoxBars) byMin.set(b.t, b);
                        raw = [...byMin.values()].sort((a, b) => a.t - b.t);
                    } else {
                        raw = upstoxBars;
                    }
                } else {
                    raw = dbBars;
                }
            }
        } else {
            raw = await ohlcvRows(symbol, fromDate, toDate, intradayMin != null);
        }

        if (!opt && !isMcx) {
            const isSectorSlug = Boolean(profitHunterService.resolveSectorMeta(symbol));
            const minuteBarsInRaw = raw.filter((r) => !r.isDailyMarker);
            const newestDay = raw.length ? raw[raw.length - 1].tday : 0;
            const newestWall = minuteBarsInRaw.length ? minuteBarsInRaw[minuteBarsInRaw.length - 1].t : 0;
            const nowIstWall = Math.floor(Date.now() / 1000) + IST_OFFSET_SEC;
            const istNow = new Date(nowIstWall * 1000);
            const todayIstDay = Math.floor(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) / 1000);
            const istDow = istNow.getUTCDay();
            const istMins = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();
            const isNseLiveHours = istDow >= 1 && istDow <= 5 && istMins >= 9 * 60 + 15 && istMins <= 15 * 60 + 40;
            const isLiveLagging =
                isNseLiveHours ||
                newestDay < todayIstDay ||
                (intradayMin != null && (minuteBarsInRaw.length === 0 || nowIstWall - newestWall > 60));
            const needsUpstoxFallback =
                isSectorSlug ||
                raw.length === 0 ||
                isLiveLagging ||
                (intradayMin == null && raw.length < 150);

            if (needsUpstoxFallback) {
                const upstoxBars = await profitHunterService.getTvRawBars(symbol, intradayMin != null).catch(() => []);
                if (upstoxBars.length > 0) {
                    if (intradayMin != null) {
                        if (minuteBarsInRaw.length > 0) {
                            // Merge per-minute (never drop an entire day of live_index_ticks!)
                            // so if Upstox lags 1–3 min intraday, live DB ticks fill those exact holes seamlessly.
                            const byMin = new Map();
                            for (const b of minuteBarsInRaw) byMin.set(b.t, b);
                            for (const b of upstoxBars) byMin.set(b.t, b);
                            raw = [...byMin.values()].sort((a, b) => a.t - b.t);
                        } else {
                            raw = upstoxBars;
                        }
                    } else {
                        // Daily/weekly/monthly: keep multi-year DB history, overwrite/append fresher Upstox days.
                        // raw can hold many minute rows per day (stored minutes + live
                        // ticks); fold each day into one candle first, otherwise only
                        // the day's LAST minute survived as that day's daily candle.
                        const byDay = new Map();
                        for (const b of raw) {
                            const g = byDay.get(b.tday);
                            if (!g) byDay.set(b.tday, { ...b, t: b.tday, isDailyMarker: true });
                            else {
                                g.h = Math.max(g.h, b.h);
                                g.l = Math.min(g.l, b.l);
                                g.c = b.c;
                                g.v = (g.v || 0) + (b.v || 0);
                            }
                        }
                        for (const b of upstoxBars) byDay.set(b.tday, b);
                        raw = [...byDay.values()].sort((a, b) => a.tday - b.tday);
                    }
                }
            }
        }

        // Attach REAL front-month Futures traded volume onto spot indices (which carry 0
        // spot volume from NSE/BSE) so Volume, Big Trades, VWAP & Order Flow render real data.
        if (!opt && !isMcx && INDEX_VOLUME_SYMBOLS.has(symbol)) {
            const volMap = await getIndexFrontFutureVolumeMap(symbol, intradayMin != null, fromDate, toDate);
            if (volMap && volMap.size > 0) {
                raw = raw.map((r) => {
                    if ((Number(r.v) || 0) > 0) return r;
                    const key = intradayMin != null ? r.t : r.tday;
                    const fv = volMap.get(key);
                    return fv > 0 ? { ...r, v: fv } : r;
                });
            }
        }

        let bars;
        if (intradayMin != null) {
            const step = intradayMin * 60;
            const anchorSec = isMcx ? 9 * 3600 : 9 * 3600 + 15 * 60; // 09:00 MCX / 09:15 NSE IST anchor
            const closeSec = opt && opt.right !== "FUT" ? 15 * 3600 + 45 * 60 : 15 * 3600 + 30 * 60;
            const minuteRows = raw.filter((r) => {
                if (r.isDailyMarker) return false;
                if (isMcx) return true;
                // Continuous NSE equity/spot trading ends at 15:29 IST (drop Upstox
                // post-close flat duplicate bars 15:30–15:38 and 15:39 auction print).
                // NSE/BSE options trade real closing-session candles through 15:44 IST.
                const secOfDay = ((r.t % 86400) + 86400) % 86400;
                return secOfDay >= anchorSec && secOfDay < closeSec;
            });
            bars = bucketize(minuteRows, (t) => {
                const dayBase = Math.floor(t / 86400) * 86400;
                const sinceOpen = Math.max(0, t - dayBase - anchorSec);
                return dayBase + anchorSec + Math.floor(sinceOpen / step) * step;
            });
        } else {
            const dailyRaw = bucketize(raw.map((r) => ({ ...r, t: r.tday })), (t) => t);
            // Strip trailing duplicate holiday/weekend 1D clone bars (e.g. Christmas Dec 25 echoing Dec 24 OHLC)
            const daily = [...dailyRaw];
            while (daily.length >= 2) {
                const last = daily[daily.length - 1];
                const prev = daily[daily.length - 2];
                const lastDow = new Date(last.time * 1000).getUTCDay();
                const isExactClone =
                    Math.abs(last.open - prev.open) < 0.001 &&
                    Math.abs(last.high - prev.high) < 0.001 &&
                    Math.abs(last.low - prev.low) < 0.001 &&
                    Math.abs(last.close - prev.close) < 0.001;
                const sameOrZeroVol =
                    (Number(last.volume) || 0) === 0 ||
                    Math.abs((Number(last.volume) || 0) - (Number(prev.volume) || 0)) < 0.001;
                if (lastDow === 0 || lastDow === 6 || (isExactClone && sameOrZeroVol)) {
                    daily.pop();
                } else {
                    break;
                }
            }
            const upperRes = resolution.toUpperCase();
            if (upperRes === "1D" || upperRes === "D") {
                bars = daily;
            } else if (upperRes === "1W" || upperRes === "W") {
                // bucket by the Monday of each week (UTC)
                bars = bucketize(
                    daily.map((b) => ({ o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume, t: b.time })),
                    (t) => t - ((Math.floor(t / 86400) + 3) % 7) * 86400
                );
            } else {
                // multi-month (1M, 3M, 6M, 12M)
                const monthSpan = Math.max(1, parseInt(upperRes, 10) || 1);
                bars = bucketize(
                    daily.map((b) => ({ o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume, t: b.time })),
                    (t) => {
                        const dt = new Date(t * 1000);
                        const absM = dt.getUTCFullYear() * 12 + dt.getUTCMonth();
                        const bucketM = Math.floor(absM / monthSpan) * monthSpan;
                        return Math.floor(Date.UTC(Math.floor(bucketM / 12), bucketM % 12, 1) / 1000);
                    }
                );
            }
        }

        // Intraday bars are keyed by IST wall clock; compare/emit in true epoch.
        const shift = intradayMin != null ? IST_OFFSET_SEC : 0;
        if (shift) bars = bars.map((b) => ({ ...b, time: b.time - shift }));
        const win = bars.filter((b) => b.time >= from && b.time <= to);
        if (win.length === 0) {
            // nextTime = the closest bar BEFORE this window, so the library
            // jumps back to it (e.g. a 1-minute chart opened pre-market or on
            // a weekend lands on the last session instead of "No data here").
            let prev = null;
            for (const b of bars) if (b.time < from) prev = b.time;
            if (prev == null && from > 0 && !isMcx) {
                const last = await lastBarTimeBefore(opt, symbol, epochToDateStr(from));
                prev = last == null ? null : intradayMin != null ? last.wall - IST_OFFSET_SEC : last.day;
            }
            return res.json(prev != null ? { s: "no_data", nextTime: prev } : { s: "no_data" });
        }
        res.json({
            s: "ok",
            t: win.map((b) => b.time),
            o: win.map((b) => round2(b.open)),
            h: win.map((b) => round2(b.high)),
            l: win.map((b) => round2(b.low)),
            c: win.map((b) => round2(b.close)),
            // Real traded volume only. Spot indices (NIFTY, BANKNIFTY, sectors)
            // have none, so they report 0 — this used to emit a made-up
            // range-based volume, which fed fake numbers into Volume, VWAP,
            // OBV, MFI, Volume Profile and every order-flow study.
            v: win.map((b) => ((b.volume || 0) > 0 ? Math.round(b.volume) : 0)),
        });
    } catch (e) {
        console.error("[tv/history]", e);
        res.status(500).json({ s: "error", errmsg: e.message });
    }
});

// GET /api/tv/orderflow-delta?symbol=&resolution=&from=&to=
// Serves real tick-classified Per-Candle Delta (Method 1: Upstox V3 Quote/Bid-Ask Rule +
// Lee-Ready mid-price fallback; Method 2: Tick Rule fallback) combined from finalized
// MySQL `order_flow_deltas` rows + live in-memory open buckets.
router.get("/orderflow-delta", async (req, res) => {
    try {
        const symbol = String(req.query.symbol || "").trim();
        const resolution = String(req.query.resolution || "5").trim();
        const fromSec = Number(req.query.from) || 0;
        const toSec = Number(req.query.to) || 0;
        if (!symbol) return res.status(400).json({ s: "error", errmsg: "symbol required" });
        const payload = await orderFlowDelta.getHistory(symbol, resolution, fromSec, toSec);
        res.json(payload);
    } catch (e) {
        console.error("[tv/orderflow-delta]", e);
        res.status(500).json({ s: "error", errmsg: e.message });
    }
});

router.resolveHumanOptionInput = resolveHumanOptionInput;
router.optionMinuteRows = optionMinuteRows;
router.futureMinuteRows = futureMinuteRows;
router.bucketize = bucketize;

module.exports = router;
