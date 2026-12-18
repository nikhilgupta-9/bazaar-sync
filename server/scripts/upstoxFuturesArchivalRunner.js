// server/scripts/upstoxFuturesArchivalRunner.js — Upstox Continuous Futures Cloud Archival & Validation Engine
// Fetches Continuous Futures Data (August 2024 -> Current Date) with:
// 1. Google Drive Pre-scan & Verification
// 2. Upstox API v2 Contract & 1-Minute Candle Extraction
// 3. Smart Cloud Merge & Composite-Key Deduplication
// 4. Auto-Pruning from Local MySQL to keep Mac disk space 100% free
// 5. Updating Admin Matrix & Coverage Summaries live
//
// Usage:
//   node server/scripts/upstoxFuturesArchivalRunner.js [--symbols=NIFTY,BANKNIFTY] [--from-date=2024-08-01] [--to-date=2026-10-11] [--indices-only] [--stocks-only] [--dry-run]

require('dotenv').config();
const path = require('path');
const fs = require('fs');
const { pool } = require('../config/db');
const gdrive = require('../services/googleDriveService');
const archivalPipeline = require('../services/archivalPipelineService');
const coverageSummary = require('../services/coverageSummaryService');

const ALL_INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX', 'NIFTYNXT50'];

const POPULAR_FO_STOCKS = [
    'RELIANCE', 'HDFCBANK', 'ICICIBANK', 'INFY', 'TCS', 'ITC', 'SBIN', 'BHARTIARTL',
    'KOTAKBANK', 'LT', 'TATAMOTORS', 'BAJFINANCE', 'AXISBANK', 'MARUTI', 'SUNPHARMA',
    'TITAN', 'ULTRACEMCO', 'ASIANPAINT', 'NTPC', 'POWERGRID', 'M&M', 'TATASTEEL',
    'ADANIENT', 'ADANIPORTS', 'ADANIGREEN', 'COALINDIA', 'HINDUNILVR', 'JSWSTEEL',
    'BAJAJFINSV', 'TECHM', 'WIPRO', 'HCLTECH', 'ONGC', 'GRASIM', 'HEROMOTOCO',
    'EICHERMOT', 'DIVISLAB', 'DRREDDY', 'CIPLA', 'APOLLOHOSP', 'TRENT', 'BEL', 'HAL'
];

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getUniverseSymbols(filterMode = 'all') {
    if (filterMode === 'indices') return ALL_INDICES;
    if (filterMode === 'popular') return POPULAR_FO_STOCKS;

    try {
        const [rows] = await pool.query(
            'SELECT DISTINCT symbol FROM lot_size_history WHERE symbol NOT IN (?) ORDER BY symbol',
            [ALL_INDICES]
        );
        if (rows.length >= 50) {
            const stockSyms = rows.map((r) => r.symbol);
            if (filterMode === 'stocks') return stockSyms;
            return [...ALL_INDICES, ...stockSyms];
        }
    } catch (e) {}

    if (filterMode === 'stocks') return POPULAR_FO_STOCKS;
    return [...ALL_INDICES, ...POPULAR_FO_STOCKS];
}

async function checkCloudStatus(symbol, year) {
    try {
        const [rows] = await pool.query(
            'SELECT id, record_count, file_size_bytes, gdrive_file_id, gdrive_web_link, status FROM gdrive_archive_records WHERE data_type = "futures" AND symbol = ? AND year = ? LIMIT 1',
            [symbol, year]
        );
        if (rows.length && rows[0].gdrive_file_id && rows[0].record_count > 500) {
            return {
                exists: true,
                records: rows[0].record_count,
                fileId: rows[0].gdrive_file_id,
                link: rows[0].gdrive_web_link
            };
        }
    } catch (e) {}

    return { exists: false, records: 0, fileId: null, link: null };
}

