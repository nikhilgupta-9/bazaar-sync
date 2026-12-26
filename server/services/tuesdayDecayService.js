// server/services/tuesdayDecayService.js
//
// Tuesday Decay Roll Strategy (Weekly 0.3-Delta Strangle) — Paper/Simulated Cycle Tracker.
// Uses Bazaar Sync's existing `mysql2` pool (Sequelize is not installed in this repo).
//
// Exact Business Rules (matching official flowchart):
//   Step 1 (Tuesday 3:30 PM Initial Entry):
//     - NEXT TUESDAY EXPIRY: SELL 1 lot CE + 1 lot PE (~0.30 delta)
//       -> role='ORIGINAL_SELL', status='OPEN', target_premium = entry_premium * 0.5
//     - MONTH LAST-WEEK EXPIRY: BUY 1 lot CE + 1 lot PE (~0.30 delta)
//       -> role='LONG_HEDGE_BUY', status='OPEN', target_premium=0 (NO SL / NO PROFIT BOOKING)
//   Step 2 (Monitor all CE & PE SELL positions):
//     - Independent 50% decay target per sold leg from its own entry_premium.
//     - Opposite leg's target_premium stays UNCHANGED.
//   Step 3 (Adjustment on 50% decay hit):
//     - Book THAT decayed sell leg at 50% decay.
//     - Read opposite active SELL leg's current_premium -> oppositeCurrentPremium.
//     - Calculated premium = oppositeCurrentPremium / 2.
//     - SELL 2 LOTS at calculated premium (execution premium can be slightly HIGHER,
//       e.g. opposite=₹200 -> ₹100 calculated -> ₹103 also acceptable).
//     - NEW POSITION TARGET = 50% of TRIGGERING position's ORIGINAL (entry) premium.
//     - role='REBALANCE_SELL', parent_leg_id=bookedLeg.id.
//   Step 4 (Repeat until Monday 11:00 AM IST):
//     - Stop new adjustments & end adjustment cycle at Monday 11:00 AM IST (status='COMPLETED').

const { pool } = require("../config/db");
const optionChainService = require("./optionChainService");
const lotSizeHistoryService = require("./lotSizeHistoryService");

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const DEFAULT_LOT_SIZES = {
    NIFTY: 65,
    BANKNIFTY: 30,
    FINNIFTY: 60,
    MIDCPNIFTY: 120,
    SENSEX: 20,
};

let _tablesReady = false;
let _monitorInFlight = false;

function round2(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
}

function toIstDateStr(date = new Date()) {
    return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Format a JS Date as MySQL UTC DATETIME string `YYYY-MM-DD HH:MM:SS`.
 */
function toMysqlDateTime(date) {
    const d = date instanceof Date ? date : new Date(date);
    return d.toISOString().slice(0, 19).replace("T", " ");
}

function parseMysqlDate(val) {
    if (!val) return null;
    if (val instanceof Date) return val;
    const s = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s)) {
        return new Date(s.replace(" ", "T") + "Z");
    }
    return new Date(s);
}

function formatDateOnly(val) {
    if (!val) return null;
    if (val instanceof Date) return val.toISOString().slice(0, 10);
    return String(val).slice(0, 10);
}

/**
 * Compute next Monday 11:00:00 AM IST as a JS Date (stored in UTC in MySQL DATETIME).
 * On Monday before 11:00 AM IST -> returns that same Monday 11:00 AM IST.
 * Otherwise -> returns the upcoming Monday 11:00 AM IST.
 */
function nextMonday11AM(fromDate = new Date()) {
    const ist = new Date(fromDate.getTime() + IST_OFFSET_MS);
    const dow = ist.getUTCDay(); // 0=Sun, 1=Mon, 2=Tue, ...
    const minsNow = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    let daysAhead = (8 - dow) % 7; // Mon->0, Tue->6, Wed->5, ..., Sun->1
    if (dow === 1 && minsNow >= 11 * 60) daysAhead = 7;
    const targetIst = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + daysAhead, 11, 0, 0, 0));
    return new Date(targetIst.getTime() - IST_OFFSET_MS);
}

