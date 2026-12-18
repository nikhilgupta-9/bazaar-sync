const db = require("../config/db");
const { processBatch } = require("../services/archivalPipelineService");

async function run() {
    console.log("Starting archival of remaining local 2023 OHLCV symbols...");
    const rows = await db.query(`
        SELECT DISTINCT symbol 
        FROM ohlcv_data 
        WHERE trade_date >= '2023-01-01' AND trade_date <= '2023-12-31'
    `);
    
    const archived = await db.query(`
        SELECT symbol FROM gdrive_archive_records 
        WHERE data_type = 'ohlcv' AND year = 2023 AND gdrive_file_id IS NOT NULL
    `);
    const archivedSet = new Set(archived.map(r => r.symbol));

    const pending = rows.map(r => r.symbol).filter(s => !archivedSet.has(s));
    console.log(`Found ${pending.length} pending 2023 OHLCV symbols:`, pending);

    for (let i = 0; i < pending.length; i++) {
        const sym = pending[i];
        console.log(`\n[${i + 1}/${pending.length}] Archiving OHLCV for ${sym} (2023)...`);
        try {
            await processBatch({
                dataType: "ohlcv",
                symbol: sym,
                year: 2023,
                autoPrune: true
            });
            console.log(`✅ [${sym}] Archival & Pruning complete.`);
        } catch (err) {
            console.error(`❌ [${sym}] Failed:`, err.message);
        }
    }
    console.log("\n🎉 All pending local 2023 OHLCV symbols processed!");
    process.exit(0);
}

run().catch(err => {
    console.error("Fatal error:", err);
    process.exit(1);
});
