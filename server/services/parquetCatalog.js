// server/services/parquetCatalog.js
// Local catalog & disk-budget manager for partitioned Parquet files.
//
// Persistent path (Prompt v2):
//   Set PARQUET_ROOT in .env to a directory OUTSIDE the deploy folder, e.g.:
//     PARQUET_ROOT=/home/u950539402/bazaar-data/parquet
//   The directory is created automatically if missing.
//
// Disk budget (Prompt v2):
//   Shared hosts report the whole server's free space (~2 TB) via statfs, NOT
//   the account's 50 GB quota. Budget enforcement therefore sums `sizeBytes`
//   from catalog.json directly against PARQUET_MAX_BYTES (default: 20 GB).
//
// Layout under PARQUET_ROOT:
//   option_chain/symbol=NIFTY/year=2026/expiry=2026-01-06.parquet
//   futures/symbol=NIFTY/year=2026/month=01.parquet
//   ohlcv_1m/symbol=NIFTY/year=2026.parquet
//   candles/tf=5m|15m|1h|1d/symbol=NIFTY/year=2026.parquet
//
// Atomic updates: catalog.json is written to .tmp, fsynced, then renamed.
// Eviction: hard cap 20 GB (catalog sum); the 7 HOT_INDICES are NEVER evicted.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function resolveParquetRoot() {
    if (process.env.PARQUET_ROOT && process.env.PARQUET_ROOT.trim()) {
        return path.resolve(process.env.PARQUET_ROOT.trim());
    }
    return path.resolve(__dirname, "../data/parquet");
}

const DEFAULT_ROOT = resolveParquetRoot();
const HARD_CAP_BYTES = Number(process.env.PARQUET_MAX_BYTES || 20 * 1024 * 1024 * 1024); // 20 GB

const HOT_INDICES = new Set([
    "NIFTY",
    "BANKNIFTY",
    "FINNIFTY",
    "MIDCPNIFTY",
    "NIFTYNXT50",
    "SENSEX",
    "BANKEX",
]);

function isInsideDeployDir(p) {
    return /\/hbuilds\/versions\//i.test(String(p || "").replace(/\\/g, "/"));
}

function partitionRelPath({ dataset, symbol, year, expiry, month, tf }) {
    const sym = String(symbol || "").toUpperCase();
    const yr = String(year || (expiry ? expiry.slice(0, 4) : "2026"));
    if (dataset === "option_chain") {
        if (!expiry) throw new Error("option_chain partition requires expiry");
        return path.join("option_chain", `symbol=${sym}`, `year=${yr}`, `expiry=${expiry}.parquet`);
    }
    if (dataset === "futures") {
        const mm = String(month || "01").padStart(2, "0");
        return path.join("futures", `symbol=${sym}`, `year=${yr}`, `month=${mm}.parquet`);
    }
    if (dataset === "ohlcv_1m") {
        return path.join("ohlcv_1m", `symbol=${sym}`, `year=${yr}.parquet`);
    }
    if (dataset === "candles") {
        if (!tf) throw new Error("candles partition requires tf");
        return path.join("candles", `tf=${tf}`, `symbol=${sym}`, `year=${yr}.parquet`);
    }
    throw new Error(`Unknown dataset: ${dataset}`);
}

function sha256File(filePath) {
    const hash = crypto.createHash("sha256");
    const fd = fs.openSync(filePath, "r");
    const buf = Buffer.allocUnsafe(1024 * 1024);
    try {
        let bytesRead;
        while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
            hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
        }
    } finally {
        fs.closeSync(fd);
    }
    return hash.digest("hex");
}

