import { describe, it, expect } from "vitest";
import { computeGreekEpc, estimateOneSigmaSpotMove } from "./epmGreekMath";

describe("computeGreekEpc", () => {
    it("matches exact Taylor-expansion formula for Call upside and downside moves", () => {
        // EPM = (0.5 * 200) + (0.5 * 0.0012 * 40000) - (19 * 2) + (10 * 1.5)
        //     = 100 + 24 - 38 + 15 = +101.00
        const up = computeGreekEpc({
            ltp: 140,
            delta: 0.5,
            gamma: 0.0012,
            theta: -19,
            vega: 10,
            deltaSpot: 200,
            daysElapsed: 2,
            deltaIvPct: 1.5,
        });
        expect(up.deltaTerm).toBe(100);
        expect(up.gammaTerm).toBe(24);
        expect(up.thetaTerm).toBe(-38);
        expect(up.vegaTerm).toBe(15);
        expect(up.epc).toBe(101);
        expect(up.projectedLtp).toBe(241);

        // Downside: delta * (-200) = -100, gamma still +24 -> -100 + 24 - 38 + 15 = -99 -> LTP 41
        const down = computeGreekEpc({
            ltp: 140,
            delta: 0.5,
            gamma: 0.0012,
            theta: 19, // positive or negative theta magnitude works identically via |Theta|
            vega: 10,
            deltaSpot: -200,
            daysElapsed: 2,
            deltaIvPct: 1.5,
        });
        expect(down.deltaTerm).toBe(-100);
        expect(down.gammaTerm).toBe(24);
        expect(down.thetaTerm).toBe(-38);
        expect(down.epc).toBe(-99);
        expect(down.projectedLtp).toBe(41);
    });

    it("handles negative Put delta and clamps projected LTP at tick floor 0.05", () => {
        const peCrash = computeGreekEpc({
            ltp: 35,
            delta: -0.45,
            gamma: 0.001,
            theta: -15,
            vega: 8,
            deltaSpot: 300,
            daysElapsed: 2,
            deltaIvPct: -2,
        });
        // (-135) + (45) - (30) + (-16) = -136 => 35 - 136 -> clamped 0.05
        expect(peCrash.epc).toBe(-136);
        expect(peCrash.projectedLtp).toBe(0.05);
    });

    it("estimates 1-sigma spot move rounded cleanly", () => {
        const move = estimateOneSigmaSpotMove({ spotPrice: 25942, atmIvPct: 12.6, days: 2 });
        expect(move).toBeGreaterThan(200);
        expect(move).toBeLessThan(280);
        expect(move % 5).toBe(0);
    });
});
