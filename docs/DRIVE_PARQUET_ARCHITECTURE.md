# Bazaar Sync — Google Drive → Local Parquet → DuckDB Data Layer (2026)

_Implemented on `2026-12-25` with `DATA_BACKEND=mysql` as the production default so deployments remain zero-risk until explicitly enabled._

## 1. Goal & Hard Requirements

Serve historical market data (`option_chain_history`, `futures_history`, `ohlcv_data`) from **local ZSTD-compressed Parquet partitions queried via DuckDB**, with **Google Drive as cold source of truth** and **automatic MySQL fallback** on every read.

- **No visible delay for users:** Hot set (all 7 indices, 2026) is preloaded locally by a separate PM2 worker; API requests never block on Drive downloads.
- **Production safety:** `DATA_BACKEND=mysql` by default. Any DuckDB error, corrupt checksum, missing native binary (e.g., older glibc on shared hosting), or cold miss transparently falls back to MySQL.
- **Disk budget (50 GB total server disk):** Hard Parquet cap `35 GB`, free-space floor `8 GB`, temp cap `5 GB`. LRU eviction removes **only cold** partitions — **hot partitions are never evicted**.

## 2. Verified Codebase Facts

- **Drive archive SHA256 format** (`server/services/googleDriveService.js` lines 515 & 645):
  `BazaarSync Cloud Archive - SHA256: <64-hex-sha256>`
- **DuckDB dependency** (`server/package.json`): `duckdb ^1.4.4` (already installed). `server/services/duckdbService.js` already guards `require("duckdb")` inside `try/catch` for shared-hosting glibc compatibility.
- **MySQL tables:** `option_chain_history`, `futures_history`, `ohlcv_data`, `live_*` tick tables, `*_coverage_summary`.
- **`simulatorController.js`:** `23` total `pool.query` calls — `15` historical reads routed to `historyStore.query()`, `8` live/coverage/`INDIAVIX` reads intentionally left on `pool.query()`.
- **Note on `feature/clickhouse`:** Remote branch was not fetched locally; `historyStore` implements the exact drop-in `query(sql, params)` + `USE INDEX` stripping + allowlist + fallback contract directly with DuckDB.

## 3. Target Architecture

```mermaid
flowchart TD
  subgraph Drive["Google Drive (source of truth)"]
    A1["SYMBOL_2026_option_chain.csv.gz"]
    A2["SYMBOL_2026_ohlcv.csv.gz"]
    A3["SYMBOL_2026_futures.csv.gz"]
  end

  subgraph Worker["Ingest worker (PM2: bazaar-sync-parquet-ingest)"]
    W1["List Drive folder / read fetch-queue.json"] --> W2{"SHA256 changed or missing locally?"}
    W2 -- no --> W9["skip"]
    W2 -- yes --> W3["Download to export-tmp/parquet-tmp with backoff"]
    W3 --> W4["Verify SHA256 against Drive description"]
    W4 -- bad --> W8["log + recordDriveError, keep old version"]
    W4 -- ok --> W5["DuckDB: CSV.gz -> ZSTD Parquet, sorted"]
    W5 --> W6["fsync + atomic rename into server/data/parquet/..."]
    W6 --> W7["Update catalog.json atomically"]
  end

  subgraph Server["API server (Express)"]
    R["Request: symbol, date, expiry, time"] --> H["historyStore.query"]
    H --> L{"Today / live day or non-compatible SQL?"}
    L -- yes --> MY["MySQL directly"]
    L -- no --> C{"Partition ready in catalog.json?"}
    C -- yes --> D["DuckDB query on exact partition path(s)"]
    C -- no, cold --> Q["Enqueue async fetch-queue.json"] --> F["MySQL fallback"]
    D -- error --> F2["MySQL fallback + log"]
    RAM["Bounded in-memory LRU cache (128 MB default)"] --- D
  end

  Drive --> Worker
  Worker --> Disk["Local disk server/data/parquet (cap 35 GB, LRU cold)"]
  Disk --> D
```

## 4. Partition Layout

