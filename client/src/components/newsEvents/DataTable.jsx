// DataTable.jsx — Standardized sortable responsive table using theme.css tokens.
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
        <FiArrowUp size={12} className="text-brand-text" />
    ) : (
        <FiArrowDown size={12} className="text-brand-text" />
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
            let cmp;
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
        <div className="bs-table-wrap">
            <table className="bs-table min-w-[640px]">
                <thead>
                    <tr>
                        {columns.map((col) => {
                            const isActive = sortKey === col.key;
                            return (
                                <th
                                    key={col.key}
                                    className={`bs-table-th px-3 py-3 first:pl-4 last:pr-4 sm:px-4 sm:first:pl-5 sm:last:pr-5 ${col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left"} ${col.className || ""}`}
                                >
                                    {col.sortable ? (
                                        <button
                                            type="button"
                                            onClick={() => handleSort(col)}
                                            className={`inline-flex items-center gap-1.5 uppercase tracking-wider transition hover:text-fg cursor-pointer ${
                                                isActive ? "text-brand-text" : ""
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
                <tbody>
                    {sortedRows.map((row, idx) => (
                        <tr
                            key={row._rowKey || `${idx}-${row.title || ""}`}
                            className="bs-table-tr"
                        >
                            {columns.map((col) => (
                                <td
                                    key={col.key}
                                    className={`px-3 py-3 first:pl-4 last:pr-4 sm:px-4 sm:py-3.5 sm:first:pl-5 sm:last:pr-5 align-middle ${col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left"} ${col.cellClassName || ""}`}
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
