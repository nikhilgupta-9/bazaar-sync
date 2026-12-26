import { describe, it, expect } from "vitest";
import svc from "../services/tuesdayDecayAlgoService.js";

const { pickDeltaStrike, pickHedgeStrike, pickMonthLastExpiry, runTuesdayDecayLoop } = svc;

function mockChain(spot, strikes, priceFn, deltaFn) {
    return strikes.map((strike) => ({
        strike,
        underlying_price: spot,
        ce_ltp: priceFn(strike, "CE"),
        pe_ltp: priceFn(strike, "PE"),
        ce_delta: deltaFn(strike, "CE"),
        pe_delta: deltaFn(strike, "PE"),
    }));
}

describe("tuesdayDecayAlgoService", () => {
    const strikes = [24500, 24600, 24700, 24800, 24900, 25000, 25100, 25200, 25300, 25400, 25500, 25600, 25700];

    it("selects Month Last Expiry for BUY legs (matching infographic)", () => {
        expect(pickMonthLastExpiry(["2026-11-09", "2026-11-17", "2026-11-23", "2026-12-01"], "2026-11-09")).toBe("2026-11-23");
        expect(pickMonthLastExpiry(["2026-11-23", "2026-12-01", "2026-12-15", "2026-12-29"], "2026-11-23")).toBe("2026-12-29");
    });

    it("selects 0.30 Delta strikes and ₹5-₹10 OTM buy hedge", () => {
        const rows = mockChain(
            25000,
            strikes,
            (k, r) => (r === "CE" ? (k >= 25600 ? 7.5 : Math.max(10, 300 - (k - 24500) * 0.25)) : (k <= 24600 ? 8 : Math.max(10, 300 - (25500 - k) * 0.25))),
            (k, r) => (r === "CE" ? (k === 25200 ? 0.3 : k > 25200 ? 0.15 : 0.6) : (k === 24800 ? -0.3 : k < 24800 ? -0.15 : -0.6))
        );
        expect(pickDeltaStrike(rows, "CE", 0.3).strike).toBe(25200);
        expect(pickDeltaStrike(rows, "PE", 0.3).strike).toBe(24800);
        expect(pickHedgeStrike(rows, "CE", 25200, 5, 10).strike).toBeGreaterThan(25200);
        expect(pickHedgeStrike(rows, "PE", 24800, 5, 10).strike).toBeLessThan(24800);
    });

    it("books 50% decay profit, executes 2-lot roll (new target = 50% of triggering original), and stops Monday 11:00 AM", () => {
        const makeSnap = (date, time, ceSellPrice, peSellPrice) => ({
            date,
            time,
            spot: 25000,
            sellRows: [
                { strike: 24500, underlying_price: 25000, ce_ltp: 500, pe_ltp: 7, ce_delta: 0.85, pe_delta: -0.04 },
                { strike: 24800, underlying_price: 25000, ce_ltp: 280, pe_ltp: peSellPrice, ce_delta: 0.65, pe_delta: -0.3 },
                { strike: 25000, underlying_price: 25000, ce_ltp: 150, pe_ltp: 150, ce_delta: 0.5, pe_delta: -0.5 },
                { strike: 25200, underlying_price: 25000, ce_ltp: ceSellPrice, pe_ltp: 280, ce_delta: 0.3, pe_delta: -0.65 },
                { strike: 25400, underlying_price: 25000, ce_ltp: 60, pe_ltp: 450, ce_delta: 0.18, pe_delta: -0.8 },
                { strike: 25600, underlying_price: 25000, ce_ltp: 7.5, pe_ltp: 600, ce_delta: 0.04, pe_delta: -0.92 },
            ],
            buyRows: [
                { strike: 24800, underlying_price: 25000, ce_ltp: 350, pe_ltp: 130, ce_delta: 0.65, pe_delta: -0.3 },
                { strike: 25200, underlying_price: 25000, ce_ltp: 130, pe_ltp: 350, ce_delta: 0.3, pe_delta: -0.65 },
            ],
        });

        const res = runTuesdayDecayLoop({
            snapshots: [
                makeSnap("2026-12-22", "15:25:00", 100, 100), // Tue entry: sell 25200 CE @ 100, 24800 PE @ 100
                makeSnap("2026-12-23", "11:00:00", 48, 120),  // Wed: 25200 CE decayed >50% -> book profit, roll!
                makeSnap("2026-12-28", "11:00:00", 30, 60),   // Mon 11:00 AM -> stop new adjustments!
            ],
            sellExpiry: "2026-12-29",
            buyExpiry: "2027-01-05",
            symbol: "NIFTY",
            lotSize: 65,
            capitalCap: 400000,
            stopAtDate: "2026-12-28",
            stopAtHHMM: "11:00",
        });

        expect(res.exitReason).toBe("MONDAY_11AM_CUTOFF");
        expect(res.adjustments).toBe(1);
        expect(res.events.some((e) => e.step === "DECAY_50_PROFIT")).toBe(true);
        expect(res.events.some((e) => e.step === "EXECUTE_2LOT")).toBe(true);
        expect(res.events.some((e) => e.step === "MONDAY_11AM_EXIT")).toBe(true);
        const rollSell = res.legs.find((l) => l.role === "ROLL_SELL");
        expect(rollSell.decayTarget).toBe(50); // 50% of triggering CE original entry (₹100)
        expect(res.legs.every((l) => l.status === "CLOSED")).toBe(true);
    });

    it("falls back to 1-lot roll when 2-lot margin exceeds capital cap", () => {
        const makeSnap = (date, time, ceSellPrice, peSellPrice) => ({
            date,
            time,
            spot: 25000,
            sellRows: [
                { strike: 24500, underlying_price: 25000, ce_ltp: 500, pe_ltp: 8, ce_delta: 0.85, pe_delta: -0.04 },
                { strike: 24800, underlying_price: 25000, ce_ltp: 280, pe_ltp: peSellPrice, ce_delta: 0.65, pe_delta: -0.3 },
                { strike: 25200, underlying_price: 25000, ce_ltp: ceSellPrice, pe_ltp: 280, ce_delta: 0.3, pe_delta: -0.65 },
                { strike: 25400, underlying_price: 25000, ce_ltp: 60, pe_ltp: 450, ce_delta: 0.18, pe_delta: -0.8 },
                { strike: 25900, underlying_price: 25000, ce_ltp: 7.5, pe_ltp: 600, ce_delta: 0.04, pe_delta: -0.92 },
            ],
            buyRows: [
                { strike: 24800, underlying_price: 25000, ce_ltp: 350, pe_ltp: 130, ce_delta: 0.65, pe_delta: -0.3 },
                { strike: 25200, underlying_price: 25000, ce_ltp: 130, pe_ltp: 350, ce_delta: 0.3, pe_delta: -0.65 },
            ],
        });

        const res = runTuesdayDecayLoop({
            snapshots: [
                makeSnap("2026-12-22", "15:25:00", 100, 100),
                makeSnap("2026-12-23", "11:00:00", 45, 120),
                makeSnap("2026-12-28", "11:00:00", 25, 65),
            ],
            sellExpiry: "2026-12-29",
            buyExpiry: "2027-01-05",
            symbol: "NIFTY",
            lotSize: 65,
            capitalCap: 95000, // Tight cap: 2L (500pt spread x2 + PE leg) > 95k, 1L <= 95k!
            stopAtDate: "2026-12-28",
            stopAtHHMM: "11:00",
        });

        expect(res.events.some((e) => e.step === "MARGIN_EXCEEDED_2LOT")).toBe(true);
        expect(res.events.some((e) => e.step === "EXECUTE_1LOT")).toBe(true);
    });
});
