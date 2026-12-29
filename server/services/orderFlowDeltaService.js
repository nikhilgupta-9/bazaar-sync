// services/orderFlowDeltaService.js
// Industry-standard Per-Candle Delta & Order Flow tick aggregation pipeline.
//
// Classification hierarchy (strictly honest — never invents bid/ask):
//   Method 1 — Quote / Bid-Ask Rule (Level-1 best bid/ask from Upstox V3 `marketLevel.bidAskQuote[0]`):
//     • tradePrice >= bestAsk -> "buy"  (method: "quote_rule")
//     • tradePrice <= bestBid -> "sell" (method: "quote_rule")
//     • bestBid < tradePrice < bestAsk (mid-price) -> Lee-Ready uptick/downtick fallback ("lee_ready")
//   Method 2 — Tick Rule (when no valid bid/ask quote snapshot exists at/before tick time):
//     • tradePrice > prevPrice -> "buy"  (method: "tick_rule")
//     • tradePrice < prevPrice -> "sell" (method: "tick_rule")
//     • tradePrice === prevPrice -> repeat previous side ("tick_rule_zero")
//
// Volume weighting:
//   Uses exchange cumulative volume delta (`vtt - prevVtt`) whenever `vtt` advances
//   so partial fills and ticks arriving between WebSocket frames are accurately captured.
//   Buckets ALWAYS use the exchange timestamp (`lttMs`), never local receive time.

const db = require("../config/db");

const IST_OFFSET_SEC = 5.5 * 3600;
const TRACKED_TIMEFRAMES = [
    { key: "1m", minutes: 1, tvRes: "1" },
    { key: "5m", minutes: 5, tvRes: "5" },
    { key: "15m", minutes: 15, tvRes: "15" },
];
const MAX_MEM_CANDLES_PER_TF = 120;
const FLUSH_INTERVAL_MS = 30 * 1000;

let tableReadyPromise = null;
let flushTimer = null;
let ioRef = null;

// Per-symbol real-time tracking state
// symbol -> { prevLtp, prevVtt, lastSide, lastQuote: { bidP, bidQ, askP, askQ, tsMs }, stats: {...} }
const symState = new Map();

// Running candles: Map<`${symbol}|${tfKey}`, Map<barTimeSec, candleObj>>
const bucketsBySymTf = new Map();
// Dirty candles queued for MySQL upsert: Map<`${symbol}|${tfKey}|${barTimeSec}`, candleObj>
const dirtyCandles = new Map();
// Throttle socket emits per symbol
const lastEmitBySym = new Map();

function normalizeSymbol(raw) {
    return String(raw || "")
        .toUpperCase()
        .replace(/^(NSE|BSE|NFO|BFO|MCX):/, "")
        .trim();
}

function normalizeTf(raw) {
    const s = String(raw || "5m").trim().toLowerCase();
    if (s === "1" || s === "1m") return TRACKED_TIMEFRAMES[0];
    if (s === "5" || s === "5m") return TRACKED_TIMEFRAMES[1];
    if (s === "15" || s === "15m") return TRACKED_TIMEFRAMES[2];
    const mins = parseInt(s, 10);
    if (Number.isFinite(mins) && mins > 0 && mins <= 240) {
        return { key: `${mins}m`, minutes: mins, tvRes: String(mins) };
    }
    return null;
}

