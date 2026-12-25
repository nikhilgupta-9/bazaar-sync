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
            const need = Math.max(15, all[i].h);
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
            const need = Math.max(15, all[i - 1].h);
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
