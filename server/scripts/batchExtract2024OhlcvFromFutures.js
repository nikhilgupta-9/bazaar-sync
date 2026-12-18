const { getDriveClient, getEffectiveRootFolderId } = require("../services/googleDriveService");
const { processBatch } = require("../services/archivalPipelineService");
const db = require("../config/db");
const zlib = require("zlib");
const readline = require("readline");
const fs = require("fs");
const path = require("path");

async function batchExtract() {
    const drive = await getDriveClient();
    const rootId = getEffectiveRootFolderId();

    const top = await drive.files.list({
        q: `'${rootId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name)",
    });

    const futFolder = top.data.files.find(f => f.name === "Futures");
    const ohlcvFolder = top.data.files.find(f => f.name === "Stocks OHLCV");

    // Get 2024 folders
    const fut2024Sub = await drive.files.list({
        q: `'${futFolder.id}' in parents and name = '2024' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name)",
    });
    const fut2024Id = fut2024Sub.data.files[0].id;

    const ohlcv2024Sub = await drive.files.list({
        q: `'${ohlcvFolder.id}' in parents and name = '2024' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name)",
    });
    const ohlcv2024Id = ohlcv2024Sub.data.files[0].id;

    // List all existing OHLCV files in 2024
    let pageToken = null;
    const existingOhlcv = new Set();
    do {
        const res = await drive.files.list({
            q: `'${ohlcv2024Id}' in parents and trashed = false`,
            fields: "nextPageToken, files(id, name)",
            pageSize: 1000,
            pageToken
        });
        for (const f of (res.data.files || [])) {
            let sym = f.name.replace(".csv.gz", "").replace(/_2024_.*$/, "").toUpperCase();
            existingOhlcv.add(sym);
        }
        pageToken = res.data.nextPageToken;
    } while (pageToken);

    console.log(`Existing 2024 OHLCV symbols in Drive: ${existingOhlcv.size}`);

    // List all Futures symbols in 2024
    pageToken = null;
    const futEntries = [];
    const seenSyms = new Set();
    do {
        const res = await drive.files.list({
            q: `'${fut2024Id}' in parents and trashed = false`,
            fields: "nextPageToken, files(id, name, mimeType)",
            pageSize: 1000,
            pageToken
        });
        for (const f of (res.data.files || [])) {
            const sym = f.name.replace(".csv.gz", "").replace(/_2024_.*$/, "").toUpperCase();
            if (!existingOhlcv.has(sym) && !seenSyms.has(sym)) {
                seenSyms.add(sym);
                futEntries.push({ symbol: sym, id: f.id, mimeType: f.mimeType });
            }
        }
        pageToken = res.data.nextPageToken;
    } while (pageToken);

    console.log(`Found ${futEntries.length} Futures entries missing from 2024 OHLCV!`);

    for (let i = 0; i < futEntries.length; i++) {
        const entry = futEntries[i];
        const sym = entry.symbol;
        console.log(`\n[${i + 1}/${futEntries.length}] Processing OHLCV for ${sym} (from Futures)...`);

        try {
            let targetFileId = entry.id;
            if (entry.mimeType === "application/vnd.google-apps.folder") {
                const subFiles = await drive.files.list({
                    q: `'${entry.id}' in parents and trashed = false`,
                    fields: "files(id, name, mimeType)",
                });
                const gz = subFiles.data.files.find(f => f.name.endsWith(".csv.gz")) || subFiles.data.files[0];
                if (!gz) {
                    console.log(`  Folder empty for ${sym}, skipping.`);
                    continue;
                }
                targetFileId = gz.id;
            }

            const stream = await drive.files.get({ fileId: targetFileId, alt: "media" }, { responseType: "stream" });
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
                const parts = line.split(",");
                if (parts.length < 9) continue;
                // id,symbol,expiry,trade_date,trade_time,open,high,low,close,volume,...
                const tradeDate = parts[3];
                const tradeTime = parts[4];
                const open = parseFloat(parts[5]);
                const high = parseFloat(parts[6]);
                const low = parseFloat(parts[7]);
                const close = parseFloat(parts[8]);
                const vol = parseInt(parts[9]) || 0;

                if (!tradeDate || isNaN(close)) continue;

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

            if (total > 0) {
                console.log(`  Inserted ${total.toLocaleString()} rows for ${sym}. Uploading & auto-pruning...`);
                await processBatch({
                    dataType: "ohlcv",
                    symbol: sym,
                    year: 2024,
                    autoPrune: true
                });
                console.log(`  ✅ [${sym}] OHLCV 2024 archived & pruned!`);
            } else {
                console.log(`  Zero valid rows extracted for ${sym}.`);
            }
        } catch (err) {
            console.error(`  ❌ Error processing ${sym}:`, err.message);
        }
    }

    console.log("\n🎉 ALL 2024 OHLCV extractions complete!");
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

batchExtract().catch(err => {
    console.error("Fatal:", err);
    process.exit(1);
});
