import { describe, it, expect } from "vitest";
import { computeHtfLevels } from "./PdhPdlOverlay.jsx";

describe("computeHtfLevels (PDH/PDL holiday & session anchor fixes)", () => {
    it("anchors to latest real session on screen and ignores duplicate Christmas holiday bar (Dec 25)", () => {
        const daily = [
            { ymd: "2026-12-17", open: 25596.2, high: 25679.65, low: 25455.9, close: 25660.25 },
            { ymd: "2026-12-18", open: 25709.6, high: 25819.6, low: 25543.3, close: 25728.55 },
            { ymd: "2026-12-21", open: 25730.15, high: 25761.15, low: 25532.85, close: 25562.55 },
            { ymd: "2026-12-22", open: 25570.9, high: 25609.55, low: 25247.85, close: 25465.2 },
            { ymd: "2026-12-23", open: 25409.6, high: 25526.0, low: 25312.4, close: 25526.0 },
            { ymd: "2026-12-24", open: 25490.45, high: 25496.25, low: 25253.0, close: 25280.4 },
            // Duplicate holiday clone for Dec 25 Christmas Day
            { ymd: "2026-12-25", open: 25490.45, high: 25496.25, low: 25253.0, close: 25280.4 },
        ];

        const levels = computeHtfLevels(daily, { activeDayYmd: "2026-12-24" });
        expect(levels.day).toEqual({
            high: 25526.0,
            low: 25312.4,
            startYmd: "2026-12-24",
        });
        expect(levels.week.startYmd).toBe("2026-12-21");
        expect(levels.week.low).toBe(25455.9);
    });

    it("ignores weekend bars when computing previous day and week", () => {
        const daily = [
            { ymd: "2026-12-18", open: 100, high: 120, low: 95, close: 110 }, // Fri
            { ymd: "2026-12-19", open: 110, high: 110, low: 110, close: 110 }, // Sat (drop!)
            { ymd: "2026-12-20", open: 110, high: 110, low: 110, close: 110 }, // Sun (drop!)
            { ymd: "2026-12-21", open: 111, high: 115, low: 105, close: 112 }, // Mon
        ];
        const levels = computeHtfLevels(daily, { activeDayYmd: "2026-12-21" });
        expect(levels.day).toEqual({ high: 120, low: 95, startYmd: "2026-12-21" });
    });
});
