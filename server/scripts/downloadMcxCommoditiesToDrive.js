/**
 * server/scripts/downloadMcxCommoditiesToDrive.js
 *
 * Downloads 1-minute historical data for 7 MCX Commodities from Angel One SmartAPI:
 *   1. GOLD
 *   2. SILVER
 *   3. CRUDEOIL
 *   4. CRUDEOILM (Crude Oil Mini)
 *   5. NATURALGAS
 *   6. NATGASMINI (Natural Gas Mini)
 *   7. COPPER
 *
 * Data types included:
 *   - Continuous & contract-level 1-minute OHLCV candles (Open, High, Low, Close, Volume)
 *   - Expiry dates & exact token mappings
 *   - Open Interest (OI) & OI change minute-by-minute
 *   - Direct upload to Google Drive under 'MCX Commodities / {COMMODITY} / {YEAR}'
 *   - Auto-prunes local staging files immediately to preserve Mac disk capacity.
 */

// Force IPv4 first to avoid macOS undici/Node 24 IPv6 timeout
const dns = require("dns");
dns.setDefaultResultOrder("ipv4first");

require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { getDriveClient, getEffectiveRootFolderId, ensureSubFolder, uploadFile } = require("../services/googleDriveService");
const { securePost } = require("../workers/login");

const STAGING_DIR = path.join(__dirname, "../staging_mcx");
if (!fs.existsSync(STAGING_DIR)) {
    fs.mkdirSync(STAGING_DIR, { recursive: true });
}

const TARGET_COMMODITIES = [
    { name: "GOLD", label: "Gold", lot: 1 },
    { name: "SILVER", label: "Silver", lot: 30 },
    { name: "CRUDEOIL", label: "Crude Oil", lot: 100 },
    { name: "CRUDEOILM", label: "Crude Oil Mini", lot: 10 },
    { name: "NATURALGAS", label: "Natural Gas", lot: 1250 },
    { name: "NATGASMINI", label: "Natural Gas Mini", lot: 250 },
    { name: "COPPER", label: "Copper", lot: 2500 }
];

const PRIMARY_CONTRACT_TOKENS = {
    GOLD: "495213",         // GOLD04DEC26FUT
    SILVER: "495214",       // SILVER04DEC26FUT
    CRUDEOIL: "573422",     // CRUDEOIL19NOV26FUT
    CRUDEOILM: "573423",    // CRUDEOILM19NOV26FUT
    NATURALGAS: "574319",   // NATURALGAS24NOV26FUT
    NATGASMINI: "574320",   // NATGASMINI24NOV26FUT
    COPPER: "578634"        // COPPER30NOV26FUT
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function safeUpload(opts, maxAttempts = 4) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            return await uploadFile(opts);
        } catch (err) {
            console.warn(`    ⚠️ Upload attempt ${attempt} failed: ${err.message}. Retrying in ${attempt * 3000}ms...`);
            if (attempt === maxAttempts) throw err;
            await sleep(attempt * 3000);
        }
    }
}

function parseExpiry(expStr) {
    if (!expStr || expStr.length < 9) return "";
    const day = expStr.slice(0, 2);
    const monStr = expStr.slice(2, 5).toUpperCase();
    const yr = expStr.slice(5, 9);
    const months = { JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06", JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12" };
    const mo = months[monStr] || "01";
    return `${yr}-${mo}-${day}`;
}

async function fetchCandlesWithRetry(token, fromDateStr, toDateStr, maxRetries = 2) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            await sleep(1000); // 1000ms pace
            const res = await securePost("/rest/secure/angelbroking/historical/v1/getCandleData", {
                exchange: "MCX",
                symboltoken: String(token),
                interval: "ONE_MINUTE",
                fromdate: fromDateStr,
                todate: toDateStr
            });
            if (res && res.data) {
                return res.data;
            }
            return [];
        } catch (err) {
            const isRateLimit = /AB1021|Too many requests|HTTP 429/i.test(err.message);
            if (isRateLimit) {
                const waitMs = 4000 * attempt;
                console.warn(`    ⏳ Cooldown ${waitMs}ms on rate limit (${err.message}) [attempt ${attempt}/${maxRetries}]...`);
                await sleep(waitMs);
            } else if (/HTTP 403/.test(err.message)) {
                // If 403 on attempt 1, brief 1.5s wait and retry once. If still 403, contract did not trade in this chunk.
                if (attempt === 1) {
                    await sleep(1500);
                } else {
                    return [];
                }
            } else {
                await sleep(1500 * attempt);
            }
            if (attempt === maxRetries) {
                return [];
            }
        }
    }
    return [];
}

