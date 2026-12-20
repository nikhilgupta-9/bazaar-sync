import {
    FiBarChart2,
    FiTrendingUp,
    FiActivity,
    FiDisc,
    FiGrid,
    FiZap,
    FiEye,
    FiEyeOff,
    FiLayers,
} from "react-icons/fi";
import { ORDER_FLOW_VISUALS } from "./orderFlowConfig";

// Colorful rounded icon chip matching VolumeLens's Order Flow tool iconography.
export default function OrderFlowBadge({ id, active = false, isDark = true, size = "md", eyeState = false }) {
    const vis = ORDER_FLOW_VISUALS[id] || {
        color: "#2979ff",
        lightColor: "#1d4ed8",
        bg: "rgba(41, 121, 255, 0.16)",
        border: "rgba(41, 121, 255, 0.45)",
        badge: null,
    };
    const fg = isDark ? vis.color : vis.lightColor || vis.color;
    const isSm = size === "sm";
    const boxCls = isSm ? "h-[18px] min-w-[18px] px-1 rounded-[4px]" : "h-6 min-w-[26px] px-1 rounded-[5px]";
    const iconPx = isSm ? 11 : 13;

    let content;
    if (vis.badge) {
        content = (
            <span
                className={`${isSm ? "text-[0.5rem]" : "text-[0.5625rem]"} font-extrabold tracking-tight leading-none`}
                style={{ color: active ? "#ffffff" : fg }}
            >
                {vis.badge}
            </span>
        );
    } else if (id === "volume_bars") {
        content = <FiBarChart2 size={iconPx} style={{ color: active ? "#fff" : fg }} strokeWidth={2.5} />;
    } else if (id === "of_delta") {
        content = <FiTrendingUp size={iconPx} style={{ color: active ? "#fff" : fg }} strokeWidth={2.5} />;
    } else if (id === "of_cvd") {
        content = <FiActivity size={iconPx} style={{ color: active ? "#fff" : fg }} strokeWidth={2.5} />;
    } else if (id === "of_big_trades") {
        content = <FiDisc size={iconPx} style={{ color: active ? "#fff" : fg }} strokeWidth={2.5} />;
    } else if (id === "of_footprint") {
        content = <FiGrid size={iconPx} style={{ color: active ? "#fff" : fg }} strokeWidth={2.4} />;
    } else if (id === "of_absorption") {
        content = <FiZap size={iconPx} style={{ color: active ? "#fff" : fg }} strokeWidth={2.5} />;
    } else if (id === "hide_candles") {
        content = eyeState ? (
            <FiEye size={iconPx} style={{ color: active ? "#fff" : fg }} strokeWidth={2.4} />
        ) : (
            <FiEyeOff size={iconPx} style={{ color: active ? "#fff" : fg }} strokeWidth={2.4} />
        );
    } else {
        content = <FiLayers size={iconPx} style={{ color: active ? "#fff" : fg }} strokeWidth={2.4} />;
    }

    return (
        <span
            className={`inline-flex shrink-0 items-center justify-center border transition-colors ${boxCls}`}
            style={{
                backgroundColor: active ? fg : vis.bg,
                borderColor: active ? fg : vis.border,
                boxShadow: active ? `0 0 8px ${vis.bg}` : undefined,
            }}
        >
            {content}
        </span>
    );
}
