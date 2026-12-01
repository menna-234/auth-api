// Forgot password with a 4-digit email code (sent through Brevo):
//   POST /api/auth/send-otp        { email }
//   POST /api/auth/verify-otp      { email, code }            -> { verified, resetToken }
//   POST /api/auth/reset-password  { email, resetToken, password, confirmPassword }
const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { poolPromise, sql } = require("../db");
const rateLimit = require("../middleware/rateLimit");
const { sendOtpEmail } = require("../utils/emails");

const router = express.Router();

const TTL_MIN = Number(process.env.OTP_TTL_MINUTES) || 5;
const MAX_ATTEMPTS = Number(process.env.OTP_MAX_ATTEMPTS) || 3;
const RESEND_SECONDS = 30;
const RESET_TOKEN_MINUTES = 10;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Same rule as the web form: 8-16 chars, a capital letter and a symbol
const PASSWORD_RE = /^(?=.*[A-Z])(?=.*[^A-Za-z0-9]).{8,16}$/;

const normEmail = value => String(value || "").trim().toLowerCase();

// The code is stored as an HMAC (keyed hash), never as plain text
const hashCode = (email, code) =>
    crypto.createHmac("sha256", process.env.OTP_SECRET || process.env.JWT_SECRET)
        .update(`${email}:${code}`)
        .digest("hex");

const sha256 = value => crypto.createHash("sha256").update(String(value)).digest("hex");

function safeEqual(a, b) {
    const x = Buffer.from(a), y = Buffer.from(b);
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// 5 code requests per 10 minutes per IP, and 10 verify attempts per 10 minutes per IP
const sendLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 5 });
const verifyLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 10 });

