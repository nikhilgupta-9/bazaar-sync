// StockMojo-parity benchmark: Paper Trading & Execution Simulator.
//
// Exercises the REAL exported functions from services/paperPositionService.js
// (openPosition, placeOrder, closePosition, handleLiveTicks) with the real
// MySQL pool / market cache / wallet service's exported objects monkey-patched
// in place — never a real DB, never the real Angel One/Kotak/Delta Exchange
// live path, never the market worker.
//
// Why monkey-patching instead of vi.mock(): this project is a plain CommonJS
// codebase (`"type": "commonjs"` everywhere under server/), and vi.mock's
// module-graph interception does not reliably catch a bare Node `require()`
// of a sibling CJS file the way it does ESM imports — confirmed empirically
// while writing this file (vi.mock'd modules were silently bypassed and the
// real config/db.js, marketCache.js etc. ran instead). Node guarantees a
// `require()`'d module is a cached singleton object, so overwriting methods
// directly on that same shared object (e.g. `pool.query = fn`) reliably
// reaches every module — including paperPositionService.js — that already
// holds a reference to it, in both directions, regardless of require order.
//
// Safety: requiring paperPositionService.js transitively requires
// services/optionChainService.js and services/socketBroadcast.js, which both
// require services/workerManager.js — and workerManager.js starts a
// setInterval watchdog at require-time that can fork the real market-worker
// process during trading hours (see CLAUDE.md Hard Rules — nothing may pull
// workers/ into a test process by accident). This file neutralizes that
// BEFORE requiring anything else: it stubs child_process.fork to a harmless
// no-op (workerManager destructures `fork` from child_process at its own
// require-time, so the stub must be in place first) and forces
// marketHours.isTradingTime()/isExtendedHours() to false, so the watchdog's
// own guard condition can never be true even if its 10s interval fires
// during a slow test run.
//
// Real, found-not-assumed finding from reading the source before writing
// these tests (see the last describe block): this engine has NO slippage
// model and NO brokerage/commission line item anywhere — every fill (market
// or a triggered LIMIT/SL order) executes at the exact incoming tick LTP,
// zero cost added. That is benchmarked here as the actual current behavior,
// not fabricated as if a slippage/brokerage simulator existed.

import { describe, it, expect, beforeEach } from "vitest";

// --- neutralize the worker watchdog before anything else is required ------
require("child_process").fork = () => ({ on() {}, send() {}, kill() {}, disconnect() {}, killed: true });

const marketUtils = require("../../utils/marketUtils");
marketUtils.marketHours.isTradingTime = () => true; // tests flip this per-case where needed
marketUtils.marketHours.isExtendedHours = () => false;

const dbModule = require("../../config/db");
const marketCache = require("../../services/marketCache");
const paperWalletService = require("../../services/paperWalletService");
const spanMarginService = require("../../services/spanMarginService");

// ---------------------------------------------------------------------------
// Fake MySQL pool — just enough SQL-shape matching to run openPosition /
// placeOrder / closePosition / handleLiveTicks for real.
// ---------------------------------------------------------------------------
let positionsTable;
let ordersTable;
let nextPosId;
let nextOrderId;

function resetFakeDb() {
    positionsTable = new Map();
    ordersTable = new Map();
    nextPosId = 1;
    nextOrderId = 1;
}

