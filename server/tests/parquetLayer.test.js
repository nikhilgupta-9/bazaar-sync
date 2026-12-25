import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import adapter from "../services/parquetSqlAdapter.js";
import catalogMod from "../services/parquetCatalog.js";
import historyStore from "../services/historyStore.js";

const { stripMySqlIndexHints, detectTargetTable, isDuckDbCompatible, extractSymbol, extractPartitionHints, toDuckDbQuery } = adapter;
const { ParquetCatalog, partitionRelPath } = catalogMod;

describe("parquetSqlAdapter", () => {
    it("strips USE, FORCE, and IGNORE INDEX hints", () => {
        const sql = "SELECT * FROM option_chain_history USE INDEX (idx_backtest_range) WHERE symbol = ? FORCE INDEX FOR JOIN (a) IGNORE INDEX (b, c)";
        const out = stripMySqlIndexHints(sql);
        expect(out).not.toMatch(/USE\s+INDEX|FORCE\s+INDEX|IGNORE\s+INDEX/i);
        expect(out).toContain("WHERE symbol = ?");
    });

    it("rejects live tables and write queries", () => {
        expect(isDuckDbCompatible("SELECT * FROM live_option_ticks WHERE symbol = 'NIFTY'")).toBe(false);
        expect(isDuckDbCompatible("SELECT * FROM option_chain_coverage_summary WHERE symbol = ?")).toBe(false);
        expect(isDuckDbCompatible("DELETE FROM option_chain_history WHERE symbol = ?")).toBe(false);
        expect(isDuckDbCompatible("SELECT * FROM option_chain_history USE INDEX (idx_a) WHERE symbol = ?")).toBe(true);
        expect(detectTargetTable("SELECT * FROM futures_history WHERE symbol = ?")).toBe("futures_history");
    });

    it("extracts symbol and partition hints cleanly", () => {
        const sql = "SELECT * FROM option_chain_history WHERE trade_date = ? AND symbol = ? AND expiry = ?";
        const hints = extractPartitionHints(sql, ["2026-06-11", "nifty", "2026-06-16"]);
        expect(hints.symbol).toBe("NIFTY");
        expect(hints.tradeDate).toBe("2026-06-11");
        expect(hints.expiry).toBe("2026-06-16");
        expect(extractSymbol("SELECT * FROM ohlcv_data WHERE symbol = 'INDIAVIX'", [])).toBe("INDIAVIX");
    });

    it("rewrites table name to explicit Parquet path and expands IN (?)", () => {
        const { sql, params } = toDuckDbQuery(
            "SELECT strike FROM option_chain_history USE INDEX (idx_x) WHERE symbol = ? AND strike IN (?)",
            ["NIFTY", [25000, 25050, 25100]],
            "option_chain_history",
            ["/data/parquet/option_chain/symbol=NIFTY/year=2026/expiry=2026-06-16.parquet"]
        );
        expect(sql).not.toMatch(/USE\s+INDEX/i);
        expect(sql).toContain("read_parquet('/data/parquet/option_chain/symbol=NIFTY/year=2026/expiry=2026-06-16.parquet')");
        expect(sql).toContain("IN (?, ?, ?)");
        expect(params).toEqual(["NIFTY", 25000, 25050, 25100]);
    });
});

