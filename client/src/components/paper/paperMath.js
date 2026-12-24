// components/paper/paperMath.js — pure portfolio, margin, live MTM, and CSV helpers

const CRYPTO_SET = new Set(["BTC", "ETH", "SOL"]);

export function isCryptoSymbol(sym) {
    const s = String(sym || "").toUpperCase();
    return CRYPTO_SET.has(s) || s.startsWith("BTC") || s.startsWith("ETH") || s.startsWith("SOL");
}

export function getPositionMarginBlocked(pos, spot = null) {
    if (!pos) return 0;
    const lots = Number(pos.lots || 1);
    const lotSize = Number(pos.lot_size || 50);
    const totalShares = lots * lotSize;
    const isLong = pos.side === "long" || pos.side === "buy";

    if (pos.margin_blocked != null && Number(pos.margin_blocked) > 0) {
        return Number(pos.margin_blocked);
    }
    if (isLong) {
        const entry = Number(pos.entry_price || 0);
        return Math.round(entry * totalShares * 100) / 100;
    }
    const refPrice = Number(spot || pos.strike || 0);
    const notional = refPrice * totalShares;
    const marginRate = isCryptoSymbol(pos.symbol) ? 0.05 : 0.085;
    return Math.round(notional * marginRate * 100) / 100;
}

/**
 * Compute live MTM metrics for a single open position (all stored prices are in ₹ INR).
 */
export function computeLivePositionMetrics(pos, livePriceOverride = null) {
    const entry = Number(pos.entry_price || 0);
    const lots = Number(pos.lots || 1);
    const lotSize = Number(pos.lot_size || 50);
    const qty = lots * lotSize;
    const isLong = pos.side === "long" || pos.side === "buy";

    const current = livePriceOverride != null && Number(livePriceOverride) > 0
        ? Number(livePriceOverride)
        : pos.current_price != null && Number(pos.current_price) > 0
            ? Number(pos.current_price)
            : pos.livePrice != null && Number(pos.livePrice) > 0
                ? Number(pos.livePrice)
                : entry;

    const unrealizedPnl = isLong
        ? (current - entry) * qty
        : (entry - current) * qty;

    // Correctly reflect positive % gain when short option premium drops
    const pnlPct = entry > 0
        ? (isLong ? ((current - entry) / entry) * 100 : ((entry - current) / entry) * 100)
        : 0;

    return {
        current,
        qty,
        unrealizedPnl: Math.round(unrealizedPnl * 100) / 100,
        pnlPct: Math.round(pnlPct * 100) / 100,
    };
}

/**
 * Exact portfolio summary reconciling Available Cash + Open Margin + Live MTM + Realized P&L.
 *
 * Accounting proof:
 * - Long open: cash debited `entry * qty`. Current liquidation value = `current * qty` = `entry*qty + unrealizedPnl`.
 * - Short open: cash credited `entry * qty`, debited `margin_blocked`.
 *   Net liquidation value added back to cash = `margin_blocked - current * qty`
 *   = `margin_blocked - entry * qty + unrealizedPnl`.
 */
export function computePortfolioSummary({ walletBalance = 0, openPositions = [], closedPositions = [] }) {
    const availableCash = Number(walletBalance || 0);
    let marginBlocked = 0;
    let unrealizedPnl = 0;
    let netOpenLiquidation = 0;

    for (const pos of openPositions) {
        const right = String(pos.option_type || pos.opt_right || "").toUpperCase();
        const isFut = right === "FUT";
        const isLong = pos.side === "long" || pos.side === "buy";
        const { current, qty, unrealizedPnl: uPnl } = computeLivePositionMetrics(pos);
        const blocked = getPositionMarginBlocked(pos);
        marginBlocked += blocked;
        unrealizedPnl += uPnl;
        if (isFut) {
            // Futures block margin on both sides (no premium exchanged); liquidation value = margin + unrealized P&L
            netOpenLiquidation += blocked + uPnl;
        } else if (isLong) {
            netOpenLiquidation += current * qty;
        } else {
            netOpenLiquidation += blocked - current * qty;
        }
    }

    let realizedPnl = 0;
    let wins = 0;
    let losses = 0;
    let grossProfit = 0;
    let grossLoss = 0;

    for (const pos of closedPositions) {
        const pnl = Number(pos.realized_pnl || 0);
        realizedPnl += pnl;
        if (pnl > 0) {
            wins += 1;
            grossProfit += pnl;
        } else if (pnl < 0) {
            losses += 1;
            grossLoss += Math.abs(pnl);
        }
    }

    const totalClosed = closedPositions.length;
    const winRate = totalClosed > 0 ? Math.round((wins / totalClosed) * 100) : 0;
    const avgTradePnl = totalClosed > 0 ? realizedPnl / totalClosed : 0;
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0;
    const netEquity = availableCash + netOpenLiquidation;

    return {
        availableCash,
        marginBlocked,
        unrealizedPnl,
        realizedPnl,
        netEquity,
        totalClosed,
        wins,
        losses,
        winRate,
        avgTradePnl,
        profitFactor,
    };
}

export function exportClosedTradesCsv(closedPositions = []) {
    const headers = [
        "ID",
        "Symbol",
        "Expiry",
        "Strike",
        "Option",
        "Side",
        "Lots",
        "Lot Size",
        "Entry Price (INR)",
        "Exit Price (INR)",
        "Realized P&L (INR)",
        "Exit Reason",
        "Entry Time",
        "Exit Time",
    ];
    const escape = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = closedPositions.map((p) => [
        p.id,
        p.symbol,
        String(p.expiry || "").slice(0, 10),
        p.strike,
        p.option_type || p.opt_right,
        p.side === "long" ? "BUY" : "SELL",
        p.lots,
        p.lot_size,
        p.entry_price,
        p.exit_price,
        p.realized_pnl,
        p.exit_reason || "manual",
        p.entry_time || "",
        p.closed_at || p.exit_time || "",
    ]);
    const csv = [headers.map(escape).join(","), ...rows.map((r) => r.map(escape).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bazaarsync_paper_trades_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
}
