# Bazaar Sync — Off-Server Parquet Build & Local `hyparquet` Data Layer (v2)

_Replaces the earlier PM2/DuckDB & request-time Drive Range designs. Runs at **\$0 new cost** on **Hostinger Business web hosting** (`api.bazaarsync.com`). Production default stays **`DATA_BACKEND=mysql`** until NIFTY parity passes and env vars are flipped._

## 1. Verified Production Facts (`2026-12-25`)

Verified directly against the repository (`main`) and live `GET https://api.bazaarsync.com/health/data`:

| Fact | Verified Value |
|---|---|
| Hosting | Hostinger Business shared hosting (no PM2 daemon) |
| `duckdbAvailable` | **`false`** (older host `glibc` cannot load native DuckDB) |
| `hyparquet.available` | **`true`** (pure JS, zero native binaries) |
| Previous `catalog.rootDir` | `/home/u950539402/domains/api.bazaarsync.com/hbuilds/versions/<uuid>/nodejs/data/parquet` (**lost on every deploy!**) |
| Previous `diskFreeMB` | `2,038,534 MB` (~2 TB shared host `statfs`, **not** the 50 GB account quota) |
| Prod MySQL quota | `u950539402_bazaar_sync` ~`2,970 / 3,072 MB` (`97%`) |
| Drive source archives | `SYMBOL_YEAR_{option_chain|ohlcv|futures}.csv.gz` with `BazaarSync Cloud Archive - SHA256: <hex>` in description |
| Duplicate example | `SENSEX_2024_futures.csv.gz` (handled strictly by manifest SHA256; never by size or order) |

## 2. Target Architecture (Zero Drive Calls in Request Path)

```mermaid
flowchart LR
  subgraph Build["Off-server build (GitHub Actions or Mac, free)"]
    D1["Drive csv.gz (2026)"] --> B1["Verify SHA256 - refuse if missing/ambiguous"]
    B1 --> B2["DuckDB: CSV.gz -> ZSTD Parquet, sorted, row_group=75k"]
    B2 --> B3["Precompute 5m/15m/1h/1d candles + manifest.json"]
    B3 --> D2["Upload to Drive folder parquet-2026/"]
  end
  subgraph Server["Hostinger Business"]
    C1["hPanel Cron 01:30 IST: syncFromDrive.js"] --> C2{"manifest SHA changed?"}
    C2 -- yes --> C3["Download to ~/bazaar-data/tmp -> verify SHA -> fsync -> atomic rename"]
    C2 -- no --> C4["skip"]
    R["API request"] --> H["historyStore.query"]
    H --> P{"Local Parquet ready in catalog.json?"}
    P -- yes --> HP["hyparquet local file + 1.5s timeout + 128 MB RAM LRU"]
    P -- no --> M["MySQL fallback"]
    HP -- error/timeout --> M
    L["Today / live"] --> MY["MySQL live tables only"]
  end
  D2 --> C1
```

### Hard Rules Enforced in Code
1. **No Google Drive or HTTP call ever in the API request path.** `localParquetReader.js` reads local files only; `hyparquetDriveReader.js` is now a deprecation shim that **throws immediately** if `fileId` or `url` is passed.
2. **Persistent storage outside deploy folder:** Set `PARQUET_ROOT=/home/u950539402/bazaar-data/parquet` in Hostinger `.env` (auto-created if missing). `GET /health/data` reports `catalog.insideDeployDir`.
3. **Budget by catalog sum, never `statfs`:** `PARQUET_MAX_BYTES` defaults to **`20 GB`**. Eviction sums `sizeBytes` in `catalog.json` (`quotaMode: "catalog_sum"`) and **never** evicts the 7 indices (`HOT_INDICES`).
4. **Integrity:** Missing/malformed SHA256 archives are **refused**; `--year` is restricted to `PARQUET_ALLOWED_YEARS` (default `2026`); duplicate filenames in one folder are **never** picked by size or order (only exact manifest SHA256 match, with all duplicates logged).
5. **Timeouts & fallback:** Every `local-parquet` query has a `1,500 ms` timeout (`PARQUET_QUERY_TIMEOUT_MS`). Any miss, error, corrupt SHA256, or timeout logs and transparently falls back to MySQL.
6. **Live pipeline untouched:** `todayIst()` reads always go straight to MySQL live tables.

## 3. Partition Layout

```
$PARQUET_ROOT/
  catalog.json
  sync.lock
  option_chain/symbol=NIFTY/year=2026/expiry=2026-01-06.parquet
  futures/symbol=NIFTY/year=2026/month=01.parquet
  ohlcv_1m/symbol=NIFTY/year=2026.parquet
  candles/tf=5m|15m|1h|1d/symbol=NIFTY/year=2026.parquet
```

- Sorted by `(trade_date, trade_time, strike)` for option chains and `(trade_date, trade_time)` for futures/OHLCV.
- `ZSTD` compression, `ROW_GROUP_SIZE = 75,000` (50–100k target).

## 4. Measured Sizing & `hyparquet` Read Benchmark

### 2026 Google Drive Sizing (read-only scan via `npm run parquet:sizing`)
| Dataset | Files | Hot (7 indices `.csv.gz`) | Cold (~220 stocks `.csv.gz`) |
|---|---:|---:|---:|
| `option_chain` | 255 | `1,743.7 MB` | `10,051.7 MB` |
| `futures` | 226 | `5.5 MB` | `380.7 MB` |
| `ohlcv_1m` | 223 | `8.5 MB` | `156.9 MB` |
| **Total `.csv.gz`** | **704** | **`1.72 GB`** | **`10.34 GB`** |

