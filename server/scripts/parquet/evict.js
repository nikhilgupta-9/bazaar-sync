// server/scripts/parquet/evict.js
// Run LRU eviction on cold Parquet partitions (hot partitions are never evicted).
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env"), quiet: true });
const { ParquetCatalog, DEFAULT_ROOT, HARD_CAP_BYTES, MIN_FREE_BYTES } = require("../../services/parquetCatalog");

const dryRun = process.argv.includes("--dry-run");
const catalog = new ParquetCatalog(DEFAULT_ROOT);
const result = catalog.evictCold({ maxBytes: HARD_CAP_BYTES, minFreeBytes: MIN_FREE_BYTES, dryRun });
console.log(JSON.stringify({ dryRun, ...result, summary: catalog.summary() }, null, 2));
