// services/futureHeatmapService.js — Real NSE Stock Futures (FUTSTK / STF) Heatmap service
// Primary baseline: Official NSE FO UDiFF Bhavcopy (single zip, persisted on disk,
// exact OpenInterest, ChngInOpnIntrst, ClsPric, PrvsClsgPric across all expiries).
// Live overlay: Upstox near/selected expiry market quotes (3 batched calls, no 429s).
// Final fallback: MySQL `futures_history`.
const fs = require("fs");
const path = require("path");
const AdmZip = require("adm-zip");
const db = require("../config/db");
const upstoxInstruments = require("./upstoxInstrumentMaster");

const UPSTOX_BASE = process.env.UPSTOX_API_BASE_URL || "https://api.upstox.com/v2";
const BASELINE_DISK_PATH = path.join(__dirname, "..", "data", "future-oi-baseline.json");
const CONTRACT_CACHE_TTL_MS = 60 * 60 * 1000; // 1h
const BASELINE_CACHE_TTL_MS = 4 * 60 * 60 * 1000; // 4h
const PAYLOAD_CACHE_TTL_MS = 10 * 1000; // 10s live quote cache

let cachedContracts = null;
let cachedContractsTs = 0;

let cachedBaseline = null; // { fetchedDayIst, ts, tradeDate, byTradingSymbol: { [ts]: {...} } }
let inflightBaseline = null;

const payloadCacheByExpiry = new Map();
const inflightByExpiry = new Map();

function classifyBuildupSlug(priceChgPct, oiChgPct) {
    if (priceChgPct > 0.05 && oiChgPct > 0) return "long_buildup";
    if (priceChgPct < -0.05 && oiChgPct > 0) return "short_buildup";
    if (priceChgPct > 0.05 && oiChgPct < 0) return "short_covering";
    if (priceChgPct < -0.05 && oiChgPct < 0) return "long_unwinding";
    return "neutral";
}

