
const express = require("express");
const bcrypt = require("bcryptjs");
const { poolPromise, sql } = require("../db");
const jwt = require("jsonwebtoken");
const { effectivePermissions, normalizeRole } = require("../utils/access");
const router = express.Router();

// Register API
router.post("/register", async (req, res) => {
    try {
        const name = String(req.body.name || "").trim();
        const email = String(req.body.email || "").trim().toLowerCase();
        const password = String(req.body.password || "");
        // Apps may send role "visitor" (or "user"): both make a normal account.
        // Owner / moderator accounts are never created here, only from the dashboard.
        if (req.body.role !== undefined && req.body.role !== null && normalizeRole(req.body.role) !== "user") {
            return res.status(400).json({ message: "role must be visitor (or leave it out)", field: "role" });
        }

        if (!name || !email || !password) {
            return res.status(400).json({
                message: "Name, email, and password are required"
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                message: "Password must be at least 8 characters"
            });
        }

        const pool = await poolPromise;

        const existingUser = await pool.request()
            .input("Email", sql.NVarChar(255), email)
            .query("SELECT Id FROM Users WHERE Email = @Email");

        if (existingUser.recordset.length > 0) {
            return res.status(409).json({
                message: "Email already registered"
            });
        }

        const passwordHash = await bcrypt.hash(password, 10);

        await pool.request()
            .input("Name", sql.NVarChar(100), name)
            .input("Email", sql.NVarChar(255), email)
            .input("PasswordHash", sql.NVarChar(255), passwordHash)
            .query(`
                INSERT INTO Users (Name, Email, PasswordHash, Role)
                VALUES (@Name, @Email, @PasswordHash, 'user')
            `);

        return res.status(201).json({
            message: "User registered successfully"
        });

    } catch (error) {
        console.error("Register error:", error.message);

        return res.status(500).json({
            message: "Internal server error"
        });
    }
});

router.post("/login", async (req, res) => {
    try {
        const email = String(req.body.email || "").trim().toLowerCase();
        const password = String(req.body.password || "");

        if (!email || !password) {
            return res.status(400).json({
                message: "Email and password are required"
            });
        }

        const pool = await poolPromise;

        const result = await pool.request()
            .input("Email", sql.NVarChar(255), email)
            .query("SELECT Id, Name, Email, PasswordHash, Role, MuseumId, AvatarUrl, Active, Permissions FROM Users WHERE Email = @Email");

        if (result.recordset.length === 0) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        const user = result.recordset[0];

        const passwordMatch = Boolean(user.PasswordHash) && await bcrypt.compare(
            password,
            user.PasswordHash
        );

        if (!passwordMatch) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        if (!user.Active) {
            return res.status(403).json({
                message: "This account has been disabled"
            });
        }

        await pool.request()
            .input("Id", sql.Int, user.Id)
            .query("UPDATE Users SET LastLogin = SYSUTCDATETIME() WHERE Id = @Id");

       const token = jwt.sign(
    {
        id: user.Id,
        email: user.Email,
        role: normalizeRole(user.Role),
        museumId: user.MuseumId
    },
    process.env.JWT_SECRET,
    {
        // Token stays valid for 30 days (override with JWT_EXPIRES_IN in .env, e.g. "7d", "90d")
        expiresIn: process.env.JWT_EXPIRES_IN || "30d"
    }
);

return res.status(200).json({
    message: "Login successful",
    user: {
        id: user.Id,
        name: user.Name,
        email: user.Email,
        role: normalizeRole(user.Role), // owner | moderator | user ("user" = visitor)
        active: Boolean(user.Active),
        permissions: effectivePermissions(user.Role, user.Permissions),
        avatarUrl: user.AvatarUrl
    },
    token: token
});

    } catch (error) {
        console.error("Login error:", error.message);

        return res.status(500).json({
            message: "Internal server error"
        });
    }
});

module.exports = router;