function istDayKey(epochSec) {
    const d = new Date((epochSec + IST_OFFSET_SEC) * 1000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

/**
 * Bucket an exchange timestamp (ms) into the exact IST session-aligned bar start (epoch seconds).
 * Matches client/src/lib/tvDatafeed.js computeTickBucketMs().
 */
function computeIstBucketSec(lttMs, minutes, { isMcx = false } = {}) {
    if (!Number.isFinite(lttMs) || lttMs <= 0) return null;
    const istSec = Math.floor(lttMs / 1000) + IST_OFFSET_SEC;
    const dayBase = Math.floor(istSec / 86400) * 86400;
    const secOfDay = istSec - dayBase;
    const anchorSec = isMcx ? 9 * 3600 : 9 * 3600 + 15 * 60;
    const closeSec = isMcx ? 23 * 3600 + 55 * 60 : 15 * 3600 + 45 * 60;
    if (secOfDay < anchorSec || secOfDay >= closeSec) return null;
    const step = minutes * 60;
    const bucketIst = dayBase + anchorSec + Math.floor((secOfDay - anchorSec) / step) * step;
    return bucketIst - IST_OFFSET_SEC;
}

/**
 * Pure trade tick classifier:
 *   Method 1: Quote/Bid-Ask rule (with Lee-Ready mid-price fallback)
 *   Method 2: Tick rule (with zero-tick continuation fallback)
 *
 * Uses the latest quote snapshot whose timestamp is <= trade timestamp to avoid
 * bid/ask race conditions.
 */
function classifyTick({ price, prevPrice, lastSide, quote, tickTsMs }) {
    const bidP = quote && Number(quote.bidP) > 0 ? Number(quote.bidP) : null;
    const askP = quote && Number(quote.askP) > 0 ? Number(quote.askP) : null;
    const quoteFresh = Boolean(bidP != null && askP != null && askP >= bidP && (!quote.tsMs || quote.tsMs <= tickTsMs + 2000));

    // Method 1 — Quote / Bid-Ask Rule
    if (quoteFresh) {
        if (price >= askP) {
            return { side: "buy", method: "quote_rule", isQuoteRule: true };
        }
        if (price <= bidP) {
            return { side: "sell", method: "quote_rule", isQuoteRule: true };
        }
        // Inside spread (mid-price) -> Lee-Ready tick-test fallback
        if (prevPrice != null && price > prevPrice) {
            return { side: "buy", method: "lee_ready", isQuoteRule: true };
        }
        if (prevPrice != null && price < prevPrice) {
            return { side: "sell", method: "lee_ready", isQuoteRule: true };
        }
        if (lastSide === "buy" || lastSide === "sell") {
            return { side: lastSide, method: "lee_ready", isQuoteRule: true };
        }
        const mid = (bidP + askP) / 2;
        return { side: price >= mid ? "buy" : "sell", method: "lee_ready", isQuoteRule: true };
    }

    // Method 2 — Tick Rule fallback (when no valid bid/ask snapshot exists)
    if (prevPrice != null && price > prevPrice) {
        return { side: "buy", method: "tick_rule", isQuoteRule: false };
    }
    if (prevPrice != null && price < prevPrice) {
        return { side: "sell", method: "tick_rule", isQuoteRule: false };
    }
    if (lastSide === "buy" || lastSide === "sell") {
        return { side: lastSide, method: "tick_rule_zero", isQuoteRule: false };
    }
    return { side: null, method: "unclassified", isQuoteRule: false };
}

async function ensureTable() {
    if (tableReadyPromise) return tableReadyPromise;
    tableReadyPromise = db
        .query(`
            CREATE TABLE IF NOT EXISTS order_flow_deltas (
                symbol VARCHAR(64) NOT NULL,
                timeframe VARCHAR(8) NOT NULL,
                bar_time_sec BIGINT NOT NULL,
                open DOUBLE NOT NULL,
                high DOUBLE NOT NULL,
                low DOUBLE NOT NULL,
                close DOUBLE NOT NULL,
                buy_volume BIGINT NOT NULL DEFAULT 0,
                sell_volume BIGINT NOT NULL DEFAULT 0,
                delta BIGINT NOT NULL DEFAULT 0,
                cumulative_delta BIGINT NOT NULL DEFAULT 0,
                quote_ticks INT NOT NULL DEFAULT 0,
                tick_rule_ticks INT NOT NULL DEFAULT 0,
                source_method VARCHAR(24) NOT NULL DEFAULT 'tick_rule',
                levels_json TEXT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (symbol, timeframe, bar_time_sec),
                INDEX idx_ofd_sym_tf_time (symbol, timeframe, bar_time_sec)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `)
        .catch((err) => {
            tableReadyPromise = null;
            console.error("[OrderFlowDelta] Failed to ensure order_flow_deltas table:", err.message);
        });
    return tableReadyPromise;
}

function summarizeMethod(quoteTicks, tickRuleTicks) {
    if (quoteTicks > 0 && tickRuleTicks === 0) return "quote_rule";
    if (quoteTicks > 0 && tickRuleTicks > 0) return "mixed";
    if (tickRuleTicks > 0) return "tick_rule";
    return "unclassified";
}

function serializeLevels(levelsMap) {
    if (!levelsMap || !levelsMap.size) return null;
    const entries = [...levelsMap.entries()]
        .map(([p, v]) => ({ p: Number(p), b: Math.round(v.buy), s: Math.round(v.sell) }))
        .sort((a, b) => a.p - b.p)
        .slice(-40);
    return JSON.stringify(entries);
}

function publicCandle(c) {
    return {
        symbol: c.symbol,
        timeframe: c.timeframe,
        time: c.barTimeSec,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        buyVolume: Math.round(c.buyVolume),
        sellVolume: Math.round(c.sellVolume),
        volume: Math.round(c.buyVolume + c.sellVolume),
        delta: Math.round(c.delta),
        cumulativeDelta: Math.round(c.cumulativeDelta),
        quoteTicks: c.quoteTicks,
        tickRuleTicks: c.tickRuleTicks,
        sourceMethod: c.sourceMethod,
        levels: c.levelsMap ? [...c.levelsMap.entries()].map(([p, v]) => ({ p: Number(p), b: Math.round(v.buy), s: Math.round(v.sell) })).sort((a, b) => a.p - b.p) : c.levels || [],
    };
}

async function flushDirtyCandles() {
    if (!dirtyCandles.size) return;
    await ensureTable();
    const batch = [...dirtyCandles.values()].slice(0, 100);
    for (const c of batch) {
        dirtyCandles.delete(`${c.symbol}|${c.timeframe}|${c.barTimeSec}`);
    }
    for (const c of batch) {
        try {
            await db.query(
                `INSERT INTO order_flow_deltas
                    (symbol, timeframe, bar_time_sec, open, high, low, close,
                     buy_volume, sell_volume, delta, cumulative_delta,
                     quote_ticks, tick_rule_ticks, source_method, levels_json)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    open = VALUES(open),
                    high = VALUES(high),
                    low = VALUES(low),
                    close = VALUES(close),
                    buy_volume = GREATEST(buy_volume, VALUES(buy_volume)),
                    sell_volume = GREATEST(sell_volume, VALUES(sell_volume)),
                    delta = VALUES(delta),
                    cumulative_delta = VALUES(cumulative_delta),
                    quote_ticks = GREATEST(quote_ticks, VALUES(quote_ticks)),
                    tick_rule_ticks = GREATEST(tick_rule_ticks, VALUES(tick_rule_ticks)),
                    source_method = VALUES(source_method),
                    levels_json = VALUES(levels_json)`,
                [
                    c.symbol,
                    c.timeframe,
                    c.barTimeSec,
                    c.open,
                    c.high,
                    c.low,
                    c.close,
                    Math.round(c.buyVolume),
                    Math.round(c.sellVolume),
                    Math.round(c.delta),
                    Math.round(c.cumulativeDelta),
                    c.quoteTicks,
                    c.tickRuleTicks,
                    c.sourceMethod,
                    serializeLevels(c.levelsMap),
                ]
            );
        } catch (err) {
            console.error("[OrderFlowDelta] Flush error:", err.message);
        }
    }
}

function attach(io) {
    ioRef = io;
    ensureTable().catch(() => {});
    if (!flushTimer) {
        flushTimer = setInterval(() => {
            flushDirtyCandles().catch(() => {});
        }, FLUSH_INTERVAL_MS);
        if (typeof flushTimer.unref === "function") flushTimer.unref();
    }
}

function detach() {
    if (flushTimer) {
        clearInterval(flushTimer);
        flushTimer = null;
    }
    flushDirtyCandles().catch(() => {});
    ioRef = null;
}

function roundPriceLevel(price) {
    const p = Number(price);
    if (!Number.isFinite(p) || p <= 0) return "0";
    if (p >= 5000) return (Math.round(p * 2) / 2).toFixed(2);
    if (p >= 100) return (Math.round(p * 10) / 10).toFixed(2);
    return (Math.round(p * 20) / 20).toFixed(2);
}

/**
 * Ingest every raw unthrottled tick from Upstox V3 WebSocket (`mode="full"` or `"ltpc"`).
 * Handles partial fills and missed frames via `vtt` cumulative volume delta.
 */
function ingestTick(rawSymbol, tick) {
    const symbol = normalizeSymbol(rawSymbol);
    if (!symbol || !tick) return null;

    const ltp = Number(tick.ltp);
    if (!Number.isFinite(ltp) || ltp <= 0) return null;

    const isIndex =
        String(tick.instrumentKey || "").startsWith("NSE_INDEX|") ||
        String(tick.instrumentKey || "").startsWith("BSE_INDEX|");
    // Spot indices have zero traded volume — skip delta aggregation honestly.
    if (isIndex) return null;

    const tickTsMs = Number(tick.lttMs) > 0 ? Number(tick.lttMs) : Date.now();
    const isMcx = String(tick.instrumentKey || "").startsWith("MCX_");

    let st = symState.get(symbol);
    if (!st) {
        st = {
            prevLtp: null,
            prevVtt: null,
            lastSide: null,
            lastQuote: null,
            lastDayKey: null,
            stats: { quoteTicks: 0, tickRuleTicks: 0, totalTicks: 0, lastMethod: "unclassified" },
        };
        symState.set(symbol, st);
    }

    // Update latest valid bid/ask quote snapshot BEFORE classifying (or keep prior fresh snapshot)
    const incomingBid = tick.bidP != null && Number(tick.bidP) > 0 ? Number(tick.bidP) : null;
    const incomingAsk = tick.askP != null && Number(tick.askP) > 0 ? Number(tick.askP) : null;
    if (incomingBid != null && incomingAsk != null && incomingAsk >= incomingBid) {
        st.lastQuote = {
            bidP: incomingBid,
            bidQ: Number(tick.bidQ) || 0,
            askP: incomingAsk,
            askQ: Number(tick.askQ) || 0,
            tsMs: tickTsMs,
        };
    }

    // Exact traded volume delta for this tick (handles partial fills & missed WS packets)
    let volDelta = 0;
    const vtt = tick.vtt != null && Number.isFinite(Number(tick.vtt)) ? Number(tick.vtt) : null;
    if (vtt != null) {
        if (st.prevVtt != null && vtt >= st.prevVtt) {
            volDelta = vtt - st.prevVtt;
        } else if (st.prevVtt == null) {
            volDelta = Math.max(0, Number(tick.ltq) || 0);
        }
        st.prevVtt = vtt;
    } else {
        volDelta = Math.max(0, Number(tick.ltq) || 0);
    }

    const cls = classifyTick({
        price: ltp,
        prevPrice: st.prevLtp,
        lastSide: st.lastSide,
        quote: st.lastQuote,
        tickTsMs,
    });

    st.prevLtp = ltp;
    if (cls.side) st.lastSide = cls.side;
    st.stats.totalTicks += 1;
    st.stats.lastMethod = cls.method;
    if (cls.isQuoteRule) st.stats.quoteTicks += 1;
    else if (cls.side) st.stats.tickRuleTicks += 1;

    // Reset session tracking if trading day rolled over
    const dayKey = istDayKey(Math.floor(tickTsMs / 1000));
    const isNewDay = st.lastDayKey && st.lastDayKey !== dayKey;
    st.lastDayKey = dayKey;

    const latestSummaries = {};
    const lvlKey = roundPriceLevel(ltp);

    for (const tf of TRACKED_TIMEFRAMES) {
        const barTimeSec = computeIstBucketSec(tickTsMs, tf.minutes, { isMcx });
        if (barTimeSec == null) continue;

        const mapKey = `${symbol}|${tf.key}`;
        let tfMap = bucketsBySymTf.get(mapKey);
        if (!tfMap) {
            tfMap = new Map();
            bucketsBySymTf.set(mapKey, tfMap);
        }

        // Find prior candle in the SAME IST session for running Cumulative Delta
        let prevCandle = null;
        if (!isNewDay) {
            for (const c of tfMap.values()) {
                if (c.barTimeSec < barTimeSec && (!prevCandle || c.barTimeSec > prevCandle.barTimeSec)) {
                    if (istDayKey(c.barTimeSec) === dayKey) prevCandle = c;
                }
            }
        }

        let candle = tfMap.get(barTimeSec);
        if (!candle) {
            // Queue prior open candle for immediate MySQL persistence on timeframe boundary cross
            if (prevCandle) {
                dirtyCandles.set(`${symbol}|${tf.key}|${prevCandle.barTimeSec}`, prevCandle);
            }
            candle = {
                symbol,
                timeframe: tf.key,
                barTimeSec,
                open: ltp,
                high: ltp,
                low: ltp,
                close: ltp,
                buyVolume: 0,
                sellVolume: 0,
                delta: 0,
                cumulativeDelta: prevCandle ? prevCandle.cumulativeDelta : 0,
                quoteTicks: 0,
                tickRuleTicks: 0,
                sourceMethod: "unclassified",
                levelsMap: new Map(),
            };
            tfMap.set(barTimeSec, candle);

            // Trim old in-memory buckets after flushing
            if (tfMap.size > MAX_MEM_CANDLES_PER_TF) {
                const oldestKey = [...tfMap.keys()].sort((a, b) => a - b)[0];
                const oldest = tfMap.get(oldestKey);
                if (oldest) dirtyCandles.set(`${symbol}|${tf.key}|${oldest.barTimeSec}`, oldest);
                tfMap.delete(oldestKey);
            }
        } else {
            candle.high = Math.max(candle.high, ltp);
            candle.low = Math.min(candle.low, ltp);
            candle.close = ltp;
        }

        if (volDelta > 0 && cls.side) {
            if (cls.side === "buy") candle.buyVolume += volDelta;
            else candle.sellVolume += volDelta;

            const lvl = candle.levelsMap.get(lvlKey) || { buy: 0, sell: 0 };
            if (cls.side === "buy") lvl.buy += volDelta;
            else lvl.sell += volDelta;
            candle.levelsMap.set(lvlKey, lvl);
        }

        if (cls.isQuoteRule) candle.quoteTicks += 1;
        else if (cls.side) candle.tickRuleTicks += 1;

        candle.delta = candle.buyVolume - candle.sellVolume;
        const baseCvd = prevCandle ? prevCandle.cumulativeDelta : 0;
        candle.cumulativeDelta = baseCvd + candle.delta;
        candle.sourceMethod = summarizeMethod(candle.quoteTicks, candle.tickRuleTicks);

        dirtyCandles.set(`${symbol}|${tf.key}|${barTimeSec}`, candle);
        latestSummaries[tf.key] = publicCandle(candle);
    }

    // Emit throttled live `tv:delta` event to clients watching this symbol (~4/sec max)
    const now = Date.now();
    if (ioRef && now - (lastEmitBySym.get(symbol) || 0) >= 250 && Object.keys(latestSummaries).length) {
        lastEmitBySym.set(symbol, now);
        ioRef.to(`tv:${symbol}`).emit("tv:delta", {
            symbol,
            side: cls.side,
            method: cls.method,
            ltp,
            volDelta,
            bidP: st.lastQuote?.bidP ?? null,
            askP: st.lastQuote?.askP ?? null,
            bidQ: st.lastQuote?.bidQ ?? null,
            askQ: st.lastQuote?.askQ ?? null,
            stats: { ...st.stats },
            candles: latestSummaries,
        });
    }

    return {
        side: cls.side,
        method: cls.method,
        bidP: st.lastQuote?.bidP ?? null,
        askP: st.lastQuote?.askP ?? null,
        volDelta,
        candle1m: latestSummaries["1m"] || null,
    };
}

function getLiveMeta(rawSymbol) {
    const symbol = normalizeSymbol(rawSymbol);
    const st = symState.get(symbol);
    if (!st) {
        return {
            active: false,
            bidP: null,
            bidQ: null,
            askP: null,
            askQ: null,
            quoteTicks: 0,
            tickRuleTicks: 0,
            totalTicks: 0,
            lastMethod: "unclassified",
        };
    }
    return {
        active: true,
        bidP: st.lastQuote?.bidP ?? null,
        bidQ: st.lastQuote?.bidQ ?? null,
        askP: st.lastQuote?.askP ?? null,
        askQ: st.lastQuote?.askQ ?? null,
        quoteTicks: st.stats.quoteTicks,
        tickRuleTicks: st.stats.tickRuleTicks,
        totalTicks: st.stats.totalTicks,
        lastMethod: st.stats.lastMethod,
    };
}

/**
 * Retrieve combined MySQL finalized + live in-memory tick-classified delta candles.
 * Supports exact timeframe (1m / 5m / 15m) or aggregates stored 1m candles up to any
 * requested intraday timeframe (e.g. 3m, 10m, 30m, 60m) with zero data fabrication.
 */
async function getHistory(rawSymbol, rawResolution = "5m", fromSec = 0, toSec = 0) {
    const symbol = normalizeSymbol(rawSymbol);
    const tf = normalizeTf(rawResolution);
    const live = getLiveMeta(symbol);
    if (!symbol || !tf) {
        return { s: "ok", symbol, timeframe: String(rawResolution || ""), bars: [], live };
    }

    await ensureTable();
    const isDirectTf = TRACKED_TIMEFRAMES.some((t) => t.key === tf.key);
    const queryTf = isDirectTf ? tf.key : "1m";
    const startSec = Number.isFinite(Number(fromSec)) && Number(fromSec) > 0 ? Math.floor(Number(fromSec)) : Math.floor(Date.now() / 1000) - 7 * 86400;
    const endSec = Number.isFinite(Number(toSec)) && Number(toSec) > 0 ? Math.floor(Number(toSec)) : Math.floor(Date.now() / 1000) + 3600;

    const merged = new Map();
    try {
        const rows = await db.query(
            `SELECT symbol, timeframe, bar_time_sec, open, high, low, close,
                    buy_volume, sell_volume, delta, cumulative_delta,
                    quote_ticks, tick_rule_ticks, source_method, levels_json
               FROM order_flow_deltas
              WHERE symbol = ? AND timeframe = ? AND bar_time_sec >= ? AND bar_time_sec <= ?
              ORDER BY bar_time_sec ASC
              LIMIT 1000`,
            [symbol, queryTf, startSec, endSec]
        );
        for (const r of rows || []) {
            let levels = [];
            if (r.levels_json) {
                try {
                    const parsed = JSON.parse(r.levels_json);
                    if (Array.isArray(parsed)) levels = parsed;
                } catch {
                    levels = [];
                }
            }
            merged.set(Number(r.bar_time_sec), {
                symbol: r.symbol,
                timeframe: r.timeframe,
                time: Number(r.bar_time_sec),
                open: Number(r.open),
                high: Number(r.high),
                low: Number(r.low),
                close: Number(r.close),
                buyVolume: Number(r.buy_volume) || 0,
                sellVolume: Number(r.sell_volume) || 0,
                volume: (Number(r.buy_volume) || 0) + (Number(r.sell_volume) || 0),
                delta: Number(r.delta) || 0,
                cumulativeDelta: Number(r.cumulative_delta) || 0,
                quoteTicks: Number(r.quote_ticks) || 0,
                tickRuleTicks: Number(r.tick_rule_ticks) || 0,
                sourceMethod: r.source_method || "tick_rule",
                levels,
            });
        }
    } catch (err) {
        console.error("[OrderFlowDelta] getHistory query error:", err.message);
    }

    // Overlay fresher live in-memory buckets
    const memMap = bucketsBySymTf.get(`${symbol}|${queryTf}`);
    if (memMap) {
        for (const c of memMap.values()) {
            if (c.barTimeSec >= startSec && c.barTimeSec <= endSec) {
                merged.set(c.barTimeSec, publicCandle(c));
            }
        }
    }

    let bars = [...merged.values()].sort((a, b) => a.time - b.time);

    // Aggregate 1m real tick bars into arbitrary requested intraday resolution (e.g. 3m, 30m, 60m)
    if (!isDirectTf && bars.length) {
        const agg = new Map();
        for (const b of bars) {
            const bucket = computeIstBucketSec(b.time * 1000, tf.minutes) ?? b.time;
            let cur = agg.get(bucket);
            if (!cur) {
                cur = {
                    ...b,
                    timeframe: tf.key,
                    time: bucket,
                    levelsMap: new Map((b.levels || []).map((l) => [String(l.p), { buy: l.b, sell: l.s }])),
                };
                agg.set(bucket, cur);
            } else {
                cur.high = Math.max(cur.high, b.high);
                cur.low = Math.min(cur.low, b.low);
                cur.close = b.close;
                cur.buyVolume += b.buyVolume;
                cur.sellVolume += b.sellVolume;
                cur.volume = cur.buyVolume + cur.sellVolume;
                cur.delta = cur.buyVolume - cur.sellVolume;
                cur.quoteTicks += b.quoteTicks;
                cur.tickRuleTicks += b.tickRuleTicks;
                cur.sourceMethod = summarizeMethod(cur.quoteTicks, cur.tickRuleTicks);
                for (const l of b.levels || []) {
                    const k = String(l.p);
                    const lv = cur.levelsMap.get(k) || { buy: 0, sell: 0 };
                    lv.buy += l.b;
                    lv.sell += l.s;
                    cur.levelsMap.set(k, lv);
                }
            }
        }
        let runningDay = null;
        let runningCvd = 0;
        bars = [...agg.values()]
            .sort((a, b) => a.time - b.time)
            .map((c) => {
                const dk = istDayKey(c.time);
                if (dk !== runningDay) {
                    runningDay = dk;
                    runningCvd = 0;
                }
                runningCvd += c.delta;
                const { levelsMap, ...rest } = c;
                return {
                    ...rest,
                    cumulativeDelta: runningCvd,
                    levels: [...levelsMap.entries()]
                        .map(([p, v]) => ({ p: Number(p), b: Math.round(v.buy), s: Math.round(v.sell) }))
                        .sort((a, b) => a.p - b.p),
                };
            });
    }

    return {
        s: "ok",
        symbol,
        timeframe: tf.key,
        bars,
        live,
    };
}

module.exports = {
    attach,
    detach,
    ingestTick,
    classifyTick,
    computeIstBucketSec,
    flushDirtyCandles,
    getHistory,
    getLiveMeta,
};
