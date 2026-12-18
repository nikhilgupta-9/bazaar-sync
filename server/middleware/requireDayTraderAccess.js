/**
 * Middleware: requireDayTraderAccess
 * Ensures that the authenticated user has been explicitly granted
 * day_trader_access by an administrator.
 *
 * Used to auto-grant this for any role='admin' account regardless of the
 * flag — removed 2026-11-10 because an admin specifically asked to revoke
 * Day Trader access from another admin and had no way to, since the role
 * bypass overrode the flag unconditionally. All 3 real admin accounts in
 * the dev DB already had day_trader_access=1 explicitly set at the time
 * this changed, so removing the bypass didn't silently take access away
 * from anyone — but a BRAND NEW admin account now needs this granted
 * explicitly too, same as any other user.
 */
function requireDayTraderAccess(req, res, next) {
    if (!req.user) {
        return res.status(401).json({ error: "UNAUTHORIZED", message: "Authentication required" });
    }

    if (req.user.day_trader_access) {
        return next();
    }

    return res.status(403).json({
        error: "ACCESS_DENIED",
        code: "DAY_TRADER_PERMISSION_REQUIRED",
        message: "Day Trader AI Desk is a restricted proprietary tool. Admin permission is required to access these features.",
    });
}

module.exports = { requireDayTraderAccess };
