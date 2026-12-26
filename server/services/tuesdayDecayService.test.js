import { describe, it, expect } from "vitest";
import svc from "./tuesdayDecayService.js";

/**
 * Lightweight in-memory mock matching the exact SQL queries issued by tuesdayDecayService.js.
 */
function createMockDb() {
    let nextCycleId = 1;
    let nextLegId = 1;
    const cycles = [];
    const legs = [];

    return {
        cycles,
        legs,
        async query(sql, params = []) {
            const s = sql.replace(/\s+/g, " ").trim();
            if (/^CREATE TABLE/i.test(s)) return [{ affectedRows: 0 }];

            if (/^UPDATE strategy_cycles SET status = 'COMPLETED' WHERE status = 'ACTIVE' AND ends_at <= \?/i.test(s)) {
                const cutoff = new Date(params[0].replace(" ", "T") + "Z");
                let changed = 0;
                for (const c of cycles) {
                    if (c.status === "ACTIVE" && new Date(c.ends_at.replace(" ", "T") + "Z") <= cutoff) {
                        c.status = "COMPLETED";
                        changed++;
                    }
                }
                return [{ affectedRows: changed }];
            }

            if (/^UPDATE strategy_cycles SET status = 'COMPLETED' WHERE id = \?/i.test(s)) {
                const c = cycles.find((x) => x.id === params[0]);
                if (c) c.status = "COMPLETED";
                return [{ affectedRows: c ? 1 : 0 }];
            }

            if (/^INSERT INTO strategy_cycles/i.test(s)) {
                const row = {
                    id: nextCycleId++,
                    symbol: params[0],
                    started_at: params[1],
                    ends_at: params[2],
                    status: "ACTIVE",
                    created_at: new Date(),
                };
                cycles.push(row);
                return [{ insertId: row.id }];
            }

            if (/^SELECT \* FROM strategy_cycles WHERE id = \?/i.test(s)) {
                return [cycles.filter((x) => x.id === Number(params[0]))];
            }

            if (/^SELECT \* FROM strategy_cycles WHERE status = 'ACTIVE'(?: AND symbol = \?)? ORDER BY id DESC LIMIT 1/i.test(s)) {
                const symFilter = params[0] ? String(params[0]).toUpperCase() : null;
                const matched = cycles
                    .filter((x) => x.status === "ACTIVE" && (!symFilter || x.symbol === symFilter))
                    .sort((a, b) => b.id - a.id)
                    .slice(0, 1);
                return [matched];
            }

            if (/^INSERT INTO option_legs \(cycle_id, option_type, strike, expiry, lots, entry_premium, target_premium, current_premium, status, role\)\s+VALUES \(\?, \?, \?, \?, 1, \?, 0, \?, 'OPEN', 'LONG_HEDGE_BUY'\)/i.test(s)) {
                const row = {
                    id: nextLegId++,
                    cycle_id: params[0],
                    option_type: params[1],
                    strike: params[2],
                    expiry: params[3],
                    lots: 1,
                    entry_premium: params[4],
                    target_premium: 0,
                    current_premium: params[5],
                    status: "OPEN",
                    role: "LONG_HEDGE_BUY",
                    parent_leg_id: null,
                    booked_at: null,
                    created_at: new Date(),
                };
                legs.push(row);
                return [{ insertId: row.id }];
            }

            if (/^INSERT INTO option_legs \(cycle_id, option_type, strike, expiry, lots, entry_premium, target_premium, current_premium, status, role\)/i.test(s)) {
                const row = {
                    id: nextLegId++,
                    cycle_id: params[0],
                    option_type: params[1],
                    strike: params[2],
                    expiry: params[3],
                    lots: 1,
                    entry_premium: params[4],
                    target_premium: params[5],
                    current_premium: params[6],
                    status: "OPEN",
                    role: "ORIGINAL_SELL",
                    parent_leg_id: null,
                    booked_at: null,
                    created_at: new Date(),
                };
                legs.push(row);
                return [{ insertId: row.id }];
            }

            if (/^INSERT INTO option_legs \(cycle_id, option_type, strike, expiry, lots, entry_premium, target_premium, current_premium, status, role, booked_at\)/i.test(s)) {
                const row = {
                    id: nextLegId++,
                    cycle_id: params[0],
                    option_type: params[1],
                    strike: params[2],
                    expiry: params[3],
                    lots: 1,
                    entry_premium: params[4],
                    target_premium: 0,
                    current_premium: params[5],
                    status: "CLOSED",
                    role: "BUYBACK_CLOSE",
                    parent_leg_id: null,
                    booked_at: params[6],
                    created_at: new Date(),
                };
                legs.push(row);
                return [{ insertId: row.id }];
            }

            if (/^INSERT INTO option_legs \(cycle_id, option_type, strike, expiry, lots, entry_premium, target_premium, current_premium, status, role, parent_leg_id\)/i.test(s)) {
                const row = {
                    id: nextLegId++,
                    cycle_id: params[0],
                    option_type: params[1],
                    strike: params[2],
                    expiry: params[3],
                    lots: 2,
                    entry_premium: params[4],
                    target_premium: params[5],
                    current_premium: params[6],
                    status: "OPEN",
                    role: "REBALANCE_SELL",
                    parent_leg_id: params[7],
                    booked_at: null,
                    created_at: new Date(),
                };
                legs.push(row);
                return [{ insertId: row.id }];
            }

            if (/^SELECT \* FROM option_legs WHERE cycle_id = \? ORDER BY id ASC/i.test(s)) {
                return [legs.filter((l) => l.cycle_id === Number(params[0])).sort((a, b) => a.id - b.id)];
            }

            if (/^SELECT \* FROM option_legs WHERE cycle_id = \? AND option_type = \? AND status = 'OPEN'/i.test(s)) {
                const onlySells = /role IN \('ORIGINAL_SELL', 'REBALANCE_SELL'\)/i.test(s);
                return [
                    legs
                        .filter((l) => {
                            if (l.cycle_id !== Number(params[0]) || l.option_type !== params[1] || l.status !== "OPEN") return false;
                            if (onlySells && l.role !== "ORIGINAL_SELL" && l.role !== "REBALANCE_SELL") return false;
                            return true;
                        })
                        .sort((a, b) => b.id - a.id)
                        .slice(0, 1),
                ];
            }

            if (/^UPDATE option_legs SET status = 'BOOKED', current_premium = \?, booked_at = \? WHERE id = \? AND status = 'OPEN'/i.test(s)) {
                const leg = legs.find((l) => l.id === Number(params[2]) && l.status === "OPEN");
                if (!leg) return [{ affectedRows: 0 }];
                leg.status = "BOOKED";
                leg.current_premium = params[0];
                leg.booked_at = params[1];
                return [{ affectedRows: 1 }];
            }

            if (/^UPDATE option_legs SET current_premium = \? WHERE id = \? AND status = 'OPEN'/i.test(s)) {
                const leg = legs.find((l) => l.id === Number(params[1]) && l.status === "OPEN");
                if (!leg) return [{ affectedRows: 0 }];
                leg.current_premium = params[0];
                return [{ affectedRows: 1 }];
            }

            if (/^SELECT l\.\*, c\.symbol, c\.ends_at FROM option_legs l/i.test(s)) {
                const nowMs = new Date(params[0].replace(" ", "T") + "Z").getTime();
                const out = [];
                for (const l of legs) {
                    if (l.status !== "OPEN") continue;
                    const c = cycles.find((x) => x.id === l.cycle_id);
                    if (!c || c.status !== "ACTIVE") continue;
                    if (new Date(c.ends_at.replace(" ", "T") + "Z").getTime() <= nowMs) continue;
                    out.push({ ...l, symbol: c.symbol, ends_at: c.ends_at });
                }
                return [out];
            }

            throw new Error(`Unhandled mock SQL: ${s}`);
        },
    };
}

