const jwt = require("jsonwebtoken");
const { pool } = require("../config/db");

/**
 * Verifies the Authorization: Bearer <token> header, checks JWT signature,
 * and re-checks live account status/tier/role in DB.
 * Unlimited simultaneous multi-device logins are allowed; logging out or
 * logging in on another device never revokes existing valid sessions.
 */
async function requireAuth(req, res, next) {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: "missing or invalid Authorization header" });

    try {
        const secret = process.env.JWT_SECRET || "bazaar_sync_jwt_secret_dev_key_2026";
        const decoded = jwt.verify(token, secret);

        // Always re-check live account status, tier, role, and access flags from DB
        const [[user]] = await pool.query(
            "SELECT id, email, tier, role, day_trader_access, is_active FROM users WHERE id = ?",
            [decoded.sub]
        );

        if (!user) {
            return res.status(401).json({ error: "USER_NOT_FOUND", message: "User account not found." });
        }

        if (!user.is_active) {
            return res.status(403).json({
                error: "ACCOUNT_DISABLED",
                message: "This account has been disabled. Contact support if you believe this is a mistake.",
            });
        }

        req.user = {
            ...decoded,
            tier: user.tier,
            role: user.role,
            day_trader_access: !!user.day_trader_access,
        };

        next();
    } catch (err) {
        return res.status(401).json({ error: "invalid or expired token" });
    }
}

module.exports = { requireAuth };
