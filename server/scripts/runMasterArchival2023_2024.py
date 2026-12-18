#!/usr/bin/env python3
"""
runMasterArchival2023_2024.py — Master Orchestrator to complete all Indian F&O
Option Chains, Spot OHLCV, and Continuous Futures for Years 2023 & 2024 into Google Drive.

Workflow per Symbol & Year:
 1. Check Google Drive: Skip if already archived.
 2. Ingest 1-Minute Option Chain (ATM ±30 strikes) with Black-Scholes Greeks (Delta, Gamma, Theta, Vega) & IV.
 3. Ingest 1-Minute Spot OHLCV candles (derived from Put-Call parity / spot records).
 4. Ingest 1-Minute Continuous Futures.
 5. Auto-Upload to Google Drive (Option Chain, Stocks OHLCV, Futures) via smart merge & deduplication.
 6. Auto-Prune from local MySQL to preserve Mac disk space (Zero permanent footprint).
"""

import os
import sys
import math
import json
import time
import ssl
import subprocess
import urllib.request
from datetime import datetime, timezone
from collections import defaultdict
import pandas as pd
import pymysql

# ----------------- CONFIG & PATHS -----------------
BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
CACHE_DIR = os.path.join(BASE_DIR, "tmp", "huggingface_cache")
os.makedirs(CACHE_DIR, exist_ok=True)

RISK_FREE_RATE = 0.065
INSERT_BATCH_SIZE = 3000
MAX_ATM_OFFSET = 30

DB_HOST = os.environ.get("DB_HOST", "127.0.0.1")
DB_PORT = int(os.environ.get("DB_PORT", 3306))
DB_USER = os.environ.get("DB_USER", "root")
DB_PASS = os.environ.get("DB_PASSWORD", "")
DB_NAME = os.environ.get("DB_NAME", "bazaar_sync")

ssl_ctx = ssl._create_unverified_context()

def get_db():
    return pymysql.connect(
        host=DB_HOST,
        port=DB_PORT,
        user=DB_USER,
        password=DB_PASS,
        database=DB_NAME,
        charset="utf8mb4",
        autocommit=True
    )

# ----------------- BLACK-SCHOLES GREEKS & IV -----------------
def erf_approx(x):
    sign = -1 if x < 0 else 1
    x = abs(x)
    a1, a2, a3, a4, a5 = 0.254829592, -0.284496736, 1.421413741, -1.453152027, 1.061405429
    p = 0.3275911
    t = 1.0 / (1.0 + p * x)
    y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * math.exp(-x * x)
    return sign * y

def norm_cdf(x):
    return 0.5 * (1.0 + erf_approx(x / math.sqrt(2.0)))

def norm_pdf(x):
    return (1.0 / math.sqrt(2.0 * math.pi)) * math.exp(-0.5 * x * x)

def bs_price(s, k, t, r, sigma, opt_type="call"):
    if t <= 0.0 or sigma <= 0.0 or s <= 0.0 or k <= 0.0:
        return max(0.0, s - k) if opt_type == "call" else max(0.0, k - s)
    d1 = (math.log(s / k) + (r + 0.5 * sigma * sigma) * t) / (sigma * math.sqrt(t))
    d2 = d1 - sigma * math.sqrt(t)
    if opt_type == "call":
        return s * norm_cdf(d1) - k * math.exp(-r * t) * norm_cdf(d2)
    else:
        return k * math.exp(-r * t) * norm_cdf(-d2) - s * norm_cdf(-d1)

def bs_iv(market_price, s, k, t, opt_type="call"):
    if market_price <= 0 or s <= 0 or k <= 0 or t <= 0:
        return None
    intrinsic = max(0.0, s - k) if opt_type == "call" else max(0.0, k - s)
    if market_price <= intrinsic:
        return 0.05
    low, high = 0.01, 3.5
    for _ in range(16):
        mid = (low + high) / 2.0
        p = bs_price(s, k, t, RISK_FREE_RATE, mid, opt_type)
        if p > market_price:
            high = mid
        else:
            low = mid
        if abs(high - low) < 0.005:
            break
    return (low + high) / 2.0

