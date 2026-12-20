// utils/heatmapLayout.js — Shared StockMojo-style heatmap colors, tabs & squarified treemap math

// Order matches stockmojo.in/future-heatmap's own tab row exactly
// (Turnover first, then All, then the rest) — confirmed by fetching the
// live reference page, 2026-12-20.
export const HEATMAP_TABS = [
    { id: "turnover", label: "Turnover" },
    { id: "all", label: "All" },
    { id: "top_gainers", label: "Top Gainers" },
    { id: "top_losers", label: "Top Losers" },
    { id: "oi_gainers", label: "OI Gainers" },
    { id: "oi_losers", label: "OI Losers" },
    { id: "long_buildup", label: "Long Buildup" },
    { id: "short_buildup", label: "Short Buildup" },
    { id: "short_covering", label: "Short Covering" },
    { id: "long_unwinding", label: "Long Unwinding" },
];

export const BUILDUP_LABELS = {
    long_buildup: "Long Buildup",
    short_buildup: "Short Buildup",
    short_covering: "Short Covering",
    long_unwinding: "Long Unwinding",
    neutral: "Neutral",
};

export function interpolateHexColor(color1, color2, factor) {
    const f = Math.max(0, Math.min(1, factor));
    const r1 = parseInt(color1.substring(1, 3), 16);
    const g1 = parseInt(color1.substring(3, 5), 16);
    const b1 = parseInt(color1.substring(5, 7), 16);
    const r2 = parseInt(color2.substring(1, 3), 16);
    const g2 = parseInt(color2.substring(3, 5), 16);
    const b2 = parseInt(color2.substring(5, 7), 16);
    const r = Math.round(r1 + (r2 - r1) * f);
    const g = Math.round(g1 + (g2 - g1) * f);
    const b = Math.round(b1 + (b2 - b1) * f);
    return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

/**
 * StockMojo Future Heatmap continuous RGB interpolation gradient:
 * - Loss: Light Red (#e38f93 at 0%) -> Deepest Red (#b30015 at <= -2.0%)
 * - Flat: Neutral Gray (#707070 at 0.00%)
 * - Gain: Light Green (#30b95b at 0%) -> Deepest Green (#005e2a at >= +3.0%)
 * - Short Covering tab/mode: Sky Blue (#58bbec -> #0284c7)
 * - Long Unwinding tab/mode: Amber (#f0b234 -> #d97706)
 */
export function getStockMojoTileColor({ pctChange = 0, buildup = "neutral", tabId = "all", colorMode = "stockmojo" }) {
    const pChange = Number(pctChange) || 0;

    if (colorMode === "buildup") {
        if (buildup === "short_covering") {
            const factor = Math.min(1, Math.max(0, Math.abs(pChange) / 3.0));
            return interpolateHexColor("#58bbec", "#0284c7", factor);
        }
        if (buildup === "long_unwinding") {
            const factor = Math.min(1, Math.max(0, Math.abs(pChange) / 2.0));
            return interpolateHexColor("#f0b234", "#d97706", factor);
        }
    }

    if (colorMode === "stockmojo") {
        if (tabId === "short_covering") {
            const factor = Math.min(1, Math.max(0, Math.abs(pChange) / 3.0));
            return interpolateHexColor("#58bbec", "#0284c7", factor);
        }
        if (tabId === "long_unwinding") {
            const factor = Math.min(1, Math.max(0, Math.abs(pChange) / 2.0));
            return interpolateHexColor("#f0b234", "#d97706", factor);
        }
    }

    if (pChange > 0.005) {
        const factor = Math.min(1, Math.max(0, pChange / 3.0));
        return interpolateHexColor("#30b95b", "#005e2a", factor);
    }
    if (pChange < -0.005) {
        const factor = Math.min(1, Math.max(0, Math.abs(pChange) / 2.0));
        return interpolateHexColor("#e38f93", "#b30015", factor);
    }
    return "#707070";
}

/**
 * Bruls squarified treemap with landscape-first vertical columns (curW >= curH)
 * so highest gains sit top-left flowing smoothly to deepest losses bottom-right.
 */
export function computeSquarifiedTreemap(items, width, height) {
    if (!items || items.length === 0 || width <= 0 || height <= 0) return [];
    if (items.length === 1) {
        return [{ ...items[0], x: 0, y: 0, w: width, h: height }];
    }

    const totalWeight = items.reduce((s, it) => s + (it.size || 1), 0);
    if (totalWeight <= 0) return [];

    const normItems = items.map((it) => ({
        ...it,
        area: ((it.size || 1) / totalWeight) * (width * height),
    }));

    const results = [];
    let curX = 0;
    let curY = 0;
    let curW = width;
    let curH = height;
    let row = [];

    function worst(r, w) {
        if (!r.length || w <= 0) return Infinity;
        const rowArea = r.reduce((s, c) => s + c.area, 0);
        if (rowArea <= 0) return Infinity;
        const s2 = rowArea * rowArea;
        const w2 = w * w;
        let maxR = 0;
        for (const c of r) {
            if (c.area <= 0) continue;
            const ratio = Math.max((w2 * c.area) / s2, s2 / (w2 * c.area));
            if (ratio > maxR) maxR = ratio;
        }
        return maxR;
    }

    function layoutRow(r, sideLength, isVerticalColumn) {
        const rowArea = r.reduce((s, c) => s + c.area, 0);
        if (rowArea <= 0 || sideLength <= 0) return;
        const thickness = rowArea / sideLength;
        let offset = 0;

        for (const item of r) {
            const length = thickness > 0 ? item.area / thickness : 0;
            if (isVerticalColumn) {
                results.push({
                    ...item,
                    x: curX,
                    y: curY + offset,
                    w: Math.max(0, thickness),
                    h: Math.max(0, length),
                });
            } else {
                results.push({
                    ...item,
                    x: curX + offset,
                    y: curY,
                    w: Math.max(0, length),
                    h: Math.max(0, thickness),
                });
            }
            offset += length;
        }

        if (isVerticalColumn) {
            curX += thickness;
            curW -= thickness;
        } else {
            curY += thickness;
            curH -= thickness;
        }
    }

    for (let i = 0; i < normItems.length; i++) {
        const item = normItems[i];
        const isVerticalColumn = curW >= curH;
        const side = isVerticalColumn ? curH : curW;

        if (row.length === 0) {
            row.push(item);
        } else {
            const prevWorst = worst(row, side);
            const nextWorst = worst([...row, item], side);
            if (nextWorst <= prevWorst) {
                row.push(item);
            } else {
                layoutRow(row, side, isVerticalColumn);
                row = [item];
            }
        }
    }

    if (row.length > 0) {
        const isVerticalColumn = curW >= curH;
        const side = isVerticalColumn ? curH : curW;
        layoutRow(row, side, isVerticalColumn);
    }

    return results;
}
