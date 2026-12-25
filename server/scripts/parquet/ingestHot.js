// server/scripts/parquet/ingestHot.js
// Preload HOT set (all 7 indices, 2026) into local ZSTD Parquet partitions.
const { spawn } = require("child_process");
const path = require("path");
const year = process.argv[2] || "2026";
const child = spawn(process.execPath, [path.join(__dirname, "../../workers/parquetIngest.js"), "--hot", `--year=${year}`], { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
