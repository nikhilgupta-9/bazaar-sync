// components/ThemeSelect.jsx — Bazaar Sync themed custom dropdown replacing native <select>
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FiCheck, FiChevronDown } from "react-icons/fi";

function flattenText(node) {
    if (node == null || typeof node === "boolean") return "";
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(flattenText).join("");
    if (React.isValidElement(node) && node.props?.children !== undefined) {
        return flattenText(node.props.children);
    }
    return "";
}

function extractEntries(children, acc = []) {
    React.Children.forEach(children, (child) => {
        if (!child) return;
        if (Array.isArray(child)) {
            extractEntries(child, acc);
            return;
        }
        if (!React.isValidElement(child)) return;

        if (child.type === React.Fragment) {
            extractEntries(child.props.children, acc);
            return;
        }

        if (child.type === "optgroup") {
            if (child.props.label) {
                acc.push({ type: "group", label: child.props.label });
            }
            extractEntries(child.props.children, acc);
            return;
        }

        if (child.type === "option") {
            const label = flattenText(child.props.children).trim();
            const rawVal = child.props.value !== undefined ? child.props.value : label;
            acc.push({
                type: "option",
                value: rawVal,
                label: label || String(rawVal),
                disabled: Boolean(child.props.disabled),
            });
            return;
        }

        if (child.props?.children !== undefined) {
            extractEntries(child.props.children, acc);
        }
    });
    return acc;
}

/**
 * Drop-in custom dropdown styled for Dark / Light / Ocean Bazaar Sync themes.
 * Accepts standard <option>/<optgroup> children OR `options={[{ value, label }]}`,
 * and fires `onChange({ target: { value, name } })` like native <select>.
 */
export default function ThemeSelect({
    value,
    onChange,
    children,
    options,
    className = "",
    disabled = false,
    name,
    id,
    title,
    "aria-label": ariaLabel,
}) {
    const [open, setOpen] = useState(false);
    const [menuPos, setMenuPos] = useState({ top: 0, left: 0, width: 160, maxHeight: 260 });
    const triggerRef = useRef(null);

    const entries = useMemo(() => {
        if (Array.isArray(options)) {
            return options.map((opt) =>
                opt?.type === "group"
                    ? opt
                    : {
                          type: "option",
                          value: opt?.value ?? opt?.label ?? "",
                          label: opt?.label ?? String(opt?.value ?? ""),
                          disabled: Boolean(opt?.disabled),
                      }
            );
        }
        return extractEntries(children, []);
    }, [options, children]);

    const optionItems = useMemo(() => entries.filter((e) => e.type === "option"), [entries]);
    const selectedOption =
        optionItems.find((opt) => String(opt.value) === String(value ?? "")) || optionItems[0] || null;

    useLayoutEffect(() => {
        if (!open || typeof window === "undefined") return;

        const updatePosition = () => {
            const el = triggerRef.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            const vh = window.innerHeight || 800;
            const vw = window.innerWidth || 1200;
            const spaceBelow = Math.max(0, vh - rect.bottom - 10);
            const spaceAbove = Math.max(0, rect.top - 10);
            const openAbove = spaceBelow < 180 && spaceAbove > spaceBelow;

            const maxHeight = Math.min(268, Math.max(120, openAbove ? spaceAbove : spaceBelow));
            const width = Math.min(vw - 16, Math.max(rect.width, 148));
            const left = Math.max(8, Math.min(vw - width - 8, rect.left));
            const top = openAbove ? Math.max(8, rect.top - Math.min(maxHeight, optionItems.length * 34 + 12) - 4) : rect.bottom + 4;

            setMenuPos({ top, left, width, maxHeight });
        };

        updatePosition();
        window.addEventListener("resize", updatePosition);
        window.addEventListener("scroll", updatePosition, true);
        return () => {
            window.removeEventListener("resize", updatePosition);
            window.removeEventListener("scroll", updatePosition, true);
        };
    }, [open, optionItems.length]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e) => {
            if (e.key === "Escape") {
                setOpen(false);
                triggerRef.current?.focus();
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [open]);

    const handleSelect = (opt) => {
        if (opt.disabled) return;
        setOpen(false);
        if (String(opt.value) !== String(value ?? "")) {
            onChange?.({ target: { value: opt.value, name } });
        }
    };

    const portalTarget = typeof document !== "undefined" ? document.body : null;

    return (
        <>
            <button
                ref={triggerRef}
                id={id}
                type="button"
                disabled={disabled}
                title={title}
                aria-label={ariaLabel}
                aria-haspopup="listbox"
                aria-expanded={open}
                onClick={() => !disabled && setOpen((prev) => !prev)}
                className={`inline-flex items-center justify-between gap-2 text-left transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
            >
                <span className="truncate">{selectedOption ? selectedOption.label : "Select…"}</span>
                <FiChevronDown
                    size={13}
                    className={`shrink-0 text-fg-subtle transition-transform duration-150 ${open ? "rotate-180 text-emerald-500" : ""}`}
                />
            </button>

            {open &&
                portalTarget &&
                createPortal(
                    <div className="fixed inset-0 z-[95]" onClick={() => setOpen(false)}>
                        <div
                            role="listbox"
                            aria-label={ariaLabel || "Options"}
                            style={{
                                top: `${menuPos.top}px`,
                                left: `${menuPos.left}px`,
                                minWidth: `${menuPos.width}px`,
                                maxWidth: "calc(100vw - 16px)",
                                maxHeight: `${menuPos.maxHeight}px`,
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className="fixed z-[100] overflow-y-auto rounded-xl border border-line bg-surface py-1 shadow-2xl text-xs text-fg"
                        >
                            {entries.length === 0 ? (
                                <div className="px-3 py-2 text-fg-subtle text-center">No options</div>
                            ) : (
                                entries.map((entry, idx) => {
                                    if (entry.type === "group") {
                                        return (
                                            <div
                                                key={`grp-${idx}-${entry.label}`}
                                                className="px-3 pt-2 pb-1 text-micro font-bold uppercase tracking-wider text-fg-subtle select-none border-t first:border-t-0 border-line/60 mt-1 first:mt-0"
                                            >
                                                {entry.label}
                                            </div>
                                        );
                                    }

                                    const isSelected = String(entry.value) === String(value ?? "");
                                    return (
                                        <button
                                            key={`opt-${idx}-${String(entry.value)}`}
                                            type="button"
                                            role="option"
                                            aria-selected={isSelected}
                                            disabled={entry.disabled}
                                            onClick={() => handleSelect(entry)}
                                            className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                                                isSelected
                                                    ? "bg-emerald-500/12 font-bold text-emerald-700 dark:text-emerald-300"
                                                    : "text-fg hover:bg-surface-hover"
                                            }`}
                                        >
                                            <span className="truncate">{entry.label}</span>
                                            {isSelected && <FiCheck size={13} className="shrink-0 text-emerald-600 dark:text-emerald-400" />}
                                        </button>
                                    );
                                })
                            )}
                        </div>
                    </div>,
                    portalTarget
                )}
        </>
    );
}