router.post("/send-otp", sendLimiter, async (req, res) => {
    try {
        const email = normEmail(req.body.email);
        if (!EMAIL_RE.test(email)) {
            return res.status(400).json({ message: "Invalid email", field: "email" });
        }

        const pool = await poolPromise;
        const users = await pool.request()
            .input("Email", sql.NVarChar(255), email)
            .query("SELECT Id, PasswordHash, AuthProvider, Active FROM Users WHERE Email = @Email");
        const user = users.recordset[0];

        if (!user) {
            return res.status(404).json({ message: "No account found with this email", field: "email" });
        }
        if (!user.PasswordHash || user.AuthProvider === "google") {
            return res.status(400).json({ message: "This account uses Google. Please use “Login with Google”", field: "email" });
        }
        if (!user.Active) {
            return res.status(403).json({ message: "This account has been disabled" });
        }

        const recent = await pool.request()
            .input("UserId", sql.Int, user.Id)
            .input("Seconds", sql.Int, RESEND_SECONDS)
            .query(`SELECT TOP 1 DATEDIFF(SECOND, CreatedAt, SYSUTCDATETIME()) AS Age
                    FROM OtpCodes WHERE UserId = @UserId
                      AND CreatedAt > DATEADD(SECOND, -@Seconds, SYSUTCDATETIME())
                    ORDER BY Id DESC`);
        if (recent.recordset.length) {
            const wait = Math.max(1, RESEND_SECONDS - recent.recordset[0].Age);
            return res.status(429).json({ message: "Please wait before requesting another code", retryAfter: wait });
        }

        // 4 digits from a secure random source
        const code = String(crypto.randomInt(0, 10000)).padStart(4, "0");

        await pool.request()
            .input("UserId", sql.Int, user.Id)
            .input("CodeHash", sql.NVarChar(255), hashCode(email, code))
            .input("Minutes", sql.Int, TTL_MIN)
            .query(`DELETE FROM OtpCodes WHERE UserId = @UserId;
                    INSERT INTO OtpCodes (UserId, CodeHash, ExpiresAt)
                    VALUES (@UserId, @CodeHash, DATEADD(MINUTE, @Minutes, SYSUTCDATETIME()));`);

        try {
            await sendOtpEmail(email, code, TTL_MIN);
        } catch (mailError) {
            console.error("OTP email error:", mailError.message);
            await pool.request().input("UserId", sql.Int, user.Id)
                .query("DELETE FROM OtpCodes WHERE UserId = @UserId");
            return res.status(502).json({ message: "Could not send the email, please try again" });
        }

        // The code is never returned in the response
        res.json({ message: "OTP sent", expiresInMinutes: TTL_MIN, resendAfterSeconds: RESEND_SECONDS });
    } catch (error) {
        console.error("Send OTP error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

router.post("/verify-otp", verifyLimiter, async (req, res) => {
    try {
        const email = normEmail(req.body.email);
        const code = String(req.body.code ?? "").trim();
        if (!/^\d{4}$/.test(code)) {
            return res.status(400).json({ message: "Code must be 4 digits", field: "code" });
        }

        const pool = await poolPromise;
        const result = await pool.request()
            .input("Email", sql.NVarChar(255), email)
            .query(`SELECT TOP 1 o.Id, o.UserId, o.CodeHash, o.Attempts
                    FROM OtpCodes o JOIN Users u ON u.Id = o.UserId
                    WHERE u.Email = @Email AND o.Used = 0 AND o.ExpiresAt > SYSUTCDATETIME()
                    ORDER BY o.Id DESC`);
        const row = result.recordset[0];
        if (!row) {
            return res.status(400).json({ message: "Code expired or not found", field: "code" });
        }

        if (row.Attempts >= MAX_ATTEMPTS) {
            await pool.request().input("Id", sql.Int, row.Id).query("DELETE FROM OtpCodes WHERE Id = @Id");
            return res.status(429).json({ message: "Too many attempts, request a new code" });
        }

        // Count the attempt before comparing
        await pool.request().input("Id", sql.Int, row.Id)
            .query("UPDATE OtpCodes SET Attempts = Attempts + 1 WHERE Id = @Id");

        if (!safeEqual(hashCode(email, code), row.CodeHash)) {
            const left = MAX_ATTEMPTS - row.Attempts - 1;
            if (left <= 0) {
                await pool.request().input("Id", sql.Int, row.Id).query("DELETE FROM OtpCodes WHERE Id = @Id");
                return res.status(429).json({ message: "Too many attempts, request a new code" });
            }
            return res.status(400).json({ message: "Wrong code", field: "code", attemptsLeft: left });
        }

        // Correct: the code is used once, then a one-time reset token (10 minutes) is issued
        const resetToken = crypto.randomBytes(32).toString("hex");
        await pool.request()
            .input("Id", sql.Int, row.Id)
            .input("UserId", sql.Int, row.UserId)
            .input("TokenHash", sql.Char(64), sha256(resetToken))
            .input("Minutes", sql.Int, RESET_TOKEN_MINUTES)
            .query(`DELETE FROM OtpCodes WHERE Id = @Id;
                    DELETE FROM PasswordResets WHERE UserId = @UserId;
                    INSERT INTO PasswordResets (UserId, TokenHash, ExpiresAt)
                    VALUES (@UserId, @TokenHash, DATEADD(MINUTE, @Minutes, SYSUTCDATETIME()));`);

        res.json({ verified: true, resetToken, expiresInMinutes: RESET_TOKEN_MINUTES });
    } catch (error) {
        console.error("Verify OTP error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

router.post("/reset-password", verifyLimiter, async (req, res) => {
    try {
        const email = normEmail(req.body.email);
        const b = req.body || {};
        const resetToken = b.resetToken ?? b.token;
        const password = b.password ?? b.newPassword;
        const confirmPassword = b.confirmPassword ?? b.confirmNewPassword ?? b.passwordConfirmation;
        if (!resetToken || !password) {
            return res.status(400).json({ message: "email, resetToken and password are required" });
        }
        // "Confirm password" box (optional to send; if sent it must match)
        if (confirmPassword !== undefined && String(confirmPassword) !== String(password)) {
            return res.status(400).json({ message: "Passwords do not match", field: "confirmPassword" });
        }
        if (!PASSWORD_RE.test(String(password))) {
            return res.status(400).json({
                message: "Password must include a capital letter, be 8–16 characters, and include a symbol",
                field: "password"
            });
        }

        const pool = await poolPromise;
        const found = await pool.request()
            .input("Email", sql.NVarChar(255), email)
            .input("TokenHash", sql.Char(64), sha256(resetToken))
            .query(`SELECT p.Id, p.UserId FROM PasswordResets p JOIN Users u ON u.Id = p.UserId
                    WHERE u.Email = @Email AND p.TokenHash = @TokenHash AND p.ExpiresAt > SYSUTCDATETIME()`);
        const row = found.recordset[0];
        if (!row) {
            return res.status(400).json({ message: "Session expired. Please start again" });
        }

        const passwordHash = await bcrypt.hash(String(password), 10);
        await pool.request()
            .input("UserId", sql.Int, row.UserId)
            .input("PasswordHash", sql.NVarChar(255), passwordHash)
            .query(`UPDATE Users SET PasswordHash = @PasswordHash WHERE Id = @UserId;
                    DELETE FROM PasswordResets WHERE UserId = @UserId;
                    DELETE FROM OtpCodes WHERE UserId = @UserId;`);

        res.json({ message: "Password updated" });
    } catch (error) {
        console.error("Reset password error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

module.exports = router;
