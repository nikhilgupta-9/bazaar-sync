// pages/FiiDiiActivity.jsx — Live Institutional FII / DII Activity (Cash + F&O).
// Styled uniformly with Bazaar Sync's theme.css (Light / Dark / Ocean) matching
// /news and /event-calendar. Data powered by NSE India provisional + Cash/F&O history.
import { useCallback, useEffect, useMemo, useState } from "react";
import {
    Bar,
    BarChart,
    CartesianGrid,
    ReferenceLine,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from "recharts";
import { FiAlertCircle, FiRefreshCw, FiTrendingUp } from "react-icons/fi";
import { useTheme } from "../context/ThemeContext";
import { fetchFiiDii } from "../services/nseDataApi";
import DataTable from "../components/newsEvents/DataTable";

const RANGE_OPTIONS = [
    { key: "7", label: "7 Sessions", count: 7 },
    { key: "15", label: "15 Sessions", count: 15 },
    { key: "all", label: "All Sessions", count: 999 },
];

const SEGMENT_OPTIONS = [
    { key: "cash", label: "Cash Market" },
    { key: "fno", label: "FII F&O Flows" },
];

function fmtCr(val, withSign = true) {
    if (val == null || !Number.isFinite(Number(val))) return "—";
    const n = Number(val);
    const sign = withSign ? (n > 0 ? "+" : n < 0 ? "-" : "") : n < 0 ? "-" : "";
    return `${sign}₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr`;
}

function fmtShortCr(val) {
    if (val == null || !Number.isFinite(Number(val))) return "—";
    const n = Number(val);
    const abs = Math.abs(n);
    const sign = n > 0 ? "+" : n < 0 ? "-" : "";
    if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}K`;
    return `${sign}${Math.round(abs)}`;
}

function fmtAxisDate(dateStr) {
    if (!dateStr) return "";
    const parts = String(dateStr).split("-");
    if (parts.length !== 3) return dateStr;
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${parts[2]} ${months[Number(parts[1]) - 1] || ""}`;
}

function SignedCell({ value }) {
    if (value == null || !Number.isFinite(Number(value))) {
        return <span className="font-mono tabular-nums text-fg-subtle">—</span>;
    }
    const n = Number(value);
    return (
        <span className={`font-mono tabular-nums font-semibold whitespace-nowrap ${n >= 0 ? "text-up" : "text-down"}`}>
            {fmtCr(n, true)}
        </span>
    );
}

function FlowTooltip({ active, payload, label }) {
    if (!active || !payload?.length) return null;
    return (
        <div className="bs-card px-3 py-2 shadow-[var(--bs-shadow-md)]">
            <div className="mb-1.5 font-mono tabular-nums text-micro font-bold uppercase tracking-wider text-fg-subtle">
                {label}
            </div>
            <div className="space-y-1">
                {payload.map((entry) => (
                    <div key={entry.dataKey} className="flex items-center justify-between gap-4 text-xs">
                        <span className="inline-flex items-center gap-1.5 text-fg-muted">
                            <span
                                style={{ backgroundColor: entry.color }}
                                className="h-2 w-2 rounded-full"
                            />
                            {entry.name}
                        </span>
                        <span
                            className={`font-mono tabular-nums font-bold ${
                                Number(entry.value) >= 0 ? "text-up" : "text-down"
                            }`}
                        >
                            {fmtCr(entry.value, true)}
                        </span>
                    </div>
                ))}
            </div>
        </div>
    );
}

