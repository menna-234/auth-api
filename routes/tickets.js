// POST /api/tickets/send-qr  { bookingId }  (token required)
// Emails the booking's QR ticket to the logged-in user's own email.
// (The ticket is also emailed automatically right after a booking is created.)
const express = require("express");
const { poolPromise, sql } = require("../db");
const authenticateToken = require("../middleware/authmiddleware");
const rateLimit = require("../middleware/rateLimit");
const { BOOKING_SELECT, formatBooking } = require("../utils/bookings");
const { sendTicketEmail } = require("../utils/emails");

const router = express.Router();

// 5 emails per 10 minutes per account
const limiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 5,
    key: req => "user:" + req.user.id,
    message: "Too many emails, please try again later"
});

// Loads the booking (must belong to the user) and emails its ticket
async function emailTicket(req, bookingId, userId) {
    const pool = await poolPromise;
    const result = await pool.request()
        .input("Id", sql.Int, bookingId)
        .input("UserId", sql.Int, userId)
        .query(`${BOOKING_SELECT} WHERE b.Id = @Id AND b.UserId = @UserId;
                SELECT Name, Email FROM Users WHERE Id = @UserId;`);
    const row = result.recordsets[0][0];
    const user = result.recordsets[1][0];
    if (!row || !user) return null;

    const booking = formatBooking(req, row);
    if (booking.status === "cancelled") return { booking, email: user.Email, cancelled: true };
    // "Contact Details" from the booking win over the account
    const to = booking.contact?.email || user.Email;
    await sendTicketEmail(to, booking.contact?.name || user.Name, booking);
    return { booking, email: to };
}

router.post("/send-qr", authenticateToken, limiter, async (req, res) => {
    try {
        const bookingId = Number(req.body.bookingId);
        if (!Number.isInteger(bookingId) || bookingId <= 0) {
            return res.status(400).json({ message: "bookingId is required", field: "bookingId" });
        }

        let sent;
        try {
            sent = await emailTicket(req, bookingId, req.user.id);
        } catch (mailError) {
            console.error("Ticket email error:", mailError.message);
            return res.status(502).json({ message: "Could not send the email, please try again" });
        }
        if (!sent) return res.status(404).json({ message: "Booking not found" });
        if (sent.cancelled) return res.status(400).json({ message: "This booking is cancelled" });

        res.json({ message: "QR sent", email: sent.email });
    } catch (error) {
        console.error("Send QR error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

module.exports = router;
module.exports.emailTicket = emailTicket;
