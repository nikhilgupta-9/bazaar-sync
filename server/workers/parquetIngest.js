// server/workers/parquetIngest.js
// Standalone PM2 ingest worker: Google Drive (.csv.gz) -> verified local ZSTD Parquet partitions.
// NEVER runs inside the Express request path.
//
// Usage:
//   node workers/parquetIngest.js --hot [--year=2026]
//   node workers/parquetIngest.js --symbol=NIFTY [--year=2026]
//   node workers/parquetIngest.js --watch [--year=2026]

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { pipeline } = require("stream/promises");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });

const { getDriveClient, getEffectiveRootFolderId } = require("../services/googleDriveService");
const {
    ParquetCatalog,
    HOT_INDICES,
    DEFAULT_ROOT,
    HARD_CAP_BYTES,
    partitionRelPath,
    sha256File,
} = require("../services/parquetCatalog");
const {
    extractDriveSha256,
    assertAllowedYear,
    selectVerifiedDriveFile,
} = require("../services/driveArchiveIntegrity");

let duckdb = null;
try {
    duckdb = require("duckdb");
} catch (err) {
    console.warn("[parquetIngest] DuckDB native module unavailable:", err.message);
}

const TMP_DIR = process.env.PARQUET_TMP_DIR
    ? path.resolve(process.env.PARQUET_TMP_DIR)
    : path.resolve(DEFAULT_ROOT, "..", "export-tmp", "parquet-tmp");
const MAX_TMP_BYTES = Number(process.env.PARQUET_MAX_TMP_BYTES || 5 * 1024 * 1024 * 1024); // 5 GB
const FETCH_QUEUE_PATH = path.join(DEFAULT_ROOT, "fetch-queue.json");
const MAX_CONCURRENCY = Math.min(3, Math.max(1, Number(process.env.PARQUET_DRIVE_CONCURRENCY || 2)));

