// components/overlayBadgeRegistry.js
// Tiny shared coordinator for custom TradingView chart overlays:
//   1. Cross-overlay right-edge price badge de-overlapping (PDH/PDL + Auto Fib + AVWAP)
//      so badges NEVER collide regardless of symbol, timeframe, or zoom.
//   2. Detects when a TradingView modal/dialog (e.g. Chart Settings) is open inside the
//      same-origin iframe so custom overlays gracefully step aside (never occlude dialogs!).

const _badgesByOwner = new Map(); // owner -> [{ id, rawY, height }]
let _resolved = new Map(); // `${owner}:${id}` -> resolvedY
let _version = 0;

function sameItems(prev, next) {
    if (!prev && !next) return true;
    if (!prev || !next || prev.length !== next.length) return false;
    for (let i = 0; i < prev.length; i++) {
        if (
            prev[i].id !== next[i].id ||
            Math.abs(prev[i].rawY - next[i].rawY) > 0.5 ||
            (prev[i].height || 15) !== (next[i].height || 15)
        ) {
            return false;
        }
    }
    return true;
}

function recompute(plotH = 600) {
    const all = [];
    for (const [owner, list] of _badgesByOwner.entries()) {
        for (const item of list) {
            all.push({ key: `${owner}:${item.id}`, rawY: item.rawY, h: item.height || 15 });
        }
    }
    all.sort((a, b) => a.rawY - b.rawY || a.key.localeCompare(b.key));
    const next = new Map();
    const minY = 9;
    const maxY = Math.max(40, plotH - 9);
    for (let i = 0; i < all.length; i++) {
        let y = Math.max(minY, Math.min(maxY, all[i].rawY));
        if (i > 0) {
            const prevY = next.get(all[i - 1].key);
            const need = Math.max(17, all[i].h);
            if (y - prevY < need) y = prevY + need;
        }
        next.set(all[i].key, y);
    }
    // Pull back up from bottom edge if nudged past maxY
    for (let i = all.length - 1; i >= 0; i--) {
        let y = next.get(all[i].key);
        if (y > maxY) {
            y = maxY;
            next.set(all[i].key, y);
        }
        if (i > 0) {
            const prevKey = all[i - 1].key;
            const prevY = next.get(prevKey);
            const need = Math.max(17, all[i - 1].h);
            if (y - prevY < need) next.set(prevKey, Math.max(minY, y - need));
        }
    }
    _resolved = next;
}

export function setOwnerBadges(owner, items, plotH = 600) {
    const prev = _badgesByOwner.get(owner);
    const normalized = items && items.length ? items : null;
    if (sameItems(prev, normalized)) return;
    if (!normalized) _badgesByOwner.delete(owner);
    else _badgesByOwner.set(owner, normalized);
    recompute(plotH);
    _version++;
}

export function clearOwnerBadges(owner) {
    if (_badgesByOwner.delete(owner)) {
        recompute();
        _version++;
    }
}

export function getBadgeRegistryVersion() {
    return _version;
}

export function getResolvedBadgeY(owner, id, fallbackY) {
    const y = _resolved.get(`${owner}:${id}`);
    return y !== undefined ? y : fallbackY;
}

/**
 * Returns true if TradingView's own iframe currently has a visible modal dialog open
 * (e.g. Chart Settings, Indicator Properties, Save Layout) so custom canvases step aside.
 */
export function hasOpenIframeDialog(iframe) {
    if (!iframe) return false;
    let doc;
    try {
        doc = iframe.contentDocument;
    } catch {
        return false;
    }
    if (!doc) return false;
    const candidates = doc.querySelectorAll('[data-dialog-name], [role="dialog"], div[class*="dialog-"]');
    for (const el of candidates) {
        if (!el || el.offsetParent === null) continue;
        const r = el.getBoundingClientRect();
        if (r.width >= 200 && r.height >= 140) return true;
    }
    return false;
}

export const LEGEND_ROW_STRIDE = 22;

// Tiny per-iframe cache so 6 overlays calling getLegendRowTop() in rAF share one DOM read (~80ms).
let _legendMeasureAt = 0;
let _legendMeasureBase = null;
let _legendMeasureIframe = null;

function fallbackLegendBase(chart, baseTop) {
    try {
        const studies = typeof chart?.getAllStudies === "function" ? chart.getAllStudies() || [] : [];
        const visibleMainLines = Math.min(4, studies.length);
        return baseTop + 56 + visibleMainLines * 22;
    } catch {
        return baseTop + 78;
    }
}

/**
 * Computes the exact `top` pixel coordinate (relative to `containerEl`) for a custom
 * overlay's TradingView-style legend row at slot `stackOffsetIndex`.
 * Measures the REAL rendered bottom edge of TradingView's native main-pane legend
 * (including its collapse `[ ^ ]` toggle button), ignoring separate lower-pane studies
 * (RSI/MACD/etc.), so custom indicator rows NEVER overlap native legends or each other.
 */