const sampleChain = (expiry) => ({
    spotPrice: 25000,
    expiries: ["2026-11-17", "2026-11-24"],
    expiry,
    chain: [
        { strike: 24500, ce_ltp: 580, ce_delta: 0.78, pe_ltp: 50, pe_delta: -0.22 },
        { strike: 24650, ce_ltp: 450, ce_delta: 0.68, pe_ltp: 60, pe_delta: -0.26 },
        { strike: 24750, ce_ltp: 360, ce_delta: 0.60, pe_ltp: 100, pe_delta: -0.30 },
        { strike: 25000, ce_ltp: 200, ce_delta: 0.50, pe_ltp: 180, pe_delta: -0.50 },
        { strike: 25250, ce_ltp: 120, ce_delta: 0.30, pe_ltp: 340, pe_delta: -0.60 },
        { strike: 25400, ce_ltp: 75, ce_delta: 0.22, pe_ltp: 480, pe_delta: -0.72 },
    ],
});

describe("tuesdayDecayService (exact weekly 0.3-delta strangle rules)", () => {
    it("computes next Monday 11:00 AM IST cutoff correctly", () => {
        // Tuesday 2026-11-10 15:30 IST = 2026-11-10T10:00:00Z
        const tue = new Date("2026-11-10T10:00:00Z");
        const mon = svc.nextMonday11AM(tue);
        // Monday 2026-11-16 11:00 IST = 2026-11-16T05:30:00Z
        expect(mon.toISOString()).toBe("2026-11-16T05:30:00.000Z");
    });

    it("executes Tuesday roll with 2 ORIGINAL_SELL (next Tue) + 2 LONG_HEDGE_BUY (month last, OPEN, no SL/target)", async () => {
        const db = createMockDb();
        const now = new Date("2026-11-10T10:00:00Z");
        const cycle = await svc.executeTuesdayRoll("NIFTY", {
            db,
            now,
            fetchChain: async (_sym, exp) => sampleChain(exp || "2026-11-17"),
        });
        expect(cycle.status).toBe("ACTIVE");
        expect(cycle.endsAt).toBe("2026-11-16T05:30:00.000Z");
        expect(cycle.legs.length).toBe(4);

        const sells = cycle.legs.filter((l) => l.role === "ORIGINAL_SELL");
        const buys = cycle.legs.filter((l) => l.role === "LONG_HEDGE_BUY");
        expect(sells.length).toBe(2);
        expect(buys.length).toBe(2);

        const ceSell = sells.find((l) => l.optionType === "CE");
        const peSell = sells.find((l) => l.optionType === "PE");
        expect(ceSell.strike).toBe(25250);
        expect(ceSell.expiry).toBe("2026-11-17");
        expect(ceSell.targetPremium).toBe(60); // 50% of 120
        expect(peSell.strike).toBe(24750);
        expect(peSell.targetPremium).toBe(50); // 50% of 100

        for (const bl of buys) {
            expect(bl.status).toBe("OPEN");
            expect(bl.expiry).toBe("2026-11-24");
            expect(bl.targetPremium).toBe(0);
        }
    });

    it("books PE at 50%, leaves CE target UNCHANGED, prefers slightly higher premium >= opp/2, and sets new target = 50% of triggering original premium", async () => {
        const db = createMockDb();
        const tue = new Date("2026-11-10T10:00:00Z");
        await svc.executeTuesdayRoll("NIFTY", {
            db,
            now: tue,
            fetchChain: async (_sym, exp) => sampleChain(exp || "2026-11-17"),
        });

        const ceOrig = db.legs.find((l) => l.role === "ORIGINAL_SELL" && l.option_type === "CE");
        const peOrig = db.legs.find((l) => l.role === "ORIGINAL_SELL" && l.option_type === "PE");

        // Wed: CE jumps to 200 (opp/2 = 100), PE decayed to 48 (<= 50 target!).
        // Strikes near 100: ₹97 vs ₹103 -> MUST prefer slightly higher ₹103!
        const wed = new Date("2026-11-11T05:30:00Z");
        const wedChain = {
            spotPrice: 25000,
            expiries: ["2026-11-17", "2026-11-24"],
            chain: [
                { strike: 24700, pe_ltp: 97 },
                { strike: 24750, pe_ltp: 103 },
                { strike: 25250, ce_ltp: 200 },
            ],
        };
        const res = await svc.monitorOpenLegs({
            db,
            now: wed,
            fetchChain: async () => wedChain,
            getLivePremium: async (leg) => {
                if (leg.role === "LONG_HEDGE_BUY") return 150;
                return leg.option_type === "CE" ? 200 : 48;
            },
        });
        expect(res.actions.length).toBe(1);
        expect(res.actions[0].booked).toBe(true);
        expect(res.actions[0].rebalanced).toBe(true);

        // Opposite CE target MUST stay completely unchanged (60)!
        expect(ceOrig.target_premium).toBe(60);
        expect(ceOrig.status).toBe("OPEN");

        // LONG_HEDGE_BUY legs MUST stay OPEN (no SL / no profit booking)!
        const longBuys = db.legs.filter((l) => l.role === "LONG_HEDGE_BUY");
        expect(longBuys.every((l) => l.status === "OPEN")).toBe(true);

        // PE booked + new 2-lot PE rebalance leg picks slightly higher ₹103 (NOT ₹97)
        // AND new target = 50% of TRIGGERING PE's ORIGINAL premium (100 * 0.5 = ₹50, NOT 103 * 0.5 = ₹51.50)!
        expect(peOrig.status).toBe("BOOKED");
        const reb = db.legs.find((l) => l.role === "REBALANCE_SELL");
        expect(reb).toBeTruthy();
        expect(reb.lots).toBe(2);
        expect(reb.strike).toBe(24750);
        expect(reb.entry_premium).toBe(103);
        expect(reb.target_premium).toBe(50);
        expect(reb.parent_leg_id).toBe(peOrig.id);
    });

    it("guards idempotency: executeTuesdayRoll returns existing ACTIVE cycle instead of duplicating", async () => {
        const db = createMockDb();
        const tue = new Date("2026-11-10T10:00:00Z");
        const c1 = await svc.executeTuesdayRoll("NIFTY", {
            db,
            now: tue,
            fetchChain: async (_sym, exp) => sampleChain(exp || "2026-11-17"),
        });
        const c2 = await svc.executeTuesdayRoll("NIFTY", {
            db,
            now: new Date("2026-11-10T10:20:00Z"),
            fetchChain: async (_sym, exp) => sampleChain(exp || "2026-11-17"),
        });
        expect(c2.id).toBe(c1.id);
        expect(db.cycles.length).toBe(1);
        expect(db.legs.length).toBe(4);
    });

    it("guards idempotency: duplicate bookProfitAndRebalance call does NOT double-rebalance", async () => {
        const db = createMockDb();
        const tue = new Date("2026-11-10T10:00:00Z");
        await svc.executeTuesdayRoll("NIFTY", {
            db,
            now: tue,
            fetchChain: async (_sym, exp) => sampleChain(exp || "2026-11-17"),
        });
        const peOrig = db.legs.find((l) => l.role === "ORIGINAL_SELL" && l.option_type === "PE");
        const r1 = await svc.bookProfitAndRebalance(peOrig, 45, { db, now: new Date("2026-11-11T06:00:00Z"), fetchChain: async () => sampleChain("2026-11-17") });
        const r2 = await svc.bookProfitAndRebalance(peOrig, 45, { db, now: new Date("2026-11-11T06:00:00Z"), fetchChain: async () => sampleChain("2026-11-17") });
        expect(r1.booked).toBe(true);
        expect(r2.booked).toBe(false);
        expect(r2.reason).toBe("already_booked");
        expect(db.legs.filter((l) => l.role === "REBALANCE_SELL").length).toBe(1);
    });

    it("skips rebalance if opposite leg is already BOOKED (simultaneous hit)", async () => {
        const db = createMockDb();
        await svc.executeTuesdayRoll("NIFTY", {
            db,
            now: new Date("2026-11-10T10:00:00Z"),
            fetchChain: async (_sym, exp) => sampleChain(exp || "2026-11-17"),
        });
        const ceOrig = db.legs.find((l) => l.role === "ORIGINAL_SELL" && l.option_type === "CE");
        const peOrig = db.legs.find((l) => l.role === "ORIGINAL_SELL" && l.option_type === "PE");
        ceOrig.status = "BOOKED";

        const res = await svc.bookProfitAndRebalance(peOrig, 40, {
            db,
            now: new Date("2026-11-11T06:00:00Z"),
            fetchChain: async () => sampleChain("2026-11-17"),
        });
        expect(res.booked).toBe(true);
        expect(res.rebalanced).toBe(false);
        expect(res.reason).toBe("no_open_opposite_leg");
    });

    it("refuses rebalances after Monday 11:00 AM IST cutoff and marks cycle COMPLETED", async () => {
        const db = createMockDb();
        await svc.executeTuesdayRoll("NIFTY", {
            db,
            now: new Date("2026-11-10T10:00:00Z"),
            fetchChain: async (_sym, exp) => sampleChain(exp || "2026-11-17"),
        });
        const peOrig = db.legs.find((l) => l.role === "ORIGINAL_SELL" && l.option_type === "PE");
        const afterCutoff = new Date("2026-11-16T05:31:00Z"); // Monday 11:01 AM IST
        const res = await svc.bookProfitAndRebalance(peOrig, 20, {
            db,
            now: afterCutoff,
            fetchChain: async () => sampleChain("2026-11-17"),
        });
        expect(res.booked).toBe(false);
        expect(res.reason).toBe("cycle_expired");
        expect(db.cycles[0].status).toBe("COMPLETED");
    });

    it("prefers slightly higher strike when exact target unavailable, and logs deviation when large", () => {
        const warnings = [];
        const picked = svc.findStrikeNearPremium({
            rows: [{ strike: 24500, pe_ltp: 97 }, { strike: 24650, pe_ltp: 103 }],
            optionType: "PE",
            targetPremium: 100,
            preferHigher: true,
            logger: { warn: (m) => warnings.push(m) },
        });
        expect(picked.strike).toBe(24650);
        expect(picked.premium).toBe(103);
        expect(picked.deviation).toBe(3);
        expect(warnings.length).toBe(0);

        const pickedFar = svc.findStrikeNearPremium({
            rows: [{ strike: 24500, pe_ltp: 50 }, { strike: 24650, pe_ltp: 90 }],
            optionType: "PE",
            targetPremium: 62,
            preferHigher: true,
            logger: { warn: (m) => warnings.push(m) },
        });
        expect(pickedFar.strike).toBe(24650);
        expect(pickedFar.deviation).toBe(28);
        expect(warnings.length).toBe(1);
    });
});
