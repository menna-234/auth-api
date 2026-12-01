// Endpoints called by the robots (not by the mobile app).
// Every request must send the header:  x-robot-key: <ROBOT_API_KEY from .env>
const express = require("express");
const { poolPromise, sql } = require("../db");
const robotAuth = require("../middleware/robotAuth");
const { BOOKING_SELECT } = require("../utils/bookings");
const { todayString } = require("../utils/dates");

const router = express.Router();
router.use(robotAuth);

async function getRobot(pool, robotId) {
    const result = await pool.request()
        .input("Id", sql.Int, robotId)
        .query("SELECT Id, MuseumId, Name, Status FROM Robots WHERE Id = @Id");
    return result.recordset[0];
}

// POST /api/robot/scan
// body: { robotId, qrCode }
// The robot scans the visitor's QR -> gets the booking data and the tour starts.
// The QR can only be used once.
router.post("/scan", async (req, res) => {
    try {
        const robotId = Number(req.body?.robotId);
        // The QR may hold the plain code (ATH-...) or the ticket link (https://.../t/ATH-...)
        const rawQr = typeof req.body?.qrCode === "string" ? req.body.qrCode.trim() : "";
        const qrCode = (rawQr.match(/ATH-[0-9A-F]+/i)?.[0] || rawQr).toUpperCase();

        if (!Number.isInteger(robotId) || !qrCode) {
            return res.status(400).json({ message: "robotId and qrCode are required" });
        }

        const pool = await poolPromise;
        const robot = await getRobot(pool, robotId);
        if (!robot) {
            return res.status(404).json({ message: "Robot not found" });
        }

        const bookingResult = await pool.request()
            .input("QrCode", sql.NVarChar(64), qrCode)
            .query(`
                ${BOOKING_SELECT.replace("SELECT", "SELECT COALESCE(b.ContactName, u.Name) AS VisitorName,")}
                JOIN Users u ON u.Id = b.UserId
                WHERE b.QrCode = @QrCode
            `);

        const booking = bookingResult.recordset[0];
        if (!booking) {
            return res.status(404).json({ code: "INVALID_QR", message: "Invalid QR code" });
        }
        if (booking.MuseumId !== robot.MuseumId) {
            return res.status(403).json({ code: "WRONG_MUSEUM", message: `This booking is for ${booking.MuseumName}` });
        }
        if (booking.TourType !== "robot") {
            return res.status(400).json({ code: "NOT_ROBOT_TOUR", message: "This ticket does not include a robot tour" });
        }
        if (booking.BookingStatus === "cancelled") {
            return res.status(400).json({ code: "CANCELLED", message: "This booking was cancelled" });
        }
        // The visitor must pay at the museum first (dashboard sets paymentStatus "paid")
        if (booking.PaymentStatus !== "paid") {
            return res.status(402).json({ code: "NOT_PAID", message: "This booking is not paid yet. Please pay at the museum desk first" });
        }
        if (booking.QrStatus === "used") {
            return res.status(409).json({ code: "ALREADY_USED", message: "This QR code was already used" });
        }

        const today = todayString();
        if (booking.VisitDate < today) {
            await pool.request()
                .input("Id", sql.Int, booking.Id)
                .query("UPDATE Bookings SET QrStatus = 'expired' WHERE Id = @Id AND QrStatus = 'unused'");
            return res.status(410).json({ code: "EXPIRED", message: "This QR code has expired" });
        }
        if (booking.VisitDate > today) {
            return res.status(400).json({ code: "NOT_TODAY", message: `This booking is for ${booking.VisitDate}` });
        }

        // Mark QR as used + start the tour (only if still unused -> safe if scanned twice at once)
        const transaction = new sql.Transaction(pool);
        await transaction.begin();
        let tourId;
        try {
            const updated = await transaction.request()
                .input("Id", sql.Int, booking.Id)
                .query("UPDATE Bookings SET QrStatus = 'used' WHERE Id = @Id AND QrStatus = 'unused'");

            if (updated.rowsAffected[0] === 0) {
                await transaction.rollback();
                return res.status(409).json({ code: "ALREADY_USED", message: "This QR code was already used" });
            }

            const route = await transaction.request()
                .input("MuseumId", sql.Int, robot.MuseumId)
                .query("SELECT TOP 1 Id FROM TourRoutes WHERE MuseumId = @MuseumId ORDER BY Id");
            const routeId = route.recordset[0]?.Id ?? null;

            const tour = await transaction.request()
                .input("BookingId", sql.Int, booking.Id)
                .input("RobotId", sql.Int, robot.Id)
                .input("RouteId", sql.Int, routeId)
                .query(`
                    INSERT INTO Tours (BookingId, RobotId, RouteId, StartedAt, Status)
                    OUTPUT INSERTED.Id
                    VALUES (@BookingId, @RobotId, @RouteId, SYSUTCDATETIME(), 'in_progress')
                `);
            tourId = tour.recordset[0].Id;

            await transaction.request()
                .input("Id", sql.Int, robot.Id)
                .query("UPDATE Robots SET Status = 'busy', LastSeenAt = SYSUTCDATETIME() WHERE Id = @Id");

            await transaction.commit();
        } catch (error) {
            await transaction.rollback().catch(() => {});
            throw error;
        }

        // Route stops for the robot to follow (empty until routes are added)
        const stops = await pool.request()
            .input("TourId", sql.Int, tourId)
            .query(`
                SELECT rs.StopOrder, rs.Title, rs.Description, rs.X, rs.Y, rs.ArtifactId
                FROM Tours t
                JOIN RouteStops rs ON rs.RouteId = t.RouteId
                WHERE t.Id = @TourId
                ORDER BY rs.StopOrder
            `);

        res.json({
            message: "QR verified - tour started",
            tour: { id: tourId, status: "in_progress" },
            booking: {
                id: booking.Id,
                visitorName: booking.VisitorName,
                numPeople: booking.NumPeople,
                tourLanguage: booking.TourLanguage,
                ticketType: booking.TicketTypeName,
                visitDate: booking.VisitDate,
                startTime: booking.StartTime,
                endTime: booking.EndTime,
                museum: { id: booking.MuseumId, name: booking.MuseumName },
                assignedRobotId: booking.RobotId
            },
            route: stops.recordset.map(s => ({
                order: s.StopOrder,
                title: s.Title,
                description: s.Description,
                x: s.X,
                y: s.Y,
                artifactId: s.ArtifactId
            }))
        });
    } catch (error) {
        console.error("Robot scan error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// PATCH /api/robot/tours/:id/end   body: { robotId }
// The robot finished the tour -> booking completed, robot available again.
router.patch("/tours/:id/end", async (req, res) => {
    try {
        const tourId = Number(req.params.id);
        const robotId = Number(req.body?.robotId);
        if (!Number.isInteger(tourId) || !Number.isInteger(robotId)) {
            return res.status(400).json({ message: "tour id and robotId are required" });
        }

        const pool = await poolPromise;
        const tourResult = await pool.request()
            .input("Id", sql.Int, tourId)
            .input("RobotId", sql.Int, robotId)
            .query("SELECT Id, BookingId, Status FROM Tours WHERE Id = @Id AND RobotId = @RobotId");

        const tour = tourResult.recordset[0];
        if (!tour) {
            return res.status(404).json({ message: "Tour not found for this robot" });
        }
        if (tour.Status !== "in_progress") {
            return res.status(400).json({ message: `Tour is already ${tour.Status}` });
        }

        const transaction = new sql.Transaction(pool);
        await transaction.begin();
        try {
            await transaction.request()
                .input("Id", sql.Int, tourId)
                .query("UPDATE Tours SET Status = 'completed', EndedAt = SYSUTCDATETIME() WHERE Id = @Id");
            await transaction.request()
                .input("Id", sql.Int, tour.BookingId)
                .query("UPDATE Bookings SET BookingStatus = 'completed' WHERE Id = @Id");
            await transaction.request()
                .input("Id", sql.Int, robotId)
                .query("UPDATE Robots SET Status = 'available', LastSeenAt = SYSUTCDATETIME() WHERE Id = @Id AND Status = 'busy'");
            await transaction.commit();
        } catch (error) {
            await transaction.rollback().catch(() => {});
            throw error;
        }

        res.json({ message: "Tour completed", tour: { id: tourId, status: "completed" } });
    } catch (error) {
        console.error("End tour error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// POST /api/robot/heartbeat
// body: { robotId, batteryLevel, voltage, current, isCharging, x, y, tourId }
// The robot sends its live status every few seconds (saved in Robots + RobotTracking).
router.post("/heartbeat", async (req, res) => {
    try {
        const b = req.body || {};
        const robotId = Number(b.robotId);
        if (!Number.isInteger(robotId)) {
            return res.status(400).json({ message: "robotId is required" });
        }

        const num = v => (v === undefined || v === null || isNaN(Number(v)) ? null : Number(v));

        const pool = await poolPromise;
        const robot = await getRobot(pool, robotId);
        if (!robot) {
            return res.status(404).json({ message: "Robot not found" });
        }

        await pool.request()
            .input("Id", sql.Int, robotId)
            .input("BatteryLevel", sql.Int, num(b.batteryLevel) !== null ? Math.round(num(b.batteryLevel)) : null)
            .input("Voltage", sql.Decimal(6, 2), num(b.voltage))
            .input("Current", sql.Decimal(6, 2), num(b.current))
            .input("IsCharging", sql.Bit, b.isCharging === undefined ? null : Boolean(b.isCharging))
            .input("X", sql.Float, num(b.x))
            .input("Y", sql.Float, num(b.y))
            .query(`
                UPDATE Robots SET
                    BatteryLevel = ISNULL(@BatteryLevel, BatteryLevel),
                    Voltage      = ISNULL(@Voltage, Voltage),
                    [Current]    = ISNULL(@Current, [Current]),
                    IsCharging   = ISNULL(@IsCharging, IsCharging),
                    CurrentX     = ISNULL(@X, CurrentX),
                    CurrentY     = ISNULL(@Y, CurrentY),
                    Status       = CASE WHEN Status = 'offline' THEN 'available' ELSE Status END,
                    LastSeenAt   = SYSUTCDATETIME()
                WHERE Id = @Id
            `);

        await pool.request()
            .input("RobotId", sql.Int, robotId)
            .input("TourId", sql.Int, Number.isInteger(Number(b.tourId)) && b.tourId !== null ? Number(b.tourId) : null)
            .input("X", sql.Float, num(b.x))
            .input("Y", sql.Float, num(b.y))
            .input("BatteryLevel", sql.Int, num(b.batteryLevel) !== null ? Math.round(num(b.batteryLevel)) : null)
            .query(`
                INSERT INTO RobotTracking (RobotId, TourId, X, Y, BatteryLevel)
                VALUES (@RobotId,
                        (SELECT Id FROM Tours WHERE Id = @TourId AND RobotId = @RobotId),
                        @X, @Y, @BatteryLevel)
            `);

        res.json({ message: "ok" });
    } catch (error) {
        console.error("Heartbeat error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

module.exports = router;
