// clickhouse/lib.js — shared helpers for the MySQL -> ClickHouse scripts
// (initSchema, migrateFromMysql, importArchive, syncFromMysql, buildCandles, verify).
// Nothing here is loaded by server.js or the market worker.
const fs = require("fs");
const path = require("path");
const db = require("../config/db");
const ch = require("../config/clickhouse");

// Columns copied per table (MySQL `id`/`created_at` are not copied).
const TABLES = {
    option_chain_history: {
        columns: [
            "symbol", "trade_date", "trade_time", "expiry", "strike", "underlying_price",
            "ce_ltp", "ce_oi", "ce_oi_change", "ce_iv", "ce_volume", "ce_delta", "ce_gamma", "ce_theta", "ce_vega",
            "pe_ltp", "pe_oi", "pe_oi_change", "pe_iv", "pe_volume", "pe_delta", "pe_gamma", "pe_theta", "pe_vega",
        ],
        dateColumns: ["trade_date", "expiry"],
    },
    futures_history: {
        columns: ["symbol", "expiry", "trade_date", "trade_time", "open", "high", "low", "close", "volume", "oi", "oi_change", "underlying_price"],
        dateColumns: ["trade_date", "expiry"],
    },
    ohlcv_data: {
        columns: ["symbol", "trade_date", "trade_time", "open", "high", "low", "close", "volume"],
        dateColumns: ["trade_date"],
    },
};

const STRING_COLUMNS = new Set(["symbol", "trade_date", "trade_time", "expiry"]);

function assertTable(table) {
    if (!TABLES[table]) throw new Error(`Unknown table "${table}". Use one of: ${Object.keys(TABLES).join(", ")}`);
}

/** mysql2 returns DECIMAL as strings — convert to numbers, keep NULLs. */
function toClickHouseRow(table, r) {
    const row = {};
    for (const col of TABLES[table].columns) {
        const v = r[col];
        if (v === null || v === undefined) { row[col] = STRING_COLUMNS.has(col) ? "" : null; continue; }
        if (STRING_COLUMNS.has(col)) {
            row[col] = typeof v === "string" ? v.slice(0, col === "trade_time" ? 8 : undefined) : String(v);
        } else {
            const n = Number(v);
            row[col] = Number.isFinite(n) ? n : null;
        }
    }
    return row;
}

/**
 * Stream rows out of MySQL and insert them into ClickHouse in batches.
 * Uses one dedicated MySQL connection and a cursor stream, so memory stays flat
 * on multi-million-row ranges and the app's pool is not starved.
 * Returns { rows, maxId }.
 */
async function copyMysqlToClickHouse({ table, where, params = [], batchSize = 50000, onBatch, extraSelect = "" }) {
    assertTable(table);
    const cols = TABLES[table].columns.map((c) => `\`${c}\``).join(", ");
    const sql = `SELECT id, ${cols}${extraSelect} FROM \`${table}\` WHERE ${where}`;
    const conn = await db.getConnection();
    let total = 0;
    let maxId = 0;
    let batch = [];
    try {
        await new Promise((resolve, reject) => {
            const stream = conn.connection.query(sql, params).stream({ highWaterMark: 1000 });
            let flushing = Promise.resolve();
            let failed = false;
            const flush = () => {
                if (!batch.length) return Promise.resolve();
                const rows = batch;
                batch = [];
                return ch.insert(table, rows).then(() => {
                    total += rows.length;
                    if (onBatch) onBatch(total);
                });
            };
            stream.on("data", (r) => {
                if (failed) return;
                if (Number(r.id) > maxId) maxId = Number(r.id);
                batch.push(toClickHouseRow(table, r));
                if (batch.length >= batchSize) {
                    stream.pause();
                    flushing = flushing.then(flush).then(() => stream.resume()).catch((err) => {
                        failed = true;
                        stream.destroy();
                        reject(err);
                    });
                }
            });
            stream.on("error", reject);
            stream.on("end", () => {
                if (failed) return;
                flushing.then(flush).then(resolve).catch(reject);
            });
        });
    } finally {
        conn.release();
    }
    return { rows: total, maxId };
}

/** Split a .sql file into statements (ignores -- comment lines). */
function splitSqlFile(file) {
    const text = fs.readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n");
    return text.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean);
}

async function mysqlSymbols(table) {
    assertTable(table);
    const rows = await db.query(`SELECT DISTINCT symbol FROM \`${table}\` ORDER BY symbol`);
    return rows.map((r) => r.symbol);
}

async function mysqlMaxId(table) {
    assertTable(table);
    const rows = await db.query(`SELECT COALESCE(MAX(id), 0) AS max_id FROM \`${table}\``);
    return Number(rows[0].max_id) || 0;
}

