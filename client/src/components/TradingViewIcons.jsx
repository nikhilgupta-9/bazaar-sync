// Native TradingView 28x28 & 18x18 SVG icons matching client/public/charting_library/
// Used by TradingViewChart.jsx so the top toolbar & popovers match the chart's built-in UI.

export function TvSearchIcon({ size = 18, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18" width={size} height={size} className={className} aria-hidden="true">
            <path
                fill="currentColor"
                d="M3.5 8a4.5 4.5 0 1 1 9 0 4.5 4.5 0 0 1-9 0ZM8 2a6 6 0 1 0 3.65 10.76l3.58 3.58 1.06-1.06-3.57-3.57A6 6 0 0 0 8 2Z"
            />
        </svg>
    );
}

export function TvChevronDownIcon({ size = 16, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18" width={size} height={size} className={className} aria-hidden="true">
            <path fill="currentColor" d="m4.67 7.38.66-.76L9 9.84l3.67-3.22.66.76L9 11.16 4.67 7.38Z" />
        </svg>
    );
}

export function TvCandlesIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} fill="currentColor" className={className} aria-hidden="true">
            <path d="M17 11v6h3v-6h-3zm-.5-1h4a.5.5 0 0 1 .5.5v7a.5.5 0 0 1-.5.5h-4a.5.5 0 0 1-.5-.5v-7a.5.5 0 0 1 .5-.5z" />
            <path d="M18 7h1v3.5h-1zm0 10.5h1V21h-1z" />
            <path d="M9 8v12h3V8H9zm-.5-1h4a.5.5 0 0 1 .5.5v13a.5.5 0 0 1-.5.5h-4a.5.5 0 0 1-.5-.5v-13a.5.5 0 0 1 .5-.5z" />
            <path d="M10 4h1v3.5h-1zm0 16.5h1V24h-1z" />
        </svg>
    );
}

export function TvHollowCandlesIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} fill="currentColor" className={className} aria-hidden="true">
            <path d="M9 8v12h3V8H9zm-1-.502C8 7.223 8.215 7 8.498 7h4.004c.275 0 .498.22.498.498v13.004a.493.493 0 0 1-.498.498H8.498A.496.496 0 0 1 8 20.502V7.498z" />
            <path d="M10 4h1v3.5h-1z" />
            <path d="M17 6v6h3V6h-3zm-1-.5c0-.276.215-.5.498-.5h4.004c.275 0 .498.23.498.5v7c0 .276-.215.5-.498.5h-4.004a.503.503 0 0 1-.498-.5v-7z" />
            <path d="M18 2h1v3.5h-1z" />
        </svg>
    );
}

export function TvBarsIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} className={className} aria-hidden="true">
            <g fill="none" stroke="currentColor" strokeLinecap="square">
                <path d="M10.5 7.5v15M7.5 20.5H10M13.5 11.5H11M19.5 6.5v15M16.5 9.5H19M22.5 16.5H20" />
            </g>
        </svg>
    );
}

export function TvHeikinAshiIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} fill="currentColor" className={className} aria-hidden="true">
            <path d="M17 11v6h3v-6h-3zm-.5-1h4a.5.5 0 0 1 .5.5v7a.5.5 0 0 1-.5.5h-4a.5.5 0 0 1-.5-.5v-7a.5.5 0 0 1 .5-.5z" />
            <path d="M18 7h1v3.5h-1zm0 10.5h1V21h-1z" />
            <path d="M9 8v11h3V8H9zm-.5-1h4a.5.5 0 0 1 .5.5v12a.5.5 0 0 1-.5.5h-4a.5.5 0 0 1-.5-.5v-12a.5.5 0 0 1 .5-.5z" />
            <path d="M10 4h1v5h-1zm0 14h1v5h-1zM8.5 9H10v1H8.5zM11 9h1.5v1H11zm-1 1h1v1h-1zm-1.5 1H10v1H8.5zm2.5 0h1.5v1H11zm-1 1h1v1h-1zm-1.5 1H10v1H8.5zm2.5 0h1.5v1H11zm-1 1h1v1h-1zm-1.5 1H10v1H8.5zm2.5 0h1.5v1H11zm-1 1h1v1h-1zm-1.5 1H10v1H8.5zm2.5 0h1.5v1H11z" />
        </svg>
    );
}

export function TvLineIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} className={className} aria-hidden="true">
            <path fill="currentColor" d="m25.39 7.31-8.83 10.92-6.02-5.47-7.16 8.56-.76-.64 7.82-9.36 6 5.45L24.61 6.7l.78.62Z" />
        </svg>
    );
}

