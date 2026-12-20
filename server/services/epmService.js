// services/epmService.js
//
// Realized-Volatility Expected Premium Move (EPM) service:
//   - Subscribes to live marketCache ticks in-memory so the active 5-min candle
//     for every option strike updates continuously during market hours.
//   - Combines intraday live_option_ticks with multi-day option_chain_history
//     (and falls back to ohlcv_data + Black-Scholes pricing when ticks are sparse).
//   - Computes rolling within-session log-return std-dev -> realized sigma,
//     scales to remaining trading time until expiry 15:30 IST, builds symmetric
//     [LTP - EPM, LTP + EPM] bands, and calibrates multipliers across
//     (ITM/ATM/OTM x 0-1D/2-4D/5+D) buckets using historical backtesting.

const fs = require("fs");
const path = require("path");
const db = require("../config/db");
const optionChainService = require("./optionChainService");
const marketCache = require("./marketCache");
const nseHolidayService = require("./nseHolidayService");
const bs = require("../utils/blackScholes");
const {
    TRADING_MINS_PER_DAY,
    getIstParts,
    computeRemainingTradingTime,
    aggregateFiveMinCandles,
    computeRealizedSigmaFromCandles,
    classifyMoneyness,
    classifyDteBucket,
    computeEpmBands,
    buildFiveMinSeriesWithBands,
    calibrateEpmBuckets,
} = require("../utils/epmMath");

// Live 5-min raw tick buffer: contractKey -> Array<{ date, time, ltp, volume, oi }>
const liveTickBuffer = new Map();
const MAX_BUFFER_POINTS_PER_CONTRACT = 180; // ~3 hours of 1-min/tick updates
let listenerAttached = false;

// In-memory caches
let holidayCache = { fetchedAt: 0, map: {} };
const calibrationCache = new Map(); // symbol -> { fetchedAt, data }
const calibrationRefreshing = new Set(); // symbols with an in-flight background refresh
const HOLIDAY_TTL_MS = 60 * 60 * 1000;
const CALIBRATION_TTL_MS = 15 * 60 * 1000;

// Calibration is a genuinely heavy cold computation — up to 3 expiries, each
// with a ~25k-row option_chain_history scan plus a rolling-window realized-vol
// backtest over every contract in that window — which is exactly the kind of
// multi-second-on-first-hit cost the Simulator's listDates/listSymbols hit
// before their stale-while-revalidate + disk-cache fix (see CLAUDE.md). Same
// fix here: a cached (even expired) calibration answers instantly and a
// background refresh is kicked off if it's past TTL; the disk file survives
// server restarts so even "first request after a restart" isn't cold.
const CALIBRATION_CACHE_FILE = path.join(__dirname, "..", "data", "epm-calibration-cache.json");

(function loadCalibrationCacheFromDisk() {
    try {
        const raw = JSON.parse(fs.readFileSync(CALIBRATION_CACHE_FILE, "utf8"));
        for (const [symbol, entry] of Object.entries(raw)) {
            if (entry && entry.data) {
                calibrationCache.set(symbol, { fetchedAt: Number(entry.fetchedAt) || 0, data: entry.data });
            }
        }
    } catch {
        /* no cache file yet, or unreadable — the first request rebuilds it */
    }
})();

function persistCalibrationCacheToDisk() {
    try {
        const obj = {};
        for (const [symbol, entry] of calibrationCache) obj[symbol] = entry;
        fs.writeFileSync(CALIBRATION_CACHE_FILE, JSON.stringify(obj));
    } catch (err) {
        console.error("[epmService] calibration cache persist failed:", err.message);
    }
}

function refreshCalibrationCache(symbol, holidayMap) {
    const sym = symbol.toUpperCase();
    if (calibrationRefreshing.has(sym)) return Promise.resolve();
    calibrationRefreshing.add(sym);
    return computeCalibrationForSymbol(sym, holidayMap)
        .then((data) => {
            calibrationCache.set(sym, { fetchedAt: Date.now(), data });
            persistCalibrationCacheToDisk();
        })
        .catch((err) => console.error(`[epmService] background calibration refresh failed for ${sym}:`, err.message))
        .finally(() => calibrationRefreshing.delete(sym));
}

