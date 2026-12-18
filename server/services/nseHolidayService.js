// services/nseHolidayService.js
//
// Reads the `nse_holidays` table (NSE/BSE national-holiday calendar, one row
// per non-trading WEEKDAY — Saturdays/Sundays are never stored here, those
// are derived purely from day-of-week on the frontend). Only years that
// were seeded from cross-checked public holiday-calendar sources exist in
// this table (see scripts/seedNseHolidays.js's header for which years and
// why) — a weekday with no row here is NOT necessarily a trading day, it
// may just be a holiday whose name hasn't been seeded yet. Callers must
// treat "no row" as "unknown", never as "market was open".
const { pool } = require("../config/db");

async function getHolidaysForYears(years) {
    const uniqueYears = [...new Set(years.map(Number).filter((y) => Number.isFinite(y)))];
    if (!uniqueYears.length) return {};
    const [rows] = await pool.query(
        `SELECT holiday_date, name FROM nse_holidays WHERE year IN (?)`,
        [uniqueYears]
    );
    const map = {};
    for (const row of rows) {
        map[row.holiday_date] = row.name;
    }
    return map;
}

module.exports = { getHolidaysForYears };
