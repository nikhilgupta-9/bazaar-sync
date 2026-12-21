#!/usr/bin/env node
// Creates the ClickHouse database and tables from server/clickhouse/schema.sql.
// Safe to re-run (every statement is IF NOT EXISTS).
//   npm run ch:init
const ch = require("../../config/clickhouse");
const { splitSqlFile, SCHEMA_FILE, shutdown } = require("../../clickhouse/lib");

(async () => {
    const statements = splitSqlFile(SCHEMA_FILE);
    console.log(`[ch:init] ${ch.getConfig().url} — applying ${statements.length} statements`);
    for (const stmt of statements) {
        const head = stmt.split("\n")[0].slice(0, 90);
        await ch.command(stmt);
        console.log(`  ✓ ${head}`);
    }
    const tables = await ch.select("SELECT name FROM system.tables WHERE database = 'bazaar_sync' ORDER BY name");
    console.log(`[ch:init] tables: ${tables.map((t) => t.name).join(", ")}`);
    await shutdown(0);
})().catch(async (err) => {
    console.error("[ch:init] failed:", err.message);
    await shutdown(1);
});
