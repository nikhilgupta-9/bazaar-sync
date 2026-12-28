// NewsCard.jsx — Standardized news feed card using theme.css tokens.
import React from "react";
import { FiClock, FiExternalLink } from "react-icons/fi";
import { NEWS_CAT_MAP, extractTickerInfo, formatRelativeTime, parseNewsDate } from "./constants";

export default function NewsCard({ row }) {
    const date = parseNewsDate(row);
    const title = row.title || row.desc || "Market update";
    const summary = row.summary || (row.title && row.desc !== row.title ? row.desc : "");
    const source = row.source || row.sm_name || "Market Feed";
    const category = row.category || "Market";
    const link = row.link || row.attchmntFile || null;
    const catMeta = NEWS_CAT_MAP[category] || NEWS_CAT_MAP.Market;
    const tickerMeta = extractTickerInfo(title, row.symbol);

    return (
        <article className="bs-card-interactive bs-card-pad group flex h-full flex-col">
            <div className="flex flex-wrap items-start justify-between gap-2.5">
                {/* Tag chips row: category + ticker symbol + source */}
                <div className="flex flex-wrap items-center gap-1.5">
                    <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-label font-bold ${catMeta.chipTint}`}
                    >
                        <span className={`h-1.5 w-1.5 rounded-full ${catMeta.dot}`} />
                        {category}
                    </span>

                    {tickerMeta && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-label font-mono font-bold tabular-nums text-cyan-700 dark:text-cyan-300">
                            {tickerMeta.ticker}
                        </span>
                    )}

                    <span className="inline-flex items-center rounded-full border border-line bg-surface-raised px-2.5 py-0.5 text-label font-medium text-fg-muted">
                        {source}
                    </span>
                </div>

                {/* Timestamp top-right */}
                <span className="inline-flex shrink-0 items-center gap-1.5 text-label font-mono tabular-nums text-fg-subtle">
                    <FiClock size={12} />
                    <span>{formatRelativeTime(date)}</span>
                </span>
            </div>

            {/* Bold headline */}
            <h3 className={`bs-card-title mt-3 transition-colors group-hover:text-brand-text ${summary ? "" : "mb-3.5"}`}>
                {link ? (
                    <a href={link} target="_blank" rel="noopener noreferrer" className="hover:underline decoration-emerald-500/50 underline-offset-4">
                        {title}
                    </a>
                ) : (
                    title
                )}
            </h3>

            {/* Description snippet */}
            {summary && (
                <p className="bs-subtitle mt-2 mb-3.5 line-clamp-2">
                    {summary}
                </p>
            )}

            {/* Footer link row */}
            {link && (
                <div className="mt-auto flex items-center justify-between gap-2 border-t border-line-subtle pt-3">
                    <span className="min-w-0 truncate text-label text-fg-subtle">
                        {tickerMeta?.name ? `${tickerMeta.name} · ` : ""}
                        {source}
                    </span>
                    <a
                        href={link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-brand-border bg-brand-soft px-3 py-1 text-label font-bold text-brand-text transition hover:bg-brand hover:text-white whitespace-nowrap"
                    >
                        <span>Read Article</span>
                        <FiExternalLink size={11} />
                    </a>
                </div>
            )}
        </article>
    );
}
