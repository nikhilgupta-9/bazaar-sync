// Run: node --test tests/clickhouseSql.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const { toClickHouseQuery, isClickHouseCompatible, referencedTables, firstSymbolParam } = require("../services/clickhouseSql");

test("backtest entry-price query becomes typed ClickHouse params", () => {
    const sql = `SELECT strike, ce_ltp, pe_ltp FROM option_chain_history
         WHERE symbol=? AND expiry=? AND trade_date=? AND trade_time>=?
         AND strike IN (?) ORDER BY trade_time ASC LIMIT ?`;
    const { query, query_params } = toClickHouseQuery(sql, ["NIFTY", "2026-10-28", "2026-10-21", "09:20:00", [25000, 25050], 8]);
    assert.match(query, /symbol=\{p0:String\}/);
    assert.match(query, /expiry=\{p1:Date\}/);
    assert.match(query, /trade_date=\{p2:Date\}/);
    assert.match(query, /trade_time>=\{p3:String\}/);
    assert.match(query, /strike IN \(\{p4:Array\(Int64\)\}\)/);
    assert.match(query, /LIMIT \{p5:UInt64\}/);
    assert.deepEqual(query_params, { p0: "NIFTY", p1: "2026-10-28", p2: "2026-10-21", p3: "09:20:00", p4: [25000, 25050], p5: 8 });
});

test("question marks inside string literals are left alone", () => {
    const { query, query_params } = toClickHouseQuery("SELECT close FROM ohlcv_data WHERE symbol = ? AND trade_time <> '?:30'", ["NIFTY"]);
    assert.equal(query, "SELECT close FROM ohlcv_data WHERE symbol = {p0:String} AND trade_time <> '?:30'");
    assert.deepEqual(query_params, { p0: "NIFTY" });
});

test("non-integer numbers and mixed arrays use Float64", () => {
    const { query } = toClickHouseQuery("SELECT 1 FROM option_chain_history WHERE strike IN (?) AND ce_ltp > ?", [[1102.5, 1105], 0.05]);
    assert.match(query, /\{p0:Array\(Float64\)\}/);
    assert.match(query, /\{p1:Float64\}/);
});

test("LIMIT ?, ? and OFFSET ? are UInt64", () => {
    const a = toClickHouseQuery("SELECT 1 FROM ohlcv_data LIMIT ?, ?", [10, 20]).query;
    assert.match(a, /LIMIT \{p0:UInt64\}, \{p1:UInt64\}/);
    const b = toClickHouseQuery("SELECT 1 FROM ohlcv_data LIMIT ? OFFSET ?", [10, 20]).query;
    assert.match(b, /LIMIT \{p0:UInt64\} OFFSET \{p1:UInt64\}/);
});

test("placeholder/param count mismatch throws", () => {
    assert.throws(() => toClickHouseQuery("SELECT 1 FROM ohlcv_data WHERE symbol = ? AND trade_date = ?", ["NIFTY"]));
    assert.throws(() => toClickHouseQuery("SELECT 1 FROM ohlcv_data WHERE symbol = ?", ["NIFTY", "x"]));
});

test("only plain SELECTs on ClickHouse tables are routed there", () => {
    assert.equal(isClickHouseCompatible("SELECT DISTINCT expiry FROM option_chain_history WHERE symbol = ?"), true);
    assert.equal(isClickHouseCompatible("SELECT * FROM `ohlcv_data` o JOIN futures_history f ON 1"), true);
    assert.equal(isClickHouseCompatible("SELECT * FROM users WHERE id = ?"), false);
    assert.equal(isClickHouseCompatible("SELECT o.* FROM option_chain_history o JOIN users u ON 1"), false);
    assert.equal(isClickHouseCompatible("SELECT DATE_FORMAT(trade_date, '%Y') FROM ohlcv_data"), false);
    assert.equal(isClickHouseCompatible("INSERT INTO ohlcv_data VALUES (?)"), false);
    assert.equal(isClickHouseCompatible("UPDATE option_chain_history SET ce_ltp = 1"), false);
    assert.deepEqual(referencedTables("SELECT a FROM `x` JOIN y ON 1"), ["x", "y"]);
});

test("null and boolean params", () => {
    const { query, query_params } = toClickHouseQuery("SELECT 1 FROM ohlcv_data WHERE a = ? AND b = ?", [null, true]);
    assert.match(query, /\{p0:Nullable\(String\)\}/);
    assert.match(query, /\{p1:UInt8\}/);
    assert.deepEqual(query_params, { p0: null, p1: 1 });
});

test("firstSymbolParam finds the value bound to symbol = ?", () => {
    assert.equal(firstSymbolParam("SELECT close FROM ohlcv_data WHERE symbol=? AND trade_date=?", ["NIFTY", "2026-10-01"]), "NIFTY");
    assert.equal(firstSymbolParam("SELECT 1 FROM ohlcv_data WHERE trade_date = ? AND o.symbol = ?", ["2026-10-01", "BANKNIFTY"]), "BANKNIFTY");
    assert.equal(firstSymbolParam("SELECT 1 FROM ohlcv_data WHERE `symbol` = ?", ["FINNIFTY"]), "FINNIFTY");
    assert.equal(firstSymbolParam("SELECT 1 FROM ohlcv_data WHERE underlying_symbol = ?", ["X"]), undefined);
    assert.equal(firstSymbolParam("SELECT 1 FROM ohlcv_data WHERE note = '?' AND symbol = ?", ["NIFTY"]), "NIFTY");
    assert.equal(firstSymbolParam("SELECT 1 FROM ohlcv_data WHERE symbol IN (?)", [["NIFTY"]]), undefined);
});
