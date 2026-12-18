// config/protectedDataWindow.js — permanent client-demo data window.
//
// Incident (2026-11-02): the background archival pipeline's auto-prune step
// (archivalPipelineService.js's pruneLocalDb) was wiping option_chain_history/
// futures_history for every symbol it finished archiving, including
// NIFTY/BANKNIFTY — right while the client was about to test the whole
// platform against real data. Google Drive still gets the data either way;
// this file is the one place that defines which local rows must never be
// deleted by ANY cleanup/archival/prune path, no matter which symbol or job
// triggers it, so the client always has a stable window to test against.
//
// Override via PROTECTED_DATA_RANGES="2026-09-01:2026-10-31,2027-01-01:2027-01-31"
// (comma-separated start:end pairs, 'YYYY-MM-DD') if the window ever needs
// to change without a code deploy.
const DEFAULT_RANGES = [{ start: "2026-09-01", end: "2026-10-31" }];

function getProtectedRanges() {
    const raw = process.env.PROTECTED_DATA_RANGES;
    if (!raw) return DEFAULT_RANGES;
    const parsed = raw
        .split(",")
        .map((pair) => {
            const [start, end] = pair.split(":").map((s) => s && s.trim());
            return start && end ? { start, end } : null;
        })
        .filter(Boolean);
    return parsed.length ? parsed : DEFAULT_RANGES;
}

// Appends "AND NOT (<col> BETWEEN ? AND ?)" guards for every protected range
// onto an existing DELETE's WHERE clause, so it can never remove rows inside
// the protected window regardless of its own date bounds. Always call this
// on every DELETE against option_chain_history / futures_history / ohlcv_data
// before executing it.
function guardDeleteSql(sql, params, dateColumn = "trade_date") {
    const ranges = getProtectedRanges();
    let guardedSql = sql;
    const guardedParams = [...params];
    for (const r of ranges) {
        guardedSql += ` AND NOT (${dateColumn} BETWEEN ? AND ?)`;
        guardedParams.push(r.start, r.end);
    }
    return { sql: guardedSql, params: guardedParams };
}

module.exports = { getProtectedRanges, guardDeleteSql };
