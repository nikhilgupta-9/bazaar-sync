-- OPTIONAL: keep a rolling 3-year window in ClickHouse.
-- ClickHouse will DELETE rows older than 3 years from local disk during
-- background merges. Only run this once you are sure an archive copy of the
-- older data exists elsewhere (Google Drive / object storage). It is NOT
-- applied by `npm run ch:init`.
--
--   clickhouse-client --multiquery < server/clickhouse/optional_ttl_3y.sql

ALTER TABLE bazaar_sync.option_chain_history MODIFY TTL trade_date + INTERVAL 3 YEAR DELETE;
ALTER TABLE bazaar_sync.futures_history      MODIFY TTL trade_date + INTERVAL 3 YEAR DELETE;
ALTER TABLE bazaar_sync.ohlcv_data           MODIFY TTL trade_date + INTERVAL 3 YEAR DELETE;
ALTER TABLE bazaar_sync.candles              MODIFY TTL trade_date + INTERVAL 3 YEAR DELETE;
