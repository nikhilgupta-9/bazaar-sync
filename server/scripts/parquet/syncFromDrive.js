// server/scripts/parquet/syncFromDrive.js
// Cron-friendly Drive -> local PARQUET_ROOT sync script for Hostinger Business.
// Runs via Hostinger hPanel Cron (nightly 01:30 IST), NEVER inside the API server.
//
// Features:
//   - Lock file (<PARQUET_ROOT>/sync.lock) prevents overlapping cron runs (with stale PID recovery).
//   - Enforces PARQUET_ALLOWED_YEARS allowlist (default: "2026").
//   - Reads `parquet-${year}/manifest.json` from Drive; downloads ONLY missing or changed SHA256 files.
//   - Checks catalog disk budget (<= PARQUET_MAX_BYTES, default 20 GB) via catalog sum, NEVER statfs.
//   - Downloads to PARQUET_TMP_DIR (default: sibling `tmp`), verifies SHA256, fsyncs, atomically renames.
//   - Batching limits (--max-files, --max-seconds) so runs finish cleanly on shared hosting and resume next run.
//
// Usage:
//   node scripts/parquet/syncFromDrive.js [--year=2026] [--max-files=50] [--max-seconds=240] [--dry-run]

const fs = require("fs");
const path = require("path");
const { pipeline } = require("stream/promises");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env"), quiet: true });

const { getDriveClient, getEffectiveRootFolderId } = require("../../services/googleDriveService");
const {
    ParquetCatalog,
    HOT_INDICES,
    HARD_CAP_BYTES,
    resolveParquetRoot,
    sha256File,
} = require("../../services/parquetCatalog");
const {
    assertAllowedYear,
    selectVerifiedDriveFile,
} = require("../../services/driveArchiveIntegrity");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isDir = (f) => f.mimeType === "application/vnd.google-apps.folder";

function parseArgs(argv = process.argv.slice(2)) {
    const out = {
        year: "2026",
        maxFiles: Math.max(1, Number(process.env.PARQUET_SYNC_MAX_FILES || 50)),
        maxSeconds: Math.max(10, Number(process.env.PARQUET_SYNC_MAX_SECONDS || 240)),
        dryRun: false,
        tmpDir: process.env.PARQUET_TMP_DIR
            ? path.resolve(process.env.PARQUET_TMP_DIR)
            : path.resolve(resolveParquetRoot(), "..", "tmp"),
    };
    for (const a of argv) {
        if (a === "--dry-run") out.dryRun = true;
        else if (a.startsWith("--year=")) out.year = a.split("=")[1].trim();
        else if (a.startsWith("--max-files=")) out.maxFiles = Math.max(1, Number(a.split("=")[1]) || out.maxFiles);
        else if (a.startsWith("--max-seconds=")) out.maxSeconds = Math.max(10, Number(a.split("=")[1]) || out.maxSeconds);
        else if (a.startsWith("--tmp-dir=")) out.tmpDir = path.resolve(a.split("=")[1].trim());
    }
    return out;
}

function isPidAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

function acquireLock(lockPath, { staleMs = 2 * 3600 * 1000, now = Date.now() } = {}) {
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const fd = fs.openSync(lockPath, "wx");
            fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date(now).toISOString(), startedMs: now }));
            fs.closeSync(fd);
            return true;
        } catch (err) {
            if (err.code !== "EEXIST") throw err;
            try {
                const raw = JSON.parse(fs.readFileSync(lockPath, "utf8"));
                const age = now - Number(raw?.startedMs || 0);
                if (isPidAlive(raw?.pid) && age < staleMs) {
                    return false;
                }
                // Stale or dead PID lock — remove and retry once.
                fs.unlinkSync(lockPath);
            } catch {
                try { fs.unlinkSync(lockPath); } catch { /* ignore */ }
            }
        }
    }
    return false;
}

function releaseLock(lockPath) {
    try {
        if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
    } catch {
        // Best effort.
    }
}

function atomicInstallFile(tmpFile, destFile) {
    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    const fd = fs.openSync(tmpFile, "r");
    try {
        fs.fsyncSync(fd);
    } finally {
        fs.closeSync(fd);
    }
    fs.renameSync(tmpFile, destFile);
}