```
server/data/parquet/
  catalog.json
  fetch-queue.json
  option_chain/symbol=NIFTY/year=2026/expiry=2026-01-06.parquet
  futures/symbol=NIFTY/year=2026/month=01.parquet
  ohlcv_1m/symbol=NIFTY/year=2026.parquet
```

- Sorted by `(trade_date, trade_time, strike)` for option chains (row group size `100,000`, `ZSTD` compression).
- No per-day or per-strike files (avoids Drive quota & DuckDB tiny-file overhead).
- `catalog.json` stores `status`, `sha256`, `sizeBytes`, `rowCount`, `minDate`, `maxDate`, `sourceDriveSha256`, `tier: "hot"|"cold"`, `lastAccessAt`.

## 5. Measured 2026 Google Drive Sizing Report

Measured live via `npm run parquet:sizing` (`server/scripts/parquet/sizing.js 2026`) on `2026-12-25T03:25:39Z` (read-only Drive scan):

| Dataset | Files | Hot Symbols (7 indices) | Cold Symbols (~220 F&O) | Hot `.csv.gz` | Cold `.csv.gz` |
|---|---:|---:|---:|---:|---:|
| `option_chain` | 255 | 7 | 222 | `1,743.7 MB` | `10,051.7 MB` |
| `futures` | 226 | 7 | 219 | `5.5 MB` | `380.7 MB` |
| `ohlcv_1m` | 223 | 7 | 216 | `8.5 MB` | `156.9 MB` |
| **Total 2026 (`.csv.gz`)** | **704** | **7** | **216–222** | **`1.72 GB`** | **`10.34 GB`** |

**Total 2026 `.csv.gz`: `12.06 GB`**

Projected **ZSTD-sorted Parquet** size (`0.55× – 0.85×` of `.csv.gz` for numeric time-series):
- **Hot set (7 indices × 2026):** `0.94 – 1.46 GB`
- **Cold set (~222 stocks × 2026):** `5.69 – 8.79 GB`
- **Full 2026 universe:** **`6.63 – 10.25 GB`** — **comfortably fits inside the `35 GB` Parquet cap** (`fits35GbCap: true`).

## 6. Implemented Modules & Scripts

| Component | Path |
|---|---|
| SQL Adapter | `server/services/parquetSqlAdapter.js` |
| Catalog & LRU Eviction | `server/services/parquetCatalog.js` |
| Drop-in Store & RAM LRU | `server/services/historyStore.js` |
| PM2 Ingest Worker | `server/workers/parquetIngest.js` + `ecosystem.config.cjs` |
| Health Endpoint | `GET /health/data` (`server/server.js`) |
| Simulator Integration | `server/controllers/simulatorController.js` (15 historical reads) |
| Sizing / Ingest / Parity / Evict | `server/scripts/parquet/{sizing,ingestHot,ingestSymbol,parity,evict}.js` |
| Unit Tests | `server/tests/parquetLayer.test.js` (8/8 passing) |

### NPM Scripts (`server/`)
- `npm run parquet:sizing` — Measure live Drive 2026 storage breakdown.
- `npm run parquet:ingest:hot` — Preload all 7 indices (2026).
- `npm run parquet:ingest:symbol -- NIFTY 2026` — Ingest a single symbol.
- `npm run parquet:parity -- --symbol=NIFTY --date=2026-06-11` — Compare MySQL vs DuckDB JSON output.
- `npm run parquet:evict -- --dry-run` — Preview LRU cold eviction.

## 7. Env Vars & Safe Rollout

| Var | Default | Purpose |
|---|---|---|
| `DATA_BACKEND` | `mysql` | Flip to `duckdb` only after parity passes |
| `PARQUET_SYMBOLS` | *(empty)* | Pilot allowlist, e.g. `NIFTY` |
| `PARQUET_ROOT` | `server/data/parquet` | Local Parquet store root |
| `PARQUET_MAX_BYTES` | `35 GB` | Hard Parquet cap |
| `PARQUET_MIN_FREE_BYTES` | `8 GB` | Minimum free disk before evicting/stopping |
| `PARQUET_MEM_CACHE_MB` | `128` | Bounded RAM LRU cache for repeated queries |
| `DUCKDB_THREADS` | half CPUs (max 4) | DuckDB worker threads |
| `DUCKDB_MEMORY_LIMIT_MB` | 25% RAM | DuckDB memory cap |