// Called once on server boot (see server.js) so the first real user never
// waits on the cold multi-expiry backtest scan for the common index symbols.
async function warmCalibrationCache(symbols = ["NIFTY", "BANKNIFTY", "FINNIFTY"]) {
    const holidayMap = await getHolidaysCached();
    for (const symbol of symbols) {
        const cached = calibrationCache.get(symbol.toUpperCase());
        if (!cached || Date.now() - cached.fetchedAt > CALIBRATION_TTL_MS) {
            await refreshCalibrationCache(symbol, holidayMap);
        }
    }
}

function ensureTickRecorder() {
    if (listenerAttached) return;
    listenerAttached = true;
    marketCache.addTickListener((ticks) => {
        if (!Array.isArray(ticks) || !ticks.length) return;
        const istNow = getIstParts(Date.now());
        // Record only regular market session ticks
        if (istNow.minuteOfDay < 9 * 60 + 15 || istNow.minuteOfDay > 15 * 60 + 30) return;

        const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
        const hh = String(ist.getUTCHours()).padStart(2, "0");
        const mm = String(ist.getUTCMinutes()).padStart(2, "0");
        const ss = String(ist.getUTCSeconds()).padStart(2, "0");
        const timeStr = `${hh}:${mm}:${ss}`;

        for (const t of ticks) {
            if (t.kind !== "option" || !t.underlying || !t.expiry || !t.strike || !t.right || !t.ltp) continue;
            const key = `${t.underlying.toUpperCase()}|${t.expiry}|${Number(t.strike)}|${t.right}`;
            let list = liveTickBuffer.get(key);
            if (!list) {
                list = [];
                liveTickBuffer.set(key, list);
            }
            const last = list[list.length - 1];
            // Keep at most 1 sample per minute-second update unless price changed
            if (last && last.date === istNow.dateStr && last.time.slice(0, 5) === `${hh}:${mm}` && Number(last.ltp) === Number(t.ltp)) {
                continue;
            }
            list.push({
                date: istNow.dateStr,
                time: timeStr,
                ltp: Number(t.ltp),
                volume: t.volume ?? null,
                oi: t.oi ?? null,
            });
            if (list.length > MAX_BUFFER_POINTS_PER_CONTRACT) {
                list.splice(0, list.length - MAX_BUFFER_POINTS_PER_CONTRACT);
            }
        }
    });
}

async function getHolidaysCached() {
    const now = Date.now();
    if (now - holidayCache.fetchedAt < HOLIDAY_TTL_MS && Object.keys(holidayCache.map).length) {
        return holidayCache.map;
    }
    try {
        const y = new Date().getUTCFullYear();
        const map = await nseHolidayService.getHolidaysForYears([y - 1, y, y + 1]);
        holidayCache = { fetchedAt: now, map };
        return map;
    } catch {
        return holidayCache.map || {};
    }
}

function addDaysStr(ymd, delta) {
    const [y, m, d] = ymd.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + delta));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/**
 * Compute/cache empirical calibration multipliers per (moneynessBucket x dteBucket)
 * from recorded history (`option_chain_history` first, or `live_option_ticks` if absent).
 */
// Stale-while-revalidate entry point used by computeChainEpm: an in-memory
// (or disk-loaded) calibration, however old, answers instantly; a background
// refresh is kicked off only when it's past TTL. Only a symbol with NOTHING
// cached yet anywhere (first request ever, no disk cache either) pays the
// full cold multi-expiry backtest scan inline — warmCalibrationCache() above
// pre-pays even that for the common index symbols on server boot.
async function getCalibrationForSymbol(symbol, holidayMap) {
    const sym = symbol.toUpperCase();
    const cached = calibrationCache.get(sym);
    if (cached) {
        if (Date.now() - cached.fetchedAt > CALIBRATION_TTL_MS) refreshCalibrationCache(sym, holidayMap);
        return cached.data;
    }
    const data = await computeCalibrationForSymbol(sym, holidayMap);
    calibrationCache.set(sym, { fetchedAt: Date.now(), data });
    persistCalibrationCacheToDisk();
    return data;
}

