const jwt = require("jsonwebtoken");
const { pool } = require("../config/db");

/**
 * Verifies the Authorization: Bearer <token> header, checks JWT signature,
 * and validates that this session has not been superseded by a newer login on another device.
 */
async function requireAuth(req, res, next) {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: "missing or invalid Authorization header" });

    try {
        const secret = process.env.JWT_SECRET || "bazaar_sync_jwt_secret_dev_key_2026";
        const decoded = jwt.verify(token, secret);

        // Single-device session validation
        if (decoded.sid) {
            const [[user]] = await pool.query(
                "SELECT id, email, tier, role, day_trader_access, is_active, current_session_id FROM users WHERE id = ?",
                [decoded.sub]
            );

            if (!user) {
                return res.status(401).json({ error: "USER_NOT_FOUND", message: "User account not found." });
            }

            // Re-checked live on every request (not just at login) — same
            // "don't trust the JWT, re-check the DB" convention requirePro.js
            // uses for tier, so a disabled account is logged out immediately
            // rather than waiting for the token to expire (2026-11-10).
            if (!user.is_active) {
                return res.status(403).json({ error: "ACCOUNT_DISABLED", message: "This account has been disabled. Contact support if you believe this is a mistake." });
            }

            if (user.current_session_id && user.current_session_id !== decoded.sid) {
                return res.status(401).json({
                    error: "SESSION_REVOKED",
                    message: "You have been logged out because your account was logged in on another device.",
                });
            }

            req.user = {
                ...decoded,
                tier: user.tier,
                role: user.role,
                day_trader_access: !!user.day_trader_access,
            };
        } else {
            const [[user]] = await pool.query(
                "SELECT id, email, tier, role, day_trader_access, is_active FROM users WHERE id = ?",
                [decoded.sub]
            );
            if (user && !user.is_active) {
                return res.status(403).json({ error: "ACCOUNT_DISABLED", message: "This account has been disabled. Contact support if you believe this is a mistake." });
            }
            req.user = {
                ...decoded,
                tier: user?.tier || decoded.tier,
                role: user?.role || decoded.role,
                day_trader_access: !!user?.day_trader_access,
            };
        }

        next();
    } catch (err) {
        return res.status(401).json({ error: "invalid or expired token" });
    }
}

module.exports = { requireAuth };
