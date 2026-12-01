const express = require("express");
const { poolPromise, sql } = require("../db");
const authenticateToken = require("../middleware/authmiddleware");

const router = express.Router();
router.use(authenticateToken);

// GET /api/notifications  -> the user's notifications (newest first)
router.get("/", async (req, res) => {
    try {
        const pool = await poolPromise;
        const result = await pool.request()
            .input("UserId", sql.Int, req.user.id)
            .query(`
                SELECT TOP 100 Id, Title, Body, IsRead, CreatedAt
                FROM Notifications
                WHERE UserId = @UserId
                ORDER BY CreatedAt DESC, Id DESC
            `);

        const notifications = result.recordset.map(n => ({
            id: n.Id,
            title: n.Title,
            body: n.Body,
            isRead: Boolean(n.IsRead),
            createdAt: n.CreatedAt
        }));

        res.json({
            count: notifications.length,
            unreadCount: notifications.filter(n => !n.isRead).length,
            notifications
        });
    } catch (error) {
        console.error("List notifications error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// PATCH /api/notifications/read-all
router.patch("/read-all", async (req, res) => {
    try {
        const pool = await poolPromise;
        await pool.request()
            .input("UserId", sql.Int, req.user.id)
            .query("UPDATE Notifications SET IsRead = 1 WHERE UserId = @UserId AND IsRead = 0");
        res.json({ message: "All notifications marked as read" });
    } catch (error) {
        console.error("Read all notifications error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// PATCH /api/notifications/:id/read
router.patch("/:id/read", async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) {
            return res.status(400).json({ message: "Invalid notification id" });
        }

        const pool = await poolPromise;
        const result = await pool.request()
            .input("Id", sql.Int, id)
            .input("UserId", sql.Int, req.user.id)
            .query("UPDATE Notifications SET IsRead = 1 WHERE Id = @Id AND UserId = @UserId");

        if (result.rowsAffected[0] === 0) {
            return res.status(404).json({ message: "Notification not found" });
        }
        res.json({ message: "Notification marked as read" });
    } catch (error) {
        console.error("Read notification error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

module.exports = router;