describe("ParquetCatalog and LRU eviction", () => {
    let tmpRoot;
    let catalog;

    beforeEach(() => {
        tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bs-parquet-test-"));
        catalog = new ParquetCatalog(tmpRoot);
    });

    afterEach(() => {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    function createPartition(meta, byteSize = 1024) {
        const rel = partitionRelPath(meta);
        const abs = path.join(tmpRoot, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, Buffer.alloc(byteSize, 65));
        return catalog.register({ ...meta, rowCount: 10, minDate: "2026-01-01", maxDate: "2026-01-31" });
    }

    it("resolves only matching ready partitions and detects corruption", () => {
        const entry = createPartition({ dataset: "option_chain", symbol: "NIFTY", year: "2026", expiry: "2026-01-06" }, 2048);
        const found = catalog.resolve({ dataset: "option_chain", symbol: "NIFTY", expiry: "2026-01-06" });
        expect(found.length).toBe(1);
        expect(found[0].entry.sha256).toBe(entry.sha256);

        // Corrupt file content -> verifySha must mark corrupt and exclude.
        fs.writeFileSync(found[0].absPath, Buffer.alloc(2048, 66));
        const afterCorrupt = catalog.resolve({ dataset: "option_chain", symbol: "NIFTY", expiry: "2026-01-06", verifySha: true });
        expect(afterCorrupt.length).toBe(0);
        expect(catalog.summary().corruptPartitions).toBe(1);
    });

    it("evicts oldest COLD partitions first and never evicts HOT partitions", () => {
        createPartition({ dataset: "option_chain", symbol: "NIFTY", year: "2026", expiry: "2026-01-06", tier: "hot" }, 5000);
        const c1 = createPartition({ dataset: "option_chain", symbol: "RELIANCE", year: "2026", expiry: "2026-01-29", tier: "cold" }, 5000);
        const c2 = createPartition({ dataset: "option_chain", symbol: "TCS", year: "2026", expiry: "2026-01-29", tier: "cold" }, 5000);

        // Make RELIANCE older than TCS
        catalog.data.partitions[c1.relPath].lastAccessAt = 1000;
        catalog.data.partitions[c2.relPath].lastAccessAt = 5000;
        catalog.save();

        const ev = catalog.evictCold({ maxBytes: 10000, minFreeBytes: 0 });
        expect(ev.evicted.map((x) => x.relPath)).toEqual([c1.relPath]);
        expect(catalog.resolve({ dataset: "option_chain", symbol: "NIFTY", expiry: "2026-01-06" }).length).toBe(1);
        expect(catalog.resolve({ dataset: "option_chain", symbol: "TCS", expiry: "2026-01-29" }).length).toBe(1);
    });
});

describe("historyStore routing & fallback", () => {
    let tmpRoot;
    let catalog;
    const origBackend = process.env.DATA_BACKEND;
    const origSymbols = process.env.PARQUET_SYMBOLS;

    beforeEach(() => {
        tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bs-hs-test-"));
        catalog = new ParquetCatalog(tmpRoot);
        historyStore.clearMemoryCache();
        const rel = partitionRelPath({ dataset: "ohlcv_1m", symbol: "NIFTY", year: "2026" });
        const abs = path.join(tmpRoot, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, Buffer.alloc(128, 1));
        catalog.register({ dataset: "ohlcv_1m", symbol: "NIFTY", year: "2026", rowCount: 1, minDate: "2026-01-01", maxDate: "2026-06-30" });
    });

    afterEach(() => {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
        if (origBackend === undefined) delete process.env.DATA_BACKEND;
        else process.env.DATA_BACKEND = origBackend;
        if (origSymbols === undefined) delete process.env.PARQUET_SYMBOLS;
        else process.env.PARQUET_SYMBOLS = origSymbols;
    });

    it("stays on MySQL when DATA_BACKEND=mysql (default)", async () => {
        process.env.DATA_BACKEND = "mysql";
        let mysqlCalled = 0;
        let duckCalled = 0;
        const [rows] = await historyStore.query(
            "SELECT close FROM ohlcv_data WHERE symbol = ? AND trade_date = ?",
            ["NIFTY", "2026-06-11"],
            {
                catalog,
                mysqlPool: { query: async () => { mysqlCalled++; return [[{ close: 25000 }]]; } },
                duckRunner: async () => { duckCalled++; return [{ close: 25001 }]; },
            }
        );
        expect(mysqlCalled).toBe(1);
        expect(duckCalled).toBe(0);
        expect(rows[0].close).toBe(25000);
    });

    it("uses DuckDB + RAM LRU cache when enabled, and falls back to MySQL on error", async () => {
        process.env.DATA_BACKEND = "duckdb";
        process.env.PARQUET_SYMBOLS = "NIFTY";
        let duckCalled = 0;
        let mysqlCalled = 0;
        const opts = {
            catalog,
            mysqlPool: { query: async () => { mysqlCalled++; return [[{ close: 24999 }]]; } },
            duckRunner: async () => { duckCalled++; return [{ close: 25123n }]; },
        };

        const [r1] = await historyStore.query("SELECT close FROM ohlcv_data WHERE symbol = ? AND trade_date = ?", ["NIFTY", "2026-06-11"], opts);
        const [r2] = await historyStore.query("SELECT close FROM ohlcv_data WHERE symbol = ? AND trade_date = ?", ["NIFTY", "2026-06-11"], opts);
        expect(r1[0].close).toBe(25123);
        expect(r2[0].close).toBe(25123);
        expect(duckCalled).toBe(1); // 2nd call hit RAM LRU cache!
        expect(mysqlCalled).toBe(0);

        // Error fallback on a distinct query
        const [r3] = await historyStore.query("SELECT close FROM ohlcv_data WHERE symbol = ? AND trade_date = ?", ["NIFTY", "2026-06-12"], {
            catalog,
            mysqlPool: opts.mysqlPool,
            duckRunner: async () => { throw new Error("corrupt footer"); },
        });
        expect(r3[0].close).toBe(24999);
        expect(mysqlCalled).toBe(1);
    });
});