async function computeCalibrationForSymbol(symbol, holidayMap) {
    const sym = symbol.toUpperCase();
    const observations = [];
    let sampleSource = "none";

    try {
        // 1. Check recent expiries recorded in option_chain_history
        const recentExpiries = await db.query(
            `SELECT expiry, MAX(trade_date) AS max_dt
             FROM option_chain_history
             WHERE symbol = ?
             GROUP BY expiry
             ORDER BY max_dt DESC
             LIMIT 3`,
            [sym]
        );

        if (recentExpiries.length) {
            sampleSource = "option_chain_history";
            for (const expRow of recentExpiries) {
                const expiry = expRow.expiry;
                // Sample up to 6 recent dates of that expiry so query stays sub-100ms
                const dateRows = await db.query(
                    `SELECT DISTINCT trade_date
                     FROM option_chain_history
                     WHERE symbol = ? AND expiry = ?
                     ORDER BY trade_date DESC
                     LIMIT 6`,
                    [sym, expiry]
                );
                if (!dateRows.length) continue;
                const dates = dateRows.map((d) => d.trade_date).sort();
                const minDate = dates[0];

                // Pull median spot to focus around ATM ± 6 strikes
                const spotRows = await db.query(
                    `SELECT underlying_price, strike
                     FROM option_chain_history
                     WHERE symbol = ? AND expiry = ? AND trade_date = ?
                     ORDER BY trade_time DESC
                     LIMIT 60`,
                    [sym, expiry, dates[dates.length - 1]]
                );
                const validSpot = spotRows.find((r) => Number(r.underlying_price) > 0);
                if (!validSpot) continue;
                const approxSpot = Number(validSpot.underlying_price);
                const bandWidth = approxSpot * 0.04; // ±4% covers ITM, ATM, OTM

                const histRows = await db.query(
                    `SELECT trade_date, trade_time, strike, underlying_price, ce_ltp, pe_ltp
                     FROM option_chain_history
                     WHERE symbol = ? AND expiry = ? AND trade_date >= ?
                       AND strike BETWEEN ? AND ?
                     ORDER BY strike ASC, trade_date ASC, trade_time ASC
                     LIMIT 25000`,
                    [sym, expiry, minDate, approxSpot - bandWidth, approxSpot + bandWidth]
                );

                // Group into contracts (strike + side)
                const contractTicks = new Map();
                for (const r of histRows) {
                    const s = Number(r.strike);
                    const spot = Number(r.underlying_price) || approxSpot;
                    if (Number(r.ce_ltp) > 2) {
                        const k = `${s}|CE`;
                        if (!contractTicks.has(k)) contractTicks.set(k, { strike: s, right: "CE", pts: [] });
                        contractTicks.get(k).pts.push({
                            date: r.trade_date,
                            time: r.trade_time,
                            ltp: Number(r.ce_ltp),
                            spot,
                        });
                    }
                    if (Number(r.pe_ltp) > 2) {
                        const k = `${s}|PE`;
                        if (!contractTicks.has(k)) contractTicks.set(k, { strike: s, right: "PE", pts: [] });
                        contractTicks.get(k).pts.push({
                            date: r.trade_date,
                            time: r.trade_time,
                            ltp: Number(r.pe_ltp),
                            spot,
                        });
                    }
                }

                // Build rolling backtest checkpoints every 12 bars (~1h forward horizon, plus expiry if close)
                for (const contract of contractTicks.values()) {
                    const bars = aggregateFiveMinCandles(contract.pts);
                    if (bars.length < 18) continue;
                    const horizonBars = 12; // 60 trading minutes forward evaluation per bar
                    const horizonFracDays = (horizonBars * 5) / TRADING_MINS_PER_DAY;

                    for (let idx = 10; idx + horizonBars < bars.length; idx += 6) {
                        const slice = bars.slice(0, idx + 1);
                        const vol = computeRealizedSigmaFromCandles(slice, { rollingWindow: 20 });
                        const entryBar = bars[idx];
                        const fwdBar = bars[idx + horizonBars];
                        // Evaluate only if same day or consecutive trading session close
                        if (entryBar.close < 2 || fwdBar.close <= 0) continue;
                        const spotAtEntry = entryBar.spot || approxSpot;
                        const remAtEntry = computeRemainingTradingTime({
                            expiryStr: expiry,
                            nowMs: entryBar.timeSec * 1000 - 5.5 * 60 * 60 * 1000,
                            holidayMap,
                        });

                        const rawEpmH = entryBar.close * vol.sigmaDaily * Math.sqrt(horizonFracDays);
                        if (!Number.isFinite(rawEpmH) || rawEpmH <= 0.1) continue;

                        observations.push({
                            moneynessBucket: classifyMoneyness(contract.strike, spotAtEntry, contract.right),
                            dteBucket: classifyDteBucket(remAtEntry.remainingTradingDays),
                            rawEpm: rawEpmH,
                            realizedAbsMove: Math.abs(fwdBar.close - entryBar.close),
                        });
                    }
                }
            }
        }

        // 2. Supplement or fallback using live_option_ticks if option_chain_history had few/no rows
        if (observations.length < 30) {
            const tickExpiries = await db.query(
                `SELECT expiry, COUNT(*) c
                 FROM live_option_ticks
                 WHERE underlying = ?
                 GROUP BY expiry
                 ORDER BY c DESC
                 LIMIT 2`,
                [sym]
            );
            if (tickExpiries.length) {
                if (sampleSource === "none") sampleSource = "live_option_ticks";
                for (const te of tickExpiries) {
                    const rows = await db.query(
                        `SELECT strike, opt_right, tick_date, tick_time, ltp
                         FROM live_option_ticks
                         WHERE underlying = ? AND expiry = ?
                         ORDER BY strike ASC, opt_right ASC, tick_date ASC, tick_time ASC
                         LIMIT 20000`,
                        [sym, te.expiry]
                    );
                    const grouped = new Map();
                    for (const r of rows) {
                        if (Number(r.ltp) <= 2) continue;
                        const k = `${Number(r.strike)}|${r.opt_right}`;
                        if (!grouped.has(k)) grouped.set(k, { strike: Number(r.strike), right: r.opt_right, pts: [] });
                        grouped.get(k).pts.push({
                            date: r.tick_date,
                            time: r.tick_time,
                            ltp: Number(r.ltp),
                        });
                    }
                    const strikes = [...new Set([...grouped.values()].map((g) => g.strike))].sort((a, b) => a - b);
                    const midStrike = strikes[Math.floor(strikes.length / 2)] || 0;

                    for (const c of grouped.values()) {
                        const bars = aggregateFiveMinCandles(c.pts);
                        if (bars.length < 18) continue;
                        const horizonBars = 12;
                        const horizonFracDays = (horizonBars * 5) / TRADING_MINS_PER_DAY;

                        for (let idx = 10; idx + horizonBars < bars.length; idx += 6) {
                            const slice = bars.slice(0, idx + 1);
                            const vol = computeRealizedSigmaFromCandles(slice, { rollingWindow: 20 });
                            const entryBar = bars[idx];
                            const fwdBar = bars[idx + horizonBars];
                            if (entryBar.close < 2) continue;
                            const remAtEntry = computeRemainingTradingTime({
                                expiryStr: te.expiry,
                                nowMs: entryBar.timeSec * 1000 - 5.5 * 60 * 60 * 1000,
                                holidayMap,
                            });
                            const rawEpmH = entryBar.close * vol.sigmaDaily * Math.sqrt(horizonFracDays);
                            if (!Number.isFinite(rawEpmH) || rawEpmH <= 0.1) continue;
                            observations.push({
                                moneynessBucket: classifyMoneyness(c.strike, midStrike, c.right),
                                dteBucket: classifyDteBucket(remAtEntry.remainingTradingDays),
                                rawEpm: rawEpmH,
                                realizedAbsMove: Math.abs(fwdBar.close - entryBar.close),
                            });
                        }
                    }
                }
            }
        }
    } catch (err) {
        console.error(`[epmService] calibration error for ${sym}:`, err.message);
    }

    const calibrated = calibrateEpmBuckets(observations);
    return {
        ...calibrated,
        sampleSource,
        computedAt: new Date().toISOString(),
    };
}