export function getLegendRowTop(containerEl, hostEl, chart, baseTop, stackOffsetIndex = 0) {
    const slot = Math.max(0, stackOffsetIndex | 0);
    const iframe = hostEl?.querySelector?.("iframe") || null;
    const now = performance.now();

    if (iframe && containerEl && (_legendMeasureIframe !== iframe || now - _legendMeasureAt > 120 || _legendMeasureBase == null)) {
        _legendMeasureIframe = iframe;
        _legendMeasureAt = now;
        let measured = null;
        try {
            const doc = iframe.contentDocument;
            if (doc) {
                const containerRect = containerEl.getBoundingClientRect();
                const iframeRect = iframe.getBoundingClientRect();
                const offsetY = iframeRect.top - containerRect.top;
                const plotLimitY = baseTop + Math.max(120, Math.min(260, (iframeRect.height || 400) * 0.45));

                // Measure main-pane legend items (top-left, excluding lower panes)
                let bottomY = -1;
                let sourceBottomY = -1;
                const selectors = [
                    '[data-name="legend-series-item"]',
                    '[data-name="legend-source-item"]',
                    '[data-name="legend-toggle-button"]',
                    'button[class*="toggler-"]',
                    'div[class*="sourcesWrapper-"] button[class*="button-"]',
                ];
                const els = doc.querySelectorAll(selectors.join(","));
                for (const el of els) {
                    if (!el || el.offsetParent === null) continue;
                    const r = el.getBoundingClientRect();
                    if (r.width < 12 || r.height < 10) continue;
                    const topRel = offsetY + r.top;
                    const botRel = offsetY + r.bottom;
                    // Only consider items belonging to the main (top) chart pane
                    if (topRel < baseTop - 6 || topRel > plotLimitY) continue;
                    // Ignore right-side controls
                    if (r.left > Math.max(360, iframeRect.width * 0.65)) continue;
                    if (botRel > bottomY) bottomY = botRel;
                    if (el.getAttribute("data-name") === "legend-source-item" || el.getAttribute("data-name") === "legend-series-item") {
                        if (botRel > sourceBottomY) sourceBottomY = botRel;
                    }
                }
                // Also detect the small TradingView `[ ^ ]` collapse-legend chevron button
                // regardless of minified class hash (it sits just beneath the last legend row at x < 140).
                if (sourceBottomY > baseTop + 18) {
                    const buttons = doc.querySelectorAll('button, [role="button"]');
                    for (const btn of buttons) {
                        if (!btn || btn.offsetParent === null) continue;
                        const r = btn.getBoundingClientRect();
                        if (r.width < 14 || r.width > 48 || r.height < 12 || r.height > 32) continue;
                        if (r.left > 140) continue;
                        const topRel = offsetY + r.top;
                        const botRel = offsetY + r.bottom;
                        if (topRel >= sourceBottomY - 4 && topRel <= sourceBottomY + 26 && botRel > bottomY) {
                            bottomY = botRel;
                        }
                    }
                }
                if (bottomY > baseTop + 18) {
                    // Add extra breathing room if we didn't explicitly see the chevron toggle button
                    const hasExtraClearance = sourceBottomY > 0 && bottomY > sourceBottomY + 12;
                    measured = Math.round(bottomY + (hasExtraClearance ? 6 : 24));
                }
            }
        } catch {
            measured = null;
        }
        _legendMeasureBase = measured;
    }

    const startTop = _legendMeasureBase != null ? Math.max(baseTop + 28, _legendMeasureBase) : fallbackLegendBase(chart, baseTop);
    return startTop + slot * LEGEND_ROW_STRIDE;
}

/**
 * Returns crisp translucent pill colors for custom legend rows so text stays
 * 100% readable even when candles/wicks pass directly underneath (TradingView style).
 */
export function getLegendChipColors(theme, isDark, hoveredOrOpen, activeBorderColor) {
    const isLight = !isDark || theme === "light";
    if (theme === "ocean") {
        return {
            backgroundColor: hoveredOrOpen ? "rgba(11, 34, 53, 0.94)" : "rgba(11, 34, 53, 0.78)",
            border: `1px solid ${hoveredOrOpen ? activeBorderColor || "rgba(56, 189, 248, 0.42)" : "rgba(56, 189, 248, 0.16)"}`,
        };
    }
    if (isLight) {
        return {
            backgroundColor: hoveredOrOpen ? "rgba(255, 255, 255, 0.96)" : "rgba(255, 255, 255, 0.84)",
            border: `1px solid ${hoveredOrOpen ? activeBorderColor || "rgba(15, 23, 42, 0.22)" : "rgba(15, 23, 42, 0.10)"}`,
        };
    }
    return {
        backgroundColor: hoveredOrOpen ? "rgba(19, 23, 34, 0.94)" : "rgba(19, 23, 34, 0.78)",
        border: `1px solid ${hoveredOrOpen ? activeBorderColor || "rgba(148, 163, 184, 0.34)" : "rgba(148, 163, 184, 0.14)"}`,
    };
}