Projected ZSTD Parquet: **`6.63 – 10.25 GB`** total (hot 7 indices ≈ **`0.94 – 1.46 GB`**) — fits well inside the **`20 GB`** catalog cap.

### Pure-JS `hyparquet` Benchmark (Single NIFTY 2026 Expiry Partition)
Measured locally (`node`, `ZSTD`, `ROW_GROUP_SIZE=75,000`, `300,000` synthetic rows = 5 days × 375 mins × 160 strikes, `1.54 MB` on disk):

| Operation | Rows Read | Measured Time |
|---|---:|---:|
| DuckDB build (off-server) | 300,000 | `113.9 ms` |
| `hyparquet` cold full-file read | 300,000 | **`462.1 ms`** |
| `hyparquet` warm single-day slice | 60,000 | **`77.4 ms`** |
| `hyparquet` warm 1-min snapshot slice | 200 | **`18.0 ms`** |

_(Measured on local Mac dev machine; re-measure on Hostinger after first NIFTY sync via `/health/data` `latencyMs.p50` / `p95`.)_

## 5. Urgent Task: MySQL Space Report & Safe Prune

1. **Read-only report (safe to run anytime):**
   ```bash
   cd server
   npm run mysql:space-report -- --quota-mb=3072
   # Pass --json for machine-readable output, --skip-drive for DB-only scan.
   ```
2. **Dry-run prune plan (`--dry-run` is the default!):**
   ```bash
   cd server
   npm run mysql:prune:dry-run -- --keep-days=30 --manifest=/path/to/archive-manifest.json
   ```
   Refuses to delete unless **both** `--execute` and `--confirm-prune` are passed **and** the `(symbol, year)` Drive archive has a unique file (or manifest SHA match), valid 64-hex SHA256, and exact matching row count.

## 6. Off-Server Build (GitHub Actions or Mac)

- **GitHub Actions workflow:** `.github/workflows/build-parquet.yml`
  - Schedule: nightly `18:30 UTC` (`00:00 IST`), before Hostinger's `01:30 IST` sync.
  - Manual trigger: `workflow_dispatch` (`year`, `symbols`, `dry_run`).
  - Required GitHub Secrets: `GDRIVE_SERVICE_ACCOUNT_JSON`, `GDRIVE_ROOT_FOLDER_ID`.
- **Local Mac build:**
  ```bash
  cd server
  npm run parquet:build -- --year=2026 --symbol=NIFTY --dry-run
  npm run parquet:build -- --year=2026 --symbol=NIFTY
  ```

## 7. Hostinger hPanel Cron Setup (Replaces PM2)

1. Confirm your home path in hPanel SSH/File Manager (e.g. `/home/u950539402`).
2. Create persistent directories outside the deploy folder:
   ```bash
   mkdir -p /home/u950539402/bazaar-data/parquet /home/u950539402/bazaar-data/tmp
   ```
3. Add to Hostinger Node.js environment variables (`.env`), keeping `DATA_BACKEND=mysql` until parity passes:
   ```env
   DATA_BACKEND=mysql
   PARQUET_ROOT=/home/u950539402/bazaar-data/parquet
   PARQUET_TMP_DIR=/home/u950539402/bazaar-data/tmp
   PARQUET_MAX_BYTES=21474836480
   PARQUET_ALLOWED_YEARS=2026
   PARQUET_QUERY_TIMEOUT_MS=1500
   PARQUET_MEM_CACHE_MB=128
   PARQUET_SYMBOLS=NIFTY
   ```
4. Add Cron Job in **hPanel → Advanced → Cron Jobs** (Custom, nightly `01:30 IST` = `00:00` or server TZ; confirm TZ in hPanel):
   - Schedule: `30 1 * * *` (adjust for server timezone if UTC → `0 20 * * *`)
   - Command (adjust Node binary path & app path if hPanel differs):
     ```bash
     /usr/bin/node /home/u950539402/domains/api.bazaarsync.com/public_html/server/scripts/parquet/syncFromDrive.js --year=2026 --max-files=40 --max-seconds=240 >> /home/u950539402/bazaar-data/sync.log 2>&1
     ```
   - `sync.lock` prevents overlapping runs; `--max-files` / `--max-seconds` ensure clean completion and automatic resume on the next run.

## 8. Safe Rollout Checklist

1. Build `NIFTY 2026` off-server (`npm run parquet:build -- --year=2026 --symbol=NIFTY`).
2. Run `syncFromDrive.js` on Hostinger and verify `GET /health/data` (`insideDeployDir: false`, `readerAvailable: true`, `totalPartitions > 0`, `lastSyncAt` set).
3. Run parity check across multiple 2026 dates:
   ```bash
   cd server
   npm run parquet:parity -- --symbol=NIFTY --dates=2026-06-11,2026-06-12 --backend=local-parquet
   ```
   Confirm zero JSON diffs (`exit 0`).
4. Flip `DATA_BACKEND=local-parquet` and `PARQUET_SYMBOLS=NIFTY`, monitor `/health/data` (`fallbacks`, `timeouts`, `p50`, `p95`).
5. Expand `PARQUET_SYMBOLS` to the remaining 6 indices, then stocks.
6. **Instant rollback:** set `DATA_BACKEND=mysql` and restart Node.js app.