const DATASET_FOLDER = {
    option_chain: "Option Chain",
    futures: "Futures",
    ohlcv_1m: "Stocks OHLCV",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function listFolder(drive, parentId) {
    let token = null;
    const out = [];
    do {
        const res = await drive.files.list({
            q: `'${parentId}' in parents and trashed = false`,
            fields: "nextPageToken, files(id, name, mimeType, size, description, md5Checksum, modifiedTime)",
            pageSize: 1000,
            pageToken: token || undefined,
        });
        out.push(...(res.data.files || []));
        token = res.data.nextPageToken;
    } while (token);
    return out;
}

async function downloadWithRetry(drive, fileId, destPath, expectedSize = 0) {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    for (let attempt = 1; attempt <= 5; attempt++) {
        try {
            const res = await drive.files.get({ fileId, alt: "media" }, { responseType: "stream" });
            const out = fs.createWriteStream(destPath);
            await pipeline(res.data, out);
            const st = fs.statSync(destPath);
            if (expectedSize > 0 && st.size !== expectedSize) {
                throw new Error(`Incomplete download (${st.size} != ${expectedSize} bytes)`);
            }
            return destPath;
        } catch (err) {
            if (fs.existsSync(destPath)) {
                try { fs.unlinkSync(destPath); } catch { /* ignore */ }
            }
            if (attempt >= 5) throw err;
            const backoff = 1000 * 2 ** (attempt - 1);
            console.warn(`[parquetIngest] Download retry ${attempt}/5 in ${backoff}ms: ${err.message}`);
            await sleep(backoff);
        }
    }
}

function runDuck(conn, sql) {
    return new Promise((resolve, reject) => {
        conn.all(sql, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });
}

function sqlStr(v) {
    return `'${String(v).replace(/'/g, "''")}'`;
}

/**
 * Atomic move: write -> fsync -> rename into final Parquet location.
 */
function atomicInstall(tmpFile, destFile) {
    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    const fd = fs.openSync(tmpFile, "r");
    try {
        fs.fsyncSync(fd);
    } finally {
        fs.closeSync(fd);
    }
    fs.renameSync(tmpFile, destFile);
}

/**
 * Convert a single gzipped CSV into partitioned, ZSTD-compressed, sorted Parquet files.
 */
async function convertCsvGzToPartitions({ csvGzPath, dataset, symbol, year, sourceDriveSha256, catalog, tier }) {
    if (!duckdb) throw new Error("DuckDB native module is required for ingest worker");
    fs.mkdirSync(TMP_DIR, { recursive: true });

    const db = new duckdb.Database(":memory:");
    const conn = db.connect();
    const sym = String(symbol).toUpperCase();
    const installed = [];

    try {
        if (dataset === "option_chain") {
            const exps = await runDuck(
                conn,
                `SELECT DISTINCT CAST(expiry AS VARCHAR) AS exp FROM read_csv_auto(${sqlStr(csvGzPath)}, ignore_errors=true) WHERE expiry IS NOT NULL ORDER BY exp`
            );
            for (const row of exps) {
                const exp = String(row.exp).slice(0, 10);
                if (!/^\d{4}-\d{2}-\d{2}$/.test(exp)) continue;
                const rel = partitionRelPath({ dataset, symbol: sym, year, expiry: exp });
                const dest = path.join(catalog.rootDir, rel);
                const tmpOut = path.join(TMP_DIR, `${sym}_${exp}_${process.pid}_${Date.now()}.parquet`);
                await runDuck(
                    conn,
                    `COPY (
                        SELECT * EXCLUDE (id)
                        FROM read_csv_auto(${sqlStr(csvGzPath)}, ignore_errors=true)
                        WHERE CAST(expiry AS VARCHAR) = ${sqlStr(exp)}
                        ORDER BY trade_date, trade_time, strike
                    ) TO ${sqlStr(tmpOut)} (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 100000);`
                );
                const stats = await runDuck(
                    conn,
                    `SELECT COUNT(*)::BIGINT AS cnt, CAST(MIN(trade_date) AS VARCHAR) AS min_d, CAST(MAX(trade_date) AS VARCHAR) AS max_d FROM read_parquet(${sqlStr(tmpOut)})`
                );
                const s = stats[0] || {};
                atomicInstall(tmpOut, dest);
                installed.push(
                    catalog.register({
                        dataset,
                        symbol: sym,
                        year,
                        expiry: exp,
                        rowCount: Number(s.cnt || 0),
                        minDate: s.min_d ? String(s.min_d).slice(0, 10) : null,
                        maxDate: s.max_d ? String(s.max_d).slice(0, 10) : null,
                        sourceDriveSha256,
                        tier,
                    })
                );
            }
        } else if (dataset === "futures") {
            const months = await runDuck(
                conn,
                `SELECT DISTINCT strftime(CAST(trade_date AS DATE), '%m') AS mm FROM read_csv_auto(${sqlStr(csvGzPath)}, ignore_errors=true) WHERE trade_date IS NOT NULL ORDER BY mm`
            );
            for (const row of months) {
                const mm = String(row.mm || "").padStart(2, "0");
                if (!/^\d{2}$/.test(mm)) continue;
                const rel = partitionRelPath({ dataset, symbol: sym, year, month: mm });
                const dest = path.join(catalog.rootDir, rel);
                const tmpOut = path.join(TMP_DIR, `${sym}_FUT_${year}_${mm}_${process.pid}_${Date.now()}.parquet`);
                await runDuck(
                    conn,
                    `COPY (
                        SELECT * EXCLUDE (id)
                        FROM read_csv_auto(${sqlStr(csvGzPath)}, ignore_errors=true)
                        WHERE strftime(CAST(trade_date AS DATE), '%m') = ${sqlStr(mm)}
                        ORDER BY trade_date, trade_time
                    ) TO ${sqlStr(tmpOut)} (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 100000);`
                );
                const stats = await runDuck(
                    conn,
                    `SELECT COUNT(*)::BIGINT AS cnt, CAST(MIN(trade_date) AS VARCHAR) AS min_d, CAST(MAX(trade_date) AS VARCHAR) AS max_d FROM read_parquet(${sqlStr(tmpOut)})`
                );
                const s = stats[0] || {};
                atomicInstall(tmpOut, dest);
                installed.push(
                    catalog.register({
                        dataset,
                        symbol: sym,
                        year,
                        month: mm,
                        rowCount: Number(s.cnt || 0),
                        minDate: s.min_d ? String(s.min_d).slice(0, 10) : null,
                        maxDate: s.max_d ? String(s.max_d).slice(0, 10) : null,
                        sourceDriveSha256,
                        tier,
                    })
                );
            }
        } else {
            // ohlcv_1m
            const rel = partitionRelPath({ dataset, symbol: sym, year });
            const dest = path.join(catalog.rootDir, rel);
            const tmpOut = path.join(TMP_DIR, `${sym}_OHLCV_${year}_${process.pid}_${Date.now()}.parquet`);
            await runDuck(
                conn,
                `COPY (
                    SELECT * EXCLUDE (id)
                    FROM read_csv_auto(${sqlStr(csvGzPath)}, ignore_errors=true)
                    ORDER BY trade_date, trade_time
                ) TO ${sqlStr(tmpOut)} (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 100000);`
            );
            const stats = await runDuck(
                conn,
                `SELECT COUNT(*)::BIGINT AS cnt, CAST(MIN(trade_date) AS VARCHAR) AS min_d, CAST(MAX(trade_date) AS VARCHAR) AS max_d FROM read_parquet(${sqlStr(tmpOut)})`
            );
            const s = stats[0] || {};
            atomicInstall(tmpOut, dest);
            installed.push(
                catalog.register({
                    dataset,
                    symbol: sym,
                    year,
                    rowCount: Number(s.cnt || 0),
                    minDate: s.min_d ? String(s.min_d).slice(0, 10) : null,
                    maxDate: s.max_d ? String(s.max_d).slice(0, 10) : null,
                    sourceDriveSha256,
                    tier,
                })
            );
        }
    } finally {
        try { db.close(); } catch { /* ignore */ }
    }
    return installed;
}

async function ingestSymbolDataset({ drive, rootId, catalog, symbol, dataset, year = "2026", expectedSha256 = null }) {
    assertAllowedYear(year);
    const sym = String(symbol).toUpperCase();
    // Enforce catalog-sum cap guard BEFORE downloading.
    const ev = catalog.evictCold({ maxBytes: HARD_CAP_BYTES });
    if (ev.shortBytes > 0) {
        const msg = `Disk budget exceeded (short by ${Math.round(ev.shortBytes / 1048576)} MB); stopping ingest safely.`;
        catalog.recordDriveError(msg);
        console.error(`[parquetIngest] ${msg}`);
        return { skipped: true, reason: "disk_full" };
    }

    const top = await listFolder(drive, rootId);
    const catFolder = top.find((f) => f.name.toLowerCase() === DATASET_FOLDER[dataset].toLowerCase());
    if (!catFolder) return { skipped: true, reason: "category_missing" };
    const yrFolders = await listFolder(drive, catFolder.id);
    const yrFolder = yrFolders.find((f) => f.name === String(year));
    if (!yrFolder) return { skipped: true, reason: "year_missing" };
    const symFolders = await listFolder(drive, yrFolder.id);
    const symFolder = symFolders.find((f) => f.name.toUpperCase() === sym);
    if (!symFolder) return { skipped: true, reason: "symbol_missing" };

    const files = (await listFolder(drive, symFolder.id)).filter((f) => f.name.endsWith(".csv.gz"));
    if (!files.length) return { skipped: true, reason: "no_csv_gz" };

    // Prompt v2 integrity: refuse missing SHA256 & NEVER pick duplicate by size/order.
    const sel = selectVerifiedDriveFile(files, { expectedSha256 });
    if (!sel.file || !sel.sha256) {
        const msg = `Refused ${sym}/${dataset}/${year}: ${sel.reason}`;
        catalog.recordDriveError(msg);
        console.warn(`[parquetIngest] ${msg}`);
        return { skipped: true, reason: sel.reason };
    }
    const best = sel.file;
    const expectedSha = sel.sha256;

    // Skip if already ingested with same Drive SHA256.
    const existing = catalog.resolve({ dataset, symbol: sym, year });
    if (existing.length && existing.every((x) => x.entry.sourceDriveSha256 === expectedSha)) {
        return { skipped: true, reason: "up_to_date", partitions: existing.length };
    }

    fs.mkdirSync(TMP_DIR, { recursive: true });
    const tmpCsv = path.join(TMP_DIR, `${sym}_${dataset}_${year}_${best.id}.csv.gz`);
    if (Number(best.size || 0) > MAX_TMP_BYTES) {
        return { skipped: true, reason: "exceeds_tmp_cap" };
    }

    try {
        console.log(`[parquetIngest] Downloading ${best.name} (${(Number(best.size || 0) / 1048576).toFixed(1)} MB)...`);
        await downloadWithRetry(drive, best.id, tmpCsv, Number(best.size || 0));

        const actualSha = sha256File(tmpCsv);
        if (expectedSha && actualSha !== expectedSha) {
            const msg = `SHA256 mismatch for ${best.name}: expected ${expectedSha.slice(0, 12)}, got ${actualSha.slice(0, 12)}`;
            catalog.recordDriveError(msg);
            console.error(`[parquetIngest] ${msg} — keeping old local version.`);
            return { skipped: true, reason: "sha_mismatch" };
        }

        const tier = HOT_INDICES.has(sym) ? "hot" : undefined;
        const installed = await convertCsvGzToPartitions({
            csvGzPath: tmpCsv,
            dataset,
            symbol: sym,
            year,
            sourceDriveSha256: expectedSha || actualSha,
            catalog,
            tier,
        });
        console.log(`[parquetIngest] Installed ${installed.length} Parquet partition(s) for ${sym}/${dataset}/${year}`);
        return { skipped: false, installed: installed.length };
    } finally {
        if (fs.existsSync(tmpCsv)) {
            try { fs.unlinkSync(tmpCsv); } catch { /* ignore */ }
        }
    }
}

async function processFetchQueue(drive, rootId, catalog) {
    if (!fs.existsSync(FETCH_QUEUE_PATH)) return 0;
    let queue = [];
    try {
        queue = JSON.parse(fs.readFileSync(FETCH_QUEUE_PATH, "utf8")) || [];
    } catch {
        return 0;
    }
    if (!queue.length) return 0;

    // Clear queue atomically before processing so API requests can append safely.
    const tmp = `${FETCH_QUEUE_PATH}.empty.${process.pid}`;
    fs.writeFileSync(tmp, "[]");
    fs.renameSync(tmp, FETCH_QUEUE_PATH);

    let count = 0;
    for (let i = 0; i < queue.length; i += MAX_CONCURRENCY) {
        const batch = queue.slice(i, i + MAX_CONCURRENCY);
        await Promise.all(
            batch.map(async (req) => {
                try {
                    await ingestSymbolDataset({
                        drive,
                        rootId,
                        catalog,
                        symbol: req.symbol,
                        dataset: req.dataset,
                        year: req.year || "2026",
                    });
                    count++;
                } catch (err) {
                    catalog.recordDriveError(err.message);
                    console.error(`[parquetIngest] Queue job failed (${req.key}): ${err.message}`);
                }
            })
        );
    }
    return count;
}

async function main() {
    const args = Object.fromEntries(
        process.argv.slice(2).map((a) => {
            const m = a.match(/^--([a-z-]+)(?:=(.*))?$/);
            return m ? [m[1], m[2] === undefined ? true : m[2]] : [a, true];
        })
    );
    const year = String(args.year || "2026");
    const catalog = new ParquetCatalog(DEFAULT_ROOT);
    const drive = await getDriveClient();
    const rootId = await getEffectiveRootFolderId(drive);

    if (args.symbol) {
        const datasets = args.dataset ? [args.dataset] : ["option_chain", "futures", "ohlcv_1m"];
        for (const ds of datasets) {
            const r = await ingestSymbolDataset({ drive, rootId, catalog, symbol: args.symbol, dataset: ds, year });
            console.log(`[result] ${args.symbol}/${ds}/${year}:`, r);
        }
        return;
    }

    if (args.hot) {
        for (const sym of HOT_INDICES) {
            for (const ds of ["option_chain", "futures", "ohlcv_1m"]) {
                try {
                    const r = await ingestSymbolDataset({ drive, rootId, catalog, symbol: sym, dataset: ds, year });
                    console.log(`[hot] ${sym}/${ds}/${year}:`, r);
                } catch (err) {
                    catalog.recordDriveError(err.message);
                    console.error(`[hot] ${sym}/${ds}/${year} failed:`, err.message);
                }
            }
        }
        return;
    }

    if (args.watch) {
        console.log(`[parquetIngest] Watching fetch queue at ${FETCH_QUEUE_PATH} (year=${year})...`);
        while (true) {
            await processFetchQueue(drive, rootId, catalog);
            await sleep(10000);
        }
    }

    console.log("Usage: node workers/parquetIngest.js [--hot | --symbol=NIFTY | --watch] [--year=2026]");
}

if (require.main === module) {
    main().catch((err) => {
        console.error("[parquetIngest] Fatal:", err);
        process.exit(1);
    });
}

module.exports = {
    extractDriveSha256,
    convertCsvGzToPartitions,
    ingestSymbolDataset,
    processFetchQueue,
};
