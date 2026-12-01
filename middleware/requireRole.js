// Use after authenticateToken.
//   requireRole("owner")              -> only these roles
//   requirePermission("museums")      -> owner, or a moderator who was given that dashboard page
function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.user || !roles.includes(req.user.role)) {
            return res.status(403).json({ message: "You do not have permission to do this" });
        }
        next();
    };
}

function requirePermission(page) {
    return (req, res, next) => {
        const user = req.user;
        const allowed = user && (user.role === "owner" ||
            (user.role === "moderator" && (user.permissions || []).includes(page)));
        if (!allowed) {
            return res.status(403).json({ message: "You do not have permission to do this" });
        }
        next();
    };
}

module.exports = requireRole;
module.exports.requireRole = requireRole;
module.exports.requirePermission = requirePermission;
