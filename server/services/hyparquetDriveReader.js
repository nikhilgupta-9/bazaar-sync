// server/services/hyparquetDriveReader.js
// DEPRECATED (Prompt v2): Request-time Google Drive / HTTP reads are disabled.
// All API reads MUST go through local files (`localParquetReader.js`) or MySQL.
// This compatibility shim delegates local-file calls to `localParquetReader` and
// throws immediately if any Drive `fileId` or remote `url` is supplied.

const localReader = require("./localParquetReader");

async function readRows(source, options = {}) {
    localReader.assertLocalSource(source);
    return localReader.readLocalRows(source, options);
}

async function openParquetSource(source) {
    const absPath = localReader.assertLocalSource(source);
    return localReader.openLocalParquet(absPath);
}

function createHttpRangeAsyncBuffer() {
    throw new Error("Drive/HTTP Range reads are disabled in the API request path (Prompt v2: use local-parquet + cron sync)");
}

function resolveManifestEntries() {
    return [];
}

function loadManifest() {
    return [];
}

module.exports = {
    loadHyparquet: localReader.loadHyparquet,
    isAvailable: localReader.isAvailable,
    normalizeValue: localReader.normalizeValue,
    normalizeRow: localReader.normalizeRow,
    createHttpRangeAsyncBuffer,
    openParquetSource,
    readRows,
    loadManifest,
    resolveManifestEntries,
    getStatus: localReader.getStatus,
    recordError: localReader.recordError,
    clearCaches: localReader.clearCaches,
};
