/**
 * server/scripts/fetchLocalNiftyNovemberData.js
 *
 * Fetches NIFTY November Futures data with Expiry, 1-min Candles, Volume, OI, and Underlying Spot Price.
 * STRICTLY LOCAL ONLY: Does NOT upload to Google Drive.
 *
 * Saves to:
 *   - server/data/testing/NIFTY_November_2026_futures.csv
 *   - server/data/testing/NIFTY_November_2025_futures.csv
 *   - server/data/testing/NIFTY_November_2024_futures.csv
 *   - Inserts into local MySQL `futures_history` table for instant local simulator/backtesting access.
 */

const dns = require("dns");
dns.setDefaultResultOrder("ipv4first");

require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const readline = require("readline");
const { pool } = require("../config/db");
const { securePost } = require("../workers/login");
const { getDriveClient } = require("../services/googleDriveService");

const TESTING_DIR = path.join(__dirname, "../data/testing");
if (!fs.existsSync(TESTING_DIR)) {
    fs.mkdirSync(TESTING_DIR, { recursive: true });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchNovember2026FromSmartApi() {
    console.log("\n================================================================================");
    console.log(" 🚀 FETCHING NIFTY NOVEMBER 2026 FUTURES FROM SMARTAPI (LOCAL ONLY)");
    console.log("================================================================================");

    // 1. Fetch Spot Index underlying candles for Nov 2026
    console.log("📊 Fetching NIFTY 50 Spot candles (token: 99926000) for Nov 2026...");
    const spotMap = new Map(); // "YYYY-MM-DD HH:mm:ss" -> close price
    try {
        const spotRes = await securePost("/rest/secure/angelbroking/historical/v1/getCandleData", {
            exchange: "NSE",
            symboltoken: "99926000",
            interval: "ONE_MINUTE",
            fromdate: "2026-11-01 09:15",
            todate: "2026-11-08 15:30"
        });
        if (spotRes && spotRes.data) {
            for (const [ts, o, h, l, c] of spotRes.data) {
                const dt = String(ts).slice(0, 19).replace("T", " ");
                spotMap.set(dt, Number(c));
            }
            console.log(`✅ Loaded ${spotMap.size.toLocaleString()} Spot index benchmark prices.`);
        }
    } catch (e) {
        console.warn("⚠️ Could not fetch spot candles:", e.message);
    }

    // 2. Contracts to fetch: Near Month (23-Nov-2026) and Next Month (29-Dec-2026)
    const contracts = [
        { symbol: "NIFTY23NOV26FUT", token: "61471", expiry: "2026-11-23" },
        { symbol: "NIFTY29DEC26FUT", token: "58875", expiry: "2026-12-29" }
    ];

    const allRows2026 = [];

    for (const contract of contracts) {
        console.log(`\n⏳ Fetching 1-min data for ${contract.symbol} (token: ${contract.token}, exp: ${contract.expiry})...`);
        await sleep(1000);

        // Fetch Candles
        const candleRes = await securePost("/rest/secure/angelbroking/historical/v1/getCandleData", {
            exchange: "NFO",
            symboltoken: contract.token,
            interval: "ONE_MINUTE",
            fromdate: "2026-11-01 09:15",
            todate: "2026-11-08 15:30"
        });
        const candles = candleRes?.data || [];
        console.log(`   Candles received: ${candles.length.toLocaleString()}`);

        await sleep(800);
        // Fetch OI
        const oiRes = await securePost("/rest/secure/angelbroking/historical/v1/getOIData", {
            exchange: "NFO",
            symboltoken: contract.token,
            interval: "ONE_MINUTE",
            fromdate: "2026-11-01 09:15",
            todate: "2026-11-08 15:30"
        });
        const oiData = oiRes?.data || [];
        const oiMap = new Map();
        for (const row of oiData) {
            if (row && row.time) {
                oiMap.set(row.time.slice(0, 19).replace("T", " "), Number(row.oi) || 0);
            }
        }
        console.log(`   OI data received: ${oiMap.size.toLocaleString()} points`);

        let prevOi = 0;
        for (const [ts, o, h, l, c, v] of candles) {
            const tsStr = String(ts).slice(0, 19).replace("T", " ");
            const tradeDate = tsStr.slice(0, 10);
            const tradeTime = tsStr.slice(11, 19);

            const open = Number(o);
            const high = Number(h);
            const low = Number(l);
            const close = Number(c);
            const vol = Number(v) || 0;

            const currentOi = oiMap.get(tsStr) || 0;
            const oiChange = prevOi > 0 && currentOi > 0 ? currentOi - prevOi : 0;
            if (currentOi > 0) prevOi = currentOi;

            const spotPrice = spotMap.get(tsStr) || close;

            allRows2026.push({
                symbol: contract.symbol,
                expiry: contract.expiry,
                trade_date: tradeDate,
                trade_time: tradeTime,
                open: open.toFixed(2),
                high: high.toFixed(2),
                low: low.toFixed(2),
                close: close.toFixed(2),
                volume: vol,
                oi: currentOi,
                oi_change: oiChange,
                underlying_price: spotPrice.toFixed(2)
            });
        }
    }

    // Save to local CSV
    const csvPath2026 = path.join(TESTING_DIR, "NIFTY_November_2026_futures.csv");
    const csvLines = [
        "symbol,expiry,trade_date,trade_time,open,high,low,close,volume,oi,oi_change,underlying_price",
        ...allRows2026.map(r => 
            `${r.symbol},${r.expiry},${r.trade_date},${r.trade_time},${r.open},${r.high},${r.low},${r.close},${r.volume},${r.oi},${r.oi_change},${r.underlying_price}`
        )
    ];
    fs.writeFileSync(csvPath2026, csvLines.join("\n"), "utf8");
    console.log(`\n💾 Saved ${allRows2026.length.toLocaleString()} rows to LOCAL CSV: ${csvPath2026}`);

    // Insert into local MySQL futures_history for testing
    console.log("💾 Inserting November 2026 records into local MySQL `futures_history` table...");
    const conn = await pool.getConnection();
    try {
        const batchSize = 1000;
        let inserted = 0;
        for (let i = 0; i < allRows2026.length; i += batchSize) {
            const batch = allRows2026.slice(i, i + batchSize);
            const values = batch.map(r => [
                r.symbol, r.expiry, r.trade_date, r.trade_time,
                r.open, r.high, r.low, r.close, r.volume,
                r.oi, r.oi_change, r.underlying_price
            ]);
            await conn.query(`
                INSERT INTO futures_history 
                (symbol, expiry, trade_date, trade_time, open, high, low, close, volume, oi, oi_change, underlying_price)
                VALUES ?
                ON DUPLICATE KEY UPDATE 
                    open=VALUES(open), high=VALUES(high), low=VALUES(low), close=VALUES(close),
                    volume=VALUES(volume), oi=VALUES(oi), oi_change=VALUES(oi_change), underlying_price=VALUES(underlying_price)
            `, [values]);
            inserted += batch.length;
        }
        console.log(`✅ MySQL Updated: ${inserted.toLocaleString()} rows active in local DB.`);
    } finally {
        conn.release();
    }

    return { count: allRows2026.length, path: csvPath2026 };
}

async function extractHistoricalNovember(year, fileId) {
    console.log(`\n================================================================================`);
    console.log(` 📂 EXTRACTING COMPLETE NOVEMBER ${year} NIFTY FUTURES (LOCAL ONLY)`);
    console.log(`================================================================================`);

    const drive = await getDriveClient();
    const res = await drive.files.get(
        { fileId, alt: "media" },
        { responseType: "stream" }
    );
    const gunzip = zlib.createGunzip();
    const rl = readline.createInterface({ input: res.data.pipe(gunzip) });

    const localCsvPath = path.join(TESTING_DIR, `NIFTY_November_${year}_futures.csv`);
    const writeStream = fs.createWriteStream(localCsvPath);
    writeStream.write("symbol,expiry,trade_date,trade_time,open,high,low,close,volume,oi,oi_change,underlying_price\n");

    let header = null;
    let novRows = 0;
    let minDate = null;
    let maxDate = null;
    const expiries = new Set();
    const batchForDb = [];

    const conn = await pool.getConnection();

    try {
        for await (const line of rl) {
            if (!header) {
                header = line.split(",");
                continue;
            }
            const parts = line.split(",");
            // columns: id,symbol,expiry,trade_date,trade_time,open,high,low,close,volume,oi,oi_change,underlying_price
            const symbol = parts[1];
            const expiry = parts[2];
            const tradeDate = parts[3];
            const tradeTime = parts[4];
            const open = parts[5];
            const high = parts[6];
            const low = parts[7];
            const close = parts[8];
            const volume = parts[9] || 0;
            const oi = parts[10] || 0;
            const oiChange = parts[11] || 0;
            const underlyingPrice = parts[12] || close;

            if (tradeDate && tradeDate.startsWith(`${year}-11`)) {
                novRows++;
                if (!minDate || tradeDate < minDate) minDate = tradeDate;
                if (!maxDate || tradeDate > maxDate) maxDate = tradeDate;
                if (expiry) expiries.add(expiry);

                writeStream.write(`${symbol},${expiry},${tradeDate},${tradeTime},${open},${high},${low},${close},${volume},${oi},${oiChange},${underlyingPrice}\n`);

                batchForDb.push([
                    symbol, expiry, tradeDate, tradeTime,
                    open, high, low, close, volume, oi, oiChange, underlyingPrice
                ]);

                if (batchForDb.length >= 1000) {
                    await conn.query(`
                        INSERT INTO futures_history 
                        (symbol, expiry, trade_date, trade_time, open, high, low, close, volume, oi, oi_change, underlying_price)
                        VALUES ?
                        ON DUPLICATE KEY UPDATE 
                            open=VALUES(open), high=VALUES(high), low=VALUES(low), close=VALUES(close),
                            volume=VALUES(volume), oi=VALUES(oi), oi_change=VALUES(oi_change), underlying_price=VALUES(underlying_price)
                    `, [batchForDb]);
                    batchForDb.length = 0;
                }
            }
        }

        if (batchForDb.length > 0) {
            await conn.query(`
                INSERT INTO futures_history 
                (symbol, expiry, trade_date, trade_time, open, high, low, close, volume, oi, oi_change, underlying_price)
                VALUES ?
                ON DUPLICATE KEY UPDATE 
                    open=VALUES(open), high=VALUES(high), low=VALUES(low), close=VALUES(close),
                    volume=VALUES(volume), oi=VALUES(oi), oi_change=VALUES(oi_change), underlying_price=VALUES(underlying_price)
            `, [batchForDb]);
        }
    } finally {
        conn.release();
        writeStream.end();
    }

    console.log(`✅ Extracted ${novRows.toLocaleString()} rows for November ${year}:`);
    console.log(`   📅 Date Range: ${minDate} to ${maxDate}`);
    console.log(`   🎯 Expiries: ${[...expiries].join(", ")}`);
    console.log(`   💾 Local CSV Saved: ${localCsvPath}`);
    console.log(`   💾 MySQL Updated: All ${novRows.toLocaleString()} rows available in local database.`);

    return { count: novRows, minDate, maxDate, expiries: [...expiries], path: localCsvPath };
}

async function main() {
    console.log("================================================================================");
    console.log(" 📦 STARTING LOCAL NIFTY NOVEMBER FUTURES DATA ACQUISITION");
    console.log(" Note: Data is kept strictly on local machine (NO Drive upload).");
    console.log("================================================================================");

    // 1. Fetch November 2026 (Active/Recent live month)
    const res2026 = await fetchNovember2026FromSmartApi();

    // 2. Extract Complete November 2025
    const res2025 = await extractHistoricalNovember(2025, "1IgqIDgQLBTJYH8Zutlp6B2WIglWqUxfl");

    // 3. Extract Complete November 2024
    const res2024 = await extractHistoricalNovember(2024, "1-aGiqBb6FH2FWouTjEG_XvVk8jFEWInw");

    console.log("\n================================================================================");
    console.log(" 🎉 ALL NIFTY NOVEMBER TEST DATA READY LOCALLY!");
    console.log(" Files created in server/data/testing/:");
    console.log(`   1. NIFTY_November_2026_futures.csv (${res2026.count.toLocaleString()} rows)`);
    console.log(`   2. NIFTY_November_2025_futures.csv (${res2025.count.toLocaleString()} rows)`);
    console.log(`   3. NIFTY_November_2024_futures.csv (${res2024.count.toLocaleString()} rows)`);
    console.log(" Local MySQL table `futures_history` is populated with all records.");
    console.log(" ZERO Google Drive uploads performed.");
    console.log("================================================================================\n");

    process.exit(0);
}

main().catch(err => {
    console.error("❌ Fatal error:", err);
    process.exit(1);
});
