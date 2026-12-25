import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import integrity from "../services/driveArchiveIntegrity.js";
import { ParquetCatalog, partitionRelPath, isInsideDeployDir } from "../services/parquetCatalog.js";
import historyStore from "../services/historyStore.js";
import syncMod from "../scripts/parquet/syncFromDrive.js";

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

describe("Prompt v2: Drive integrity, year allowlist, duplicate-name handling", () => {
    const validShaA = "a".repeat(64);
    const validShaB = "b".repeat(64);

    it("refuses any Drive file with missing or malformed SHA256", () => {
        const res1 = integrity.selectVerifiedDriveFile([
            { id: "1", name: "NIFTY_2026_option_chain.csv.gz", size: "999999", description: "no hash here" },
        ]);
        expect(res1.file).toBeNull();
        expect(res1.reason).toBe("missing_sha256");

        const res2 = integrity.selectVerifiedDriveFile([
            { id: "2", name: "NIFTY_2026_option_chain.csv.gz", size: "999999", description: "SHA256: deadbeef" },
        ]);
        expect(res2.file).toBeNull();
        expect(res2.reason).toBe("missing_sha256");
    });

    it("enforces PARQUET_ALLOWED_YEARS allowlist (default: 2026)", () => {
        expect(integrity.assertAllowedYear("2026", "2026")).toBe("2026");
        expect(() => integrity.assertAllowedYear("2025", "2026")).toThrow(/allowlist/i);
        expect(() => integrity.assertAllowedYear("2024", undefined)).toThrow(/allowlist/i);
        expect(integrity.assertAllowedYear("2025", "2025,2026")).toBe("2025");
    });

    it("handles duplicate filenames strictly by manifest SHA256, never size or order, and logs both", () => {
        const warnings = [];
        const logger = { warn: (m) => warnings.push(m) };
        const dupes = [
            { id: "small", name: "SENSEX_2024_futures.csv.gz", size: "6000", description: `BazaarSync Cloud Archive - SHA256: ${validShaA}` },
            { id: "big", name: "SENSEX_2024_futures.csv.gz", size: "1048576", description: `BazaarSync Cloud Archive - SHA256: ${validShaB}` },
        ];

        // No manifest SHA -> MUST refuse even though one file is much bigger!
        const noSha = integrity.selectVerifiedDriveFile(dupes, { logger });
        expect(noSha.file).toBeNull();
        expect(noSha.reason).toBe("ambiguous_duplicate_no_manifest_sha");
        expect(warnings.length).toBe(1);
        expect(warnings[0]).toContain("id=small");
        expect(warnings[0]).toContain("id=big");

        // Manifest SHA points to the smaller file -> MUST pick smaller file (never by size!)
        const pinned = integrity.selectVerifiedDriveFile(dupes, { expectedSha256: validShaA, logger });
        expect(pinned.file?.id).toBe("small");
        expect(pinned.sha256).toBe(validShaA);
    });

    it("prune eligibility requires verified SHA and exact matching row count", () => {
        const sel = { file: { id: "x" }, sha256: validShaA, reason: "ok" };
        expect(integrity.evaluatePruneEligibility({ mysqlRowCount: 1000, driveSelection: sel, archiveRowCount: 1000 }).eligible).toBe(true);
        expect(integrity.evaluatePruneEligibility({ mysqlRowCount: 1000, driveSelection: sel, archiveRowCount: 999 }).eligible).toBe(false);
        expect(integrity.evaluatePruneEligibility({ mysqlRowCount: 1000, driveSelection: sel, archiveRowCount: null }).eligible).toBe(false);
        expect(integrity.evaluatePruneEligibility({ mysqlRowCount: 1000, driveSelection: { file: null, reason: "missing_sha256" }, archiveRowCount: 1000 }).eligible).toBe(false);
    });
});

