const { getDriveClient, getEffectiveRootFolderId } = require("../services/googleDriveService");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const readline = require("readline");

async function testExtract() {
    const drive = await getDriveClient();
    const rootId = getEffectiveRootFolderId();

    // Find Futures -> 2024
    const top = await drive.files.list({
        q: `'${rootId}' in parents and name = 'Futures' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name)",
    });
    const futFolderId = top.data.files[0].id;

    const sub = await drive.files.list({
        q: `'${futFolderId}' in parents and name = '2024' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name)",
    });
    const yr2024Id = sub.data.files[0].id;

    // Find a file, e.g. RELIANCE or INFY or BAJFINANCE
    const res = await drive.files.list({
        q: `'${yr2024Id}' in parents and trashed = false`,
        fields: "files(id, name, size)",
        pageSize: 10,
    });

    console.log("Found sample 2024 Futures files:", res.data.files.map(f => f.name));
    if (res.data.files.length > 0) {
        const sample = res.data.files[0];
        console.log(`Downloading and reading sample file: ${sample.name} (${sample.id})...`);
        const stream = await drive.files.get({ fileId: sample.id, alt: "media" }, { responseType: "stream" });
        const gunzip = zlib.createGunzip();
        const rl = readline.createInterface({ input: stream.data.pipe(gunzip), crlfDelay: Infinity });

        let count = 0;
        for await (const line of rl) {
            if (count < 5) console.log(`  Line ${count}:`, line);
            count++;
        }
        console.log(`Total rows in ${sample.name}: ${count}`);
    }
}

testExtract().catch(console.error);