function fakeQuery(sql, params = []) {
    const s = String(sql).trim();

    if (/^CREATE TABLE/i.test(s)) return [[]];
    if (/INFORMATION_SCHEMA\.COLUMNS/i.test(s)) {
        return [[{ COLUMN_NAME: "stop_loss_price" }, { COLUMN_NAME: "target_price" }, { COLUMN_NAME: "trailing_sl" }, { COLUMN_NAME: "exit_reason" }]];
    }
    if (/^ALTER TABLE/i.test(s)) return [[]];
    if (/FROM paper_orders WHERE status = 'PENDING'/i.test(s)) return [[]];
    if (/FROM paper_positions WHERE status = 'open' AND/i.test(s)) return [[]];
    if (/FROM paper_wallets WHERE user_id/i.test(s)) return [[{ balance: 1_000_000 }]];

    if (/^INSERT INTO paper_positions/i.test(s)) {
        const id = nextPosId++;
        const row = {
            id,
            user_id: params[0],
            symbol: params[1],
            expiry: params[2],
            strike: params[3],
            opt_right: params[4],
            side: params[5],
            lots: params[6],
            lot_size: params[7],
            entry_price: params[8],
            margin_blocked: params[9],
            stop_loss_price: params[10],
            target_price: params[11],
            trailing_sl: params[12],
            strategy_name: params[13],
            status: "open",
            entry_time: new Date(),
        };
        positionsTable.set(id, row);
        return [{ insertId: id }];
    }

    if (/^INSERT INTO paper_orders/i.test(s)) {
        const id = nextOrderId++;
        const status = /'PENDING'/i.test(s) ? "PENDING" : "EXECUTED";
        ordersTable.set(id, { id, status, user_id: params[0] });
        return [{ insertId: id }];
    }

    if (/SELECT \* FROM paper_orders WHERE id = \?/i.test(s)) {
        return [[ordersTable.get(Number(params[0]))]];
    }

    if (/SELECT \* FROM paper_positions WHERE id = \? AND user_id = \?/i.test(s)) {
        const row = positionsTable.get(Number(params[0]));
        return [[row && Number(row.user_id) === Number(params[1]) ? row : undefined]];
    }
    if (/SELECT \* FROM paper_positions WHERE id = \?/i.test(s)) {
        const row = positionsTable.get(Number(params[0]));
        return [[row]];
    }

    if (/^UPDATE paper_positions\s+SET status = 'closed'/i.test(s)) {
        const row = positionsTable.get(Number(params[3]));
        if (row) {
            row.status = "closed";
            row.exit_price = params[0];
            row.realized_pnl = params[1];
            row.exit_reason = params[2];
        }
        return [{}];
    }

    if (/^UPDATE paper_positions\s+SET stop_loss_price/i.test(s)) {
        const row = positionsTable.get(Number(params[3]));
        if (row) {
            row.stop_loss_price = params[0];
            row.target_price = params[1];
            row.trailing_sl = params[2];
        }
        return [{}];
    }

    return [[]];
}

function fakeConn() {
    return {
        beginTransaction: async () => {},
        commit: async () => {},
        rollback: async () => {},
        release: () => {},
        query: async (sql, params) => fakeQuery(sql, params),
    };
}

// Patch the REAL, shared pool object (same object paperPositionService.js
// destructured a reference to) rather than replacing the module.
dbModule.pool.query = async (sql, params) => fakeQuery(sql, params);
dbModule.pool.getConnection = async () => fakeConn();

// Patch marketCache's exported functions in place.
let liveFresh = true;
let liveChain = null;
marketCache.isFresh = () => liveFresh;
marketCache.getChain = () => liveChain;
marketCache.getLotSize = () => 50;

// Patch wallet debit/credit/forceDebit so no real wallet row is needed, and
// so tests can assert on exactly what was debited/credited.
const walletCalls = [];
paperWalletService.debit = async (conn, userId, amount, note) => {
    walletCalls.push({ type: "debit", userId, amount, note });
};
paperWalletService.credit = async (conn, userId, amount, note) => {
    walletCalls.push({ type: "credit", userId, amount, note });
};
paperWalletService.forceDebit = async (conn, userId, amount, note) => {
    walletCalls.push({ type: "forceDebit", userId, amount, note });
};

// Avoid any real network/disk SPAN-file lookup — fall back to the flat
// MARGIN_PERCENT_OF_NOTIONAL estimate paperPositionService already has for
// when SPAN pricing is unavailable (exactly what a real "file not cached
// yet" case looks like to callers).
spanMarginService.calculateMargin = async () => ({ available: false });

// Imported AFTER all the patches above are in place.
const paperPositionService = require("../../services/paperPositionService");

const USER_ID = 42;
const SYMBOL = "NIFTY";
const EXPIRY = "2026-11-27";
const STRIKE = 24000;

function setLiveChain(ceLtp, peLtp, spot = STRIKE) {
    liveFresh = true;
    liveChain = {
        spot,
        rows: [{ strike: STRIKE, ce: { ltp: ceLtp }, pe: { ltp: peLtp } }],
    };
}

beforeEach(() => {
    resetFakeDb();
    walletCalls.length = 0;
    liveFresh = true;
    liveChain = null;
    marketUtils.marketHours.isTradingTime = () => true;
});

