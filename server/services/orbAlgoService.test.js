import { describe, expect, it } from "vitest";
import orbAlgo from "./orbAlgoService.js";

const { detectOrbEntrySignal, simulateSpreadMtm, selectRatioLegs, aggregate1mTo5m } = orbAlgo;

// Helper: creates a 1m bar encoded with IST wall-clock in UTC seconds (matches profitHunterService)
function bar(date, hhmm, o, h, l, c, v = 100) {
    const [y, m, d] = date.split("-").map(Number);
    const [hh, mm] = hhmm.split(":").map(Number);
    const t = Math.floor(Date.UTC(y, m - 1, d, hh, mm, 0) / 1000);
    return { t, o, h, l, c, v };
}

function buildRangeBars(date, hhStart, mmStart, count, fn) {
    const out = [];
    for (let i = 0; i < count; i++) {
        const total = hhStart * 60 + mmStart + i;
        const hh = String(Math.floor(total / 60)).padStart(2, "0");
        const mm = String(total % 60).padStart(2, "0");
        const { o, h, l, c } = fn(i, `${hh}:${mm}`);
        out.push(bar(date, `${hh}:${mm}`, o, h, l, c));
    }
    return out;
}

describe("orbAlgoService", () => {
    it("aggregates 1m candles into 5m buckets anchored at 09:15 IST", () => {
        const c1m = buildRangeBars("2026-12-23", 9, 15, 10, (i) => ({
            o: 100 + i,
            h: 105 + i,
            l: 95 + i,
            c: 101 + i,
        }));
        const b5 = aggregate1mTo5m(c1m);
        expect(b5).toHaveLength(2);
        expect(b5[0].hhmm).toBe("09:15");
        expect(b5[0].o).toBe(100);
        expect(b5[0].h).toBe(109);
        expect(b5[0].l).toBe(95);
        expect(b5[0].c).toBe(105);
        expect(b5[1].hhmm).toBe("09:20");
        expect(b5[1].o).toBe(105);
        expect(b5[1].c).toBe(110);
    });

    it("selects exact 2nd OTM and 4th OTM strikes for LONG (PE) and SHORT (CE)", () => {
        const longLegs = selectRatioLegs({ side: "LONG", spot: 24012, strikeStep: 50 });
        expect(longLegs.atm).toBe(24000);
        expect(longLegs.shortLeg).toMatchObject({ action: "SELL", lots: 2, right: "PE", strike: 23900 });
        expect(longLegs.longLeg).toMatchObject({ action: "BUY", lots: 1, right: "PE", strike: 23800 });

        const shortLegs = selectRatioLegs({ side: "SHORT", spot: 52040, strikeStep: 100 });
        expect(shortLegs.atm).toBe(52000);
        expect(shortLegs.shortLeg).toMatchObject({ action: "SELL", lots: 2, right: "CE", strike: 52200 });
        expect(shortLegs.longLeg).toMatchObject({ action: "BUY", lots: 1, right: "CE", strike: 52400 });
    });

    it("triggers LONG entry after Close > PrevClose -> High Breakout -> 5m Return Inside OR -> 1m Cross Above OR High", () => {
        const date = "2026-12-23";
        const candles = [
            // 09:15–09:19 OR candle: O=24000, H=24050, L=23980, C=24040 (> prevClose 24010)
            bar(date, "09:15", 24000, 24030, 23980, 24020),
            bar(date, "09:16", 24020, 24045, 24015, 24035),
            bar(date, "09:17", 24035, 24050, 24025, 24042),
            bar(date, "09:18", 24042, 24048, 24030, 24038),
            bar(date, "09:19", 24038, 24046, 24032, 24040),
            // 09:20–09:24: breaks above 24050 at 09:21, then closes back INSIDE OR (24025) at 09:24
            bar(date, "09:20", 24040, 24049, 24030, 24048),
            bar(date, "09:21", 24048, 24075, 24045, 24070),
            bar(date, "09:22", 24070, 24072, 24035, 24040),
            bar(date, "09:23", 24040, 24042, 24020, 24030),
            bar(date, "09:24", 24030, 24035, 24018, 24025),
            // 09:25–09:26: 1m crosses back upward above 24050
            bar(date, "09:25", 24025, 24048, 24020, 24044),
            bar(date, "09:26", 24044, 24062, 24042, 24058),
        ];

        const res = detectOrbEntrySignal({
            candles1m: candles,
            prevDayLast5mClose: 24010,
            strikeStep: 50,
            crossMode: "close",
        });

        expect(res.longState.conditionMet).toBe(true);
        expect(res.longState.breakoutSeen).toBe(true);
        expect(res.longState.breakoutAt).toBe("09:21");
        expect(res.longState.returnInsideSeen).toBe(true);
        expect(res.entry).not.toBeNull();
        expect(res.entry.side).toBe("LONG");
        expect(res.entry.time).toBe("09:26");
        expect(res.entry.shortLeg.right).toBe("PE");
        expect(res.entry.shortLeg.lots).toBe(2);
        expect(res.entry.longLeg.right).toBe("PE");
        expect(res.entry.longLeg.lots).toBe(1);
    });

    it("triggers SHORT entry using exact rule: 9:15 Open < PrevClose -> Breakdown -> 5m Return Inside OR -> 1m Cross Below OR Low", () => {
        const date = "2026-12-23";
        const candles = [
            // 09:15–09:19 OR candle: O=23980 (< prevClose 24010), H=24020, L=23950, C=24000
            bar(date, "09:15", 23980, 24000, 23950, 23990),
            bar(date, "09:16", 23990, 24010, 23985, 24005),
            bar(date, "09:17", 24005, 24020, 23995, 24012),
            bar(date, "09:18", 24012, 24015, 23990, 23998),
            bar(date, "09:19", 23998, 24008, 23992, 24000),
            // 09:20–09:24: breaks below 23950 at 09:21, closes back INSIDE OR (23975) at 09:24
            bar(date, "09:20", 24000, 24002, 23955, 23960),
            bar(date, "09:21", 23960, 23962, 23930, 23938),
            bar(date, "09:22", 23938, 23970, 23935, 23965),
            bar(date, "09:23", 23965, 23980, 23960, 23972),
            bar(date, "09:24", 23972, 23985, 23968, 23975),
            // 09:25–09:26: 1m crosses downward below 23950
            bar(date, "09:25", 23975, 23978, 23952, 23956),
            bar(date, "09:26", 23956, 23958, 23940, 23944),
        ];

        const res = detectOrbEntrySignal({
            candles1m: candles,
            prevDayLast5mClose: 24010,
            strikeStep: 50,
            crossMode: "close",
        });

        expect(res.longState.conditionMet).toBe(false);
        expect(res.shortState.conditionMet).toBe(true);
        expect(res.entry).not.toBeNull();
        expect(res.entry.side).toBe("SHORT");
        expect(res.entry.time).toBe("09:26");
        expect(res.entry.shortLeg.right).toBe("CE");
        expect(res.entry.longLeg.right).toBe("CE");
    });

    it("does NOT trigger entry if price breaks out but no 5m candle returns inside OR", () => {
        const date = "2026-12-23";
        const candles = [
            bar(date, "09:15", 24000, 24020, 23980, 24015),
            bar(date, "09:16", 24015, 24025, 23990, 24018),
            bar(date, "09:17", 24018, 24030, 24000, 24022),
            bar(date, "09:18", 24022, 24035, 24010, 24025),
            bar(date, "09:19", 24025, 24030, 24012, 24028),
            // stays above 24035 for the whole 09:20-09:24 bucket
            bar(date, "09:20", 24030, 24060, 24030, 24055),
            bar(date, "09:21", 24055, 24080, 24050, 24075),
            bar(date, "09:22", 24075, 24090, 24065, 24085),
            bar(date, "09:23", 24085, 24095, 24075, 24088),
            bar(date, "09:24", 24088, 24100, 24080, 24092),
        ];

        const res = detectOrbEntrySignal({
            candles1m: candles,
            prevDayLast5mClose: 24000,
            strikeStep: 50,
        });
        expect(res.longState.breakoutSeen).toBe(true);
        expect(res.longState.returnInsideSeen).toBe(false);
        expect(res.entry).toBeNull();
    });

    it("exits BOTH legs at +15 profit target on combined ratio-spread MTM", () => {
        const date = "2026-12-23";
        const c0 = bar(date, "09:26", 24050, 24055, 24045, 24052);
        const c1 = bar(date, "09:27", 24052, 24060, 24050, 24058);
        const c2 = bar(date, "09:28", 24058, 24070, 24055, 24068);
        const entry = {
            side: "LONG",
            time: "09:26",
            t: c0.t,
            spot: 24052,
            atm: 24050,
            right: "PE",
            shortLeg: { action: "SELL", lots: 2, right: "PE", moneyness: "2nd OTM", strike: 23950 },
            longLeg: { action: "BUY", lots: 1, right: "PE", moneyness: "4th OTM", strike: 23850 },
        };
        const shortBarsMap = new Map([
            [c0.t, { price: 80 }],
            [c1.t, { price: 75 }],
            [c2.t, { price: 70 }],
        ]);
        const longBarsMap = new Map([
            [c0.t, { price: 40 }],
            [c1.t, { price: 37 }],
            [c2.t, { price: 36 }],
        ]);
        // At c2: 2*(80-70) + (36-40) = 20 - 4 = +16 >= +15 target!
        const res = simulateSpreadMtm({
            entry,
            shortBarsMap,
            longBarsMap,
            candles1m: [c0, c1, c2],
            targetPts: 15,
            stopLossPts: 15,
            lotSize: 75,
            lotMultiplier: 1,
        });
        expect(res.exit).not.toBeNull();
        expect(res.exit.reason).toBe("PROFIT_TARGET");
        expect(res.exit.mtmPts).toBe(16);
        expect(res.exit.mtmRupees).toBe(16 * 75);
    });

    it("exits BOTH legs at -15 stop loss on combined ratio-spread MTM", () => {
        const date = "2026-12-23";
        const c0 = bar(date, "09:26", 24050, 24055, 24045, 24052);
        const c1 = bar(date, "09:27", 24052, 24053, 24030, 24035);
        const entry = {
            side: "LONG",
            time: "09:26",
            t: c0.t,
            spot: 24052,
            atm: 24050,
            right: "PE",
            shortLeg: { action: "SELL", lots: 2, right: "PE", moneyness: "2nd OTM", strike: 23950 },
            longLeg: { action: "BUY", lots: 1, right: "PE", moneyness: "4th OTM", strike: 23850 },
        };
        const shortBarsMap = new Map([
            [c0.t, { price: 80 }],
            [c1.t, { price: 90 }],
        ]);
        const longBarsMap = new Map([
            [c0.t, { price: 40 }],
            [c1.t, { price: 44 }],
        ]);
        // At c1: 2*(80-90) + (44-40) = -20 + 4 = -16 <= -15 SL!
        const res = simulateSpreadMtm({
            entry,
            shortBarsMap,
            longBarsMap,
            candles1m: [c0, c1],
            targetPts: 15,
            stopLossPts: 15,
            lotSize: 75,
            lotMultiplier: 2,
        });
        expect(res.exit).not.toBeNull();
        expect(res.exit.reason).toBe("STOP_LOSS");
        expect(res.exit.mtmPts).toBe(-16);
        expect(res.exit.mtmRupees).toBe(-16 * 75 * 2);
    });
});
