# SIMULATOR_PLAN.md — Simulator page on ClickHouse (NIFTY pilot)

_Written 2026-12-24 on branch `feature/clickhouse`. Nothing here is merged or deployed._

## TL;DR (Hinglish)

- **Goal:** Simulator page (`/simulator`) ka historical data MySQL ki jagah ClickHouse se aaye, taaki replay aur chain scrubbing fast ho. Pehle sirf **NIFTY, last 3 mahine**.
- **Zaroori baat:** abhi tak branch pe sirf `backtestEngine.js` ClickHouse se padhta hai, lekin client me **koi page `/api/backtest` call nahi karta** (Backtest page route me nahi hai). Simulator page `server/controllers/simulatorController.js` use karta hai. Isliye asli pilot = simulatorController ko ClickHouse pe lana.
- **Kaam ka size:** ek helper change (MySQL `USE INDEX` hints hatana), simulatorController me ~14 `pool.query` → `historyStore.query`, pilot script me `futures_history` add karna, aur ek parity script. MySQL fallback already bana hua hai, to ClickHouse down ho to page MySQL pe chalta rahega.
- **Abhi bhi decide karna hai:** ClickHouse kahan chalega — ClickHouse Cloud trial ya Hostinger VPS (neeche "Hosting" dekho). bazaarsync.com Hostinger Business shared hosting pe hai, wahan ClickHouse nahi chal sakta.

---

## 1. Goal and scope

| | Pilot (this plan) | Later |
|---|---|---|
| Page | `/simulator` (NSE options replay) | Option Chain history, Equity, charts (`/api/tv`) |
| Symbols | `NIFTY` only (`CLICKHOUSE_SYMBOLS=NIFTY`) | all |
| Data | last 3 months of `option_chain_history`, `futures_history`, `ohlcv_data` for NIFTY | 3 years |
| Stays on MySQL | users, plans, payments, paper trading, coverage summaries, `live_*` tables, today's live day (`liveDayChain`), `INDIAVIX` spot reads, every non-NIFTY symbol | — |
| Not touched | `/simulator/crypto` (reads Delta Exchange API, not the DB) | — |

Success = for NIFTY on a pilot date, every Simulator endpoint returns the **same JSON** from ClickHouse as from MySQL, and replay is faster.

## 2. What already exists on `feature/clickhouse`

| File | Purpose |
|---|---|
| `server/clickhouse/schema.sql` | Tables `option_chain_history`, `futures_history`, `ohlcv_data`, `candles`, `sync_state` |
| `server/config/clickhouse.js` | Client, `DATA_BACKEND` switch (`isEnabled()`), `select/insert/command/ping` |
| `server/services/clickhouseSql.js` | Rewrites MySQL `?` → ClickHouse typed params; decides if SQL is ClickHouse-safe; `firstSymbolParam()` |
| `server/services/historyStore.js` | `query(sql, params)` → `[rows]` (drop-in for `pool.query`). Routes to ClickHouse only if backend on + SQL safe + symbol in `CLICKHOUSE_SYMBOLS`; on any ClickHouse error retries on MySQL |
| `server/scripts/clickhouse/*.js` | `ch:init`, `ch:migrate`, `ch:import-archive`, `ch:sync`, `ch:candles`, `ch:verify`, `ch:pilot` |
| `server/tests/clickhouseSql.test.js` | 8 tests (`node --test`) |
| `server/clickhouse/README.md` | Full rollout guide |

## 3. ClickHouse tables used by the Simulator