export function TvAreaIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} className={className} aria-hidden="true">
            <path
                fill="currentColor"
                fillRule="evenodd"
                d="m25.35 5.35-9.5 9.5-.35.36-.35-.36-4.65-4.64-8.15 8.14-.7-.7 8.5-8.5.35-.36.35.36 4.65 4.64 9.15-9.14.7.7ZM2 21h1v1H2v-1Zm2-1H3v1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v1h1v-1h-1v-1h1v-1h-1v-1h1v-1h-1v-1h1v-1h-1v-1h1v-1h-1v-1h1v-1h-1v-1h1V9h-1v1h-1v1h-1v1h-1v1h-1v1h-1v1h-1v1h-1v1h-1v1h-1v-1h-1v-1h-1v-1h-1v-1h-1v-1h-1v1H9v1H8v1H7v1H6v1H5v1H4v1Zm1 0v1H4v-1h1Zm1 0H5v-1h1v1Zm1 0v1H6v-1h1Zm0-1H6v-1h1v1Zm1 0H7v1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v1h1v-1h1v-1h-1v-1h1v-1h-1v-1h1v-1h-1v-1h1v-1h-1v-1h1v-1h-1v1h-1v1h-1v1h-1v1h-1v1h-1v1h-1v1h-1v1h-1v-1h-1v-1h-1v-1h-1v-1h-1v1H9v1H8v1H7v1h1v1Zm1 0v1H8v-1h1Zm0-1H8v-1h1v1Zm1 0H9v1h1v1h1v-1h1v1h1v-1h1v1h1v-1h-1v-1h-1v-1h-1v-1h-1v1H9v1h1v1Zm1 0v1h-1v-1h1Zm0-1v-1h-1v1h1Zm0 0v1h1v1h1v-1h-1v-1h-1Zm6 2v-1h1v1h-1Zm2 0v1h-1v-1h1Zm0-1h-1v-1h1v1Zm1 0h-1v1h1v1h1v-1h1v1h1v-1h-1v-1h1v-1h-1v-1h1v-1h-1v-1h1v-1h-1v1h-1v1h-1v1h-1v1h1v1Zm1 0h-1v1h1v-1Zm0-1h1v1h-1v-1Zm0-1h1v-1h-1v1Zm0 0v1h-1v-1h1Zm-4 3v1h-1v-1h1Z"
            />
        </svg>
    );
}

export function TvIndicatorsIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} fill="none" className={className} aria-hidden="true">
            <path stroke="currentColor" d="M20 17l-5 5M15 17l5 5M9 11.5h7M17.5 8a2.5 2.5 0 0 0-5 0v11a2.5 2.5 0 0 1-5 0" />
        </svg>
    );
}

export function TvLayersIcon({ size = 16, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18" width={size} height={size} className={className} aria-hidden="true">
            <path
                fill="currentColor"
                d="M8.54.84a.8.8 0 0 1 .92 0l7.5 5.25a.8.8 0 0 1 0 1.32l-7.5 5.25a.8.8 0 0 1-.92 0L1.04 7.4a.8.8 0 0 1 0-1.32L8.54.84zM2.9 6.75L9 11.02l6.1-4.27L9 2.48 2.9 6.75z"
            />
            <path
                fill="currentColor"
                d="M.84 10.8a.8.8 0 0 1 1.12-.2L9 15.51l7.04-4.93a.8.8 0 0 1 .92 1.32l-7.5 5.25a.8.8 0 0 1-.92 0l-7.5-5.25a.8.8 0 0 1-.2-1.12z"
            />
        </svg>
    );
}

export function TvReplayIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} fill="none" className={className} aria-hidden="true">
            <path
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12.5 8.5 7 14l5.5 5.5M20 8.5 14.5 14 20 19.5"
            />
        </svg>
    );
}

export function TvUndoIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} className={className} aria-hidden="true">
            <path
                fill="currentColor"
                d="M8.707 13l2.647 2.646-.707.708L6.792 12.5l3.853-3.854.708.708L8.707 12H14.5a5.5 5.5 0 0 1 5.5 5.5V19h-1v-1.5a4.5 4.5 0 0 0-4.5-4.5H8.707z"
            />
        </svg>
    );
}

export function TvRedoIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} className={className} aria-hidden="true">
            <path
                fill="currentColor"
                d="M18.293 13l-2.647 2.646.707.708 3.854-3.854-3.854-3.854-.707.708L18.293 12H12.5A5.5 5.5 0 0 0 7 17.5V19h1v-1.5a4.5 4.5 0 0 1 4.5-4.5h5.793z"
            />
        </svg>
    );
}

export function TvCloudSaveIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} fill="none" className={className} aria-hidden="true">
            <path
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinejoin="round"
                d="M8.2 19.5h11.1a3.7 3.7 0 0 0 .5-7.37 5.5 5.5 0 0 0-10.58-1.4A4.5 4.5 0 0 0 8.2 19.5Z"
            />
        </svg>
    );
}

