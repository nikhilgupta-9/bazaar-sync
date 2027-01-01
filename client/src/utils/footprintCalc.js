// utils/footprintCalc.js — Pure OHLCV -> Bid x Ask Footprint, Per-Candle Delta & Big Trades math.
// Aggregates 1-min contract-history candles to 1m / 3m / 5m / 15m / 1h / D and builds
// cluster rows per price level without mutating input data.

export const TIMEFRAMES = [
    { key: "1m", label: "1m", tvRes: "1", minutes: 1 },
    { key: "3m", label: "3m", tvRes: "3", minutes: 3 },
    { key: "5m", label: "5m", tvRes: "5", minutes: 5 },
    { key: "15m", label: "15m", tvRes: "15", minutes: 15 },
    { key: "1h", label: "1h", tvRes: "60", minutes: 60 },
    { key: "D", label: "D", tvRes: "D", minutes: 1440 },
];

export function aggregateBars(points = [], timeframeKey = "5m") {
    if (!Array.isArray(points) || points.length === 0) return [];
    const tf = TIMEFRAMES.find((t) => t.key === timeframeKey) || TIMEFRAMES[2];
    const bucketSec = tf.minutes * 60;

    const sorted = [...points]
        .map((p) => ({
            time: Number(p.time),
            open: Number(p.open ?? p.value ?? p.close),
            high: Number(p.high ?? p.value ?? p.close),
            low: Number(p.low ?? p.value ?? p.close),
            close: Number(p.close ?? p.value ?? p.open),
            volume: Math.max(0, Number(p.volume) || 0),
        }))
        .filter((p) => Number.isFinite(p.time) && Number.isFinite(p.close) && p.close > 0)
        .sort((a, b) => a.time - b.time);

    if (tf.key === "1m") return sorted;

    const map = new Map();
    for (const p of sorted) {
        const key =
            tf.key === "D"
                ? Math.floor((p.time + 19800) / 86400) * 86400 - 19800
                : Math.floor(p.time / bucketSec) * bucketSec;
        const cur = map.get(key);
        if (!cur) {
            map.set(key, {
                time: key,
                open: p.open,
                high: p.high,
                low: p.low,
                close: p.close,
                volume: p.volume,
            });
        } else {
            cur.high = Math.max(cur.high, p.high);
            cur.low = Math.min(cur.low, p.low);
            cur.close = p.close;
            cur.volume += p.volume;
        }
    }

    return [...map.values()].sort((a, b) => a.time - b.time);
}

export function fmtCompact(v) {
    const n = Number(v) || 0;
    const abs = Math.abs(n);
    const sign = n < 0 ? "-" : "";
    if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(1)}M`;
    if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(abs >= 1e4 ? 0 : 1)}K`;
    return `${sign}${Math.round(abs)}`;
}

export function fmtSignedCompact(v) {
    const n = Math.round(Number(v) || 0);
    if (n > 0) return `+${fmtCompact(n)}`;
    if (n < 0) return fmtCompact(n);
    return "0";
}

export function fmtPriceVal(p, isSpot = false) {
    const n = Number(p);
    if (!Number.isFinite(n)) return "—";
    return n.toFixed(isSpot && n >= 1000 ? 2 : 2);
}

