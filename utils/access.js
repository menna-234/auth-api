// Dashboard access rules (owner / moderator / user)
const ROLES = ["owner", "moderator", "user"];

// "visitor" (what the apps call a normal account) = "user". Empty -> "user".
function normalizeRole(role) {
    const r = String(role ?? "").trim().toLowerCase();
    return r === "" || r === "visitor" || r === "customer" ? "user" : r;
}

// Dashboard pages a moderator can be given access to (stored lowercase, exactly like this)
const PERMISSIONS = ["dashboard", "museums", "artifacts", "robots", "bookings", "setting"];

// Users.Permissions is stored as a JSON array string
function parsePermissions(value) {
    if (!value) return [];
    try {
        const list = JSON.parse(value);
        return Array.isArray(list) ? list.filter(p => PERMISSIONS.includes(p)) : [];
    } catch {
        return [];
    }
}

// Keeps only known pages, removes duplicates
function sanitizePermissions(list) {
    return Array.isArray(list) ? [...new Set(list.filter(p => PERMISSIONS.includes(p)))] : [];
}

// What the frontend gets: owner sees every page, normal users none
function effectivePermissions(role, stored) {
    role = normalizeRole(role);
    if (role === "owner") return [...PERMISSIONS];
    if (role === "moderator") return parsePermissions(stored);
    return [];
}

module.exports = { ROLES, normalizeRole, PERMISSIONS, parsePermissions, sanitizePermissions, effectivePermissions };