async function listFolder(drive, parentId) {
    let token = null;
    const out = [];
    do {
        const res = await drive.files.list({
            q: `'${parentId}' in parents and trashed = false`,
            fields: "nextPageToken, files(id, name, mimeType, size, description)",
            pageSize: 1000,
            pageToken: token || undefined,
        });
        out.push(...(res.data.files || []));
        token = res.data.nextPageToken;
    } while (token);
    return out;
}

async function resolveDriveFileByRelPath(drive, rootFolderId, relPath, expectedSha256) {
    const parts = relPath.replace(/\\/g, "/").split("/");
    const fileName = parts.pop();
    let parentId = rootFolderId;
    for (const seg of parts) {
        const children = await listFolder(drive, parentId);
        const dir = children.find((f) => isDir(f) && f.name === seg);
        if (!dir) return { file: null, sha256: null, reason: `folder_missing:${seg}` };
        parentId = dir.id;
    }
    const files = (await listFolder(drive, parentId)).filter((f) => !isDir(f));
    return selectVerifiedDriveFile(files, { targetName: fileName, expectedSha256 });
}

async function downloadFileWithRetry(drive, fileId, destPath, expectedSize = 0) {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    for (let attempt = 1; attempt <= 4; attempt++) {
        try {
            const res = await drive.files.get({ fileId, alt: "media" }, { responseType: "stream" });
            await pipeline(res.data, fs.createWriteStream(destPath));
            const st = fs.statSync(destPath);
            if (expectedSize > 0 && st.size !== expectedSize) {
                throw new Error(`Incomplete download (${st.size} != ${expectedSize})`);
            }
            return destPath;
        } catch (err) {
            if (fs.existsSync(destPath)) {
                try { fs.unlinkSync(destPath); } catch { /* ignore */ }
            }
            if (attempt >= 4) throw err;
            await sleep(800 * 2 ** (attempt - 1));
        }
    }
}

/**
 * Core sync logic separated for unit testing with mock downloader.
 */
async function syncManifestEntries({
    manifest,
    catalog,
    tmpDir,
    downloadFn,
    maxFiles = 50,
    maxSeconds = 240,
    maxBytes = HARD_CAP_BYTES,
    dryRun = false,
}) {
    const files = Array.isArray(manifest?.files) ? manifest.files : [];
    const deadline = Date.now() + maxSeconds * 1000;
    let downloaded = 0;
    let skipped = 0;
    let failed = 0;
    let deferred = 0;

    fs.mkdirSync(tmpDir, { recursive: true });

    // Prioritize hot indices first so users never wait.
    const sorted = [...files].sort((a, b) => {
        const ha = HOT_INDICES.has(String(a.symbol || "").toUpperCase()) ? 0 : 1;
        const hb = HOT_INDICES.has(String(b.symbol || "").toUpperCase()) ? 0 : 1;
        if (ha !== hb) return ha - hb;
        return String(a.path).localeCompare(String(b.path));
    });

    for (const entry of sorted) {
        const rel = String(entry.path || "").replace(/\\/g, "/");
        if (!rel || !entry.sha256 || !/^[a-f0-9]{64}$/i.test(entry.sha256)) {
            failed++;
            continue;
        }
        const expectedSha = entry.sha256.toLowerCase();
        const existing = catalog.data.partitions[rel];
        const dest = path.join(catalog.rootDir, rel);
        if (existing && existing.status === "ready" && existing.sha256 === expectedSha && fs.existsSync(dest)) {
            skipped++;
            continue;
        }

        if (downloaded >= maxFiles || Date.now() >= deadline) {
            deferred++;
            continue;
        }

        if (dryRun) {
            downloaded++;
            continue;
        }

        const needBytes = Number(entry.sizeBytes || 0);
        const ev = catalog.evictCold({ maxBytes, additionalBytes: needBytes });
        if (ev.shortBytes > 0) {
            const msg = `Catalog cap reached (${Math.round(maxBytes / 1048576)} MB); stopping sync safely.`;
            catalog.recordDriveError(msg);
            deferred++;
            break;
        }

        const tmpFile = path.join(tmpDir, `sync_${process.pid}_${Date.now()}_${path.basename(rel)}`);
        try {
            await downloadFn(entry, tmpFile);
            const actualSha = sha256File(tmpFile);
            if (actualSha !== expectedSha) {
                throw new Error(`SHA256 mismatch for ${rel} (expected ${expectedSha.slice(0, 12)}, got ${actualSha.slice(0, 12)})`);
            }
            atomicInstallFile(tmpFile, dest);
            catalog.register({
                dataset: entry.dataset,
                symbol: entry.symbol,
                year: entry.year,
                expiry: entry.expiry || null,
                month: entry.month || null,
                tf: entry.tf || null,
                sha256: expectedSha,
                rowCount: Number(entry.rowCount || 0),
                minDate: entry.minDate || null,
                maxDate: entry.maxDate || null,
                sourceDriveSha256: entry.sourceDriveSha256 || null,
                tier: entry.tier,
            });
            downloaded++;
        } catch (err) {
            failed++;
            catalog.recordDriveError(`${rel}: ${err.message}`);
            if (fs.existsSync(tmpFile)) {
                try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
            }
        }
    }

    return { downloaded, skipped, failed, deferred, total: files.length };
}

