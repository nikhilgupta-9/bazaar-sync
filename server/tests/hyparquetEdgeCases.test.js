import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import duckdb from "duckdb";
import localReader from "../services/localParquetReader.js";
import hyparquetShim from "../services/hyparquetDriveReader.js";
import historyStore from "../services/historyStore.js";
import { ParquetCatalog, partitionRelPath } from "../services/parquetCatalog.js";

function runDuck(conn, sql) {
    return new Promise((resolve, reject) => {
        conn.all(sql, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });
}

describe("localParquetReader (Prompt v2: zero Drive calls in request path)", () => {
    let tmpDir;
    let ocPath;
    let ohlcvPath;
    let catalog;

    beforeAll(async () => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bs-hp-local-"));
        catalog = new ParquetCatalog(tmpDir);
        const ocRel = partitionRelPath({ dataset: "option_chain", symbol: "NIFTY", year: "2026", expiry: "2026-06-16" });
        const ohRel = partitionRelPath({ dataset: "ohlcv_1m", symbol: "NIFTY", year: "2026" });
        ocPath = path.join(tmpDir, ocRel);
        ohlcvPath = path.join(tmpDir, ohRel);
        fs.mkdirSync(path.dirname(ocPath), { recursive: true });
        fs.mkdirSync(path.dirname(ohlcvPath), { recursive: true });

        const db = new duckdb.Database(":memory:");
        const conn = db.connect();
        await runDuck(
            conn,
            `COPY (
                SELECT * FROM (VALUES
                    ('NIFTY', DATE '2026-06-11', '09:15:00', DATE '2026-06-16', 25000.0::DOUBLE, 25010.5::DOUBLE, 185.25::DOUBLE, 1543200::BIGINT, 12.45::FLOAT, 0.52::FLOAT, 165.80::DOUBLE, 2104500::BIGINT, 13.10::FLOAT, -0.48::FLOAT),
                    ('NIFTY', DATE '2026-06-11', '09:15:00', DATE '2026-06-16', 25050.0::DOUBLE, 25010.5::DOUBLE, 0.0::DOUBLE, 0::BIGINT, NULL::FLOAT, NULL::FLOAT, 198.10::DOUBLE, 1890000::BIGINT, 12.90::FLOAT, -0.52::FLOAT),
                    ('NIFTY', DATE '2026-06-11', '12:00:00', DATE '2026-06-16', 25000.0::DOUBLE, 25045.0::DOUBLE, 202.00::DOUBLE, 1610000::BIGINT, 12.60::FLOAT, 0.55::FLOAT, 148.50::DOUBLE, 2201000::BIGINT, 13.00::FLOAT, -0.45::FLOAT),
                    ('NIFTY', DATE '2026-06-12', '09:15:00', DATE '2026-06-16', 25000.0::DOUBLE, 25100.0::DOUBLE, 240.00::DOUBLE, 1700000::BIGINT, 12.80::FLOAT, 0.58::FLOAT, 120.00::DOUBLE, 2300000::BIGINT, 12.70::FLOAT, -0.42::FLOAT)
                ) AS t(symbol, trade_date, trade_time, expiry, strike, underlying_price, ce_ltp, ce_oi, ce_iv, ce_delta, pe_ltp, pe_oi, pe_iv, pe_delta)
                ORDER BY trade_date, trade_time, strike
            ) TO '${ocPath.replace(/'/g, "''")}' (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 75000);`
        );
        await runDuck(
            conn,
            `COPY (
                SELECT * FROM (VALUES
                    ('NIFTY', DATE '2026-06-11', '09:15:00', 25000.0::DOUBLE, 25020.0::DOUBLE, 24995.0::DOUBLE, 25010.5::DOUBLE, 0::BIGINT),
                    ('NIFTY', DATE '2026-06-11', '09:16:00', 25010.5::DOUBLE, 25030.0::DOUBLE, 25005.0::DOUBLE, 25025.0::DOUBLE, 0::BIGINT)
                ) AS t(symbol, trade_date, trade_time, open, high, low, close, volume)
                ORDER BY trade_date, trade_time
            ) TO '${ohlcvPath.replace(/'/g, "''")}' (FORMAT PARQUET, COMPRESSION ZSTD);`
        );
        db.close();

        catalog.register({ dataset: "option_chain", symbol: "NIFTY", year: "2026", expiry: "2026-06-16", rowCount: 4, minDate: "2026-06-11", maxDate: "2026-06-12" });
        catalog.register({ dataset: "ohlcv_1m", symbol: "NIFTY", year: "2026", rowCount: 2, minDate: "2026-06-11", maxDate: "2026-06-11" });
    });

    afterAll(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    beforeEach(() => {
        localReader.clearCaches();
        historyStore.clearMemoryCache();
    });

    it("reads local ZSTD Parquet, preserves NULL vs 0, BigInt->Number, UTC dates", async () => {
        const rows = await localReader.readLocalRows(
            { localPath: ocPath },
            { columns: ["trade_date", "trade_time", "strike", "ce_ltp", "ce_oi", "ce_iv", "ce_delta", "pe_ltp", "pe_oi"] }
        );
        expect(rows.length).toBe(4);
        expect(rows[0].trade_date).toBe("2026-06-11");
        expect(rows[0].trade_time).toBe("09:15:00");
        expect(typeof rows[0].ce_oi).toBe("number");
        expect(rows[0].ce_oi).toBe(1543200);
        expect(rows[1].ce_ltp).toBe(0);
        expect(rows[1].ce_iv).toBeNull();
        expect(rows[1].ce_delta).toBeNull();
    });

    it("reads OHLCV candles cleanly from local ZSTD Parquet", async () => {
        const candles = await localReader.readLocalRows({ localPath: ohlcvPath });
        expect(candles.length).toBe(2);
        expect(candles[0].open).toBe(25000);
        expect(candles[1].close).toBe(25025);
        expect(typeof candles[0].volume).toBe("number");
    });

    it("refuses Drive fileId and HTTP url reads in the API request path", async () => {
        await expect(localReader.readLocalRows({ fileId: "abc123" })).rejects.toThrow(/disabled/i);
        await expect(localReader.readLocalRows({ url: "https://www.googleapis.com/drive/v3/files/abc?alt=media" })).rejects.toThrow(/disabled/i);
        await expect(hyparquetShim.readRows({ fileId: "abc123" })).rejects.toThrow(/disabled/i);
        expect(() => hyparquetShim.createHttpRangeAsyncBuffer()).toThrow(/disabled/i);
        expect(hyparquetShim.resolveManifestEntries({ dataset: "option_chain", symbol: "NIFTY" })).toEqual([]);
    });

    it("normalizes trade_time to zero-padded HH:MM:SS and handles edge values", () => {
        expect(localReader.normalizeValue("trade_time", "9:15:00")).toBe("09:15:00");
        expect(localReader.normalizeValue("trade_time", "15:29")).toBe("15:29:00");
        expect(localReader.normalizeValue("ce_iv", null)).toBeNull();
        expect(localReader.normalizeValue("ce_oi", 123456789n)).toBe(123456789);
        expect(localReader.normalizeValue("trade_date", new Date("2026-06-11T00:00:00.000Z"))).toBe("2026-06-11");
    });

    it("serves DISTINCT, snapshot, strike IN (?), and trade_time >= in local-parquet mode without MySQL fallback", async () => {
        const origBackend = process.env.DATA_BACKEND;
        const origSymbols = process.env.PARQUET_SYMBOLS;
        process.env.DATA_BACKEND = "local-parquet";
        process.env.PARQUET_SYMBOLS = "NIFTY";
        let mysqlCalled = 0;
        const opts = { catalog, mysqlPool: { query: async () => { mysqlCalled++; return [[]]; } } };

        try {
            const [times] = await historyStore.query(
                "SELECT DISTINCT trade_time FROM option_chain_history WHERE symbol = ? AND trade_date = ? AND expiry = ? ORDER BY trade_time ASC",
                ["NIFTY", "2026-06-11", "2026-06-16"],
                opts
            );
            expect(mysqlCalled).toBe(0);
            expect(times.map((r) => r.trade_time)).toEqual(["09:15:00", "12:00:00"]);

            const [snap] = await historyStore.query(
                "SELECT strike, underlying_price, ce_ltp, pe_ltp, ce_oi, ce_iv FROM option_chain_history USE INDEX (idx_backtest_range) WHERE symbol = ? AND trade_date = ? AND expiry = ? AND trade_time = ? ORDER BY strike ASC",
                ["NIFTY", "2026-06-11", "2026-06-16", "09:15:00"],
                opts
            );
            expect(mysqlCalled).toBe(0);
            expect(snap.length).toBe(2);
            expect(snap[0].strike).toBe(25000);
            expect(snap[1].ce_iv).toBeNull();

            const [replay] = await historyStore.query(
                "SELECT trade_time, strike, ce_ltp FROM option_chain_history WHERE symbol = ? AND trade_date = ? AND expiry = ? AND strike IN (?) ORDER BY trade_time ASC",
                ["NIFTY", "2026-06-11", "2026-06-16", [25050]],
                opts
            );
            expect(mysqlCalled).toBe(0);
            expect(replay.length).toBe(1);
            expect(replay[0].strike).toBe(25050);

            const [spot] = await historyStore.query(
                "SELECT close FROM ohlcv_data WHERE symbol = ? AND trade_date = ? AND trade_time >= ? ORDER BY trade_time ASC LIMIT 1",
                ["NIFTY", "2026-06-11", "09:16:00"],
                opts
            );
            expect(mysqlCalled).toBe(0);
            expect(spot[0].close).toBe(25025);
        } finally {
            if (origBackend === undefined) delete process.env.DATA_BACKEND;
            else process.env.DATA_BACKEND = origBackend;
            if (origSymbols === undefined) delete process.env.PARQUET_SYMBOLS;
            else process.env.PARQUET_SYMBOLS = origSymbols;
        }
    });
});
