// server/scripts/parquet/buildOffServer.js
// Off-server Parquet builder (runs on GitHub Actions or Nike's Mac — NEVER on Hostinger!).
//
// Pipeline:
//   1. Enforce PARQUET_ALLOWED_YEARS allowlist (default: "2026").
//   2. List Drive `.csv.gz` archives for target symbol(s) + dataset(s).
//   3. Select strictly via `selectVerifiedDriveFile()` — refuses missing SHA256
//      and NEVER picks duplicate filenames by size or order (logs all duplicates).
//   4. Download with retry + backoff (concurrency 2-3), verify SHA256 matches Drive.
//   5. Convert via DuckDB to ZSTD-compressed, sorted Parquet:
//        option_chain/symbol=SYM/year=YYYY/expiry=YYYY-MM-DD.parquet  (sort: trade_date, trade_time, strike)
//        futures/symbol=SYM/year=YYYY/month=MM.parquet                 (sort: trade_date, trade_time)
//        ohlcv_1m/symbol=SYM/year=YYYY.parquet                         (sort: trade_date, trade_time)
//        candles/tf=5m|15m|1h|1d/symbol=SYM/year=YYYY.parquet          (precomputed rollups)
//      Row group size: 75,000 (within 50-100k target).
//   6. Build manifest.json (path, dataset, symbol, year, expiry/month/tf, sizeBytes,
//      sha256, rowCount, minDate, maxDate, sourceDriveSha256, tier).
//   7. Unless --no-upload, upload Parquet + manifest.json to Drive folder `parquet-${year}/`
//      (concurrency 2-3, skipping unchanged SHA256).
//
// Usage:
//   npm run parquet:build -- --year=2026 [--symbol=NIFTY] [--symbols=NIFTY,BANKNIFTY]
//                            [--no-upload] [--dry-run] [--out-dir=/path/to/out]

const fs = require("fs");
const path = require("path");
const { pipeline } = require("stream/promises");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env"), quiet: true });

const { getDriveClient, getEffectiveRootFolderId } = require("../../services/googleDriveService");
const {
    HOT_INDICES,
    partitionRelPath,
    sha256File,
} = require("../../services/parquetCatalog");
const {
    assertAllowedYear,
    selectVerifiedDriveFile,
} = require("../../services/driveArchiveIntegrity");

let duckdb = null;
try {
    duckdb = require("duckdb");
} catch (err) {
    // Only required when actually converting (not in --dry-run).
}

const DATASET_FOLDER = {
    option_chain: "Option Chain",
    futures: "Futures",
    ohlcv_1m: "Stocks OHLCV",
};

