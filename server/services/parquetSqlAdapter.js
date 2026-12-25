// server/services/parquetSqlAdapter.js
// Translates MySQL historical read queries into safe DuckDB queries against
// resolved local Parquet partition file paths. Pure functions (easy to unit test).

const COMPATIBLE_TABLES = ["option_chain_history", "futures_history", "ohlcv_data"];

const TABLE_TO_DATASET = {
    option_chain_history: "option_chain",
    futures_history: "futures",
    ohlcv_data: "ohlcv_1m",
};

// MySQL-only constructs DuckDB cannot parse directly (or that must stay on MySQL).
const INCOMPATIBLE_RE = /\b(?:INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|CREATE|TRUNCATE|FOR\s+UPDATE|LOCK\s+IN\s+SHARE\s+MODE|ON\s+DUPLICATE\s+KEY|SQL_CALC_FOUND_ROWS|FOUND_ROWS|STRAIGHT_JOIN)\b/i;

/**
 * Strip MySQL-only optimizer hints like `USE INDEX (idx_name)`,
 * `FORCE INDEX FOR JOIN (a, b)`, `IGNORE INDEX (x)`.
 */
function stripMySqlIndexHints(sql) {
    if (!sql) return "";
    return String(sql).replace(
        /\b(?:USE|FORCE|IGNORE)\s+INDEX\s*(?:FOR\s+(?:JOIN|ORDER\s+BY|GROUP\s+BY)\s*)?\([^)]*\)/gi,
        " "
    );
}

/**
 * Determine which historical table a SELECT query targets.
 * Returns null if none or if query touches non-historical / live tables.
 */
function detectTargetTable(sql) {
    if (!sql) return null;
    const lower = String(sql).toLowerCase();
    // Never route live tables or coverage summaries through Parquet.
    if (/\b(?:live_option_ticks|live_index_ticks|live_futures_ticks|coverage_summary|paper_positions|paper_orders)\b/.test(lower)) {
        return null;
    }
    const found = COMPATIBLE_TABLES.filter((t) => new RegExp(`\\b${t}\\b`, "i").test(sql));
    if (found.length !== 1) return null;
    return found[0];
}

/**
 * Decide whether a SQL query is safe to run on DuckDB Parquet partitions.
 */
function isDuckDbCompatible(sql) {
    if (!sql || typeof sql !== "string") return false;
    const trimmed = sql.trim();
    if (!/^SELECT\b/i.test(trimmed)) return false;
    if (INCOMPATIBLE_RE.test(trimmed)) return false;
    if (!detectTargetTable(trimmed)) return false;
    return true;
}

/**
 * Extract the `symbol` parameter value from a MySQL query + params list.
 * Supports `WHERE symbol = ?`, `AND symbol = ?`, or literal `symbol = 'NIFTY'`.
 */
function extractSymbol(sql, params = []) {
    if (!sql) return null;
    const literal = sql.match(/\bsymbol\s*=\s*'([^']+)'/i);
    if (literal) return literal[1].toUpperCase();

    // Count `?` placeholders appearing outside single quotes before `symbol = ?`.
    let inQuote = false;
    let qIdx = 0;
    const re = /\bsymbol\s*=\s*\?/gi;
    const m = re.exec(sql);
    if (!m) return null;

    for (let i = 0; i < m.index; i++) {
        const ch = sql[i];
        if (ch === "'" && sql[i - 1] !== "\\") inQuote = !inQuote;
        else if (ch === "?" && !inQuote) qIdx++;
    }
    const val = params[qIdx];
    return typeof val === "string" && val.trim() ? val.trim().toUpperCase() : null;
}

/**
 * Extract optional `expiry` / `trade_date` hints from query + params so the
 * catalog can resolve ONLY the exact Parquet partition file(s).
 */
