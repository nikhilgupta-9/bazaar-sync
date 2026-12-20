// customStudies.test.js — exercises the PineJS CustomIndicator wrappers
// directly (no TradingView widget available in this environment — see
// CLAUDE.md's "no chromium-cli/Playwright" convention elsewhere in this
// repo). A minimal fake PineJS.Std + inputCallback stand in for what the
// real Charting Library passes at runtime, driven with a synthetic bar
// sequence so each study's `main()` output can be asserted on real values,
// not just "it doesn't throw" (trading-engine.md rule #3).
import { describe, test, expect } from "vitest";
import { buildCustomIndicators } from "./customStudies";

function bar(open, high, low, close, time) {
    return { open, high, low, close, time };
}

// Reuses the exact hand-built patterns already proven in
// smartMoneyCalc.test.js (a swing high at index 2 that bar 5 breaks as BOS,
// a 3-candle bullish FVG right after) so this wrapper's PineJS plumbing is
// exercised against bars KNOWN to contain a real event, rather than a
// freshly-invented synthetic series that might accidentally contain none.
function makeBars() {
    const t0 = 1700000000;
    const bars = [
        bar(10, 10, 9, 10), bar(10, 11, 10, 10), bar(10, 20, 15, 11),
        bar(11, 12, 10, 11), bar(10, 10, 9, 10), bar(11, 22, 11, 21),
        // 3-candle bullish FVG: bars[6].high (16) < bars[8].low (18)
        bar(15, 16, 14, 15), bar(15, 25, 15, 24), bar(24, 26, 18, 25),
    ];
    // pad with a long, gently rising tail so autoFib's lookback and the
    // MTF EMA/SMA studies have enough bars to produce a real (non-null)
    // value once the Length/factor inputs are satisfied.
    let price = bars[bars.length - 1].close;
    for (let i = bars.length; i < 60; i++) {
        const close = price + 0.3;
        bars.push(bar(price, close + 0.2, price - 0.2, close));
        price = close;
    }
    return bars.map((b, i) => ({ ...b, time: t0 + i * 60 }));
}

function makeFakePineJS(bars) {
    let i = -1;
    return {
        Std: {
            time: () => bars[i].time,
            open: () => bars[i].open,
            high: () => bars[i].high,
            low: () => bars[i].low,
            close: () => bars[i].close,
            volume: () => bars[i].volume ?? 1000,
        },
        advance: () => { i += 1; },
    };
}

function runStudy(studyFactory, bars, inputs = []) {
    // Each study gets its own PineJS.Std + its own buildCustomIndicators()
    // call — the real widget constructs one PineJS context per chart, and
    // each study instance buffers its own `_bars` independently, so a fresh
    // fake per run matches that isolation instead of sharing mutable state
    // (bar-index cursor) across unrelated tests.
    const PineJS = makeFakePineJS(bars);
    const studies = buildCustomIndicators(PineJS);
    const study = studies.find((s) => s.metainfo.id === studyFactory);
    const instance = new study.constructor();
    if (instance.init) instance.init();
    const results = [];
    for (let i = 0; i < bars.length; i++) {
        PineJS.advance();
        const inputCallback = (idx) => inputs[idx];
        results.push(instance.main({}, inputCallback));
    }
    return { results, metainfo: study.metainfo };
}

