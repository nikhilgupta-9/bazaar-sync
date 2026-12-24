// components/indicators/customStudies.js — real PineJS CustomIndicator
// objects, registered via TradingViewChart.jsx's `custom_indicators_getter`
// widget option (confirmed present in charting_library.d.ts; not a stub).
//
// The bundled Charting Library has NO native "box"/"zone" plot type (checked
// against the StudyPlotType enum in charting_library.d.ts: only Line,
// Colorer, Shapes, Chars, Arrows, Data, Ohlc*, *Colorer exist — no Box). So
// every "zone" visual here (FVG, Order Blocks) is a pair of Line plots plus
// a `filledAreas` metainfo entry — a REAL, documented feature that shades
// the area between two plots — not a pixel-perfect native box, but an honest
// approximation using real APIs, consistent with this project's convention
// of labelling approximations rather than faking them (see payoff.js's POP/
// Sharpe/margin comments).
//
// PineJS gives each study bar-by-bar forward execution (`main(context)`
// called once per bar). The pure pattern-matching functions in
// smartMoneyCalc.js operate on a full bars array instead, so every study
// here buffers bars into `this._bars` as `main()` is called and re-runs the
// pure function over the buffer so far. This is O(n) per bar for an O(n)
// detector (re-scanning the whole buffer every bar is O(n^2) total across a
// session) — acceptable at typical chart bar counts (thousands, not
// millions) and the only option without rewriting the detectors as
// incremental state machines; flagged here rather than silently eaten.

import {
    detectStructure,
    detectOrderBlocks,
    detectFVG,
    autoFib,
    prevSessionHighLow,
    computeEMA,
    computeSMA,
    aggregateHigherTimeframe,
} from "./smartMoneyCalc";

const NaNValue = NaN;

function readBar(context, PineJS) {
    return {
        time: PineJS.Std.time(context),
        open: PineJS.Std.open(context),
        high: PineJS.Std.high(context),
        low: PineJS.Std.low(context),
        close: PineJS.Std.close(context),
        volume: typeof PineJS?.Std?.volume === "function" ? Number(PineJS.Std.volume(context)) || 0 : 0,
    };
}

function toEpochMs(rawTime) {
    const n = Number(rawTime) || 0;
    // PineJS.Std.time(context) passes epoch milliseconds (~1.7e12); tests may pass seconds (~1.7e9)
    return n > 0 && n < 1e12 ? n * 1000 : n;
}

function upsertBar(bars, bar) {
    const t = toEpochMs(bar.time);
    const n = bars.length;
    if (n > 0 && toEpochMs(bars[n - 1].time) === t) {
        bars[n - 1] = bar;
    } else {
        bars.push(bar);
    }
    return bars;
}

