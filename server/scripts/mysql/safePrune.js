// server/scripts/mysql/safePrune.js
// SAFE batched MySQL pruner for historical tables.
//
// SAFETY DEFAULTS:
//   - `--dry-run` is ON BY DEFAULT.
//   - Refuses to delete unless BOTH `--execute` AND `--confirm-prune` are explicitly passed.
//   - Keeps the last N days from MYSQL_PRUNE_KEEP_DAYS (default: 30).
//   - Deletes ONLY rows whose (symbol, year) archive exists on Drive with:
//       1) unique non-ambiguous file (or manifest SHA256 match),
//       2) valid 64-hex SHA256 in Drive description, AND
//       3) matching row count (when known in Drive manifest or description).
//   - Works in small batches (--batch-size=5000) with short pauses so prod MySQL stays responsive.
//
// Usage:
//   node scripts/mysql/safePrune.js                            # dry-run (default)
//   node scripts/mysql/safePrune.js --keep-days=30 --dry-run
//   node scripts/mysql/safePrune.js --table=option_chain_history --manifest=/path/to/archive-manifest.json --execute --confirm-prune

const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env"), quiet: true });
const { pool } = require("../../config/db");
const { getDriveClient, getEffectiveRootFolderId } = require("../../services/googleDriveService");
const {
    extractDriveRowCount,
    selectVerifiedDriveFile,
    evaluatePruneEligibility,
} = require("../../services/driveArchiveIntegrity");

const TABLES = [
    { table: "option_chain_history", folder: "Option Chain", dataset: "option_chain" },
    { table: "futures_history", folder: "Futures", dataset: "futures" },
    { table: "ohlcv_data", folder: "Stocks OHLCV", dataset: "ohlcv_1m" },
];

const isDir = (f) => f.mimeType === "application/vnd.google-apps.folder";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv = process.argv.slice(2)) {
    const out = {
        dryRun: true,
        confirmPrune: false,
        keepDays: Math.max(7, Number(process.env.MYSQL_PRUNE_KEEP_DAYS || 30)),
        batchSize: Math.min(20000, Math.max(500, Number(process.env.MYSQL_PRUNE_BATCH_SIZE || 5000))),
        pauseMs: 150,
        table: null,
        manifestPath: null,
    };
    for (const a of argv) {
        if (a === "--execute") out.dryRun = false;
        else if (a === "--dry-run") out.dryRun = true;
        else if (a === "--confirm-prune") out.confirmPrune = true;
        else if (a.startsWith("--keep-days=")) out.keepDays = Math.max(7, Number(a.split("=")[1]) || out.keepDays);
        else if (a.startsWith("--batch-size=")) out.batchSize = Math.min(20000, Math.max(500, Number(a.split("=")[1]) || out.batchSize));
        else if (a.startsWith("--pause-ms=")) out.pauseMs = Math.max(0, Number(a.split("=")[1]) || 0);
        else if (a.startsWith("--table=")) out.table = a.split("=")[1].trim();
        else if (a.startsWith("--manifest=")) out.manifestPath = path.resolve(a.split("=")[1].trim());
    }
    return out;
}

function cutoffDateIst(keepDays) {
    const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
    nowIst.setUTCDate(nowIst.getUTCDate() - keepDays);
    return nowIst.toISOString().slice(0, 10);
}