describe("Prompt v2: Timeout fallback, atomic sync, lock file, catalog-sum budget", () => {
    let tmpRoot;
    let tmpWork;
    let catalog;
    const origBackend = process.env.DATA_BACKEND;
    const origSymbols = process.env.PARQUET_SYMBOLS;

    beforeEach(() => {
        tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bs-v2-root-"));
        tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), "bs-v2-tmp-"));
        catalog = new ParquetCatalog(tmpRoot);
        historyStore.clearMemoryCache();
    });

    afterEach(() => {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
        fs.rmSync(tmpWork, { recursive: true, force: true });
        if (origBackend === undefined) delete process.env.DATA_BACKEND;
        else process.env.DATA_BACKEND = origBackend;
        if (origSymbols === undefined) delete process.env.PARQUET_SYMBOLS;
        else process.env.PARQUET_SYMBOLS = origSymbols;
    });

    it("falls back to MySQL when local-parquet query exceeds timeout", async () => {
        const rel = partitionRelPath({ dataset: "ohlcv_1m", symbol: "NIFTY", year: "2026" });
        const abs = path.join(tmpRoot, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, Buffer.alloc(64, 1));
        catalog.register({ dataset: "ohlcv_1m", symbol: "NIFTY", year: "2026", rowCount: 1, minDate: "2026-01-01", maxDate: "2026-12-31" });

        process.env.DATA_BACKEND = "local-parquet";
        process.env.PARQUET_SYMBOLS = "NIFTY";

        let mysqlCalled = 0;
        const beforeTimeouts = historyStore.getStatus().timeouts;
        const [rows] = await historyStore.query(
            "SELECT close FROM ohlcv_data WHERE symbol = ? AND trade_date = ?",
            ["NIFTY", "2026-06-11"],
            {
                catalog,
                timeoutMs: 60,
                localReaderFn: async () => {
                    await new Promise((r) => setTimeout(r, 250));
                    const err = new Error("timed out");
                    err.code = "PARQUET_TIMEOUT";
                    throw err;
                },
                mysqlPool: { query: async () => { mysqlCalled++; return [[{ close: 24888 }]]; } },
            }
        );
        expect(mysqlCalled).toBe(1);
        expect(rows[0].close).toBe(24888);
        expect(historyStore.getStatus().timeouts).toBeGreaterThan(beforeTimeouts);
    });

    it("syncFromDrive performs atomic install, verifies SHA256, rejects bad SHA, and resumes batches", async () => {
        const goodBuf = Buffer.from("PARQUET_GOOD_CONTENT_1");
        const goodSha = sha256(goodBuf);
        const goodBuf2 = Buffer.from("PARQUET_GOOD_CONTENT_2");
        const goodSha2 = sha256(goodBuf2);

        const manifest = {
            version: 2,
            year: "2026",
            files: [
                { path: "ohlcv_1m/symbol=NIFTY/year=2026.parquet", dataset: "ohlcv_1m", symbol: "NIFTY", year: "2026", sizeBytes: goodBuf.length, sha256: goodSha, rowCount: 10, minDate: "2026-01-01", maxDate: "2026-12-31" },
                { path: "ohlcv_1m/symbol=BANKNIFTY/year=2026.parquet", dataset: "ohlcv_1m", symbol: "BANKNIFTY", year: "2026", sizeBytes: goodBuf2.length, sha256: goodSha2, rowCount: 10, minDate: "2026-01-01", maxDate: "2026-12-31" },
                { path: "ohlcv_1m/symbol=TCS/year=2026.parquet", dataset: "ohlcv_1m", symbol: "TCS", year: "2026", sizeBytes: 10, sha256: "c".repeat(64), rowCount: 1, minDate: "2026-01-01", maxDate: "2026-12-31" },
            ],
        };

        // Run 1: maxFiles=1 -> downloads only 1st hot index (BANKNIFTY sorts before NIFTY), defers rest.
        const r1 = await syncMod.syncManifestEntries({
            manifest,
            catalog,
            tmpDir: tmpWork,
            maxFiles: 1,
            downloadFn: async (entry, destTmp) => {
                fs.writeFileSync(destTmp, entry.symbol === "NIFTY" ? goodBuf : entry.symbol === "BANKNIFTY" ? goodBuf2 : Buffer.from("BAD_BYTES!"));
            },
        });
        expect(r1.downloaded).toBe(1);
        expect(r1.deferred).toBe(2);

        // Run 2: resumes — skips already-synced BANKNIFTY, installs NIFTY, rejects corrupt SHA on TCS!
        const r2 = await syncMod.syncManifestEntries({
            manifest,
            catalog,
            tmpDir: tmpWork,
            maxFiles: 10,
            downloadFn: async (entry, destTmp) => {
                fs.writeFileSync(destTmp, entry.symbol === "NIFTY" ? goodBuf : entry.symbol === "BANKNIFTY" ? goodBuf2 : Buffer.from("BAD_BYTES!"));
            },
        });
        expect(r2.skipped).toBe(1);
        expect(r2.downloaded).toBe(1);
        expect(r2.failed).toBe(1);
        expect(fs.existsSync(path.join(tmpRoot, "ohlcv_1m/symbol=TCS/year=2026.parquet"))).toBe(false);
        expect(catalog.summary().quotaMode).toBe("catalog_sum");
        expect(catalog.summary().totalPartitions).toBe(2);
    });

    it("lock file prevents overlapping cron runs and cleans up stale dead-PID locks", () => {
        const lockPath = path.join(tmpRoot, "sync.lock");
        expect(syncMod.acquireLock(lockPath)).toBe(true);
        // Second acquire while our PID is alive -> MUST fail!
        expect(syncMod.acquireLock(lockPath)).toBe(false);
        syncMod.releaseLock(lockPath);
        expect(fs.existsSync(lockPath)).toBe(false);

        // Dead PID lock -> MUST be recovered cleanly!
        fs.writeFileSync(lockPath, JSON.stringify({ pid: 999999, startedMs: Date.now() }));
        expect(syncMod.acquireLock(lockPath)).toBe(true);
        syncMod.releaseLock(lockPath);
    });

    it("detects deploy-folder path and enforces catalog_sum budget without evicting 7 indices", () => {
        expect(isInsideDeployDir("/home/u950539402/domains/api.bazaarsync.com/hbuilds/versions/abc/nodejs/data/parquet")).toBe(true);
        expect(isInsideDeployDir("/home/u950539402/bazaar-data/parquet")).toBe(false);

        // Force NIFTY as attempted "cold" override — catalog MUST still keep all 7 indices hot!
        const rel = partitionRelPath({ dataset: "ohlcv_1m", symbol: "NIFTY", year: "2026" });
        const abs = path.join(tmpRoot, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, Buffer.alloc(1000, 7));
        const entry = catalog.register({ dataset: "ohlcv_1m", symbol: "NIFTY", year: "2026", tier: "cold", rowCount: 1 });
        expect(entry.tier).toBe("hot");
        const ev = catalog.evictCold({ maxBytes: 100 });
        expect(ev.evicted.length).toBe(0);
        expect(ev.shortBytes).toBe(900);
    });
});