**Rollout checklist:**
1. Confirm `duckdbAvailable: true` on the target host via `GET /health/data` (shared hosting glibc may keep DuckDB disabled automatically).
2. Run `npm run parquet:ingest:hot`.
3. Run `npm run parquet:parity -- --symbol=NIFTY --date=<pilot-date>` and verify `PASS`.
4. Set `DATA_BACKEND=duckdb` and `PARQUET_SYMBOLS=NIFTY`, restart API, start PM2 worker `bazaar-sync-parquet-ingest`.
5. Monitor `GET /health/data` (`fallbacks` should stay `0`, `p95` < 50 ms on cached partitions).
6. Rollback at any time: set `DATA_BACKEND=mysql` and restart API.

## 8. Limitations / Not Yet Tested Live
- Full `ingest:hot` conversion & live DuckDB↔MySQL parity test have not been executed against production MySQL rows (local `option_chain_history` is intentionally pruned after Drive archive).
- Hostinger Business shared-hosting glibc compatibility with native `duckdb` must be verified via `GET /health/data` after deploy (`duckdbAvailable` gracefully degrades to MySQL if unavailable).
- Optional Drive-side partitioned Parquet + `manifest.json` upload is designed cleanly via `catalog.json` schema and can be added to `archivalPipelineService.js` in a follow-up.
- Other readers (`optionChainService`, `equityController`, `tvDatafeed`, `backtestEngine`) are not switched yet — start with `simulatorController` pilot first.

## 9. Hostinger Business Shared-Hosting Solution (`hyparquet`, Zero `glibc`)

Live check on `https://api.bazaarsync.com/health/data` (`2026-12-25`) confirmed:
- **`duckdbAvailable: false`** on Hostinger Business shared hosting (older host `glibc` cannot load native `duckdb` binary).
- Our `try/catch` guard kept production 100% healthy on `backend: "mysql"` with zero crashes.

### Solution Implemented: `server/services/hyparquetDriveReader.js`
Pure-JavaScript Parquet reader (`hyparquet` + `hyparquet-compressors`, **zero native binaries, zero `glibc`**, supports `ZSTD`/`SNAPPY`/`GZIP`/`BROTLI`/`LZ4`) reading **directly from Google Drive API v3 via HTTP `Range` (`206 Partial Content`)**:

- **Scope:** 2026 **7 indices only** (`HOT_INDICES` — `1.72 GB` `.csv.gz` total, `OHLCV` charts = `8.5 MB`, `Futures` = `5.5 MB`). Stocks excluded by default (`HYPARQUET_ALLOW_STOCKS=false`).
- **Performance:** Footer/schema cached in RAM (`cachedAsyncBuffer`), concurrent identical Range slices coalesced, 128 MB bounded RAM LRU cache for normalized query results, `8s` hard timeout.
- **Safety:** Lazy ESM `import()` inside `try/catch`, dynamic OAuth token via `googleDriveService`, strict simple-SQL allowlist (complex `JOIN`/`GROUP BY`/`BETWEEN`/`IN`/inequality queries fall back cleanly to MySQL so unfiltered rows can never leak), and automatic MySQL fallback on `401`/`403`/`429`/timeout/corrupt footer.
- **Pro-Trader Edge Cases Verified (`server/tests/hyparquetEdgeCases.test.js`, 6/6 passing):**
  1. `BigInt` → `Number` conversion (`ce_oi`, `pe_oi`, `volume`).
  2. `NULL` vs `0` preserved (illiquid strikes never distort IV/Greeks).
  3. UTC `Date` → `'YYYY-MM-DD'` (no `-1 day` timezone shift).
  4. `trade_time` normalized to zero-padded `'HH:MM:SS'`.
  5. Post-normalization filtering so Parquet `Date` objects never mismatch string dates.
  6. Today's live trading day (`todayIst()`) always bypasses Drive/Parquet → MySQL live tables only.
  7. Production default stays **`DATA_BACKEND=mysql`**; flip to **`DATA_BACKEND=hyparquet`** only after uploading `drive-manifest.json` + partitioned 2026 index Parquet files to Drive.