async function processSymbolFutures(symbol, fromDate, toDate, dryRun = false, noUpload = false) {
    console.log(`\n------------------------------------------------------------`);
    console.log(`[Upstox Futures Runner] Inspecting [FUTURES] ${symbol} (${fromDate} -> ${toDate})...`);
    console.log(`------------------------------------------------------------`);

    const fromYear = Number(fromDate.split('-')[0]);
    const toYear = Number(toDate.split('-')[0]);
    const years = [];
    for (let y = fromYear; y <= toYear; y++) years.push(y);

    let totalArchivedAcrossYears = 0;

    for (const year of years) {
        const yearStartDate = year === fromYear ? fromDate : `${year}-01-01`;
        const yearEndDate = year === toYear ? toDate : `${year}-12-31`;

        // 1. Check Google Drive Status First (skipped when running --no-upload local fetch)
        if (!noUpload) {
            const cloudStatus = await checkCloudStatus(symbol, year);
            if (cloudStatus.exists) {
                console.log(`[Upstox Futures Runner] ✅ [FUTURES] ${symbol} (${year}) already archived on Google Drive!`);
                console.log(`                        Records: ${Number(cloudStatus.records).toLocaleString()} | File ID: ${cloudStatus.fileId}`);
                totalArchivedAcrossYears += cloudStatus.records;
                continue;
            }
        }

        if (dryRun) {
            console.log(`[Upstox Futures Runner] [DRY RUN] Would extract and archive futures for ${symbol} (${year}).`);
            continue;
        }

        console.log(`[Upstox Futures Runner] 🚀 Fetching Upstox Futures: ${symbol} (${yearStartDate} -> ${yearEndDate})...`);

        try {
            // Load Upstox enrichFutures module
            const upstoxHistorical = require(path.join(__dirname, '../../data-downloader/upstox/historicalService'));
            const { backfillExpiry, resolveUnderlyingKey } = require(path.join(__dirname, '../../data-downloader/upstox/enrichFutures'));

            const underlyingKey = await resolveUnderlyingKey(symbol);
            if (!underlyingKey) {
                console.warn(`[Upstox Futures Runner] ⚠️ Could not resolve Upstox underlying key for ${symbol}. Skipping.`);
                continue;
            }

            const expiries = await upstoxHistorical.getExpiries(underlyingKey);
            const targetExpiries = expiries.filter((exp) => exp >= yearStartDate && exp <= yearEndDate);

            console.log(`[Upstox Futures Runner] Found ${targetExpiries.length} futures expiries for ${symbol} (${year}):`, targetExpiries);

            let storedRows = 0;
            for (const exp of targetExpiries) {
                try {
                    const count = await backfillExpiry(symbol, underlyingKey, exp);
                    storedRows += (count || 0);
                    await sleep(300); // polite rate limit
                } catch (expErr) {
                    console.warn(`[Upstox Futures Runner] Expiry ${exp} notice:`, expErr.message);
                }
            }

            if (noUpload) {
                console.log(`[Upstox Futures Runner] ✅ Stored ${storedRows.toLocaleString()} rows locally for ${symbol} (${year}) — Drive upload skipped (--no-upload).`);
                totalArchivedAcrossYears += storedRows;
                continue;
            }

            // Process archival, smart cloud merge & auto-pruning to Google Drive
            const batchRes = await archivalPipeline.processBatch({
                dataType: 'futures',
                symbol,
                year: Number(year),
                autoPrune: true
            });

            const recordCount = batchRes?.totalRecords || storedRows;
            console.log(`[Upstox Futures Runner] ✅ Completed & Archived [FUTURES] ${symbol} (${year}) to Google Drive!`);
            console.log(`                        Records: ${Number(recordCount).toLocaleString()} | Local DB pruned to keep disk 100% free.`);
            totalArchivedAcrossYears += recordCount;
        } catch (err) {
            console.error(`[Upstox Futures Runner] ❌ Futures archival failed for ${symbol} (${year}):`, err.message);
        }
    }

    return totalArchivedAcrossYears;
}