async function main() {
    const args = parseArgs();
    const year = assertAllowedYear(args.year);
    const rootDir = resolveParquetRoot();
    const lockPath = path.join(rootDir, "sync.lock");

    if (!acquireLock(lockPath)) {
        console.log(`[syncFromDrive] Another sync holds ${lockPath}; exiting cleanly.`);
        return;
    }

    try {
        const catalog = new ParquetCatalog(rootDir);
        const drive = await getDriveClient();
        const rootId = getEffectiveRootFolderId();
        const top = await listFolder(drive, rootId);
        const parquetFolder = top.find((f) => isDir(f) && f.name === `parquet-${year}`);
        if (!parquetFolder) {
            console.log(`[syncFromDrive] Drive folder parquet-${year}/ not found yet; nothing to sync.`);
            return;
        }

        const folderFiles = (await listFolder(drive, parquetFolder.id)).filter((f) => !isDir(f));
        const manifestSel = selectVerifiedDriveFile(folderFiles, { targetName: "manifest.json" });
        if (!manifestSel.file || !manifestSel.sha256) {
            const msg = `manifest.json refused in parquet-${year}/: ${manifestSel.reason}`;
            catalog.recordDriveError(msg);
            console.error(`[syncFromDrive] ${msg}`);
            process.exitCode = 1;
            return;
        }

        if (catalog.stats.lastManifestSha256 === manifestSel.sha256 && !args.dryRun) {
            console.log(`[syncFromDrive] manifest.json unchanged (${manifestSel.sha256.slice(0, 12)}); nothing to sync.`);
            catalog.recordSync({ manifestSha256: manifestSel.sha256 });
            return;
        }

        fs.mkdirSync(args.tmpDir, { recursive: true });
        const tmpManifest = path.join(args.tmpDir, `manifest_${year}_${process.pid}.json`);
        await downloadFileWithRetry(drive, manifestSel.file.id, tmpManifest, Number(manifestSel.file.size || 0));
        const actualManifestSha = sha256File(tmpManifest);
        if (actualManifestSha !== manifestSel.sha256) {
            fs.unlinkSync(tmpManifest);
            throw new Error(`manifest.json SHA256 mismatch (${actualManifestSha.slice(0, 12)} != ${manifestSel.sha256.slice(0, 12)})`);
        }
        const manifest = JSON.parse(fs.readFileSync(tmpManifest, "utf8"));
        fs.unlinkSync(tmpManifest);

        const stats = await syncManifestEntries({
            manifest,
            catalog,
            tmpDir: args.tmpDir,
            maxFiles: args.maxFiles,
            maxSeconds: args.maxSeconds,
            dryRun: args.dryRun,
            downloadFn: async (entry, destTmp) => {
                const fileSel = await resolveDriveFileByRelPath(drive, parquetFolder.id, entry.path, entry.sha256);
                if (!fileSel.file) {
                    throw new Error(`Drive file refused (${entry.path}): ${fileSel.reason}`);
                }
                await downloadFileWithRetry(drive, fileSel.file.id, destTmp, Number(fileSel.file.size || 0));
            },
        });

        if (!args.dryRun && stats.deferred === 0 && stats.failed === 0) {
            catalog.recordSync({ manifestSha256: manifestSel.sha256 });
        } else if (!args.dryRun) {
            catalog.recordSync({});
        }
        console.log(`[syncFromDrive] Complete:`, JSON.stringify(stats));
    } finally {
        releaseLock(lockPath);
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error("[syncFromDrive] Fatal:", err.message);
        process.exit(1);
    });
}

module.exports = {
    parseArgs,
    acquireLock,
    releaseLock,
    atomicInstallFile,
    syncManifestEntries,
};
