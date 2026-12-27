// DataTable.jsx — Sortable responsive table with alternating row shading.
import React, { useMemo, useState } from "react";
import { FiArrowDown, FiArrowUp } from "react-icons/fi";

function SortIcon({ active, direction }) {
    if (!active) {
        return (
            <span className="inline-flex flex-col text-fg-subtle/50 leading-none">
                <FiArrowUp size={9} className="-mb-0.5" />
                <FiArrowDown size={9} />
            </span>
        );
    }
    return direction === "asc" ? (
        <FiArrowUp size={12} className="text-emerald-500" />
    ) : (
        <FiArrowDown size={12} className="text-emerald-500" />
    );
}

export default function DataTable({
    columns = [],
    rows = [],
    defaultSortKey,
    defaultSortDir = "asc",
    emptyText = "No records found.",
}) {
    const [sortKey, setSortKey] = useState(defaultSortKey || columns[0]?.key || null);
    const [sortDir, setSortDir] = useState(defaultSortDir);

    const handleSort = (col) => {
        if (!col.sortable) return;
        if (sortKey === col.key) {
            setSortDir((d) => (d === "asc" ? "desc" : "asc"));
        } else {
            setSortKey(col.key);
            setSortDir("asc");
        }
    };

    const sortedRows = useMemo(() => {
        if (!sortKey) return rows;
        const col = columns.find((c) => c.key === sortKey);
        if (!col) return rows;
        const getter = col.sortValue || ((r) => r[col.key]);
        return [...rows].sort((a, b) => {
            const va = getter(a);
            const vb = getter(b);
            if (va == null && vb == null) return 0;
            if (va == null) return 1;
            if (vb == null) return -1;
            let cmp = 0;
            if (typeof va === "number" && typeof vb === "number") {
                cmp = va - vb;
            } else if (va instanceof Date && vb instanceof Date) {
                cmp = va.getTime() - vb.getTime();
            } else {
                cmp = String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: "base" });
            }
            return sortDir === "asc" ? cmp : -cmp;
        });
    }, [rows, columns, sortKey, sortDir]);

    if (rows.length === 0) {
        return <div className="px-6 py-8 text-center text-xs text-fg-muted">{emptyText}</div>;
    }

    return (
        <div className="w-full overflow-x-auto [-webkit-overflow-scrolling:touch]">
            <table className="w-full min-w-[600px] border-collapse text-left text-xs sm:text-sm">
                <thead>
                    <tr className="border-b border-line bg-surface-muted/90 text-[11px] font-bold uppercase tracking-wider text-fg-subtle">
                        {columns.map((col) => {
                            const isActive = sortKey === col.key;
                            return (
                                <th
                                    key={col.key}
                                    className={`px-3 py-2.5 sm:px-4 sm:py-3 whitespace-nowrap ${col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left"} ${col.className || ""}`}
                                >
                                    {col.sortable ? (
                                        <button
                                            type="button"
                                            onClick={() => handleSort(col)}
                                            className={`inline-flex items-center gap-1.5 uppercase tracking-wider transition hover:text-fg cursor-pointer ${
                                                isActive ? "text-emerald-600 dark:text-emerald-400" : ""
                                            }`}
                                        >
                                            <span>{col.label}</span>
                                            <SortIcon active={isActive} direction={sortDir} />
                                        </button>
                                    ) : (
                                        <span>{col.label}</span>
                                    )}
                                </th>
                            );
                        })}
                    </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                    {sortedRows.map((row, idx) => (
                        <tr
                            key={row._rowKey || `${idx}-${row.title || ""}`}
                            className="bg-surface even:bg-surface-muted/45 hover:bg-emerald-500/[0.04] transition-colors"
                        >
                            {columns.map((col) => (
                                <td
                                    key={col.key}
                                    className={`px-3 py-3 sm:px-4 sm:py-3.5 align-middle ${col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left"} ${col.cellClassName || ""}`}
                                >
                                    {col.render ? col.render(row) : row[col.key] ?? "—"}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
