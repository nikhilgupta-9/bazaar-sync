# ClickHouse for market history

**Why:** the history tables (`option_chain_history`, `futures_history`, `ohlcv_data`)
are hundreds of GB in MySQL (wide DECIMAL rows + four B-tree indexes each), and old
years are pushed to Google Drive as `csv.gz` where the app can't query them. ClickHouse
stores the same rows column-compressed (typically 5–10× smaller) on the VPS's own NVMe
disk, so 3 years can stay online and a backtest reads only the day it needs — **no
download step, no delay for users.**

**What stays in MySQL:** users, plans, payments, coupons, paper trading, strategies,
saved backtests, content/SEO, live tick tables, coverage summaries — everything small or
transactional. Nothing about the live path (Angel One worker → in-memory cache →
socket.io) changes.

## Pieces

| File | What it does |
|---|---|
| `clickhouse/schema.sql` | ClickHouse tables (same names/columns as MySQL) + `candles` + `sync_state` |
| `clickhouse/optional_ttl_3y.sql` | Optional rolling 3-year delete. **Not** applied automatically |
| `config/clickhouse.js` | Client + `DATA_BACKEND` switch |
| `services/clickhouseSql.js` | Rewrites MySQL `?` placeholders into ClickHouse typed params |
| `services/historyStore.js` | Drop-in for `pool.query` on history tables; falls back to MySQL on any ClickHouse error |
| `scripts/clickhouse/initSchema.js` | `npm run ch:init` |
| `scripts/clickhouse/migrateFromMysql.js` | `npm run ch:migrate` — resumable, per symbol-month, row counts checked |
| `scripts/clickhouse/importArchive.js` | `npm run ch:import-archive` — loads the Drive `csv.gz` archives |
| `scripts/clickhouse/syncFromMysql.js` | `npm run ch:sync` — new MySQL rows → ClickHouse every 2 min (PM2 app) |
| `scripts/clickhouse/buildCandles.js` | `npm run ch:candles` — 5m/15m/60m/daily candles |
| `scripts/clickhouse/verify.js` | `npm run ch:verify` — counts + the same backtest on both backends |
| `../deploy/clickhouse/` | docker-compose, server config, backup script |

Switched to ClickHouse in this change: **the backtest engine** (`services/backtestEngine.js`,
all six history reads). Everything else still reads MySQL — see "Next" below.

## Rollout on the VPS (nothing changes until step 6)

1. **Start ClickHouse**
   ```bash
   cd deploy/clickhouse && cp .env.example .env   # set CLICKHOUSE_PASSWORD
   docker compose up -d
   ```
   (No Docker? `apt install clickhouse-server clickhouse-client` from ClickHouse's
   official repo, then copy `config.d/` and `users.d/` into `/etc/clickhouse-server/`.)
2. **Point the app at it** — in `server/.env` add `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`
   (same as step 1), keep `DATA_BACKEND=mysql` for now. `cd server && npm install`.
3. **Create tables:** `npm run ch:init`
4. **Copy history**
   ```bash
   npm run ch:migrate -- --from 2023-12 --to 2026-12     # what's in MySQL
   npm run ch:import-archive -- --from-drive             # what's only on Google Drive
   npm run ch:candles -- --from 2023-12-01 --to 2026-12-31
   ```
   The migration only reads MySQL. Run it outside market hours; it resumes if stopped.
5. **Keep it current:** set `CLICKHOUSE_SYNC_ENABLED=true` in `server/.env`, then
   `pm2 start ecosystem.config.js --only bazaar-sync-clickhouse-sync`.
6. **Check, then switch**
   ```bash
   npm run ch:verify -- --symbol NIFTY --from 2026-09-01 --to 2026-10-31
   ```
   When it prints "all checks passed", set `DATA_BACKEND=clickhouse` and
   `pm2 restart bazaar-sync-api`. `/health` → `historyStore` shows which backend served
   queries and whether any fell back to MySQL. To undo: set `DATA_BACKEND=mysql` and restart.
7. **Optional backup** to Cloudflare R2 / any S3 bucket: fill `BACKUP_S3_*` in
   `deploy/clickhouse/.env` and add `backup.sh` to cron. (The S3 key appears in
   ClickHouse's local query log, which keeps 7 days.)

## Rules for switching more call sites

`historyStore.query` only sends a statement to ClickHouse when it is a plain `SELECT`
over ClickHouse tables with no MySQL-only functions (`DATE_FORMAT`, `IFNULL`,
`GROUP_CONCAT`, …); anything else silently stays on MySQL. Differences to watch:

- Numbers come back as numbers (mysql2 returns DECIMAL as strings) — code should
  already `Number()` them; check any `+` that could have been string concatenation.
- `trade_time` is a `'HH:MM:SS'` string in both. Dates are `'YYYY-MM-DD'` strings in both.
- No `ON DUPLICATE KEY UPDATE` — inserts are deduplicated by ReplacingMergeTree; reads use `final=1`.
- `GROUP BY` must list every non-aggregated column (MySQL's loose mode is not allowed).

## Next (not in this change)

1. Move the other heavy readers to `historyStore`: `simulatorController` (20 queries),
   `optionChainService` (19), `equityController` (12), `routes/tvDatafeed.js` (9, can read
   `candles` directly), `epmService`, `futureHeatmapService`.
2. Only after every reader is switched: trim MySQL to a short recent window (e.g. 30 days)
   so its disk shrinks. Until then do **not** prune MySQL history — those pages still read it.
3. Point the archival pipeline at ClickHouse (`BACKUP` to R2) instead of `csv.gz` on Drive.