function addDaysUtc(dateStr, days) {
    const [y, m, d] = String(dateStr).slice(0, 10).split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Next Tuesday's weekly expiry strictly after `todayIst` (or upcoming Tuesday fallback).
 */
function getNextWeeklyExpiry(expiries = [], fromDate = new Date()) {
    const today = toIstDateStr(fromDate);
    const sorted = [...new Set((expiries || []).map((e) => formatDateOnly(e)).filter(Boolean))].sort();
    const after = sorted.filter((e) => e > today);
    if (after.length) return after[0];

    const ist = new Date(fromDate.getTime() + IST_OFFSET_MS);
    const dow = ist.getUTCDay();
    let daysToTue = (2 - dow + 7) % 7;
    if (daysToTue === 0) daysToTue = 7;
    return addDaysUtc(today, daysToTue);
}

/**
 * Current month's last weekly expiry (if already passed/same as nextTuesday, uses next month's last expiry).
 */
function getThisMonthLastWeeklyExpiry(expiries = [], fromDate = new Date()) {
    const today = toIstDateStr(fromDate);
    const curYm = today.slice(0, 7);
    const sorted = [...new Set((expiries || []).map((e) => formatDateOnly(e)).filter(Boolean))].sort();
    const thisMonth = sorted.filter((e) => e.slice(0, 7) === curYm && e >= today);
    if (thisMonth.length) return thisMonth[thisMonth.length - 1];

    const after = sorted.filter((e) => e > today);
    if (after.length) {
        const nextYm = after[0].slice(0, 7);
        const nextMonthAll = after.filter((e) => e.slice(0, 7) === nextYm);
        return nextMonthAll[nextMonthAll.length - 1];
    }
    return addDaysUtc(today, 21);
}

function getRowPremium(row, optionType) {
    if (!row) return 0;
    return Number(optionType === "CE" ? (row.ce_ltp ?? row.ce?.ltp ?? row.CE?.ltp) : (row.pe_ltp ?? row.pe?.ltp ?? row.PE?.ltp)) || 0;
}

function getRowDelta(row, optionType) {
    if (!row) return null;
    const raw = optionType === "CE" ? (row.ce_delta ?? row.ce?.delta ?? row.CE?.delta) : (row.pe_delta ?? row.pe?.delta ?? row.PE?.delta);
    const n = Number(raw);
    return raw != null && Number.isFinite(n) ? n : null;
}

function normalizeChainRows(chain) {
    if (!chain) return [];
    const list = Array.isArray(chain) ? chain : chain.chain || chain.rows || chain.strikes || [];
    return list.filter((r) => r && r.strike != null);
}

function findStrikeNearDelta({ rows, optionType, targetDelta = 0.3, spot = 0 }) {
    const valid = (rows || []).filter((r) => getRowPremium(r, optionType) > 0);
    if (!valid.length) return null;

    const withDelta = valid.filter((r) => getRowDelta(r, optionType) != null);
    let chosen;
    if (withDelta.length) {
        chosen = withDelta.reduce((best, r) => {
            const d = Math.abs(getRowDelta(r, optionType));
            const bd = Math.abs(getRowDelta(best, optionType));
            return Math.abs(d - targetDelta) < Math.abs(bd - targetDelta) ? r : best;
        });
    } else {
        const refSpot = Number(spot || valid[0]?.underlying_price || 0);
        const goal = refSpot ? (optionType === "CE" ? refSpot * 1.018 : refSpot * 0.982) : null;
        chosen = goal
            ? valid.reduce((best, r) => (Math.abs(Number(r.strike) - goal) < Math.abs(Number(best.strike) - goal) ? r : best))
            : valid[Math.floor(valid.length / 2)];
    }

    return {
        strike: Number(chosen.strike),
        entryPremium: round2(getRowPremium(chosen, optionType)),
        delta: getRowDelta(chosen, optionType),
    };
}

function findStrikeNearPremium({ rows, optionType, targetPremium, preferHigher = true, logger = console }) {
    const valid = (rows || []).filter((r) => getRowPremium(r, optionType) > 0);
    if (!valid.length) return null;
    const goal = Number(targetPremium);

    // Flowchart rule: execution premium can be slightly HIGHER (e.g. opp ₹200 ÷ 2 = ₹100 -> ₹103 OK).
    // Prefer closest strike with premium >= goal; fall back to closest overall if none >= goal exists.
    let chosen;
    if (preferHigher) {
        const atOrAbove = valid.filter((r) => getRowPremium(r, optionType) >= goal);
        if (atOrAbove.length) {
            chosen = atOrAbove.reduce((best, r) =>
                getRowPremium(r, optionType) < getRowPremium(best, optionType) ? r : best
            );
        }
    }
    if (!chosen) {
        chosen = valid.reduce((best, r) => {
            const diff = Math.abs(getRowPremium(r, optionType) - goal);
            const bestDiff = Math.abs(getRowPremium(best, optionType) - goal);
            return diff < bestDiff ? r : best;
        });
    }

    const premium = round2(getRowPremium(chosen, optionType));
    const deviation = round2(premium - goal);
    if (Math.abs(deviation) > Math.max(5, goal * 0.1) && logger && typeof logger.warn === "function") {
        logger.warn(`[tuesdayDecay] No exact strike near ₹${round2(goal)} for ${optionType}; picked ${chosen.strike} @ ₹${premium} (deviation ${deviation >= 0 ? "+" : ""}${deviation})`);
    }
    return { strike: Number(chosen.strike), premium, deviation };
}

function mapLegRow(r, lotSize = 65) {
    const entry = round2(r.entry_premium);
    const current = r.current_premium != null ? round2(r.current_premium) : entry;
    const isBuyBack = r.role === "BUYBACK_CLOSE";
    const isLongBuy = r.role === "LONG_HEDGE_BUY";
    const pnlPerUnit = isBuyBack ? 0 : isLongBuy ? current - entry : entry - current;
    return {
        id: r.id,
        cycleId: r.cycle_id,
        optionType: r.option_type,
        strike: Number(r.strike),
        expiry: formatDateOnly(r.expiry),
        lots: Number(r.lots),
        entryPremium: entry,
        targetPremium: round2(r.target_premium),
        currentPremium: current,
        status: r.status,
        role: r.role,
        parentLegId: r.parent_leg_id || null,
        bookedAt: r.booked_at ? new Date(r.booked_at).toISOString() : null,
        pnl: round2(pnlPerUnit * Number(r.lots) * lotSize),
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
    };
}

function mapCycleRow(c, legs = [], lotSize = 65) {
    const mappedLegs = legs.map((l) => (l.entryPremium !== undefined ? l : mapLegRow(l, lotSize)));
    const totalPnl = round2(mappedLegs.reduce((s, l) => s + (l.pnl || 0), 0));
    const openSellCount = mappedLegs.filter((l) => l.status === "OPEN" && (l.role === "ORIGINAL_SELL" || l.role === "REBALANCE_SELL")).length;
    const openBuyCount = mappedLegs.filter((l) => l.status === "OPEN" && l.role === "LONG_HEDGE_BUY").length;
    const bookedCount = mappedLegs.filter((l) => l.status === "BOOKED").length;
    const rebalanceCount = mappedLegs.filter((l) => l.role === "REBALANCE_SELL").length;
    return {
        id: c.id,
        symbol: c.symbol,
        lotSize,
        startedAt: c.started_at ? parseMysqlDate(c.started_at).toISOString() : null,
        endsAt: c.ends_at ? parseMysqlDate(c.ends_at).toISOString() : null,
        status: c.status,
        totalPnl,
        openSellCount,
        openBuyCount,
        bookedCount,
        rebalanceCount,
        legs: mappedLegs,
        createdAt: c.created_at ? new Date(c.created_at).toISOString() : null,
    };
}

async function ensureTables(db = pool) {
    if (_tablesReady && db === pool) return;
    await db.query(`
        CREATE TABLE IF NOT EXISTS strategy_cycles (
            id            INT AUTO_INCREMENT PRIMARY KEY,
            symbol        VARCHAR(32) NOT NULL,
            started_at    DATETIME NOT NULL,
            ends_at       DATETIME NOT NULL,
            status        ENUM('ACTIVE','COMPLETED') NOT NULL DEFAULT 'ACTIVE',
            created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_strategy_cycles_sym_status (symbol, status),
            INDEX idx_strategy_cycles_ends_at (status, ends_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await db.query(`
        CREATE TABLE IF NOT EXISTS option_legs (
            id              INT AUTO_INCREMENT PRIMARY KEY,
            cycle_id        INT NOT NULL,
            option_type     ENUM('CE','PE') NOT NULL,
            strike          DECIMAL(10,2) NOT NULL,
            expiry          DATE NOT NULL,
            lots            INT NOT NULL,
            entry_premium   DECIMAL(10,2) NOT NULL,
            target_premium  DECIMAL(10,2) NOT NULL,
            current_premium DECIMAL(10,2) NULL,
            status          ENUM('OPEN','BOOKED','CLOSED') NOT NULL DEFAULT 'OPEN',
            role            ENUM('ORIGINAL_SELL','REBALANCE_SELL','BUYBACK_CLOSE','LONG_HEDGE_BUY') NOT NULL,
            parent_leg_id   INT NULL,
            booked_at       DATETIME NULL,
            created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            FOREIGN KEY (cycle_id) REFERENCES strategy_cycles(id),
            FOREIGN KEY (parent_leg_id) REFERENCES option_legs(id),
            INDEX idx_option_legs_cycle (cycle_id, status),
            INDEX idx_option_legs_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    // Safe idempotent enum upgrade for existing DBs created before LONG_HEDGE_BUY existed.
    if (db === pool) {
        try {
            const [cols] = await db.query(`SHOW COLUMNS FROM option_legs LIKE 'role'`);
            const typeDef = String(cols?.[0]?.Type || "");
            if (typeDef && !typeDef.includes("LONG_HEDGE_BUY")) {
                await db.query(
                    `ALTER TABLE option_legs MODIFY COLUMN role ENUM('ORIGINAL_SELL','REBALANCE_SELL','BUYBACK_CLOSE','LONG_HEDGE_BUY') NOT NULL`
                );
            }
        } catch {
            /* ignore on mocks / restricted perms */
        }
        _tablesReady = true;
    }
}

async function defaultFetchChain(symbol, expiry = null) {
    return optionChainService.getOptionChain(symbol, expiry || undefined);
}

async function resolveLotSize(symbol, asOfDate = new Date()) {
    const sym = String(symbol || "NIFTY").toUpperCase();
    try {
        const ls = await lotSizeHistoryService.getLotSizeAsOf(sym, toIstDateStr(asOfDate));
        if (ls) return Number(ls);
    } catch {
        // Fallback below.
    }
    return DEFAULT_LOT_SIZES[sym] || 65;
}

async function closeCycleIfExpired({ db = pool, now = new Date() } = {}) {
    await ensureTables(db);
    const [res] = await db.query(
        `UPDATE strategy_cycles SET status = 'COMPLETED' WHERE status = 'ACTIVE' AND ends_at <= ?`,
        [toMysqlDateTime(now)]
    );
    return Number(res?.affectedRows || 0);
}

/**
 * Step 1: Execute Weekly Tuesday Roll for `symbol`.
 */
async function executeTuesdayRoll(symbol = "NIFTY", deps = {}) {
    const db = deps.db || pool;
    const now = deps.now || new Date();
    const fetchChain = deps.fetchChain || defaultFetchChain;
    const sym = String(symbol || "NIFTY").trim().toUpperCase();

    await ensureTables(db);
    await closeCycleIfExpired({ db, now });

    // Guard: don't start a second ACTIVE cycle while one is already running for this symbol.
    const existing = await getActiveCycle(sym, { db, now });
    if (existing) {
        return existing;
    }

    const baseChain = await fetchChain(sym, null);
    const expiries = baseChain?.expiries || [];
    const nextTuesdayExpiry = getNextWeeklyExpiry(expiries, now);
    const lastExpiryThisMonth = getThisMonthLastWeeklyExpiry(expiries, now);

    const sellChain = (await fetchChain(sym, nextTuesdayExpiry)) || baseChain;
    const buyBackChain = (lastExpiryThisMonth === nextTuesdayExpiry ? sellChain : await fetchChain(sym, lastExpiryThisMonth)) || baseChain;

    const sellRows = normalizeChainRows(sellChain);
    const buyBackRows = normalizeChainRows(buyBackChain);
    const spot = Number(baseChain?.spotPrice || sellChain?.spotPrice || 0);

    const ceSell = findStrikeNearDelta({ rows: sellRows, optionType: "CE", targetDelta: 0.3, spot });
    const peSell = findStrikeNearDelta({ rows: sellRows, optionType: "PE", targetDelta: 0.3, spot });
    const ceBuyBack = findStrikeNearDelta({ rows: buyBackRows, optionType: "CE", targetDelta: 0.3, spot });
    const peBuyBack = findStrikeNearDelta({ rows: buyBackRows, optionType: "PE", targetDelta: 0.3, spot });

    if (!ceSell || !peSell) {
        throw new Error(`Could not select ~0.3 delta CE/PE strikes for ${sym} (${nextTuesdayExpiry})`);
    }

    const endsAt = nextMonday11AM(now);
    const [cycleRes] = await db.query(
        `INSERT INTO strategy_cycles (symbol, started_at, ends_at, status) VALUES (?, ?, ?, 'ACTIVE')`,
        [sym, toMysqlDateTime(now), toMysqlDateTime(endsAt)]
    );
    const cycleId = cycleRes.insertId;

    // Insert 2 ORIGINAL_SELL legs (independent 50% decay target, no SL)
    for (const [optType, leg] of [["CE", ceSell], ["PE", peSell]]) {
        await db.query(
            `INSERT INTO option_legs
               (cycle_id, option_type, strike, expiry, lots, entry_premium, target_premium, current_premium, status, role)
             VALUES (?, ?, ?, ?, 1, ?, ?, ?, 'OPEN', 'ORIGINAL_SELL')`,
            [cycleId, optType, leg.strike, nextTuesdayExpiry, leg.entryPremium, round2(leg.entryPremium * 0.5), leg.entryPremium]
        );
    }

    // Insert 2 LONG_HEDGE_BUY legs (Month Last-Week expiry, 0.30 delta — NO SL / NO PROFIT BOOKING, stays OPEN!)
    for (const [optType, leg] of [["CE", ceBuyBack], ["PE", peBuyBack]]) {
        if (!leg) continue;
        await db.query(
            `INSERT INTO option_legs
               (cycle_id, option_type, strike, expiry, lots, entry_premium, target_premium, current_premium, status, role)
             VALUES (?, ?, ?, ?, 1, ?, 0, ?, 'OPEN', 'LONG_HEDGE_BUY')`,
            [cycleId, optType, leg.strike, lastExpiryThisMonth, leg.entryPremium, leg.entryPremium]
        );
    }

    return getCycleById(cycleId, { db });
}

/**
 * Step 3: Atomically book profit on a decayed leg and rebalance the booked side as 2 lots
 * at strike ≈ oppositeCurrentPremium / 2.
 * Guards against:
 *   - expired cycle (ends_at <= now -> marks COMPLETED, refuses rebalance)
 *   - duplicate concurrent trigger (UPDATE ... WHERE status = 'OPEN')
 *   - simultaneous double hit (opposite leg no longer OPEN -> skips rebalance)
 *   - missing exact strike (picks closest & logs deviation)
 */
async function bookProfitAndRebalance(legRow, currentPremium, deps = {}) {
    const db = deps.db || pool;
    const now = deps.now || new Date();
    const fetchChain = deps.fetchChain || defaultFetchChain;
    const logger = deps.logger || console;

    await ensureTables(db);

    // Check cycle active & not past Monday 11:00 AM IST
    const [cycleRows] = await db.query(`SELECT * FROM strategy_cycles WHERE id = ?`, [legRow.cycle_id]);
    const cycle = cycleRows[0];
    if (!cycle || cycle.status !== "ACTIVE") {
        return { booked: false, rebalanced: false, reason: "cycle_inactive" };
    }
    const endsAt = parseMysqlDate(cycle.ends_at);
    if (endsAt && now >= endsAt) {
        await db.query(`UPDATE strategy_cycles SET status = 'COMPLETED' WHERE id = ?`, [cycle.id]);
        return { booked: false, rebalanced: false, reason: "cycle_expired" };
    }

    // Atomic idempotency transition: only one caller can move OPEN -> BOOKED.
    const [upd] = await db.query(
        `UPDATE option_legs
         SET status = 'BOOKED', current_premium = ?, booked_at = ?
         WHERE id = ? AND status = 'OPEN'`,
        [round2(currentPremium), toMysqlDateTime(now), legRow.id]
    );
    if (!upd || upd.affectedRows !== 1) {
        return { booked: false, rebalanced: false, reason: "already_booked" };
    }

    // Read opposite OPEN SELL leg only (never a LONG_HEDGE_BUY leg; opposite target stays untouched!)
    const oppositeType = legRow.option_type === "CE" ? "PE" : "CE";
    const [oppRows] = await db.query(
        `SELECT * FROM option_legs
         WHERE cycle_id = ? AND option_type = ? AND status = 'OPEN'
           AND role IN ('ORIGINAL_SELL', 'REBALANCE_SELL')
         ORDER BY id DESC LIMIT 1`,
        [legRow.cycle_id, oppositeType]
    );
    if (!oppRows.length) {
        return { booked: true, rebalanced: false, reason: "no_open_opposite_leg" };
    }

    const oppLeg = oppRows[0];
    const oppPremium = Number(oppLeg.current_premium ?? oppLeg.entry_premium);
    const targetLotPremium = round2(oppPremium / 2);

    const expiryStr = formatDateOnly(legRow.expiry);
    const chain = await fetchChain(cycle.symbol, expiryStr);
    const rows = normalizeChainRows(chain);
    const picked = findStrikeNearPremium({ rows, optionType: legRow.option_type, targetPremium: targetLotPremium, preferHigher: true, logger });
    if (!picked) {
        return { booked: true, rebalanced: false, reason: "no_rebalance_strike" };
    }

    // Re-check cycle expiry right before inserting rebalance leg (in case tick crossed Monday 11 AM during fetch)
    const afterNow = deps.now || new Date();
    if (endsAt && afterNow >= endsAt) {
        await db.query(`UPDATE strategy_cycles SET status = 'COMPLETED' WHERE id = ?`, [cycle.id]);
        return { booked: true, rebalanced: false, reason: "cycle_expired_before_rebalance" };
    }

    // Flowchart rule: NEW POSITION TARGET = 50% OF TRIGGERING POSITION'S ORIGINAL PREMIUM!
    const triggeringOriginalPremium = Number(legRow.entry_premium);
    const freshTarget = round2(triggeringOriginalPremium * 0.5);
    const [ins] = await db.query(
        `INSERT INTO option_legs
           (cycle_id, option_type, strike, expiry, lots, entry_premium, target_premium, current_premium, status, role, parent_leg_id)
         VALUES (?, ?, ?, ?, 2, ?, ?, ?, 'OPEN', 'REBALANCE_SELL', ?)`,
        [legRow.cycle_id, legRow.option_type, picked.strike, expiryStr, picked.premium, freshTarget, picked.premium, legRow.id]
    );

    return {
        booked: true,
        rebalanced: true,
        newLegId: ins.insertId,
        targetLotPremium,
        pickedStrike: picked.strike,
        pickedPremium: picked.premium,
        freshTarget,
        deviation: picked.deviation,
    };
}

/**
 * Step 2/4: Poll live premiums for all OPEN legs on ACTIVE cycles and trigger booking + rebalance.
 * Guarded by an in-process mutex so overlapping scheduler ticks cannot double-trigger.
 */
async function monitorOpenLegs(deps = {}) {
    if (_monitorInFlight && !deps.skipLock) {
        return { skipped: true, reason: "monitor_in_flight" };
    }
    _monitorInFlight = true;
    const db = deps.db || pool;
    const now = deps.now || new Date();
    const fetchChain = deps.fetchChain || defaultFetchChain;
    const getPremium = deps.getLivePremium || null;

    try {
        await ensureTables(db);
        const expiredClosed = await closeCycleIfExpired({ db, now });

        const [openLegs] = await db.query(
            `SELECT l.*, c.symbol, c.ends_at
             FROM option_legs l
             INNER JOIN strategy_cycles c ON c.id = l.cycle_id
             WHERE l.status = 'OPEN' AND c.status = 'ACTIVE' AND c.ends_at > ?
             ORDER BY l.id ASC`,
            [toMysqlDateTime(now)]
        );

        const chainCache = new Map();
        const actions = [];

        for (const leg of openLegs) {
            const expStr = formatDateOnly(leg.expiry);
            let livePrem = null;
            if (getPremium) {
                livePrem = await getPremium(leg, expStr);
            } else {
                const key = `${leg.symbol}|${expStr}`;
                if (!chainCache.has(key)) {
                    chainCache.set(key, await fetchChain(leg.symbol, expStr).catch(() => null));
                }
                const rows = normalizeChainRows(chainCache.get(key));
                const match = rows.find((r) => Number(r.strike) === Number(leg.strike));
                if (match) livePrem = getRowPremium(match, leg.option_type);
            }

            if (livePrem == null || !(livePrem > 0)) continue;
            livePrem = round2(livePrem);

            await db.query(
                `UPDATE option_legs SET current_premium = ? WHERE id = ? AND status = 'OPEN'`,
                [livePrem, leg.id]
            );
            leg.current_premium = livePrem;

            // Only SELL legs have a 50% decay target; LONG_HEDGE_BUY legs have NO SL / NO PROFIT BOOKING.
            const isSellLeg = leg.role === "ORIGINAL_SELL" || leg.role === "REBALANCE_SELL";
            if (isSellLeg && livePrem <= Number(leg.target_premium)) {
                const res = await bookProfitAndRebalance(leg, livePrem, { ...deps, db, now, fetchChain });
                actions.push({ legId: leg.id, optionType: leg.option_type, strike: Number(leg.strike), livePrem, ...res });
            }
        }

        return { skipped: false, expiredClosed, checkedLegs: openLegs.length, actions };
    } finally {
        _monitorInFlight = false;
    }
}

async function getCycleById(cycleId, { db = pool } = {}) {
    await ensureTables(db);
    const [cycles] = await db.query(`SELECT * FROM strategy_cycles WHERE id = ?`, [Number(cycleId)]);
    if (!cycles.length) return null;
    const cycle = cycles[0];
    const [legs] = await db.query(`SELECT * FROM option_legs WHERE cycle_id = ? ORDER BY id ASC`, [cycle.id]);
    const lotSize = await resolveLotSize(cycle.symbol);
    return mapCycleRow(cycle, legs, lotSize);
}

async function getActiveCycle(symbol = null, { db = pool, now = new Date() } = {}) {
    await ensureTables(db);
    await closeCycleIfExpired({ db, now });
    const params = [];
    let sql = `SELECT * FROM strategy_cycles WHERE status = 'ACTIVE'`;
    if (symbol) {
        sql += ` AND symbol = ?`;
        params.push(String(symbol).toUpperCase());
    }
    sql += ` ORDER BY id DESC LIMIT 1`;
    const [rows] = await db.query(sql, params);
    if (!rows.length) return null;
    const cycle = rows[0];
    const [legs] = await db.query(`SELECT * FROM option_legs WHERE cycle_id = ? ORDER BY id ASC`, [cycle.id]);
    const lotSize = await resolveLotSize(cycle.symbol);
    return mapCycleRow(cycle, legs, lotSize);
}

async function listCycles(symbol = null, limit = 10, { db = pool } = {}) {
    await ensureTables(db);
    await closeCycleIfExpired({ db });
    const params = [];
    let sql = `SELECT * FROM strategy_cycles`;
    if (symbol) {
        sql += ` WHERE symbol = ?`;
        params.push(String(symbol).toUpperCase());
    }
    sql += ` ORDER BY id DESC LIMIT ?`;
    params.push(Math.min(50, Math.max(1, Number(limit) || 10)));
    const [cycles] = await db.query(sql, params);
    if (!cycles.length) return [];

    const ids = cycles.map((c) => c.id);
    const [allLegs] = await db.query(
        `SELECT * FROM option_legs WHERE cycle_id IN (?) ORDER BY id ASC`,
        [ids]
    );
    const byCycle = new Map();
    for (const l of allLegs) {
        if (!byCycle.has(l.cycle_id)) byCycle.set(l.cycle_id, []);
        byCycle.get(l.cycle_id).push(l);
    }
    const out = [];
    for (const c of cycles) {
        const lotSize = await resolveLotSize(c.symbol);
        out.push(mapCycleRow(c, byCycle.get(c.id) || [], lotSize));
    }
    return out;
}

module.exports = {
    ensureTables,
    nextMonday11AM,
    getNextWeeklyExpiry,
    getThisMonthLastWeeklyExpiry,
    findStrikeNearDelta,
    findStrikeNearPremium,
    executeTuesdayRoll,
    bookProfitAndRebalance,
    monitorOpenLegs,
    closeCycleIfExpired,
    getActiveCycle,
    getCycleById,
    listCycles,
    toMysqlDateTime,
};
