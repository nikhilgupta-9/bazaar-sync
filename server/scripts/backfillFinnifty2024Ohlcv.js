const { getDriveClient, getEffectiveRootFolderId } = require("../services/googleDriveService");
const { processBatch } = require("../services/archivalPipelineService");
const db = require("../config/db");
const zlib = require("zlib");
const readline = require("readline");

async function backfillFinnifty() {
    const drive = await getDriveClient();
    const rootId = getEffectiveRootFolderId();

    console.log("Locating FINNIFTY 2024 Futures in Google Drive...");
    // Find Futures -> 2024 -> FINNIFTY
    const top = await drive.files.list({
        q: `'${rootId}' in parents and name = 'Futures' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name)",
    });
    const futId = top.data.files[0].id;

    const sub = await drive.files.list({
        q: `'${futId}' in parents and name = '2024' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name)",
    });
    const yrId = sub.data.files[0].id;

    const finniftyRes = await drive.files.list({
        q: `'${yrId}' in parents and name = 'FINNIFTY' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name)",
    });
    
    let fileId = null;
    if (finniftyRes.data.files.length > 0) {
        const fFolderId = finniftyRes.data.files[0].id;
        const innerFiles = await drive.files.list({
            q: `'${fFolderId}' in parents and trashed = false`,
            fields: "files(id, name)",
        });
        fileId = innerFiles.data.files[0]?.id;
    } else {
        // Direct file search
        const directFiles = await drive.files.list({
            q: `'${yrId}' in parents and name contains 'FINNIFTY' and trashed = false`,
            fields: "files(id, name)",
        });
        fileId = directFiles.data.files[0]?.id;
    }

    if (!fileId) {
        throw new Error("Could not find FINNIFTY 2024 Futures file in Drive");
    }

    console.log(`Found FINNIFTY 2024 Futures (fileId: ${fileId}). Streaming and inserting spot OHLCV...`);
    const stream = await drive.files.get({ fileId, alt: "media" }, { responseType: "stream" });
    const gunzip = zlib.createGunzip();
    const rl = readline.createInterface({ input: stream.data.pipe(gunzip), crlfDelay: Infinity });

    let isHeader = true;
    let batch = [];
    let total = 0;

    for await (const line of rl) {
        if (isHeader) {
            isHeader = false;
            continue;
        }
        // id,symbol,expiry,trade_date,trade_time,open,high,low,close,volume,oi,oi_change,underlying_price
        const parts = line.split(",");
        if (parts.length < 10) continue;
        const sym = "FINNIFTY";
        const tradeDate = parts[3];
        const tradeTime = parts[4];
        const open = parseFloat(parts[5]);
        const high = parseFloat(parts[6]);
        const low = parseFloat(parts[7]);
        const close = parseFloat(parts[8]);
        const vol = parseInt(parts[9]) || 0;

        batch.push([sym, tradeDate, tradeTime, open, high, low, close, vol]);
        if (batch.length >= 3000) {
            await insertBatch(batch);
            total += batch.length;
            batch = [];
        }
    }
    if (batch.length > 0) {
        await insertBatch(batch);
        total += batch.length;
    }

    console.log(`✅ Inserted ${total} rows for FINNIFTY 2024 OHLCV. Uploading to Drive & auto-pruning...`);
    await processBatch({
        dataType: "ohlcv",
        symbol: "FINNIFTY",
        year: 2024,
        autoPrune: true
    });
    console.log("🎉 FINNIFTY 2024 OHLCV successfully archived & pruned!");
    process.exit(0);
}

async function insertBatch(rows) {
    const conn = await db.getConnection();
    try {
        const placeholders = rows.map(() => "(?, ?, ?, ?, ?, ?, ?, ?)").join(", ");
        const flat = rows.flat();
        await conn.query(`
            INSERT INTO ohlcv_data (symbol, trade_date, trade_time, open, high, low, close, volume)
            VALUES ${placeholders}
            ON DUPLICATE KEY UPDATE close=VALUES(close), volume=VALUES(volume)
        `, flat);
    } finally {
        conn.release();
    }
}

backfillFinnifty().catch(err => {
    console.error("Error:", err);
    process.exit(1);
});
