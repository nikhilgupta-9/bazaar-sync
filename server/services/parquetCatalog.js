// server/services/parquetCatalog.js
// Local catalog & LRU disk-budget manager for partitioned Parquet files.
//
// Layout under `PARQUET_ROOT` (default: server/data/parquet):
//   option_chain/symbol=NIFTY/year=2026/expiry=2026-01-06.parquet
//   futures/symbol=NIFTY/year=2026/month=01.parquet
//   ohlcv_1m/symbol=NIFTY/year=2026.parquet
//   candles/tf=5m/symbol=NIFTY/year=2026.parquet
//
// Atomic updates: catalog.json is written to .tmp, fsynced, then renamed.
// Eviction: hard cap 35 GB, free-space floor 8 GB; HOT partitions are NEVER evicted.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_ROOT = process.env.PARQUET_ROOT
    ? path.resolve(process.env.PARQUET_ROOT)
    : path.resolve(__dirname, "../data/parquet");

const HARD_CAP_BYTES = Number(process.env.PARQUET_MAX_BYTES || 35 * 1024 * 1024 * 1024); // 35 GB
const MIN_FREE_BYTES = Number(process.env.PARQUET_MIN_FREE_BYTES || 8 * 1024 * 1024 * 1024); // 8 GB

const HOT_INDICES = new Set([
    "NIFTY",
    "BANKNIFTY",
    "FINNIFTY",
    "MIDCPNIFTY",
    "NIFTYNXT50",
    "SENSEX",
    "BANKEX",
]);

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
    const buf = fs.readFileSync(filePath);
    hash.update(buf);
    return hash.digest("hex");
}

function isHotPartition({ symbol, year, expiry, month, nowDate = new Date() }) {
    const sym = String(symbol || "").toUpperCase();
    if (HOT_INDICES.has(sym)) return true;

    // Current and previous calendar month for every stock stay hot.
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
    constructor(rootDir = DEFAULT_ROOT) {
        this.rootDir = path.resolve(rootDir);
        this.catalogPath = path.join(this.rootDir, "catalog.json");
        this.data = { version: 1, updatedAt: null, partitions: {} };
        this.stats = {
            lastIngestAt: null,
            driveErrors: 0,
            lastDriveError: null,
        };
        this._dirty = false;
        this.load();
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
            this.data = { version: 1, updatedAt: null, partitions: {} };
        }
    }

    save() {
        fs.mkdirSync(this.rootDir, { recursive: true });
        this.data.updatedAt = new Date().toISOString();
        this.data.stats = this.stats;
        const tmp = `${this.catalogPath}.tmp.${process.pid}`;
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
        const entry = {
            relPath: rel,
            dataset: meta.dataset,
            symbol: String(meta.symbol).toUpperCase(),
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
            tier: meta.tier || (isHotPartition(meta) ? "hot" : "cold"),
            ingestedAt: new Date().toISOString(),
            lastAccessAt: Date.now(),
        };
        this.data.partitions[rel] = entry;
        this.stats.lastIngestAt = entry.ingestedAt;
        this.save();
        return entry;
    }

    /**
     * Resolve exact local absolute file path(s) for a query.
     * Validates `status === "ready"` and file existence (optional sha256 check).
     */
    resolve({ dataset, symbol, expiry, tradeDate, dateFrom, dateTo, year = null, verifySha = false }) {
        const sym = String(symbol || "").toUpperCase();
        const matches = [];
        for (const entry of Object.values(this.data.partitions)) {
            if (entry.status !== "ready") continue;
            if (entry.dataset !== dataset) continue;
            if (entry.symbol !== sym) continue;
            if (year && entry.year !== String(year)) continue;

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
            } else if (dataset === "ohlcv_1m") {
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

    totalBytes() {
        return Object.values(this.data.partitions)
            .filter((e) => e.status === "ready")
            .reduce((sum, e) => sum + (e.sizeBytes || 0), 0);
    }

    diskFreeBytes() {
        try {
            fs.mkdirSync(this.rootDir, { recursive: true });
            const st = fs.statfsSync(this.rootDir);
            return st.bavail * st.bsize;
        } catch {
            return Infinity;
        }
    }

    /**
     * Evict least-recently-used COLD partitions until total size <= maxBytes
     * AND free disk >= minFreeBytes. HOT partitions are NEVER evicted.
     */
    evictCold({ maxBytes = HARD_CAP_BYTES, minFreeBytes = MIN_FREE_BYTES, dryRun = false } = {}) {
        const currentTotal = this.totalBytes();
        const freeNow = this.diskFreeBytes();
        let needToFree = Math.max(0, currentTotal - maxBytes, minFreeBytes - freeNow);
        if (needToFree <= 0) {
            return { evicted: [], bytesFreed: 0, remainingBytes: currentTotal, shortBytes: 0 };
        }

        const coldEntries = Object.values(this.data.partitions)
            .filter((e) => e.status === "ready" && e.tier === "cold")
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
            freed += entry.sizeBytes || 0;
            evicted.push({ relPath: entry.relPath, sizeBytes: entry.sizeBytes || 0 });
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
        const bytes = ready.reduce((s, e) => s + (e.sizeBytes || 0), 0);
        return {
            rootDir: this.rootDir,
            totalPartitions: ready.length,
            hotPartitions: hot.length,
            coldPartitions: cold.length,
            corruptPartitions: entries.filter((e) => e.status === "corrupt").length,
            totalSizeMB: Math.round((bytes / 1048576) * 100) / 100,
            capMB: Math.round(HARD_CAP_BYTES / 1048576),
            diskFreeMB: Number.isFinite(this.diskFreeBytes()) ? Math.round(this.diskFreeBytes() / 1048576) : null,
            lastIngestAt: this.stats.lastIngestAt,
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
    HOT_INDICES,
    DEFAULT_ROOT,
    HARD_CAP_BYTES,
    MIN_FREE_BYTES,
};
