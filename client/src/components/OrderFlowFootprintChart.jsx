import { useEffect, useRef, useState, useMemo, useCallback } from "react";
import { FiSettings, FiX, FiRotateCcw, FiZoomIn, FiZoomOut, FiRefreshCw } from "react-icons/fi";
import { useTheme } from "../context/ThemeContext";
import { formatReadableContract } from "../lib/tvDatafeed";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5001";

const DEFAULT_OF_SETTINGS = {
    showVolume: true,
    showFootprint: true,
    showBigTrades: true,
    showProfile: true,
    showDelta: true,
    showCvd: true,
    showAbsorption: true,
    bidColor: "#ff1744",
    askColor: "#00c853",
    bigBuyColor: "#00c853",
    bigSellColor: "#ff1744",
    pocColor: "#ffb300",
    bgOpacity: 0.42,
    imbalanceRatio: 2.0,
    bigTradeMult: 1.35,
};

function fmtVol(v) {
    const n = Number(v) || 0;
    const abs = Math.abs(n);
    const sign = n < 0 ? "−" : "";
    if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(1)}M`;
    if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(abs >= 1e4 ? 0 : 1)}K`;
    return `${sign}${Math.round(abs)}`;
}

function fmtSigned(v) {
    const n = Number(v) || 0;
    if (n > 0) return `+${fmtVol(n)}`;
    return fmtVol(n);
}

function fmtPrice(p) {
    const n = Number(p) || 0;
    return n > 1000 ? n.toFixed(1) : n.toFixed(2);
}

function fmtBarTime(sec, isDaily) {
    const d = new Date((sec + (isDaily ? 0 : 19800)) * 1000);
    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
    const day = d.getUTCDate();
    if (isDaily) return `${day} ${mon}`;
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    return `${day} ${mon} ${hh}:${mm}`;
}

