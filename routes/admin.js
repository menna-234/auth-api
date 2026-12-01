// Dashboard endpoints (owner, or a moderator with the matching page permission)
//   GET   /api/admin/stats                    page: dashboard
//   GET   /api/admin/bookings                 page: bookings   (all visitors' bookings, filters + paging)
//   GET   /api/admin/bookings/:id             page: bookings
//   PATCH /api/admin/bookings/:id             page: bookings   { status, paymentStatus }
//   PATCH /api/admin/bookings/:id/cancel      page: bookings
//   GET   /api/admin/robots                   page: robots
//   GET   /api/admin/robots/:id               page: robots
// A moderator tied to one museum (Users.MuseumId) only sees that museum's data.
const express = require("express");
const { poolPromise, sql } = require("../db");
const authenticateToken = require("../middleware/authmiddleware");
const { requirePermission } = require("../middleware/requireRole");
const { BOOKING_SELECT, formatBooking } = require("../utils/bookings");
const { todayString, addDays, isValidDateString } = require("../utils/dates");

const router = express.Router();
router.use(authenticateToken);

const TOUR_TYPES = ["regular", "self_guided", "robot"];
const STATUSES = ["upcoming", "completed", "cancelled"];
// Booking flow: new booking = pending -> visitor pays at the museum -> dashboard sets paymentStatus "paid"
// -> booking becomes confirmed automatically and its money counts in the revenue.
const ADMIN_STATUSES = ["pending", "confirmed", "completed", "cancelled"]; // raw BookingStatus the dashboard can set
const PAYMENT_STATUSES = ["pending", "paid", "refunded"];
const PAYMENT_METHODS = ["cash", "card", "wallet", "instapay", "apple_pay"];
// Labels the dashboard may send -> code
const PAYMENT_METHOD_ALIASES = {
    cash: "cash", card: "card", visa: "card", mastercard: "card", "credit card": "card", "debit card": "card",
    wallet: "wallet", "mobile wallet": "wallet", "vodafone cash": "wallet",
    instapay: "instapay", apple_pay: "apple_pay", "apple pay": "apple_pay", applepay: "apple_pay"
};
// Fields the dashboard can NOT change (name, date, type, price, ...): ignored and listed back in "ignored"
const EDITABLE_FIELDS = ["status", "paymentStatus", "paymentMethod", "reason"];
const ONLINE_SECONDS = 120; // robot counts as online if it sent a heartbeat in the last 2 minutes
// Server timezone offset in minutes (dates stored in UTC are shown as local days, e.g. Egypt)
const TZ_MINUTES = () => -new Date().getTimezoneOffset();

// Museum a moderator is limited to (null = all museums)
const scopeMuseum = req => (req.user.role === "moderator" && req.user.museumId ? req.user.museumId : null);

// SQL for the app-style status (same rules as utils/bookings displayStatus)
const STATUS_SQL = {
    cancelled: "b.BookingStatus = 'cancelled'",
    completed: "(b.BookingStatus = 'completed' OR (b.BookingStatus <> 'cancelled' AND b.VisitDate < @Today))",
    upcoming:  "(b.BookingStatus NOT IN ('cancelled', 'completed') AND b.VisitDate >= @Today)"
};

// Dashboard "Nationality" column: the visitor's country ("Egypt", "Japan", ...).
// Old bookings without a country: Egypt for the Egyptian price, otherwise the price category.
const CATEGORY_LABELS = { egyptian: "Egypt", foreigner: "Foreigner", expatriate: "Expatriate" };

function formatAdminBooking(req, row) {
    const booking = formatBooking(req, row);
    return {
        ...booking,
        nationality: row.ContactCountry || CATEGORY_LABELS[booking.nationality] || booking.nationality,
        // price category the ticket was charged with: egyptian | foreigner | expatriate
        nationalityCategory: booking.nationality,
        user: { id: row.UserId, name: row.UserName, email: row.UserEmail }
    };
}

// Adds the user's name/email to the shared booking SELECT
const ADMIN_SELECT = BOOKING_SELECT
    .replace("FROM Bookings b", ", u.Name AS UserName, u.Email AS UserEmail\n    FROM Bookings b")
    .replace("JOIN Museums m", "JOIN Users u ON u.Id = b.UserId\n    JOIN Museums m");

function badRequest(res, message, field) {
    return res.status(400).json(field ? { message, field } : { message });
}

