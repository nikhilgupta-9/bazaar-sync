// server/services/algoHistoryHelper.js
// Loads stored historical backtest dates, 1-min spot candles, and 1-min option
// bars via `historyStore` (MySQL / DuckDB / hyparquet) so both Algo pages
// (/algo-trading and /algo-trading/reverse-fib) can backtest on ANY stored
// historical date — not just Upstox's recent ~10-25 day window.

const { pool } = require("../config/db");
const historyStore = require("./historyStore");

function sqlToUtcSec(dateStr, timeStr) {
    const [y, m, d] = String(dateStr).slice(0, 10).split("-").map(Number);
    const [hh, mm, ss] = String(timeStr || "00:00:00").split(":").map(Number);
    return Math.floor(Date.UTC(y, m - 1, d, hh || 0, mm || 0, ss || 0) / 1000);
}

/**
 * Returns sorted descending list of stored historical dates with option chain
 * coverage for the given symbol (fast summary-table read).
 */
async function getAvailableBacktestDates(symbol) {
    const sym = String(symbol || "NIFTY").toUpperCase();
    try {
        const [rows] = await pool.query(
            `SELECT DISTINCT trade_date FROM option_chain_coverage_summary
             WHERE symbol = ? AND row_count > 0
             ORDER BY trade_date DESC LIMIT 1000`,
            [sym]
        );
        return (rows || []).map((r) => String(r.trade_date).slice(0, 10)).filter(Boolean);
    } catch {
        return [];
    }
}

/**
 * Loads 1-minute spot candles for `targetDate` (and previous stored trading day
 * for ORB's prev-day last 5-min close) from `ohlcv_data` (falling back to
 * `option_chain_history.underlying_price` if OHLCV is missing for that day).
 */
async function loadHistoricalSpotBars(symbol, targetDate) {
    const sym = String(symbol || "NIFTY").toUpperCase();
    const date = String(targetDate || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return { dayBars: [], prevDayBars: [], prevDate: null, source: "none" };
    }

    const toBar = (r, dStr) => {
        const close = Number(r.close ?? r.underlying_price ?? 0);
        return {
            t: sqlToUtcSec(dStr, r.trade_time),
            o: Number(r.open ?? close),
            h: Number(r.high ?? close),
            l: Number(r.low ?? close),
            c: close,
            v: Number(r.volume ?? 0),
        };
    };

    const [ohlcvRows] = await historyStore
        .query(
            `SELECT trade_time, open, high, low, close, volume FROM ohlcv_data
             WHERE symbol = ? AND trade_date = ? ORDER BY trade_time ASC`,
            [sym, date]
        )
        .catch(() => [[]]);

    let dayBars = (ohlcvRows || []).filter((r) => Number(r.close) > 0).map((r) => toBar(r, date));
    let source = dayBars.length ? "stored_ohlcv_1m" : "none";

    // Fallback to stored option_chain_history underlying_price if spot OHLCV is absent
    if (!dayBars.length) {
        const [ocRows] = await historyStore
            .query(
                `SELECT trade_time, underlying_price FROM option_chain_history
                 WHERE symbol = ? AND trade_date = ? AND underlying_price IS NOT NULL
                 ORDER BY trade_time ASC`,
                [sym, date]
            )
            .catch(() => [[]]);
        const seen = new Set();
        for (const r of ocRows || []) {
            if (seen.has(r.trade_time) || !(Number(r.underlying_price) > 0)) continue;
            seen.add(r.trade_time);
            dayBars.push(toBar(r, date));
        }
        if (dayBars.length) source = "stored_option_spot_1m";
    }

    // Find previous stored trading day for ORB's prev-day last 5-min close
    let prevDate = null;
    let prevDayBars = [];
    try {
        const [prevRows] = await pool.query(
            `SELECT MAX(trade_date) AS prev_date FROM ohlcv_data WHERE symbol = ? AND trade_date < ?`,
            [sym, date]
        );
        if (prevRows?.[0]?.prev_date) {
            prevDate = String(prevRows[0].prev_date).slice(0, 10);
            const [pBars] = await historyStore
                .query(
                    `SELECT trade_time, open, high, low, close, volume FROM ohlcv_data
                     WHERE symbol = ? AND trade_date = ? ORDER BY trade_time ASC`,
                    [sym, prevDate]
                )
                .catch(() => [[]]);
            prevDayBars = (pBars || []).filter((r) => Number(r.close) > 0).map((r) => toBar(r, prevDate));
        }
    } catch {
        // Non-fatal: prev-day close stays null.
    }

    return { dayBars, prevDayBars, prevDate, source };
}

/**
 * Loads stored 1-minute option bars for a specific (symbol, date, strike, right).
 * Picks nearest expiry >= date when `preferredExpiry` is omitted or absent.
 */
async function loadHistoricalOptionBars({ symbol, date, strike, right, preferredExpiry = null }) {
    const sym = String(symbol || "NIFTY").toUpperCase();
    const dStr = String(date || "").slice(0, 10);
    const col = String(right).toUpperCase() === "PE" ? "pe_ltp" : "ce_ltp";

    try {
        const [expRows] = await historyStore.query(
            `SELECT DISTINCT expiry FROM option_chain_history
             WHERE symbol = ? AND trade_date = ? ORDER BY expiry ASC`,
            [sym, dStr]
        );
        const expiries = (expRows || []).map((r) => String(r.expiry).slice(0, 10)).filter(Boolean);
        if (!expiries.length) return { expiry: null, expiries: [], bars: [] };

        const targetExpiry =
            preferredExpiry && expiries.includes(preferredExpiry)
                ? preferredExpiry
                : expiries.find((e) => e >= dStr) || expiries[0];

        const [rows] = await historyStore.query(
            `SELECT trade_time, ${col} AS ltp FROM option_chain_history
             WHERE symbol = ? AND trade_date = ? AND expiry = ? AND strike = ?
             ORDER BY trade_time ASC`,
            [sym, dStr, targetExpiry, Number(strike)]
        );

        const bars = (rows || [])
            .filter((r) => Number(r.ltp) > 0)
            .map((r) => {
                const p = Number(r.ltp);
                return { t: sqlToUtcSec(dStr, r.trade_time), o: p, h: p, l: p, c: p, v: 0 };
            });

        return { expiry: targetExpiry, expiries, bars };
    } catch {
        return { expiry: null, expiries: [], bars: [] };
    }
}

module.exports = {
    sqlToUtcSec,
    getAvailableBacktestDates,
    loadHistoricalSpotBars,
    loadHistoricalOptionBars,
};
