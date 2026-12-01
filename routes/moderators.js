// Dashboard moderators — owner only
//   GET    /api/moderators
//   POST   /api/moderators        { name, email, password, permissions[] }
//          (email of an existing normal user -> that account becomes a moderator, 200 + promoted: true)
//   PATCH  /api/moderators/:id    { name?, email?, password?, active?, permissions[]? }
//   DELETE /api/moderators/:id
const express = require("express");
const bcrypt = require("bcryptjs");
const { poolPromise, sql } = require("../db");
const authenticateToken = require("../middleware/authmiddleware");
const { requireRole } = require("../middleware/requireRole");
const { PERMISSIONS, parsePermissions, sanitizePermissions } = require("../utils/access");

const router = express.Router();
router.use(authenticateToken, requireRole("owner"));

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FIELDS = "Id, Name, Email, Role, Active, Permissions, CreatedAt, LastLogin";

function formatModerator(row) {
    return {
        id: row.Id,
        name: row.Name,
        email: row.Email,
        role: row.Role,
        active: Boolean(row.Active),
        permissions: parsePermissions(row.Permissions),
        createdAt: row.CreatedAt,
        lastLogin: row.LastLogin
    };
}

function parseId(value) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

// Rejects unknown page names instead of silently dropping them
function checkPermissions(list) {
    if (!Array.isArray(list)) return "permissions must be an array";
    const unknown = list.filter(p => !PERMISSIONS.includes(p));
    return unknown.length ? `Unknown permission(s): ${unknown.join(", ")}. Allowed: ${PERMISSIONS.join(", ")}` : null;
}

async function emailTaken(pool, email, exceptId = 0) {
    const r = await pool.request()
        .input("Email", sql.NVarChar(255), email)
        .input("Id", sql.Int, exceptId)
        .query("SELECT 1 AS x FROM Users WHERE Email = @Email AND Id <> @Id");
    return r.recordset.length > 0;
}