/**
 * Fetch raw tick points for a strike range [minStrike..maxStrike] for a specific expiry
 * across live_option_ticks + in-memory buffer + option_chain_history fallback.
 */
async function fetchContractTickSeriesMap({ symbol, expiry, strikes, spotPrice, rowsByStrike, remainingTime }) {
    const sym = symbol.toUpperCase();
    const minStrike = Math.min(...strikes);
    const maxStrike = Math.max(...strikes);
    const istToday = getIstParts(Date.now()).dateStr;
    // 180 days comfortably covers a contract's full real lifetime (weekly expiries live
    // ~1-2 weeks, monthly ~1 month — see CLAUDE.md Phase 7) without an arbitrary cutoff
    // hiding genuinely-stored older rows; live_option_ticks itself only retains a rolling
    // window server-side, so this is a ceiling, not a guess at how much actually exists.
    const lookbackStart = addDaysStr(istToday, -180);

    // key = `${strike}|${right}` -> Array<point>
    const seriesMap = new Map();
    const ensure = (strike, right) => {
        const k = `${strike}|${right}`;
        if (!seriesMap.has(k)) seriesMap.set(k, []);
        return seriesMap.get(k);
    };

    // 1. Historical snapshots in option_chain_history (if stored for this expiry)
    try {
        const hist = await db.query(
            `SELECT trade_date, trade_time, strike, underlying_price, ce_ltp, pe_ltp
             FROM option_chain_history
             WHERE symbol = ? AND expiry = ? AND strike BETWEEN ? AND ?
               AND trade_date >= ?
             ORDER BY trade_date ASC, trade_time ASC
             LIMIT 150000`,
            [sym, expiry, minStrike, maxStrike, lookbackStart]
        );
        for (const r of hist) {
            const s = Number(r.strike);
            if (r.ce_ltp != null && Number(r.ce_ltp) > 0) {
                ensure(s, "CE").push({
                    date: r.trade_date,
                    time: r.trade_time,
                    ltp: Number(r.ce_ltp),
                    spot: r.underlying_price != null ? Number(r.underlying_price) : null,
                });
            }
            if (r.pe_ltp != null && Number(r.pe_ltp) > 0) {
                ensure(s, "PE").push({
                    date: r.trade_date,
                    time: r.trade_time,
                    ltp: Number(r.pe_ltp),
                    spot: r.underlying_price != null ? Number(r.underlying_price) : null,
                });
            }
        }
    } catch (err) {
        console.error("[epmService] option_chain_history query failed:", err.message);
    }

    // 2. Live option ticks table (7-day rolling high-freq intraday ticks)
    try {
        const liveRows = await db.query(
            `SELECT strike, opt_right, tick_date, tick_time, ltp, volume, oi
             FROM live_option_ticks
             WHERE underlying = ? AND expiry = ? AND strike BETWEEN ? AND ?
               AND tick_date >= ?
             ORDER BY tick_date ASC, tick_time ASC
             LIMIT 150000`,
            [sym, expiry, minStrike, maxStrike, lookbackStart]
        );
        for (const r of liveRows) {
            const s = Number(r.strike);
            if (Number(r.ltp) > 0) {
                ensure(s, r.opt_right).push({
                    date: r.tick_date,
                    time: r.tick_time,
                    ltp: Number(r.ltp),
                    volume: r.volume != null ? Number(r.volume) : null,
                    oi: r.oi != null ? Number(r.oi) : null,
                });
            }
        }
    } catch (err) {
        console.error("[epmService] live_option_ticks query failed:", err.message);
    }

    // 3. In-memory recent ticks buffer
    for (const strike of strikes) {
        for (const right of ["CE", "PE"]) {
            const buf = liveTickBuffer.get(`${sym}|${expiry}|${strike}|${right}`);
            if (buf?.length) {
                ensure(strike, right).push(...buf);
            }
        }
    }

    // 4. Check if sparse contracts need OHLCV + Black-Scholes historical proxy
    let needsOhlcvFallback = false;
    for (const strike of strikes) {
        for (const right of ["CE", "PE"]) {
            const pts = seriesMap.get(`${strike}|${right}`) || [];
            if (pts.length < 10) {
                needsOhlcvFallback = true;
                break;
            }
        }
        if (needsOhlcvFallback) break;
    }

    let spotOhlcv = [];
    if (needsOhlcvFallback) {
        try {
            const latestDt = await db.query(
                `SELECT MAX(trade_date) AS mx FROM ohlcv_data WHERE symbol = ?`,
                [sym]
            );
            const mx = latestDt[0]?.mx;
            if (mx) {
                spotOhlcv = await db.query(
                    `SELECT trade_date, trade_time, close
                     FROM ohlcv_data
                     WHERE symbol = ? AND trade_date >= ?
                     ORDER BY trade_date ASC, trade_time ASC
                     LIMIT 2500`,
                    [sym, addDaysStr(mx, -7)]
                );
            }
        } catch (err) {
            console.error("[epmService] ohlcv fallback failed:", err.message);
        }
    }

    const candlesByContract = new Map();
    const tYearsNow = Math.max((remainingTime?.remainingYearFraction || 1 / 252), 1 / (252 * 75));

    for (const strike of strikes) {
        const chainRow = rowsByStrike.get(strike);
        for (const right of ["CE", "PE"]) {
            const rawPts = seriesMap.get(`${strike}|${right}`) || [];
            let candles = aggregateFiveMinCandles(rawPts);
            let dataSource = candles.length >= 10 ? "live_ticks+history" : "sparse";

            if (candles.length < 10 && spotOhlcv.length >= 15) {
                const sideData = right === "CE" ? chainRow?.ce : chainRow?.pe;
                const ivPct = Number(sideData?.iv || chainRow?.iv || 16);
                const sigmaBs = Math.max(0.06, Math.min(1.5, ivPct / 100));
                const derivedPts = [];
                const lastOhlcv = spotOhlcv[spotOhlcv.length - 1];
                const scaleRefSpot = Number(lastOhlcv?.close) || spotPrice;
                const spotShift = spotPrice && scaleRefSpot ? spotPrice / scaleRefSpot : 1;

                for (const bar of spotOhlcv) {
                    const adjSpot = Number(bar.close) * spotShift;
                    if (!Number.isFinite(adjSpot) || adjSpot <= 0) continue;
                    const price = bs.bsPrice({
                        spot: adjSpot,
                        strike,
                        t: tYearsNow,
                        vol: sigmaBs,
                        right: right === "CE" ? "call" : "put",
                    });
                    if (price > 0.05) {
                        derivedPts.push({
                            date: bar.trade_date,
                            time: bar.trade_time,
                            ltp: Number(price.toFixed(2)),
                            spot: Number(adjSpot.toFixed(2)),
                        });
                    }
                }
                const derivedCandles = aggregateFiveMinCandles(derivedPts);
                if (derivedCandles.length > candles.length) {
                    candles = derivedCandles;
                    dataSource = "bs_ohlcv_fallback";
                }
            }

            candlesByContract.set(`${strike}|${right}`, { candles, dataSource });
        }
    }

    return candlesByContract;
}

