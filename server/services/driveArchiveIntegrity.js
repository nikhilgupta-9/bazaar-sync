// server/services/driveArchiveIntegrity.js
// Pure integrity helpers shared by off-server Parquet builder, MySQL space report,
// and safe MySQL prune script.
//
// Enforces Prompt v2 integrity rules:
//   - Refuse any Drive archive with missing/invalid SHA256.
//   - Restrict years to an explicit allowlist from PARQUET_ALLOWED_YEARS (default: "2026").
//   - When two files share the same name in one Drive folder, NEVER pick by size or
//     listing order — select strictly by manifest/expected SHA256, and log all duplicates.

function extractDriveSha256(description = "") {
    const m = String(description || "").match(/SHA256:\s*([a-f0-9]{64})\b/i);
    return m ? m[1].toLowerCase() : null;
}

function extractDriveRowCount(description = "") {
    const m = String(description || "").match(/(?:ROWS?|ROW_COUNT)\s*:\s*([\d,]+)/i);
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ""));
    return Number.isFinite(n) && n >= 0 ? n : null;
}

function getAllowedYears(envValue = process.env.PARQUET_ALLOWED_YEARS) {
    const raw = String(envValue || "2026").trim();
    const years = raw
        .split(",")
        .map((y) => y.trim())
        .filter((y) => /^\d{4}$/.test(y));
    return new Set(years.length ? years : ["2026"]);
}

function assertAllowedYear(year, envValue = process.env.PARQUET_ALLOWED_YEARS) {
    const y = String(year || "").trim();
    const allowed = getAllowedYears(envValue);
    if (!allowed.has(y)) {
        throw new Error(`Year "${y}" is not in PARQUET_ALLOWED_YEARS allowlist (${[...allowed].join(",")})`);
    }
    return y;
}

/**
 * Resolve a Drive file from a list that may contain duplicate filenames in the same folder.
 *
 * Rules:
 *   - NEVER picks by file size or listing order.
 *   - Logs every duplicate group when `logger` is provided.
 *   - If duplicates exist, picks strictly by `expectedSha256` (from manifest/pin).
 *     If no `expectedSha256` matches uniquely (or none given), refuses and returns `{ file: null, reason }`.
 *   - Refuses any selected file that has no valid 64-hex SHA256 in its description.
 */
function selectVerifiedDriveFile(files, { targetName = null, expectedSha256 = null, logger = console } = {}) {
    const candidates = (files || []).filter((f) => {
        if (!f || !f.name) return false;
        return targetName ? f.name === targetName : f.name.endsWith(".csv.gz");
    });
    if (!candidates.length) {
        return { file: null, sha256: null, duplicates: [], reason: "no_matching_file" };
    }

    // Group by exact filename to detect duplicates (e.g., two SENSEX_2024_futures.csv.gz in one folder).
    const byName = new Map();
    for (const f of candidates) {
        if (!byName.has(f.name)) byName.set(f.name, []);
        byName.get(f.name).push(f);
    }

    const duplicateGroups = [];
    for (const [name, group] of byName.entries()) {
        if (group.length > 1) {
            duplicateGroups.push({ name, files: group });
            if (logger && typeof logger.warn === "function") {
                const details = group
                    .map((f) => `id=${f.id} size=${f.size ?? "?"} sha256=${extractDriveSha256(f.description) || "MISSING"}`)
                    .join(" | ");
                logger.warn(`[driveIntegrity] Duplicate filename in folder for ${name}: ${details}`);
            }
        }
    }

    // If duplicates exist in the candidate set, require an explicit expectedSha256 match.
    if (candidates.length > 1) {
        const want = expectedSha256 ? String(expectedSha256).trim().toLowerCase() : null;
        if (!want || !/^[a-f0-9]{64}$/.test(want)) {
            return {
                file: null,
                sha256: null,
                duplicates: duplicateGroups,
                reason: "ambiguous_duplicate_no_manifest_sha",
            };
        }
        const matches = candidates.filter((f) => extractDriveSha256(f.description) === want);
        if (matches.length !== 1) {
            return {
                file: null,
                sha256: null,
                duplicates: duplicateGroups,
                reason: matches.length === 0 ? "duplicate_manifest_sha_not_found" : "duplicate_manifest_sha_multiple",
            };
        }
        return { file: matches[0], sha256: want, duplicates: duplicateGroups, reason: "ok_manifest_match" };
    }

    const sole = candidates[0];
    const sha = extractDriveSha256(sole.description);
    if (!sha) {
        return {
            file: null,
            sha256: null,
            duplicates: duplicateGroups,
            reason: "missing_sha256",
        };
    }
    if (expectedSha256 && sha !== String(expectedSha256).trim().toLowerCase()) {
        return {
            file: null,
            sha256: null,
            duplicates: duplicateGroups,
            reason: "sha256_manifest_mismatch",
        };
    }
    return { file: sole, sha256: sha, duplicates: duplicateGroups, reason: "ok" };
}

/**
 * Determine whether a MySQL (symbol, year) batch is eligible for safe pruning.
 * Requires:
 *   - verified unique Drive archive with valid SHA256
 *   - archive rowCount known AND matching MySQL rowCount for that symbol+year
 *   - no ambiguous duplicate files
 */
function evaluatePruneEligibility({ mysqlRowCount, driveSelection, archiveRowCount }) {
    if (!driveSelection || !driveSelection.file || !driveSelection.sha256) {
        return { eligible: false, reason: driveSelection?.reason || "no_verified_archive" };
    }
    if (archiveRowCount == null || !Number.isFinite(archiveRowCount)) {
        return { eligible: false, reason: "archive_row_count_unknown" };
    }
    if (Number(mysqlRowCount) <= 0) {
        return { eligible: false, reason: "no_mysql_rows" };
    }
    // Archive may contain >= mysqlRowCount if partial prune already ran or Drive holds merged superset;
    // require exact match when comparing full unpruned year OR explicit flag — strict prompt rule: matching row count.
    if (Number(archiveRowCount) !== Number(mysqlRowCount)) {
        return {
            eligible: false,
            reason: `row_count_mismatch(mysql=${mysqlRowCount},drive=${archiveRowCount})`,
        };
    }
    return { eligible: true, reason: "verified_sha_and_row_count_match" };
}

module.exports = {
    extractDriveSha256,
    extractDriveRowCount,
    getAllowedYears,
    assertAllowedYear,
    selectVerifiedDriveFile,
    evaluatePruneEligibility,
};
