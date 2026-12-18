/**
 * Greek Taylor-expansion Expected Premium Change / Move (EPC / EPM) calculator:
 *
 *   EPM = (Delta * dS)
 *       + (0.5 * Gamma * dS^2)
 *       - (|Theta| * daysElapsed)
 *       + (Vega * dIvExpected)
 *
 * Where:
 *   - delta: option delta ([-1, 1])
 *   - gamma: option gamma (per 1-pt underlying move)
 *   - theta: daily time decay (INR per calendar day; formula always subtracts |theta| * daysElapsed)
 *   - vega: sensitivity per +1% IV change (percentage points, e.g. +2.0 = +2% IV)
 *   - deltaSpot (dS): signed spot change in underlying points
 *   - daysElapsed: time elapsed in days (>= 0)
 *   - deltaIvPct (dIvExpected): expected change in IV (percentage points, e.g. +1.5 or -2.0)
 */

const TICK_FLOOR = 0.05;

export function estimateOneSigmaSpotMove({ spotPrice, atmIvPct, days = 1 }) {
    const s = Number(spotPrice);
    const iv = Number(atmIvPct);
    const d = Math.max(1 / 24, Number(days) || 1);
    if (!Number.isFinite(s) || s <= 0 || !Number.isFinite(iv) || iv <= 0) return 100;
    const raw = s * (iv / 100) * Math.sqrt(d / 365);
    // Round to crisp 5-point increments for clean UI controls on index/stock moves
    return Math.max(5, Math.round(raw / 5) * 5);
}

export function computeGreekEpc({
    ltp = 0,
    delta = 0,
    gamma = 0,
    theta = 0,
    vega = 0,
    deltaSpot = 0,
    daysElapsed = 0,
    deltaIvPct = 0,
} = {}) {
    const cleanLtp = Number.isFinite(Number(ltp)) ? Number(ltp) : 0;
    const d = Number.isFinite(Number(delta)) ? Number(delta) : 0;
    const g = Number.isFinite(Number(gamma)) ? Number(gamma) : 0;
    const th = Number.isFinite(Number(theta)) ? Math.abs(Number(theta)) : 0;
    const v = Number.isFinite(Number(vega)) ? Number(vega) : 0;
    const dS = Number.isFinite(Number(deltaSpot)) ? Number(deltaSpot) : 0;
    const days = Number.isFinite(Number(daysElapsed)) ? Math.max(0, Number(daysElapsed)) : 0;
    const dIv = Number.isFinite(Number(deltaIvPct)) ? Number(deltaIvPct) : 0;

    const deltaTerm = d * dS;
    const gammaTerm = 0.5 * g * dS * dS;
    const thetaTerm = -th * days;
    const vegaTerm = v * dIv;

    const epc = deltaTerm + gammaTerm + thetaTerm + vegaTerm;
    const rawProjectedLtp = cleanLtp + epc;
    const projectedLtp = cleanLtp > 0 ? Math.max(TICK_FLOOR, rawProjectedLtp) : Math.max(0, rawProjectedLtp);
    const epcPct = cleanLtp > 0 ? (epc / cleanLtp) * 100 : 0;

    return {
        deltaTerm: Number(deltaTerm.toFixed(2)),
        gammaTerm: Number(gammaTerm.toFixed(2)),
        thetaTerm: Number(thetaTerm.toFixed(2)),
        vegaTerm: Number(vegaTerm.toFixed(2)),
        epc: Number(epc.toFixed(2)),
        projectedLtp: Number(projectedLtp.toFixed(2)),
        rawProjectedLtp: Number(rawProjectedLtp.toFixed(2)),
        epcPct: Number(epcPct.toFixed(2)),
    };
}