function isHotPartition({ symbol, year, expiry, month, nowDate = new Date() }) {
    const sym = String(symbol || "").toUpperCase();
    if (HOT_INDICES.has(sym)) return true;

    const y = nowDate.getUTCFullYear();
    const m = nowDate.getUTCMonth() + 1;
    const curYm = `${y}-${String(m).padStart(2, "0")}`;
    const prevDate = new Date(Date.UTC(y, m - 2, 1));
    const prevYm = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, "0")}`;

    if (expiry && (expiry.startsWith(curYm) || expiry.startsWith(prevYm))) return true;
    if (year && month) {
        const ym = `${year}-${String(month).padStart(2, "0")}`;
        if (ym === curYm || ym === prevYm) return true;
    }
    return false;
}

class ParquetCatalog {
    constructor(rootDir = resolveParquetRoot()) {
        this.rootDir = path.resolve(rootDir);
        this.catalogPath = path.join(this.rootDir, "catalog.json");
        this.data = { version: 2, updatedAt: null, partitions: {} };
        this.stats = {
            lastIngestAt: null,
            lastSyncAt: null,
            lastManifestSha256: null,
            driveErrors: 0,
            lastDriveError: null,
        };
        this._dirty = false;
        this.ensureRoot();
        this.load();
    }

    ensureRoot() {
        try {
            fs.mkdirSync(this.rootDir, { recursive: true });
        } catch (err) {
            console.warn(`[parquetCatalog] Could not create PARQUET_ROOT (${this.rootDir}): ${err.message}`);
        }
    }

    load() {
        try {
            if (fs.existsSync(this.catalogPath)) {
                const raw = JSON.parse(fs.readFileSync(this.catalogPath, "utf8"));
                if (raw && typeof raw === "object" && raw.partitions) {
                    this.data = raw;
                    if (raw.stats) this.stats = { ...this.stats, ...raw.stats };
                }
            }
        } catch (err) {
            console.warn(`[parquetCatalog] Failed to load catalog (${err.message}), starting empty.`);
            this.data = { version: 2, updatedAt: null, partitions: {} };
        }
    }

    save() {
        fs.mkdirSync(this.rootDir, { recursive: true });
        this.data.updatedAt = new Date().toISOString();
        this.data.stats = this.stats;
        const tmp = `${this.catalogPath}.tmp.${process.pid}.${Date.now()}`;
        const fd = fs.openSync(tmp, "w");
        try {
            fs.writeFileSync(fd, JSON.stringify(this.data, null, 2), "utf8");
            fs.fsyncSync(fd);
        } finally {
            fs.closeSync(fd);
        }
        fs.renameSync(tmp, this.catalogPath);
        this._dirty = false;
    }

    keyFor(meta) {
        const rel = partitionRelPath(meta);
        return rel.replace(/\\/g, "/");
    }

    register(meta) {
        const rel = this.keyFor(meta);
        const abs = path.join(this.rootDir, rel);
        if (!fs.existsSync(abs)) throw new Error(`Cannot register missing partition: ${abs}`);
        const stat = fs.statSync(abs);
        const sha = meta.sha256 || sha256File(abs);
        const sym = String(meta.symbol).toUpperCase();
        // The 7 indices are ALWAYS hot regardless of caller override.
        const tier = HOT_INDICES.has(sym) ? "hot" : meta.tier || (isHotPartition(meta) ? "hot" : "cold");
        const entry = {
            relPath: rel,
            dataset: meta.dataset,
            symbol: sym,
            year: String(meta.year || (meta.expiry ? meta.expiry.slice(0, 4) : "2026")),
            expiry: meta.expiry || null,
            month: meta.month ? String(meta.month).padStart(2, "0") : null,
            tf: meta.tf || null,
            status: "ready",
            sha256: sha,
            sizeBytes: stat.size,
            rowCount: Number(meta.rowCount || 0),
            minDate: meta.minDate || null,
            maxDate: meta.maxDate || null,
            sourceDriveSha256: meta.sourceDriveSha256 || null,
            tier,
            ingestedAt: new Date().toISOString(),
            lastAccessAt: Date.now(),
        };
        this.data.partitions[rel] = entry;
        this.stats.lastIngestAt = entry.ingestedAt;
        this.save();
        return entry;
    }

    recordSync({ manifestSha256 = null } = {}) {
        this.stats.lastSyncAt = new Date().toISOString();
        if (manifestSha256) this.stats.lastManifestSha256 = manifestSha256;
        this.save();
    }

    /**
     * Resolve exact local absolute file path(s) for a query.
     * Validates `status === "ready"` and file existence (optional sha256 check).
     */
    resolve({ dataset, symbol, expiry, tradeDate, dateFrom, dateTo, year = null, tf = null, verifySha = false }) {
        const sym = String(symbol || "").toUpperCase();
        const matches = [];
        for (const entry of Object.values(this.data.partitions)) {
            if (entry.status !== "ready") continue;
            if (entry.dataset !== dataset) continue;
            if (entry.symbol !== sym) continue;
            if (year && entry.year !== String(year)) continue;
            if (tf && entry.tf !== tf) continue;

            if (dataset === "option_chain") {
                if (expiry && entry.expiry !== expiry) continue;
                if (tradeDate && entry.minDate && entry.maxDate && (tradeDate < entry.minDate || tradeDate > entry.maxDate)) {
                    continue;
                }
                if (dateFrom && entry.maxDate && entry.maxDate < dateFrom) continue;
                if (dateTo && entry.minDate && entry.minDate > dateTo) continue;
            } else if (dataset === "futures") {
                if (tradeDate) {
                    const ym = tradeDate.slice(0, 7);
                    const entryYm = `${entry.year}-${entry.month}`;
                    if (entry.month && entryYm !== ym) continue;
                }
                if (dateFrom && entry.maxDate && entry.maxDate < dateFrom) continue;
                if (dateTo && entry.minDate && entry.minDate > dateTo) continue;
            } else if (dataset === "ohlcv_1m" || dataset === "candles") {
                if (tradeDate && entry.minDate && entry.maxDate && (tradeDate < entry.minDate || tradeDate > entry.maxDate)) {
                    continue;
                }
                if (dateFrom && entry.maxDate && entry.maxDate < dateFrom) continue;
                if (dateTo && entry.minDate && entry.minDate > dateTo) continue;
            }

            const abs = path.join(this.rootDir, entry.relPath);
            if (!fs.existsSync(abs)) continue;
            if (verifySha && entry.sha256) {
                try {
                    if (sha256File(abs) !== entry.sha256) {
                        entry.status = "corrupt";
                        this._dirty = true;
                        continue;
                    }
                } catch {
                    continue;
                }
            }
            entry.lastAccessAt = Date.now();
            matches.push({ entry, absPath: abs });
        }

        if (this._dirty) this.save();
        return matches.sort((a, b) => a.entry.relPath.localeCompare(b.entry.relPath));
    }

    /**
     * Authoritative disk usage for shared hosting: sum of `sizeBytes` in catalog.json.
     * NEVER uses statfs (which reports the whole 2 TB shared host server instead of quota).
     */
    totalBytes() {
        return Object.values(this.data.partitions)
            .filter((e) => e.status === "ready")
            .reduce((sum, e) => sum + (Number(e.sizeBytes) || 0), 0);
    }

    /**
     * Evict least-recently-used COLD partitions until catalog sum <= maxBytes.
     * HOT partitions (and ALL 7 HOT_INDICES) are NEVER evicted.
     */
    evictCold({ maxBytes = HARD_CAP_BYTES, additionalBytes = 0, dryRun = false } = {}) {
        const currentTotal = this.totalBytes();
        const projected = currentTotal + Math.max(0, Number(additionalBytes) || 0);
        const needToFree = Math.max(0, projected - maxBytes);
        if (needToFree <= 0) {
            return { evicted: [], bytesFreed: 0, remainingBytes: currentTotal, shortBytes: 0 };
        }

        const coldEntries = Object.values(this.data.partitions)
            .filter((e) => e.status === "ready" && e.tier === "cold" && !HOT_INDICES.has(e.symbol))
            .sort((a, b) => (a.lastAccessAt || 0) - (b.lastAccessAt || 0));

        const evicted = [];
        let freed = 0;

        for (const entry of coldEntries) {
            if (freed >= needToFree) break;
            const abs = path.join(this.rootDir, entry.relPath);
            if (!dryRun) {
                try {
                    if (fs.existsSync(abs)) fs.unlinkSync(abs);
                } catch (err) {
                    console.warn(`[parquetCatalog] Failed to unlink ${abs}: ${err.message}`);
                    continue;
                }
                delete this.data.partitions[entry.relPath];
            }
            freed += Number(entry.sizeBytes) || 0;
            evicted.push({ relPath: entry.relPath, sizeBytes: Number(entry.sizeBytes) || 0 });
        }

        if (!dryRun && evicted.length) this.save();
        return {
            evicted,
            bytesFreed: freed,
            remainingBytes: currentTotal - freed,
            shortBytes: Math.max(0, needToFree - freed),
        };
    }

    recordDriveError(msg) {
        this.stats.driveErrors = (this.stats.driveErrors || 0) + 1;
        this.stats.lastDriveError = { message: String(msg || ""), at: new Date().toISOString() };
        try {
            this.save();
        } catch {
            // Best effort.
        }
    }

    summary() {
        const entries = Object.values(this.data.partitions);
        const ready = entries.filter((e) => e.status === "ready");
        const hot = ready.filter((e) => e.tier === "hot");
        const cold = ready.filter((e) => e.tier === "cold");
        const bytes = ready.reduce((s, e) => s + (Number(e.sizeBytes) || 0), 0);
        const capBytes = Number(process.env.PARQUET_MAX_BYTES || HARD_CAP_BYTES);
        const headroomBytes = Math.max(0, capBytes - bytes);
        return {
            rootDir: this.rootDir,
            insideDeployDir: isInsideDeployDir(this.rootDir),
            quotaMode: "catalog_sum",
            totalPartitions: ready.length,
            hotPartitions: hot.length,
            coldPartitions: cold.length,
            corruptPartitions: entries.filter((e) => e.status === "corrupt").length,
            totalSizeMB: Math.round((bytes / 1048576) * 100) / 100,
            capMB: Math.round(capBytes / 1048576),
            headroomMB: Math.round((headroomBytes / 1048576) * 100) / 100,
            lastIngestAt: this.stats.lastIngestAt,
            lastSyncAt: this.stats.lastSyncAt || null,
            lastManifestSha256: this.stats.lastManifestSha256 || null,
            driveErrors: this.stats.driveErrors || 0,
            lastDriveError: this.stats.lastDriveError || null,
        };
    }
}

module.exports = {
    ParquetCatalog,
    partitionRelPath,
    sha256File,
    isHotPartition,
    isInsideDeployDir,
    resolveParquetRoot,
    HOT_INDICES,
    DEFAULT_ROOT,
    HARD_CAP_BYTES,
};