function istDateKey(sec) {
    const d = new Date((sec + 19800) * 1000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
}

// Compute OHLCV-estimated Bid (Seller) × Ask (Buyer) footprint cells per bar.
// Note: Exchange feeds here carry OHLCV (not tick-level trade-aggressor prints),
// so volume is distributed across price rows weighted toward close/wick structure
// and split into buyer (ask) vs seller (bid) proportionally.
function buildFootprintBars(rawBars, imbalanceRatio = 2.0, bigTradeMult = 1.35) {
    if (!rawBars.length) return { bars: [], avgVol: 0, isDaily: false };
    const ranges = rawBars.map((b) => Math.max(0.01, b.high - b.low));
    const medRange = [...ranges].sort((a, b) => a - b)[Math.floor(ranges.length / 2)] || 1;
    const rawStep = Math.max(0.05, medRange / 6);
    const pow = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const mult = rawStep / pow;
    const niceMult = mult < 1.5 ? 1 : mult < 3 ? 2 : mult < 7 ? 5 : 10;
    const tickStep = Math.max(0.05, niceMult * pow);

    const avgVol = rawBars.reduce((acc, b) => acc + (b.volume || 0), 0) / Math.max(1, rawBars.length);
    const bars = [];
    let cvd = 0;
    let prevDay = null;
    const isDaily = rawBars.length > 1 && rawBars[1].time - rawBars[0].time >= 18 * 3600;

    for (let i = 0; i < rawBars.length; i++) {
        const b = rawBars[i];
        const dk = istDateKey(b.time);
        if (!isDaily && dk !== prevDay) {
            prevDay = dk;
            cvd = 0;
        }
        const vol = Math.max(1, b.volume || Math.round((Math.abs(b.high - b.low) + Math.abs(b.close - b.open)) * 100));
        const loIdx = Math.floor(b.low / tickStep);
        const hiIdx = Math.max(loIdx, Math.ceil(b.high / tickStep));
        const cappedHi = hiIdx - loIdx > 12 ? loIdx + 12 : hiIdx;
        const step = cappedHi > loIdx ? (b.high - b.low) / (cappedHi - loIdx) : tickStep;
        const rowCount = cappedHi - loIdx + 1;
        const span = Math.max(0.0001, b.high - b.low);
        const bodyMid = (b.open + b.close) / 2;
        const bodyHigh = Math.max(b.open, b.close);
        const bodyLow = Math.min(b.open, b.close);
        const isBull = b.close >= b.open;
        const chg = b.close - b.open;
        const chgPct = b.open > 0 ? (chg / b.open) * 100 : 0;

        const weights = [];
        let wSum = 0;
        for (let r = 0; r < rowCount; r++) {
            const p = b.low + r * step;
            const inBody = p >= bodyLow && p <= bodyHigh;
            const distClose = Math.abs(p - b.close) / span;
            const distMid = Math.abs(p - bodyMid) / span;
            const w = (inBody ? 1.8 : 0.7) + (1 - distClose) * 0.9 + (1 - distMid) * 0.5;
            weights.push(w);
            wSum += w;
        }

        const cells = [];
        let barBuy = 0;
        let barSell = 0;
        let pocCell = null;
        for (let r = 0; r < rowCount; r++) {
            const p = b.low + r * step;
            const rowVol = (vol * weights[r]) / wSum;
            const posInBar = (p - b.low) / span;
            let askFrac = isBull ? 0.56 + (posInBar - 0.5) * 0.28 : 0.44 + (posInBar - 0.5) * 0.28;
            askFrac = Math.max(0.08, Math.min(0.92, askFrac));
            const ask = Math.round(rowVol * askFrac);
            const bid = Math.max(0, Math.round(rowVol - ask));
            barBuy += ask;
            barSell += bid;
            const cell = { price: p, bid, ask, total: bid + ask, buyImb: false, sellImb: false };
            cells.push(cell);
            if (!pocCell || cell.total > pocCell.total) pocCell = cell;
        }

        let imbCount = 0;
        for (let r = 0; r < cells.length; r++) {
            if (r > 0 && cells[r].ask > 0 && cells[r].ask >= Math.max(1, cells[r - 1].bid) * imbalanceRatio) {
                cells[r].buyImb = true;
                imbCount++;
            }
            if (r < cells.length - 1 && cells[r].bid > 0 && cells[r].bid >= Math.max(1, cells[r + 1].ask) * imbalanceRatio) {
                cells[r].sellImb = true;
                imbCount++;
            }
        }

        const delta = barBuy - barSell;
        cvd += delta;
        const isBig = avgVol > 0 && vol >= avgVol * bigTradeMult;
        const body = Math.abs(b.close - b.open);
        const isAbsorption = avgVol > 0 && vol >= avgVol * 1.25 && body <= span * 0.42;

        bars.push({
            ...b,
            vol,
            cells,
            pocPrice: pocCell ? pocCell.price : b.close,
            pocVol: pocCell ? pocCell.total : vol,
            buyVol: barBuy,
            sellVol: barSell,
            buyPct: Math.round((barBuy / Math.max(1, barBuy + barSell)) * 100),
            delta,
            cvd,
            chg,
            chgPct,
            imbCount,
            isBig,
            isAbsorption,
            isBull,
        });
    }
    return { bars, avgVol, isDaily };
}

function computeProfile(visibleBars, rows = 28) {
    if (!visibleBars.length) return { bins: [], pocPrice: 0, vahPrice: 0, valPrice: 0, maxBin: 1, lo: 0, hi: 1 };
    let lo = Infinity;
    let hi = -Infinity;
    for (const b of visibleBars) {
        if (b.low < lo) lo = b.low;
        if (b.high > hi) hi = b.high;
    }
    if (!Number.isFinite(lo) || hi <= lo) {
        return { bins: [], pocPrice: visibleBars[0].close, vahPrice: visibleBars[0].close, valPrice: visibleBars[0].close, maxBin: 1, lo: lo || 0, hi: (hi || 1) + 1 };
    }
    const step = (hi - lo) / rows;
    const bins = Array.from({ length: rows }, (_, i) => ({ price: lo + (i + 0.5) * step, buy: 0, sell: 0, total: 0 }));
    for (const b of visibleBars) {
        for (const c of b.cells) {
            const idx = Math.max(0, Math.min(rows - 1, Math.floor((c.price - lo) / step)));
            bins[idx].buy += c.ask;
            bins[idx].sell += c.bid;
            bins[idx].total += c.total;
        }
    }
    let pocIdx = 0;
    let totalVol = 0;
    let maxBin = 1;
    for (let i = 0; i < bins.length; i++) {
        totalVol += bins[i].total;
        if (bins[i].total > bins[pocIdx].total) pocIdx = i;
        if (bins[i].total > maxBin) maxBin = bins[i].total;
    }
    let loIdx = pocIdx;
    let hiIdx = pocIdx;
    let acc = bins[pocIdx].total;
    const target = totalVol * 0.7;
    while (acc < target && (loIdx > 0 || hiIdx < bins.length - 1)) {
        const left = loIdx > 0 ? bins[loIdx - 1].total : -1;
        const right = hiIdx < bins.length - 1 ? bins[hiIdx + 1].total : -1;
        if (right >= left && hiIdx < bins.length - 1) {
            hiIdx++;
            acc += bins[hiIdx].total;
        } else if (loIdx > 0) {
            loIdx--;
            acc += bins[loIdx].total;
        } else {
            break;
        }
    }
    return {
        bins,
        pocPrice: bins[pocIdx].price,
        vahPrice: lo + (hiIdx + 1) * step,
        valPrice: lo + loIdx * step,
        maxBin,
        lo,
        hi,
    };
}

export default function OrderFlowFootprintChart({
    symbol = "NIFTY",
    resolution = "15",
    layers = null,
    onToggleLayer = null,
    onClose,
}) {
    const { isDark } = useTheme();
    const canvasRef = useRef(null);
    const wrapRef = useRef(null);
    const [rawBars, setRawBars] = useState([]);
    const [loading, setLoading] = useState(true);
    const [err, setErr] = useState("");
    const [settings, setSettings] = useState(DEFAULT_OF_SETTINGS);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [visibleCount, setVisibleCount] = useState(11);
    const [panOffset, setPanOffset] = useState(0);
    const [isDragging, setIsDragging] = useState(false);
    const [hoverPos, setHoverPos] = useState(null);
    const dragRef = useRef(null);
    const wheelAccumYRef = useRef(0);
    const wheelAccumXRef = useRef(0);
    const lastZoomAtRef = useRef(0);

    const effective = useMemo(
        () => ({
            ...settings,
            showVolume: layers ? !!layers.showVolume : settings.showVolume,
            showFootprint: layers ? !!layers.showFootprint : settings.showFootprint,
            showBigTrades: layers ? !!layers.showBigTrades : settings.showBigTrades,
            showProfile: layers ? !!layers.showProfile : settings.showProfile,
            showDelta: layers ? !!layers.showDelta : settings.showDelta,
            showCvd: layers ? !!layers.showCvd : settings.showCvd,
            showAbsorption: layers ? !!layers.showAbsorption : settings.showAbsorption,
        }),
        [settings, layers]
    );

    const toggleLayer = (key) => {
        if (typeof onToggleLayer === "function") {
            onToggleLayer(key);
        } else {
            setSettings((s) => ({ ...s, [key]: !s[key] }));
        }
    };

    const hoverIdx = hoverPos ? hoverPos.idx : null;

    const loadBars = useCallback(async () => {
        setLoading(true);
        setErr("");
        try {
            const now = Math.floor(Date.now() / 1000);
            const lookback = resolution === "1D" || resolution === "1W" ? 365 * 86400 : 12 * 86400;
            const qs = new URLSearchParams({
                symbol,
                resolution: String(resolution || "15"),
                from: String(now - lookback),
                to: String(now + 86400),
            });
            const res = await fetch(`${API_URL}/api/tv/history?${qs}`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            if (data.s !== "ok" || !Array.isArray(data.t) || !data.t.length) {
                setRawBars([]);
                setErr("No bars available for this symbol/timeframe.");
                return;
            }
            const parsed = data.t.map((t, i) => ({
                time: t,
                open: data.o[i],
                high: data.h[i],
                low: data.l[i],
                close: data.c[i],
                volume: data.v ? data.v[i] : 0,
            }));
            setRawBars(parsed.slice(-200));
            setPanOffset(0);
        } catch (e) {
            setErr(e.message || "Failed to load order flow data");
            setRawBars([]);
        } finally {
            setLoading(false);
        }
    }, [symbol, resolution]);

    useEffect(() => {
        loadBars();
    }, [loadBars]);

    // Smooth non-passive wheel listener: dampens trackpad sensitivity & supports horizontal pan
    useEffect(() => {
        const el = wrapRef.current;
        if (!el) return;
        const onWheel = (e) => {
            e.preventDefault();
            e.stopPropagation();

            const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 120 : 1;
            const dy = e.deltaY * unit;
            const dx = (e.deltaX || (e.shiftKey ? e.deltaY : 0)) * unit;

            // Horizontal pan (trackpad two-finger swipe left/right or Shift+wheel)
            if (Math.abs(dx) > Math.abs(dy) * 0.85 || e.shiftKey) {
                wheelAccumXRef.current += dx;
                const PAN_THRESHOLD = 48;
                if (Math.abs(wheelAccumXRef.current) >= PAN_THRESHOLD) {
                    const step = wheelAccumXRef.current > 0 ? -1 : 1;
                    wheelAccumXRef.current = 0;
                    setPanOffset((prev) => Math.max(0, prev + step));
                }
                return;
            }

            // Dampened zoom: require meaningful scroll distance & 65ms cooldown -> always ±1 bar step
            const now = Date.now();
            wheelAccumYRef.current += dy;
            const ZOOM_THRESHOLD = 72;
            if (Math.abs(wheelAccumYRef.current) >= ZOOM_THRESHOLD && now - lastZoomAtRef.current >= 65) {
                const zoomStep = wheelAccumYRef.current > 0 ? 1 : -1;
                wheelAccumYRef.current = 0;
                lastZoomAtRef.current = now;
                setVisibleCount((prev) => Math.max(6, Math.min(36, prev + zoomStep)));
            }
        };
        el.addEventListener("wheel", onWheel, { passive: false });
        return () => el.removeEventListener("wheel", onWheel);
    }, []);

    const { bars: fpBars, avgVol, isDaily } = useMemo(
        () => buildFootprintBars(rawBars, effective.imbalanceRatio, effective.bigTradeMult),
        [rawBars, effective.imbalanceRatio, effective.bigTradeMult]
    );

    const clampedOffset = Math.max(0, Math.min(Math.max(0, fpBars.length - 4), panOffset));
    const endIdx = Math.max(0, fpBars.length - clampedOffset);
    const startIdx = Math.max(0, endIdx - visibleCount);
    const visibleBars = useMemo(() => fpBars.slice(startIdx, endIdx), [fpBars, startIdx, endIdx]);
    const profile = useMemo(() => computeProfile(visibleBars, 26), [visibleBars]);

    const stats = useMemo(() => {
        let totalVol = 0;
        let buyVol = 0;
        let sellVol = 0;
        let hi = -Infinity;
        let lo = Infinity;
        for (const b of visibleBars) {
            totalVol += b.vol;
            buyVol += b.buyVol;
            sellVol += b.sellVol;
            if (b.high > hi) hi = b.high;
            if (b.low < lo) lo = b.low;
        }
        const netDelta = buyVol - sellVol;
        const lastCvd = visibleBars.length ? visibleBars[visibleBars.length - 1].cvd : 0;
        const firstOpen = visibleBars.length ? visibleBars[0].open : 0;
        const lastClose = visibleBars.length ? visibleBars[visibleBars.length - 1].close : 0;
        const rangeChg = lastClose - firstOpen;
        const rangeChgPct = firstOpen > 0 ? (rangeChg / firstOpen) * 100 : 0;
        const buyPct = totalVol > 0 ? Math.round((buyVol / totalVol) * 100) : 50;
        const sellPct = 100 - buyPct;
        return {
            totalVol,
            buyVol,
            sellVol,
            buyPct,
            sellPct,
            netDelta,
            lastCvd,
            hi: Number.isFinite(hi) ? hi : 0,
            lo: Number.isFinite(lo) ? lo : 0,
            rangeChg,
            rangeChgPct,
        };
    }, [visibleBars]);

    useEffect(() => {
        const canvas = canvasRef.current;
        const wrap = wrapRef.current;
        if (!canvas || !wrap) return;

        const draw = () => {
            const rect = wrap.getBoundingClientRect();
            const width = Math.max(320, Math.floor(rect.width));
            const height = Math.max(320, Math.floor(rect.height));
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            canvas.width = width * dpr;
            canvas.height = height * dpr;
            canvas.style.width = `${width}px`;
            canvas.style.height = `${height}px`;

            const ctx = canvas.getContext("2d");
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            const bg = isDark ? "#0b1420" : "#ffffff";
            const gridCol = isDark ? "rgba(255,255,255,0.045)" : "rgba(15,23,42,0.05)";
            const mutedCol = isDark ? "#787b86" : "#64748b";
            const sepCol = isDark ? "#1e293b" : "#e2e8f0";
            const fontStack = '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, sans-serif';

            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, width, height);

            if (!visibleBars.length) return;

            const rightAxisW = 74;
            const profileW = effective.showProfile ? Math.min(120, width * 0.14) : 0;
            const plotLeft = 10;
            const plotRight = width - rightAxisW - profileW;
            const plotW = Math.max(120, plotRight - plotLeft);

            const timeAxisH = 22;
            const deltaH = effective.showDelta ? Math.round(height * 0.18) : 0;
            const cvdH = effective.showCvd ? Math.round(height * 0.13) : 0;
            const mainTop = 36;
            const mainBottom = height - timeAxisH - deltaH - cvdH - 12;
            const mainH = Math.max(130, mainBottom - mainTop);
            const volBandH = effective.showVolume ? Math.round(mainH * 0.20) : 0;
            const candleBottom = mainBottom - volBandH - (volBandH ? 8 : 0);
            const candleH = Math.max(100, candleBottom - mainTop);

            let minP = Infinity;
            let maxP = -Infinity;
            for (const b of visibleBars) {
                if (b.low < minP) minP = b.low;
                if (b.high > maxP) maxP = b.high;
            }
            const padP = Math.max(0.5, (maxP - minP) * 0.12);
            minP -= padP;
            maxP += padP;
            const pSpan = Math.max(0.01, maxP - minP);
            const yOf = (p) => mainTop + ((maxP - p) / pSpan) * candleH;

            // Horizontal price grid + axis
            ctx.font = `500 10.5px ${fontStack}`;
            const ticks = 6;
            for (let i = 0; i <= ticks; i++) {
                const p = minP + (pSpan * i) / ticks;
                const y = Math.round(yOf(p)) + 0.5;
                ctx.strokeStyle = gridCol;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(plotLeft, y);
                ctx.lineTo(width - rightAxisW, y);
                ctx.stroke();

                ctx.fillStyle = mutedCol;
                ctx.textAlign = "left";
                ctx.textBaseline = "middle";
                ctx.fillText(fmtPrice(p), width - rightAxisW + 7, y);
            }

            // Session Volume Profile along right edge inside chart
            if (effective.showProfile && profile.bins.length) {
                const profX = plotRight + 5;
                const rowH = Math.max(
                    3,
                    Math.abs(yOf(profile.bins[0].price) - yOf(profile.bins[1]?.price ?? profile.bins[0].price)) - 1.5
                );
                // Value area subtle tint band
                const vahY = yOf(profile.vahPrice);
                const valY = yOf(profile.valPrice);
                ctx.fillStyle = isDark ? "rgba(41, 121, 255, 0.06)" : "rgba(41, 121, 255, 0.04)";
                ctx.fillRect(plotLeft, vahY, plotRight - plotLeft + profileW, Math.max(2, valY - vahY));

                for (const bin of profile.bins) {
                    const y = yOf(bin.price) - rowH / 2;
                    const totW = (bin.total / profile.maxBin) * (profileW - 10);
                    const sellW = (bin.sell / Math.max(1, bin.total)) * totW;
                    const buyW = totW - sellW;
                    const isPoc = Math.abs(bin.price - profile.pocPrice) < 1e-6;
                    ctx.fillStyle = isPoc ? "rgba(255, 179, 0, 0.85)" : isDark ? "rgba(255, 23, 68, 0.58)" : "rgba(255, 23, 68, 0.48)";
                    ctx.fillRect(profX, y, sellW, rowH);
                    ctx.fillStyle = isPoc ? "rgba(255, 179, 0, 0.98)" : isDark ? "rgba(0, 200, 83, 0.64)" : "rgba(0, 200, 83, 0.52)";
                    ctx.fillRect(profX + sellW, y, buyW, rowH);
                }
                // POC line across chart
                const pocY = Math.round(yOf(profile.pocPrice)) + 0.5;
                ctx.save();
                ctx.setLineDash([5, 4]);
                ctx.strokeStyle = effective.pocColor;
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.moveTo(plotLeft, pocY);
                ctx.lineTo(width - rightAxisW, pocY);
                ctx.stroke();
                ctx.restore();
                // POC price pill on axis
                drawRoundedRect(ctx, width - rightAxisW + 2, pocY - 9, rightAxisW - 5, 18, 3);
                ctx.fillStyle = effective.pocColor;
                ctx.fill();
                ctx.fillStyle = "#0b1420";
                ctx.textAlign = "left";
                ctx.textBaseline = "middle";
                ctx.font = `700 10px ${fontStack}`;
                ctx.fillText(`POC ${profile.pocPrice.toFixed(0)}`, width - rightAxisW + 6, pocY + 0.5);
            }

            // Bars: Footprint Bid × Ask + Candles + Buyer/Seller pills + Big Trades + Absorption
            const slotW = plotW / visibleBars.length;
            const showNumbers = effective.showFootprint && slotW >= 46;
            const visAvgVol =
                visibleBars.reduce((acc, b) => acc + (b.vol || 0), 0) / Math.max(1, visibleBars.length);
            const effAvgVol = Math.min(avgVol || Infinity, visAvgVol) || visAvgVol;

            for (let i = 0; i < visibleBars.length; i++) {
                const b = visibleBars[i];
                const cx = plotLeft + (i + 0.5) * slotW;
                const yHigh = yOf(b.high);
                const yLow = yOf(b.low);
                const yOpen = yOf(b.open);
                const yClose = yOf(b.close);

                // Hover column band
                if (hoverIdx === i) {
                    ctx.fillStyle = isDark ? "rgba(41, 98, 255, 0.08)" : "rgba(41, 98, 255, 0.05)";
                    ctx.fillRect(plotLeft + i * slotW, mainTop - 6, slotW, height - mainTop + 6 - timeAxisH);
                }

                // Candle spine (high-low wick + slim directional body)
                ctx.strokeStyle = b.isBull ? effective.askColor : effective.bidColor;
                ctx.lineWidth = showNumbers ? 2 : 1.4;
                ctx.beginPath();
                ctx.moveTo(cx, yHigh);
                ctx.lineTo(cx, yLow);
                ctx.stroke();

                const bodyW = showNumbers ? 5 : Math.max(5, Math.min(20, slotW * 0.55));
                ctx.fillStyle = b.isBull ? effective.askColor : effective.bidColor;
                const bodyTop = Math.min(yOpen, yClose);
                const bodyH = Math.max(2, Math.abs(yClose - yOpen));
                drawRoundedRect(ctx, cx - bodyW / 2, bodyTop, bodyW, bodyH, 1.5);
                ctx.fill();

                // Footprint Bid (left / Seller) × Ask (right / Buyer) cells
                if (effective.showFootprint && slotW >= 22) {
                    const cellH = Math.max(12, Math.min(18, Math.max(14, yLow - yHigh) / Math.max(1, b.cells.length)));
                    const cellW = Math.min(108, slotW * 0.90);
                    const halfW = cellW / 2 - 2;
                    for (const c of b.cells) {
                        const cy = yOf(c.price);
                        const intensity = Math.min(1, c.total / Math.max(1, b.pocVol));
                        const isPocCell = Math.abs(c.price - b.pocPrice) < 1e-6;

                        // Left cell — Seller (Bid)
                        ctx.globalAlpha = c.sellImb ? 0.98 : Math.min(0.86, effective.bgOpacity * (0.55 + intensity * 1.1));
                        ctx.fillStyle = effective.bidColor;
                        drawRoundedRect(ctx, cx - halfW - 2, cy - cellH / 2 + 1, halfW, cellH - 2, 2);
                        ctx.fill();

                        // Right cell — Buyer (Ask)
                        ctx.globalAlpha = c.buyImb ? 0.98 : Math.min(0.86, effective.bgOpacity * (0.55 + intensity * 1.1));
                        ctx.fillStyle = effective.askColor;
                        drawRoundedRect(ctx, cx + 2, cy - cellH / 2 + 1, halfW, cellH - 2, 2);
                        ctx.fill();
                        ctx.globalAlpha = 1;

                        // Amber POC box around highest-volume price row
                        if (isPocCell) {
                            ctx.strokeStyle = effective.pocColor;
                            ctx.lineWidth = 1.7;
                            drawRoundedRect(ctx, cx - halfW - 2.5, cy - cellH / 2 + 0.5, cellW + 1, cellH - 1, 2.5);
                            ctx.stroke();
                        }

                        if (showNumbers && cellH >= 11) {
                            // Seller (Bid) number on LEFT
                            ctx.font = `700 10px ${fontStack}`;
                            ctx.fillStyle = c.sellImb ? "#ffffff" : isDark ? "#ffd6dc" : "#880e4f";
                            ctx.textAlign = "right";
                            ctx.textBaseline = "middle";
                            ctx.fillText(fmtVol(c.bid), cx - 5, cy + 0.5);

                            // Buyer (Ask) number on RIGHT
                            ctx.font = `700 10px ${fontStack}`;
                            ctx.fillStyle = c.buyImb ? "#ffffff" : isDark ? "#b9f6ca" : "#005224";
                            ctx.textAlign = "left";
                            ctx.fillText(fmtVol(c.ask), cx + 5, cy + 0.5);
                        }
                    }

                    // Top micro badge: Up/Down arrow + Δ delta pill (clean & readable!)
                    if (slotW >= 42) {
                        const labelText = `${b.isBull ? "▲" : "▼"} ${fmtSigned(b.delta)}`;
                        const pillW = Math.min(slotW - 6, 62);
                        const pillH = 15;
                        const pillY = Math.max(4, yHigh - 22);
                        drawRoundedRect(ctx, cx - pillW / 2, pillY, pillW, pillH, 3);
                        ctx.fillStyle = b.delta >= 0
                            ? isDark ? "rgba(0, 200, 83, 0.32)" : "rgba(0, 200, 83, 0.20)"
                            : isDark ? "rgba(255, 23, 68, 0.32)" : "rgba(255, 23, 68, 0.20)";
                        ctx.fill();
                        ctx.strokeStyle = b.delta >= 0 ? effective.askColor : effective.bidColor;
                        ctx.globalAlpha = 0.78;
                        ctx.lineWidth = 1;
                        ctx.stroke();
                        ctx.globalAlpha = 1;

                        ctx.font = `700 9.5px ${fontStack}`;
                        ctx.fillStyle = b.delta >= 0
                            ? isDark ? "#69f0ae" : "#00702e"
                            : isDark ? "#ff8a80" : "#c51162";
                        ctx.textAlign = "center";
                        ctx.textBaseline = "middle";
                        ctx.fillText(labelText, cx, pillY + pillH / 2 + 0.5);
                    }

                    // Bottom micro badge: Seller vs Buyer numbers + pressure bar (never overlaps cells!)
                    if (slotW >= 54) {
                        const barW = Math.min(slotW - 8, 72);
                        const barY = Math.min(candleBottom - 14, yLow + 8);
                        // Buyer / Seller split numbers
                        ctx.font = `700 9px ${fontStack}`;
                        ctx.textBaseline = "top";
                        ctx.textAlign = "right";
                        ctx.fillStyle = isDark ? "#ff8a80" : "#c51162";
                        ctx.fillText(fmtVol(b.sellVol), cx - 3, barY + 4.5);
                        ctx.textAlign = "left";
                        ctx.fillStyle = isDark ? "#69f0ae" : "#00702e";
                        ctx.fillText(fmtVol(b.buyVol), cx + 3, barY + 4.5);
                        // Mini tug-of-war ratio bar
                        const sellW = barW * ((100 - b.buyPct) / 100);
                        ctx.fillStyle = effective.bidColor;
                        ctx.fillRect(cx - barW / 2, barY, sellW, 3);
                        ctx.fillStyle = effective.askColor;
                        ctx.fillRect(cx - barW / 2 + sellW, barY, barW - sellW, 3);
                    }
                }

                // Big Trades badge placed cleanly ABOVE the Δ pill (never covers Bid×Ask numbers!)
                const isVisBig = b.isBig || (effAvgVol > 0 && b.vol >= effAvgVol * Math.max(1.15, effective.bigTradeMult * 0.92));
                if (effective.showBigTrades && isVisBig) {
                    const bubCol = b.isBull ? effective.bigBuyColor : effective.bigSellColor;
                    const by = Math.max(12, yHigh - (effective.showFootprint && slotW >= 42 ? 32 : 16));
                    const bw = 38;
                    const bh = 14;
                    ctx.save();
                    drawRoundedRect(ctx, cx - bw / 2, by - bh / 2, bw, bh, 7);
                    ctx.fillStyle = bubCol;
                    ctx.fill();
                    ctx.strokeStyle = isDark ? "#0b1420" : "#ffffff";
                    ctx.lineWidth = 1.2;
                    ctx.stroke();
                    ctx.fillStyle = "#ffffff";
                    ctx.font = `700 8.5px ${fontStack}`;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText(`● ${fmtVol(b.vol)}`, cx, by + 0.5);
                    ctx.restore();
                }

                // Absorption / Exhaustion diamond marker cleanly below mini bar
                const isVisAbsorb =
                    b.isAbsorption ||
                    (effAvgVol > 0 && b.vol >= effAvgVol * 1.1 && Math.abs(b.close - b.open) <= Math.max(0.01, b.high - b.low) * 0.45);
                if (effective.showAbsorption && isVisAbsorb) {
                    const ay = Math.min(candleBottom - 2, yLow + (effective.showFootprint && slotW >= 54 ? 26 : 12));
                    ctx.save();
                    ctx.fillStyle = b.isBull ? effective.bigBuyColor : effective.bigSellColor;
                    ctx.beginPath();
                    ctx.moveTo(cx, ay - 4.5);
                    ctx.lineTo(cx + 4.5, ay);
                    ctx.lineTo(cx, ay + 4.5);
                    ctx.lineTo(cx - 4.5, ay);
                    ctx.closePath();
                    ctx.fill();
                    ctx.restore();
                }

                // Time axis ticks
                const stepEvery = visibleBars.length > 20 ? 4 : visibleBars.length > 12 ? 2 : 1;
                if (i % stepEvery === 0) {
                    ctx.fillStyle = mutedCol;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "top";
                    ctx.font = `500 10px ${fontStack}`;
                    ctx.fillText(fmtBarTime(b.time, isDaily), cx, height - timeAxisH + 5);
                }
            }

            // Bottom VolumeLens-style Volume bars (translucent full bar + brighter inner Buy/Delta fill + label)
            if (effective.showVolume && visibleBars.length) {
                const volAreaH = volBandH;
                const volBaseY = mainBottom;
                const maxVol = Math.max(1, ...visibleBars.map((b) => b.vol));

                ctx.strokeStyle = sepCol;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(plotLeft, candleBottom + 4);
                ctx.lineTo(width, candleBottom + 4);
                ctx.stroke();

                ctx.font = `700 9px ${fontStack}`;
                ctx.fillStyle = mutedCol;
                ctx.textAlign = "left";
                ctx.textBaseline = "top";
                ctx.fillText("VOLUME", plotLeft + 2, candleBottom + 7);

                for (let i = 0; i < visibleBars.length; i++) {
                    const b = visibleBars[i];
                    const cx = plotLeft + (i + 0.5) * slotW;
                    const barW = Math.max(6, Math.min(slotW * 0.84, 88));
                    const vh = Math.max(4, (b.vol / maxVol) * (volAreaH - 14));
                    const isPos = b.delta >= 0;
                    const baseCol = b.isBull ? effective.askColor : effective.bidColor;
                    const innerCol = isPos ? effective.askColor : effective.bidColor;

                    // Outer translucent total volume bar (VolumeLens look)
                    ctx.save();
                    ctx.globalAlpha = isDark ? 0.34 : 0.26;
                    ctx.fillStyle = baseCol;
                    drawRoundedRect(ctx, cx - barW / 2, volBaseY - vh, barW, vh, 2);
                    ctx.fill();

                    // Inner stronger Buy/Delta core bar (bottom-aligned)
                    const deltaFrac = Math.min(1, Math.max(0.18, Math.abs(b.delta) / Math.max(1, b.vol)));
                    const ih = Math.max(3, vh * deltaFrac);
                    const iw = Math.max(4, barW * 0.62);
                    ctx.globalAlpha = isDark ? 0.92 : 0.85;
                    ctx.fillStyle = innerCol;
                    drawRoundedRect(ctx, cx - iw / 2, volBaseY - ih, iw, ih, 1.5);
                    ctx.fill();

                    // Thin crisp top border highlighting volume cap
                    ctx.globalAlpha = 0.96;
                    ctx.fillStyle = baseCol;
                    ctx.fillRect(cx - barW / 2, volBaseY - vh, barW, 2);
                    ctx.restore();

                    // Volume + Delta label right on top of each bottom volume bar (VolumeLens style!)
                    if (slotW >= 40) {
                        ctx.font = `700 9px ${fontStack}`;
                        ctx.fillStyle = isPos
                            ? isDark ? "#69f0ae" : "#00702e"
                            : isDark ? "#ff8a80" : "#c51162";
                        ctx.textAlign = "center";
                        ctx.textBaseline = "bottom";
                        ctx.fillText(fmtSigned(b.delta), cx, volBaseY - vh - 2);
                    }
                    if (slotW >= 54 && vh >= 16) {
                        ctx.font = `600 8.5px ${fontStack}`;
                        ctx.fillStyle = isDark ? "rgba(255,255,255,0.85)" : "rgba(15,23,42,0.82)";
                        ctx.textAlign = "center";
                        ctx.textBaseline = "bottom";
                        ctx.fillText(fmtVol(b.vol), cx, volBaseY - 2);
                    }
                }
            }

            // Crosshair horizontal dashed price line + axis badge
            if (hoverPos && hoverPos.y >= mainTop && hoverPos.y <= candleBottom) {
                const hp = maxP - ((hoverPos.y - mainTop) / candleH) * pSpan;
                const hy = Math.round(hoverPos.y) + 0.5;
                ctx.save();
                ctx.setLineDash([3, 3]);
                ctx.strokeStyle = isDark ? "rgba(209,212,220,0.45)" : "rgba(15,23,42,0.35)";
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(plotLeft, hy);
                ctx.lineTo(width - rightAxisW, hy);
                ctx.stroke();
                ctx.restore();
                drawRoundedRect(ctx, width - rightAxisW + 2, hy - 9, rightAxisW - 5, 18, 3);
                ctx.fillStyle = "#2962ff";
                ctx.fill();
                ctx.fillStyle = "#fff";
                ctx.textAlign = "left";
                ctx.textBaseline = "middle";
                ctx.font = `600 10px ${fontStack}`;
                ctx.fillText(fmtPrice(hp), width - rightAxisW + 6, hy + 0.5);
            }

            // Bottom Per-Candle Delta Bar Strip (gradient rounded bars + exact values)
            let curY = mainBottom + 8;
            if (effective.showDelta && deltaH > 26) {
                ctx.strokeStyle = sepCol;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(plotLeft, curY);
                ctx.lineTo(width, curY);
                ctx.stroke();

                const maxD = Math.max(1, ...visibleBars.map((b) => Math.abs(b.delta)));
                const midY = curY + deltaH / 2 + 4;
                ctx.font = `700 9.5px ${fontStack}`;
                ctx.fillStyle = mutedCol;
                ctx.textAlign = "left";
                ctx.textBaseline = "top";
                ctx.fillText("DELTA (BUY − SELL)", plotLeft + 2, curY + 4);

                ctx.strokeStyle = gridCol;
                ctx.beginPath();
                ctx.moveTo(plotLeft, midY);
                ctx.lineTo(plotRight, midY);
                ctx.stroke();

                for (let i = 0; i < visibleBars.length; i++) {
                    const b = visibleBars[i];
                    const cx = plotLeft + (i + 0.5) * slotW;
                    const barW = Math.max(4, Math.min(46, slotW * 0.66));
                    const bh = Math.max(4, (Math.abs(b.delta) / maxD) * (deltaH * 0.28));
                    ctx.fillStyle = b.delta >= 0 ? effective.askColor : effective.bidColor;
                    ctx.globalAlpha = 0.96;
                    drawRoundedRect(ctx, cx - barW / 2, b.delta >= 0 ? midY - bh : midY, barW, bh, 2.5);
                    ctx.fill();
                    ctx.globalAlpha = 1;

                    if (slotW >= 40) {
                        ctx.font = `700 9.5px ${fontStack}`;
                        ctx.fillStyle = b.delta >= 0
                            ? isDark ? "#69f0ae" : "#00702e"
                            : isDark ? "#ff8a80" : "#c51162";
                        ctx.textAlign = "center";
                        ctx.textBaseline = b.delta >= 0 ? "bottom" : "top";
                        ctx.fillText(fmtSigned(b.delta), cx, b.delta >= 0 ? midY - bh - 2 : midY + bh + 2);
                    }
                }
                curY += deltaH;
            }

            // Bottom Cumulative Volume Delta (CVD) Area + Line Pane
            if (effective.showCvd && cvdH > 26) {
                ctx.strokeStyle = sepCol;
                ctx.beginPath();
                ctx.moveTo(plotLeft, curY);
                ctx.lineTo(width, curY);
                ctx.stroke();

                let minC = Math.min(0, ...visibleBars.map((b) => b.cvd));
                let maxC = Math.max(0, ...visibleBars.map((b) => b.cvd));
                if (maxC <= minC) maxC = minC + 1;
                const cPad = (maxC - minC) * 0.18;
                minC -= cPad;
                maxC += cPad;
                const yc = (v) => curY + 15 + ((maxC - v) / (maxC - minC)) * (cvdH - 22);
                const zeroY = yc(0);

                ctx.font = `700 9.5px ${fontStack}`;
                ctx.fillStyle = "#2979ff";
                ctx.textAlign = "left";
                ctx.textBaseline = "top";
                ctx.fillText(`CVD  ${fmtSigned(stats.lastCvd)}`, plotLeft + 2, curY + 4);

                ctx.save();
                ctx.setLineDash([3, 3]);
                ctx.strokeStyle = gridCol;
                ctx.beginPath();
                ctx.moveTo(plotLeft, zeroY);
                ctx.lineTo(plotRight, zeroY);
                ctx.stroke();
                ctx.restore();

                // Gradient fill under/over CVD line
                const grad = ctx.createLinearGradient(0, curY + 12, 0, curY + cvdH);
                grad.addColorStop(0, "rgba(41, 121, 255, 0.38)");
                grad.addColorStop(1, "rgba(41, 121, 255, 0.04)");
                ctx.beginPath();
                visibleBars.forEach((b, i) => {
                    const cx = plotLeft + (i + 0.5) * slotW;
                    const y = yc(b.cvd);
                    if (i === 0) ctx.moveTo(cx, y);
                    else ctx.lineTo(cx, y);
                });
                const lastCx = plotLeft + (visibleBars.length - 0.5) * slotW;
                ctx.lineTo(lastCx, zeroY);
                ctx.lineTo(plotLeft + 0.5 * slotW, zeroY);
                ctx.closePath();
                ctx.fillStyle = grad;
                ctx.fill();

                // Crisp stroke line
                ctx.strokeStyle = "#2979ff";
                ctx.lineWidth = 2.2;
                ctx.beginPath();
                visibleBars.forEach((b, i) => {
                    const cx = plotLeft + (i + 0.5) * slotW;
                    const y = yc(b.cvd);
                    if (i === 0) ctx.moveTo(cx, y);
                    else ctx.lineTo(cx, y);
                });
                ctx.stroke();

                // Live endpoint dot
                const lastY = yc(stats.lastCvd);
                ctx.fillStyle = "#2979ff";
                ctx.beginPath();
                ctx.arc(lastCx, lastY, 3.6, 0, Math.PI * 2);
                ctx.fill();

                drawRoundedRect(ctx, width - rightAxisW + 2, lastY - 8, rightAxisW - 5, 16, 3);
                ctx.fillStyle = "#2979ff";
                ctx.fill();
                ctx.fillStyle = "#fff";
                ctx.textAlign = "left";
                ctx.textBaseline = "middle";
                ctx.font = `700 9.5px ${fontStack}`;
                ctx.fillText(fmtSigned(stats.lastCvd), width - rightAxisW + 6, lastY + 0.5);
            }
        };

        draw();
        const ro = new ResizeObserver(draw);
        ro.observe(wrap);
        return () => ro.disconnect();
    }, [visibleBars, profile, stats, effective, hoverIdx, hoverPos, isDark, avgVol, isDaily]);

    const handlePointerMove = (e) => {
        const rect = wrapRef.current?.getBoundingClientRect();
        if (!rect || !visibleBars.length) return;
        const rightAxisW = 74;
        const profileW = effective.showProfile ? Math.min(120, rect.width * 0.14) : 0;
        const plotW = Math.max(120, rect.width - rightAxisW - profileW - 10);
        if (dragRef.current) {
            const dx = e.clientX - dragRef.current.x;
            const slotW = plotW / visibleBars.length;
            const deltaBars = Math.round((dx / Math.max(20, slotW)) * 0.85);
            setPanOffset(Math.max(0, dragRef.current.startOffset + deltaBars));
            return;
        }
        const x = e.clientX - rect.left - 10;
        const y = e.clientY - rect.top;
        if (x < 0 || x > plotW) {
            setHoverPos(null);
            return;
        }
        const idx = Math.floor((x / plotW) * visibleBars.length);
        setHoverPos({ idx: Math.max(0, Math.min(visibleBars.length - 1, idx)), y });
    };

    const hoveredBar = hoverIdx != null ? visibleBars[hoverIdx] : null;
    const isRangeUp = stats.rangeChg >= 0;

    return (
        <div
            className="font-tv relative flex h-full w-full flex-col overflow-hidden"
            style={{ backgroundColor: "var(--tv-tb-bg)", color: "var(--tv-tb-text)" }}
        >
            {/* Top Order Flow HUD Bar with Up/Down, Buyers/Sellers & Layer Toggles */}
            <div
                className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs shrink-0"
                style={{ borderColor: "var(--tv-tb-divider)", backgroundColor: "var(--tv-tb-popup-bg)" }}
            >
                <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex items-center gap-1.5">
                        <span className="text-sm font-semibold">{formatReadableContract(symbol)}</span>
                        <span
                            className="rounded-[3px] px-1.5 py-0.5 text-micro font-medium uppercase tracking-[0.4px]"
                            style={{ backgroundColor: "var(--tv-tb-active-bg)", color: "var(--tv-tb-active-text)" }}
                        >
                            Footprint · {resolution === "60" ? "1h" : /^\d+$/.test(resolution) ? `${resolution}m` : resolution}
                        </span>
                        <span
                            className="rounded-[3px] border px-1.5 py-0.5 text-micro"
                            style={{ borderColor: "var(--tv-tb-divider)", color: "var(--tv-tb-text-muted)" }}
                            title="Bid × Ask split is estimated from OHLCV candles (not exchange tick-by-tick trade-aggressor prints)."
                        >
                            OHLCV-est.
                        </span>
                    </div>

                    {/* Up / Down + High / Low */}
                    <div className="flex items-center gap-2 tabular-nums text-xs">
                        <span
                            className="rounded-[4px] px-1.5 py-0.5 font-semibold"
                            style={{
                                backgroundColor: isRangeUp ? "rgba(0, 200, 83, 0.22)" : "rgba(255, 23, 68, 0.22)",
                                color: isRangeUp ? effective.askColor : effective.bidColor,
                            }}
                        >
                            {isRangeUp ? "▲" : "▼"} {isRangeUp ? "+" : ""}
                            {stats.rangeChg.toFixed(1)} ({isRangeUp ? "+" : ""}
                            {stats.rangeChgPct.toFixed(2)}%)
                        </span>
                        <span className="hidden xl:inline text-micro" style={{ color: "var(--tv-tb-text-muted)" }}>
                            H <span className="font-medium" style={{ color: effective.askColor }}>{fmtPrice(stats.hi)}</span>
                            {" · "}
                            L <span className="font-medium" style={{ color: effective.bidColor }}>{fmtPrice(stats.lo)}</span>
                        </span>
                    </div>

                    {/* Buyers vs Sellers pills */}
                    <div className="flex items-center gap-1.5 tabular-nums text-micro">
                        <span
                            className="rounded-[4px] px-1.5 py-0.5 font-semibold"
                            style={{ backgroundColor: "rgba(0, 200, 83, 0.22)", color: effective.askColor }}
                        >
                            Buyers {fmtVol(stats.buyVol)} ({stats.buyPct}%)
                        </span>
                        <span
                            className="rounded-[4px] px-1.5 py-0.5 font-semibold"
                            style={{ backgroundColor: "rgba(255, 23, 68, 0.22)", color: effective.bidColor }}
                        >
                            Sellers {fmtVol(stats.sellVol)} ({stats.sellPct}%)
                        </span>
                        <span className="hidden lg:inline">
                            <span style={{ color: "var(--tv-tb-text-muted)" }}>Δ </span>
                            <span className="font-semibold" style={{ color: stats.netDelta >= 0 ? effective.askColor : effective.bidColor }}>
                                {fmtSigned(stats.netDelta)}
                            </span>
                        </span>
                        <span className="hidden xl:inline">
                            <span style={{ color: "var(--tv-tb-text-muted)" }}>POC </span>
                            <span className="font-semibold" style={{ color: effective.pocColor }}>
                                {profile.pocPrice ? fmtPrice(profile.pocPrice) : "—"}
                            </span>
                        </span>
                    </div>
                </div>

                {/* Quick Layer Toggles & Controls */}
                <div className="flex items-center gap-1">
                    {[
                        { key: "showVolume", label: "Volume" },
                        { key: "showFootprint", label: "Footprint" },
                        { key: "showBigTrades", label: "Big Trades" },
                        { key: "showProfile", label: "SVP" },
                        { key: "showDelta", label: "Delta" },
                        { key: "showCvd", label: "CVD" },
                        { key: "showAbsorption", label: "Absorb" },
                    ].map((tog) => (
                        <button
                            key={tog.key}
                            type="button"
                            onClick={() => toggleLayer(tog.key)}
                            className={`tv-btn h-7 px-2 text-xs ${effective[tog.key] ? "tv-btn-active font-medium" : "font-normal"}`}
                        >
                            {tog.label}
                        </button>
                    ))}
                    <span className="tv-sep !h-4" />
                    <button
                        type="button"
                        onClick={() => setVisibleCount((c) => Math.max(6, c - 1))}
                        title="Zoom In"
                        className="tv-btn h-7 w-7"
                    >
                        <FiZoomIn size={14} />
                    </button>
                    <button
                        type="button"
                        onClick={() => setVisibleCount((c) => Math.min(36, c + 1))}
                        title="Zoom Out"
                        className="tv-btn h-7 w-7"
                    >
                        <FiZoomOut size={14} />
                    </button>
                    <button type="button" onClick={loadBars} title="Refresh Bars" className="tv-btn h-7 w-7">
                        <FiRefreshCw size={13} />
                    </button>
                    <button
                        type="button"
                        onClick={() => setSettingsOpen((v) => !v)}
                        title="Footprint Settings"
                        className={`tv-btn h-7 w-7 ${settingsOpen ? "tv-btn-active" : ""}`}
                    >
                        <FiSettings size={14} />
                    </button>
                    <button type="button" onClick={onClose} className="tv-btn h-7 gap-1 px-2 text-xs font-medium">
                        <FiX size={14} />
                        <span>TV Chart</span>
                    </button>
                </div>
            </div>

            {/* Thin Live Buyer vs Seller Tug-of-War Pressure Bar */}
            <div className="flex h-[3px] w-full shrink-0 overflow-hidden">
                <div
                    className="h-full transition-all duration-300"
                    style={{ width: `${stats.buyPct}%`, backgroundColor: effective.askColor }}
                />
                <div
                    className="h-full transition-all duration-300"
                    style={{ width: `${stats.sellPct}%`, backgroundColor: effective.bidColor }}
                />
            </div>

            {/* Canvas Body */}
            <div
                ref={wrapRef}
                className={`relative flex-1 min-h-0 w-full select-none overflow-hidden ${isDragging ? "cursor-grabbing" : "cursor-grab"}`}
                onPointerDown={(e) => {
                    dragRef.current = { x: e.clientX, startOffset: clampedOffset };
                    setIsDragging(true);
                }}
                onPointerMove={handlePointerMove}
                onPointerUp={() => {
                    dragRef.current = null;
                    setIsDragging(false);
                }}
                onPointerLeave={() => {
                    dragRef.current = null;
                    setIsDragging(false);
                    setHoverPos(null);
                }}
            >
                <canvas ref={canvasRef} className="block h-full w-full" />

                {loading && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/20 text-sm">
                        Loading Order Flow Footprint…
                    </div>
                )}
                {!loading && err && (
                    <div className="absolute inset-0 flex items-center justify-center text-sm" style={{ color: "var(--tv-tb-text-muted)" }}>
                        {err}
                    </div>
                )}

                {/* Hover Crosshair Bar Tooltip with Up/Down + Buyer/Seller breakdown */}
                {hoveredBar && (
                    <div className="tv-popup pointer-events-none absolute left-3 top-2 z-20 px-3 py-1.5 text-xs tabular-nums flex flex-wrap items-center gap-3">
                        <span className="font-semibold">{fmtBarTime(hoveredBar.time, isDaily)}</span>
                        <span className="font-semibold" style={{ color: hoveredBar.isBull ? effective.askColor : effective.bidColor }}>
                            {hoveredBar.isBull ? "▲" : "▼"} {hoveredBar.chg >= 0 ? "+" : ""}
                            {hoveredBar.chg.toFixed(1)} ({hoveredBar.chgPct >= 0 ? "+" : ""}
                            {hoveredBar.chgPct.toFixed(2)}%)
                        </span>
                        <span>O {fmtPrice(hoveredBar.open)}</span>
                        <span>H {fmtPrice(hoveredBar.high)}</span>
                        <span>L {fmtPrice(hoveredBar.low)}</span>
                        <span>C {fmtPrice(hoveredBar.close)}</span>
                        <span className="font-semibold" style={{ color: effective.askColor }}>
                            Buyers {fmtVol(hoveredBar.buyVol)} ({hoveredBar.buyPct}%)
                        </span>
                        <span className="font-semibold" style={{ color: effective.bidColor }}>
                            Sellers {fmtVol(hoveredBar.sellVol)} ({100 - hoveredBar.buyPct}%)
                        </span>
                        <span className="font-bold" style={{ color: hoveredBar.delta >= 0 ? effective.askColor : effective.bidColor }}>
                            Δ {fmtSigned(hoveredBar.delta)}
                        </span>
                        <span className="font-semibold" style={{ color: effective.pocColor }}>
                            POC {fmtPrice(hoveredBar.pocPrice)}
                        </span>
                    </div>
                )}

                {/* Footprint Settings Popover */}
                {settingsOpen && (
                    <div className="tv-popup absolute right-3 top-2 z-30 w-64 p-3 space-y-2.5 text-xs">
                        <div className="flex items-center justify-between border-b pb-1.5" style={{ borderColor: "var(--tv-tb-divider)" }}>
                            <span className="text-sm font-semibold">Footprint Settings</span>
                            <div className="flex items-center gap-1">
                                <button
                                    type="button"
                                    onClick={() => setSettings(DEFAULT_OF_SETTINGS)}
                                    className="tv-btn h-6 gap-1 px-1.5 text-micro"
                                >
                                    <FiRotateCcw size={11} />
                                    Reset
                                </button>
                                <button type="button" onClick={() => setSettingsOpen(false)} className="tv-btn h-6 w-6">
                                    <FiX size={13} />
                                </button>
                            </div>
                        </div>

                        <label className="flex items-center justify-between">
                            <span>Seller / Bid Color</span>
                            <input
                                type="color"
                                value={settings.bidColor}
                                onChange={(e) => setSettings((s) => ({ ...s, bidColor: e.target.value }))}
                                className="h-6 w-10 cursor-pointer rounded border-0 bg-transparent"
                            />
                        </label>
                        <label className="flex items-center justify-between">
                            <span>Buyer / Ask Color</span>
                            <input
                                type="color"
                                value={settings.askColor}
                                onChange={(e) => setSettings((s) => ({ ...s, askColor: e.target.value }))}
                                className="h-6 w-10 cursor-pointer rounded border-0 bg-transparent"
                            />
                        </label>
                        <label className="flex items-center justify-between">
                            <span>Big Buy / Sell</span>
                            <span className="flex items-center gap-1">
                                <input
                                    type="color"
                                    value={settings.bigBuyColor}
                                    onChange={(e) => setSettings((s) => ({ ...s, bigBuyColor: e.target.value }))}
                                    className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent"
                                />
                                <input
                                    type="color"
                                    value={settings.bigSellColor}
                                    onChange={(e) => setSettings((s) => ({ ...s, bigSellColor: e.target.value }))}
                                    className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent"
                                />
                            </span>
                        </label>
                        <label className="flex items-center justify-between gap-2">
                            <span>BG Opacity</span>
                            <span className="flex items-center gap-1.5">
                                <input
                                    type="range"
                                    min="0.1"
                                    max="0.8"
                                    step="0.05"
                                    value={settings.bgOpacity}
                                    onChange={(e) => setSettings((s) => ({ ...s, bgOpacity: Number(e.target.value) }))}
                                    className="w-20 accent-[#2962ff]"
                                />
                                <span className="w-7 text-right tabular-nums">{settings.bgOpacity.toFixed(2)}</span>
                            </span>
                        </label>
                        <label className="flex items-center justify-between gap-2">
                            <span>Imbalance ×</span>
                            <span className="flex items-center gap-1.5">
                                <input
                                    type="range"
                                    min="1.5"
                                    max="5"
                                    step="0.5"
                                    value={settings.imbalanceRatio}
                                    onChange={(e) => setSettings((s) => ({ ...s, imbalanceRatio: Number(e.target.value) }))}
                                    className="w-20 accent-[#2962ff]"
                                />
                                <span className="w-7 text-right tabular-nums">{settings.imbalanceRatio.toFixed(1)}</span>
                            </span>
                        </label>
                        <label className="flex items-center justify-between gap-2">
                            <span>Big Trade ×</span>
                            <span className="flex items-center gap-1.5">
                                <input
                                    type="range"
                                    min="1.1"
                                    max="4"
                                    step="0.1"
                                    value={settings.bigTradeMult}
                                    onChange={(e) => setSettings((s) => ({ ...s, bigTradeMult: Number(e.target.value) }))}
                                    className="w-20 accent-[#2962ff]"
                                />
                                <span className="w-7 text-right tabular-nums">{settings.bigTradeMult.toFixed(1)}</span>
                            </span>
                        </label>
                    </div>
                )}
            </div>
        </div>
    );
}
