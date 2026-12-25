// server/scripts/mysql/spaceReport.js
// STRICTLY READ-ONLY MySQL space report + Google Drive archive verification.
//
// Usage:
//   node scripts/mysql/spaceReport.js [--json] [--quota-mb=3072] [--skip-drive]
//
// Reports:
//   1. Every table size from information_schema.TABLES (data MB, index MB, total MB, est rows).
//   2. For option_chain_history, futures_history, ohlcv_data:
//      date range, row count, distinct dates per (symbol, year).
//   3. Cross-check against Google Drive (read-only) to flag which symbol+year archives
//      have a valid SHA256, missing SHA256, or duplicate filenames in one folder.

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env"), quiet: true });
const { pool } = require("../../config/db");
const { getDriveClient, getEffectiveRootFolderId } = require("../../services/googleDriveService");
const {
    extractDriveSha256,
    extractDriveRowCount,
    selectVerifiedDriveFile,
} = require("../../services/driveArchiveIntegrity");

const HISTORY_TABLES = [
    { table: "option_chain_history", folder: "Option Chain", dataset: "option_chain" },
    { table: "futures_history", folder: "Futures", dataset: "futures" },
    { table: "ohlcv_data", folder: "Stocks OHLCV", dataset: "ohlcv_1m" },
];

const isDir = (f) => f.mimeType === "application/vnd.google-apps.folder";

function parseArgs() {
    const out = { json: false, quotaMb: 3072, skipDrive: false };
    for (const a of process.argv.slice(2)) {
        if (a === "--json") out.json = true;
        else if (a === "--skip-drive") out.skipDrive = true;
        else if (a.startsWith("--quota-mb=")) out.quotaMb = Number(a.split("=")[1]) || 3072;
    }
    return out;
}

async function listFolder(drive, parentId) {
    let token = null;
    const out = [];
    do {
        const res = await drive.files.list({
            q: `'${parentId}' in parents and trashed = false`,
            fields: "nextPageToken, files(id, name, mimeType, size, description, modifiedTime)",
            pageSize: 1000,
            pageToken: token || undefined,
        });
        out.push(...(res.data.files || []));
        token = res.data.nextPageToken;
    } while (token);
    return out;
}

async function indexDriveArchives(drive, rootId) {
    const top = await listFolder(drive, rootId);
    const result = {}; // dataset -> Map(`${symbol}:${year}` -> { selection, file, sha256, rowCount, duplicates, reason })
    const duplicatesLog = [];

    for (const spec of HISTORY_TABLES) {
        const map = new Map();
        result[spec.dataset] = map;
        const catFolder = top.find((f) => f.name.toLowerCase() === spec.folder.toLowerCase());
        if (!catFolder) continue;

        const yearFolders = (await listFolder(drive, catFolder.id)).filter(isDir);
        for (const yf of yearFolders) {
            const year = yf.name;
            if (!/^\d{4}$/.test(year)) continue;
            const symFolders = (await listFolder(drive, yf.id)).filter(isDir);
            for (let i = 0; i < symFolders.length; i += 10) {
                const batch = symFolders.slice(i, i + 10);
                const listings = await Promise.all(
                    batch.map(async (sf) => ({ sym: sf.name.toUpperCase(), files: await listFolder(drive, sf.id) }))
                );
                for (const { sym, files } of listings) {
                    const csvs = files.filter((f) => !isDir(f) && f.name.endsWith(".csv.gz"));
                    if (!csvs.length) continue;
                    const sel = selectVerifiedDriveFile(csvs, {
                        logger: {
                            warn: (msg) => duplicatesLog.push({ dataset: spec.dataset, symbol: sym, year, msg }),
                        },
                    });
                    const chosen = sel.file || null;
                    map.set(`${sym}:${year}`, {
                        dataset: spec.dataset,
                        symbol: sym,
                        year,
                        filesFound: csvs.length,
                        fileId: chosen?.id || null,
                        fileName: chosen?.name || null,
                        sizeBytes: chosen ? Number(chosen.size || 0) : null,
                        sha256: sel.sha256,
                        rowCount: chosen ? extractDriveRowCount(chosen.description) : null,
                        status: sel.reason,
                        duplicates: sel.duplicates.length,
                        rawHashes: csvs.map((f) => ({
                            id: f.id,
                            name: f.name,
                            size: Number(f.size || 0),
                            sha256: extractDriveSha256(f.description),
                        })),
                    });
                }
            }
        }
    }
    return { archives: result, duplicatesLog };
}

