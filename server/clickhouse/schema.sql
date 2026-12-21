-- ClickHouse schema for Bazaar Sync's heavy market-history tables.
-- Apply with:  npm run ch:init     (server/scripts/clickhouse/initSchema.js)
--
-- Design notes
-- * Same table and column names as MySQL, so services/historyStore.js can run
--   the existing SELECTs unchanged.
-- * ReplacingMergeTree(ingested_at): re-inserting the same row (re-sync,
--   re-import, a backfill re-run) keeps only the newest copy. This replaces
--   MySQL's INSERT ... ON DUPLICATE KEY UPDATE. Reads use FINAL (see
--   historyStore.js) so duplicates are never visible before a merge.
-- * PARTITION BY month: a query for one day of NIFTY touches one partition,
--   and old months can be dropped or moved one at a time.
-- * ORDER BY matches the backtest/option-chain access pattern
--   (symbol -> expiry -> day -> minute -> strike), so a one-day read only
--   decompresses that day's granules from local disk.
-- * trade_time stays a 'HH:MM:SS' string (LowCardinality, ~375 values a day),
--   exactly what mysql2 returns for TIME, so existing comparisons like
--   trade_time >= '09:20:00' keep working.
-- * Prices/strikes are Float64, Greeks/IV Float32 — ClickHouse compresses
--   these far better than MySQL DECIMAL rows plus four B-tree indexes.
-- * No TTL here on purpose: nothing is deleted automatically. See
--   optional_ttl_3y.sql if you want a rolling 3-year window.

CREATE DATABASE IF NOT EXISTS bazaar_sync;

CREATE TABLE IF NOT EXISTS bazaar_sync.option_chain_history
(
    symbol           LowCardinality(String),
    trade_date       Date,
    trade_time       LowCardinality(String),
    expiry           Date,
    strike           Float64,
    underlying_price Nullable(Float64),
    ce_ltp           Nullable(Float64),
    ce_oi            Nullable(Int64),
    ce_oi_change     Nullable(Int64),
    ce_iv            Nullable(Float32),
    ce_volume        Nullable(Int64),
    ce_delta         Nullable(Float32),
    ce_gamma         Nullable(Float32),
    ce_theta         Nullable(Float32),
    ce_vega          Nullable(Float32),
    pe_ltp           Nullable(Float64),
    pe_oi            Nullable(Int64),
    pe_oi_change     Nullable(Int64),
    pe_iv            Nullable(Float32),
    pe_volume        Nullable(Int64),
    pe_delta         Nullable(Float32),
    pe_gamma         Nullable(Float32),
    pe_theta         Nullable(Float32),
    pe_vega          Nullable(Float32),
    ingested_at      DateTime DEFAULT now() CODEC(Delta, ZSTD(1))
)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(trade_date)
ORDER BY (symbol, expiry, trade_date, trade_time, strike)
SETTINGS index_granularity = 8192;

-- Queries that filter by symbol + trade_date without an expiry (option chain
-- "all expiries for this day") skip whole granules with this index.
ALTER TABLE bazaar_sync.option_chain_history
    ADD INDEX IF NOT EXISTS idx_trade_date trade_date TYPE minmax GRANULARITY 4;

CREATE TABLE IF NOT EXISTS bazaar_sync.futures_history
(
    symbol           LowCardinality(String),
    expiry           Date,
    trade_date       Date,
    trade_time       LowCardinality(String),
    open             Nullable(Float64),
    high             Nullable(Float64),
    low              Nullable(Float64),
    close            Nullable(Float64),
    volume           Nullable(Int64),
    oi               Nullable(Int64),
    oi_change        Nullable(Int64),
    underlying_price Nullable(Float64),
    ingested_at      DateTime DEFAULT now() CODEC(Delta, ZSTD(1))
)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(trade_date)
ORDER BY (symbol, expiry, trade_date, trade_time)
SETTINGS index_granularity = 8192;

ALTER TABLE bazaar_sync.futures_history
    ADD INDEX IF NOT EXISTS idx_trade_date trade_date TYPE minmax GRANULARITY 4;

CREATE TABLE IF NOT EXISTS bazaar_sync.ohlcv_data
(
    symbol      LowCardinality(String),
    trade_date  Date,
    trade_time  LowCardinality(String),
    open        Nullable(Float64),
    high        Nullable(Float64),
    low         Nullable(Float64),
    close       Nullable(Float64),
    volume      Nullable(Int64),
    ingested_at DateTime DEFAULT now() CODEC(Delta, ZSTD(1))
)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(trade_date)
ORDER BY (symbol, trade_date, trade_time)
SETTINGS index_granularity = 8192;

-- Pre-built candles (5m / 15m / 60m / daily) from ohlcv_data's 1-minute rows.
-- Filled by `npm run ch:candles` (and automatically by the sync job for every
-- day it touches). Rebuilding a day is idempotent: ReplacingMergeTree keeps
-- the newest build. interval_min = 1440 means daily.
-- Intraday buckets are aligned to the 09:15 NSE open (09:15, 09:20, ... /
-- 09:15, 10:15, ... for 60m), the same way NSE charts draw them.
CREATE TABLE IF NOT EXISTS bazaar_sync.candles
(
    symbol       LowCardinality(String),
    interval_min UInt16,
    trade_date   Date,
    bucket_time  LowCardinality(String),
    open         Float64,
    high         Float64,
    low          Float64,
    close        Float64,
    volume       Int64,
    minutes      UInt16,
    built_at     DateTime DEFAULT now()
)
ENGINE = ReplacingMergeTree(built_at)
PARTITION BY toYYYYMM(trade_date)
ORDER BY (symbol, interval_min, trade_date, bucket_time)
SETTINGS index_granularity = 8192;

-- Bookkeeping for the MySQL -> ClickHouse sync job (last copied MySQL id per table).
CREATE TABLE IF NOT EXISTS bazaar_sync.sync_state
(
    table_name  String,
    last_id     UInt64,
    updated_at  DateTime DEFAULT now()
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY table_name;