Same names and columns as MySQL (so the SQL doesn't change). From `server/clickhouse/schema.sql`:

```sql
-- option_chain_history: one row per symbol/expiry/strike/minute (CE + PE side by side)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(trade_date)
ORDER BY (symbol, expiry, trade_date, trade_time, strike)
-- + minmax skip index on trade_date (for "all expiries of one day" reads)

-- futures_history
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(trade_date)
ORDER BY (symbol, expiry, trade_date, trade_time)

-- ohlcv_data (spot 1-minute candles)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(trade_date)
ORDER BY (symbol, trade_date, trade_time)
```

Types: `symbol`/`trade_time` = `LowCardinality(String)` (`trade_time` stays `'HH:MM:SS'`, same as mysql2), dates = `Date` (returned as `'YYYY-MM-DD'`), prices/strike = `Float64`, OI/volume = `Nullable(Int64)`, IV/Greeks = `Nullable(Float32)`. Reads run with `final=1` so re-synced duplicates never show.

No schema change is needed for the pilot.

## 4. Getting the data in (from MySQL)

`npm run ch:pilot -- --symbol NIFTY --months 3` already does: ping → `ch:init` → `ch:migrate` (per symbol-month, MySQL read-only, row counts compared) → `ch:candles` → `ch:verify`.

**Change needed:** the Simulator also reads `futures_history`, and the pilot currently copies only `option_chain_history,ohlcv_data`. In `server/scripts/clickhouse/pilot.js` change both `--tables` lists to:

```
option_chain_history,futures_history,ohlcv_data
```

After the pilot copy, `bazaar-sync-clickhouse-sync` (PM2, `ch:sync -- --watch`) keeps ClickHouse current from MySQL every 2 minutes (by MySQL `id`), with a daily re-copy of the last 3 days at 23:45 IST.

## 5. How the Simulator will read from ClickHouse

### 5.1 Strip MySQL index hints (required)

simulatorController uses `USE INDEX (...)` in several queries. ClickHouse can't parse that, so today `historyStore` would send those to ClickHouse and fail (then fall back to MySQL — correct but no speed-up).

In `server/services/clickhouseSql.js`, at the start of `toClickHouseQuery(sql, params)`:

```js
// MySQL-only optimizer hints: USE/FORCE/IGNORE INDEX (...). ClickHouse picks
// its own read path from ORDER BY, so they are simply removed.
sql = sql.replace(/\b(?:USE|FORCE|IGNORE)\s+INDEX\s*(?:FOR\s+(?:JOIN|ORDER\s+BY|GROUP\s+BY)\s*)?\([^)]*\)/gi, " ");
```

Add tests in `server/tests/clickhouseSql.test.js`:
- `... FROM option_chain_history USE INDEX (idx_backtest_range) WHERE symbol = ?` → no `USE INDEX` in output, placeholder still `{p0:String}`.
- `FORCE INDEX (a)` and `IGNORE INDEX (a, b)` removed too.
- `isClickHouseCompatible()` still true for such SQL.

### 5.2 Switch the history reads in `server/controllers/simulatorController.js`

Add at the top:

```js
const historyStore = require("../services/historyStore");
```

Then change `pool.query(` → `historyStore.query(` **only** for these reads (line numbers as of commit `e2f47b2`):

| Line | Function | Table | Notes |
|---|---|---|---|
| ~366 | `getSpotAt` | `ohlcv_data` | has `USE INDEX` (5.1) |
| ~390, ~399 | `getFuturesAt` | `futures_history` | |
| ~438 | `getFuturesList` (exact) | `futures_history` | |
| ~446 | `getFuturesList` (nearest) | `futures_history` | `INNER JOIN (SELECT expiry, MAX(trade_time) … GROUP BY expiry)` — valid ClickHouse; verify in parity test |
| ~588 | `getChainAtTime` expiries | `option_chain_history` | `USE INDEX`; keeps its `.catch(() => [[]])` |
| ~621 | `getChainAtTime` minute list | `option_chain_history` | `USE INDEX` |
| ~629 | `getChainAtTime` chain snapshot | `option_chain_history` | `USE INDEX`; the main chain read |
| ~666 | parity forward rows | `option_chain_history` | `USE INDEX`; `strike BETWEEN ? AND ?` |
| ~810 | first underlying price | `option_chain_history` | `USE INDEX` |
| ~1056 | `replay` minute list | `option_chain_history` | |
| ~1093 | `replay` price rows | `option_chain_history` | **biggest win** — whole day for the legs' strikes, `strike IN (?)` |
| ~1140, ~1148 | `replay` stored spot / wide parity rows | `option_chain_history` | |
| ~1126, ~1291 | `replay` spot / `getCandles` | `ohlcv_data` | |

**Leave on `pool.query`** (they stay on MySQL by design):
- lines ~148–176 `computeDatesPayload` (`*_coverage_summary`, `live_option_ticks`, `live_index_ticks`)
- `getVixAt` (~481, ~487) and ~834 (`symbol = 'INDIAVIX'` is a literal, so the pilot allowlist can't match it; switch later with everything else)
- anything reading `live_*` tables, MCX, holidays, lot sizes

`historyStore` already sends non-ClickHouse tables to MySQL, so a wrong swap is safe, but keeping the list explicit makes review easy.

### 5.3 Number types

mysql2 returns `DECIMAL` as **strings**; ClickHouse returns **numbers**. Before switching, grep each swapped function for places that rely on strings:
- `+` that could concatenate (e.g. `row.ce_ltp + x`) — with numbers it becomes real addition (that's a fix, but check the result).
- `===` comparisons against strings like `"0.00"`, or `.toFixed()` / `.length` on a price.
- Strike map keys: code already uses `Number(r.strike)` in most places; make sure every `Map` keyed by strike uses `Number(...)` on both sides.
Dates (`'YYYY-MM-DD'`) and `trade_time` (`'HH:MM:SS'`) are strings in both, no change.

### 5.4 Response flag (optional, for debugging)

Add `dataSource: historyStore.usesClickHouseFor(symbol) ? "clickhouse" : "mysql"` to the `getChainAtTime` / `replay` JSON. The frontend ignores unknown fields.

## 6. Env vars (names only — values go in `server/.env` / Hostinger Node.js env, never in chat or git)

| Name | Pilot value |
|---|---|
| `DATA_BACKEND` | `clickhouse` (default `mysql` = feature off) |
| `CLICKHOUSE_SYMBOLS` | `NIFTY` |
| `CLICKHOUSE_URL` | Cloud: `https://<id>.<region>.clickhouse.cloud:8443` · VPS: its address |
| `CLICKHOUSE_USER` | |
| `CLICKHOUSE_PASSWORD` | |
| `CLICKHOUSE_DB` | `bazaar_sync` |
| `CLICKHOUSE_SYNC_ENABLED` | `true` on the box running the sync app |
| `CLICKHOUSE_SYNC_INTERVAL_SEC` | `120` |
| `CLICKHOUSE_QUERY_FINAL` | `1` |
| `CLICKHOUSE_REQUEST_TIMEOUT_MS` | `120000` |

Rollback = set `DATA_BACKEND=mysql`, restart the API.

## 7. Hosting — still open

bazaarsync.com, api.bazaarsync.com and admin.bazaarsync.com are Node.js sites on **Hostinger Business web hosting** (checked 2026-12-23; the account has no VPS). That plan can't run a ClickHouse server.

1. **ClickHouse Cloud** — nothing to install. As of Dec 2026 clickhouse.com lists a 30-day trial with $300 credits, no card, and an AWS Mumbai (ap-south-1) region. After the trial, usage-based billing. Check that the Hostinger Node app can make outbound HTTPS calls to port 8443 (not verified yet).
2. **Hostinger VPS** — `deploy/clickhouse/docker-compose.yml` is ready; cheaper for 3 years of data, but has to be bought, and the Node app (on Business hosting) must reach it securely (TLS + IP allowlist or a tunnel, never an open 8123).

The copy scripts must run where **both** MySQL and ClickHouse are reachable (e.g. SSH on the hosting account, or any machine with remote MySQL access).

## 8. Implementation order

1. **Pick hosting** (section 7), create the ClickHouse service, put credentials in `server/.env` on the box that will run the scripts. Keep `DATA_BACKEND=mysql`.
2. `cd server && npm install` (adds `@clickhouse/client`).
3. Code (on `feature/clickhouse`):
   1. Index-hint stripping + tests (5.1). Run `node --test tests/clickhouseSql.test.js`.
   2. `pilot.js`: add `futures_history` (section 4).
   3. simulatorController swaps (5.2) + number-type audit (5.3).
   4. Parity script (section 9).
4. `npm run ch:pilot -- --symbol NIFTY --months 3` — must end with "all checks passed".
5. `npm run ch:verify-simulator -- --symbol NIFTY --date <a pilot date>` (section 9) — must report identical JSON.
6. Turn on for NIFTY only: `DATA_BACKEND=clickhouse`, `CLICKHOUSE_SYMBOLS=NIFTY`, restart API. Start `bazaar-sync-clickhouse-sync` with `CLICKHOUSE_SYNC_ENABLED=true`.
7. Watch `/health` → `historyStore` for a few days: `clickhouseQueries` should grow, `fallbacks` should stay 0 (if not, `lastError` says why).
8. Then widen: more symbols in `CLICKHOUSE_SYMBOLS` → empty (all) → move Option Chain / Equity / `/api/tv` the same way → only after that, trim old history from MySQL.

**Merging:** `main` auto-deploys to bazaarsync.com. Merge only after step 5 passes, and with `DATA_BACKEND=mysql` still set on the live app, so the merge itself changes nothing; then flip the env var as step 6.

## 9. Tests

1. **Unit** (`server/tests/clickhouseSql.test.js`, `node --test`): placeholder typing, `LIMIT/OFFSET`, quoted `?`, compatibility check, `firstSymbolParam`, **new:** index-hint stripping.
2. **Data parity** — `npm run ch:verify -- --symbol NIFTY --from <3 months ago> --to <today> --tables option_chain_history,futures_history,ohlcv_data`: row counts per table/month equal.
3. **Endpoint parity (new script `server/scripts/clickhouse/verifySimulator.js`, npm `ch:verify-simulator`)**: for a given symbol + date, call the controller handlers directly with fake `req`/`res` objects, once with `DATA_BACKEND=mysql` and once with `DATA_BACKEND=clickhouse` + `CLICKHOUSE_SYMBOLS=<symbol>`, and deep-compare the JSON:
   - `getChainAtTime` for each expiry of the day at ~5 times (09:20, 10:30, 12:00, 14:00, 15:25)
   - `getFuturesList` at the same times
   - `getCandles` for the day
   - `replay` for a short straddle (ATM CE+PE sell) from 09:20
   Compare numbers with a tolerance of 0.01 (Float vs DECIMAL), print the first differing path, and report timings for both backends. Also fail if `historyStore.getStatus().fallbacks > 0`.
4. **Manual**: open `/simulator`, NIFTY, a pilot date: chain loads, scrubber moves, replay P&L matches what MySQL showed. Then BANKNIFTY (must still work — it stays on MySQL).
5. **Fallback drill**: stop/point ClickHouse to a wrong URL → Simulator still works (from MySQL), `/health` shows fallbacks.

## 10. Risks / gotchas

- `ReplacingMergeTree` + `final=1`: correct, slightly slower than no FINAL; keep `CLICKHOUSE_QUERY_FINAL=1`.
- Archived (`csv.gz`) option-chain files stored 0 as empty → those rows come back `NULL` not `0` if imported with `ch:import-archive`. The pilot copies from MySQL, so it's not affected.
- Time-of-day strings must stay zero-padded `'HH:MM:SS'` for comparisons; `toClickHouseRow()` keeps them as-is from MySQL.
- `CLAUDE.md` hard rule is updated: backtests/simulator read stored history (MySQL or ClickHouse), never a live broker API.