async function fetchOIWithRetry(token, fromDateStr, toDateStr, maxRetries = 2) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            await sleep(800);
            const res = await securePost("/rest/secure/angelbroking/historical/v1/getOIData", {
                exchange: "MCX",
                symboltoken: String(token),
                interval: "ONE_MINUTE",
                fromdate: fromDateStr,
                todate: toDateStr
            });
            if (res && Array.isArray(res.data)) {
                const oiMap = new Map();
                for (const row of res.data) {
                    if (row && row.time) {
                        oiMap.set(row.time.slice(0, 19), Number(row.oi) || 0);
                    }
                }
                return oiMap;
            }
            return new Map();
        } catch (err) {
            if (/HTTP 403/.test(err.message) && attempt > 1) {
                return new Map();
            }
            await sleep(1500 * attempt);
        }
    }
    return new Map();
}

/**
 * Generates 15-day chunk date intervals for a year
 */
function getYearDateChunks(year, contractExpiry) {
    const chunks = [];
    const now = new Date();
    const currentYear = now.getFullYear();
    const endMonth = year === currentYear ? now.getMonth() + 1 : 12;
    const endDay = year === currentYear ? now.getDate() : 31;

    let start = new Date(year, 0, 1, 9, 0);
    let finalDate = new Date(year, endMonth - 1, endDay, 23, 30);

    if (contractExpiry) {
        const expDate = new Date(contractExpiry);
        expDate.setHours(23, 30, 0, 0);
        if (expDate < finalDate && expDate.getFullYear() === year) {
            finalDate = expDate;
        }
    }

    while (start < finalDate) {
        let end = new Date(start.getTime() + 14 * 24 * 60 * 60 * 1000); // 15 day inclusive
        end.setHours(23, 30, 0, 0);
        if (end > finalDate) end = finalDate;

        const pad = (n) => String(n).padStart(2, "0");
        const fromStr = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())} 09:00`;
        const toStr = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())} 23:30`;

        chunks.push({ from: fromStr, to: toStr, startDate: new Date(start) });

        start = new Date(end.getTime() + 24 * 60 * 60 * 1000);
        start.setHours(9, 0, 0, 0);
    }
    return chunks;
}

