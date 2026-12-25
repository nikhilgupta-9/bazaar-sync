// server/scripts/parquet/sizing.js
// Read-only Drive 2026 sizing estimator for the local Parquet + DuckDB layer.
// Lists all 2026 files in Option Chain, Futures, and Stocks OHLCV, computes
// compressed totals for HOT (7 indices) vs COLD (~210 F&O stocks), and projects
// ZSTD Parquet size on disk.

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env"), quiet: true });
const { getDriveClient, getEffectiveRootFolderId } = require("../../services/googleDriveService");
const { HOT_INDICES } = require("../../services/parquetCatalog");

async function listFolder(drive, parentId) {
    let token = null;
    const out = [];
    do {
        const res = await drive.files.list({
            q: `'${parentId}' in parents and trashed = false`,
            fields: "nextPageToken, files(id, name, mimeType, size)",
            pageSize: 1000,
            pageToken: token || undefined,
        });
        out.push(...(res.data.files || []));
        token = res.data.nextPageToken;
    } while (token);
    return out;
}

const isDir = (f) => f.mimeType === "application/vnd.google-apps.folder";

async function measureCategory(drive, catFolder, year = "2026") {
    const yrs = await listFolder(drive, catFolder.id);
    const yr = yrs.find((f) => f.name === year);
    if (!yr) return { hotBytes: 0, coldBytes: 0, hotSyms: 0, coldSyms: 0, files: 0 };
    const syms = (await listFolder(drive, yr.id)).filter(isDir);

    let hotBytes = 0, coldBytes = 0, hotSyms = 0, coldSyms = 0, files = 0;
    for (let i = 0; i < syms.length; i += 12) {
        const batch = syms.slice(i, i + 12);
        const results = await Promise.all(
            batch.map(async (s) => ({ sym: s.name.toUpperCase(), list: await listFolder(drive, s.id) }))
        );
        for (const { sym, list } of results) {
            const bytes = list
                .filter((f) => !isDir(f) && f.name.endsWith(".csv.gz"))
                .reduce((acc, f) => acc + Number(f.size || 0), 0);
            files += list.filter((f) => !isDir(f) && f.name.endsWith(".csv.gz")).length;
            if (HOT_INDICES.has(sym)) {
                hotBytes += bytes;
                hotSyms++;
            } else {
                coldBytes += bytes;
                coldSyms++;
            }
        }
    }
    return { hotBytes, coldBytes, hotSyms, coldSyms, files };
}

(async () => {
    const year = String(process.argv[2] || "2026");
    const drive = await getDriveClient();
    const rootId = await getEffectiveRootFolderId(drive);
    const top = await listFolder(drive, rootId);
    const find = (n) => top.find((f) => f.name.toLowerCase() === n.toLowerCase());

    const cats = [
        ["option_chain", find("Option Chain")],
        ["futures", find("Futures")],
        ["ohlcv_1m", find("Stocks OHLCV")],
    ];

    const summary = {};
    let totalHot = 0;
    let totalCold = 0;
    for (const [name, folder] of cats) {
        if (!folder) continue;
        const r = await measureCategory(drive, folder, year);
        summary[name] = {
            files: r.files,
            hotSyms: r.hotSyms,
            coldSyms: r.coldSyms,
            hotMB: Math.round((r.hotBytes / 1048576) * 10) / 10,
            coldMB: Math.round((r.coldBytes / 1048576) * 10) / 10,
        };
        totalHot += r.hotBytes;
        totalCold += r.coldBytes;
    }

    // Typical CSV.gz -> ZSTD-sorted Parquet ratio ranges ~0.55x to 0.85x on numeric financial data.
    const lowRatio = 0.55;
    const highRatio = 0.85;
    const hotGB = totalHot / 1073741824;
    const coldGB = totalCold / 1073741824;
    const out = {
        year,
        scannedAt: new Date().toISOString(),
        categories: summary,
        csvGzTotalsGB: {
            hot: Math.round(hotGB * 100) / 100,
            cold: Math.round(coldGB * 100) / 100,
            all: Math.round((hotGB + coldGB) * 100) / 100,
        },
        projectedParquetZstdGB: {
            hot: `${(hotGB * lowRatio).toFixed(2)} - ${(hotGB * highRatio).toFixed(2)} GB`,
            cold: `${(coldGB * lowRatio).toFixed(2)} - ${(coldGB * highRatio).toFixed(2)} GB`,
            all: `${((hotGB + coldGB) * lowRatio).toFixed(2)} - ${((hotGB + coldGB) * highRatio).toFixed(2)} GB`,
            fits35GbCap: (hotGB + coldGB) * highRatio <= 35,
        },
    };
    console.log(JSON.stringify(out, null, 2));
})().catch((err) => {
    console.error("[sizing] Error:", err);
    process.exit(1);
});