const ROW_GROUP_SIZE = Math.min(100000, Math.max(50000, Number(process.env.PARQUET_ROW_GROUP_SIZE || 75000)));
const UPLOAD_CONCURRENCY = Math.min(3, Math.max(1, Number(process.env.PARQUET_DRIVE_CONCURRENCY || 2)));
const CANDLE_TFS = [
    { tf: "5m", bucketExpr: "CAST(trade_date AS VARCHAR) || ' ' || lpad(CAST(EXTRACT(hour FROM CAST(trade_time AS TIME)) AS VARCHAR), 2, '0') || ':' || lpad(CAST((FLOOR(EXTRACT(minute FROM CAST(trade_time AS TIME)) / 5) * 5)::INT AS VARCHAR), 2, '0') || ':00'" },
    { tf: "15m", bucketExpr: "CAST(trade_date AS VARCHAR) || ' ' || lpad(CAST(EXTRACT(hour FROM CAST(trade_time AS TIME)) AS VARCHAR), 2, '0') || ':' || lpad(CAST((FLOOR(EXTRACT(minute FROM CAST(trade_time AS TIME)) / 15) * 15)::INT AS VARCHAR), 2, '0') || ':00'" },
    { tf: "1h", bucketExpr: "CAST(trade_date AS VARCHAR) || ' ' || lpad(CAST(EXTRACT(hour FROM CAST(trade_time AS TIME)) AS VARCHAR), 2, '0') || ':00:00'" },
    { tf: "1d", bucketExpr: "CAST(trade_date AS VARCHAR) || ' 00:00:00'" },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isDir = (f) => f.mimeType === "application/vnd.google-apps.folder";
const sqlStr = (v) => `'${String(v).replace(/'/g, "''")}'`;

function parseArgs(argv = process.argv.slice(2)) {
    const out = {
        year: "2026",
        symbols: null,
        datasets: ["option_chain", "futures", "ohlcv_1m"],
        noUpload: false,
        dryRun: false,
        outDir: path.resolve(__dirname, "..", "..", "data", "parquet-build"),
        tmpDir: path.resolve(__dirname, "..", "..", "data", "parquet-build-tmp"),
    };
    for (const a of argv) {
        if (a === "--no-upload") out.noUpload = true;
        else if (a === "--dry-run") out.dryRun = true;
        else if (a.startsWith("--year=")) out.year = a.split("=")[1].trim();
        else if (a.startsWith("--symbol=")) out.symbols = [a.split("=")[1].trim().toUpperCase()];
        else if (a.startsWith("--symbols=")) {
            out.symbols = a.split("=")[1].split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
        } else if (a.startsWith("--dataset=")) out.datasets = [a.split("=")[1].trim()];
        else if (a.startsWith("--out-dir=")) out.outDir = path.resolve(a.split("=")[1].trim());
        else if (a.startsWith("--tmp-dir=")) out.tmpDir = path.resolve(a.split("=")[1].trim());
    }
    return out;
}

function runDuck(conn, sql) {
    return new Promise((resolve, reject) => {
        conn.all(sql, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });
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

async function ensureFolder(drive, parentId, name) {
    const existing = await listFolder(drive, parentId);
    const found = existing.find((f) => isDir(f) && f.name === name);
    if (found) return found.id;
    const created = await drive.files.create({
        requestBody: {
            name,
            mimeType: "application/vnd.google-apps.folder",
            parents: [parentId],
        },
        fields: "id",
    });
    return created.data.id;
}

async function downloadWithRetry(drive, fileId, destPath, expectedSize = 0) {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    for (let attempt = 1; attempt <= 5; attempt++) {
        try {
            const res = await drive.files.get({ fileId, alt: "media" }, { responseType: "stream" });
            await pipeline(res.data, fs.createWriteStream(destPath));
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
            console.warn(`[buildOffServer] Download retry ${attempt}/5 in ${backoff}ms: ${err.message}`);
            await sleep(backoff);
        }
    }
}

async function convertFile({ csvGzPath, dataset, symbol, year, sourceDriveSha256, outDir, tmpDir }) {
    if (!duckdb) throw new Error("DuckDB native module is required to build Parquet off-server");
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(tmpDir, { recursive: true });

    const db = new duckdb.Database(":memory:");
    const conn = db.connect();
    const sym = String(symbol).toUpperCase();
    const tier = HOT_INDICES.has(sym) ? "hot" : "cold";
    const entries = [];

    const registerOutput = async (rel, meta) => {
        const dest = path.join(outDir, rel);
        const stat = fs.statSync(dest);
        const stats = await runDuck(
            conn,
            `SELECT COUNT(*)::BIGINT AS cnt, CAST(MIN(trade_date) AS VARCHAR) AS min_d, CAST(MAX(trade_date) AS VARCHAR) AS max_d FROM read_parquet(${sqlStr(dest)})`
        );
        const s = stats[0] || {};
        entries.push({
            path: rel.replace(/\\/g, "/"),
            dataset: meta.dataset,
            symbol: sym,
            year: String(year),
            expiry: meta.expiry || null,
            month: meta.month || null,
            tf: meta.tf || null,
            sizeBytes: stat.size,
            sha256: sha256File(dest),
            rowCount: Number(s.cnt || 0),
            minDate: s.min_d ? String(s.min_d).slice(0, 10) : null,
            maxDate: s.max_d ? String(s.max_d).slice(0, 10) : null,
            sourceDriveSha256,
            tier,
        });
    };

    try {
        // Detect whether CSV has an `id` column so SELECT * works with or without it.
        const cols = await runDuck(conn, `DESCRIBE SELECT * FROM read_csv_auto(${sqlStr(csvGzPath)}, ignore_errors=true) LIMIT 1`);
        const hasId = cols.some((c) => String(c.column_name).toLowerCase() === "id");
        const selectExpr = hasId ? "* EXCLUDE (id)" : "*";

        if (dataset === "option_chain") {
            const exps = await runDuck(
                conn,
                `SELECT DISTINCT CAST(expiry AS VARCHAR) AS exp FROM read_csv_auto(${sqlStr(csvGzPath)}, ignore_errors=true) WHERE expiry IS NOT NULL ORDER BY exp`
            );
            for (const row of exps) {
                const exp = String(row.exp).slice(0, 10);
                if (!/^\d{4}-\d{2}-\d{2}$/.test(exp)) continue;
                const rel = partitionRelPath({ dataset, symbol: sym, year, expiry: exp });
                const dest = path.join(outDir, rel);
                fs.mkdirSync(path.dirname(dest), { recursive: true });
                const tmpOut = path.join(tmpDir, `${sym}_${exp}_${process.pid}.parquet`);
                await runDuck(
                    conn,
                    `COPY (
                        SELECT ${selectExpr}
                        FROM read_csv_auto(${sqlStr(csvGzPath)}, ignore_errors=true)
                        WHERE CAST(expiry AS VARCHAR) = ${sqlStr(exp)}
                        ORDER BY trade_date, trade_time, strike
                    ) TO ${sqlStr(tmpOut)} (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE ${ROW_GROUP_SIZE});`
                );
                fs.renameSync(tmpOut, dest);
                await registerOutput(rel, { dataset, expiry: exp });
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
                const dest = path.join(outDir, rel);
                fs.mkdirSync(path.dirname(dest), { recursive: true });
                const tmpOut = path.join(tmpDir, `${sym}_FUT_${year}_${mm}_${process.pid}.parquet`);
                await runDuck(
                    conn,
                    `COPY (
                        SELECT ${selectExpr}
                        FROM read_csv_auto(${sqlStr(csvGzPath)}, ignore_errors=true)
                        WHERE strftime(CAST(trade_date AS DATE), '%m') = ${sqlStr(mm)}
                        ORDER BY trade_date, trade_time
                    ) TO ${sqlStr(tmpOut)} (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE ${ROW_GROUP_SIZE});`
                );
                fs.renameSync(tmpOut, dest);
                await registerOutput(rel, { dataset, month: mm });
            }
        } else if (dataset === "ohlcv_1m") {
            const rel = partitionRelPath({ dataset, symbol: sym, year });
            const dest = path.join(outDir, rel);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            const tmpOut = path.join(tmpDir, `${sym}_OHLCV_${year}_${process.pid}.parquet`);
            await runDuck(
                conn,
                `COPY (
                    SELECT ${selectExpr}
                    FROM read_csv_auto(${sqlStr(csvGzPath)}, ignore_errors=true)
                    ORDER BY trade_date, trade_time
                ) TO ${sqlStr(tmpOut)} (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE ${ROW_GROUP_SIZE});`
            );
            fs.renameSync(tmpOut, dest);
            await registerOutput(rel, { dataset });

            // Precompute 5m, 15m, 1h, 1d candle rollups from the clean 1m Parquet.
            for (const { tf, bucketExpr } of CANDLE_TFS) {
                const cRel = partitionRelPath({ dataset: "candles", symbol: sym, year, tf });
                const cDest = path.join(outDir, cRel);
                fs.mkdirSync(path.dirname(cDest), { recursive: true });
                const cTmp = path.join(tmpDir, `${sym}_${tf}_${year}_${process.pid}.parquet`);
                await runDuck(
                    conn,
                    `COPY (
                        SELECT
                            ${sqlStr(sym)} AS symbol,
                            CAST(MIN(trade_date) AS DATE) AS trade_date,
                            SUBSTRING(bucket, 12, 8) AS trade_time,
                            arg_min(open, CAST(trade_date AS VARCHAR) || ' ' || CAST(trade_time AS VARCHAR)) AS open,
                            MAX(high) AS high,
                            MIN(low) AS low,
                            arg_max(close, CAST(trade_date AS VARCHAR) || ' ' || CAST(trade_time AS VARCHAR)) AS close,
                            SUM(COALESCE(volume, 0))::BIGINT AS volume
                        FROM (
                            SELECT *, (${bucketExpr}) AS bucket
                            FROM read_parquet(${sqlStr(dest)})
                        )
                        GROUP BY bucket
                        ORDER BY bucket
                    ) TO ${sqlStr(cTmp)} (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE ${ROW_GROUP_SIZE});`
                );
                fs.renameSync(cTmp, cDest);
                await registerOutput(cRel, { dataset: "candles", tf });
            }
        }
    } finally {
        try { db.close(); } catch { /* ignore */ }
    }
    return entries;
}

async function uploadFileToDrive(drive, targetRootId, relPath, absPath, sha256) {
    const parts = relPath.replace(/\\/g, "/").split("/");
    const fileName = parts.pop();
    let parentId = targetRootId;
    for (const seg of parts) {
        parentId = await ensureFolder(drive, parentId, seg);
    }
    const existing = (await listFolder(drive, parentId)).filter((f) => !isDir(f) && f.name === fileName);
    if (existing.length === 1 && String(existing[0].description || "").toLowerCase().includes(`sha256: ${sha256}`)) {
        return { skipped: true, fileId: existing[0].id };
    }
    const description = `BazaarSync Parquet Partition - SHA256: ${sha256}`;
    if (existing.length === 1) {
        const res = await drive.files.update({
            fileId: existing[0].id,
            requestBody: { description },
            media: { mimeType: "application/octet-stream", body: fs.createReadStream(absPath) },
            fields: "id",
        });
        return { updated: true, fileId: res.data.id };
    }
    const res = await drive.files.create({
        requestBody: { name: fileName, parents: [parentId], description },
        media: { mimeType: "application/octet-stream", body: fs.createReadStream(absPath) },
        fields: "id",
    });
    return { created: true, fileId: res.data.id };
}

async function runPool(items, concurrency, fn) {
    const results = [];
    for (let i = 0; i < items.length; i += concurrency) {
        const batch = items.slice(i, i + concurrency);
        results.push(...(await Promise.all(batch.map(fn))));
    }
    return results;
}

async function main() {
    const args = parseArgs();
    const year = assertAllowedYear(args.year);
    const symbols = args.symbols && args.symbols.length ? args.symbols : [...HOT_INDICES];

    console.log(`[buildOffServer] year=${year} symbols=${symbols.join(",")} datasets=${args.datasets.join(",")} dryRun=${args.dryRun} upload=${!args.noUpload}`);

    const drive = await getDriveClient();
    const rootId = getEffectiveRootFolderId();
    const top = await listFolder(drive, rootId);

    const manifestPath = path.join(args.outDir, "manifest.json");
    let manifestFiles = [];
    const manifestMap = new Map();
    if (fs.existsSync(manifestPath)) {
        try {
            const prev = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
            for (const f of prev.files || []) manifestMap.set(f.path, f);
        } catch { /* rebuild */ }
    }

    const refused = [];
    for (const sym of symbols) {
        for (const ds of args.datasets) {
            const cat = top.find((f) => isDir(f) && f.name.toLowerCase() === DATASET_FOLDER[ds].toLowerCase());
            if (!cat) continue;
            const yf = (await listFolder(drive, cat.id)).find((f) => isDir(f) && f.name === year);
            if (!yf) continue;
            const sf = (await listFolder(drive, yf.id)).find((f) => isDir(f) && f.name.toUpperCase() === sym);
            if (!sf) continue;

            const files = (await listFolder(drive, sf.id)).filter((f) => !isDir(f) && f.name.endsWith(".csv.gz"));
            const sel = selectVerifiedDriveFile(files);
            if (!sel.file || !sel.sha256) {
                console.warn(`[buildOffServer] REFUSED ${sym}/${ds}/${year}: ${sel.reason}`);
                refused.push({ symbol: sym, dataset: ds, year, reason: sel.reason, duplicates: sel.duplicates.length });
                continue;
            }
            if (args.dryRun) {
                console.log(`[buildOffServer] [DRY-RUN] Would convert ${sel.file.name} (${(Number(sel.file.size || 0) / 1048576).toFixed(1)} MB) sha=${sel.sha256.slice(0, 12)}`);
                continue;
            }

            fs.mkdirSync(args.tmpDir, { recursive: true });
            const tmpCsv = path.join(args.tmpDir, `${sym}_${ds}_${year}_${sel.file.id}.csv.gz`);
            try {
                console.log(`[buildOffServer] Downloading ${sel.file.name}...`);
                await downloadWithRetry(drive, sel.file.id, tmpCsv, Number(sel.file.size || 0));
                const actualSha = sha256File(tmpCsv);
                if (actualSha !== sel.sha256) {
                    refused.push({ symbol: sym, dataset: ds, year, reason: `sha_mismatch(expected=${sel.sha256.slice(0, 12)},actual=${actualSha.slice(0, 12)})` });
                    continue;
                }
                const built = await convertFile({
                    csvGzPath: tmpCsv,
                    dataset: ds,
                    symbol: sym,
                    year,
                    sourceDriveSha256: actualSha,
                    outDir: args.outDir,
                    tmpDir: args.tmpDir,
                });
                for (const e of built) manifestMap.set(e.path, e);
                console.log(`[buildOffServer] Built ${built.length} partition(s) for ${sym}/${ds}/${year}`);
            } finally {
                if (fs.existsSync(tmpCsv)) {
                    try { fs.unlinkSync(tmpCsv); } catch { /* ignore */ }
                }
            }
        }
    }

    if (args.dryRun) {
        console.log(`[buildOffServer] Dry-run finished. Refused: ${refused.length}`);
        return;
    }

    manifestFiles = [...manifestMap.values()].sort((a, b) => a.path.localeCompare(b.path));
    fs.mkdirSync(args.outDir, { recursive: true });
    const manifestObj = {
        version: 2,
        year,
        generatedAt: new Date().toISOString(),
        rowGroupSize: ROW_GROUP_SIZE,
        compression: "ZSTD",
        totalFiles: manifestFiles.length,
        totalBytes: manifestFiles.reduce((s, f) => s + Number(f.sizeBytes || 0), 0),
        files: manifestFiles,
    };
    const tmpManifest = `${manifestPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmpManifest, JSON.stringify(manifestObj, null, 2));
    fs.renameSync(tmpManifest, manifestPath);
    console.log(`[buildOffServer] Wrote ${manifestPath} (${manifestFiles.length} files, ${(manifestObj.totalBytes / 1048576).toFixed(2)} MB)`);

    if (!args.noUpload && manifestFiles.length) {
        const parquetFolderId = await ensureFolder(drive, rootId, `parquet-${year}`);
        let uploaded = 0;
        await runPool(manifestFiles, UPLOAD_CONCURRENCY, async (entry) => {
            const abs = path.join(args.outDir, entry.path);
            if (!fs.existsSync(abs)) return;
            const res = await uploadFileToDrive(drive, parquetFolderId, entry.path, abs, entry.sha256);
            if (!res.skipped) uploaded++;
        });
        const mSha = sha256File(manifestPath);
        await uploadFileToDrive(drive, parquetFolderId, "manifest.json", manifestPath, mSha);
        console.log(`[buildOffServer] Uploaded ${uploaded} new/changed Parquet files + manifest.json (sha=${mSha.slice(0, 12)}) to Drive folder parquet-${year}/`);
    }

    if (refused.length) {
        console.warn(`[buildOffServer] Refused archives (${refused.length}):`, JSON.stringify(refused));
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error("[buildOffServer] Fatal:", err.message);
        process.exit(1);
    });
}

module.exports = { parseArgs, convertFile, CANDLE_TFS };
