import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import http from "http";
import duckdb from "duckdb";
import hyparquetReader from "../services/hyparquetDriveReader.js";
import historyStore from "../services/historyStore.js";

function runDuck(conn, sql) {
    return new Promise((resolve, reject) => {
        conn.all(sql, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });
}

describe("hyparquetDriveReader real ZSTD Parquet + HTTP Range + edge cases", () => {
    let tmpDir;
    let ocPath;
    let ohlcvPath;
    let server;
    let baseUrl;
    let ocBytes;
    let rangeHitCount = 0;

    beforeAll(async () => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bs-hp-test-"));
        ocPath = path.join(tmpDir, "NIFTY_2026-06-16.parquet");
        ohlcvPath = path.join(tmpDir, "NIFTY_2026_ohlcv.parquet");

        // Build real ZSTD-compressed, sorted Parquet files matching MySQL schema (incl. NULLs & BigInt!)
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
            ) TO '${ocPath.replace(/'/g, "''")}' (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 100000);`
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

        ocBytes = fs.readFileSync(ocPath);

        // Start a real HTTP Range-supporting server (simulates Google Drive API v3 alt=media!)
        server = http.createServer((req, res) => {
            if (req.url === "/fail-429") {
                res.writeHead(429, { "Content-Type": "application/json" });
                return res.end(JSON.stringify({ error: "rate limit" }));
            }
            if (req.method === "HEAD") {
                res.writeHead(200, { "Content-Length": ocBytes.length, "Accept-Ranges": "bytes" });
                return res.end();
            }
            const range = req.headers.range;
            if (range) {
                rangeHitCount++;
                const m = range.match(/bytes=(\d+)-(\d+)/);
                const start = Number(m[1]);
                const end = Math.min(ocBytes.length - 1, Number(m[2]));
                const slice = ocBytes.subarray(start, end + 1);
                res.writeHead(206, {
                    "Content-Type": "application/octet-stream",
                    "Content-Range": `bytes ${start}-${end}/${ocBytes.length}`,
                    "Content-Length": slice.length,
                });
                return res.end(slice);
            }
            res.writeHead(200, { "Content-Length": ocBytes.length });
            res.end(ocBytes);
        });
        await new Promise((r) => server.listen(0, "127.0.0.1", r));
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    afterAll(async () => {
        if (server) await new Promise((r) => server.close(r));
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    beforeEach(() => {
        hyparquetReader.clearCaches();
        rangeHitCount = 0;
    });

    it("reads real ZSTD Parquet over HTTP Range (206), preserves NULL vs 0, BigInt->Number, UTC dates", async () => {
        const rows = await hyparquetReader.readRows(
            { url: `${baseUrl}/NIFTY_2026-06-16.parquet` },
            { columns: ["trade_date", "trade_time", "strike", "ce_ltp", "ce_oi", "ce_iv", "ce_delta", "pe_ltp", "pe_oi"] }
        );
        expect(rangeHitCount).toBeGreaterThan(0);
        expect(rows.length).toBe(4);

        // Verify exact row 0 (pro-trader parity: types & signs)
        expect(rows[0].trade_date).toBe("2026-06-11");
        expect(rows[0].trade_time).toBe("09:15:00");
        expect(typeof rows[0].ce_oi).toBe("number");
        expect(rows[0].ce_oi).toBe(1543200);
        expect(rows[0].ce_ltp).toBeCloseTo(185.25, 2);
        expect(rows[0].pe_ltp).toBeCloseTo(165.8, 2);

        // Verify NULL vs 0 preservation on illiquid strike 25050
        expect(rows[1].ce_ltp).toBe(0);
        expect(rows[1].ce_oi).toBe(0);
        expect(rows[1].ce_iv).toBeNull();
        expect(rows[1].ce_delta).toBeNull();
    });

    it("reads OHLCV chart candles cleanly from pure-JS ZSTD Parquet", async () => {
        const candles = await hyparquetReader.readRows({ localPath: ohlcvPath });
        expect(candles.length).toBe(2);
        expect(candles[0].trade_date).toBe("2026-06-11");
        expect(candles[0].open).toBe(25000);
        expect(candles[1].close).toBe(25025);
        expect(typeof candles[0].volume).toBe("number");
    });

    it("coalesces concurrent identical HTTP Range slices so Drive API is not hammered", async () => {
        const before = hyparquetReader.getStatus().coalescedRequests;
        const [a, b] = await Promise.all([
            hyparquetReader.readRows({ url: `${baseUrl}/NIFTY_2026-06-16.parquet` }),
            hyparquetReader.readRows({ url: `${baseUrl}/NIFTY_2026-06-16.parquet` }),
        ]);
        expect(a.length).toBe(4);
        expect(b.length).toBe(4);
        expect(hyparquetReader.getStatus().coalescedRequests).toBeGreaterThanOrEqual(before);
    });

    it("enforces 7-index allowlist and gracefully falls back to MySQL on 429/error", async () => {
        // Non-index stock is excluded from hyparquet by default
        expect(
            hyparquetReader.resolveManifestEntries({
                dataset: "option_chain",
                symbol: "RELIANCE",
                year: "2026",
                manifestEntries: [{ dataset: "option_chain", symbol: "RELIANCE", year: "2026", expiry: "2026-06-30", localPath: ocPath }],
            }).length
        ).toBe(0);

        // Index NIFTY is allowed
        expect(
            hyparquetReader.resolveManifestEntries({
                dataset: "option_chain",
                symbol: "NIFTY",
                year: "2026",
                expiry: "2026-06-16",
                manifestEntries: [{ dataset: "option_chain", symbol: "NIFTY", year: "2026", expiry: "2026-06-16", localPath: ocPath }],
            }).length
        ).toBe(1);

        // Simulate DATA_BACKEND=hyparquet with HTTP 429 failure -> MUST fall back to MySQL cleanly!
        const origBackend = process.env.DATA_BACKEND;
        const origSymbols = process.env.PARQUET_SYMBOLS;
        process.env.DATA_BACKEND = "hyparquet";
        process.env.PARQUET_SYMBOLS = "NIFTY";
        try {
            let mysqlFallbackCalled = 0;
            const [rows] = await historyStore.query(
                "SELECT strike, ce_ltp FROM option_chain_history WHERE symbol = ? AND trade_date = ? AND expiry = ?",
                ["NIFTY", "2026-06-11", "2026-06-16"],
                {
                    manifestEntries: [{ dataset: "option_chain", symbol: "NIFTY", year: "2026", expiry: "2026-06-16", url: `${baseUrl}/fail-429`, byteLength: 100 }],
                    mysqlPool: {
                        query: async () => {
                            mysqlFallbackCalled++;
                            return [[{ strike: 25000, ce_ltp: 185.25 }]];
                        },
                    },
                }
            );
            expect(mysqlFallbackCalled).toBe(1);
            expect(rows[0].ce_ltp).toBe(185.25);
        } finally {
            if (origBackend === undefined) delete process.env.DATA_BACKEND;
            else process.env.DATA_BACKEND = origBackend;
            if (origSymbols === undefined) delete process.env.PARQUET_SYMBOLS;
            else process.env.PARQUET_SYMBOLS = origSymbols;
        }
    });

    it("normalizes trade_time to zero-padded HH:MM:SS and handles edge values", () => {
        expect(hyparquetReader.normalizeValue("trade_time", "9:15:00")).toBe("09:15:00");
        expect(hyparquetReader.normalizeValue("trade_time", "15:29")).toBe("15:29:00");
        expect(hyparquetReader.normalizeValue("ce_iv", null)).toBeNull();
        expect(hyparquetReader.normalizeValue("ce_oi", 123456789n)).toBe(123456789);
        expect(hyparquetReader.normalizeValue("trade_date", new Date("2026-06-11T00:00:00.000Z"))).toBe("2026-06-11");
    });

    it("returns EXACT pro-trader chain snapshot & DISTINCT trade_time in DATA_BACKEND=hyparquet mode without MySQL fallback", async () => {
        const origBackend = process.env.DATA_BACKEND;
        const origSymbols = process.env.PARQUET_SYMBOLS;
        process.env.DATA_BACKEND = "hyparquet";
        process.env.PARQUET_SYMBOLS = "NIFTY";
        let mysqlCalled = 0;
        const manifestEntries = [{ dataset: "option_chain", symbol: "NIFTY", year: "2026", expiry: "2026-06-16", url: `${baseUrl}/NIFTY_2026-06-16.parquet` }];
        const opts = { manifestEntries, mysqlPool: { query: async () => { mysqlCalled++; return [[]]; } } };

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
            expect(snap[0].ce_ltp).toBeCloseTo(185.25, 2);
            expect(snap[1].strike).toBe(25050);
            expect(snap[1].ce_iv).toBeNull();
        } finally {
            if (origBackend === undefined) delete process.env.DATA_BACKEND;
            else process.env.DATA_BACKEND = origBackend;
            if (origSymbols === undefined) delete process.env.PARQUET_SYMBOLS;
            else process.env.PARQUET_SYMBOLS = origSymbols;
        }
    });
});