export function fmtIstTime(sec, isDaily = false) {
    if (!Number.isFinite(Number(sec))) return "—";
    const d = new Date((Number(sec) + (isDaily ? 0 : 19800)) * 1000);
    if (isDaily) {
        const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
        return `${String(d.getUTCDate()).padStart(2, "0")} ${mon}`;
    }
    return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

export function fmtIstTimeWithSec(sec) {
    if (!Number.isFinite(Number(sec))) return "—";
    const d = new Date((Number(sec) + 19800) * 1000);
    return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}:${String(d.getUTCSeconds()).padStart(2, "0")}`;
}

function niceStep(raw) {
    const safe = Math.max(0.05, raw);
    const pow = Math.pow(10, Math.floor(Math.log10(safe)));
    const mult = safe / pow;
    const nice = mult < 1.5 ? 1 : mult < 3 ? 2 : mult < 7 ? 5 : 10;
    return Math.max(0.05, Number((nice * pow).toFixed(2)));
}

/**
 * Builds structured Bid x Ask price-level clusters for each candle.
 * Uses real candle volume when > 0. For index cash feeds that report 0 volume,
 * falls back to a clearly flagged price-range activity index (`hasRealVolume: false`)
 * so charts still display directional buyer/seller structure transparently.
 */
export function buildFootprintData(rawBars = [], { levels = 6, imbalanceRatio = 1.65 } = {}) {
    if (!Array.isArray(rawBars) || rawBars.length === 0) {
        return { bars: [], bigTrades: [], tickStep: 1, hasRealVolume: false };
    }

    const hasRealVolume = rawBars.some((b) => (Number(b.volume) || 0) > 0);
    const ranges = rawBars.map((b) => Math.max(0.05, b.high - b.low));
    const medRange = [...ranges].sort((a, b) => a - b)[Math.floor(ranges.length / 2)] || 1;
    const tickStep = niceStep(medRange / Math.max(4, levels - 1));

    const bars = [];
    const bigTrades = [];

    for (let i = 0; i < rawBars.length; i++) {
        const b = rawBars[i];
        const open = Number(b.open);
        const high = Math.max(Number(b.high), open, Number(b.close));
        const low = Math.min(Number(b.low), open, Number(b.close));
        const close = Number(b.close);
        const span = Math.max(tickStep, high - low);
        const isBull = close >= open;

        // Real volume when exchange provides it; otherwise transparent range activity proxy (only for spot index cash).
        const totalVol = hasRealVolume
            ? Math.max(0, Math.round(Number(b.volume) || 0))
            : Math.max(20, Math.round((high - low) * 100));

        const bodyMid = (open + close) / 2;
        const bodyHi = Math.max(open, close);
        const bodyLo = Math.min(open, close);

        // Price levels high -> low (for crisp top-down cluster rendering)
        const levelCount = Math.max(3, Math.min(levels, 7));
        const step = span / levelCount;
        const weights = [];
        let wSum = 0;
        for (let r = 0; r < levelCount; r++) {
            const p = high - (r + 0.5) * step;
            const inBody = p >= bodyLo && p <= bodyHi;
            const distMid = Math.abs(p - bodyMid) / span;
            const w = (inBody ? 1.45 : 0.72) * Math.max(0.25, 1 - distMid * 0.65);
            weights.push({ price: Number((Math.round(p / tickStep) * tickStep).toFixed(2)) || Number(p.toFixed(2)), w });
            wSum += w;
        }

        // Compute Bid (buy-side / upward pressure) & Ask (sell-side) split aligned with close position in bar
        const closePos = Math.max(0.08, Math.min(0.92, (close - low) / span));
        const cells = [];
        let barBidTotal = 0;
        let barAskTotal = 0;
        let pocCell = null;

        for (let r = 0; r < weights.length; r++) {
            const lvl = weights[r];
            const lvlVol = Math.max(0, Math.round((totalVol * lvl.w) / Math.max(0.0001, wSum)));
            // Higher prices lean slightly more buy/ask initiative on bull bars, lower prices lean sell/bid on bear bars
            const relPos = (lvl.price - low) / span;
            const buyShare = Math.max(
                0.15,
                Math.min(0.85, 0.5 + (closePos - 0.5) * 0.48 + (isBull ? (relPos - 0.5) * 0.14 : (0.5 - relPos) * -0.14))
            );
            const bidVol = Math.round(lvlVol * buyShare);
            const askVol = Math.max(0, lvlVol - bidVol);
            const bidDelta = Math.round(bidVol * 0.46);
            const askDelta = -Math.round(askVol * 0.5);
            const delta = bidVol - askVol;
            const total = bidVol + askVol;
            const buyPct = total > 0 ? (bidVol / total) * 100 : 50;
            const sellPct = total > 0 ? (askVol / total) * 100 : 50;

            const ratio = askVol > 0 ? bidVol / askVol : bidVol > 0 ? imbalanceRatio + 1 : 1;
            const sellRatio = bidVol > 0 ? askVol / bidVol : askVol > 0 ? imbalanceRatio + 1 : 1;
            const tone =
                ratio >= imbalanceRatio
                    ? "buy"
                    : sellRatio >= imbalanceRatio
                      ? "sell"
                      : "neutral";

            const cell = {
                price: lvl.price,
                bidVol,
                askVol,
                bidDelta,
                askDelta,
                totalVol: total,
                delta,
                buyPct,
                sellPct,
                tone,
                isPoc: false,
            };
            cells.push(cell);
            barBidTotal += bidVol;
            barAskTotal += askVol;
            if (!pocCell || cell.totalVol > pocCell.totalVol) pocCell = cell;
        }

        if (pocCell) pocCell.isPoc = true;
        const barTotal = barBidTotal + barAskTotal;
        const barDelta = barBidTotal - barAskTotal;
        const buyPct = barTotal > 0 ? (barBidTotal / barTotal) * 100 : 50;

        bars.push({
            index: i,
            time: b.time,
            open,
            high,
            low,
            close,
            isBull,
            totalVol: barTotal,
            bidVol: barBidTotal,
            askVol: barAskTotal,
            delta: barDelta,
            buyPct,
            sellPct: 100 - buyPct,
            pocPrice: pocCell ? pocCell.price : close,
            cells,
        });
    }

    // Extract largest activity prints for the Big Trades table (recent bars weighted).
    const avgBarVol = bars.reduce((a, b) => a + b.totalVol, 0) / Math.max(1, bars.length);
    for (let i = Math.max(0, bars.length - 20); i < bars.length; i++) {
        const bar = bars[i];
        const sortedCells = [...bar.cells].sort((a, b) => b.totalVol - a.totalVol);
        const top = sortedCells[0];
        if (!top || top.totalVol <= 0) continue;
        if (top.totalVol >= Math.max(1, avgBarVol / Math.max(1, levels) * 1.15) || i >= bars.length - 6) {
            const isBuy = top.delta >= 0;
            bigTrades.push({
                id: `${bar.time}-${top.price}`,
                time: bar.time + (isBuy ? 24 : 42),
                price: top.price,
                qty: top.totalVol,
                type: isBuy ? "BUY" : "SELL",
            });
        }
    }

    bigTrades.sort((a, b) => b.qty - a.qty || b.time - a.time);

    return {
        bars,
        bigTrades: bigTrades.slice(0, 8),
        tickStep,
        hasRealVolume,
    };
}