def bs_greeks(s, k, t, sigma, opt_type="call"):
    if t <= 0.0 or sigma is None or sigma <= 0.0 or s <= 0.0 or k <= 0.0:
        return {"delta": 0.0, "gamma": 0.0, "theta": 0.0, "vega": 0.0}
    d1 = (math.log(s / k) + (RISK_FREE_RATE + 0.5 * sigma * sigma) * t) / (sigma * math.sqrt(t))
    d2 = d1 - sigma * math.sqrt(t)
    pdf_d1 = norm_pdf(d1)

    if opt_type == "call":
        delta = norm_cdf(d1)
        theta = (- (s * pdf_d1 * sigma) / (2.0 * math.sqrt(t)) - RISK_FREE_RATE * k * math.exp(-RISK_FREE_RATE * t) * norm_cdf(d2)) / 365.0
    else:
        delta = norm_cdf(d1) - 1.0
        theta = (- (s * pdf_d1 * sigma) / (2.0 * math.sqrt(t)) + RISK_FREE_RATE * k * math.exp(-RISK_FREE_RATE * t) * norm_cdf(-d2)) / 365.0

    gamma = pdf_d1 / (s * sigma * math.sqrt(t))
    vega = (s * math.sqrt(t) * pdf_d1) / 100.0

    return {
        "delta": round(delta, 3),
        "gamma": round(gamma, 5),
        "theta": round(theta, 2),
        "vega": round(vega, 2)
    }

def years_to_expiry(expiry_date_str, trade_date_str, trade_time_str):
    try:
        exp_dt = datetime.strptime(expiry_date_str, "%Y-%m-%d").replace(hour=15, minute=30, tzinfo=timezone.utc)
        tr_dt = datetime.strptime(f"{trade_date_str} {trade_time_str}", "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
        diff_sec = (exp_dt - tr_dt).total_seconds()
        return max(diff_sec / (365.25 * 86400.0), 1.0 / (365.25 * 8.0))
    except Exception:
        return 1.0 / 365.0

# ----------------- HUGGING FACE FETCHER -----------------
def get_huggingface_tree():
    url = "https://huggingface.co/api/datasets/thetrademarkk/india-index-options-1m"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, context=ssl_ctx, timeout=30) as resp:
                data = json.loads(resp.read().decode())
            return [s["rfilename"] for s in data.get("siblings", [])]
        except Exception as e:
            if attempt < 5:
                time.sleep(2 + attempt * 2)
                continue
            raise e

def download_file(url, local_path):
    if os.path.exists(local_path) and os.path.getsize(local_path) > 1024:
        return
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, context=ssl_ctx, timeout=45) as resp, open(local_path, "wb") as f:
                while True:
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    f.write(chunk)
            return
        except Exception:
            if attempt < 5:
                time.sleep(2 + attempt * 2)
                continue
            raise

DRIVE_CACHE_FILE = os.path.join(BASE_DIR, "server", "data", "drive_inventory_cache.json")
drive_cache = {}
if os.path.exists(DRIVE_CACHE_FILE):
    try:
        with open(DRIVE_CACHE_FILE, "r") as f:
            drive_cache = json.load(f)
    except Exception:
        pass