// GET /api/moderators
router.get("/", async (req, res) => {
    try {
        const pool = await poolPromise;
        const result = await pool.request()
            .query(`SELECT ${FIELDS} FROM Users WHERE Role = 'moderator' ORDER BY CreatedAt DESC, Id DESC`);
        res.json(result.recordset.map(formatModerator));
    } catch (error) {
        console.error("List moderators error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// POST /api/moderators
router.post("/", async (req, res) => {
    try {
        const name = String(req.body.name || "").trim();
        const email = String(req.body.email || "").trim().toLowerCase();
        const password = String(req.body.password || "");

        if (!EMAIL_RE.test(email)) {
            return res.status(400).json({ message: "Invalid email", field: "email" });
        }

        let permissions = ["dashboard"];
        if (req.body.permissions !== undefined) {
            const problem = checkPermissions(req.body.permissions);
            if (problem) return res.status(400).json({ message: problem, field: "permissions" });
            permissions = sanitizePermissions(req.body.permissions);
        }

        const pool = await poolPromise;
        const existing = await pool.request()
            .input("Email", sql.NVarChar(255), email)
            .query("SELECT Id, Role FROM Users WHERE Email = @Email");
        const account = existing.recordset[0];

        if (account && !["user", "visitor"].includes(String(account.Role).toLowerCase())) {
            return res.status(409).json({ message: "This email already has access", field: "email" });
        }

        // Existing app/web account -> turn it into a moderator.
        // Their own password and name stay the same (name/password in the body are ignored).
        if (account) {
            const promoted = await pool.request()
                .input("Id", sql.Int, account.Id)
                .input("Permissions", sql.NVarChar(400), JSON.stringify(permissions))
                .query(`UPDATE Users SET Role = 'moderator', Active = 1, Permissions = @Permissions, PromotedFromUser = 1
                        WHERE Id = @Id AND Role IN ('user', 'visitor');
                        SELECT ${FIELDS} FROM Users WHERE Id = @Id;`);
            return res.status(200).json({
                moderator: formatModerator(promoted.recordset[0]),
                promoted: true,
                message: "Existing account is now a moderator (they log in with their own password)"
            });
        }

        // New account
        if (!name || !password) {
            return res.status(400).json({ message: "Name, email, and password are required" });
        }
        if (password.length < 8) {
            return res.status(400).json({ message: "Password must be at least 8 characters", field: "password" });
        }

        const result = await pool.request()
            .input("Name", sql.NVarChar(100), name)
            .input("Email", sql.NVarChar(255), email)
            .input("PasswordHash", sql.NVarChar(255), await bcrypt.hash(password, 10))
            .input("Permissions", sql.NVarChar(400), JSON.stringify(permissions))
            .query(`INSERT INTO Users (Name, Email, PasswordHash, Role, Active, Permissions)
                    OUTPUT INSERTED.Id, INSERTED.Name, INSERTED.Email, INSERTED.Role, INSERTED.Active,
                           INSERTED.Permissions, INSERTED.CreatedAt, INSERTED.LastLogin
                    VALUES (@Name, @Email, @PasswordHash, 'moderator', 1, @Permissions)`);

        res.status(201).json({ moderator: formatModerator(result.recordset[0]) });
    } catch (error) {
        console.error("Create moderator error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// PATCH /api/moderators/:id  (only sent fields change; empty password keeps the old one)
router.patch("/:id", async (req, res) => {
    try {
        const id = parseId(req.params.id);
        if (!id) return res.status(404).json({ message: "Moderator not found" });

        const pool = await poolPromise;
        const request = pool.request().input("Id", sql.Int, id);
        const sets = [];

        if (req.body.name !== undefined) {
            const name = String(req.body.name).trim();
            if (!name) return res.status(400).json({ message: "Name cannot be empty", field: "name" });
            request.input("Name", sql.NVarChar(100), name);
            sets.push("Name = @Name");
        }
        if (req.body.email !== undefined) {
            const email = String(req.body.email).trim().toLowerCase();
            if (!EMAIL_RE.test(email)) return res.status(400).json({ message: "Invalid email", field: "email" });
            if (await emailTaken(pool, email, id)) {
                return res.status(409).json({ message: "This email already has access", field: "email" });
            }
            request.input("Email", sql.NVarChar(255), email);
            sets.push("Email = @Email");
        }
        if (req.body.password) {
            const password = String(req.body.password);
            if (password.length < 8) {
                return res.status(400).json({ message: "Password must be at least 8 characters", field: "password" });
            }
            request.input("PasswordHash", sql.NVarChar(255), await bcrypt.hash(password, 10));
            sets.push("PasswordHash = @PasswordHash");
        }
        if (req.body.active !== undefined) {
            if (typeof req.body.active !== "boolean") {
                return res.status(400).json({ message: "active must be true or false", field: "active" });
            }
            request.input("Active", sql.Bit, req.body.active);
            sets.push("Active = @Active");
        }
        if (req.body.permissions !== undefined) {
            const problem = checkPermissions(req.body.permissions);
            if (problem) return res.status(400).json({ message: problem, field: "permissions" });
            request.input("Permissions", sql.NVarChar(400), JSON.stringify(sanitizePermissions(req.body.permissions)));
            sets.push("Permissions = @Permissions");
        }

        const result = await request.query(`
            ${sets.length ? `UPDATE Users SET ${sets.join(", ")} WHERE Id = @Id AND Role = 'moderator';` : ""}
            SELECT ${FIELDS} FROM Users WHERE Id = @Id AND Role = 'moderator';`);

        const row = result.recordsets[result.recordsets.length - 1][0];
        if (!row) return res.status(404).json({ message: "Moderator not found" });
        res.json({ moderator: formatModerator(row) });
    } catch (error) {
        console.error("Update moderator error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// DELETE /api/moderators/:id
router.delete("/:id", async (req, res) => {
    try {
        const id = parseId(req.params.id);
        if (!id) return res.status(404).json({ message: "Moderator not found" });

        const pool = await poolPromise;
        const found = await pool.request().input("Id", sql.Int, id)
            .query("SELECT Id, PromotedFromUser FROM Users WHERE Id = @Id AND Role = 'moderator'");
        if (!found.recordset.length) return res.status(404).json({ message: "Moderator not found" });

        // Was a normal user before: only take the dashboard access back, keep their account
        if (found.recordset[0].PromotedFromUser) {
            await pool.request().input("Id", sql.Int, id).query(`
                UPDATE Users SET Role = 'user', Permissions = NULL, Active = 1, PromotedFromUser = 0
                WHERE Id = @Id AND Role = 'moderator';`);
            return res.json({ ok: true, demotedToUser: true });
        }

        try {
            await pool.request().input("Id", sql.Int, id).query(`
                BEGIN TRANSACTION;
                DELETE FROM Notifications  WHERE UserId = @Id;
                DELETE FROM OtpCodes       WHERE UserId = @Id;
                DELETE FROM PasswordResets WHERE UserId = @Id;
                DELETE FROM Users WHERE Id = @Id AND Role = 'moderator';
                COMMIT;`);
        } catch (fkError) {
            // The account has other data (e.g. bookings): keep it as a normal user, remove dashboard access
            await pool.request().input("Id", sql.Int, id).query(`
                IF @@TRANCOUNT > 0 ROLLBACK;
                UPDATE Users SET Role = 'user', Permissions = NULL WHERE Id = @Id AND Role = 'moderator';`);
        }

        res.json({ ok: true });
    } catch (error) {
        console.error("Delete moderator error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

module.exports = router;
