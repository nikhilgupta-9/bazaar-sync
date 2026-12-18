const { getDriveClient, getEffectiveRootFolderId } = require("../services/googleDriveService");
const fs = require("fs");
const path = require("path");

async function auditUniverse() {
    const inv2026 = JSON.parse(fs.readFileSync(path.join(__dirname, "../../data-downloader/data/drive-2026-inventory.json"), "utf8"));
    const universe = inv2026.rows.map(r => r.symbol);
    const universeSet = new Set(universe);
    const indices = inv2026.rows.filter(r => r.index).map(r => r.symbol);
    const stocks = inv2026.rows.filter(r => !r.index).map(r => r.symbol);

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

    const driveInventory = {};

    for (const yr of ["2023", "2024", "2025", "2026"]) {
        driveInventory[yr] = { option_chain: new Set(), futures: new Set(), ohlcv: new Set() };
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
                        fields: "nextPageToken, files(id, name, mimeType)",
                        pageSize: 1000,
                        pageToken: pageToken
                    });
                    fileList.push(...(res.data.files || []));
                    pageToken = res.data.nextPageToken;
                } while (pageToken);

                for (const f of fileList) {
                    if (f.mimeType === "application/vnd.google-apps.folder") {
                        // Folder named after symbol (e.g. in some nested structures)
                        const sym = f.name.toUpperCase();
                        if (universeSet.has(sym)) driveInventory[yr][cat.key].add(sym);
                    } else {
                        // File named <SYMBOL>_<YEAR>_<TYPE>.csv.gz or <SYMBOL>.csv.gz
                        let s = f.name.replace(".csv.gz", "");
                        s = s.replace(new RegExp(`_${yr}_.*$`), "");
                        s = s.toUpperCase();
                        if (universeSet.has(s)) driveInventory[yr][cat.key].add(s);
                    }
                }
            }
        }
    }

    console.log("================================================================================");
    console.log(` 📊 OFFICIAL F&O UNIVERSE AUDIT IN GOOGLE DRIVE (2023 ➔ 2026)`);
    console.log(` Total Universe: ${universe.length} Symbols (${indices.length} Indices, ${stocks.length} Stocks)`);
    console.log("================================================================================\n");

    const summaryReport = {};

    for (const yr of ["2023", "2024", "2025", "2026"]) {
        const oc = driveInventory[yr].option_chain;
        const fut = driveInventory[yr].futures;
        const ohlcv = driveInventory[yr].ohlcv;

        const bothAllThree = universe.filter(s => oc.has(s) && fut.has(s) && ohlcv.has(s));
        const missingAllThree = universe.filter(s => !oc.has(s) && !fut.has(s) && !ohlcv.has(s));

        console.log(`📅 YEAR ${yr}:`);
        console.log(`   - Option Chain : ${String(oc.size).padStart(3)} / ${universe.length} (${(oc.size/universe.length*100).toFixed(1)}%)`);
        console.log(`   - Futures      : ${String(fut.size).padStart(3)} / ${universe.length} (${(fut.size/universe.length*100).toFixed(1)}%)`);
        console.log(`   - Stocks OHLCV : ${String(ohlcv.size).padStart(3)} / ${universe.length} (${(ohlcv.size/universe.length*100).toFixed(1)}%)`);
        console.log(`   - All 3 Done   : ${String(bothAllThree.length).padStart(3)} / ${universe.length} (${(bothAllThree.length/universe.length*100).toFixed(1)}%)`);
        console.log(`   - None Done    : ${String(missingAllThree.length).padStart(3)} / ${universe.length}`);

        console.log(`   📌 Indices Status:`);
        for (const idx of indices) {
            const has_oc = oc.has(idx) ? "✅" : "❌";
            const has_fut = fut.has(idx) ? "✅" : "❌";
            const has_oh = ohlcv.has(idx) ? "✅" : "❌";
            console.log(`      ${idx.padEnd(12)}: OC: ${has_oc} | FUT: ${has_fut} | OHLCV: ${has_oh}`);
        }
        console.log("");

        summaryReport[yr] = {
            oc: Array.from(oc),
            fut: Array.from(fut),
            ohlcv: Array.from(ohlcv),
            indicesStatus: indices.map(idx => ({
                symbol: idx,
                oc: oc.has(idx),
                fut: fut.has(idx),
                ohlcv: ohlcv.has(idx)
            }))
        };
    }

    fs.writeFileSync(path.join(__dirname, "../data/universe_drive_audit.json"), JSON.stringify(summaryReport, null, 2), "utf8");
    console.log("✅ Audit report saved to server/data/universe_drive_audit.json");
}

auditUniverse().catch(console.error);
