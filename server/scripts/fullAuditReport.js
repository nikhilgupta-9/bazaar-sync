const { getDriveClient, getEffectiveRootFolderId } = require("../services/googleDriveService");

async function fullAudit() {
    const drive = await getDriveClient();
    const rootId = getEffectiveRootFolderId();

    const top = await drive.files.list({
        q: `'${rootId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name)",
    });

    console.log("=== GOOGLE DRIVE DETAILED LIVE INVENTORY ===");
    let grandFiles = 0;
    let grandBytes = 0;

    for (const folder of top.data.files.sort((a,b) => a.name.localeCompare(b.name))) {
        console.log(`\n📁 [${folder.name}]`);
        const sub = await drive.files.list({
            q: `'${folder.id}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
            fields: "files(id, name)",
        });
        if (sub.data.files.length > 0) {
            for (const sf of sub.data.files.sort((a,b) => a.name.localeCompare(b.name))) {
                let pageToken = null;
                let count = 0;
                let totalBytes = 0;
                do {
                    const res = await drive.files.list({
                        q: `'${sf.id}' in parents and trashed = false`,
                        fields: "nextPageToken, files(size)",
                        pageSize: 1000,
                        pageToken
                    });
                    for (const f of (res.data.files || [])) {
                        count++;
                        totalBytes += parseInt(f.size || 0);
                    }
                    pageToken = res.data.nextPageToken;
                } while (pageToken);
                grandFiles += count;
                grandBytes += totalBytes;
                const mb = (totalBytes / (1024 * 1024)).toFixed(1);
                console.log(`   📂 ${sf.name.padEnd(10)}: ${String(count).padStart(4)} files (~${mb.padStart(7)} MB)`);
            }
        } else {
            let pageToken = null;
            let count = 0;
            let totalBytes = 0;
            do {
                const res = await drive.files.list({
                    q: `'${folder.id}' in parents and trashed = false`,
                    fields: "nextPageToken, files(size)",
                    pageSize: 1000,
                    pageToken
                });
                for (const f of (res.data.files || [])) {
                    count++;
                    totalBytes += parseInt(f.size || 0);
                }
                pageToken = res.data.nextPageToken;
            } while (pageToken);
            grandFiles += count;
            grandBytes += totalBytes;
            const mb = (totalBytes / (1024 * 1024)).toFixed(1);
            console.log(`   📄 Direct files: ${String(count).padStart(4)} files (~${mb.padStart(7)} MB)`);
        }
    }

    console.log("\n" + "=".repeat(60));
    console.log(`GRAND TOTAL IN DRIVE: ${grandFiles} files, ${(grandBytes / (1024*1024*1024)).toFixed(2)} GB compressed`);
    console.log("=".repeat(60));
}

fullAudit().catch(console.error);