export default function FiiDiiActivity() {
    const { isDark } = useTheme();
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [segment, setSegment] = useState("cash");
    const [rangeKey, setRangeKey] = useState("15");

    const load = useCallback((force = false) => {
        setLoading(true);
        fetchFiiDii({ refresh: force })
            .then((res) => {
                setData(res);
                setError(null);
            })
            .catch((err) => setError(err.message))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        load(false);
    }, [load]);

    const latest = data?.latest || {};
    const history = useMemo(() => (Array.isArray(data?.history) ? data.history : []), [data]);
    const provAll = data?.provisional?.allExchanges || null;
    const provNse = data?.provisional?.nseOnly || null;

    const slicedHistory = useMemo(() => {
        const opt = RANGE_OPTIONS.find((r) => r.key === rangeKey) || RANGE_OPTIONS[1];
        return history.slice(0, opt.count);
    }, [history, rangeKey]);

    const chartData = useMemo(() => {
        return [...slicedHistory].reverse().map((row) => ({
            ...row,
            label: fmtAxisDate(row.date),
        }));
    }, [slicedHistory]);

    // Cumulative totals for the selected session window
    const windowTotals = useMemo(() => {
        let fiiCash = 0;
        let diiCash = 0;
        let idxFut = 0;
        let stkFut = 0;
        for (const r of slicedHistory) {
            fiiCash += Number(r.fiiCash || 0);
            diiCash += Number(r.diiCash || 0);
            idxFut += Number(r.fiiIdxFut || 0);
            stkFut += Number(r.fiiStkFut || 0);
        }
        return {
            fiiCash: Number(fiiCash.toFixed(2)),
            diiCash: Number(diiCash.toFixed(2)),
            combined: Number((fiiCash + diiCash).toFixed(2)),
            idxFut: Number(idxFut.toFixed(2)),
            stkFut: Number(stkFut.toFixed(2)),
        };
    }, [slicedHistory]);

    const columns = useMemo(
        () => [
            {
                key: "date",
                label: "Date",
                sortable: true,
                sortValue: (r) => r.date,
                render: (r) => (
                    <span className="font-mono tabular-nums font-semibold text-fg whitespace-nowrap">
                        {r.displayDate || r.date}
                    </span>
                ),
            },
            {
                key: "fiiCash",
                label: "FII Cash",
                align: "right",
                sortable: true,
                sortValue: (r) => r.fiiCash ?? -999999,
                render: (r) => <SignedCell value={r.fiiCash} />,
            },
            {
                key: "diiCash",
                label: "DII Cash",
                align: "right",
                sortable: true,
                sortValue: (r) => r.diiCash ?? -999999,
                render: (r) => <SignedCell value={r.diiCash} />,
            },
            {
                key: "totalCash",
                label: "Combined",
                align: "right",
                sortable: true,
                sortValue: (r) => r.totalCash ?? -999999,
                render: (r) => <SignedCell value={r.totalCash} />,
            },
            {
                key: "fiiIdxFut",
                label: "Idx Fut",
                align: "right",
                sortable: true,
                sortValue: (r) => r.fiiIdxFut ?? -999999,
                render: (r) => <SignedCell value={r.fiiIdxFut} />,
            },
            {
                key: "fiiIdxOpt",
                label: "Idx Opt",
                align: "right",
                sortable: true,
                sortValue: (r) => r.fiiIdxOpt ?? -999999,
                render: (r) => <SignedCell value={r.fiiIdxOpt} />,
            },
            {
                key: "fiiStkFut",
                label: "Stk Fut",
                align: "right",
                sortable: true,
                sortValue: (r) => r.fiiStkFut ?? -999999,
                render: (r) => <SignedCell value={r.fiiStkFut} />,
            },
            {
                key: "niftyClose",
                label: "NIFTY Close",
                align: "right",
                sortable: true,
                sortValue: (r) => r.niftyClose ?? 0,
                render: (r) => (
                    <div className="whitespace-nowrap">
                        <div className="font-mono tabular-nums font-semibold text-fg">
                            {r.niftyClose != null ? Number(r.niftyClose).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}
                        </div>
                        {r.niftyChangePct != null && (
                            <div className={`font-mono text-micro tabular-nums font-semibold ${r.niftyChangePct >= 0 ? "text-up" : "text-down"}`}>
                                {r.niftyChangePct >= 0 ? "+" : ""}{r.niftyChangePct.toFixed(2)}%
                            </div>
                        )}
                    </div>
                ),
            },
        ],
        []
    );

    const gridColor = isDark ? "rgba(255,255,255,0.08)" : "rgba(17,24,39,0.08)";
    const axisColor = isDark ? "#9ca3af" : "#6b7280";

    const fiiFutNet =
        latest.fiiIdxFut != null || latest.fiiStkFut != null
            ? Number(((latest.fiiIdxFut || 0) + (latest.fiiStkFut || 0)).toFixed(2))
            : null;

    return (
        <div className="bs-page-wide">
            <div className="bs-stack pb-12">
                {/* ───────────────── HEADER CARD ───────────────── */}
                <section className="bs-hero-card">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-3.5 sm:gap-4">
                            <div
                                style={{
                                    background: "linear-gradient(135deg, var(--bs-brand), var(--bs-accent-2))",
                                }}
                                className="flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-2xl text-white shadow-md"
                            >
                                <FiTrendingUp size={20} />
                            </div>
                            <div className="min-w-0">
                                <h1 className="bs-title">FII / DII Activity</h1>
                                <p className="bs-subtitle mt-0.5">
                                    Daily institutional cash &amp; derivatives flows across NSE &amp; BSE (₹ Cr).
                                </p>
                            </div>
                        </div>

                        <div className="flex items-center gap-2 self-start sm:self-auto">
                            {latest.date && (
                                <span className="bs-badge bs-badge-brand font-mono tabular-nums">
                                    Session: {latest.date}
                                </span>
                            )}
                            <button
                                type="button"
                                onClick={() => load(true)}
                                disabled={loading}
                                className="bs-btn-secondary px-3 py-1.5"
                            >
                                <FiRefreshCw size={13} className={loading ? "animate-spin text-brand-text" : ""} />
                                <span>Refresh</span>
                            </button>
                        </div>
                    </div>
                </section>

                {/* Error state */}
                {!loading && error && history.length === 0 && (
                    <div className="bs-card flex items-start justify-between gap-3 border-warn/30 bg-warn/10 p-5 text-xs text-fg">
                        <div className="flex items-start gap-2.5">
                            <FiAlertCircle className="mt-0.5 shrink-0 text-warn" size={15} />
                            <span>Could not load FII / DII activity ({error}).</span>
                        </div>
                        <button type="button" onClick={() => load(true)} className="bs-btn-secondary">
                            Retry
                        </button>
                    </div>
                )}

                {/* ───────────────── 4 KPI SUMMARY CARDS ───────────────── */}
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <div className="bs-card bs-card-pad">
                        <div className="bs-micro-label">FII / FPI Cash Net</div>
                        <div className={`bs-kpi mt-2 font-mono tabular-nums ${(latest.fiiNet || 0) >= 0 ? "text-up" : "text-down"}`}>
                            {loading && !data ? "—" : fmtCr(latest.fiiNet, true)}
                        </div>
                        {latest.fiiBuy != null && (
                            <div className="mt-1.5 flex flex-wrap gap-x-3 font-mono text-micro tabular-nums text-fg-muted">
                                <span>Buy: {fmtShortCr(latest.fiiBuy)}</span>
                                <span>Sell: {fmtShortCr(latest.fiiSell)}</span>
                            </div>
                        )}
                    </div>

                    <div className="bs-card bs-card-pad">
                        <div className="bs-micro-label">DII Cash Net</div>
                        <div className={`bs-kpi mt-2 font-mono tabular-nums ${(latest.diiNet || 0) >= 0 ? "text-up" : "text-down"}`}>
                            {loading && !data ? "—" : fmtCr(latest.diiNet, true)}
                        </div>
                        {latest.diiBuy != null && (
                            <div className="mt-1.5 flex flex-wrap gap-x-3 font-mono text-micro tabular-nums text-fg-muted">
                                <span>Buy: {fmtShortCr(latest.diiBuy)}</span>
                                <span>Sell: {fmtShortCr(latest.diiSell)}</span>
                            </div>
                        )}
                    </div>

                    <div className="bs-card bs-card-pad">
                        <div className="bs-micro-label">Combined Cash Flow</div>
                        <div className={`bs-kpi mt-2 font-mono tabular-nums ${(latest.combinedNet || 0) >= 0 ? "text-up" : "text-down"}`}>
                            {loading && !data ? "—" : fmtCr(latest.combinedNet, true)}
                        </div>
                        <div className="mt-1.5">
                            <span className={`bs-badge ${(latest.combinedNet || 0) >= 0 ? "bs-badge-brand" : "bs-badge-down"}`}>
                                {(latest.combinedNet || 0) >= 0 ? "Net Inflow" : "Net Outflow"}
                            </span>
                        </div>
                    </div>

                    <div className="bs-card bs-card-pad">
                        <div className="bs-micro-label">FII Futures Net</div>
                        <div className={`bs-kpi mt-2 font-mono tabular-nums ${(fiiFutNet || 0) >= 0 ? "text-up" : "text-down"}`}>
                            {loading && !data ? "—" : fmtCr(fiiFutNet, true)}
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-x-3 font-mono text-micro tabular-nums text-fg-muted">
                            <span>Idx: {fmtShortCr(latest.fiiIdxFut)}</span>
                            <span>Stk: {fmtShortCr(latest.fiiStkFut)}</span>
                        </div>
                    </div>
                </div>

                {/* ───────────────── SEGMENT + RANGE CONTROLS ───────────────── */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="bs-scroll-row sm:pb-0">
                        <div className="bs-seg-group" role="group" aria-label="Flow segment">
                            {SEGMENT_OPTIONS.map((seg) => (
                                <button
                                    key={seg.key}
                                    type="button"
                                    aria-pressed={segment === seg.key}
                                    onClick={() => setSegment(seg.key)}
                                    className="bs-seg-btn"
                                >
                                    {seg.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="bs-scroll-row sm:pb-0">
                        <div className="bs-seg-group" role="group" aria-label="Session range">
                            {RANGE_OPTIONS.map((opt) => (
                                <button
                                    key={opt.key}
                                    type="button"
                                    aria-pressed={rangeKey === opt.key}
                                    onClick={() => setRangeKey(opt.key)}
                                    className="bs-seg-btn"
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                {/* ───────────────── FLOW BAR CHART ───────────────── */}
                <section className="bs-card bs-card-pad">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h2 className="bs-section-title">
                                {segment === "cash" ? "Daily Cash Flows (FII vs DII)" : "Daily FII Futures Flows (Index vs Stock)"}
                            </h2>
                            <p className="mt-0.5 text-xs text-fg-muted">
                                Window total ({slicedHistory.length} sessions):{" "}
                                {segment === "cash" ? (
                                    <>
                                        FII <strong className={`font-mono tabular-nums ${windowTotals.fiiCash >= 0 ? "text-up" : "text-down"}`}>{fmtCr(windowTotals.fiiCash, true)}</strong>
                                        {" · "}DII <strong className={`font-mono tabular-nums ${windowTotals.diiCash >= 0 ? "text-up" : "text-down"}`}>{fmtCr(windowTotals.diiCash, true)}</strong>
                                    </>
                                ) : (
                                    <>
                                        Idx Fut <strong className={`font-mono tabular-nums ${windowTotals.idxFut >= 0 ? "text-up" : "text-down"}`}>{fmtCr(windowTotals.idxFut, true)}</strong>
                                        {" · "}Stk Fut <strong className={`font-mono tabular-nums ${windowTotals.stkFut >= 0 ? "text-up" : "text-down"}`}>{fmtCr(windowTotals.stkFut, true)}</strong>
                                    </>
                                )}
                            </p>
                        </div>

                        <div className="flex items-center gap-3 text-label text-fg-muted">
                            <span className="inline-flex items-center gap-1.5">
                                <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" />
                                {segment === "cash" ? "FII / FPI" : "Index Futures"}
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                                <span className="h-2.5 w-2.5 rounded-xs bg-sky-500" />
                                {segment === "cash" ? "DII" : "Stock Futures"}
                            </span>
                        </div>
                    </div>

                    <div className="h-[290px] w-full sm:h-[340px]">
                        {loading && chartData.length === 0 ? (
                            <div className="flex h-full items-center justify-center rounded-xl bg-surface-muted/40 text-xs text-fg-muted animate-pulse">
                                Loading institutional flow chart…
                            </div>
                        ) : (
                            <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                                    <XAxis
                                        dataKey="label"
                                        tick={{ fill: axisColor, fontSize: 11 }}
                                        axisLine={{ stroke: gridColor }}
                                        tickLine={false}
                                    />
                                    <YAxis
                                        tickFormatter={(v) => fmtShortCr(v)}
                                        tick={{ fill: axisColor, fontSize: 11 }}
                                        axisLine={false}
                                        tickLine={false}
                                        width={58}
                                    />
                                    <ReferenceLine y={0} stroke={axisColor} strokeOpacity={0.5} />
                                    <Tooltip content={<FlowTooltip />} cursor={{ fill: isDark ? "rgba(255,255,255,0.04)" : "rgba(17,24,39,0.04)" }} />
                                    {segment === "cash" ? (
                                        <>
                                            <Bar dataKey="fiiCash" name="FII / FPI" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={26} />
                                            <Bar dataKey="diiCash" name="DII" fill="#0ea5e9" radius={[4, 4, 0, 0]} maxBarSize={26} />
                                        </>
                                    ) : (
                                        <>
                                            <Bar dataKey="fiiIdxFut" name="Index Futures" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={26} />
                                            <Bar dataKey="fiiStkFut" name="Stock Futures" fill="#0ea5e9" radius={[4, 4, 0, 0]} maxBarSize={26} />
                                        </>
                                    )}
                                </BarChart>
                            </ResponsiveContainer>
                        )}
                    </div>
                </section>

                {/* ───────────────── PROVISIONAL GROSS BUY / SELL BREAKDOWN ───────────────── */}
                {(provAll || provNse) && (
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                        {[
                            { title: "All Exchanges (NSE + BSE + MSEI)", badge: "Provisional", block: provAll },
                            { title: "NSE Only Cash Segment", badge: "NSE India", block: provNse },
                        ]
                            .filter((x) => x.block)
                            .map((item) => (
                                <section key={item.title} className="bs-card overflow-hidden">
                                    <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-muted/60 px-4 py-2.5">
                                        <h3 className="text-xs font-bold text-fg">{item.title}</h3>
                                        <span className="bs-badge">{item.block.date || item.badge}</span>
                                    </div>
                                    <div className="bs-table-wrap">
                                        <table className="bs-table text-xs">
                                            <thead>
                                                <tr>
                                                    <th className="bs-table-th px-4 py-2">Category</th>
                                                    <th className="bs-table-th px-3 py-2 text-right">Gross Buy</th>
                                                    <th className="bs-table-th px-3 py-2 text-right">Gross Sell</th>
                                                    <th className="bs-table-th px-4 py-2 text-right">Net Value</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {[
                                                    { label: "FII / FPI", row: item.block.fii },
                                                    { label: "DII", row: item.block.dii },
                                                ]
                                                    .filter((r) => r.row)
                                                    .map((r) => (
                                                        <tr key={r.label} className="bs-table-tr">
                                                            <td className="px-4 py-2.5 font-bold text-fg">{r.label}</td>
                                                            <td className="px-3 py-2.5 text-right font-mono tabular-nums text-fg-muted whitespace-nowrap">
                                                                {fmtCr(r.row.buyValue, false)}
                                                            </td>
                                                            <td className="px-3 py-2.5 text-right font-mono tabular-nums text-fg-muted whitespace-nowrap">
                                                                {fmtCr(r.row.sellValue, false)}
                                                            </td>
                                                            <td className="px-4 py-2.5 text-right">
                                                                <SignedCell value={r.row.netValue} />
                                                            </td>
                                                        </tr>
                                                    ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </section>
                            ))}
                    </div>
                )}

                {/* ───────────────── DAILY HISTORY TABLE ───────────────── */}
                <section className="bs-card overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
                        <div>
                            <h2 className="bs-card-title">Daily FII / DII History</h2>
                            <p className="text-label text-fg-muted">
                                All figures in ₹ Crores · Click any column header to sort
                            </p>
                        </div>
                        <span className="bs-badge bs-badge-info font-mono tabular-nums">
                            {slicedHistory.length} Sessions
                        </span>
                    </div>
                    <DataTable
                        columns={columns}
                        rows={slicedHistory.map((r) => ({ ...r, _rowKey: r.date }))}
                        defaultSortKey="date"
                        defaultSortDir="desc"
                        emptyText="No FII / DII session data available."
                    />
                </section>
            </div>
        </div>
    );
}
