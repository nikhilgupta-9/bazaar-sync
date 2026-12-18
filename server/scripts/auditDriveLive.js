const { getDriveClient, getEffectiveRootFolderId } = require("../services/googleDriveService");

async function check() {
    const drive = await getDriveClient();
    const rootId = getEffectiveRootFolderId();
    console.log("Root ID:", rootId);

    const top = await drive.files.list({
        q: `'${rootId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name)",
    });

    console.log("Top-level folders:", top.data.files.map(f => f.name));

    for (const folder of top.data.files) {
        console.log(`\n📁 [${folder.name}] (${folder.id}):`);
        const sub = await drive.files.list({
            q: `'${folder.id}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
            fields: "files(id, name)",
        });
        if (sub.data.files.length > 0) {
            for (const sf of sub.data.files) {
                const files = await drive.files.list({
                    q: `'${sf.id}' in parents and trashed = false`,
                    fields: "files(id, name, size)",
                    pageSize: 1000,
                });
                const totalBytes = (files.data.files || []).reduce((acc, f) => acc + (parseInt(f.size) || 0), 0);
                const mb = (totalBytes / (1024 * 1024)).toFixed(1);
                console.log(`   📂 ${sf.name}: ${files.data.files.length} files (~${mb} MB)`);
            }
        } else {
            const files = await drive.files.list({
                q: `'${folder.id}' in parents and trashed = false`,
                fields: "files(id, name, size)",
                pageSize: 1000,
            });
            const totalBytes = (files.data.files || []).reduce((acc, f) => acc + (parseInt(f.size) || 0), 0);
            const mb = (totalBytes / (1024 * 1024)).toFixed(1);
            console.log(`   📄 Direct files: ${files.data.files.length} files (~${mb} MB)`);
        }
    }
}

check().catch(console.error);
