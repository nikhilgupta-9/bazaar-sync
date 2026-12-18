// scripts/seedNseHolidays.js — one-off/occasional seed for the
// `nse_holidays` table (NSE/BSE equity-segment national holiday calendar).
// Run by hand: `node scripts/seedNseHolidays.js`.
//
// IMPORTANT, read before adding another year: these dates/names were
// cross-checked across several public holiday-calendar sites (ClearTax,
// Business Standard, Upstox, SBNRI, Business Insider, Outlook Business,
// Angel One, etc.) on 2026-10-31, NOT copied from NSE's own official
// circular (which this environment can't reach). Where those sources
// disagreed on a date (seen for 2024/2025 — e.g. conflicting Holi dates,
// incomplete April-October coverage), that year was deliberately left OUT
// rather than guessing — a wrong holiday date is worse than a missing one
// for a calendar people trade against. Per this project's own convention
// (CLAUDE.md: "every number this project can't fully verify is either
// computed honestly... or shown as null — never a fabricated placeholder"),
// only 2023 and 2026 are seeded here, both of which had reasonably
// complete, mostly-agreeing lists across sources.
//
// To extend: pull the real list from NSE's official holiday circular
// (nseindia.com) for the year in question, add it to YEARS_DATA below, and
// re-run this script — it's an idempotent upsert, safe to run repeatedly.
require("dotenv").config();
const { pool } = require("../config/db");

const YEARS_DATA = {
    2023: [
        ["2023-01-26", "Republic Day"],
        ["2023-03-07", "Holi"],
        ["2023-03-30", "Ram Navami"],
        ["2023-04-04", "Mahavir Jayanti"],
        ["2023-04-07", "Good Friday"],
        ["2023-04-14", "Dr. Ambedkar Jayanti"],
        ["2023-05-01", "Maharashtra Day"],
        ["2023-06-28", "Bakri Id"],
        ["2023-08-15", "Independence Day"],
        ["2023-09-19", "Ganesh Chaturthi"],
        ["2023-10-02", "Gandhi Jayanti"],
        ["2023-10-24", "Dussehra"],
        ["2023-11-14", "Diwali Balipratipada"],
        ["2023-11-27", "Guru Nanak Jayanti"],
        ["2023-12-25", "Christmas"],
    ],
    2026: [
        ["2026-01-26", "Republic Day"],
        ["2026-03-03", "Holi"],
        ["2026-03-26", "Shri Ram Navami"],
        ["2026-04-03", "Good Friday"],
        ["2026-04-14", "Dr. Ambedkar Jayanti"],
        ["2026-10-02", "Gandhi Jayanti"],
        ["2026-10-20", "Dussehra"],
        ["2026-11-10", "Diwali Balipratipada"],
        ["2026-11-24", "Guru Nanak Jayanti"],
        ["2026-12-25", "Christmas"],
    ],
};

async function seed() {
    let total = 0;
    for (const [year, rows] of Object.entries(YEARS_DATA)) {
        for (const [date, name] of rows) {
            await pool.query(
                `INSERT INTO nse_holidays (holiday_date, name, year) VALUES (?, ?, ?)
                 ON DUPLICATE KEY UPDATE name = VALUES(name), year = VALUES(year)`,
                [date, name, Number(year)]
            );
            total++;
        }
        console.log(`[seedNseHolidays] ${year}: ${rows.length} rows upserted`);
    }
    console.log(`[seedNseHolidays] done — ${total} rows total`);
    await pool.end();
}

seed().catch((err) => {
    console.error("[seedNseHolidays] failed:", err);
    process.exit(1);
});