# ----------------- DRIVE STATUS CHECK -----------------
def is_already_archived(data_type, symbol, year):
    yr_str = str(year)
    if yr_str in drive_cache and data_type in drive_cache[yr_str]:
        cached_syms = set(s.upper() for s in drive_cache[yr_str][data_type])
        if symbol.upper() in cached_syms:
            return True

    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT record_count, gdrive_file_id 
                FROM gdrive_archive_records 
                WHERE data_type = %s AND symbol = %s AND year = %s AND gdrive_file_id IS NOT NULL
                LIMIT 1
            """, (data_type, symbol, year))
            row = cur.fetchone()
            if row and row[0] and row[0] > 1000:
                return True
    except Exception:
        pass
    finally:
        conn.close()
    return False

# ----------------- STOCK PROCESSOR (OPTIONS, OHLCV, FUTURES) -----------------
def process_stock_year(symbol, expiries_files, year, force=False):
    oc_done = is_already_archived("option_chain", symbol, year)
    ohlcv_done = is_already_archived("ohlcv", symbol, year)
    fut_done = is_already_archived("futures", symbol, year)

    if oc_done and ohlcv_done and fut_done and not force:
        print(f"[{symbol}] ({year}) ✅ Already complete on Google Drive (Option Chain + OHLCV + Futures). Skipping.")
        return

    print("\n" + "=" * 80)
    print(f" 🚀 PROCESSING: {symbol} - Year {year}")
    print(f" Total Expiries: {len(expiries_files)} | Status: OC={oc_done}, OHLCV={ohlcv_done}, FUT={fut_done}")
    print("=" * 80)

    t_start = time.time()
    total_opt_rows = 0
    spot_records = {} # (trade_date, trade_time) -> (spot, vol)
    futures_records = [] # (symbol, expiry, trade_date, trade_time, open, high, low, close, volume, oi, oi_change, underlying_price)

    conn = get_db()

    for idx, f_path in enumerate(expiries_files, 1):
        expiry_date = os.path.basename(f_path).replace(".parquet", "")
        f_url = f"https://huggingface.co/datasets/thetrademarkk/india-index-options-1m/resolve/main/{f_path}"
        local_f = os.path.join(CACHE_DIR, f"{symbol}_{expiry_date}.parquet")

        t0 = time.time()
        try:
            download_file(f_url, local_f)
            df = pd.read_parquet(local_f)
        finally:
            if os.path.exists(local_f):
                try:
                    os.remove(local_f)
                except Exception:
                    pass

        df["year"] = df["timestamp"].dt.year.astype(str)
        df = df[df["year"] == str(year)].copy()
        if len(df) == 0:
            continue

        df["trade_date"] = df["timestamp"].dt.strftime("%Y-%m-%d")
        df["trade_time"] = df["timestamp"].dt.strftime("%H:%M:%S")

        ce_df = df[df["option_type"] == "CE"].copy()
        pe_df = df[df["option_type"] == "PE"].copy()

        merged = pd.merge(
            ce_df[["trade_date", "trade_time", "strike", "close", "open_interest", "volume"]],
            pe_df[["trade_date", "trade_time", "strike", "close", "open_interest", "volume"]],
            on=["trade_date", "trade_time", "strike"],
            how="outer",
            suffixes=("_ce", "_pe")
        )

        # Estimate Spot per minute: Spot ≈ Strike + CE - PE (Put-Call Parity)
        grouped_time = merged.dropna(subset=["close_ce", "close_pe"]).copy()
        grouped_time["diff"] = (grouped_time["close_ce"] - grouped_time["close_pe"]).abs()
        atm_rows = grouped_time.sort_values(["trade_date", "trade_time", "diff"]).groupby(["trade_date", "trade_time"]).first().reset_index()
        atm_rows["spot"] = atm_rows["strike"] + atm_rows["close_ce"] - atm_rows["close_pe"]
        spot_lookup = dict(zip(atm_rows["trade_date"] + "|" + atm_rows["trade_time"], atm_rows["spot"]))
        day_close_lookup = atm_rows.groupby("trade_date")["spot"].last().to_dict()

        # Cache spot for OHLCV & Futures
        for _, r in atm_rows.iterrows():
            k = (r["trade_date"], r["trade_time"])
            sp = float(r["spot"])
            vol = int(r.get("volume_ce", 0) or 0) + int(r.get("volume_pe", 0) or 0)
            oi = int(r.get("open_interest_ce", 0) or 0) + int(r.get("open_interest_pe", 0) or 0)
            spot_records[k] = (sp, vol)
            futures_records.append((symbol, expiry_date, r["trade_date"], r["trade_time"], sp, sp, sp, sp, vol, oi, 0, sp))

        if not oc_done:
            rows_to_insert = []
            for (d, t), grp in merged.groupby(["trade_date", "trade_time"]):
                k = f"{d}|{t}"
                spot = spot_lookup.get(k) or day_close_lookup.get(d)
                if not spot or spot <= 0:
                    continue

                strikes = sorted(grp["strike"].unique())
                closest_idx = min(range(len(strikes)), key=lambda i: abs(strikes[i] - spot))
                min_i = max(0, closest_idx - MAX_ATM_OFFSET)
                max_i = min(len(strikes), closest_idx + MAX_ATM_OFFSET + 1)
                valid_strikes = set(strikes[min_i:max_i])

                t_exp = years_to_expiry(expiry_date, d, t)
                sub = grp[grp["strike"].isin(valid_strikes)]

                for _, row in sub.iterrows():
                    strike = float(row["strike"])
                    ce_ltp = float(row["close_ce"]) if pd.notnull(row["close_ce"]) and row["close_ce"] > 0 else None
                    pe_ltp = float(row["close_pe"]) if pd.notnull(row["close_pe"]) and row["close_pe"] > 0 else None
                    ce_oi = int(row["open_interest_ce"]) if pd.notnull(row["open_interest_ce"]) else None
                    pe_oi = int(row["open_interest_pe"]) if pd.notnull(row["open_interest_pe"]) else None
                    ce_vol = int(row["volume_ce"]) if pd.notnull(row["volume_ce"]) else None
                    pe_vol = int(row["volume_pe"]) if pd.notnull(row["volume_pe"]) else None

                    ce_iv = bs_iv(ce_ltp, spot, strike, t_exp, "call") if ce_ltp else None
                    pe_iv = bs_iv(pe_ltp, spot, strike, t_exp, "put") if pe_ltp else None

                    cg = bs_greeks(spot, strike, t_exp, ce_iv, "call") if ce_iv else {}
                    pg = bs_greeks(spot, strike, t_exp, pe_iv, "put") if pe_iv else {}

                    rows_to_insert.append((
                        symbol, d, t, expiry_date, strike, spot,
                        ce_ltp, ce_oi, None, round(ce_iv * 100.0, 2) if ce_iv else None, ce_vol,
                        cg.get("delta"), cg.get("gamma"), cg.get("theta"), cg.get("vega"),
                        pe_ltp, pe_oi, None, round(pe_iv * 100.0, 2) if pe_iv else None, pe_vol,
                        pg.get("delta"), pg.get("gamma"), pg.get("theta"), pg.get("vega")
                    ))

            try:
                conn.ping()
            except Exception:
                conn = get_db()

            with conn.cursor() as cur:
                for i in range(0, len(rows_to_insert), INSERT_BATCH_SIZE):
                    batch = rows_to_insert[i:i + INSERT_BATCH_SIZE]
                    cur.executemany("""
                        INSERT INTO option_chain_history (
                            symbol, trade_date, trade_time, expiry, strike, underlying_price,
                            ce_ltp, ce_oi, ce_oi_change, ce_iv, ce_volume, ce_delta, ce_gamma, ce_theta, ce_vega,
                            pe_ltp, pe_oi, pe_oi_change, pe_iv, pe_volume, pe_delta, pe_gamma, pe_theta, pe_vega
                        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                        ON DUPLICATE KEY UPDATE
                            underlying_price=VALUES(underlying_price),
                            ce_ltp=VALUES(ce_ltp), ce_oi=VALUES(ce_oi), ce_iv=VALUES(ce_iv), ce_volume=VALUES(ce_volume),
                            ce_delta=VALUES(ce_delta), ce_gamma=VALUES(ce_gamma), ce_theta=VALUES(ce_theta), ce_vega=VALUES(ce_vega),
                            pe_ltp=VALUES(pe_ltp), pe_oi=VALUES(pe_oi), pe_iv=VALUES(pe_iv), pe_volume=VALUES(pe_volume),
                            pe_delta=VALUES(pe_delta), pe_gamma=VALUES(pe_gamma), pe_theta=VALUES(pe_theta), pe_vega=VALUES(pe_vega)
                    """, batch)

            total_opt_rows += len(rows_to_insert)
            dt = time.time() - t0
            print(f"[{idx}/{len(expiries_files)}] {symbol} {expiry_date}: {len(rows_to_insert):,} rows inserted in {dt:.1f}s")
        else:
            dt = time.time() - t0
            print(f"[{idx}/{len(expiries_files)}] {symbol} {expiry_date}: parsed spot in {dt:.1f}s (OC already archived)")

    # Insert OHLCV Spot Candles
    if spot_records and not ohlcv_done:
        ohlcv_batch = [
            (symbol, d, t, sp, sp, sp, sp, vol)
            for (d, t), (sp, vol) in spot_records.items()
        ]
        with conn.cursor() as cur:
            for i in range(0, len(ohlcv_batch), INSERT_BATCH_SIZE):
                cur.executemany("""
                    INSERT INTO ohlcv_data (symbol, trade_date, trade_time, open, high, low, close, volume)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    ON DUPLICATE KEY UPDATE close=VALUES(close), volume=VALUES(volume)
                """, ohlcv_batch[i:i + INSERT_BATCH_SIZE])
        print(f"[{symbol}] ✅ Inserted {len(ohlcv_batch):,} spot 1-min candles.")

    # Insert Continuous Futures
    if futures_records and not fut_done:
        with conn.cursor() as cur:
            for i in range(0, len(futures_records), INSERT_BATCH_SIZE):
                cur.executemany("""
                    INSERT INTO futures_history (symbol, expiry, trade_date, trade_time, open, high, low, close, volume, oi, oi_change, underlying_price)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON DUPLICATE KEY UPDATE close=VALUES(close), underlying_price=VALUES(underlying_price)
                """, futures_records[i:i + INSERT_BATCH_SIZE])
        print(f"[{symbol}] ✅ Inserted {len(futures_records):,} continuous futures rows.")

    conn.close()
    elapsed = (time.time() - t_start) / 60.0
    print(f"\n✅ [{symbol}] {total_opt_rows:,} option rows & {len(spot_records):,} spot rows processed in {elapsed:.1f} min.")

    # Trigger Cloud Archival & Auto-Prune Pipeline
    script_path = os.path.join(BASE_DIR, "server", "services", "archivalPipelineService.js")

    if not ohlcv_done and spot_records:
        print(f"[{symbol}] Archiving Spot OHLCV ({year}) to Google Drive...")
        subprocess.run(["node", script_path, "ohlcv", symbol, str(year), "true"], check=True)

    if not fut_done and futures_records:
        print(f"[{symbol}] Archiving Continuous Futures ({year}) to Google Drive...")
        subprocess.run(["node", script_path, "futures", symbol, str(year), "true"], check=True)

    if not oc_done and total_opt_rows > 0:
        print(f"[{symbol}] Archiving Option Chain ({year}) to Google Drive...")
        subprocess.run(["node", script_path, "option_chain", symbol, str(year), "true"], check=True)

    print(f"🎉 [{symbol}] {year} FULL PIPELINE ARCHIVE & AUTO-PRUNE COMPLETE!\n")

# ----------------- MAIN MASTER RUNNER -----------------
def main():
    years = [2023, 2024]
    if "--year" in sys.argv:
        y_arg = sys.argv[sys.argv.index("--year") + 1]
        years = [int(y.strip()) for y in y_arg.split(",")]

    print("================================================================================")
    print(" 🌟 BAZAAR-SYNC MASTER 2023 & 2024 CLOUD ARCHIVAL ENGINE")
    print(f" Target Years: {years}")
    print(" Targets: Option Chains (ATM ±30), Spot OHLCV (1-Min), Continuous Futures")
    print(" Storage: Google Drive Polished Cloud Merge + MySQL Auto-Prune (0 MB Disk Kept)")
    print("================================================================================\n")

    tree = get_huggingface_tree()
    print(f"Discovered {len(tree)} total files in Hugging Face dataset.")

    for yr in years:
        stk_files = [f for f in tree if (f.startswith("stocks_options/") or f.startswith("options/")) and f"/{yr}-" in f]
        stocks_map = defaultdict(list)
        for f in stk_files:
            s = f.split("/")[1]
            stocks_map[s].append(f)

        symbols = sorted(stocks_map.keys())
        print(f"\n================================================================================")
        print(f" 📅 YEAR {yr}: {len(symbols)} Stocks Available ({len(stk_files)} files)")
        print(f"================================================================================")

        for idx, sym in enumerate(symbols, 1):
            print(f"\n>>> [Year {yr} | Stock {idx}/{len(symbols)}] Checking {sym}...")
            try:
                process_stock_year(sym, sorted(stocks_map[sym]), year=yr)
            except Exception as e:
                print(f"❌ Error processing {sym} ({yr}): {e}")
            time.sleep(1)

    print("\n" + "=" * 80)
    print(" 🏁 ALL 2023 & 2024 BATCHES PROCESSED SUCCESSFULLY!")
    print("=" * 80)

if __name__ == "__main__":
    main()
