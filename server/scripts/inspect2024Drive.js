const { getDriveClient, getEffectiveRootFolderId } = require("../services/googleDriveService");

async function checkYear(year) {
    const drive = await getDriveClient();
    const rootId = getEffectiveRootFolderId();

    const top = await drive.files.list({
        q: `'${rootId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name)",
    });

    console.log(`\n=================== INVENTORY FOR YEAR ${year} ===================`);
    for (const name of ["Option Chain", "Futures", "Stocks OHLCV"]) {
        const f = top.data.files.find(x => x.name === name);
        if (!f) continue;
        const sub = await drive.files.list({
            q: `'${f.id}' in parents and name = '${year}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
            fields: "files(id, name)",
        });
        if (sub.data.files.length > 0) {
            const folderYear = sub.data.files[0];
            const files = await drive.files.list({
                q: `'${folderYear.id}' in parents and trashed = false`,
                fields: "files(id, name, size)",
                pageSize: 1000,
            });
            console.log(`📂 [${name} - ${year}] Total: ${files.data.files.length}`);
            const names = files.data.files.map(x => x.name.replace(".csv.gz", "")).sort();
            console.log("   Files:", names.join(", "));
        } else {
            console.log(`📂 [${name} - ${year}] Folder does not exist.`);
        }
    }
}

async function main() {
    const yr = process.argv[2] || "2023";
    await checkYear(yr);
}

main().catch(console.error);