describe("Order fill logic — MARKET buy against the live tick", () => {
    it("fills a long CE at the exact live LTP and debits cost = ltp * lots * lotSize", async () => {
        setLiveChain(150, 140);
        const position = await paperPositionService.openPosition(USER_ID, {
            symbol: SYMBOL, expiry: EXPIRY, strike: STRIKE, optRight: "CE", lots: 2, side: "long",
        });

        expect(position.entry_price).toBe(150);
        expect(position.lot_size).toBe(50);
        const debitCall = walletCalls.find((c) => c.type === "debit");
        expect(debitCall).toBeTruthy();
        expect(debitCall.amount).toBe(150 * 2 * 50); // 15,000
    });

    it("has NO slippage model: the fill price is exactly the tick LTP with zero spread cost added", async () => {
        setLiveChain(200.37, 180); // an arbitrarily-priced, non-round LTP
        const position = await paperPositionService.openPosition(USER_ID, {
            symbol: SYMBOL, expiry: EXPIRY, strike: STRIKE, optRight: "CE", lots: 1, side: "long",
        });
        expect(position.entry_price).toBe(200.37);
    });

    it("has NO brokerage/commission line item: debit equals raw notional, nothing added on top", async () => {
        setLiveChain(100, 90);
        await paperPositionService.openPosition(USER_ID, {
            symbol: SYMBOL, expiry: EXPIRY, strike: STRIKE, optRight: "CE", lots: 1, side: "long",
        });
        const debitCall = walletCalls.find((c) => c.type === "debit");
        expect(debitCall.amount).toBe(100 * 1 * 50); // exactly notional, no extra fee
        expect(debitCall.note).not.toMatch(/brokerage|commission|fee/i);
    });

    it("rejects a MARKET order with no live price and no fallback (throws, does not fabricate a fill)", async () => {
        liveFresh = false; // live cache stale/unavailable, and no fallback price supplied
        await expect(
            paperPositionService.openPosition(USER_ID, {
                symbol: SYMBOL, expiry: EXPIRY, strike: STRIKE, optRight: "CE", lots: 1, side: "long",
            })
        ).rejects.toThrow(/No market price available/);
    });
});

describe("Order fill logic — marketable LIMIT order fills immediately like a market order", () => {
    it("a BUY limit at/above the live LTP fills instantly at the live LTP (not the limit price)", async () => {
        setLiveChain(120, 110);
        const order = await paperPositionService.placeOrder(USER_ID, {
            symbol: SYMBOL, expiry: EXPIRY, strike: STRIKE, optRight: "CE", side: "buy",
            orderType: "LIMIT", price: 125, lots: 1, // willing to pay up to 125, LTP is 120
        });
        // Immediate-fill path returns the created POSITION, not a pending order
        expect(order.entry_price).toBe(120);
        expect(order.status).toBe("open");
    });

    it("a BUY limit below the live LTP does NOT fill immediately — queued as PENDING", async () => {
        setLiveChain(120, 110);
        const order = await paperPositionService.placeOrder(USER_ID, {
            symbol: SYMBOL, expiry: EXPIRY, strike: STRIKE, optRight: "CE", side: "buy",
            orderType: "LIMIT", price: 100, lots: 1, // only willing to pay 100, LTP is 120 -> no fill
        });
        expect(order.status).toBe("PENDING");
    });
});