async function runMcxDownloader() {
    console.log("================================================================================");
    console.log(" 🚀 STARTING MCX COMMODITIES HISTORICAL DATA PIPELINE TO GOOGLE DRIVE");
    console.log(" Commodities: GOLD, SILVER, CRUDEOIL, CRUDEOILM, NATURALGAS, NATGASMINI, COPPER");
    console.log(" Granularity: 1-Minute OHLCV + Open Interest + Expiry + Continuous Candles");
    console.log("================================================================================\n");

    const scripMasterPath = path.join(__dirname, "../data/OpenAPIScripMaster.json");
    if (!fs.existsSync(scripMasterPath)) {
        throw new Error("OpenAPIScripMaster.json not found in server/data!");
    }
    const allInstruments = JSON.parse(fs.readFileSync(scripMasterPath, "utf8"));
    const mcxInstruments = allInstruments.filter(d => d.exch_seg === "MCX");

    const drive = await getDriveClient();
    const rootId = getEffectiveRootFolderId();
    const mcxFolderId = await ensureSubFolder("MCX Commodities", rootId);
    console.log(`📁 MCX Commodities Root Folder ID in Google Drive: ${mcxFolderId}\n`);

    const targetArg = process.argv.find(a => a.startsWith("--commodity="))?.split("=")[1]?.toUpperCase();
    const yearArg = process.argv.find(a => a.startsWith("--year="))?.split("=")[1];

    const commoditiesToRun = targetArg ? TARGET_COMMODITIES.filter(c => c.name === targetArg) : TARGET_COMMODITIES;
    const years = yearArg ? [parseInt(yearArg)] : [2026, 2025, 2024];

    for (const comm of commoditiesToRun) {
        console.log(`\n--------------------------------------------------------------------------------`);
        console.log(`🔥 PROCESSING COMMODITY: [${comm.name}] (${comm.label})`);
        console.log(`--------------------------------------------------------------------------------`);

        // Find all FUTCOM contracts for this commodity
        const futContracts = mcxInstruments.filter(d => d.name === comm.name && d.instrumenttype === "FUTCOM");
        console.log(`Found ${futContracts.length} futures contracts for ${comm.name}`);

        const commFolderId = await ensureSubFolder(comm.name, mcxFolderId);

        for (const year of years) {
            console.log(`\n  📅 Processing Year: ${year} for ${comm.name}...`);
            const yearFolderId = await ensureSubFolder(String(year), commFolderId);

            let contractsToProcess = [];
            if (year < 2026) {
                // When targeting past years (2024, 2025), use the primary active multi-year contract token
                const primaryToken = PRIMARY_CONTRACT_TOKENS[comm.name];
                const primary = futContracts.find(c => String(c.token) === primaryToken);
                if (primary) contractsToProcess.push(primary);
                // Also check if any other contract matches this year
                for (const c of futContracts) {
                    if (String(c.token) !== primaryToken && parseExpiry(c.expiry).startsWith(String(year))) {
                        contractsToProcess.push(c);
                    }
                }
            } else {
                const yearContracts = futContracts.filter(c => {
                    const exp = parseExpiry(c.expiry);
                    if (!exp) return false;
                    const expDate = new Date(exp);
                    const startOfYear = new Date(`${year}-01-01`);
                    const maxExpiry = new Date(`${year + 1}-03-31`);
                    return expDate >= startOfYear && expDate <= maxExpiry;
                }).sort((a, b) => new Date(parseExpiry(a.expiry)) - new Date(parseExpiry(b.expiry)));
                contractsToProcess = yearContracts.length > 0 ? yearContracts : futContracts.slice(0, 3);
            }

            console.log(`  Targeting ${contractsToProcess.length} contracts for year ${year}...`);

            const continuousOhlcvMap = new Map(); // "YYYY-MM-DD HH:mm:ss" -> candle
            let totalCommFuturesRows = 0;

            const existingDriveFiles = new Set(
                (await drive.files.list({
                    q: `'${yearFolderId}' in parents and trashed = false`,
                    fields: "files(name)",
                    pageSize: 100
                })).data.files?.map(f => f.name) || []
            );

            for (const contract of contractsToProcess) {
                const formattedExpiry = parseExpiry(contract.expiry);
                const targetFuturesName = `${contract.symbol}_${year}_futures.csv.gz`;
                if (existingDriveFiles.has(targetFuturesName)) {
                    console.log(`    ⏩ Already archived in Drive: ${targetFuturesName}. Skipping.`);
                    continue;
                }
                console.log(`    Fetching 1-min data for contract: ${contract.symbol} (token: ${contract.token}, exp: ${formattedExpiry})...`);

                const stagingGzFile = path.join(STAGING_DIR, targetFuturesName);
                const gzip = zlib.createGzip({ level: 6 });
                const outStream = fs.createWriteStream(stagingGzFile);
                gzip.pipe(outStream);

                gzip.write("id,symbol,expiry,trade_date,trade_time,open,high,low,close,volume,oi,oi_change,underlying_price\n");

                let contractRows = 0;
                let prevOi = 0;
                let fakeId = 1;

                const dateChunks = getYearDateChunks(year, formattedExpiry);
                for (let cIdx = 0; cIdx < dateChunks.length; cIdx++) {
                    const chunk = dateChunks[cIdx];
                    const candles = await fetchCandlesWithRetry(contract.token, chunk.from, chunk.to);
                    if (candles.length > 0) {
                        console.log(`      [Chunk ${cIdx + 1}/${dateChunks.length}] ${chunk.from.slice(0, 10)}: +${candles.length.toLocaleString()} candles (total: ${(contractRows + candles.length).toLocaleString()})`);
                    }
                    if (candles.length === 0) continue;

                    const oiMap = await fetchOIWithRetry(contract.token, chunk.from, chunk.to);

                    for (const [ts, o, h, l, c, v] of candles) {
                        const tsStr = String(ts);
                        const tradeDate = tsStr.slice(0, 10);
                        const tradeTime = tsStr.slice(11, 19);
                        const dtKey = `${tradeDate} ${tradeTime}`;

                        const open = Number(o);
                        const high = Number(h);
                        const low = Number(l);
                        const close = Number(c);
                        const vol = Number(v) || 0;

                        const currentOi = oiMap.get(tsStr.slice(0, 19)) || 0;
                        const oiChange = prevOi > 0 && currentOi > 0 ? currentOi - prevOi : 0;
                        if (currentOi > 0) prevOi = currentOi;

                        const line = `${fakeId++},${contract.symbol},${formattedExpiry},${tradeDate},${tradeTime},${open.toFixed(2)},${high.toFixed(2)},${low.toFixed(2)},${close.toFixed(2)},${vol},${currentOi},${oiChange},${close.toFixed(2)}\n`;
                        gzip.write(line);
                        contractRows++;

                        // Build continuous spot/underlying OHLCV candle map (preferring higher volume)
                        if (!continuousOhlcvMap.has(dtKey) || (continuousOhlcvMap.get(dtKey).vol < vol)) {
                            continuousOhlcvMap.set(dtKey, { tradeDate, tradeTime, open, high, low, close, vol });
                        }
                    }
                }

                gzip.end();
                await new Promise((resolve) => outStream.on("finish", resolve));

                if (contractRows > 0) {
                    const stats = fs.statSync(stagingGzFile);
                    const sizeMb = (stats.size / (1024 * 1024)).toFixed(2);
                    console.log(`    ✅ Exported ${contractRows.toLocaleString()} rows (${sizeMb} MB) for ${contract.symbol}. Uploading to Google Drive...`);

                    const uploadRes = await safeUpload({
                        filePath: stagingGzFile,
                        fileName: targetFuturesName,
                        parentFolderId: yearFolderId,
                        mimeType: "application/gzip"
                    });
                    console.log(`    ☁️ Drive Uploaded: ${targetFuturesName} (File ID: ${uploadRes.fileId})`);
                    totalCommFuturesRows += contractRows;
                } else {
                    console.log(`    ℹ️ No trading candles found for ${contract.symbol} in year ${year}.`);
                }

                // Delete staging file immediately to reclaim disk space
                if (fs.existsSync(stagingGzFile)) {
                    fs.unlinkSync(stagingGzFile);
                }
            }

            // Upload Continuous OHLCV for this Commodity & Year
            const targetOhlcvName = `${comm.name}_${year}_ohlcv.csv.gz`;
            if (continuousOhlcvMap.size > 0 && !existingDriveFiles.has(targetOhlcvName)) {
                console.log(`    ✨ Building continuous OHLCV for ${comm.name} (${year}) with ${continuousOhlcvMap.size.toLocaleString()} 1-minute candles...`);
                const ohlcvGzFile = path.join(STAGING_DIR, targetOhlcvName);
                const ohlcvGzip = zlib.createGzip({ level: 6 });
                const ohlcvOut = fs.createWriteStream(ohlcvGzFile);
                ohlcvGzip.pipe(ohlcvOut);

                ohlcvGzip.write("id,symbol,trade_date,trade_time,open,high,low,close,volume\n");
                let ohlcvId = 1;

                // Sort keys chronologically
                const sortedKeys = Array.from(continuousOhlcvMap.keys()).sort();
                for (const key of sortedKeys) {
                    const c = continuousOhlcvMap.get(key);
                    ohlcvGzip.write(`${ohlcvId++},${comm.name},${c.tradeDate},${c.tradeTime},${c.open.toFixed(2)},${c.high.toFixed(2)},${c.low.toFixed(2)},${c.close.toFixed(2)},${c.vol}\n`);
                }
                ohlcvGzip.end();
                await new Promise((resolve) => ohlcvOut.on("finish", resolve));

                const ohlcvStats = fs.statSync(ohlcvGzFile);
                console.log(`    ✅ Uploading continuous OHLCV: ${targetOhlcvName} (${(ohlcvStats.size / 1024 / 1024).toFixed(2)} MB)...`);
                const ohlcvUploadRes = await safeUpload({
                    filePath: ohlcvGzFile,
                    fileName: targetOhlcvName,
                    parentFolderId: yearFolderId,
                    mimeType: "application/gzip"
                });
                console.log(`    ☁️ Continuous OHLCV Uploaded (File ID: ${ohlcvUploadRes.fileId})`);

                if (fs.existsSync(ohlcvGzFile)) {
                    fs.unlinkSync(ohlcvGzFile);
                }
            }
        }
    }

    console.log("\n================================================================================");
    console.log(" 🎉 ALL 7 MCX COMMODITIES HISTORICAL DATA PIPELINE COMPLETED SUCCESSFULLY!");
    console.log(" All datasets uploaded directly to Google Drive 'MCX Commodities' folder.");
    console.log(" Local disk footprint: 0 MB (all staging cleaned).");
    console.log("================================================================================\n");
    process.exit(0);
}

runMcxDownloader().catch((err) => {
    console.error("❌ Fatal error in MCX downloader:", err);
    process.exit(1);
});
