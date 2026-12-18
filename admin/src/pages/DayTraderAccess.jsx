import { useCallback, useEffect, useMemo, useState } from "react";
import { FiCheck, FiX, FiZap } from "react-icons/fi";
import { useAdminAuth } from "../context/AdminAuthContext";
import { fetchUsers, toggleUserDayTraderAccess } from "../services/adminApi";
import TopBar from "../components/TopBar";
import Card from "../components/Card";

// Dedicated page for the Day Trader AI Desk permission (2026-11-10) — the
// same grant/revoke action already exists inline on the general Users page,
// this is a standalone list scoped to just this one permission, requested
// separately from that page.
export default function DayTraderAccess() {
    const { token } = useAdminAuth();
    const [users, setUsers] = useState(null);
    const [error, setError] = useState(null);
    const [query, setQuery] = useState("");
    const [busyId, setBusyId] = useState(null);

    const load = useCallback(() => {
        fetchUsers(token).then((r) => setUsers(r.users || r)).catch((err) => setError(err.message));
    }, [token]);

    useEffect(load, [load]);

    async function handleToggle(user) {
        setError(null);
        setBusyId(user.id);
        try {
            await toggleUserDayTraderAccess(token, user.id, !user.day_trader_access);
            setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, day_trader_access: !u.day_trader_access } : u)));
        } catch (err) {
            setError(err.message);
        } finally {
            setBusyId(null);
        }
    }

    const filtered = useMemo(() => {
        if (!users) return null;
        const q = query.trim().toLowerCase();
        if (!q) return users;
        return users.filter((u) => (u.name || "").toLowerCase().includes(q) || (u.email || "").toLowerCase().includes(q));
    }, [users, query]);

    const grantedCount = users ? users.filter((u) => u.day_trader_access).length : 0;

    return (
        <div>
            <TopBar
                title="Day Trader Access"
                subtitle="Who can open the Day Trader AI Desk on the Option Chain page. Admins always have access regardless of this flag — the backend enforces the same rule on every API call the desk makes, so this only controls who SEES the button."
            />
            <div className="p-3.5 sm:p-6 max-w-5xl mx-auto space-y-4">
                {error && <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 font-medium">{error}</div>}

                <Card title={`Users${users ? ` (${users.length}${grantedCount ? ` · ${grantedCount} granted` : ""})` : ""}`}>
                    <div className="mb-3">
                        <input
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Search by name or email…"
                            className="w-full max-w-sm rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-violet-500"
                        />
                    </div>

                    {!filtered ? (
                        <div className="py-10 text-center text-xs text-gray-500">Loading…</div>
                    ) : filtered.length === 0 ? (
                        <div className="py-10 text-center text-xs text-gray-500">No users found.</div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="border-b border-white/10 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                                        <th className="py-2 pr-3">User</th>
                                        <th className="py-2 pr-3">Role</th>
                                        <th className="py-2 pr-3">Tier</th>
                                        <th className="py-2 pr-3">Status</th>
                                        <th className="py-2 pr-0 text-right">Action</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/5">
                                    {filtered.map((u) => {
                                        const isAdmin = u.role === "admin";
                                        // No automatic access for admins (removed 2026-11-10) —
                                        // being an admin no longer bypasses this flag, so it can
                                        // actually be revoked from an admin account too.
                                        const hasAccess = !!u.day_trader_access;
                                        return (
                                            <tr key={u.id} className="text-gray-300">
                                                <td className="py-2.5 pr-3">
                                                    <div className="font-medium text-gray-200">{u.name || "—"}</div>
                                                    <div className="text-xs text-gray-500">{u.email}</div>
                                                </td>
                                                <td className="py-2.5 pr-3">
                                                    {isAdmin && (
                                                        <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-xs font-semibold text-violet-300">Admin</span>
                                                    )}
                                                    {!isAdmin && <span className="text-xs text-gray-500">User</span>}
                                                </td>
                                                <td className="py-2.5 pr-3 text-xs text-gray-400 capitalize">{u.tier || "free"}</td>
                                                <td className="py-2.5 pr-3">
                                                    {hasAccess ? (
                                                        <span className="flex items-center gap-1 text-xs font-semibold text-cyan-400">
                                                            <FiZap className="h-3.5 w-3.5" /> Granted
                                                        </span>
                                                    ) : (
                                                        <span className="text-xs text-gray-500">Not granted</span>
                                                    )}
                                                </td>
                                                <td className="py-2.5 pr-0 text-right">
                                                    <button
                                                        onClick={() => handleToggle(u)}
                                                        disabled={busyId === u.id}
                                                        className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                                                            u.day_trader_access
                                                                ? "bg-rose-500/10 text-rose-400 hover:bg-rose-500/20"
                                                                : "bg-cyan-500/10 text-cyan-400 hover:bg-cyan-500/20"
                                                        }`}
                                                    >
                                                        {u.day_trader_access ? <FiX className="h-3.5 w-3.5" /> : <FiCheck className="h-3.5 w-3.5" />}
                                                        {busyId === u.id ? "…" : u.day_trader_access ? "Revoke" : "Grant"}
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </Card>
            </div>
        </div>
    );
}
