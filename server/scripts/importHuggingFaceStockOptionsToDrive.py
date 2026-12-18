#!/usr/bin/env python3
"""
importHuggingFaceStockOptionsToDrive.py — Fetches 2024 Stock Option Chains from Hugging Face,
computes Black-Scholes Greeks (Delta, Gamma, Theta, Vega) & IV via Put-Call Parity spot inference,
syncs coverage summary, stream-merges into Google Drive, and auto-prunes local MySQL to save disk space.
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
import pandas as pd
import pymysql

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
CACHE_DIR = os.path.join(BASE_DIR, "tmp", "huggingface_cache")
os.makedirs(CACHE_DIR, exist_ok=True)

RISK_FREE_RATE = 0.065
INSERT_BATCH_SIZE = 3000
MAX_ATM_OFFSET = 25

DB_HOST = os.environ.get("DB_HOST", "127.0.0.1")
DB_PORT = int(os.environ.get("DB_PORT", 3306))
DB_USER = os.environ.get("DB_USER", "root")
DB_PASS = os.environ.get("DB_PASSWORD", "")
DB_NAME = os.environ.get("DB_NAME", "bazaar_sync")

ssl_ctx = ssl._create_unverified_context()

def get_db():
    return pymysql.connect(
        host=DB_HOST, port=DB_PORT, user=DB_USER, password=DB_PASS,
        database=DB_NAME, charset="utf8mb4", autocommit=True
    )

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
    return math.exp(-0.5 * x * x) / math.sqrt(2.0 * math.pi)

def years_to_expiry(expiry_str, date_str, time_str):
    try:
        ey, em, ed = map(int, expiry_str.split("-"))
        dy, dm, dd = map(int, date_str.split("-"))
        hh, mm, ss = map(int, time_str.split(":"))
        t_exp = datetime(ey, em, ed, 15, 30, 0, tzinfo=timezone.utc)
        t_now = datetime(dy, dm, dd, hh, mm, ss, tzinfo=timezone.utc)
        diff_sec = (t_exp - t_now).total_seconds()
        return max(diff_sec / (365.0 * 24.0 * 3600.0), 1.0 / (365.0 * 24.0 * 4.0))
    except Exception:
        return 1.0 / (365.0 * 24.0 * 4.0)

def bs_price(spot, strike, t, vol, right, r=RISK_FREE_RATE):
    if vol <= 0 or t <= 0:
        return max(0.0, spot - strike if right == "call" else strike - spot)
    sqrt_t = math.sqrt(t)
    d1 = (math.log(spot / strike) + (r + 0.5 * vol * vol) * t) / (vol * sqrt_t)
    d2 = d1 - vol * sqrt_t
    if right == "call":
        return spot * norm_cdf(d1) - strike * math.exp(-r * t) * norm_cdf(d2)
    else:
        return strike * math.exp(-r * t) * norm_cdf(-d2) - spot * norm_cdf(-d1)

def bs_iv(market_price, spot, strike, t, right, r=RISK_FREE_RATE):
    if not market_price or market_price <= 0 or t <= 0 or spot <= 0 or strike <= 0:
        return None
    intrinsic = max(0.0, spot - strike if right == "call" else strike - spot)
    if market_price < intrinsic:
        return None
    low_vol, high_vol = 0.001, 5.0
    for _ in range(35):
        mid_vol = (low_vol + high_vol) * 0.5
        p = bs_price(spot, strike, t, mid_vol, right, r)
        if abs(p - market_price) < 0.05:
            return mid_vol
        if p < market_price:
            low_vol = mid_vol
        else:
            high_vol = mid_vol
    return (low_vol + high_vol) * 0.5

def bs_greeks(spot, strike, t, iv, right, r=RISK_FREE_RATE):
    if not iv or iv <= 0 or t <= 0 or spot <= 0 or strike <= 0:
        return {}
    sqrt_t = math.sqrt(t)
    d1 = (math.log(spot / strike) + (r + 0.5 * iv * iv) * t) / (iv * sqrt_t)
    d2 = d1 - iv * sqrt_t
    nd1 = norm_cdf(d1)
    np_d1 = norm_pdf(d1)
    gamma = np_d1 / (spot * iv * sqrt_t)
    vega = (spot * np_d1 * sqrt_t) / 100.0
    if right == "call":
        delta = nd1
        theta = (-(spot * np_d1 * iv) / (2.0 * sqrt_t) - r * strike * math.exp(-r * t) * norm_cdf(d2)) / 365.0
    else:
        delta = nd1 - 1.0
        theta = (-(spot * np_d1 * iv) / (2.0 * sqrt_t) + r * strike * math.exp(-r * t) * norm_cdf(-d2)) / 365.0
    return {
        "delta": round(delta, 4),
        "gamma": round(gamma, 6),
        "theta": round(theta, 4),
        "vega": round(vega, 4)
    }

def download_file(url, target_path):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, context=ssl_ctx, timeout=30) as resp:
                with open(target_path, "wb") as out:
                    out.write(resp.read())
            return
        except Exception:
            if attempt < 4:
                time.sleep(1 + attempt * 2)
                continue
            raise

def get_huggingface_tree():
    url = "https://huggingface.co/api/datasets/thetrademarkk/india-index-options-1m"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, context=ssl_ctx, timeout=30) as resp:
        data = json.loads(resp.read().decode())
    return [s["rfilename"] for s in data.get("siblings", [])]

def check_existing_drive_archive(symbol, year=2024):
    try:
        conn = get_db()
        with conn.cursor() as cur:
            cur.execute("""
                SELECT record_count, gdrive_file_id 
                FROM gdrive_archive_records 
                WHERE symbol = %s AND year = %s AND data_type = 'option_chain' AND status IN ('archived', 'pruned')
                ORDER BY record_count DESC LIMIT 1
            """, (symbol, year))
            row = cur.fetchone()
        conn.close()
        if row and row[0] and row[0] >= 50000:
            return row[0], row[1]
    except Exception:
        pass
    return None, None

def process_stock(symbol, expiries_files, year=2024, force=False):
    if not force:
        rec_cnt, file_id = check_existing_drive_archive(symbol, year)
        if rec_cnt:
            print(f"⏩ [{symbol}] {year} Option Chain already archived in Google Drive ({rec_cnt:,} rows, ID: {file_id}) — skipping.")
            return

    print("\n" + "=" * 80)
    print(f" 🚀 PROCESSING STOCK OPTION CHAIN: {symbol} ({year})")
    print(f" Total Expiries: {len(expiries_files)}")
    print("=" * 80)

    total_rows = 0
    t_start = time.time()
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

        # Filter for year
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

        # Estimate Spot per timestamp using Put-Call parity ATM: Spot ≈ Strike + CE - PE
        grouped_time = merged.dropna(subset=["close_ce", "close_pe"]).copy()
        grouped_time["diff"] = (grouped_time["close_ce"] - grouped_time["close_pe"]).abs()
        atm_rows = grouped_time.sort_values(["trade_date", "trade_time", "diff"]).groupby(["trade_date", "trade_time"]).first().reset_index()
        atm_rows["spot"] = atm_rows["strike"] + atm_rows["close_ce"] - atm_rows["close_pe"]
        spot_lookup = dict(zip(atm_rows["trade_date"] + "|" + atm_rows["trade_time"], atm_rows["spot"]))
        day_close_lookup = atm_rows.groupby("trade_date")["spot"].last().to_dict()

        rows_to_insert = []
        for (d, t), grp in merged.groupby(["trade_date", "trade_time"]):
            k = f"{d}|{t}"
            spot = spot_lookup.get(k) or day_close_lookup.get(d)
            if not spot or spot <= 0:
                continue

            # Filter ATM +/- MAX_ATM_OFFSET strikes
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

        total_rows += len(rows_to_insert)
        dt = time.time() - t0
        print(f"[{idx}/{len(expiries_files)}] {symbol} {expiry_date}: {len(rows_to_insert):,} rows inserted in {dt:.1f}s")

    conn.close()
    elapsed = (time.time() - t_start) / 60.0
    print(f"\n✅ [{symbol}] {total_rows:,} rows processed in {elapsed:.1f} minutes.")

    # Sync coverage summary & Trigger Cloud Archive
    if total_rows > 0:
        conn = get_db()
        with conn.cursor() as cur:
            cur.execute("""
                INSERT INTO option_chain_coverage_summary (symbol, expiry_date, trade_date, row_count, minute_rows)
                SELECT symbol, expiry, trade_date, COUNT(*), COUNT(DISTINCT trade_time)
                FROM option_chain_history
                WHERE symbol = %s AND trade_date >= %s AND trade_date <= %s
                GROUP BY symbol, expiry, trade_date
                ON DUPLICATE KEY UPDATE row_count = VALUES(row_count), minute_rows = VALUES(minute_rows)
            """, (symbol, f"{year}-01-01", f"{year}-12-31"))
        conn.close()

        script_path = os.path.join(BASE_DIR, "server", "services", "archivalPipelineService.js")
        print(f"[{symbol}] Archiving Option Chain ({year}) to Google Drive...")
        subprocess.run(["node", script_path, "option_chain", symbol, str(year), "true"], check=True)
        print(f"✅ [{symbol}] Upload & Auto-Prune Complete!")

def main():
    tree = get_huggingface_tree()
    stock_files_2024 = [f for f in tree if f.startswith("stocks_options/") and "/2024-" in f]
    from collections import defaultdict
    stocks_map = defaultdict(list)
    for f in stock_files_2024:
        s = f.split("/")[1]
        stocks_map[s].append(f)

    print("================================================================================")
    print(" 🌟 HUGGING FACE ➔ GOOGLE DRIVE STOCK OPTIONS PIPELINE (2024)")
    print(f" Discovered {len(stocks_map)} Stocks with 2024 Expiries ({len(stock_files_2024)} files)")
    print("================================================================================")

    force = "--force" in sys.argv
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    target_stocks = args[0].split(",") if len(args) > 0 and args[0] != "all" else sorted(stocks_map.keys())

    for idx, sym in enumerate(target_stocks, 1):
        if sym in stocks_map:
            print(f"\n>>> [{idx}/{len(target_stocks)}] Launching {sym}...")
            try:
                process_stock(sym, sorted(stocks_map[sym]), year=2024, force=force)
            except Exception as e:
                print(f"❌ Error processing {sym}: {e}")
        else:
            print(f"⚠️ Symbol {sym} not found in 2024 Hugging Face stocks.")

if __name__ == "__main__":
    main()
