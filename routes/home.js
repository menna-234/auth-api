const express = require("express");
const { poolPromise, sql } = require("../db");
const optionalAuth = require("../middleware/optionalAuth");
const { loadMuseums, formatMuseumCard } = require("./museums");
const { BOOKING_SELECT, formatBooking } = require("../utils/bookings");
const { todayString } = require("../utils/dates");
const { publicUrl } = require("../utils/urls");

const router = express.Router();

// GET /api/home
// Everything the Home screen needs in one request.
// Works for guests; with a valid token it also returns the user, their next booking
// and unread notifications count.
router.get("/", optionalAuth, async (req, res) => {
    try {
        const pool = await poolPromise;

        let user = null;
        let upcomingBooking = null;
        let upcomingBookingsCount = 0;
        let unreadNotifications = 0;

        if (req.user) {
            const userResult = await pool.request()
                .input("Id", sql.Int, req.user.id)
                .query("SELECT Id, Name, Email, AvatarUrl, Role FROM Users WHERE Id = @Id");

            const u = userResult.recordset[0];
            if (u) {
                user = {
                    id: u.Id,
                    name: u.Name,
                    email: u.Email,
                    avatarUrl: publicUrl(req, u.AvatarUrl),
                    role: u.Role
                };

                const bookings = await pool.request()
                    .input("UserId", sql.Int, u.Id)
                    .input("Today", sql.Date, todayString())
                    .query(`
                        ${BOOKING_SELECT}
                        WHERE b.UserId = @UserId
                          AND b.BookingStatus IN ('pending', 'confirmed')
                          AND b.VisitDate >= @Today
                        ORDER BY b.VisitDate ASC, s.StartTime ASC
                    `);

                upcomingBookingsCount = bookings.recordset.length;
                if (upcomingBookingsCount > 0) {
                    upcomingBooking = formatBooking(req, bookings.recordset[0]);
                }

                const unread = await pool.request()
                    .input("UserId", sql.Int, u.Id)
                    .query("SELECT COUNT(*) AS n FROM Notifications WHERE UserId = @UserId AND IsRead = 0");
                unreadNotifications = unread.recordset[0].n;
            }
        }

        const all = await loadMuseums();
        const museums = all.filter(m => m.Type === "museum");
        const landmarks = all.filter(m => m.Type === "landmark");

        const cityCounts = {};
        for (const m of museums) {
            if (m.City) cityCounts[m.City] = (cityCounts[m.City] || 0) + 1;
        }

        res.json({
            isLoggedIn: Boolean(user),
            user,
            upcomingBooking,
            upcomingBookingsCount,
            unreadNotifications,
            featured: museums.filter(m => m.IsFeatured).map(m => formatMuseumCard(req, m)),
            cities: Object.entries(cityCounts).map(([name, count]) => ({ name, count })),
            categories: [...new Set(museums.map(m => m.Category).filter(Boolean))],
            museums: museums.map(m => formatMuseumCard(req, m)),
            featuredLandmarks: landmarks.filter(m => m.IsFeatured).map(m => formatMuseumCard(req, m)),
            landmarks: landmarks.map(m => formatMuseumCard(req, m))
        });
    } catch (error) {
        console.error("Home error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

module.exports = router;