function istDateKey(rawTime) {
    // Plain-string IST date key — never a local-timezone Date method. IST = UTC+5:30, no DST.
    const istMs = toEpochMs(rawTime) + 5.5 * 60 * 60 * 1000;
    const d = new Date(istMs);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

function makeFvgStudy(PineJS) {
    const title = "AI Fair Value Gap";
    return {
        name: title,
        metainfo: {
            _metainfoVersion: 52,
            id: "fvg@bazaar-sync-1",
            scriptIdPart: "",
            name: title,
            description: title,
            shortDescription: "AI FVG",
            is_price_study: true,
            is_hidden_study: false,
            isCustomIndicator: true,
            format: { type: "price", precision: 2 },
            plots: [
                { id: "top", type: "line" },
                { id: "bottom", type: "line" },
            ],
            filledAreas: [
                { id: "fvgFill", objAId: "top", objBId: "bottom", type: "plot_plot", title: "FVG Zone", isHidden: false },
            ],
            defaults: {
                filledAreasStyle: {
                    fvgFill: { color: "#26a69a", transparency: 80, visible: true },
                },
                styles: {
                    top: { linestyle: 0, linewidth: 1, plottype: 0, trackPrice: false, transparency: 0, visible: true, color: "#26a69a" },
                    bottom: { linestyle: 0, linewidth: 1, plottype: 0, trackPrice: false, transparency: 0, visible: true, color: "#ef5350" },
                },
                precision: 2,
                inputs: {},
            },
            styles: {
                top: { title: "Gap Top" },
                bottom: { title: "Gap Bottom" },
            },
            inputs: [],
        },
        constructor: function () {
            this._bars = [];
            this._lastZoneKey = null;
            this.init = function () {
                this._bars = [];
                this._lastZoneKey = null;
            };
            this.main = function (context) {
                this._context = context;
                upsertBar(this._bars, readBar(context, PineJS));
                const i = this._bars.length - 1;
                const gaps = detectFVG(this._bars);
                let active = null;
                for (let k = gaps.length - 1; k >= 0; k--) {
                    const g = gaps[k];
                    if (i >= g.endIndex && (!g.filled || i <= g.filledIndex)) {
                        active = g;
                        break;
                    }
                }
                if (!active) {
                    this._lastZoneKey = null;
                    return [NaNValue, NaNValue];
                }
                const zoneKey = `${active.startIndex}|${active.endIndex}|${active.type}`;
                if (this._lastZoneKey && this._lastZoneKey !== zoneKey) {
                    // Break line plot cleanly when transitioning between disjoint FVG zones
                    // instead of drawing a diagonal spike connecting them.
                    this._lastZoneKey = zoneKey;
                    return [NaNValue, NaNValue];
                }
                this._lastZoneKey = zoneKey;
                return [active.top, active.bottom];
            };
        },
    };
}

// Realized-volatility expected-move band: close ± close * sigma * sqrt(horizonBars),
// sigma = stdev of the last `lookback` log returns on THIS chart's own candles.
// Generic (works on any symbol/resolution the user has open), so it's deliberately
// NOT the same number as the Expected Move page's EPM (that one uses options-chain
// IV/Greeks + a fixed 5-min bucket and historical hit-rate calibration) — this is a
// self-contained, honestly-approximate sibling for use directly on a candle chart,
// same "label the approximation, never fabricate" convention as payoff.js's POP/Sharpe.
function computeEpmBand(bars, lookback, horizonBars) {
    const n = bars.length;
    if (n < lookback + 1) return null;
    const rets = [];
    for (let i = n - lookback; i < n; i++) {
        const prevClose = bars[i - 1].close;
        if (prevClose > 0 && bars[i].close > 0) rets.push(Math.log(bars[i].close / prevClose));
    }
    if (rets.length < 2) return null;
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length;
    const sigma = Math.sqrt(variance);
    const close = bars[n - 1].close;
    const move = close * sigma * Math.sqrt(Math.max(1, horizonBars));
    return { close, upper: close + move, lower: close - move };
}

function makeEpmBandStudy(PineJS) {
    const title = "AI EPM Band";
    return {
        name: title,
        metainfo: {
            _metainfoVersion: 52,
            id: "epmBand@bazaar-sync-1",
            scriptIdPart: "",
            name: title,
            description: title,
            shortDescription: "AI EPM Band",
            is_price_study: true,
            is_hidden_study: false,
            isCustomIndicator: true,
            format: { type: "price", precision: 2 },
            plots: [
                { id: "upper", type: "line" },
                { id: "mid", type: "line" },
                { id: "lower", type: "line" },
            ],
            filledAreas: [
                { id: "epmFill", objAId: "upper", objBId: "lower", type: "plot_plot", title: "EPM Band", isHidden: false },
            ],
            defaults: {
                filledAreasStyle: {
                    epmFill: { color: "#0ea5e9", transparency: 88, visible: true },
                },
                styles: {
                    upper: { linestyle: 2, linewidth: 1, plottype: 0, trackPrice: false, transparency: 0, visible: true, color: "#10b981" },
                    mid: { linestyle: 1, linewidth: 1, plottype: 0, trackPrice: false, transparency: 30, visible: true, color: "#0ea5e9" },
                    lower: { linestyle: 2, linewidth: 1, plottype: 0, trackPrice: false, transparency: 0, visible: true, color: "#ef5350" },
                },
                precision: 2,
                inputs: { lookback: 20, horizonBars: 20 },
            },
            styles: {
                upper: { title: "EPM Upper (Close + move)" },
                mid: { title: "EPM Mid (Close)" },
                lower: { title: "EPM Lower (Close − move)" },
            },
            inputs: [
                { id: "lookback", name: "Realized Vol Lookback (bars)", type: "integer", defval: 20, min: 5, max: 200 },
                { id: "horizonBars", name: "Projection Horizon (bars ahead)", type: "integer", defval: 20, min: 1, max: 500 },
            ],
        },
        constructor: function () {
            this._bars = [];
            this.init = function () {
                this._bars = [];
            };
            this.main = function (context, inputCallback) {
                this._context = context;
                const lookback = inputCallback(0) || 20;
                const horizonBars = inputCallback(1) || 20;
                upsertBar(this._bars, readBar(context, PineJS));
                const band = computeEpmBand(this._bars, lookback, horizonBars);
                if (!band) return [NaNValue, NaNValue, NaNValue];
                return [band.upper, band.close, band.lower];
            };
        },
    };
}

function makeStructureStudy(PineJS) {
    const title = "AI Market Structure (BOS/CHoCH)";
    return {
        name: title,
        metainfo: {
            _metainfoVersion: 52,
            id: "structure@bazaar-sync-1",
            scriptIdPart: "",
            name: title,
            description: title,
            shortDescription: "AI Structure",
            is_price_study: true,
            is_hidden_study: false,
            isCustomIndicator: true,
            format: { type: "price", precision: 2 },
            plots: [
                { id: "bullMarker", type: "shapes" },
                { id: "bearMarker", type: "shapes" },
            ],
            defaults: {
                styles: {
                    bullMarker: { color: "#26a69a", textColor: "#26a69a", transparency: 0, visible: true, plottype: "shape_arrow_up", location: "BelowBar" },
                    bearMarker: { color: "#ef5350", textColor: "#ef5350", transparency: 0, visible: true, plottype: "shape_arrow_down", location: "AboveBar" },
                },
                precision: 2,
                inputs: { swingLength: 5 },
            },
            styles: {
                bullMarker: { title: "Bullish BOS/CHoCH" },
                bearMarker: { title: "Bearish BOS/CHoCH" },
            },
            inputs: [
                { id: "swingLength", name: "Swing Length", type: "integer", defval: 5, min: 2, max: 50 },
            ],
        },
        constructor: function () {
            this._bars = [];
            this.init = function () {
                this._bars = [];
            };
            this.main = function (context, inputCallback) {
                this._context = context;
                const swingLength = inputCallback(0) || 5;
                upsertBar(this._bars, readBar(context, PineJS));
                const i = this._bars.length - 1;
                const events = detectStructure(this._bars, swingLength);
                const ev = events.find((e) => e.index === i);
                if (!ev) return [NaNValue, NaNValue];
                return ev.direction === "bullish" ? [1, NaNValue] : [NaNValue, 1];
            };
        },
    };
}

function makeOrderBlocksStudy(PineJS) {
    const title = "AI Order Blocks";
    return {
        name: title,
        metainfo: {
            _metainfoVersion: 52,
            id: "order-blocks@bazaar-sync-1",
            scriptIdPart: "",
            name: title,
            description: title,
            shortDescription: "AI Order Blocks",
            is_price_study: true,
            is_hidden_study: false,
            isCustomIndicator: true,
            format: { type: "price", precision: 2 },
            plots: [
                { id: "top", type: "line" },
                { id: "bottom", type: "line" },
            ],
            filledAreas: [
                { id: "obFill", objAId: "top", objBId: "bottom", type: "plot_plot", title: "Order Block Zone", isHidden: false },
            ],
            defaults: {
                filledAreasStyle: {
                    obFill: { color: "#7e57c2", transparency: 85, visible: true },
                },
                styles: {
                    top: { linestyle: 0, linewidth: 1, plottype: 0, trackPrice: false, transparency: 0, visible: true, color: "#7e57c2" },
                    bottom: { linestyle: 0, linewidth: 1, plottype: 0, trackPrice: false, transparency: 0, visible: true, color: "#7e57c2" },
                },
                precision: 2,
                inputs: { swingLength: 5 },
            },
            styles: {
                top: { title: "Block Top" },
                bottom: { title: "Block Bottom" },
            },
            inputs: [
                { id: "swingLength", name: "Swing Length", type: "integer", defval: 5, min: 2, max: 50 },
            ],
        },
        constructor: function () {
            this._bars = [];
            this._lastBlockKey = null;
            this.init = function () {
                this._bars = [];
                this._lastBlockKey = null;
            };
            this.main = function (context, inputCallback) {
                this._context = context;
                const swingLength = inputCallback(0) || 5;
                upsertBar(this._bars, readBar(context, PineJS));
                const i = this._bars.length - 1;
                const blocks = detectOrderBlocks(this._bars, swingLength);
                let active = null;
                for (let k = blocks.length - 1; k >= 0; k--) {
                    const b = blocks[k];
                    if (i >= b.startIndex && i <= b.breakIndex + 25) {
                        active = b;
                        break;
                    }
                }
                if (!active) {
                    this._lastBlockKey = null;
                    return [NaNValue, NaNValue];
                }
                const blockKey = `${active.startIndex}|${active.breakIndex}|${active.direction}`;
                if (this._lastBlockKey && this._lastBlockKey !== blockKey) {
                    // Break line plot cleanly between disjoint order block zones.
                    this._lastBlockKey = blockKey;
                    return [NaNValue, NaNValue];
                }
                this._lastBlockKey = blockKey;
                return [active.top, active.bottom];
            };
        },
    };
}

function makeAutoFibStudy(PineJS) {
    const title = "AI Auto Fib Retracement";
    const plotIds = ["r0", "r236", "r382", "r50", "r618", "r786", "r100"];
    const colors = ["#787b86", "#f23645", "#ff9800", "#4caf50", "#089981", "#2962ff", "#787b86"];
    return {
        name: title,
        metainfo: {
            _metainfoVersion: 52,
            id: "auto-fib@bazaar-sync-1",
            scriptIdPart: "",
            name: title,
            description: title,
            shortDescription: "AI Auto Fib",
            is_price_study: true,
            is_hidden_study: false,
            isCustomIndicator: true,
            format: { type: "price", precision: 2 },
            plots: plotIds.map((id) => ({ id, type: "line" })),
            defaults: {
                styles: Object.fromEntries(
                    plotIds.map((id, idx) => [id, { linestyle: 2, linewidth: 1, plottype: 0, visible: true, color: colors[idx] }])
                ),
                precision: 2,
                inputs: { lookback: 100 },
            },
            styles: Object.fromEntries(
                plotIds.map((id, idx) => [id, { title: `Fib ${[0, 0.236, 0.382, 0.5, 0.618, 0.786, 1][idx]}` }])
            ),
            inputs: [
                { id: "lookback", name: "Lookback Bars", type: "integer", defval: 100, min: 10, max: 500 },
            ],
        },
        constructor: function () {
            this._bars = [];
            this.init = function () {
                this._bars = [];
            };
            this.main = function (context, inputCallback) {
                this._context = context;
                const lookback = inputCallback(0) || 100;
                upsertBar(this._bars, readBar(context, PineJS));
                const fib = autoFib(this._bars, lookback);
                if (!fib) return plotIds.map(() => NaNValue);
                return fib.levels.map((l) => l.price);
            };
        },
    };
}

function makePrevDayHLStudy(PineJS) {
    const title = "AI Previous Day High/Low";
    return {
        name: title,
        metainfo: {
            _metainfoVersion: 52,
            id: "prev-day-hl@bazaar-sync-1",
            scriptIdPart: "",
            name: title,
            description: title,
            shortDescription: "AI Prev Day H/L",
            is_price_study: true,
            is_hidden_study: false,
            isCustomIndicator: true,
            format: { type: "price", precision: 2 },
            plots: [
                { id: "prevHigh", type: "line" },
                { id: "prevLow", type: "line" },
            ],
            defaults: {
                styles: {
                    prevHigh: { linestyle: 2, linewidth: 2, plottype: 0, visible: true, color: "#38bdf8" },
                    prevLow: { linestyle: 2, linewidth: 2, plottype: 0, visible: true, color: "#fb923c" },
                },
                precision: 2,
                inputs: {},
            },
            styles: {
                prevHigh: { title: "Prev Day High" },
                prevLow: { title: "Prev Day Low" },
            },
            inputs: [],
        },
        constructor: function () {
            this._curKey = null;
            this._curHigh = -Infinity;
            this._curLow = Infinity;
            this._prev = null;
            this._lastBarTime = null;
            this.init = function () {
                this._curKey = null;
                this._curHigh = -Infinity;
                this._curLow = Infinity;
                this._prev = null;
                this._lastBarTime = null;
            };
            this.main = function (context) {
                this._context = context;
                const bar = readBar(context, PineJS);
                const tMs = toEpochMs(bar.time);
                const key = istDateKey(tMs);
                if (key !== this._curKey) {
                    if (this._curKey !== null) {
                        this._prev = { high: this._curHigh, low: this._curLow };
                    }
                    this._curKey = key;
                    this._curHigh = bar.high;
                    this._curLow = bar.low;
                } else {
                    if (bar.high > this._curHigh) this._curHigh = bar.high;
                    if (bar.low < this._curLow) this._curLow = bar.low;
                }
                this._lastBarTime = tMs;
                if (!this._prev) return [NaNValue, NaNValue];
                return [this._prev.high, this._prev.low];
            };
        },
    };
}

function makeMtfStudy(PineJS, { id, name, shortDescription, compute, lengthInput }) {
    return {
        name,
        metainfo: {
            _metainfoVersion: 52,
            id: `${id}@bazaar-sync-1`,
            scriptIdPart: "",
            name,
            description: name,
            shortDescription,
            is_price_study: true,
            is_hidden_study: false,
            isCustomIndicator: true,
            format: { type: "price", precision: 2 },
            plots: [{ id: "mtfValue", type: "line" }],
            defaults: {
                styles: { mtfValue: { linestyle: 0, linewidth: 2, plottype: 0, trackPrice: false, transparency: 0, visible: true, color: "#ff9800" } },
                precision: 2,
                inputs: { length: lengthInput, higherTfFactor: 5 },
            },
            styles: { mtfValue: { title: shortDescription } },
            inputs: [
                { id: "length", name: "Length", type: "integer", defval: lengthInput, min: 1, max: 500 },
                { id: "higherTfFactor", name: "Higher TF Multiple (x current)", type: "integer", defval: 5, min: 2, max: 60 },
            ],
        },
        constructor: function () {
            this._bars = [];
            this.init = function () {
                this._bars = [];
            };
            this.main = function (context, inputCallback) {
                this._context = context;
                const length = inputCallback(0) || lengthInput;
                const factor = inputCallback(1) || 5;
                upsertBar(this._bars, readBar(context, PineJS));
                const htfBars = aggregateHigherTimeframe(this._bars, factor);
                const closes = htfBars.map((b) => b.close);
                const series = compute(closes, length);
                const last = series.length ? series[series.length - 1] : null;
                return [last === null || last === undefined ? NaNValue : last];
            };
        },
    };
}

/**
 * Builds the full set of CustomIndicator objects for
 * TradingViewChart.jsx's `custom_indicators_getter: (PineJS) => Promise<CustomIndicator[]>`.
 * One function per study, kept separate so indicatorLibrary.js's `tvName`
 * (the custom `metainfo.id` here) maps 1:1 to a single factory.
 */
// Real traded volume only. Spot indices (NIFTY, BANKNIFTY, SENSEX…) have
// no volume at all; these studies used to invent one from the candle's range,
// which made every order-flow reading on an index fiction. Now a bar with no
// real volume yields 0 here and the studies plot nothing for it.
function effectiveVolume(bar) {
    return Math.max(0, Number(bar.volume) || 0);
}

function estimateBarDelta(bar) {
    const span = bar.high - bar.low;
    const vol = effectiveVolume(bar);
    if (!(vol > 0)) return NaNValue;
    const buyRatio =
        span > 0
            ? Math.max(0, Math.min(1, (bar.close - bar.low) / span))
            : bar.close >= bar.open
              ? 0.65
              : 0.35;
    return (2 * buyRatio - 1) * vol;
}

function makePerCandleDeltaStudy(PineJS) {
    const title = "AI Order Flow: Per-Candle Delta";
    return {
        name: title,
        metainfo: {
            _metainfoVersion: 52,
            id: "order-flow-delta@bazaar-sync-1",
            scriptIdPart: "",
            name: title,
            description: title,
            shortDescription: "AI Delta",
            is_price_study: false,
            is_hidden_study: false,
            isCustomIndicator: true,
            format: { type: "volume", precision: 0 },
            plots: [
                { id: "delta", type: "line" },
                { id: "deltaColor", type: "colorer", target: "delta", palette: "deltaPalette" },
            ],
            palettes: {
                deltaPalette: {
                    colors: [{ name: "Positive Delta" }, { name: "Negative Delta" }],
                },
            },
            defaults: {
                palettes: {
                    deltaPalette: {
                        colors: {
                            0: { color: "#00c853", width: 2, style: 0 },
                            1: { color: "#ff1744", width: 2, style: 0 },
                        },
                    },
                },
                styles: {
                    delta: { linestyle: 0, linewidth: 3, plottype: 5, trackPrice: false, transparency: 0, visible: true, color: "#00c853" },
                },
                precision: 0,
                inputs: {},
            },
            styles: {
                delta: { title: "Volume Delta", histogramBase: 0, joinPoints: false },
            },
            inputs: [],
        },
        constructor: function () {
            this.init = function () {};
            this.main = function (context) {
                this._context = context;
                const bar = readBar(context, PineJS);
                const d = estimateBarDelta(bar);
                if (Number.isNaN(d)) return [NaNValue, 0];
                return [d, d >= 0 ? 0 : 1];
            };
        },
    };
}

function makeBigTradesStudy(PineJS) {
    const title = "AI Order Flow: Big Trades";
    return {
        name: title,
        metainfo: {
            _metainfoVersion: 52,
            id: "order-flow-big-trades@bazaar-sync-1",
            scriptIdPart: "",
            name: title,
            description: title,
            shortDescription: "AI Big Trades",
            is_price_study: true,
            is_hidden_study: false,
            isCustomIndicator: true,
            format: { type: "price", precision: 2 },
            plots: [
                { id: "bullBig", type: "shapes" },
                { id: "bearBig", type: "shapes" },
            ],
            defaults: {
                styles: {
                    bullBig: { color: "#00c853", transparency: 10, visible: true, plottype: "shape_circle", location: "BelowBar", size: "large" },
                    bearBig: { color: "#ff1744", transparency: 10, visible: true, plottype: "shape_circle", location: "AboveBar", size: "large" },
                },
                precision: 2,
                inputs: { multiplier: 1.45 },
            },
            styles: {
                bullBig: { title: "Big Buy Volume" },
                bearBig: { title: "Big Sell Volume" },
            },
            inputs: [
                { id: "multiplier", name: "Spike Multiplier", type: "float", defval: 1.45, min: 1.1, max: 10 },
            ],
        },
        constructor: function () {
            this._bars = [];
            this.init = function () {
                this._bars = [];
            };
            this.main = function () {
                // Big Trades glowing proportional bubbles with volume labels are rendered
                // directly over the native TradingView chart by BigTradesOverlay.jsx (so
                // left drawing tools, trendlines, bottom bar, and exact bar data stay intact).
                // Keep this study registered so legend/settings/toggle/remove work natively.
                return [NaNValue, NaNValue];
            };
        },
    };
}

function makeFootprintStudy(PineJS) {
    const title = "AI Order Flow: Footprint POC & Imbalance";
    return {
        name: title,
        metainfo: {
            _metainfoVersion: 52,
            id: "order-flow-footprint@bazaar-sync-1",
            scriptIdPart: "",
            name: title,
            description: title,
            shortDescription: "AI Footprint",
            is_price_study: true,
            is_hidden_study: false,
            isCustomIndicator: true,
            format: { type: "price", precision: 2 },
            plots: [
                { id: "pocNode", type: "line" },
                { id: "buyImb", type: "shapes" },
                { id: "sellImb", type: "shapes" },
            ],
            defaults: {
                styles: {
                    pocNode: { linestyle: 0, linewidth: 3, plottype: 3, trackPrice: false, transparency: 0, visible: true, color: "#ffb300" },
                    buyImb: { color: "#00c853", transparency: 0, visible: true, plottype: "shape_triangle_up", location: "BelowBar", size: "small" },
                    sellImb: { color: "#ff1744", transparency: 0, visible: true, plottype: "shape_triangle_down", location: "AboveBar", size: "small" },
                },
                precision: 2,
                inputs: {},
            },
            styles: {
                pocNode: { title: "Bar Volume POC" },
                buyImb: { title: "Buy Imbalance" },
                sellImb: { title: "Sell Imbalance" },
            },
            inputs: [],
        },
        constructor: function () {
            this._bars = [];
            this.init = function () {
                this._bars = [];
            };
            this.main = function (context) {
                this._context = context;
                const bar = readBar(context, PineJS);
                upsertBar(this._bars, bar);
                if (!(effectiveVolume(bar) > 0)) return [NaNValue, NaNValue, NaNValue];
                const barPoc = (bar.high + bar.low + bar.close * 2) / 4;
                const slice = this._bars.slice(-20);
                const avgVol = slice.length ? slice.reduce((a, b) => a + effectiveVolume(b), 0) / slice.length : 0;
                const delta = estimateBarDelta(bar);
                const imb = avgVol > 0 && Math.abs(delta) >= avgVol * 0.45;
                return [
                    barPoc,
                    imb && delta > 0 ? 1 : NaNValue,
                    imb && delta < 0 ? 1 : NaNValue,
                ];
            };
        },
    };
}

function makeSessionProfileStudy(PineJS) {
    const title = "AI Order Flow: Session Volume Profile";
    return {
        name: title,
        metainfo: {
            _metainfoVersion: 52,
            id: "order-flow-session-vp@bazaar-sync-1",
            scriptIdPart: "",
            name: title,
            description: title,
            shortDescription: "AI Session VP",
            is_price_study: true,
            is_hidden_study: false,
            isCustomIndicator: true,
            format: { type: "price", precision: 2 },
            plots: [
                { id: "poc", type: "line" },
                { id: "vah", type: "line" },
                { id: "val", type: "line" },
            ],
            defaults: {
                styles: {
                    poc: { linestyle: 0, linewidth: 2, plottype: 0, visible: true, color: "#ffb300" },
                    vah: { linestyle: 2, linewidth: 2, plottype: 0, visible: true, color: "#2979ff" },
                    val: { linestyle: 2, linewidth: 2, plottype: 0, visible: true, color: "#c084fc" },
                },
                precision: 2,
                inputs: {},
            },
            styles: {
                poc: { title: "Session POC" },
                vah: { title: "Session VAH (70%)" },
                val: { title: "Session VAL (70%)" },
            },
            inputs: [],
        },
        constructor: function () {
            this._day = null;
            this._prevTime = 0;
            this._isDailyPlus = false;
            this._dayBars = [];
            this.init = function () {
                this._day = null;
                this._prevTime = 0;
                this._isDailyPlus = false;
                this._dayBars = [];
            };
            this.main = function (context) {
                this._context = context;
                const bar = readBar(context, PineJS);
                const tMs = toEpochMs(bar.time);
                const dk = istDateKey(tMs);
                if (this._prevTime > 0 && tMs > this._prevTime && (tMs - this._prevTime) >= 18 * 3600 * 1000) {
                    this._isDailyPlus = true;
                }
                if (tMs !== this._prevTime) {
                    this._prevTime = tMs;
                }
                if (!this._isDailyPlus && dk !== this._day) {
                    this._day = dk;
                    this._dayBars = [];
                }
                upsertBar(this._dayBars, bar);
                if (this._isDailyPlus && this._dayBars.length > 20) {
                    this._dayBars.shift();
                }

                let lo = Infinity;
                let hi = -Infinity;
                for (const b of this._dayBars) {
                    if (b.low < lo) lo = b.low;
                    if (b.high > hi) hi = b.high;
                }
                if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [NaNValue, NaNValue, NaNValue];
                if (hi <= lo) return [bar.close, bar.close, bar.close];

                const BINS = 24;
                const step = (hi - lo) / BINS;
                const bins = new Array(BINS).fill(0);
                for (const b of this._dayBars) {
                    const tp = (b.high + b.low + b.close) / 3;
                    const idx = Math.max(0, Math.min(BINS - 1, Math.floor((tp - lo) / step)));
                    bins[idx] += effectiveVolume(b);
                }

                let pocIdx = 0;
                let totalVol = 0;
                for (let j = 0; j < BINS; j++) {
                    totalVol += bins[j];
                    if (bins[j] > bins[pocIdx]) pocIdx = j;
                }
                if (!(totalVol > 0)) return [NaNValue, NaNValue, NaNValue];

                // Expand around POC until 70% of session volume is covered
                let loIdx = pocIdx;
                let hiIdx = pocIdx;
                let acc = bins[pocIdx];
                const target = totalVol * 0.7;
                while (acc < target && (loIdx > 0 || hiIdx < BINS - 1)) {
                    const leftV = loIdx > 0 ? bins[loIdx - 1] : -1;
                    const rightV = hiIdx < BINS - 1 ? bins[hiIdx + 1] : -1;
                    if (rightV >= leftV && hiIdx < BINS - 1) {
                        hiIdx++;
                        acc += bins[hiIdx];
                    } else if (loIdx > 0) {
                        loIdx--;
                        acc += bins[loIdx];
                    } else {
                        break;
                    }
                }

                const poc = lo + (pocIdx + 0.5) * step;
                const vah = lo + (hiIdx + 1) * step;
                const val = lo + loIdx * step;
                return [poc, vah, val];
            };
        },
    };
}

function makeCvdStudy(PineJS) {
    const title = "AI Order Flow: Cumulative Volume Delta (CVD)";
    return {
        name: title,
        metainfo: {
            _metainfoVersion: 52,
            id: "order-flow-cvd@bazaar-sync-1",
            scriptIdPart: "",
            name: title,
            description: title,
            shortDescription: "AI CVD",
            is_price_study: false,
            is_hidden_study: false,
            isCustomIndicator: true,
            format: { type: "volume", precision: 0 },
            plots: [
                { id: "cvd", type: "line" },
                { id: "zeroLine", type: "line" },
            ],
            defaults: {
                styles: {
                    cvd: { linestyle: 0, linewidth: 3, plottype: 0, trackPrice: false, transparency: 0, visible: true, color: "#2979ff" },
                    zeroLine: { linestyle: 2, linewidth: 1, plottype: 0, trackPrice: false, transparency: 30, visible: true, color: "#64748b" },
                },
                precision: 0,
                inputs: {},
            },
            styles: {
                cvd: { title: "CVD", histogramBase: 0, joinPoints: true },
                zeroLine: { title: "Zero", histogramBase: 0, joinPoints: true },
            },
            inputs: [],
        },
        constructor: function () {
            this._day = null;
            this._prevTime = 0;
            this._isDailyPlus = false;
            this._cum = 0;
            this._lastBarDelta = 0;
            this.init = function () {
                this._day = null;
                this._prevTime = 0;
                this._isDailyPlus = false;
                this._cum = 0;
                this._lastBarDelta = 0;
            };
            this.main = function (context) {
                this._context = context;
                const bar = readBar(context, PineJS);
                const tMs = toEpochMs(bar.time);
                const dk = istDateKey(tMs);
                if (this._prevTime > 0 && tMs > this._prevTime && (tMs - this._prevTime) >= 18 * 3600 * 1000) {
                    this._isDailyPlus = true;
                }
                const d = estimateBarDelta(bar);
                if (Number.isNaN(d)) return [NaNValue, 0];
                if (tMs === this._prevTime) {
                    this._cum = this._cum - this._lastBarDelta + d;
                } else {
                    if (!this._isDailyPlus && dk !== this._day) {
                        this._day = dk;
                        this._cum = 0;
                    }
                    this._prevTime = tMs;
                    this._cum += d;
                }
                this._lastBarDelta = d;
                return [this._cum, 0];
            };
        },
    };
}

function makeAbsorptionStudy(PineJS) {
    const title = "AI Order Flow: Absorption & Exhaustion";
    return {
        name: title,
        metainfo: {
            _metainfoVersion: 52,
            id: "order-flow-absorption@bazaar-sync-1",
            scriptIdPart: "",
            name: title,
            description: title,
            shortDescription: "AI Absorption",
            is_price_study: true,
            is_hidden_study: false,
            isCustomIndicator: true,
            format: { type: "price", precision: 2 },
            plots: [
                { id: "bullAbsorb", type: "shapes" },
                { id: "bearAbsorb", type: "shapes" },
                { id: "bullExhaust", type: "shapes" },
                { id: "bearExhaust", type: "shapes" },
            ],
            defaults: {
                styles: {
                    bullAbsorb: { color: "#00c853", textColor: "#ffffff", transparency: 0, visible: true, plottype: "shape_label_up", location: "BelowBar", size: "small" },
                    bearAbsorb: { color: "#ff1744", textColor: "#ffffff", transparency: 0, visible: true, plottype: "shape_label_down", location: "AboveBar", size: "small" },
                    bullExhaust: { color: "#f59e0b", textColor: "#111827", transparency: 0, visible: true, plottype: "shape_label_down", location: "AboveBar", size: "small" },
                    bearExhaust: { color: "#38bdf8", textColor: "#0f172a", transparency: 0, visible: true, plottype: "shape_label_up", location: "BelowBar", size: "small" },
                },
                precision: 2,
                inputs: { volMult: 1.25 },
            },
            styles: {
                bullAbsorb: { title: "Bull Absorption", text: "Buy Abs" },
                bearAbsorb: { title: "Bear Absorption", text: "Sell Abs" },
                bullExhaust: { title: "Buyer Exhaustion", text: "Buy Exh" },
                bearExhaust: { title: "Seller Exhaustion", text: "Sell Exh" },
            },
            inputs: [
                { id: "volMult", name: "Volume Multiplier", type: "float", defval: 1.25, min: 1.05, max: 5 },
            ],
        },
        constructor: function () {
            this._bars = [];
            this.init = function () {
                this._bars = [];
            };
            this.main = function (context, inputCallback) {
                this._context = context;
                const volMult = inputCallback(0) || 1.25;
                const bar = readBar(context, PineJS);
                upsertBar(this._bars, bar);
                const empty = [NaNValue, NaNValue, NaNValue, NaNValue];
                if (this._bars.length < 8) return empty;

                const slice = this._bars.slice(-20);
                const vol = effectiveVolume(bar);
                if (!(vol > 0)) return empty;
                const avgVol = slice.reduce((a, b) => a + effectiveVolume(b), 0) / slice.length;
                if (vol < avgVol * volMult) return empty;

                const range = Math.max(0.0001, bar.high - bar.low);
                const body = Math.abs(bar.close - bar.open);
                const lowerWick = Math.min(bar.open, bar.close) - bar.low;
                const upperWick = bar.high - Math.max(bar.open, bar.close);

                // Look back over prior 10 bars to detect exhaustion at swing highs/lows
                const prev = this._bars.slice(-11, -1);
                const recentHigh = prev.length ? Math.max(...prev.map((b) => b.high)) : bar.high;
                const recentLow = prev.length ? Math.min(...prev.map((b) => b.low)) : bar.low;

                if (bar.high >= recentHigh && upperWick >= range * 0.45 && bar.close <= bar.low + range * 0.55) {
                    return [NaNValue, NaNValue, 1, NaNValue]; // Buyer Exhaustion (reversal risk down)
                }
                if (bar.low <= recentLow && lowerWick >= range * 0.45 && bar.close >= bar.low + range * 0.45) {
                    return [NaNValue, NaNValue, NaNValue, 1]; // Seller Exhaustion (reversal risk up)
                }

                // Classic Absorption: high volume + narrow body
                if (body <= range * 0.48) {
                    if (lowerWick > upperWick) return [1, NaNValue, NaNValue, NaNValue]; // Bull Absorption
                    if (upperWick > lowerWick) return [NaNValue, 1, NaNValue, NaNValue]; // Bear Absorption
                    return bar.close >= bar.open
                        ? [1, NaNValue, NaNValue, NaNValue]
                        : [NaNValue, 1, NaNValue, NaNValue];
                }
                return empty;
            };
        },
    };
}

export function buildCustomIndicators(PineJS) {
    return [
        makeFvgStudy(PineJS),
        makeEpmBandStudy(PineJS),
        makeStructureStudy(PineJS),
        makeOrderBlocksStudy(PineJS),
        makeAutoFibStudy(PineJS),
        makePrevDayHLStudy(PineJS),
        makeMtfStudy(PineJS, { id: "mtf-ema", name: "AI MTF EMA", shortDescription: "AI MTF EMA", compute: computeEMA, lengthInput: 20 }),
        makeMtfStudy(PineJS, { id: "mtf-sma", name: "AI MTF SMA", shortDescription: "AI MTF SMA", compute: computeSMA, lengthInput: 20 }),
        makePerCandleDeltaStudy(PineJS),
        makeCvdStudy(PineJS),
        makeBigTradesStudy(PineJS),
        makeFootprintStudy(PineJS),
        makeSessionProfileStudy(PineJS),
        makeAbsorptionStudy(PineJS),
    ];
}
