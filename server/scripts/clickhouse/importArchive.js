#!/usr/bin/env node
// Load the archive files that the archival pipeline uploaded to Google Drive
// (SYMBOL_YEAR_TYPE.csv.gz, see services/archivalPipelineService.js) back into
// ClickHouse, so old years are queryable from the VPS's local disk again.
//
// From Google Drive (uses gdrive_archive_records; read-only on Drive):
//   npm run ch:import-archive -- --from-drive
//   npm run ch:import-archive -- --from-drive --type option_chain --year 2024 --symbol NIFTY
// From a local file:
//   npm run ch:import-archive -- --file /path/NIFTY_2024_option_chain.csv.gz --type option_chain
//
// The CSV `id` column is ignored; empty cells become NULL. Re-importing a file
// is harmless (ReplacingMergeTree keeps one copy per key). Imported Drive files
// are remembered in server/data/clickhouse-archive-imports.json and skipped
// next time unless you pass --restart.
//
// Known limitation of the existing archives: the pipeline wrote 0 values as
// empty cells for option-chain columns (`${r.ce_oi || ""}`), so those come back
// as NULL rather than 0.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const db = require("../../config/db");
const ch = require("../../config/clickhouse");
const lib = require("../../clickhouse/lib");

const PROGRESS_FILE = path.join(__dirname, "../../data/clickhouse-archive-imports.json");

const TYPE_TO_TABLE = {
    option_chain: "option_chain_history",
    futures: "futures_history",
    india_vix: "ohlcv_data",
    bitcoin: "ohlcv_data",
    ohlcv: "ohlcv_data",
    stock_ohlcv: "ohlcv_data",
};

const INSERT_SETTINGS = {
    input_format_skip_unknown_fields: 1,
    input_format_with_names_use_header: 1,
    input_format_csv_empty_as_default: 1,
    input_format_null_as_default: 1,
};

function tableFor(type) {
    const table = TYPE_TO_TABLE[type];
    if (!table) throw new Error(`--type must be one of: ${Object.keys(TYPE_TO_TABLE).join(", ")}`);
    return table;
}

async function importStream(table, readable, label) {
    const t0 = Date.now();
    const gunzip = zlib.createGunzip();
    readable.on("error", (err) => gunzip.destroy(err));
    readable.pipe(gunzip);
    await ch.insert(table, gunzip, "CSVWithNames", INSERT_SETTINGS);
    console.log(`  ✓ ${label} → ${table} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

async function chCount(table, symbol, year) {
    const params = { a: `${year}-01-01`, b: `${year}-12-31` };
    let filter = "";
    if (symbol) { filter = "AND symbol = {s:String}"; params.s = symbol; }
    const [row] = await ch.select(
        `SELECT count() AS cnt FROM ${table} FINAL WHERE trade_date BETWEEN {a:Date} AND {b:Date} ${filter}`,
        params
    );
    return Number(row.cnt);
}

function loadProgress(restart) {
    if (restart || !fs.existsSync(PROGRESS_FILE)) return {};
    try { return JSON.parse(fs.readFileSync(PROGRESS_FILE, "utf8")); } catch { return {}; }
}

(async () => {
    const args = lib.parseArgs();

    if (args.file) {
        const table = tableFor(String(args.type || ""));
        const file = path.resolve(String(args.file));
        if (!fs.existsSync(file)) throw new Error(`File not found: ${file}`);
        await importStream(table, fs.createReadStream(file), path.basename(file));
        await lib.shutdown(0);
        return;
    }

    if (!args["from-drive"]) {
        console.log("Pass --from-drive or --file <path> --type <type>. See the header of this file.");
        await lib.shutdown(1);
        return;
    }

    const gdrive = require("../../services/googleDriveService");
    const where = ["status IN ('archived', 'pruned')", "gdrive_file_id IS NOT NULL"];
    const params = [];
    if (args.type) { tableFor(String(args.type)); where.push("data_type = ?"); params.push(String(args.type)); }
    if (args.year) { where.push("year = ?"); params.push(Number(args.year)); }
    if (args.symbol) { where.push("symbol = ?"); params.push(String(args.symbol).toUpperCase()); }
    const records = await db.query(
        `SELECT id, symbol, year, month, data_type, record_count, file_name, gdrive_file_id
         FROM gdrive_archive_records WHERE ${where.join(" AND ")} ORDER BY year, symbol, data_type`,
        params
    );
    const progress = loadProgress(Boolean(args.restart));
    console.log(`[ch:import-archive] ${records.length} archive file(s) in gdrive_archive_records`);

    const problems = [];
    for (const rec of records) {
        if (progress[rec.gdrive_file_id]) continue;
        const table = TYPE_TO_TABLE[rec.data_type];
        if (!table) { console.log(`  - skip ${rec.file_name}: unknown data_type ${rec.data_type}`); continue; }
        try {
            const { stream } = await gdrive.getDriveFileStream({ fileId: rec.gdrive_file_id });
            await importStream(table, stream, rec.file_name);
            const symbol = ["india_vix", "bitcoin"].includes(rec.data_type) ? null : rec.symbol;
            const count = await chCount(table, symbol, rec.year);
            const expected = Number(rec.record_count) || 0;
            if (expected && count < expected) {
                problems.push(`${rec.file_name}: archive says ${expected} rows, ClickHouse has ${count} for that symbol-year`);
            }
            progress[rec.gdrive_file_id] = { file: rec.file_name, at: new Date().toISOString(), chCount: count, expected };
            fs.mkdirSync(path.dirname(PROGRESS_FILE), { recursive: true });
            fs.writeFileSync(PROGRESS_FILE, JSON.stringify(progress, null, 2));
        } catch (err) {
            problems.push(`${rec.file_name}: ${err.message}`);
            console.log(`  ✗ ${rec.file_name}: ${err.message}`);
        }
    }

    if (problems.length) {
        console.log("\n[ch:import-archive] needs a look:");
        problems.forEach((p) => console.log(`  ${p}`));
        await lib.shutdown(2);
        return;
    }
    console.log("\n[ch:import-archive] done.");
    await lib.shutdown(0);
})().catch(async (err) => {
    console.error("[ch:import-archive] failed:", err.message);
    await lib.shutdown(1);
});