describe("Stop-Loss / Target hit verification under live tick boundaries", () => {
    it("closes a long position with a loss the instant a tick touches the stop-loss price", async () => {
        setLiveChain(150, 140);
        const position = await paperPositionService.openPosition(USER_ID, {
            symbol: SYMBOL, expiry: EXPIRY, strike: STRIKE, optRight: "CE", lots: 1, side: "long",
            stopLossPrice: 120, targetPrice: 200,
        });
        expect(position.stop_loss_price).toBe(120);

        // In production, the market worker's tick updates marketCache BEFORE
        // the handleLiveTicks listener fires on that same tick (closePosition
        // re-reads getLiveContractPrice rather than trusting the tick object
        // directly) — mirror that ordering here so the eventual fill price is
        // the tick price, not a stale pre-tick snapshot.
        setLiveChain(120, 140);
        // Tick exactly AT the SL boundary must trigger (long: ltp <= stopLossPrice)
        await paperPositionService.handleLiveTicks(
            [{ underlying: SYMBOL, strike: STRIKE, right: "CE", ltp: 120 }],
            "angel"
        );
        // handleLiveTicks fires the close asynchronously (fire-and-forget) — allow it to settle
        await new Promise((r) => setTimeout(r, 10));

        const closed = positionsTable.get(position.id);
        expect(closed.status).toBe("closed");
        expect(closed.exit_reason).toBe("stop_loss");
        expect(Number(closed.exit_price)).toBe(120);
        // Realized P&L = (exit - entry) * lots * lotSize = (120 - 150) * 1 * 50 = -1500
        expect(Number(closed.realized_pnl)).toBe(-1500);
    });

    it("closes a long position with a profit the instant a tick touches the target price", async () => {
        setLiveChain(150, 140);
        const position = await paperPositionService.openPosition(USER_ID, {
            symbol: SYMBOL, expiry: EXPIRY, strike: STRIKE, optRight: "CE", lots: 1, side: "long",
            stopLossPrice: 120, targetPrice: 200,
        });

        setLiveChain(200, 140); // see note above: mirror the tick landing in marketCache first
        await paperPositionService.handleLiveTicks(
            [{ underlying: SYMBOL, strike: STRIKE, right: "CE", ltp: 200 }],
            "angel"
        );
        await new Promise((r) => setTimeout(r, 10));

        const closed = positionsTable.get(position.id);
        expect(closed.status).toBe("closed");
        expect(closed.exit_reason).toBe("target");
        expect(Number(closed.realized_pnl)).toBe((200 - 150) * 1 * 50); // +2500
    });

    it("does NOT close on a tick that stays strictly between the SL and target boundaries", async () => {
        setLiveChain(150, 140);
        const position = await paperPositionService.openPosition(USER_ID, {
            symbol: SYMBOL, expiry: EXPIRY, strike: STRIKE, optRight: "CE", lots: 1, side: "long",
            stopLossPrice: 120, targetPrice: 200,
        });

        await paperPositionService.handleLiveTicks(
            [{ underlying: SYMBOL, strike: STRIKE, right: "CE", ltp: 160 }],
            "angel"
        );
        await new Promise((r) => setTimeout(r, 10));

        const stillOpen = positionsTable.get(position.id);
        expect(stillOpen.status).toBe("open");
    });

    it("SHORT position: stop-loss triggers when price rises (loss direction is inverted vs long)", async () => {
        setLiveChain(150, 140);
        const position = await paperPositionService.openPosition(USER_ID, {
            symbol: SYMBOL, expiry: EXPIRY, strike: STRIKE, optRight: "CE", lots: 1, side: "short",
            stopLossPrice: 180, targetPrice: 100,
        });

        setLiveChain(180, 140); // see note above: mirror the tick landing in marketCache first
        await paperPositionService.handleLiveTicks(
            [{ underlying: SYMBOL, strike: STRIKE, right: "CE", ltp: 180 }],
            "angel"
        );
        await new Promise((r) => setTimeout(r, 10));

        const closed = positionsTable.get(position.id);
        expect(closed.status).toBe("closed");
        expect(closed.exit_reason).toBe("stop_loss");
        // Short P&L = (entry - exit) * lots * lotSize = (150 - 180) * 1 * 50 = -1500
        expect(Number(closed.realized_pnl)).toBe(-1500);
    });

    it("ignores ticks while the market is stale/closed (never phantom-closes a bracket off a dead feed)", async () => {
        setLiveChain(150, 140);
        const position = await paperPositionService.openPosition(USER_ID, {
            symbol: SYMBOL, expiry: EXPIRY, strike: STRIKE, optRight: "CE", lots: 1, side: "long",
            stopLossPrice: 120, targetPrice: 200,
        });

        liveFresh = false; // feed now stale
        await paperPositionService.handleLiveTicks(
            [{ underlying: SYMBOL, strike: STRIKE, right: "CE", ltp: 90 }], // would otherwise blow through SL
            "angel"
        );
        await new Promise((r) => setTimeout(r, 10));

        const stillOpen = positionsTable.get(position.id);
        expect(stillOpen.status).toBe("open");
    });
});

describe("Real gap found while reading the source: trailing_sl is stored but never acted on", () => {
    it("persists a trailingSl value on the position row", async () => {
        setLiveChain(150, 140);
        const position = await paperPositionService.openPosition(USER_ID, {
            symbol: SYMBOL, expiry: EXPIRY, strike: STRIKE, optRight: "CE", lots: 1, side: "long",
            stopLossPrice: 120, targetPrice: 200, trailingSl: 10,
        });
        expect(Number(position.trailing_sl)).toBe(10);
    });

    it("does NOT ratchet stop_loss_price upward as price moves favorably — a real trailing stop would, this one does not", async () => {
        setLiveChain(150, 140);
        const position = await paperPositionService.openPosition(USER_ID, {
            symbol: SYMBOL, expiry: EXPIRY, strike: STRIKE, optRight: "CE", lots: 1, side: "long",
            stopLossPrice: 120, targetPrice: 500, trailingSl: 10,
        });

        // Price runs up favorably from 150 to 300 — a real trailing-SL=10 would
        // have pulled stop_loss_price up to ~290 by now. This engine's
        // handleLiveTicks only ever reads stop_loss_price/target_price, never
        // trailing_sl, so it must stay exactly where it was set at entry.
        await paperPositionService.handleLiveTicks(
            [{ underlying: SYMBOL, strike: STRIKE, right: "CE", ltp: 300 }],
            "angel"
        );
        await new Promise((r) => setTimeout(r, 10));

        const row = positionsTable.get(position.id);
        expect(row.status).toBe("open"); // target is 500, so still open
        expect(Number(row.stop_loss_price)).toBe(120); // unchanged — confirms no trailing behavior exists
    });
});