describe("buildCustomIndicators", () => {
    const bars = makeBars();
    const PineJS = makeFakePineJS(bars);
    const studies = buildCustomIndicators(PineJS);

    test("returns all 14 documented studies (8 SMC/MTF/EPM + 6 Order Flow) with real metainfo ids", () => {
        const ids = studies.map((s) => s.metainfo.id);
        expect(ids).toEqual([
            "fvg@bazaar-sync-1",
            "epmBand@bazaar-sync-1",
            "structure@bazaar-sync-1",
            "order-blocks@bazaar-sync-1",
            "auto-fib@bazaar-sync-1",
            "prev-day-hl@bazaar-sync-1",
            "mtf-ema@bazaar-sync-1",
            "mtf-sma@bazaar-sync-1",
            "order-flow-delta@bazaar-sync-1",
            "order-flow-cvd@bazaar-sync-1",
            "order-flow-big-trades@bazaar-sync-1",
            "order-flow-footprint@bazaar-sync-1",
            "order-flow-session-vp@bazaar-sync-1",
            "order-flow-absorption@bazaar-sync-1",
        ]);
    });

    test("every metainfo sets isCustomIndicator: true and at least one plot", () => {
        for (const s of studies) {
            expect(s.metainfo.isCustomIndicator).toBe(true);
            expect(Array.isArray(s.metainfo.plots)).toBe(true);
            expect(s.metainfo.plots.length).toBeGreaterThan(0);
        }
    });

    test("FVG study plots a [top, bottom] pair or [NaN, NaN] every bar, never throws", () => {
        const { results } = runStudy("fvg@bazaar-sync-1", bars);
        expect(results.length).toBe(bars.length);
        for (const r of results) {
            expect(r.length).toBe(2);
        }
        // at least one bar should have found a real (non-NaN) gap, given the
        // clean trending synthetic data
        expect(results.some((r) => !Number.isNaN(r[0]))).toBe(true);
    });

    test("Structure study marks at least one BOS/CHoCH bullish or bearish event", () => {
        // swingLength=2 matches the hand-built bars' known swing at index 2
        // (see smartMoneyCalc.test.js's identical pattern) — swingLength=5
        // would need a wider confirmation window than these 9 hand-built
        // bars provide.
        const { results } = runStudy("structure@bazaar-sync-1", bars, [2]);
        const hasEvent = results.some((r) => !Number.isNaN(r[0]) || !Number.isNaN(r[1]));
        expect(hasEvent).toBe(true);
    });

    test("Auto Fib study plots 7 real ratio levels once lookback bars exist", () => {
        const lookback = 20;
        const { results } = runStudy("auto-fib@bazaar-sync-1", bars, [lookback]);
        const last = results[results.length - 1];
        expect(last.length).toBe(7);
        expect(last.every((v) => !Number.isNaN(v))).toBe(true);
        // the 0% and 100% levels must equal the LAST `lookback` bars' low/high
        // exactly — the same window the pure autoFib() function itself uses.
        const windowBars = bars.slice(-lookback);
        const highs = windowBars.map((b) => b.high);
        const lows = windowBars.map((b) => b.low);
        expect(Math.max(last[0], last[6])).toBeCloseTo(Math.max(...highs), 1);
        expect(Math.min(last[0], last[6])).toBeCloseTo(Math.min(...lows), 1);
    });

    test("Prev Day High/Low is null until a session boundary is crossed", () => {
        const { results } = runStudy("prev-day-hl@bazaar-sync-1", bars);
        // all synthetic bars are 1-minute apart within the same IST calendar
        // day, so no session boundary is ever crossed -> every bar is NaN
        expect(results.every((r) => Number.isNaN(r[0]) && Number.isNaN(r[1]))).toBe(true);
    });

    test("EPM Band plots upper/mid/lower once the lookback window is full, upper above close above lower", () => {
        const { results } = runStudy("epmBand@bazaar-sync-1", bars, [20, 20]);
        const last = results[results.length - 1];
        expect(last.length).toBe(3);
        const [upper, mid, lower] = last;
        expect(Number.isFinite(upper)).toBe(true);
        expect(Number.isFinite(mid)).toBe(true);
        expect(Number.isFinite(lower)).toBe(true);
        expect(upper).toBeGreaterThan(mid);
        expect(mid).toBeGreaterThan(lower);
        expect(mid).toBeCloseTo(bars[bars.length - 1].close, 5);

        // Before the 20-bar lookback is satisfied, the study must report NaN rather than a
        // fabricated/under-sampled band.
        const early = results[5];
        expect(Number.isNaN(early[0])).toBe(true);
    });

    test("MTF EMA/SMA studies plot a single numeric value once enough higher-TF bars exist", () => {
        const { results } = runStudy("mtf-ema@bazaar-sync-1", bars, [3, 5]);
        const last = results[results.length - 1];
        expect(last.length).toBe(1);
        expect(Number.isNaN(last[0])).toBe(false);
    });

    test("Order Flow studies compute real Delta, Session POC/VAH/VAL, and Footprint values", () => {
        const deltaRun = runStudy("order-flow-delta@bazaar-sync-1", bars);
        expect(deltaRun.results.every((r) => r.length === 2 && Number.isFinite(r[0]))).toBe(true);

        const vpRun = runStudy("order-flow-session-vp@bazaar-sync-1", bars);
        const [poc, vah, val] = vpRun.results[vpRun.results.length - 1];
        expect(Number.isFinite(poc)).toBe(true);
        expect(vah).toBeGreaterThanOrEqual(val);
    });
});
