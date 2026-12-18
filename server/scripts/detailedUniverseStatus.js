const { getDriveClient, getEffectiveRootFolderId } = require("../services/googleDriveService");
const fs = require("fs");
const path = require("path");

async function checkDetailed() {
    const drive = await getDriveClient();
    const rootId = getEffectiveRootFolderId();

    const top = await drive.files.list({
        q: `'${rootId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name)",
    });

    const folderMap = {};
    for (const f of top.data.files) {
        folderMap[f.name] = f.id;
    }

    const categories = [
        { key: "option_chain", folder: "Option Chain" },
        { key: "futures", folder: "Futures" },
        { key: "ohlcv", folder: "Stocks OHLCV" }
    ];

    const results = { 2023: {}, 2024: {} };

    for (const yr of ["2023", "2024"]) {
        for (const cat of categories) {
            const parentId = folderMap[cat.folder];
            if (!parentId) continue;

            const sub = await drive.files.list({
                q: `'${parentId}' in parents and name = '${yr}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
                fields: "files(id, name)",
            });

            if (sub.data.files.length > 0) {
                const yrFolderId = sub.data.files[0].id;
                let pageToken = null;
                const fileList = [];
                do {
                    const res = await drive.files.list({
                        q: `'${yrFolderId}' in parents and trashed = false`,
                        fields: "nextPageToken, files(id, name, size)",
                        pageSize: 1000,
                        pageToken: pageToken
                    });
                    fileList.push(...(res.data.files || []));
                    pageToken = res.data.nextPageToken;
                } while (pageToken);

                const symbols = fileList.map(f => {
                    let s = f.name.replace(".csv.gz", "");
                    s = s.replace(new RegExp(`_${yr}_.*$`), "");
                    return s;
                });
                results[yr][cat.key] = new Set(symbols);
                console.log(`[${yr}] ${cat.folder}: ${symbols.length} files in Drive`);
            } else {
                results[yr][cat.key] = new Set();
                console.log(`[${yr}] ${cat.folder}: 0 files (folder missing)`);
            }
        }
    }

    console.log("\n================ SUMMARY ================");
    const exportData = { 2023: {}, 2024: {} };
    for (const yr of ["2023", "2024"]) {
        console.log(`\n📅 YEAR ${yr}:`);
        console.log(`   - Option Chain: ${results[yr]["option_chain"].size} symbols in Drive`);
        console.log(`   - Futures:      ${results[yr]["futures"].size} symbols in Drive`);
        console.log(`   - Stocks OHLCV: ${results[yr]["ohlcv"].size} symbols in Drive`);
        exportData[yr]["option_chain"] = Array.from(results[yr]["option_chain"]);
        exportData[yr]["futures"] = Array.from(results[yr]["futures"]);
        exportData[yr]["ohlcv"] = Array.from(results[yr]["ohlcv"]);
    }

    const outPath = path.join(__dirname, "..", "data", "drive_inventory_cache.json");
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(exportData, null, 2), "utf8");
    console.log(`\n✅ Saved Drive inventory cache to ${outPath}`);
}

checkDetailed().catch(console.error);
