// server/scripts/parquet/ingestSymbol.js
// Ingest one symbol into local ZSTD Parquet partitions (e.g. node scripts/parquet/ingestSymbol.js NIFTY 2026).
const { spawn } = require("child_process");
const path = require("path");
const symbol = process.argv[2];
const year = process.argv[3] || "2026";
if (!symbol) {
    console.error("Usage: node scripts/parquet/ingestSymbol.js <SYMBOL> [YEAR]");
    process.exit(1);
}
const child = spawn(process.execPath, [path.join(__dirname, "../../workers/parquetIngest.js"), `--symbol=${symbol.toUpperCase()}`, `--year=${year}`], { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