async function getSyncState(table) {
    const rows = await ch.select(
        "SELECT last_id FROM bazaar_sync.sync_state FINAL WHERE table_name = {t:String}",
        { t: table }
    );
    return rows.length ? Number(rows[0].last_id) : null;
}

async function setSyncState(table, lastId) {
    await ch.insert("bazaar_sync.sync_state", [{ table_name: table, last_id: lastId }]);
}

/** 'YYYY-MM' list from..to inclusive. */
function monthRange(from, to) {
    const out = [];
    let [y, m] = from.split("-").map(Number);
    const [ty, tm] = to.split("-").map(Number);
    while (y < ty || (y === ty && m <= tm)) {
        out.push(`${y}-${String(m).padStart(2, "0")}`);
        m++;
        if (m > 12) { m = 1; y++; }
    }
    return out;
}

function monthBounds(ym) {
    const [y, m] = ym.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return [`${ym}-01`, `${ym}-${String(last).padStart(2, "0")}`];
}

function istToday() {
    // IST date without relying on the server's timezone.
    const d = new Date(Date.now() + 5.5 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
}

function addDays(dateStr, n) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d) + n * 86400000);
    return dt.toISOString().slice(0, 10);
}

/**
 * Rebuild candles for a date range (optionally a symbol list) from
 * ohlcv_data's 1-minute rows. Idempotent.
 * Intraday buckets start at 09:15 (minute 555) — the same formula also works
 * for 24h symbols, it just aligns their buckets to :15 past.
 */
async function buildCandles({ fromDate, toDate, symbols = null, intervals = [5, 15, 60, 1440] }) {
    if (!DATE_ARG.test(fromDate) || !DATE_ARG.test(toDate)) throw new Error("buildCandles: dates must be YYYY-MM-DD");
    const params = { from: fromDate, to: toDate };
    let symbolFilter = "";
    if (symbols && symbols.length) {
        symbolFilter = "AND symbol IN {symbols:Array(String)}";
        params.symbols = symbols.map(String);
    }
    for (const n of intervals) {
        const step = Number(n);
        if (!Number.isInteger(step) || step <= 0) throw new Error(`buildCandles: bad interval ${n}`);
        // b = bucket start minute; buckets are anchored at 09:15 (minute 555).
        const bucketExpr = step === 1440
            ? "'00:00:00'"
            : `concat(leftPad(toString(intDiv(b, 60)), 2, '0'), ':', leftPad(toString(b % 60), 2, '0'), ':00')`;
        await ch.command(`
            INSERT INTO bazaar_sync.candles (symbol, interval_min, trade_date, bucket_time, open, high, low, close, volume, minutes)
            SELECT symbol, ${step} AS interval_min, trade_date, ${bucketExpr} AS bucket_time,
                   argMin(open, trade_time), max(high), min(low), argMax(close, trade_time),
                   toInt64(sum(ifNull(volume, 0))), toUInt16(count())
            FROM (
                SELECT symbol, trade_date, trade_time, open, high, low, close, volume,
                       toInt32(substring(trade_time, 1, 2)) * 60 + toInt32(substring(trade_time, 4, 2)) AS m,
                       m - ((((m - 555) % ${step}) + ${step}) % ${step}) AS b
                FROM bazaar_sync.ohlcv_data FINAL
                WHERE trade_date BETWEEN {from:Date} AND {to:Date}
                  AND open IS NOT NULL AND high IS NOT NULL AND low IS NOT NULL AND close IS NOT NULL
                  ${symbolFilter}
            )
            GROUP BY symbol, trade_date, bucket_time
        `, {}, params);
    }
}

function parseArgs(argv = process.argv.slice(2)) {
    const args = { _: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a.startsWith("--")) {
            const key = a.slice(2);
            const next = argv[i + 1];
            if (next === undefined || next.startsWith("--")) args[key] = true;
            else { args[key] = next; i++; }
        } else args._.push(a);
    }
    return args;
}

const DATE_ARG = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_ARG = /^\d{4}-\d{2}$/;

async function shutdown(code = 0) {
    try { await ch.close(); } catch { /* ignore */ }
    try { await db.pool.end(); } catch { /* ignore */ }
    process.exit(code);
}

module.exports = {
    TABLES, assertTable, toClickHouseRow, copyMysqlToClickHouse, splitSqlFile,
    mysqlSymbols, mysqlMaxId, getSyncState, setSyncState, monthRange, monthBounds,
    istToday, addDays, buildCandles, parseArgs, DATE_ARG, MONTH_ARG, shutdown,
    SCHEMA_FILE: path.join(__dirname, "schema.sql"),
};