function loadArchiveManifest(manifestPath) {
    const map = new Map();
    if (!manifestPath || !fs.existsSync(manifestPath)) return map;
    const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const items = Array.isArray(raw?.archives) ? raw.archives : Array.isArray(raw?.files) ? raw.files : [];
    for (const item of items) {
        const key = `${item.dataset}:${String(item.symbol || "").toUpperCase()}:${String(item.year || "")}`;
        map.set(key, item);
    }
    return map;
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

async function findDriveSymbolYearFiles(drive, rootId, folderName, year, symbol) {
    const top = await listFolder(drive, rootId);
    const cat = top.find((f) => f.name.toLowerCase() === folderName.toLowerCase());
    if (!cat) return [];
    const yrs = await listFolder(drive, cat.id);
    const yf = yrs.find((f) => isDir(f) && f.name === String(year));
    if (!yf) return [];
    const syms = await listFolder(drive, yf.id);
    const sf = syms.find((f) => isDir(f) && f.name.toUpperCase() === String(symbol).toUpperCase());
    if (!sf) return [];
    return (await listFolder(drive, sf.id)).filter((f) => !isDir(f) && f.name.endsWith(".csv.gz"));
}

async function main() {
    const args = parseArgs();
    if (!args.dryRun && !args.confirmPrune) {
        console.error("[safePrune] Refusing destructive run without --confirm-prune. Run with --dry-run first.");
        process.exit(1);
    }

    const cutoff = cutoffDateIst(args.keepDays);
    const manifestMap = loadArchiveManifest(args.manifestPath);
    const targets = args.table ? TABLES.filter((t) => t.table === args.table) : TABLES;
    if (!targets.length) {
        console.error(`[safePrune] Unknown table: ${args.table}`);
        process.exit(1);
    }

    const drive = await getDriveClient();
    const rootId = getEffectiveRootFolderId();

    console.log(`=== safePrune (${args.dryRun ? "DRY-RUN" : "EXECUTE"}) ===`);
    console.log(`Keep recent days: ${args.keepDays} (only rows strictly before ${cutoff})`);
    console.log(`Batch size: ${args.batchSize}, pause: ${args.pauseMs}ms`);

    const plan = [];
    for (const spec of targets) {
        const [groups] = await pool.query(
            `SELECT symbol, YEAR(trade_date) AS yr,
                    COUNT(*) AS totalYearRows,
                    SUM(CASE WHEN trade_date < ? THEN 1 ELSE 0 END) AS prunableRows,
                    DATE_FORMAT(MIN(trade_date), '%Y-%m-%d') AS minDate,
                    DATE_FORMAT(MAX(trade_date), '%Y-%m-%d') AS maxDate
             FROM ${spec.table}
             GROUP BY symbol, YEAR(trade_date)
             HAVING prunableRows > 0
             ORDER BY prunableRows DESC`,
            [cutoff]
        );

        for (const g of groups) {
            const symbol = String(g.symbol).toUpperCase();
            const year = String(g.yr);
            const totalYearRows = Number(g.totalYearRows);
            const prunableRows = Number(g.prunableRows);
            const manifestEntry = manifestMap.get(`${spec.dataset}:${symbol}:${year}`) || null;

            const files = await findDriveSymbolYearFiles(drive, rootId, spec.folder, year, symbol);
            const sel = selectVerifiedDriveFile(files, {
                expectedSha256: manifestEntry?.sha256 || null,
            });
            const archiveRowCount =
                manifestEntry?.rowCount != null
                    ? Number(manifestEntry.rowCount)
                    : sel.file
                    ? extractDriveRowCount(sel.file.description)
                    : null;

            const eligibility = evaluatePruneEligibility({
                mysqlRowCount: totalYearRows,
                driveSelection: sel,
                archiveRowCount,
            });

            plan.push({
                table: spec.table,
                symbol,
                year,
                minDate: g.minDate,
                maxDate: g.maxDate,
                totalYearRows,
                prunableRows,
                driveFile: sel.file?.name || null,
                driveSha256: sel.sha256 ? sel.sha256.slice(0, 12) : null,
                driveRowCount: archiveRowCount,
                eligible: eligibility.eligible,
                reason: eligibility.reason,
            });
        }
    }

    const eligibleRows = plan.filter((p) => p.eligible).reduce((s, p) => s + p.prunableRows, 0);
    console.log(`\nCandidate (symbol, year) batches: ${plan.length} | eligible: ${plan.filter((p) => p.eligible).length} | eligible rows (< ${cutoff}): ${eligibleRows}`);
    for (const p of plan) {
        const tag = p.eligible ? "[ELIGIBLE]" : "[SKIP]    ";
        console.log(`${tag} ${p.table.padEnd(22)} ${p.symbol.padEnd(12)} ${p.year} prunable=${String(p.prunableRows).padStart(9)} total=${String(p.totalYearRows).padStart(9)} reason=${p.reason}`);
    }

    if (args.dryRun) {
        console.log("\nDRY-RUN complete — 0 rows deleted. Review and approve before passing --execute --confirm-prune.");
        await pool.end();
        return;
    }

    let totalDeleted = 0;
    for (const p of plan.filter((x) => x.eligible)) {
        let deletedForGroup = 0;
        while (true) {
            const [res] = await pool.query(
                `DELETE FROM ${p.table}
                 WHERE symbol = ? AND YEAR(trade_date) = ? AND trade_date < ?
                 LIMIT ?`,
                [p.symbol, Number(p.year), cutoff, args.batchSize]
            );
            const affected = Number(res?.affectedRows || 0);
            deletedForGroup += affected;
            totalDeleted += affected;
            if (affected < args.batchSize) break;
            if (args.pauseMs > 0) await sleep(args.pauseMs);
        }
        console.log(`[DELETED] ${p.table} ${p.symbol} ${p.year}: ${deletedForGroup} rows`);
    }
    console.log(`\nPrune finished. Total rows deleted: ${totalDeleted}`);
    await pool.end();
}

if (require.main === module) {
    main().catch((err) => {
        console.error("[safePrune] Error:", err.message);
        process.exit(1);
    });
}

module.exports = { parseArgs, cutoffDateIst, loadArchiveManifest };
