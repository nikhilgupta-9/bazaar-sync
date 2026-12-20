import React from "react";
import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { listStrategies, deleteStrategy } from "../services/strategiesApi";

// Shared "Saved" list popover for Strategy Builder / Simulator — listing and
// deleting only require being logged in (not Pro; see strategiesController.js),
// matching the reference's "Saved" button. Creating new saves is still
// Pro-gated via SaveButton elsewhere.
export default function SavedStrategiesModal({ onClose, onLoad }) {
    const { user, token } = useAuth();
    const [strategies, setStrategies] = useState(null);
    const [error, setError] = useState(null);

    useEffect(() => {
        if (!user || !token) return;
        listStrategies(token)
            .then((res) => setStrategies(res.strategies || []))
            .catch((err) => setError(err.message));
    }, [user, token]);

    async function handleDelete(id) {
        try {
            await deleteStrategy(token, id);
            setStrategies((prev) => prev.filter((s) => s.id !== id));
        } catch (err) {
            setError(err.message);
        }
    }

    return (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-xs p-0 sm:p-4" onClick={onClose}>
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="saved-strategies-title"
                onClick={(e) => e.stopPropagation()}
                className="w-full sm:w-[420px] max-w-full max-h-[82dvh] sm:max-h-[70vh] overflow-hidden rounded-t-2xl sm:rounded-xl border-t sm:border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0b1420] pb-[env(safe-area-inset-bottom)] sm:pb-0 shadow-2xl transition-colors"
            >
                <div className="w-10 h-1 rounded-full bg-gray-300 dark:bg-white/20 mx-auto mt-2.5 sm:hidden" />
                <div className="flex items-center justify-between border-b border-gray-100 dark:border-white/10 px-4 py-3">
                    <span id="saved-strategies-title" className="text-sm font-bold text-gray-800 dark:text-gray-100">Saved Strategies</span>
                    <button type="button" onClick={onClose} aria-label="Close saved strategies" className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 cursor-pointer">✕</button>
                </div>

                <div className="max-h-[55vh] overflow-y-auto p-2">
                    {!user && (
                        <div className="px-3 py-8 text-center text-xs text-gray-400 dark:text-gray-500">Log in to see your saved strategies.</div>
                    )}
                    {user && error && (
                        <div className="mx-2 my-2 rounded-lg border border-rose-200 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-400">{error}</div>
                    )}
                    {user && strategies == null && !error && (
                        <div className="px-3 py-8 text-center text-xs text-gray-400 dark:text-gray-500">Loading…</div>
                    )}
                    {user && strategies && strategies.length === 0 && (
                        <div className="px-3 py-8 text-center text-xs text-gray-400 dark:text-gray-500">Nothing saved yet.</div>
                    )}
                    {user && strategies && strategies.length > 0 && (
                        <div className="divide-y divide-gray-100 dark:divide-white/5">
                            {strategies.map((s) => {
                                const legs = typeof s.legs === "string" ? JSON.parse(s.legs) : s.legs;
                                return (
                                    <div key={s.id} className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-gray-50 dark:hover:bg-white/[0.03] transition-colors rounded-lg">
                                        <div className="min-w-0">
                                            <div className="truncate text-xs font-semibold text-gray-800 dark:text-gray-200">{s.name}</div>
                                            <div className="text-[0.625rem] text-gray-400 dark:text-gray-500">
                                                {s.underlying} · {legs.length} leg{legs.length === 1 ? "" : "s"} · {new Date(s.created_at).toLocaleDateString()}
                                            </div>
                                        </div>
                                        <div className="flex shrink-0 items-center gap-1.5">
                                            <button
                                                onClick={() => onLoad(legs, s.underlying)}
                                                className="rounded-md bg-emerald-600 px-2.5 py-1 text-[0.6875rem] font-semibold text-white hover:bg-emerald-500 shadow-xs transition"
                                            >
                                                Load
                                            </button>
                                            <button
                                                onClick={() => handleDelete(s.id)}
                                                className="rounded-md border border-gray-200 dark:border-white/10 px-2 py-1 text-[0.6875rem] font-semibold text-gray-500 dark:text-gray-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-600 dark:hover:text-rose-400 transition"
                                            >
                                                Delete
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
