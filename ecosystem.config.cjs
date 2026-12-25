// ecosystem.config.cjs — PM2 configuration for Bazaar Sync background workers.
// Separate process so Drive downloads & DuckDB conversions never block Express API requests.
module.exports = {
    apps: [
        {
            name: "bazaar-sync-parquet-ingest",
            script: "./server/workers/parquetIngest.js",
            args: "--watch --year=2026",
            instances: 1,
            autorestart: true,
            max_memory_restart: "1024M",
            env: {
                NODE_ENV: "production",
                PARQUET_DRIVE_CONCURRENCY: "2",
            },
        },
    ],
};