function istTodayStr() {
    return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function istDaysAgoStr(days) {
    const d = new Date(Date.now() - days * 86400000);
    return d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function parseCsvLine(line) {
    return line.split(",").map((cell) => cell.trim().replace(/^"(.*)"$/, "$1"));
}

async function loadFuturesContracts({ force = false } = {}) {
    if (!force && cachedContracts && Date.now() - cachedContractsTs < CONTRACT_CACHE_TTL_MS) {
        return cachedContracts;
    }

    const csvPath = await upstoxInstruments.downloadInstruments({ force });
    const text = fs.readFileSync(csvPath, "utf8");
    const lines = text.split("\n").filter((l) => l.trim().length > 0);
    if (!lines.length) throw new Error("Upstox instrument master is empty");

    const header = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
    const idx = {
        key: header.indexOf("instrument_key"),
        ts: header.indexOf("tradingsymbol"),
        name: header.indexOf("name"),
        last: header.indexOf("last_price"),
        expiry: header.indexOf("expiry"),
        lot: header.indexOf("lot_size"),
        type: header.indexOf("instrument_type"),
        exchange: header.indexOf("exchange"),
    };

    const byExpiry = new Map();
    for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        if (cols[idx.exchange] !== "NSE_FO") continue;
        if (cols[idx.type] !== "FUTSTK") continue;

        const tradingSymbol = cols[idx.ts] || "";
        const symbol = tradingSymbol.replace(/\d{2}[A-Z]{3}FUT$/, "").toUpperCase();
        const expiry = cols[idx.expiry] || "";
        const instrumentKey = cols[idx.key] || "";
        if (!symbol || !expiry || !instrumentKey) continue;

        if (!byExpiry.has(expiry)) byExpiry.set(expiry, []);
        byExpiry.get(expiry).push({
            symbol,
            tradingSymbol,
            name: cols[idx.name] || symbol,
            instrumentKey,
            expiry,
            lastPrice: Number(cols[idx.last]) || 0,
            lotSize: Number(cols[idx.lot]) || 1,
        });
    }

    const expiries = Array.from(byExpiry.keys()).sort();
    cachedContracts = { expiries, byExpiry };
    cachedContractsTs = Date.now();
    return cachedContracts;
}

function readDiskBaseline() {
    try {
        if (!fs.existsSync(BASELINE_DISK_PATH)) return null;
        const parsed = JSON.parse(fs.readFileSync(BASELINE_DISK_PATH, "utf8"));
        if (parsed && parsed.byTradingSymbol && Object.keys(parsed.byTradingSymbol).length > 0) {
            return parsed;
        }
    } catch {
        // Ignore corrupt disk cache and re-download
    }
    return null;
}

function writeDiskBaseline(obj) {
    try {
        const dir = path.dirname(BASELINE_DISK_PATH);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        const tmp = `${BASELINE_DISK_PATH}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(obj));
        fs.renameSync(tmp, BASELINE_DISK_PATH);
    } catch (err) {
        console.warn("[FutureHeatmap] Disk baseline save warning:", err.message);
    }
}

async function fetchNseFoBhavcopyBaseline() {
    const todayIst = istTodayStr();
    if (
        cachedBaseline &&
        cachedBaseline.fetchedDayIst === todayIst &&
        Date.now() - cachedBaseline.ts < BASELINE_CACHE_TTL_MS &&
        Object.keys(cachedBaseline.byTradingSymbol || {}).length > 0
    ) {
        return cachedBaseline;
    }

    if (!cachedBaseline) {
        const disk = readDiskBaseline();
        if (disk && disk.fetchedDayIst === todayIst && Date.now() - disk.ts < BASELINE_CACHE_TTL_MS) {
            cachedBaseline = disk;
            return cachedBaseline;
        }
    }

    if (inflightBaseline) return inflightBaseline;

    inflightBaseline = (async () => {
        // Walk back up to 10 days to find latest NSE FO UDiFF Bhavcopy zip
        for (let offset = 0; offset <= 10; offset++) {
            const dateStr = istDaysAgoStr(offset);
            const ymd = dateStr.replace(/-/g, "");
            const url = `https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${ymd}_F_0000.csv.zip`;
            try {
                const res = await fetch(url, {
                    headers: {
                        "User-Agent": "Mozilla/5.0",
                        Referer: "https://www.nseindia.com/",
                    },
                    signal: AbortSignal.timeout(12000),
                });
                if (!res.ok) continue;

                const buf = Buffer.from(await res.arrayBuffer());
                const zip = new AdmZip(buf);
                const entries = zip.getEntries();
                if (!entries.length) continue;

                const csv = entries[0].getData().toString("utf8");
                const lines = csv.split("\n").filter((l) => l.trim().length > 0);
                if (lines.length < 2) continue;

                const header = parseCsvLine(lines[0]).map((h) => h.trim());
                const col = {
                    tradDt: header.indexOf("TradDt"),
                    tp: header.indexOf("FinInstrmTp"),
                    sym: header.indexOf("TckrSymb"),
                    expiry: header.indexOf("XpryDt"),
                    name: header.indexOf("FinInstrmNm"),
                    cls: header.indexOf("ClsPric"),
                    last: header.indexOf("LastPric"),
                    prevCls: header.indexOf("PrvsClsgPric"),
                    oi: header.indexOf("OpnIntrst"),
                    chgOi: header.indexOf("ChngInOpnIntrst"),
                    vol: header.indexOf("TtlTradgVol"),
                    trfVal: header.indexOf("TtlTrfVal"),
                    lot: header.indexOf("NewBrdLotQty"),
                };
                if (col.tp === -1 || col.name === -1 || col.oi === -1) continue;

                const byTradingSymbol = {};
                let tradeDate = dateStr;

                for (let i = 1; i < lines.length; i++) {
                    const c = parseCsvLine(lines[i]);
                    if (c[col.tp] !== "STF") continue;

                    const tradingSymbol = c[col.name];
                    if (!tradingSymbol) continue;
                    const symbol = String(c[col.sym] || tradingSymbol.replace(/\d{2}[A-Z]{3}FUT$/, "")).toUpperCase();
                    const rowDate = c[col.tradDt] || dateStr;
                    tradeDate = rowDate;

                    const latestClose = Number(c[col.cls]) || Number(c[col.last]) || 0;
                    const prevClose = Number(c[col.prevCls]) || latestClose;
                    const latestOi = Number(c[col.oi]) || 0;
                    const chgOi = Number(c[col.chgOi]) || 0;
                    const prevOi = Math.max(0, latestOi - chgOi);
                    const lotSize = Number(c[col.lot]) || 1;
                    const latestVolume = (Number(c[col.vol]) || 0) * lotSize;
                    const latestTurnoverCr = Number(((Number(c[col.trfVal]) || 0) / 1e7).toFixed(2));

                    byTradingSymbol[tradingSymbol] = {
                        symbol,
                        tradingSymbol,
                        expiry: c[col.expiry] || "",
                        latestDate: rowDate,
                        latestClose,
                        prevClose,
                        latestOi,
                        chgOi,
                        prevOi,
                        latestVolume,
                        latestTurnoverCr,
                        lotSize,
                    };
                }

                if (Object.keys(byTradingSymbol).length > 0) {
                    const obj = {
                        fetchedDayIst: todayIst,
                        ts: Date.now(),
                        tradeDate,
                        byTradingSymbol,
                    };
                    cachedBaseline = obj;
                    writeDiskBaseline(obj);
                    return obj;
                }
            } catch {
                // Try earlier trading date
            }
        }

        // Fall back to stale disk cache if NSE archives are unreachable right now
        return readDiskBaseline() || { fetchedDayIst: todayIst, ts: 0, tradeDate: "", byTradingSymbol: {} };
    })();

    try {
        return await inflightBaseline;
    } finally {
        inflightBaseline = null;
    }
}

async function fetchJson(url, token, timeoutMs = 10000) {
    const res = await fetch(url, {
        headers: {
            Accept: "application/json",
            Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
        throw new Error(`Upstox HTTP ${res.status}`);
    }
    return res.json();
}

async function fetchLiveFuturesQuotes(contracts, token) {
    if (!token || !contracts.length) return new Map();
    const keys = contracts.map((c) => c.instrumentKey);
    const batches = [];
    for (let i = 0; i < keys.length; i += 100) {
        batches.push(keys.slice(i, i + 100));
    }

    const quoteByKey = new Map();
    await Promise.all(
        batches.map(async (batch) => {
            try {
                const url = `${UPSTOX_BASE}/market-quote/quotes?instrument_key=${encodeURIComponent(batch.join(","))}`;
                const body = await fetchJson(url, token, 12000);
                const entries = Object.values(body?.data || {});
                for (const q of entries) {
                    if (q?.instrument_token) {
                        quoteByKey.set(q.instrument_token, q);
                    }
                }
            } catch (err) {
                console.warn("[FutureHeatmap] Live quote batch warning:", err.message);
            }
        })
    );
    return quoteByKey;
}

function buildAggregates(results, { sectorMap = {}, metadataMap = {} } = {}) {
    let advances = 0;
    let declines = 0;
    let unchanged = 0;
    let longBuildup = 0;
    let shortBuildup = 0;
    let shortCovering = 0;
    let longUnwinding = 0;
    const sectorsBucket = new Map();

    for (const row of results) {
        if (row.priceChangePercent > 0.05) advances++;
        else if (row.priceChangePercent < -0.05) declines++;
        else unchanged++;

        if (row.buildup === "long_buildup") longBuildup++;
        else if (row.buildup === "short_buildup") shortBuildup++;
        else if (row.buildup === "short_covering") shortCovering++;
        else if (row.buildup === "long_unwinding") longUnwinding++;

        const secName = row.sector || sectorMap[row.symbol]?.sector || metadataMap[row.symbol]?.sector || "Equities";
        if (!sectorsBucket.has(secName)) {
            sectorsBucket.set(secName, { sector: secName, count: 0, totalChg: 0, advances: 0, declines: 0 });
        }
        const sec = sectorsBucket.get(secName);
        sec.count++;
        sec.totalChg += row.priceChangePercent;
        if (row.priceChangePercent > 0.05) sec.advances++;
        else if (row.priceChangePercent < -0.05) sec.declines++;
    }

    const sectors = Array.from(sectorsBucket.values())
        .map((s) => ({
            sector: s.sector,
            count: s.count,
            advances: s.advances,
            declines: s.declines,
            avgChange: s.count > 0 ? Number((s.totalChg / s.count).toFixed(2)) : 0,
        }))
        .sort((a, b) => Math.abs(b.avgChange) - Math.abs(a.avgChange));

    const tabCounts = {
        all: results.length,
        turnover: results.length,
        top_gainers: results.filter((r) => r.priceChangePercent >= 0).length,
        top_losers: results.filter((r) => r.priceChangePercent < 0).length,
        oi_gainers: results.filter((r) => r.oiChangePercent >= 0).length,
        oi_losers: results.filter((r) => r.oiChangePercent < 0).length,
        long_buildup: longBuildup,
        short_buildup: shortBuildup,
        short_covering: shortCovering,
        long_unwinding: longUnwinding,
    };

    return {
        summary: {
            totalContracts: results.length,
            advances,
            declines,
            unchanged,
            longBuildup,
            shortBuildup,
            shortCovering,
            longUnwinding,
        },
        tabCounts,
        sectors,
    };
}

async function fetchDbFallbackHeatmap(metadataMap = {}, sectorMap = {}) {
    const rows = await db.query(`
        SELECT symbol, expiry, trade_date, close, oi, day_rank
        FROM (
            SELECT fh.symbol, fh.expiry, fh.trade_date, fh.close, fh.oi,
                   ROW_NUMBER() OVER (PARTITION BY fh.symbol, fh.trade_date ORDER BY fh.trade_time DESC) AS rn,
                   DENSE_RANK() OVER (PARTITION BY fh.symbol ORDER BY fh.trade_date DESC) AS day_rank
            FROM futures_history fh
            INNER JOIN (
                SELECT symbol, expiry, MAX(trade_date) AS last_date
                FROM futures_history
                GROUP BY symbol, expiry
            ) latest ON latest.symbol = fh.symbol AND latest.expiry = fh.expiry
                AND latest.last_date = (SELECT MAX(d2.last_date) FROM (
                    SELECT symbol, expiry, MAX(trade_date) AS last_date FROM futures_history GROUP BY symbol, expiry
                ) d2 WHERE d2.symbol = fh.symbol)
        ) ranked
        WHERE rn = 1 AND day_rank IN (1, 2)
        ORDER BY symbol, day_rank
    `);

    const bySymbol = {};
    for (const r of Array.isArray(rows) ? rows : []) {
        if (!bySymbol[r.symbol]) bySymbol[r.symbol] = {};
        bySymbol[r.symbol][r.day_rank] = r;
    }

    const results = [];
    for (const [symbol, days] of Object.entries(bySymbol)) {
        const latest = days[1];
        const prev = days[2];
        if (!latest || !prev || !prev.close || !prev.oi) continue;

        const priceChangePercent = Number((((latest.close - prev.close) / prev.close) * 100).toFixed(2));
        const oiChangePercent = Number((((latest.oi - prev.oi) / prev.oi) * 100).toFixed(2));
        const sectorMeta = sectorMap[symbol] || {};
        const meta = metadataMap[symbol] || {};

        results.push({
            symbol,
            tradingSymbol: symbol,
            name: meta.name || symbol,
            sector: sectorMeta.sector || meta.sector || "Indices",
            mcapTier: meta.mcapTier || "Index Futures",
            expiry: latest.expiry,
            tradeDate: latest.trade_date,
            price: Number(latest.close),
            prevClose: Number(prev.close),
            priceChangePercent,
            oi: Number(latest.oi),
            prevOi: Number(prev.oi),
            oiChange: Number(latest.oi) - Number(prev.oi),
            oiChangePercent,
            volume: 0,
            turnover: 0,
            lotSize: 1,
            buildup: classifyBuildupSlug(priceChangePercent, oiChangePercent),
        });
    }

    const agg = buildAggregates(results, { sectorMap, metadataMap });
    return {
        status: "success",
        source: "futures_history (Stored EOD Futures Snapshot)",
        isLive: false,
        timestamp: new Date().toISOString(),
        expiry: results[0]?.expiry || "",
        availableExpiries: [],
        tradeDate: results[0]?.tradeDate || "",
        ...agg,
        results,
    };
}

async function getFutureHeatmapPayload({ expiry: requestedExpiry = "", sectorMap = {}, metadataMap = {} } = {}) {
    const token = process.env.UPSTOX_ACCESS_TOKEN;
    const now = Date.now();

    let contractsData;
    try {
        contractsData = await loadFuturesContracts();
    } catch (err) {
        console.warn("[FutureHeatmap] Failed loading Upstox instruments, falling back to DB:", err.message);
        return fetchDbFallbackHeatmap(metadataMap, sectorMap);
    }

    const availableExpiries = contractsData.expiries;
    if (!availableExpiries.length) {
        return fetchDbFallbackHeatmap(metadataMap, sectorMap);
    }

    const activeExpiry =
        requestedExpiry && contractsData.byExpiry.has(requestedExpiry) ? requestedExpiry : availableExpiries[0];

    const cached = payloadCacheByExpiry.get(activeExpiry);
    if (cached && now - cached.ts < PAYLOAD_CACHE_TTL_MS) {
        return cached.payload;
    }

    if (inflightByExpiry.has(activeExpiry)) {
        return inflightByExpiry.get(activeExpiry);
    }

    const promise = (async () => {
        const contracts = contractsData.byExpiry.get(activeExpiry) || [];
        const [baselineObj, quoteByKey] = await Promise.all([
            fetchNseFoBhavcopyBaseline(),
            fetchLiveFuturesQuotes(contracts, token),
        ]);
        const baselineMap = baselineObj?.byTradingSymbol || {};

        const results = [];
        let tradeDate = baselineObj?.tradeDate || "";

        for (const c of contracts) {
            const q = quoteByKey.get(c.instrumentKey);
            const base = baselineMap[c.tradingSymbol];

            const price = Number(q?.last_price ?? base?.latestClose ?? c.lastPrice) || 0;
            if (price <= 0) continue;

            const quoteOi = Number(q?.oi) || 0;
            const oi = quoteOi > 0 ? quoteOi : Number(base?.latestOi) || 0;

            const lastTradeDateStr = q?.last_trade_time
                ? new Date(Number(q.last_trade_time)).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
                : "";
            const isSameCompletedDay =
                Boolean(base?.latestDate) && (!lastTradeDateStr || lastTradeDateStr <= base.latestDate);

            // Live intraday session: compare quote against yesterday's NSE FO close/OI.
            // Closed/weekend session: compare quote/settlement against previous session close/OI.
            const netChange = Number(q?.net_change);
            let prevClose = isSameCompletedDay ? base?.prevClose || 0 : base?.latestClose || 0;
            if ((!prevClose || prevClose <= 0) && Number.isFinite(netChange)) {
                prevClose = price - netChange;
            }
            if (!prevClose || prevClose <= 0) {
                prevClose = Number(q?.ohlc?.close) || price;
            }

            const prevOi = isSameCompletedDay ? base?.prevOi || 0 : base?.latestOi || 0;

            const priceChangePercent =
                prevClose > 0 ? Number((((price - prevClose) / prevClose) * 100).toFixed(2)) : 0;

            let oiChange = 0;
            if (isSameCompletedDay && base?.chgOi !== undefined && oi === base?.latestOi) {
                oiChange = base.chgOi;
            } else if (prevOi > 0 && oi > 0) {
                oiChange = oi - prevOi;
            } else if (isSameCompletedDay && base?.chgOi !== undefined) {
                oiChange = base.chgOi;
            }

            const oiChangePercent =
                prevOi > 0 ? Number(((oiChange / prevOi) * 100).toFixed(2)) : 0;

            const volume = Number(q?.volume ?? base?.latestVolume) || 0;
            const turnover =
                volume > 0 ? Number(((price * volume) / 10000000).toFixed(2)) : Number(base?.latestTurnoverCr) || 0;
            const rowDate = lastTradeDateStr || base?.latestDate || istTodayStr();
            if (!tradeDate || rowDate > tradeDate) tradeDate = rowDate;

            const sectorMeta = sectorMap[c.symbol] || {};
            const meta = metadataMap[c.symbol] || {};

            results.push({
                symbol: c.symbol,
                tradingSymbol: c.tradingSymbol,
                name: c.name || meta.name || c.symbol,
                sector: sectorMeta.sector || meta.sector || "Equities",
                mcapTier: meta.mcapTier || "F&O Stock",
                expiry: activeExpiry,
                tradeDate: rowDate,
                price,
                prevClose: Number(prevClose.toFixed(2)),
                priceChangePercent,
                oi,
                prevOi,
                oiChange,
                oiChangePercent,
                volume,
                turnover,
                lotSize: base?.lotSize || c.lotSize,
                buildup: classifyBuildupSlug(priceChangePercent, oiChangePercent),
            });
        }

        if (results.length === 0) {
            return fetchDbFallbackHeatmap(metadataMap, sectorMap);
        }

        const agg = buildAggregates(results, { sectorMap, metadataMap });
        const payload = {
            status: "success",
            source: `NSE F&O Bhavcopy + Upstox Futures (${activeExpiry} expiry)`,
            isLive: Boolean(quoteByKey.size > 0),
            timestamp: new Date().toISOString(),
            expiry: activeExpiry,
            availableExpiries,
            tradeDate,
            ...agg,
            results,
        };

        payloadCacheByExpiry.set(activeExpiry, { ts: Date.now(), payload });
        return payload;
    })();

    inflightByExpiry.set(activeExpiry, promise);
    try {
        return await promise;
    } finally {
        inflightByExpiry.delete(activeExpiry);
    }
}

module.exports = {
    getFutureHeatmapPayload,
};
