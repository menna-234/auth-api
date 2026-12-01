const jwt = require("jsonwebtoken");
const { poolPromise, sql } = require("../db");
const { effectivePermissions, normalizeRole } = require("../utils/access");

// Checks the token, then re-reads the account from the database on every request,
// so when the owner disables or removes a moderator their access stops immediately.
async function authenticateToken(req, res, next) {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(" ")[1];

    if (!token) {
        return res.status(401).json({ message: "Access token required" });
    }

    let decoded;
    try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (error) {
        return res.status(403).json({ message: "Invalid or expired token" });
    }

    try {
        const pool = await poolPromise;
        const result = await pool.request()
            .input("Id", sql.Int, decoded.id)
            .query("SELECT Id, Email, Role, Active, Permissions, MuseumId FROM Users WHERE Id = @Id");

        const user = result.recordset[0];
        if (!user) {
            return res.status(401).json({ message: "Account no longer exists" });
        }
        if (!user.Active) {
            return res.status(401).json({ message: "This account has been disabled" });
        }

        req.user = {
            id: user.Id,
            email: user.Email,
            role: normalizeRole(user.Role),
            museumId: user.MuseumId,
            permissions: effectivePermissions(user.Role, user.Permissions)
        };
        next();
    } catch (error) {
        console.error("Auth check error:", error.message);
        return res.status(500).json({ message: "Internal server error" });
    }
}

module.exports = authenticateToken;