async function main() {
    const args = parseArgs();

    const [tables] = await pool.query(
        `SELECT
            table_name AS tableName,
            COALESCE(table_rows, 0) AS estRows,
            ROUND(COALESCE(data_length, 0) / 1048576, 2) AS dataMB,
            ROUND(COALESCE(index_length, 0) / 1048576, 2) AS indexMB,
            ROUND((COALESCE(data_length, 0) + COALESCE(index_length, 0)) / 1048576, 2) AS totalMB,
            ROUND(COALESCE(data_free, 0) / 1048576, 2) AS freeMB
         FROM information_schema.TABLES
         WHERE table_schema = DATABASE()
         ORDER BY (COALESCE(data_length, 0) + COALESCE(index_length, 0)) DESC`
    );

    const totalDbMB = Math.round(tables.reduce((s, t) => s + Number(t.totalMB || 0), 0) * 100) / 100;
    const quotaPct = Math.round((totalDbMB / args.quotaMb) * 1000) / 10;

    let driveData = { archives: {}, duplicatesLog: [] };
    let driveError = null;
    if (!args.skipDrive) {
        try {
            const drive = await getDriveClient();
            const rootId = getEffectiveRootFolderId();
            driveData = await indexDriveArchives(drive, rootId);
        } catch (err) {
            driveError = err.message;
        }
    }

    const historyCoverage = {};
    for (const spec of HISTORY_TABLES) {
        let rows = [];
        try {
            const [res] = await pool.query(
                `SELECT
                    symbol,
                    YEAR(trade_date) AS yr,
                    COUNT(*) AS rowCount,
                    COUNT(DISTINCT trade_date) AS distinctDates,
                    DATE_FORMAT(MIN(trade_date), '%Y-%m-%d') AS minDate,
                    DATE_FORMAT(MAX(trade_date), '%Y-%m-%d') AS maxDate
                 FROM ${spec.table}
                 GROUP BY symbol, YEAR(trade_date)
                 ORDER BY symbol ASC, yr ASC`
            );
            rows = res;
        } catch (err) {
            historyCoverage[spec.table] = { error: err.message, rows: [] };
            continue;
        }

        const driveMap = driveData.archives[spec.dataset] || new Map();
        const enriched = rows.map((r) => {
            const sym = String(r.symbol).toUpperCase();
            const yr = String(r.yr);
            const arch = driveMap.get(`${sym}:${yr}`) || null;
            return {
                symbol: sym,
                year: yr,
                mysqlRows: Number(r.rowCount),
                distinctDates: Number(r.distinctDates),
                minDate: r.minDate,
                maxDate: r.maxDate,
                driveArchive: arch
                    ? {
                          status: arch.status,
                          fileName: arch.fileName,
                          sha256Present: Boolean(arch.sha256),
                          sha256Prefix: arch.sha256 ? arch.sha256.slice(0, 12) : null,
                          driveRowCount: arch.rowCount,
                          sizeMB: arch.sizeBytes != null ? Math.round((arch.sizeBytes / 1048576) * 100) / 100 : null,
                          duplicates: arch.duplicates,
                      }
                    : { status: args.skipDrive ? "drive_skipped" : "missing_on_drive" },
            };
        });
        historyCoverage[spec.table] = {
            groups: enriched.length,
            verifiedOnDrive: enriched.filter((x) => x.driveArchive.sha256Present).length,
            missingOnDrive: enriched.filter((x) => x.driveArchive.status === "missing_on_drive").length,
            ambiguousOrNoSha: enriched.filter(
                (x) => !x.driveArchive.sha256Present && x.driveArchive.status !== "missing_on_drive" && x.driveArchive.status !== "drive_skipped"
            ).length,
            rows: enriched,
        };
    }

    const report = {
        generatedAt: new Date().toISOString(),
        mode: "READ_ONLY",
        database: {
            totalMB: totalDbMB,
            quotaMB: args.quotaMb,
            usedPct: quotaPct,
            tableCount: tables.length,
        },
        driveError,
        duplicateWarnings: driveData.duplicatesLog,
        tables,
        historyCoverage,
    };

    if (args.json) {
        console.log(JSON.stringify(report, null, 2));
    } else {
        console.log(`=== MySQL Space Report (READ-ONLY) — ${report.generatedAt} ===`);
        console.log(`Total DB: ${totalDbMB} MB / ${args.quotaMb} MB (${quotaPct}%) across ${tables.length} tables`);
        if (driveError) console.log(`Drive check warning: ${driveError}`);
        console.log("\nTop 20 tables by size:");
        for (const t of tables.slice(0, 20)) {
            console.log(`  ${String(t.tableName).padEnd(32)} total=${String(t.totalMB).padStart(8)}MB  data=${String(t.dataMB).padStart(8)}MB  idx=${String(t.indexMB).padStart(8)}MB  estRows=${t.estRows}`);
        }
        for (const spec of HISTORY_TABLES) {
            const cov = historyCoverage[spec.table];
            console.log(`\n${spec.table}: groups=${cov.groups ?? 0} verifiedOnDrive=${cov.verifiedOnDrive ?? 0} missing=${cov.missingOnDrive ?? 0} ambiguous/noSha=${cov.ambiguousOrNoSha ?? 0}`);
            for (const row of (cov.rows || []).slice(0, 25)) {
                console.log(`  ${row.symbol.padEnd(12)} ${row.year} rows=${String(row.mysqlRows).padStart(9)} dates=${String(row.distinctDates).padStart(3)} (${row.minDate}..${row.maxDate}) drive=${row.driveArchive.status}`);
            }
            if ((cov.rows || []).length > 25) console.log(`  ... +${cov.rows.length - 25} more (pass --json for full list)`);
        }
        if (driveData.duplicatesLog.length) {
            console.log(`\nDuplicate filename warnings (${driveData.duplicatesLog.length}):`);
            for (const d of driveData.duplicatesLog.slice(0, 20)) console.log(`  ${d.msg}`);
        }
    }

    await pool.end();
}

if (require.main === module) {
    main().catch((err) => {
        console.error("[spaceReport] Error:", err.message);
        process.exit(1);
    });
}