export function TvSettingsIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} className={className} aria-hidden="true">
            <g fill="currentColor" fillRule="evenodd">
                <path fillRule="nonzero" d="M14 17a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm0-1a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" />
                <path d="M5.005 16A1.003 1.003 0 0 1 4 14.992v-1.984A.998.998 0 0 1 5 12h1.252a7.87 7.87 0 0 1 .853-2.06l-.919-.925c-.356-.397-.348-1 .03-1.379l1.42-1.42a1 1 0 0 1 1.416.007l.889.882A7.96 7.96 0 0 1 12 6.253V5c0-.514.46-1 1-1h2c.557 0 1 .44 1 1v1.253a7.96 7.96 0 0 1 2.06.852l.888-.882a1 1 0 0 1 1.416-.006l1.42 1.42a.999.999 0 0 1 .029 1.377s-.4.406-.918.926a7.87 7.87 0 0 1 .853 2.06H23c.557 0 1 .447 1 1.008v1.984A.998.998 0 0 1 23 16h-1.252a7.87 7.87 0 0 1-.853 2.06l.882.888a1 1 0 0 1 .006 1.416l-1.42 1.42a1 1 0 0 1-1.415-.007l-.889-.882a7.96 7.96 0 0 1-2.059.852v1.248c0 .56-.45 1.005-1.008 1.005h-1.984A1.004 1.004 0 0 1 12 22.995v-1.248a7.96 7.96 0 0 1-2.06-.852l-.888.882a1 1 0 0 1-1.416.006l-1.42-1.42a1 1 0 0 1 .007-1.415l.882-.888A7.87 7.87 0 0 1 6.252 16H5.005zm3.378-6.193l-.227.34A6.884 6.884 0 0 0 7.14 12.6l-.082.4H5.005C5.002 13 5 13.664 5 14.992c0 .005.686.008 2.058.008l.082.4c.18.883.52 1.71 1.016 2.453l.227.34-1.45 1.46c-.004.003.466.477 1.41 1.422l1.464-1.458.34.227a6.959 6.959 0 0 0 2.454 1.016l.399.083v2.052c0 .003.664.005 1.992.005.005 0 .008-.686.008-2.057l.399-.083a6.959 6.959 0 0 0 2.454-1.016l.34-.227 1.46 1.45c.003.004.477-.466 1.422-1.41l-1.458-1.464.227-.34A6.884 6.884 0 0 0 20.86 15.4l.082-.4h2.053c.003 0 .005-.664.005-1.992 0-.005-.686-.008-2.058-.008l-.082-.4a6.884 6.884 0 0 0-1.016-2.453l-.227-.34 1.376-1.384.081-.082-1.416-1.416-1.465 1.458-.34-.227a6.959 6.959 0 0 0-2.454-1.016L15 7.057V5c0-.003-.664-.003-1.992 0-.005 0-.008.686-.008 2.057l-.399.083a6.959 6.959 0 0 0-2.454 1.016l-.34.227-1.46-1.45c-.003-.004-.477.466-1.421 1.408l1.457 1.466z" />
            </g>
        </svg>
    );
}

export function TvFullscreenIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} className={className} aria-hidden="true">
            <g fill="currentColor">
                <path d="M21 7v4h1V6h-5v1z" />
                <path d="M16.854 11.854l5-5-.708-.708-5 5zM7 7v4H6V6h5v1z" />
                <path d="M11.146 11.854l-5-5 .708-.708 5 5zM21 21v-4h1v5h-5v-1z" />
                <path d="M16.854 16.146l5 5-.708.708-5-5z" />
                <g>
                    <path d="M7 21v-4H6v5h5v-1z" />
                    <path d="M11.146 16.146l-5 5 .708.708 5-5z" />
                </g>
            </g>
        </svg>
    );
}

export function TvCameraIcon({ size = 24, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width={size} height={size} fill="none" className={className} aria-hidden="true">
            <path
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinejoin="round"
                d="M11 6.5h6l1.3 2.5H21a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.7L11 6.5Z"
            />
            <circle cx="14" cy="14.5" r="3.2" stroke="currentColor" strokeWidth="1.2" />
        </svg>
    );
}

export function TvCheckIcon({ size = 16, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18" width={size} height={size} fill="none" className={className} aria-hidden="true">
            <path stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" d="m4 9.5 3.2 3.2L14 6" />
        </svg>
    );
}

export function TvLayoutGridIcon({ layoutId = "s", size = 20, className = "" }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width={size} height={size} fill="none" className={className} aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="1.5" stroke="currentColor" strokeWidth="1.3" />
            {layoutId === "2v" && <line x1="12" y1="4" x2="12" y2="20" stroke="currentColor" strokeWidth="1.3" />}
            {layoutId === "2h" && <line x1="3" y1="12" x2="21" y2="12" stroke="currentColor" strokeWidth="1.3" />}
            {layoutId === "4" && (
                <>
                    <line x1="12" y1="4" x2="12" y2="20" stroke="currentColor" strokeWidth="1.3" />
                    <line x1="3" y1="12" x2="21" y2="12" stroke="currentColor" strokeWidth="1.3" />
                </>
            )}
        </svg>
    );
}

export function TvChartStyleIcon({ styleId = "1", size = 22, className = "" }) {
    switch (String(styleId)) {
        case "9":
            return <TvHollowCandlesIcon size={size} className={className} />;
        case "0":
            return <TvBarsIcon size={size} className={className} />;
        case "8":
            return <TvHeikinAshiIcon size={size} className={className} />;
        case "2":
            return <TvLineIcon size={size} className={className} />;
        case "3":
            return <TvAreaIcon size={size} className={className} />;
        case "1":
        default:
            return <TvCandlesIcon size={size} className={className} />;
    }
}
