// services/clickhouseSql.js — pure helpers (no DB connections) that decide
// whether a MySQL-style SELECT can run on ClickHouse, and rewrite its `?`
// placeholders into ClickHouse typed query parameters. Kept separate from
// historyStore.js so it can be unit-tested without MySQL or ClickHouse.

// Tables that exist in ClickHouse with the same column names as MySQL.
const CLICKHOUSE_TABLES = new Set(["option_chain_history", "futures_history", "ohlcv_data", "candles"]);

// MySQL-only syntax we never translate (route those to MySQL instead).
const MYSQL_ONLY = /\b(DATE_FORMAT|STR_TO_DATE|TIME_TO_SEC|SEC_TO_TIME|TIMESTAMPDIFF|IFNULL|GROUP_CONCAT|CURDATE|ON\s+DUPLICATE|INSERT|UPDATE|DELETE|REPLACE\s+INTO|FOR\s+UPDATE|SQL_CALC_FOUND_ROWS)\b/i;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function referencedTables(sql) {
    const out = [];
    const re = /\b(?:FROM|JOIN)\s+`?([a-zA-Z0-9_]+)`?/gi;
    let m;
    while ((m = re.exec(sql))) out.push(m[1].toLowerCase());
    return out;
}

/** True when the SQL can run on ClickHouse unchanged apart from placeholders. */
function isClickHouseCompatible(sql) {
    if (MYSQL_ONLY.test(sql)) return false;
    if (!/^\s*SELECT\b/i.test(sql)) return false;
    const tables = referencedTables(sql);
    return tables.length > 0 && tables.every((t) => CLICKHOUSE_TABLES.has(t));
}

function scalarType(v) {
    if (typeof v === "boolean") return "UInt8";
    if (typeof v === "number") return Number.isInteger(v) ? "Int64" : "Float64";
    if (typeof v === "bigint") return "Int64";
    if (typeof v === "string" && DATE_RE.test(v)) return "Date";
    return "String";
}

function paramType(value, afterLimit) {
    if (afterLimit) return "UInt64";
    if (value === null || value === undefined) return "Nullable(String)";
    if (Array.isArray(value)) {
        const items = value.filter((x) => x !== null && x !== undefined);
        if (!items.length) return "Array(String)";
        const types = new Set(items.map(scalarType));
        if (types.size === 1) return `Array(${[...types][0]})`;
        if ([...types].every((t) => t === "Int64" || t === "Float64")) return "Array(Float64)";
        return "Array(String)";
    }
    return scalarType(value);
}

function normaliseValue(value) {
    if (typeof value === "boolean") return value ? 1 : 0;
    if (typeof value === "bigint") return value.toString();
    return value;
}

/**
 * Rewrite MySQL `?` placeholders into ClickHouse typed parameters.
 * Skips `?` inside quoted strings. A `?` right after LIMIT/OFFSET becomes UInt64.
 * Returns { query, query_params }.
 */
function toClickHouseQuery(sql, params = []) {
    let out = "";
    let quote = null;
    let idx = 0;
    const query_params = {};
    for (let i = 0; i < sql.length; i++) {
        const ch = sql[i];
        if (quote) {
            out += ch;
            if (ch === "\\") { out += sql[++i] ?? ""; continue; }
            if (ch === quote) quote = null;
            continue;
        }
        if (ch === "'" || ch === '"' || ch === "`") { quote = ch; out += ch; continue; }
        if (ch === "?") {
            if (idx >= params.length) throw new Error(`historyStore: SQL has more placeholders than params (${params.length})`);
            const value = params[idx];
            const afterLimit = /\b(LIMIT|OFFSET)\s*$/i.test(out) || /\bLIMIT\s+\{p\d+:UInt64\}\s*,\s*$/i.test(out);
            const name = `p${idx}`;
            out += `{${name}:${paramType(value, afterLimit)}}`;
            query_params[name] = Array.isArray(value) ? value.map(normaliseValue) : normaliseValue(value);
            idx++;
            continue;
        }
        out += ch;
    }
    if (idx !== params.length) throw new Error(`historyStore: ${params.length} params for ${idx} placeholders`);
    return { query: out, query_params };
}


/**
 * Value bound to the first `symbol = ?` placeholder, or undefined.
 * Used by the pilot allowlist (CLICKHOUSE_SYMBOLS) to route only some symbols.
 */
function firstSymbolParam(sql, params = []) {
    let quote = null;
    let idx = 0;
    let before = "";
    for (let i = 0; i < sql.length; i++) {
        const ch = sql[i];
        if (quote) {
            if (ch === "\\") { i++; continue; }
            if (ch === quote) quote = null;
            continue;
        }
        if (ch === "'" || ch === '"') { quote = ch; continue; }
        if (ch === "?") {
            if (/(?:^|[^a-z0-9_])`?symbol`?\s*=\s*$/i.test(before)) return params[idx];
            idx++;
            before = "";
            continue;
        }
        before += ch;
    }
    return undefined;
}

module.exports = { firstSymbolParam, toClickHouseQuery, isClickHouseCompatible, referencedTables, paramType, CLICKHOUSE_TABLES };
