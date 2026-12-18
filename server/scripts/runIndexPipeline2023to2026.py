#!/usr/bin/env python3
"""
runIndexPipeline2023to2026.py — Master orchestrator to complete all major Indian indices
(NIFTY, BANKNIFTY, SENSEX) across the 2023–2026 time phase with 1-min option chains + spot OHLCV.
Sequentially runs:
 1. SENSEX 2023 (21 weekly expiries: Aug–Dec 2023)
 2. BANKNIFTY 2025 (12 monthly expiries: Jan–Dec 2025)
 3. NIFTY 2025 (52 weekly expiries: Jan–Dec 2025)
Auto-merges to Google Drive, updates coverage summary, and prunes local MySQL rows to preserve disk space.
"""

import sys
import os
import time
import subprocess
from datetime import datetime

SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
IMPORT_SCRIPT = os.path.join(SCRIPTS_DIR, "importHuggingFaceToDrive.py")

QUEUE = [
    {"symbol": "SENSEX", "year": "2023", "desc": "SENSEX 2023 (Aug–Dec 2023 Weekly Expiries)"},
    {"symbol": "BANKNIFTY", "year": "2025", "desc": "BANKNIFTY 2025 (Jan–Dec 2025 Monthly Expiries)"},
    {"symbol": "NIFTY", "year": "2025", "desc": "NIFTY 2025 (Jan–Dec 2025 Weekly Expiries Complete)"},
]

def run_job(symbol, year, desc):
    print("\n" + "=" * 80)
    print(f" 🚀 STARTING BATCH: {desc}")
    print(f" Timestamp: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    print("=" * 80 + "\n")
    
    cmd = [
        sys.executable,
        IMPORT_SCRIPT,
        "--symbol", symbol,
        "--year", str(year),
        "--max-atm-offset", "30"
    ]
    
    t0 = time.time()
    try:
        res = subprocess.run(cmd, check=True)
        elapsed = time.time() - t0
        print(f"\n✅ COMPLETED {desc} in {elapsed / 60:.1f} minutes!")
        return True
    except subprocess.CalledProcessError as e:
        print(f"\n❌ FAILED {desc}: Exit Code {e.returncode}")
        return False
    except Exception as e:
        print(f"\n❌ ERROR {desc}: {e}")
        return False

def main():
    print("================================================================================")
    print(" 🌟 BAZAAR-SYNC MASTER INDEX PIPELINE (2023 - 2026)")
    print(" Target: Complete All Major Indices with Option Chains & Spot OHLCV")
    print(" Storage: Google Drive Stream-Merge + MySQL Disk Space Auto-Prune")
    print("================================================================================")
    
    overall_start = time.time()
    success_count = 0
    
    for idx, item in enumerate(QUEUE, 1):
        print(f"\n>>> [Stage {idx}/{len(QUEUE)}] Launching {item['symbol']} ({item['year']})...")
        ok = run_job(item["symbol"], item["year"], item["desc"])
        if ok:
            success_count += 1
        else:
            print(f"⚠️ Stage {idx} encountered an error. Proceeding to next job...")
        
        # 5-second cooldown
        time.sleep(5)
    
    total_time = (time.time() - overall_start) / 60
    print("\n" + "=" * 80)
    print(f" 🎉 PIPELINE FINISHED! {success_count}/{len(QUEUE)} Batches Processed in {total_time:.1f} minutes.")
    print("=" * 80)

if __name__ == "__main__":
    main()