function resolveRequestedContract({ rows, atmStrike, requestedStrike, requestedRight }) {
    const cleanRight = String(requestedRight || "CE").toUpperCase() === "PE" ? "PE" : "CE";
    const parsedStrike = requestedStrike != null ? Number(requestedStrike) : NaN;
    if (Number.isFinite(parsedStrike) && rows.some((r) => Number(r.strike) === parsedStrike)) {
        return { strike: parsedStrike, right: cleanRight };
    }
    return {
        strike: atmStrike || rows[Math.floor(rows.length / 2)]?.strike || 0,
        right: cleanRight,
    };
}

function selectWindowRows(rows, atmStrike, windowSize = 15) {
    if (!rows.length) return [];
    let atmIdx = rows.findIndex((r) => r.strike === atmStrike);
    if (atmIdx === -1) atmIdx = Math.floor(rows.length / 2);
    const half = Math.floor(windowSize / 2);
    const start = Math.max(0, atmIdx - half);
    const end = Math.min(rows.length, start + windowSize);
    return rows.slice(Math.max(0, end - windowSize), end);
}

async function computeChainEpm({
    symbol = "NIFTY",
    expiry = null,
    strike = null,
    right = "CE",
    horizon = "expiry",
    calibrated = true,
} = {}) {
    ensureTickRecorder();
    const sym = String(symbol || "NIFTY").toUpperCase();

    const chain = await optionChainService.getOptionChain(sym, expiry || undefined, false);
    const selectedExpiry = chain.selectedExpiry || chain.expiries?.[0] || null;
    const rows = chain.rows || [];
    const spotPrice = Number(chain.spotPrice || 0);
    const atmStrike = chain.atmStrike || rows[Math.floor(rows.length / 2)]?.strike || 0;

    const holidayMap = await getHolidaysCached();
    const remainingTime = computeRemainingTradingTime({
        expiryStr: selectedExpiry,
        nowMs: Date.now(),
        holidayMap,
    });

    const dteBucket = classifyDteBucket(remainingTime.remainingTradingDays);
    const windowRows = selectWindowRows(rows, atmStrike, 15);
    const chosen = resolveRequestedContract({
        rows: windowRows.length ? windowRows : rows,
        atmStrike,
        requestedStrike: strike,
        requestedRight: right,
    });

    const strikeList = [...new Set([...windowRows.map((r) => r.strike), chosen.strike])].sort((a, b) => a - b);
    const rowsByStrike = new Map(rows.map((r) => [Number(r.strike), r]));

    const [candlesByContract, calibration] = await Promise.all([
        fetchContractTickSeriesMap({
            symbol: sym,
            expiry: selectedExpiry,
            strikes: strikeList,
            spotPrice,
            rowsByStrike,
            remainingTime,
        }),
        getCalibrationForSymbol(sym, holidayMap),
    ]);

    const horizonMode = ["expiry", "1d", "1h", "session"].includes(horizon) ? horizon : "expiry";
    let effectiveHorizonDays = remainingTime.remainingTradingDays;
    if (horizonMode === "1d") effectiveHorizonDays = 1;
    else if (horizonMode === "1h") effectiveHorizonDays = 60 / TRADING_MINS_PER_DAY;
    else if (horizonMode === "session") {
        const ist = getIstParts(Date.now());
        if (ist.minuteOfDay >= 9 * 60 + 15 && ist.minuteOfDay < 15 * 60 + 30) {
            effectiveHorizonDays = Math.max(5, 15 * 60 + 30 - ist.minuteOfDay) / TRADING_MINS_PER_DAY;
        } else {
            effectiveHorizonDays = 1;
        }
    }

    const computeContractSummary = (strikeVal, optRight, chainSide, rowIv) => {
        const ltp = Number(chainSide?.ltp || 0);
        const iv = Number(chainSide?.iv || rowIv || 0);
        const { candles, dataSource } = candlesByContract.get(`${strikeVal}|${optRight}`) || {
            candles: [],
            dataSource: "none",
        };
        const moneynessBucket = classifyMoneyness(strikeVal, spotPrice, optRight);
        const bucketKey = `${moneynessBucket}|${dteBucket}`;
        const bucket = calibration?.buckets?.[bucketKey] || {
            moneyness: moneynessBucket,
            dteBucket,
            samples: 0,
            rawHitRate: null,
            calibratedHitRate: null,
            calibrationFactor: 1.0,
        };

        // Fallback daily vol derived gently from IV if no candles exist at all
        const ivDailyFallback = iv > 0 ? Math.max(0.08, (iv / 100) * 1.4) : 0.25;
        const vol = computeRealizedSigmaFromCandles(candles, {
            rollingWindow: 24,
            fallbackDailyVol: ivDailyFallback,
        });

        const calFactor = calibrated ? bucket.calibrationFactor : 1.0;
        const bands = computeEpmBands({
            ltp,
            sigmaDaily: vol.sigmaDaily,
            remainingTradingDays: effectiveHorizonDays,
            calibrationFactor: calFactor,
        });

        return {
            strike: strikeVal,
            right: optRight,
            ltp,
            iv: iv || null,
            delta: chainSide?.delta ?? null,
            gamma: chainSide?.gamma ?? null,
            theta: chainSide?.theta ?? null,
            vega: chainSide?.vega ?? null,
            oi: chainSide?.oi ?? null,
            oiChange: chainSide?.oiChange ?? null,
            oiChangePercent: chainSide?.oiChangePercent ?? null,
            volume: chainSide?.volume ?? null,
            moneynessBucket,
            dteBucket,
            dataSource,
            candleCount: candles.length,
            vol: {
                sigma5m: Number(vol.sigma5m.toFixed(5)),
                sigmaDaily: Number(vol.sigmaDaily.toFixed(4)),
                sigmaAnnualized: Number(vol.sigmaAnnualized.toFixed(4)),
                sigmaIntradayDaily: vol.sigmaIntradayDaily != null ? Number(vol.sigmaIntradayDaily.toFixed(4)) : null,
                sigmaHistoricalDaily: vol.sigmaHistoricalDaily != null ? Number(vol.sigmaHistoricalDaily.toFixed(4)) : null,
                intradayReturns: vol.intradayReturns,
                historicalReturns: vol.historicalReturns,
                intradayWeight: vol.intradayWeight,
                sourceQuality: vol.sourceQuality,
            },
            epm: {
                ...bands,
                activeEpm: calibrated ? bands.calibratedEpm : bands.rawEpm,
                calibrationFactor: bucket.calibrationFactor,
                bucketSamples: bucket.samples,
                bucketRawHitRate: bucket.rawHitRate,
                bucketCalibratedHitRate: bucket.calibratedHitRate,
            },
        };
    };

    const strikeBreakdown = windowRows.map((r) => ({
        strike: r.strike,
        isAtm: r.strike === atmStrike,
        ce: computeContractSummary(r.strike, "CE", r.ce, r.iv),
        pe: computeContractSummary(r.strike, "PE", r.pe, r.iv),
    }));

    const selectedRow = rowsByStrike.get(chosen.strike);
    const selectedSummary = computeContractSummary(
        chosen.strike,
        chosen.right,
        chosen.right === "CE" ? selectedRow?.ce : selectedRow?.pe,
        selectedRow?.iv
    );

    const rawSelectedCandles = candlesByContract.get(`${chosen.strike}|${chosen.right}`)?.candles || [];
    const activeCalFactor = calibrated ? selectedSummary.epm.calibrationFactor : 1.0;
    const chartCandles = buildFiveMinSeriesWithBands({
        // Covers the full ~180-day lookback the upstream option_chain_history/live_option_ticks
        // queries now fetch (fetchContractTickSeriesMap above, raised from 30/14 days) — ~75
        // five-min bars per trading day means ~180 trading days fits under 14000 bars; a real
        // contract's own lifetime (weekly/monthly expiry) is the true ceiling in practice, so
        // this slice itself is just a sanity cap, not what's hiding older data. Was 150 bars
        // (~2 sessions), which hid genuinely-stored older candles from the chart — see
        // EpmCandleBandChart.jsx's 15m/1h/1D timeframe toolbar, which needs real history to
        // resample from.
        candles: rawSelectedCandles.slice(-14000),
        expiryStr: selectedExpiry,
        holidayMap,
        rollingWindow: 20,
        calibrationFactor: activeCalFactor,
        horizonMode,
        baselineSigmaDaily: selectedSummary.vol.sigmaHistoricalDaily || selectedSummary.vol.sigmaDaily,
    });

    return {
        symbol: sym,
        expiry: selectedExpiry,
        expiries: chain.expiries || [],
        spotPrice,
        atmStrike,
        atmIv: Number(rowsByStrike.get(atmStrike)?.iv || rowsByStrike.get(atmStrike)?.ce?.iv || rowsByStrike.get(atmStrike)?.pe?.iv || chain.vix || 15),
        // chain.vix only ever comes from the historical-chain path (it isn't
        // set on the live-chain return — see optionChainService.getLiveOptionChain);
        // marketCache.getVix() covers the live case so VIX isn't silently null then.
        vix: chain.vix ?? marketCache.getVix()?.ltp ?? null,
        pcr: chain.pcr ?? null,
        maxPainStrike: chain.maxPainStrike || null,
        isHistorical: Boolean(chain.isHistorical),
        lastUpdated: new Date().toISOString(),
        horizonMode,
        calibrated: Boolean(calibrated),
        remainingTime: {
            ...remainingTime,
            effectiveHorizonDays: Number(effectiveHorizonDays.toFixed(4)),
        },
        selectedContract: {
            ...selectedSummary,
            candles: chartCandles,
        },
        strikes: strikeBreakdown,
        calibration,
    };
}

async function getContractEpmSeries({
    symbol = "NIFTY",
    expiry = null,
    strike,
    right = "CE",
    horizon = "expiry",
    calibrated = true,
} = {}) {
    return computeChainEpm({ symbol, expiry, strike, right, horizon, calibrated });
}

module.exports = {
    computeChainEpm,
    getContractEpmSeries,
    ensureTickRecorder,
    warmCalibrationCache,
};