async function runUpstoxFuturesPipeline() {
    const args = process.argv.slice(2);
    const indicesOnly = args.includes('--indices-only');
    const stocksOnly = args.includes('--stocks-only');
    const dryRun = args.includes('--dry-run');
    const noUpload = args.includes('--no-upload') || args.includes('--skip-upload') || args.includes('--skip-drive');

    let fromDate = '2024-08-01';
    let toDate = new Date().toISOString().split('T')[0];

    const fromDateArg = args.find((a) => a.startsWith('--from-date='));
    if (fromDateArg) fromDate = fromDateArg.split('=')[1];

    const toDateArg = args.find((a) => a.startsWith('--to-date='));
    if (toDateArg) toDate = toDateArg.split('=')[1];

    let symbolsArg = args.find((a) => a.startsWith('--symbols='));
    let symbols = [];
    if (symbolsArg) {
        symbols = symbolsArg.split('=')[1].split(',').map((s) => s.trim().toUpperCase());
    } else {
        const popularOnly = args.includes('--popular');
        const filterMode = indicesOnly ? 'indices' : popularOnly ? 'popular' : stocksOnly ? 'stocks' : 'all';
        symbols = await getUniverseSymbols(filterMode);
    }

    // Alphabetical filter (e.g. --from-letter=R --to-letter=Z)
    const fromLetterArg = args.find((a) => a.startsWith('--from-letter='));
    const toLetterArg = args.find((a) => a.startsWith('--to-letter='));
    if (fromLetterArg || toLetterArg) {
        const fL = (fromLetterArg ? fromLetterArg.split('=')[1] : 'A').toUpperCase();
        const tL = (toLetterArg ? toLetterArg.split('=')[1] : 'Z').toUpperCase();
        symbols = symbols.filter((s) => {
            const firstChar = s[0].toUpperCase();
            return firstChar >= fL && firstChar <= tL;
        });
    }

    // Start-After filter (e.g. --start-after=RELIANCE)
    const startAfterArg = args.find((a) => a.startsWith('--start-after='));
    if (startAfterArg) {
        const startAfterSym = startAfterArg.split('=')[1].toUpperCase();
        const foundIdx = symbols.findIndex((s) => s.toUpperCase() === startAfterSym);
        if (foundIdx !== -1) {
            symbols = symbols.slice(foundIdx + 1);
        }
    }

    // Slot Splitting (e.g. --slot=1/3, --slot=2/3, --slot=3/3)
    const slotArg = args.find((a) => a.startsWith('--slot='));
    if (slotArg) {
        const [curSlot, totalSlots] = slotArg.split('=')[1].split('/').map(Number);
        if (curSlot && totalSlots && curSlot <= totalSlots) {
            const chunkSize = Math.ceil(symbols.length / totalSlots);
            const startIdx = (curSlot - 1) * chunkSize;
            symbols = symbols.slice(startIdx, startIdx + chunkSize);
            console.log(`[Upstox Futures Runner] Slot ${curSlot}/${totalSlots} selected: ${symbols.length} symbols`);
        }
    }

    console.log(`\n================================================================`);
    console.log(`🎯 [UPSTOX CONTINUOUS FUTURES CLOUD ARCHIVAL ENGINE]`);
    console.log(`Date Range:       ${fromDate} -> ${toDate}`);
    console.log(`Target Symbols:   ${symbols.length} symbols (${symbols.slice(0, 5).join(', ')}${symbols.length > 5 ? '...' : ''})`);
    console.log(`Local Disk Mode:  ${noUpload ? 'Keep Local Only (Drive Upload Stopped)' : 'Zero Footprint (Auto-Prune to GDrive)'}`);
    console.log(`Dry Run Mode:     ${dryRun}`);
    console.log(`================================================================\n`);

    let completed = 0;
    for (let i = 0; i < symbols.length; i++) {
        const sym = symbols[i];
        console.log(`\n[Symbol ${i + 1}/${symbols.length}] Processing: ${sym}...`);
        await processSymbolFutures(sym, fromDate, toDate, dryRun, noUpload);
        completed++;
    }

    console.log(`\n================================================================`);
    console.log(`🏁 [UPSTOX FUTURES ${noUpload ? 'LOCAL BACKFILL' : 'ARCHIVAL'} COMPLETE]`);
    console.log(`Total Symbols Processed: ${completed}`);
    console.log(`Local Disk Space:        ${noUpload ? 'Kept in local MySQL' : '100% Free (Pruned)'}`);
    console.log(`Google Drive Hierarchy:  futures / <YEAR> / <SYMBOL>`);
    console.log(`================================================================\n`);

    process.exit(0);
}

if (require.main === module) {
    runUpstoxFuturesPipeline().catch((err) => {
        console.error('[Upstox Futures Runner Fatal Error]', err);
        process.exit(1);
    });
}

module.exports = {
    processSymbolFutures,
    runUpstoxFuturesPipeline
};
