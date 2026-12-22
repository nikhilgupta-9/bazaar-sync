import { useMemo, useState } from "react";
import { FiSearch, FiX, FiCheck, FiSliders, FiLayers, FiStar } from "react-icons/fi";
import { useTheme } from "../../context/ThemeContext";
import OrderFlowBadge from "../OrderFlowBadge";
import { INDICATOR_CATEGORIES, INDICATORS, INDICATOR_TEMPLATES } from "./indicatorLibrary";

const FAV_INDICATORS_KEY = "bs_tv_fav_indicators_v1";

function readFavIndicators() {
    try {
        const raw = localStorage.getItem(FAV_INDICATORS_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
    } catch {
        return [];
    }
}

function writeFavIndicators(ids) {
    try {
        localStorage.setItem(FAV_INDICATORS_KEY, JSON.stringify(ids));
    } catch {
        /* ignore quota errors */
    }
}

// TradingView + VolumeLens-styled Indicators dialog for TradingViewChart.jsx.
// Supports Favorites (starred indicators persisted in localStorage), Templates
// (1-click Order Flow Pro / SMC / Scalper bundles), grouped category sections,
// inline Settings gear (opens native study properties dialog), and Turn on / On
// toggles wired directly to chart.createStudy().
export default function IndicatorsModal({
    open,
    onClose,
    activeIds,
    onAdd,
    onRemove,
    onOpenSettings,
    onApplyTemplate,
    onClearAll,
}) {
    const { isDark } = useTheme();
    const [query, setQuery] = useState("");
    const [activeCategory, setActiveCategory] = useState("all");
    const [favorites, setFavorites] = useState(readFavIndicators);

    const toggleFavorite = (id) => {
        setFavorites((prev) => {
            const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
            writeFavIndicators(next);
            return next;
        });
    };

    const visible = useMemo(() => {
        const q = query.trim().toLowerCase();
        return INDICATORS.filter((ind) => {
            if (activeCategory === "favorites" && !favorites.includes(ind.id)) return false;
            if (activeCategory === "on_chart" && !activeIds.includes(ind.id)) return false;
            if (
                activeCategory !== "all" &&
                activeCategory !== "favorites" &&
                activeCategory !== "on_chart" &&
                activeCategory !== "templates" &&
                ind.category !== activeCategory
            ) {
                return false;
            }
            if (!q) return true;
            return (
                ind.label.toLowerCase().includes(q) ||
                ind.description.toLowerCase().includes(q) ||
                ind.category.toLowerCase().includes(q)
            );
        });
    }, [query, activeCategory, activeIds, favorites]);

    const grouped = useMemo(() => {
        if (activeCategory !== "all") return [{ key: activeCategory, label: null, items: visible }];
        const order = INDICATOR_CATEGORIES.map((c) => c.key);
        const byKey = new Map();
        for (const cat of INDICATOR_CATEGORIES) byKey.set(cat.key, { key: cat.key, label: cat.label, items: [] });
        for (const ind of visible) {
            if (!byKey.has(ind.category)) byKey.set(ind.category, { key: ind.category, label: ind.category, items: [] });
            byKey.get(ind.category).items.push(ind);
        }
        return order.map((k) => byKey.get(k)).filter((g) => g && g.items.length > 0);
    }, [activeCategory, visible]);

    if (!open) return null;

    const categoryTabs = [
        { key: "favorites", label: "Favorites" },
        { key: "on_chart", label: "On this chart" },
        { key: "templates", label: "Templates" },
        { key: "all", label: "All indicators" },
        ...INDICATOR_CATEGORIES,
    ];

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-0 sm:p-4" onClick={onClose}>
            <div
                className="tv-popup font-tv flex h-full w-full flex-col overflow-hidden sm:h-[580px] sm:max-w-[740px] sm:rounded-[6px]"
                onClick={(e) => e.stopPropagation()}
            >
                <div
                    className="flex items-center justify-between border-b px-5 py-3.5"
                    style={{ borderColor: "var(--tv-tb-divider)" }}
                >
                    <div className="flex items-center gap-2.5">
                        <span className="text-xl font-semibold leading-7 tracking-normal">Indicators</span>
                        {activeIds.length > 0 && typeof onClearAll === "function" && (
                            <button
                                type="button"
                                onClick={onClearAll}
                                className="tv-btn h-6 px-2 text-micro font-medium"
                                style={{ color: "var(--tv-tb-text-muted)" }}
                            >
                                Clear ({activeIds.length})
                            </button>
                        )}
                    </div>
                    <button type="button" onClick={onClose} className="tv-btn h-8 w-8" aria-label="Close">
                        <FiX size={20} />
                    </button>
                </div>

                <div
                    className="flex items-center gap-2.5 border-b px-5 py-2.5"
                    style={{ borderColor: "var(--tv-tb-divider)" }}
                >
                    <FiSearch size={16} className="shrink-0" style={{ color: "var(--tv-tb-text-muted)" }} />
                    <input
                        autoFocus
                        value={query}
                        onChange={(e) => {
                            setQuery(e.target.value);
                            if (activeCategory === "templates") setActiveCategory("all");
                        }}
                        placeholder="Search — EMA, SuperTrend, VWAP, CVD, Footprint, RSI..."
                        className="w-full bg-transparent text-sm font-normal leading-5 focus:outline-none placeholder:text-[var(--tv-tb-text-muted)]"
                        style={{ color: "var(--tv-tb-text)" }}
                    />
                </div>

                <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
                    <div
                        className="flex shrink-0 gap-1 overflow-x-auto border-b px-2 py-2 scrollbar-none sm:w-44 sm:flex-col sm:gap-0.5 sm:overflow-visible sm:border-b-0 sm:border-r"
                        style={{ borderColor: "var(--tv-tb-divider)" }}
                    >
                        {categoryTabs.map((cat) => {
                            const count =
                                cat.key === "favorites"
                                    ? favorites.length
                                    : cat.key === "on_chart"
                                      ? activeIds.length
                                      : cat.key === "templates"
                                        ? INDICATOR_TEMPLATES.length
                                        : cat.key === "all"
                                          ? INDICATORS.length
                                          : INDICATORS.filter((i) => i.category === cat.key).length;
                            const active = activeCategory === cat.key;
                            return (
                                <button
                                    key={cat.key}
                                    type="button"
                                    onClick={() => setActiveCategory(cat.key)}
                                    className={`flex shrink-0 items-center justify-between gap-2 whitespace-nowrap rounded-[4px] px-3 py-1.5 text-left text-sm leading-5 sm:w-full cursor-pointer ${
                                        active ? "tv-popup-item-active font-medium" : "tv-popup-item font-normal"
                                    }`}
                                >
                                    <span className="inline-flex items-center gap-1.5">
                                        {cat.key === "favorites" && (
                                            <FiStar
                                                size={13}
                                                className={active ? "fill-amber-400 text-amber-400" : "text-amber-500"}
                                            />
                                        )}
                                        {cat.label}
                                    </span>
                                    {count > 0 && (
                                        <span
                                            className="tabular-nums text-xs font-normal"
                                            style={{ color: active ? "currentColor" : "var(--tv-tb-text-muted)" }}
                                        >
                                            {count}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
                        {activeCategory === "templates" ? (
                            <div className="space-y-1.5 p-2">
                                <div
                                    className="px-1 pb-1 text-label font-normal uppercase leading-4 tracking-[0.4px]"
                                    style={{ color: "var(--tv-tb-text-muted)" }}
                                >
                                    One-click indicator bundles
                                </div>
                                {INDICATOR_TEMPLATES.map((tpl) => {
                                    const allOn = tpl.ids.every((id) => activeIds.includes(id));
                                    return (
                                        <div
                                            key={tpl.id}
                                            className="flex items-center justify-between gap-3 rounded-[4px] border p-3 tv-popup-item"
                                            style={{ borderColor: "var(--tv-tb-divider)" }}
                                        >
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2">
                                                    <FiLayers size={14} className="shrink-0" style={{ color: "var(--tv-tb-active-text)" }} />
                                                    <span className="text-sm font-medium">{tpl.name}</span>
                                                </div>
                                                <div className="mt-0.5 text-xs" style={{ color: "var(--tv-tb-text-muted)" }}>
                                                    {tpl.description}
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => onApplyTemplate?.(tpl)}
                                                className={`min-h-7 shrink-0 rounded-[4px] px-3 py-1 text-xs font-medium cursor-pointer transition-colors ${
                                                    allOn ? "text-white" : "border hover:opacity-90"
                                                }`}
                                                style={
                                                    allOn
                                                        ? { backgroundColor: "var(--tv-accent-solid)" }
                                                        : { borderColor: "var(--tv-tb-divider)", color: "var(--tv-tb-text)" }
                                                }
                                            >
                                                {allOn ? "Applied" : "Apply"}
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        ) : visible.length === 0 ? (
                            <div
                                className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-sm font-normal"
                                style={{ color: "var(--tv-tb-text-muted)" }}
                            >
                                {activeCategory === "favorites" && !query.trim() ? (
                                    <>
                                        <FiStar size={22} className="text-amber-500 opacity-80" />
                                        <span>No favorite indicators yet. Click the star icon on any indicator to save it here.</span>
                                    </>
                                ) : (
                                    <span>No indicators match your criteria</span>
                                )}
                            </div>
                        ) : (
                            grouped.map((group) => (
                                <div key={group.key}>
                                    <div
                                        className="px-3 pb-1.5 pt-3 text-label font-normal uppercase leading-4 tracking-[0.4px]"
                                        style={{ color: "var(--tv-tb-text-muted)" }}
                                    >
                                        {group.label || "Script name"}
                                    </div>
                                    {group.items.map((ind) => {
                                        const isOn = activeIds.includes(ind.id);
                                        const isFav = favorites.includes(ind.id);
                                        return (
                                            <div
                                                key={ind.id}
                                                className={`flex min-h-10 items-center justify-between gap-3 rounded-[4px] px-2.5 py-2 cursor-pointer ${
                                                    isOn ? "tv-popup-item-active" : "tv-popup-item"
                                                }`}
                                                onClick={() => (isOn ? onRemove(ind.id) : onAdd(ind))}
                                            >
                                                <div className="flex items-center gap-2 min-w-0">
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            toggleFavorite(ind.id);
                                                        }}
                                                        title={isFav ? `Remove ${ind.label} from favorites` : `Add ${ind.label} to favorites`}
                                                        aria-label={isFav ? `Unfavorite ${ind.label}` : `Favorite ${ind.label}`}
                                                        aria-pressed={isFav}
                                                        className="tv-btn h-7 w-7 shrink-0 hover:text-amber-500"
                                                    >
                                                        <FiStar
                                                            size={14}
                                                            className={
                                                                isFav
                                                                    ? "fill-amber-400 text-amber-400"
                                                                    : "opacity-55 hover:opacity-100"
                                                            }
                                                        />
                                                    </button>
                                                    {ind.category === "order_flow" && (
                                                        <OrderFlowBadge id={ind.id} active={isOn} isDark={isDark} />
                                                    )}
                                                    <div className="min-w-0">
                                                        <div className="flex items-center gap-1.5">
                                                            <span className="text-sm font-normal leading-5">{ind.label}</span>
                                                            {ind.custom && (
                                                                <span
                                                                    className="rounded-[3px] px-1.5 py-0.5 text-micro font-medium uppercase leading-none tracking-[0.4px]"
                                                                    style={{
                                                                        backgroundColor: "var(--tv-tb-active-bg)",
                                                                        color: "var(--tv-tb-active-text)",
                                                                    }}
                                                                >
                                                                    AI
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div
                                                            className="truncate text-xs font-normal leading-4"
                                                            style={{
                                                                color: isOn ? "currentColor" : "var(--tv-tb-text-muted)",
                                                                opacity: isOn ? 0.85 : 1,
                                                            }}
                                                        >
                                                            {ind.description}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="flex shrink-0 items-center gap-1.5">
                                                    {isOn && typeof onOpenSettings === "function" && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                onOpenSettings(ind.id);
                                                            }}
                                                            title="Indicator Settings"
                                                            aria-label={`${ind.label} settings`}
                                                            className="tv-btn h-7 w-7"
                                                        >
                                                            <FiSliders size={13} />
                                                        </button>
                                                    )}
                                                    {isOn ? (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                onRemove(ind.id);
                                                            }}
                                                            className="flex min-h-7 shrink-0 items-center gap-1 rounded-[4px] px-2.5 py-1 text-xs font-medium leading-4 text-white hover:opacity-90 cursor-pointer"
                                                            style={{ backgroundColor: "var(--tv-accent-solid)" }}
                                                        >
                                                            <FiCheck size={12} />
                                                            On
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                onAdd(ind);
                                                            }}
                                                            className="min-h-7 shrink-0 rounded-[4px] px-2.5 py-1 text-xs font-medium leading-4 border cursor-pointer hover:border-[var(--tv-tb-active-text)] hover:text-[var(--tv-tb-active-text)]"
                                                            style={{
                                                                borderColor: "var(--tv-tb-divider)",
                                                                color: "var(--tv-tb-text)",
                                                            }}
                                                        >
                                                            Turn on
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            ))
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
