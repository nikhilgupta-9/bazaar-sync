import { createPortal } from "react-dom";
import { FiAlertTriangle, FiHelpCircle } from "react-icons/fi";

// Themed replacement for window.confirm() — the browser's native dialog
// ignores our light/dark theme entirely. Render one instance per page and
// drive it from a single `{ message, onConfirm }` state slot (see
// Simulator.jsx's resetWorkspace for the call pattern).
export default function ConfirmDialog({
  open,
  title = "Are you sure?",
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  onConfirm,
  onCancel,
}) {
  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 px-4 backdrop-blur-xs"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-sm rounded-xl border border-line bg-surface p-5 shadow-2xl animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
              danger
                ? "bg-rose-100 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400"
                : "bg-blue-100 text-blue-600 dark:bg-blue-950/40 dark:text-blue-400"
            }`}
          >
            {danger ? <FiAlertTriangle size={17} /> : <FiHelpCircle size={17} />}
          </span>
          <div className="min-w-0 pt-0.5">
            <div className="text-sm font-bold text-fg">{title}</div>
            {message && (
              <div className="mt-1.5 text-xs leading-relaxed text-fg-muted">{message}</div>
            )}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-line bg-surface-raised px-3.5 py-1.5 text-xs font-bold text-fg hover:bg-surface-hover transition cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition cursor-pointer ${
              danger
                ? "bg-rose-600 hover:bg-rose-500"
                : "bg-emerald-600 hover:bg-emerald-500"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
