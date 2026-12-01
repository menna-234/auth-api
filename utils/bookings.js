const { todayString } = require("./dates");
const { publicUrl } = require("./urls");

// SELECT used for every booking query (joins museum, ticket type, slot and robot)
const BOOKING_SELECT = `
    SELECT
        b.Id, b.UserId, b.MuseumId, b.SlotId, b.TicketTypeId, b.TourType, b.TourLanguage,
        b.QrCode, b.QrStatus, b.NumPeople, b.TotalPrice, b.BookingStatus, b.PaymentStatus, b.PaymentMethod,
        b.Adults, b.Children, b.Seniors, b.Students, b.ContactName, b.ContactPhone, b.ContactEmail, b.ContactCountry,
        CONVERT(varchar(10), b.VisitDate, 23) AS VisitDate,
        b.CreatedAt, b.CancelledAt, b.PaidAt,
        m.Name AS MuseumName, m.Type AS MuseumType, m.City AS MuseumCity, m.Address AS MuseumAddress,
        (SELECT TOP 1 ImageUrl FROM MuseumImages WHERE MuseumId = m.Id ORDER BY SortOrder) AS MuseumImage,
        t.Name AS TicketTypeName, t.Price AS TicketPrice, t.ChildPrice, t.StudentPrice, t.Nationality, t.IsStudent,
        CONVERT(varchar(5), s.StartTime, 108) AS StartTime,
        CONVERT(varchar(5), s.EndTime, 108) AS EndTime,
        r.Id AS RobotId, r.Name AS RobotName
    FROM Bookings b
    JOIN Museums m      ON m.Id = b.MuseumId
    JOIN TicketTypes t  ON t.Id = b.TicketTypeId
    LEFT JOIN TourSlots s ON s.Id = b.SlotId
    LEFT JOIN Robots r    ON r.Id = s.RobotId
`;

// Status shown in the app: upcoming | completed | cancelled
function displayStatus(row) {
    if (row.BookingStatus === "cancelled") return "cancelled";
    if (row.BookingStatus === "completed") return "completed";
    return row.VisitDate >= todayString() ? "upcoming" : "completed";
}

// QR status shown in the app: unused | used | expired
function displayQrStatus(row) {
    if (row.QrStatus !== "unused") return row.QrStatus;
    if (row.BookingStatus === "cancelled" || row.VisitDate < todayString()) return "expired";
    return "unused";
}

// Bookings made before visitor types existed
const oldBooking = row => row.Adults == null && row.Children == null && row.Students == null;

function formatBooking(req, row) {
    return {
        id: row.Id,
        tourType: row.TourType, // regular | self_guided | robot
        nationality: row.Nationality,
        isStudent: Boolean(row.IsStudent),
        status: displayStatus(row),          // upcoming | completed | cancelled (for the app)
        bookingStatus: row.BookingStatus,    // pending (not paid yet) | confirmed | completed | cancelled (raw, for the dashboard)
        paymentStatus: row.PaymentStatus,    // pending | paid | refunded
        paidAt: row.PaidAt,
        paymentMethod: row.PaymentMethod,    // cash | card | wallet | instapay (null on old bookings)
        museum: {
            id: row.MuseumId,
            name: row.MuseumName,
            type: row.MuseumType, // museum | landmark
            city: row.MuseumCity,
            address: row.MuseumAddress,
            image: publicUrl(req, row.MuseumImage)
        },
        visitDate: row.VisitDate,
        startTime: row.StartTime,
        endTime: row.EndTime,
        ticketType: {
            id: row.TicketTypeId,
            name: row.TicketTypeName,
            price: Number(row.TicketPrice),          // adult
            childPrice: row.ChildPrice == null ? null : Number(row.ChildPrice),
            studentPrice: row.StudentPrice == null ? null : Number(row.StudentPrice)
        },
        numPeople: row.NumPeople,
        // breakdown of numPeople (old bookings: all counted as adults)
        visitors: oldBooking(row)
            ? (row.IsStudent ? { adult: 0, child: 0, student: row.NumPeople } : { adult: row.NumPeople, child: 0, student: 0 })
            : { adult: (row.Adults ?? 0) + (row.Seniors ?? 0), child: row.Children ?? 0, student: row.Students ?? 0 },
        // who the ticket is for (step 2 "Contact Details"); null = the account owner
        contact: row.ContactName || row.ContactPhone || row.ContactEmail || row.ContactCountry
            ? { name: row.ContactName, phone: row.ContactPhone, email: row.ContactEmail, country: row.ContactCountry }
            : null,
        tourLanguage: row.TourLanguage,
        robot: row.RobotId ? { id: row.RobotId, name: row.RobotName } : null,
        totalPrice: Number(row.TotalPrice),
        currency: "EGP",
        qrCode: row.QrCode,
        // Put THIS inside the QR image: a phone camera opens the ticket page, the robot reads the code from it
        qrUrl: publicUrl(req, "/t/" + row.QrCode),
        qrStatus: displayQrStatus(row),
        createdAt: row.CreatedAt,
        cancelledAt: row.CancelledAt
    };
}

module.exports = { BOOKING_SELECT, formatBooking };