// ---------- stats (Dashboard page) ----------
router.get("/stats", requirePermission("dashboard"), async (req, res) => {
    try {
        const pool = await poolPromise;
        const today = todayString();
        const weekStart = addDays(today, -6);
        // ?days=7 (default) or 30 -> "daily" chart + "compare" with the period before it
        const days = req.query.days === undefined ? 7 : Number(req.query.days);
        if (![7, 30].includes(days)) return badRequest(res, "days must be 7 or 30", "days");
        const periodStart = addDays(today, -(days - 1));
        const prevStart = addDays(periodStart, -days);
        const museumId = scopeMuseum(req) || (req.query.museumId ? Number(req.query.museumId) : null);
        if (req.query.museumId && !Number.isInteger(museumId)) return badRequest(res, "Invalid museumId", "museumId");

        const r = pool.request()
            .input("Today", sql.Date, today)
            .input("Tz", sql.Int, TZ_MINUTES())
            .input("WeekStart", sql.Date, weekStart)
            .input("MonthStart", sql.Date, today.slice(0, 8) + "01")
            .input("PrevStart", sql.Date, prevStart)
            .input("MuseumId", sql.Int, museumId);
        const M = "(@MuseumId IS NULL OR b.MuseumId = @MuseumId)";
        const active = "b.BookingStatus <> 'cancelled'";
        // Revenue counts only money already paid (on the day it was paid)
        const paid = "b.PaymentStatus = 'paid' AND b.BookingStatus <> 'cancelled'";
        const paidDay = "CAST(DATEADD(MINUTE, @Tz, COALESCE(b.PaidAt, b.CreatedAt)) AS date)";

        const result = await r.query(`
            SELECT
                COUNT(*)                                                             AS TotalBookings,
                SUM(CASE WHEN ${active} THEN 1 ELSE 0 END)                           AS ActiveBookings,
                SUM(CASE WHEN b.BookingStatus = 'cancelled' THEN 1 ELSE 0 END)       AS CancelledBookings,
                SUM(CASE WHEN ${STATUS_SQL.upcoming} THEN 1 ELSE 0 END)              AS UpcomingBookings,
                SUM(CASE WHEN ${active} AND b.VisitDate = @Today THEN 1 ELSE 0 END)  AS TodayBookings,
                SUM(CASE WHEN ${active} AND b.VisitDate = @Today THEN b.NumPeople ELSE 0 END) AS TodayVisitors,
                SUM(CASE WHEN ${paid} THEN b.TotalPrice ELSE 0 END)                  AS TotalRevenue,
                SUM(CASE WHEN ${paid} AND ${paidDay} >= @MonthStart THEN b.TotalPrice ELSE 0 END) AS MonthRevenue,
                SUM(CASE WHEN ${paid} AND ${paidDay} = @Today THEN b.TotalPrice ELSE 0 END)        AS TodayRevenue,
                SUM(CASE WHEN ${active} AND b.PaymentStatus = 'pending' THEN b.TotalPrice ELSE 0 END) AS PendingRevenue,
                SUM(CASE WHEN ${active} AND b.PaymentStatus = 'pending' THEN 1 ELSE 0 END)           AS UnpaidBookings,
                SUM(CASE WHEN ${active} AND CAST(DATEADD(MINUTE, @Tz, b.CreatedAt) AS date) = @Today THEN 1 ELSE 0 END) AS BookedToday
            FROM Bookings b WHERE ${M};

            SELECT b.TourType, COUNT(*) AS Bookings, SUM(b.NumPeople) AS People,
                   SUM(CASE WHEN b.PaymentStatus = 'paid' THEN b.TotalPrice ELSE 0 END) AS Revenue
            FROM Bookings b WHERE ${M} AND ${active}
            GROUP BY b.TourType;

            SELECT TOP 10 m.Id, m.Name, m.Type, COUNT(b.Id) AS Bookings,
                   ISNULL(SUM(CASE WHEN b.PaymentStatus = 'paid' THEN b.TotalPrice ELSE 0 END), 0) AS Revenue
            FROM Museums m
            LEFT JOIN Bookings b ON b.MuseumId = m.Id AND ${active}
            WHERE (@MuseumId IS NULL OR m.Id = @MuseumId)
            GROUP BY m.Id, m.Name, m.Type
            ORDER BY COUNT(b.Id) DESC, m.Name;

            SELECT CONVERT(varchar(10), CAST(DATEADD(MINUTE, @Tz, b.CreatedAt) AS date), 23) AS Day, b.TourType,
                   COUNT(*) AS Bookings, SUM(b.NumPeople) AS People
            FROM Bookings b WHERE ${M} AND ${active} AND CAST(DATEADD(MINUTE, @Tz, b.CreatedAt) AS date) >= @PrevStart
            GROUP BY CAST(DATEADD(MINUTE, @Tz, b.CreatedAt) AS date), b.TourType;

            SELECT CONVERT(varchar(10), ${paidDay}, 23) AS Day, SUM(b.TotalPrice) AS Revenue
            FROM Bookings b WHERE ${M} AND ${paid} AND ${paidDay} >= @PrevStart
            GROUP BY ${paidDay};

            SELECT Status, COUNT(*) AS N FROM Robots WHERE (@MuseumId IS NULL OR MuseumId = @MuseumId) GROUP BY Status;

            SELECT COUNT(*) AS N FROM Tours t JOIN Robots rb ON rb.Id = t.RobotId
            WHERE (@MuseumId IS NULL OR rb.MuseumId = @MuseumId) AND CAST(DATEADD(MINUTE, @Tz, t.StartedAt) AS date) = @Today;

            SELECT COUNT(*) AS N FROM Users WHERE Role IN ('user', 'visitor');

            ${ADMIN_SELECT} WHERE ${M} ORDER BY b.Id DESC OFFSET 0 ROWS FETCH NEXT 5 ROWS ONLY;
        `);

        const [totals, byType, byMuseum, dayRows, paidDays, robots, toursToday, users, recent] = result.recordsets;
        const t = totals[0];
        const num = v => Number(v || 0);

        const typeMap = Object.fromEntries(byType.map(x => [x.TourType, x]));
        // Per day (Egypt date the booking was made): bookings / visitors split by tour type; revenue by payment day
        const dayMap = {};
        for (const x of dayRows) {
            const d = dayMap[x.Day] || (dayMap[x.Day] = { bookings: 0, visitors: 0, byTourType: { regular: 0, self_guided: 0, robot: 0 } });
            d.bookings += num(x.Bookings); d.visitors += num(x.People); d.byTourType[x.TourType] = num(x.Bookings);
        }
        const paidDayMap = Object.fromEntries(paidDays.map(x => [x.Day, num(x.Revenue)]));
        const dayStats = day => ({
            date: day,
            bookings: dayMap[day]?.bookings || 0,
            visitors: dayMap[day]?.visitors || 0,
            revenue: paidDayMap[day] || 0,
            byTourType: dayMap[day]?.byTourType || { regular: 0, self_guided: 0, robot: 0 }
        });
        const range = (from, n) => Array.from({ length: n }, (_, i) => dayStats(addDays(from, i)));
        const current = range(periodStart, days);
        const previous = range(prevStart, days);
        const sum = (list, key) => list.reduce((a, d) => a + d[key], 0);
        // changePercent = null when the previous period was 0 (no "-100%" / "Infinity")
        const change = key => {
            const c = sum(current, key), p = sum(previous, key);
            return { current: c, previous: p, changePercent: p === 0 ? null : Math.round(((c - p) / p) * 1000) / 10 };
        };
        const robotCounts = Object.fromEntries(robots.map(x => [x.Status, x.N]));

        res.json({
            today,
            currency: "EGP",
            museumId,
            totals: {
                bookings: num(t.ActiveBookings),
                upcoming: num(t.UpcomingBookings),
                cancelled: num(t.CancelledBookings),
                todayBookings: num(t.TodayBookings),      // visits planned for today
                todayVisitors: num(t.TodayVisitors),
                bookedToday: num(t.BookedToday),          // bookings made today
                revenue: num(t.TotalRevenue),             // money already paid
                revenueThisMonth: num(t.MonthRevenue),
                revenueToday: num(t.TodayRevenue),
                pendingRevenue: num(t.PendingRevenue),     // booked but not paid yet
                unpaidBookings: num(t.UnpaidBookings),
                users: num(users[0].N)
            },
            byTourType: TOUR_TYPES.map(type => ({
                tourType: type,
                bookings: num(typeMap[type]?.Bookings),
                people: num(typeMap[type]?.People),
                revenue: num(typeMap[type]?.Revenue)
            })),
            byMuseum: byMuseum.map(x => ({ museumId: x.Id, name: x.Name, type: x.Type, bookings: num(x.Bookings), revenue: num(x.Revenue) })),
            last7Days: range(weekStart, 7),
            // Chart for the 7 / 30 days buttons (?days=7|30)
            period: { days, from: periodStart, to: today },
            daily: current,
            // Cards "from last week": this period vs the one before it
            compare: { bookings: change("bookings"), visitors: change("visitors"), revenue: change("revenue") },
            robots: {
                total: robots.reduce((s, x) => s + x.N, 0),
                available: num(robotCounts.available),
                busy: num(robotCounts.busy),
                charging: num(robotCounts.charging),
                maintenance: num(robotCounts.maintenance),
                offline: num(robotCounts.offline),
                toursToday: num(toursToday[0].N)
            },
            recentBookings: recent.map(row => formatAdminBooking(req, row))
        });
    } catch (error) {
        console.error("Admin stats error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// ---------- bookings ----------
// Query: museumId, tourType, status (upcoming|completed|cancelled), paymentStatus (pending|paid|refunded),
//        paymentMethod (cash|card|wallet|instapay), date | from & to (visit date),
//        search (visitor name / email / QR / booking id), page (1..), limit (1..1000, default 1000 = all bookings in one page)
router.get("/bookings", requirePermission("bookings"), async (req, res) => {
    try {
        const q = req.query;
        const page = q.page === undefined ? 1 : Number(q.page);
        const limit = q.limit === undefined ? 1000 : Number(q.limit);
        if (!Number.isInteger(page) || page < 1) return badRequest(res, "page must be 1 or more", "page");
        if (!Number.isInteger(limit) || limit < 1 || limit > 1000) return badRequest(res, "limit must be between 1 and 1000", "limit");
        if (q.tourType && !TOUR_TYPES.includes(q.tourType)) return badRequest(res, `tourType must be one of: ${TOUR_TYPES.join(", ")}`, "tourType");
        if (q.status && !STATUSES.includes(q.status)) return badRequest(res, `status must be one of: ${STATUSES.join(", ")}`, "status");
        if (q.paymentStatus && !PAYMENT_STATUSES.includes(q.paymentStatus)) return badRequest(res, `paymentStatus must be one of: ${PAYMENT_STATUSES.join(", ")}`, "paymentStatus");
        if (q.paymentMethod && !PAYMENT_METHODS.includes(q.paymentMethod)) return badRequest(res, `paymentMethod must be one of: ${PAYMENT_METHODS.join(", ")}`, "paymentMethod");
        for (const key of ["date", "from", "to"]) {
            if (q[key] && !isValidDateString(q[key])) return badRequest(res, `${key} must be YYYY-MM-DD`, key);
        }

        let museumId = q.museumId ? Number(q.museumId) : null;
        if (q.museumId && !Number.isInteger(museumId)) return badRequest(res, "Invalid museumId", "museumId");
        const scoped = scopeMuseum(req);
        if (scoped) museumId = scoped;

        const pool = await poolPromise;
        const r = pool.request()
            .input("Today", sql.Date, todayString())
            .input("Tz", sql.Int, TZ_MINUTES())
            .input("Offset", sql.Int, (page - 1) * limit)
            .input("Limit", sql.Int, limit);

        // Filters shared by the list and the status counts (status itself excluded from the counts)
        const where = [];
        if (museumId) { r.input("MuseumId", sql.Int, museumId); where.push("b.MuseumId = @MuseumId"); }
        if (q.tourType) { r.input("TourType", sql.NVarChar(20), q.tourType); where.push("b.TourType = @TourType"); }
        if (q.date) { r.input("Date", sql.Date, q.date); where.push("b.VisitDate = @Date"); }
        if (q.from) { r.input("From", sql.Date, q.from); where.push("b.VisitDate >= @From"); }
        if (q.to) { r.input("To", sql.Date, q.to); where.push("b.VisitDate <= @To"); }
        if (q.search && String(q.search).trim()) {
            const s = String(q.search).trim();
            r.input("Search", sql.NVarChar(260), `%${s.replace(/[\[%_]/g, "[$&]")}%`);
            const asId = /^\d+$/.test(s) ? Number(s) : null;
            r.input("SearchId", sql.Int, asId);
            where.push(`(u.Name LIKE @Search OR u.Email LIKE @Search OR b.QrCode LIKE @Search OR b.Id = @SearchId
                         OR b.ContactName LIKE @Search OR b.ContactEmail LIKE @Search OR b.ContactPhone LIKE @Search OR b.ContactCountry LIKE @Search)`);
        }
        if (q.paymentMethod) { r.input("PaymentMethod", sql.NVarChar(20), q.paymentMethod); where.push("b.PaymentMethod = @PaymentMethod"); }
        // paymentCounts ignore the paymentStatus filter (so every payment tab shows its number)
        const payWhere = where.length ? where.join(" AND ") : "1 = 1";
        if (q.paymentStatus) { r.input("PaymentStatus", sql.NVarChar(20), q.paymentStatus); where.push("b.PaymentStatus = @PaymentStatus"); }
        const baseWhere = where.length ? where.join(" AND ") : "1 = 1";
        const listWhere = q.status ? `${baseWhere} AND ${STATUS_SQL[q.status]}` : baseWhere;

        const result = await r.query(`
            ${ADMIN_SELECT} WHERE ${listWhere}
            ORDER BY b.VisitDate DESC, s.StartTime DESC, b.Id DESC
            OFFSET @Offset ROWS FETCH NEXT @Limit ROWS ONLY;

            SELECT COUNT(*) AS Total FROM Bookings b JOIN Users u ON u.Id = b.UserId
            LEFT JOIN TourSlots s ON s.Id = b.SlotId WHERE ${listWhere};

            SELECT
                SUM(CASE WHEN ${STATUS_SQL.upcoming} THEN 1 ELSE 0 END)  AS Upcoming,
                SUM(CASE WHEN ${STATUS_SQL.completed} THEN 1 ELSE 0 END) AS Completed,
                SUM(CASE WHEN ${STATUS_SQL.cancelled} THEN 1 ELSE 0 END) AS Cancelled,
                COUNT(*) AS AllCount
            FROM Bookings b JOIN Users u ON u.Id = b.UserId WHERE ${baseWhere};

            SELECT
                SUM(CASE WHEN b.PaymentStatus = 'pending' THEN 1 ELSE 0 END)  AS Pending,
                SUM(CASE WHEN b.PaymentStatus = 'paid' THEN 1 ELSE 0 END)     AS Paid,
                SUM(CASE WHEN b.PaymentStatus = 'refunded' THEN 1 ELSE 0 END) AS Refunded
            FROM Bookings b JOIN Users u ON u.Id = b.UserId
            WHERE ${payWhere}${q.status ? ` AND ${STATUS_SQL[q.status]}` : ""};
        `);

        const [rows, totalRows, countRows, payRows] = result.recordsets;
        const p = payRows[0];
        const total = totalRows[0].Total;
        const c = countRows[0];
        res.json({
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
            counts: { all: c.AllCount || 0, upcoming: c.Upcoming || 0, completed: c.Completed || 0, cancelled: c.Cancelled || 0 },
            paymentCounts: { pending: p.Pending || 0, paid: p.Paid || 0, refunded: p.Refunded || 0 },
            bookings: rows.map(row => formatAdminBooking(req, row))
        });
    } catch (error) {
        console.error("Admin bookings error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

async function loadAdminBooking(pool, req, id) {
    const scoped = scopeMuseum(req);
    const result = await pool.request()
        .input("Id", sql.Int, id)
        .input("MuseumId", sql.Int, scoped)
        .query(`${ADMIN_SELECT} WHERE b.Id = @Id AND (@MuseumId IS NULL OR b.MuseumId = @MuseumId)`);
    return result.recordset[0];
}

router.get("/bookings/:id", requirePermission("bookings"), async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ message: "Booking not found" });
        const pool = await poolPromise;
        const row = await loadAdminBooking(pool, req, id);
        if (!row) return res.status(404).json({ message: "Booking not found" });

        const tours = await pool.request().input("Id", sql.Int, id).query(`
            SELECT t.Id, t.Status, t.ScannedAt, t.StartedAt, t.EndedAt, r.Id AS RobotId, r.Name AS RobotName
            FROM Tours t JOIN Robots r ON r.Id = t.RobotId WHERE t.BookingId = @Id ORDER BY t.Id DESC`);

        res.json({
            booking: {
                ...formatAdminBooking(req, row),
                tours: tours.recordset.map(t => ({
                    id: t.Id, status: t.Status, robot: { id: t.RobotId, name: t.RobotName },
                    scannedAt: t.ScannedAt, startedAt: t.StartedAt, endedAt: t.EndedAt
                }))
            }
        });
    } catch (error) {
        console.error("Admin booking error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

router.patch("/bookings/:id/cancel", requirePermission("bookings"), async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ message: "Booking not found" });
        const pool = await poolPromise;
        const row = await loadAdminBooking(pool, req, id);
        if (!row) return res.status(404).json({ message: "Booking not found" });
        if (row.BookingStatus === "cancelled") return res.status(400).json({ message: "Booking is already cancelled" });
        if (row.BookingStatus === "completed" || row.QrStatus === "used") return res.status(400).json({ message: "This booking was already used" });

        const reason = req.body && req.body.reason ? String(req.body.reason).trim().slice(0, 300) : "";
        await pool.request()
            .input("Id", sql.Int, id)
            .input("UserId", sql.Int, row.UserId)
            .input("Title", sql.NVarChar(200), "Booking cancelled")
            .input("Body", sql.NVarChar(1000),
                `Your booking at ${row.MuseumName} on ${row.VisitDate} was cancelled by the museum.${reason ? " Reason: " + reason : ""}`)
            .query(`
                UPDATE Bookings SET BookingStatus = 'cancelled', QrStatus = 'expired', CancelledAt = SYSUTCDATETIME()
                WHERE Id = @Id AND BookingStatus <> 'cancelled';
                INSERT INTO Notifications (UserId, Title, Body) VALUES (@UserId, @Title, @Body);`);

        const updated = await loadAdminBooking(pool, req, id);
        res.json({ message: "Booking cancelled", booking: formatAdminBooking(req, updated) });
    } catch (error) {
        console.error("Admin cancel booking error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// PATCH /api/admin/bookings/:id   body: { status?, paymentStatus?, paymentMethod?, reason? }  (other fields are ignored)
//   status:        pending | confirmed | completed | cancelled
//   paymentStatus: pending | paid | refunded
//   paymentMethod: cash | card (Visa) | wallet | instapay | apple_pay, or null / "Not set"
// Confirmed = paid: status "confirmed" sets paymentStatus "paid" and paymentStatus "paid" confirms the booking
// (PaidAt is saved for the revenue). paymentStatus "pending" on a confirmed booking puts it back to pending.
router.patch("/bookings/:id", requirePermission("bookings"), async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ message: "Booking not found" });
        const body = req.body || {};
        const status = body.status === undefined ? null : String(body.status).trim().toLowerCase();
        let paymentStatus = body.paymentStatus === undefined ? null : String(body.paymentStatus).trim().toLowerCase();
        // paymentMethod: undefined = keep, null / "" / "not set" = clear
        let paymentMethod;
        if (body.paymentMethod !== undefined) {
            const m = body.paymentMethod === null ? "" : String(body.paymentMethod).trim().toLowerCase();
            if (m === "" || m === "not set" || m === "not_set") paymentMethod = null;
            else {
                paymentMethod = PAYMENT_METHOD_ALIASES[m] || PAYMENT_METHOD_ALIASES[m.replace(/[\s_-]+/g, " ")] || PAYMENT_METHOD_ALIASES[m.replace(/[\s_-]+/g, "")];
                if (!paymentMethod) return badRequest(res, `paymentMethod must be one of: ${PAYMENT_METHODS.join(", ")}`, "paymentMethod");
            }
        }
        const ignored = Object.keys(body).filter(k => !EDITABLE_FIELDS.includes(k));
        if (!status && !paymentStatus && paymentMethod === undefined) {
            return badRequest(res, "Only status, paymentStatus and paymentMethod can be changed");
        }
        if (status && !ADMIN_STATUSES.includes(status)) return badRequest(res, `status must be one of: ${ADMIN_STATUSES.join(", ")}`, "status");
        if (paymentStatus && !PAYMENT_STATUSES.includes(paymentStatus)) return badRequest(res, `paymentStatus must be one of: ${PAYMENT_STATUSES.join(", ")}`, "paymentStatus");

        const pool = await poolPromise;
        const row = await loadAdminBooking(pool, req, id);
        if (!row) return res.status(404).json({ message: "Booking not found" });

        if (status && status !== row.BookingStatus) {
            if (row.BookingStatus === "cancelled") return badRequest(res, "A cancelled booking can't be changed back (its place may be taken). Ask the visitor to book again.", "status");
            if (status === "cancelled" && (row.BookingStatus === "completed" || row.QrStatus === "used")) return badRequest(res, "This booking was already used", "status");
        }
        if (paymentStatus === "paid" && (status === "cancelled" || (!status && row.BookingStatus === "cancelled"))) {
            return badRequest(res, "A cancelled booking can't be marked as paid", "paymentStatus");
        }

        // "confirmed" = paid at the museum: the two always go together
        if (status === "confirmed" && paymentStatus && paymentStatus !== "paid") {
            return badRequest(res, "Confirmed means paid: send paymentStatus \"paid\" (or leave it out)", "paymentStatus");
        }
        if (status === "confirmed") paymentStatus = "paid";
        // and the other way: back to "pending" = not paid
        if (status === "pending" && paymentStatus === "paid") {
            return badRequest(res, "Pending means not paid yet: use status \"confirmed\" for a paid booking", "status");
        }
        if (status === "pending" && row.PaymentStatus === "paid" && !paymentStatus) paymentStatus = "pending";
        let newStatus = status;
        if (paymentStatus === "paid" && !status && row.BookingStatus === "pending") newStatus = "confirmed";
        // Payment undone -> back to pending (not confirmed any more)
        if (paymentStatus === "pending" && !status && row.BookingStatus === "confirmed") newStatus = "pending";
        const confirming = newStatus === "confirmed" && row.BookingStatus === "pending";

        const reason = body.reason ? String(body.reason).trim().slice(0, 300) : "";
        const cancelling = status === "cancelled" && row.BookingStatus !== "cancelled";
        await pool.request()
            .input("Id", sql.Int, id)
            .input("Status", sql.NVarChar(20), newStatus)
            .input("Confirm", sql.Bit, confirming)
            .input("ConfirmTitle", sql.NVarChar(200), "Booking confirmed")
            .input("ConfirmBody", sql.NVarChar(1000), `Your payment was received. Your booking at ${row.MuseumName} on ${row.VisitDate} is confirmed.`)
            .input("PaymentStatus", sql.NVarChar(20), paymentStatus)
            .input("SetMethod", sql.Bit, paymentMethod !== undefined)
            .input("PaymentMethod", sql.NVarChar(20), paymentMethod ?? null)
            .input("Cancel", sql.Bit, cancelling)
            .input("UserId", sql.Int, row.UserId)
            .input("Title", sql.NVarChar(200), "Booking cancelled")
            .input("Body", sql.NVarChar(1000),
                `Your booking at ${row.MuseumName} on ${row.VisitDate} was cancelled by the museum.${reason ? " Reason: " + reason : ""}`)
            .query(`
                UPDATE Bookings SET
                    BookingStatus = ISNULL(@Status, BookingStatus),
                    PaymentStatus = ISNULL(@PaymentStatus, PaymentStatus),
                    PaymentMethod = CASE WHEN @SetMethod = 1 THEN @PaymentMethod ELSE PaymentMethod END,
                    PaidAt        = CASE WHEN @PaymentStatus = 'paid' AND PaymentStatus <> 'paid' THEN SYSUTCDATETIME()
                                         WHEN @PaymentStatus IN ('pending', 'refunded') THEN NULL
                                         ELSE PaidAt END,
                    QrStatus      = CASE WHEN @Cancel = 1 THEN 'expired' ELSE QrStatus END,
                    CancelledAt   = CASE WHEN @Cancel = 1 THEN SYSUTCDATETIME() ELSE CancelledAt END
                WHERE Id = @Id;
                IF @Cancel = 1 INSERT INTO Notifications (UserId, Title, Body) VALUES (@UserId, @Title, @Body);
                IF @Confirm = 1 INSERT INTO Notifications (UserId, Title, Body) VALUES (@UserId, @ConfirmTitle, @ConfirmBody);`);

        const updated = await loadAdminBooking(pool, req, id);
        res.json({
            message: "Booking updated",
            // fields sent but not changeable from the dashboard (name, date, type, price, ...)
            ...(ignored.length ? { ignored } : {}),
            booking: formatAdminBooking(req, updated)
        });
    } catch (error) {
        console.error("Admin update booking error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// ---------- robots ----------
const ROBOT_SELECT = `
    SELECT rb.Id, rb.Name, rb.SerialNumber, rb.Status, rb.BatteryLevel, rb.IsCharging, rb.Voltage, rb.[Current],
           rb.CurrentX, rb.CurrentY, rb.LastSeenAt, rb.MuseumId, m.Name AS MuseumName,
           CASE WHEN rb.LastSeenAt >= DATEADD(SECOND, -${ONLINE_SECONDS}, SYSUTCDATETIME()) THEN 1 ELSE 0 END AS IsOnline,
           (SELECT COUNT(*) FROM Tours t WHERE t.RobotId = rb.Id AND CAST(DATEADD(MINUTE, @Tz, t.StartedAt) AS date) = @Today) AS ToursToday,
           ct.Id AS TourId, ct.BookingId AS TourBookingId, ct.StartedAt AS TourStartedAt
    FROM Robots rb
    JOIN Museums m ON m.Id = rb.MuseumId
    OUTER APPLY (SELECT TOP 1 Id, BookingId, StartedAt FROM Tours WHERE RobotId = rb.Id AND Status = 'in_progress' ORDER BY Id DESC) ct
`;

function formatRobot(row) {
    return {
        id: row.Id,
        name: row.Name,
        serialNumber: row.SerialNumber,
        status: row.Status, // available | busy | charging | maintenance | offline
        online: Boolean(row.IsOnline),
        batteryLevel: row.BatteryLevel,
        isCharging: row.IsCharging === null || row.IsCharging === undefined ? null : Boolean(row.IsCharging),
        voltage: row.Voltage,
        current: row.Current,
        position: row.CurrentX === null || row.CurrentX === undefined ? null : { x: row.CurrentX, y: row.CurrentY },
        lastSeenAt: row.LastSeenAt,
        museum: { id: row.MuseumId, name: row.MuseumName },
        toursToday: row.ToursToday,
        currentTour: row.TourId ? { id: row.TourId, bookingId: row.TourBookingId, startedAt: row.TourStartedAt } : null
    };
}

router.get("/robots", requirePermission("robots"), async (req, res) => {
    try {
        let museumId = req.query.museumId ? Number(req.query.museumId) : null;
        if (req.query.museumId && !Number.isInteger(museumId)) return badRequest(res, "Invalid museumId", "museumId");
        museumId = scopeMuseum(req) || museumId;

        const pool = await poolPromise;
        const result = await pool.request()
            .input("Today", sql.Date, todayString())
            .input("Tz", sql.Int, TZ_MINUTES())
            .input("MuseumId", sql.Int, museumId)
            .query(`${ROBOT_SELECT} WHERE (@MuseumId IS NULL OR rb.MuseumId = @MuseumId) ORDER BY m.Name, rb.Name`);
        res.json(result.recordset.map(formatRobot));
    } catch (error) {
        console.error("Admin robots error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

router.get("/robots/:id", requirePermission("robots"), async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) return res.status(404).json({ message: "Robot not found" });
        const pool = await poolPromise;
        const result = await pool.request()
            .input("Id", sql.Int, id)
            .input("Today", sql.Date, todayString())
            .input("Tz", sql.Int, TZ_MINUTES())
            .input("MuseumId", sql.Int, scopeMuseum(req))
            .query(`
                ${ROBOT_SELECT} WHERE rb.Id = @Id AND (@MuseumId IS NULL OR rb.MuseumId = @MuseumId);

                SELECT TOP 20 t.Id, t.Status, t.StartedAt, t.EndedAt, t.BookingId, b.NumPeople, b.TourLanguage, u.Name AS UserName
                FROM Tours t JOIN Bookings b ON b.Id = t.BookingId JOIN Users u ON u.Id = b.UserId
                WHERE t.RobotId = @Id ORDER BY t.Id DESC;

                SELECT TOP 50 RecordedAt, BatteryLevel, X, Y, TourId
                FROM RobotTracking WHERE RobotId = @Id ORDER BY Id DESC;`);

        const [robots, tours, tracking] = result.recordsets;
        if (!robots[0]) return res.status(404).json({ message: "Robot not found" });
        res.json({
            robot: formatRobot(robots[0]),
            recentTours: tours.map(t => ({
                id: t.Id, status: t.Status, startedAt: t.StartedAt, endedAt: t.EndedAt,
                booking: { id: t.BookingId, numPeople: t.NumPeople, tourLanguage: t.TourLanguage, visitorName: t.UserName }
            })),
            tracking: tracking.map(p => ({ recordedAt: p.RecordedAt, batteryLevel: p.BatteryLevel, x: p.X, y: p.Y, tourId: p.TourId }))
        });
    } catch (error) {
        console.error("Admin robot error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

module.exports = router;
