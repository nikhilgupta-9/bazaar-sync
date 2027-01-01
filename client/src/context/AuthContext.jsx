import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import * as authApi from "../services/authApi";

const AuthContext = createContext(null);
const TOKEN_KEY = "bazaar_sync_token";

function getStoredToken() {
    try {
        return typeof window !== "undefined" && window.localStorage ? localStorage.getItem(TOKEN_KEY) : null;
    } catch {
        return null;
    }
}

function setStoredToken(val) {
    try {
        if (typeof window !== "undefined" && window.localStorage) {
            if (val) localStorage.setItem(TOKEN_KEY, val);
            else localStorage.removeItem(TOKEN_KEY);
        }
    } catch {
        /* ignore */
    }
}

export function AuthProvider({ children }) {
    const [token, setToken] = useState(getStoredToken);
    const [user, setUser] = useState(null);
    const [instituteAccess, setInstituteAccess] = useState(false);
    const [loading, setLoading] = useState(true);
    const [sessionRevokedError, setSessionRevokedError] = useState(null);

    useEffect(() => {
        if (!token) { setLoading(false); return; }
        authApi.fetchMe(token)
            .then((r) => { 
                setUser(r.user); 
                setInstituteAccess(!!r.instituteAccess); 
                setSessionRevokedError(null);
            })
            .catch((err) => { 
                if (err.code === "SESSION_REVOKED" || (err.message && err.message.includes("SESSION_REVOKED"))) {
                    setSessionRevokedError("Your account was logged in from another device. You have been logged out.");
                } else if (err.code === "ACCOUNT_DISABLED" || (err.message && err.message.includes("ACCOUNT_DISABLED"))) {
                    setSessionRevokedError("This account has been disabled. You have been logged out.");
                }
                setToken(null); 
                setStoredToken(null); 
                setUser(null);
            })
            .finally(() => setLoading(false));
    }, [token]);

    const applyAuth = useCallback((data) => {
        setStoredToken(data.token);
        setToken(data.token);
        setUser(data.user);
        setInstituteAccess(!!data.instituteAccess);
        setSessionRevokedError(null);
    }, []);

    const login = useCallback(async (email, password) => {
        const data = await authApi.login(email, password);
        applyAuth(data);
        return data;
    }, [applyAuth]);

    const loginWithGoogle = useCallback(async (credential, accessToken) => {
        const data = await authApi.googleAuth(credential, accessToken);
        applyAuth(data);
        return data;
    }, [applyAuth]);

    const register = useCallback(async (name, email, password, phone) => {
        const data = await authApi.register(name, email, password, phone);
        applyAuth(data);
        return data;
    }, [applyAuth]);

    const logout = useCallback(async () => {
        if (token) {
            authApi.logoutApi(token).catch(() => {});
        }
        setStoredToken(null);
        setToken(null);
        setUser(null);
    }, [token]);

    // Re-fetches /me so `user`/`isPro` reflect a just-completed purchase
    // (e.g. Pro subscription) without forcing a re-login.
    const refreshUser = useCallback(async () => {
        if (!token) return;
        try {
            const r = await authApi.fetchMe(token);
            setUser(r.user);
            setInstituteAccess(!!r.instituteAccess);
        } catch (err) {
            if (err.code === "SESSION_REVOKED" || (err.message && err.message.includes("SESSION_REVOKED"))) {
                setSessionRevokedError("Your account was logged in from another device. You have been logged out.");
                setToken(null);
                setStoredToken(null);
                setUser(null);
            } else if (err.code === "ACCOUNT_DISABLED" || (err.message && err.message.includes("ACCOUNT_DISABLED"))) {
                // Mirrors the SESSION_REVOKED case — an admin disabling this
                // account mid-session should log it out here too, not just
                // silently fail the next request (2026-11-10).
                setSessionRevokedError("This account has been disabled. You have been logged out.");
                setToken(null);
                setStoredToken(null);
                setUser(null);
            }
        }
    }, [token]);

    // Periodic re-sync (2026-11-10) — `refreshUser` used to only fire on
    // specific triggers (e.g. right after a purchase), so a permission an
    // admin changes elsewhere (Pro tier, Day Trader access, account
    // disable) wouldn't show up in an already-open tab until the next
    // manual refresh/re-login. The server already re-checks all of this
    // live on every API call either way (requireAuth/requirePro/
    // requireDayTraderAccess all read straight from the DB, never trust the
    // JWT) — this just keeps what's rendered (e.g. the Day Trader Desk
    // button) in sync with that reality, instead of the UI quietly lying
    // until something else forces a reload.
    useEffect(() => {
        if (!token) return undefined;
        const id = setInterval(refreshUser, 60000);
        // Also re-sync whenever the tab regains focus — catches the common
        // case (admin changes a permission in another tab/window, user
        // switches back) well before the 60s poll would.
        const onFocus = () => refreshUser();
        window.addEventListener("focus", onFocus);
        return () => {
            clearInterval(id);
            window.removeEventListener("focus", onFocus);
        };
    }, [token, refreshUser]);

    // instituteAccess or admin role grants Pro-equivalent access
    const isPro = user?.role === "admin" || (user?.tier === "pro" && (!user.pro_expires_at || new Date(user.pro_expires_at) > new Date())) || instituteAccess;

    // Day Trader AI Desk — admin-granted per-user permission (server/middleware/
    // requireDayTraderAccess.js enforces the same rule on every API call this
    // feature makes; this just drives whether the button is even shown).
    // No automatic bypass for role==="admin" (removed 2026-11-10) — an admin
    // must have the flag explicitly granted too, same as any other user, so
    // it can actually be revoked from an admin account when asked.
    const canUseDayTrader = !!user?.day_trader_access;

    return (
        <AuthContext.Provider value={{
            token,
            user,
            loading,
            isPro,
            canUseDayTrader,
            instituteAccess,
            sessionRevokedError,
            setSessionRevokedError,
            login, 
            loginWithGoogle,
            register, 
            logout, 
            refreshUser 
        }}>
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth() {
    const ctx = useContext(AuthContext);
    if (!ctx) throw new Error("useAuth must be used within AuthProvider");
    return ctx;
}