function extractPartitionHints(sql, params = []) {
    const hints = { symbol: extractSymbol(sql, params), expiry: null, tradeDate: null, dateFrom: null, dateTo: null };
    if (!sql) return hints;

    const paramIndexBefore = (pos) => {
        let inQuote = false;
        let idx = 0;
        for (let i = 0; i < pos; i++) {
            const ch = sql[i];
            if (ch === "'" && sql[i - 1] !== "\\") inQuote = !inQuote;
            else if (ch === "?" && !inQuote) idx++;
        }
        return idx;
    };

    const expLit = sql.match(/\bexpiry\s*=\s*'(\d{4}-\d{2}-\d{2})'/i);
    if (expLit) hints.expiry = expLit[1];
    else {
        const expParam = /\bexpiry\s*=\s*\?/i.exec(sql);
        if (expParam) {
            const v = params[paramIndexBefore(expParam.index)];
            if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) hints.expiry = v.slice(0, 10);
        }
    }

    const tdLit = sql.match(/\btrade_date\s*=\s*'(\d{4}-\d{2}-\d{2})'/i);
    if (tdLit) hints.tradeDate = tdLit[1];
    else {
        const tdParam = /\btrade_date\s*=\s*\?/i.exec(sql);
        if (tdParam) {
            const v = params[paramIndexBefore(tdParam.index)];
            if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) hints.tradeDate = v.slice(0, 10);
        }
    }

    const betweenRe = /\btrade_date\s+BETWEEN\s+\?\s+AND\s+\?/i.exec(sql);
    if (betweenRe) {
        const i0 = paramIndexBefore(betweenRe.index);
        if (/^\d{4}-\d{2}-\d{2}/.test(String(params[i0] || ""))) hints.dateFrom = String(params[i0]).slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}/.test(String(params[i0 + 1] || ""))) hints.dateTo = String(params[i0 + 1]).slice(0, 10);
    }

    return hints;
}

/**
 * Safely quote a filesystem path as a DuckDB SQL string literal.
 */
function sqlQuotePath(p) {
    return `'${String(p).replace(/'/g, "''")}'`;
}

/**
 * Rewrite a MySQL SELECT targeting `tableName` to read directly from an explicit
 * list of resolved Parquet file paths (no globbing!).
 * Also expands `IN (?)` array parameters cleanly for DuckDB.
 */
function toDuckDbQuery(sql, params = [], tableName, filePaths = []) {
    if (!filePaths.length) throw new Error("No Parquet file paths resolved");
    let cleaned = stripMySqlIndexHints(sql).trim();

    // Expand `IN (?)` when corresponding param is an Array.
    const expandedParams = [];
    let paramIdx = 0;
    let inQuote = false;
    let out = "";
    for (let i = 0; i < cleaned.length; i++) {
        const ch = cleaned[i];
        if (ch === "'" && cleaned[i - 1] !== "\\") {
            inQuote = !inQuote;
            out += ch;
            continue;
        }
        if (ch === "?" && !inQuote) {
            const val = params[paramIdx++];
            if (Array.isArray(val)) {
                if (val.length === 0) {
                    out += "NULL";
                } else {
                    out += val.map(() => "?").join(", ");
                    for (const item of val) expandedParams.push(item);
                }
            } else {
                out += "?";
                expandedParams.push(val === undefined ? null : val);
            }
            continue;
        }
        out += ch;
    }

    const fileListSql =
        filePaths.length === 1
            ? `read_parquet(${sqlQuotePath(filePaths[0])})`
            : `read_parquet([${filePaths.map(sqlQuotePath).join(", ")}], union_by_name=true)`;

    // Replace table references with the explicit Parquet reader relation.
    const tableRe = new RegExp(`\\b${tableName}\\b`, "gi");
    const finalSql = out.replace(tableRe, fileListSql);

    return { sql: finalSql, params: expandedParams };
}

module.exports = {
    COMPATIBLE_TABLES,
    TABLE_TO_DATASET,
    stripMySqlIndexHints,
    detectTargetTable,
    isDuckDbCompatible,
    extractSymbol,
    extractPartitionHints,
    toDuckDbQuery,
};
