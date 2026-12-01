const express = require("express");
const crypto = require("crypto");
const { poolPromise, sql } = require("../db");
const authenticateToken = require("../middleware/authmiddleware");
const { BOOKING_SELECT, formatBooking } = require("../utils/bookings");
const {
    todayString,
    nowTimeString,
    isValidDateString,
    isValidTimeString,
    addDays,
    toTimeLabel
} = require("../utils/dates");

const router = express.Router();

const MAX_DAYS_AHEAD = 90;
// One booking can hold up to 8 people (any tour type).
// Robot trip limits (per robot, per time):
//   - group bookings (2+ people): the trip fills up to 8 people in total (e.g. 3 + 3 is fine)
//   - single-person bookings: only while the trip has fewer than TourSlots.Capacity (5) people
// Regular / self-guided times are unlimited.
const MAX_GROUP_SIZE = 8;
// Places a booking of `numPeople` can still get in a robot slot
const placesFor = (slot, numPeople) => (numPeople >= 2 ? slot.Remaining : slot.RemainingSingle);
const PAYMENT_METHODS = [
    { code: "cash",     name: "Cash at the museum" },
    { code: "card",     name: "Credit / debit card" },
    { code: "wallet",   name: "Mobile wallet (Vodafone Cash, ...)" },
    { code: "instapay", name: "InstaPay" },
    { code: "apple_pay", name: "Apple Pay" }
];
// Other spellings apps may send ("applepay", "Apple Pay", "apple-pay", "Visa", ...) -> code.
// Keys have spaces, "_" and "-" removed.
const PAYMENT_METHOD_ALIASES = {
    cash: "cash", card: "card", visa: "card", mastercard: "card", creditcard: "card", debitcard: "card",
    wallet: "wallet", mobilewallet: "wallet", vodafonecash: "wallet",
    instapay: "instapay", applepay: "apple_pay"
};
const normalizePaymentMethod = (v) => PAYMENT_METHOD_ALIASES[String(v).trim().toLowerCase().replace(/[\s_-]+/g, "")] || null;
// Each type has its own price (TicketTypes.Price / ChildPrice / StudentPrice).
// "senior" is still accepted from older app screens and is charged the adult price.
const VISITOR_TYPES = ["adult", "child", "student"];
const { COUNTRIES, normalizeCountry } = require("../utils/countries");
const TOUR_TYPES = ["regular", "self_guided", "robot"];
const NATIONALITIES = [
    { code: "egyptian",   name: "Egyptian" },
    { code: "foreigner",  name: "Other Nationality" },
    { code: "expatriate", name: "Expatriate" }
];
// Labels the apps may send instead of the code
const NATIONALITY_ALIASES = {
    egyptian: "egyptian", egypt: "egyptian",
    foreigner: "foreigner", foreign: "foreigner", other: "foreigner", "other nationality": "foreigner", "other_nationality": "foreigner",
    expatriate: "expatriate", expat: "expatriate", resident: "expatriate"
};
const normalizeNationality = value => NATIONALITY_ALIASES[String(value ?? "").trim().toLowerCase()] || null;
const halfUp10 = price => Math.ceil(price / 20) * 10; // fallback child/student price = half, rounded up to 10
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9][0-9\s-]{6,19}$/;
// JS weekday of a YYYY-MM-DD date (0 = Sunday ... 6 = Saturday)
const weekdayOf = date => new Date(date + "T00:00:00Z").getUTCDay();
// Language is required for these tour types (optional for regular)
const LANGUAGE_REQUIRED = ["robot", "self_guided"];
const TOUR_LANGUAGES = [
    { code: "ar", name: "العربية" },
    { code: "en", name: "English" },
    { code: "fr", name: "Français" },
    { code: "de", name: "Deutsch" },
    { code: "es", name: "Español" },
    { code: "it", name: "Italiano" }
];
// Apps may send the language name ("Arabic", "English", "العربية") instead of the code -> map to the code
const LANGUAGE_ALIASES = {
    arabic: "ar", english: "en", french: "fr", german: "de", spanish: "es", italian: "it"
};
function normalizeLanguage(value) {
    const v = String(value).trim().toLowerCase();
    const byCodeOrName = TOUR_LANGUAGES.find(l => l.code === v || l.name.toLowerCase() === v);
    return byCodeOrName ? byCodeOrName.code : (LANGUAGE_ALIASES[v] || null);
}
// Bookings with these statuses take up places in a slot
const ACTIVE_STATUSES = "('pending', 'confirmed', 'completed')";

// ---------- helpers ----------

function validateVisitDate(visitDate) {
    if (!isValidDateString(visitDate)) {
        return "visitDate must be a valid date in YYYY-MM-DD format";
    }
    const today = todayString();
    if (visitDate < today) {
        return "visitDate cannot be in the past";
    }
    if (visitDate > addDays(today, MAX_DAYS_AHEAD)) {
        return `Bookings are allowed up to ${MAX_DAYS_AHEAD} days ahead`;
    }
    return null;
}

function isTimeInPast(visitDate, time) {
    return visitDate === todayString() && time <= nowTimeString();
}

// Unique random code the robot scans (the app shows it as a QR image)
function generateQrCode() {
    return "ATH-" + crypto.randomBytes(16).toString("hex").toUpperCase();
}

// Slots of a museum on a date with how many people already booked each one.
// With lock = true it locks the rows (used inside the create transaction to prevent overbooking).
async function getSlots(requester, { museumId, visitDate, tourType, time, lock = false }) {
    const request = requester.request()
        .input("MuseumId", sql.Int, museumId)
        .input("VisitDate", sql.Date, visitDate);

    // Sessions with DaysOfWeek (e.g. 5-7 PM = '3,6') only run on those weekdays
    request.input("Dow", sql.VarChar(2), String(weekdayOf(visitDate)));
    const where = ["s.MuseumId = @MuseumId", "s.IsActive = 1",
        "(s.DaysOfWeek IS NULL OR ',' + s.DaysOfWeek + ',' LIKE '%,' + @Dow + ',%')"];

    // Robot tours use the robot slots; regular and self-guided share the walk-in slots
    if (tourType === "robot") {
        where.push("s.RobotId IS NOT NULL", "r.Status <> 'maintenance'");
    } else {
        where.push("s.RobotId IS NULL");
    }
    if (time) {
        request.input("Time", sql.VarChar(5), time);
        where.push("s.StartTime = CAST(@Time AS time)");
    }

    const result = await request.query(`
        SELECT s.Id, s.RobotId, s.Capacity, s.Price,
               CONVERT(varchar(5), s.StartTime, 108) AS StartTime,
               CONVERT(varchar(5), s.EndTime, 108) AS EndTime,
               ISNULL(SUM(b.NumPeople), 0) AS Booked
        FROM TourSlots s
        LEFT JOIN Robots r ON r.Id = s.RobotId
        LEFT JOIN Bookings b ${lock ? "WITH (UPDLOCK, HOLDLOCK)" : ""}
               ON b.SlotId = s.Id
              AND b.VisitDate = @VisitDate
              AND b.BookingStatus IN ${ACTIVE_STATUSES}
        WHERE ${where.join(" AND ")}
        GROUP BY s.Id, s.RobotId, s.Capacity, s.Price, s.StartTime, s.EndTime
        ORDER BY s.StartTime, s.Id
    `);

    // Remaining = places left for a group (trip max 8); RemainingSingle = places left for one person (trip max 5).
    // null = unlimited (regular / self-guided).
    return result.recordset.map(s => ({
        ...s,
        Remaining: s.RobotId ? Math.max(Math.max(MAX_GROUP_SIZE, s.Capacity) - s.Booked, 0) : null,
        RemainingSingle: s.RobotId ? Math.max(s.Capacity - s.Booked, 0) : null
    }));
}

async function getBookingForUser(pool, bookingId, userId) {
    const result = await pool.request()
        .input("Id", sql.Int, bookingId)
        .input("UserId", sql.Int, userId)
        .query(`${BOOKING_SELECT} WHERE b.Id = @Id AND b.UserId = @UserId`);
    return result.recordset[0];
}

// ---------- routes ----------

// availability is public (no login): the booking screen can show times/prices before sign-in
// GET /api/bookings/availability?museumId=1&date=2026-12-01&tourType=regular|self_guided|robot
// -> what the booking screen needs: prices, languages and times with places left
// GET /api/bookings/countries  (public) -> country list for the "Nationality" dropdown in Contact Details
router.get("/countries", (req, res) => res.json({ countries: COUNTRIES }));

router.get("/availability", async (req, res) => {
    try {
        const museumId = Number(req.query.museumId ?? req.query.landmarkId); // a landmark id works too
        // Accept ?date= or ?visitDate= (same name as the POST body)
        const date = String(req.query.date || req.query.visitDate || "").trim();
        const tourType = req.query.tourType || "regular";

        if (!Number.isInteger(museumId)) {
            return res.status(400).json({ message: "museumId is required" });
        }
        if (!TOUR_TYPES.includes(tourType)) {
            return res.status(400).json({ message: `tourType must be one of: ${TOUR_TYPES.join(", ")}` });
        }
        const dateError = validateVisitDate(date);
        if (dateError) {
            return res.status(400).json({ message: dateError });
        }

        const pool = await poolPromise;
        const museum = await pool.request()
            .input("Id", sql.Int, museumId)
            .query("SELECT Id, Name, Type FROM Museums WHERE Id = @Id AND IsActive = 1");
        if (museum.recordset.length === 0) {
            return res.status(404).json({ message: "Museum not found" });
        }
        if (tourType === "robot" && museum.recordset[0].Type === "landmark") {
            return res.status(400).json({ message: "Robot tours are only available in museums. Choose regular or self_guided", field: "tourType" });
        }

        const ticketTypes = await pool.request()
            .input("MuseumId", sql.Int, museumId)
            .input("TourType", sql.NVarChar(20), tourType)
            .query(`
                SELECT Id, Name, Price, ChildPrice, StudentPrice, Nationality FROM TicketTypes
                WHERE MuseumId = @MuseumId AND IsActive = 1 AND TourType = @TourType AND IsStudent = 0
            `);

        // { adult, child, student } per person for one nationality (null = not sold)
        const pricesFor = nationality => {
            const t = ticketTypes.recordset.find(x => x.Nationality === nationality);
            if (!t) return null;
            const adult = Number(t.Price);
            return {
                adult,
                child: t.ChildPrice == null ? halfUp10(adult) : Number(t.ChildPrice),
                student: t.StudentPrice == null ? halfUp10(adult) : Number(t.StudentPrice)
            };
        };
        const priceTable = Object.fromEntries(NATIONALITIES.map(n => [n.code, pricesFor(n.code)]));

        const slots = await getSlots(pool, { museumId, visitDate: date, tourType });

        // Group by start time. A booking must fit in ONE slot (one robot),
        // so "remaining" is the most places left in any single slot at that time.
        const byTime = new Map();
        for (const s of slots) {
            const current = byTime.get(s.StartTime);
            if (!current || s.Remaining > current.remaining) {
                byTime.set(s.StartTime, {
                    time: s.StartTime,
                    label: toTimeLabel(s.StartTime),
                    endTime: s.EndTime,
                    rangeLabel: `${toTimeLabel(s.StartTime)} - ${toTimeLabel(s.EndTime)}`, // "09:00 AM - 11:00 AM"
                    remaining: s.Remaining,             // a group (2+ people) can book up to this
                    remainingSingle: s.RemainingSingle, // 1 person can book only if this > 0
                    extraPrice: Number(s.Price)
                });
            }
        }

        const times = [...byTime.values()].map(t => ({
            ...t,
            available: (t.remaining === null || t.remaining > 0) && !isTimeInPast(date, t.time)
        }));

        res.json({
            museum: { id: museum.recordset[0].Id, name: museum.recordset[0].Name, type: museum.recordset[0].Type },
            date,
            tourType,
            // null = unlimited
            maxPeople: tourType === "robot"
                ? Math.min(MAX_GROUP_SIZE, Math.max(0, ...times.map(t => t.remaining)))
                : MAX_GROUP_SIZE,
            // most people in one booking (the +/- counters must not go above it)
            maxGroupSize: MAX_GROUP_SIZE,
            // robot trip: single-person bookings stop at this many people (groups go up to maxGroupSize)
            sharedCapacity: tourType === "robot" ? Math.max(0, ...slots.map(s => s.Capacity)) : null,
            visitorTypes: VISITOR_TYPES,
            paymentMethods: PAYMENT_METHODS,
            nationalities: NATIONALITIES,
            // visitor's country list for "Contact Details" (send one as contact.nationality)
            countries: COUNTRIES,
            // price per person: priceTable[nationality][visitorType]
            priceTable,
            // old shape (kept for apps already using it)
            prices: {
                egyptian: priceTable.egyptian?.adult ?? null,
                egyptianStudent: priceTable.egyptian?.student ?? null,
                foreigner: priceTable.foreigner?.adult ?? null,
                expatriate: priceTable.expatriate?.adult ?? null
            },
            languages: TOUR_LANGUAGES,
            languageRequired: LANGUAGE_REQUIRED.includes(tourType),
            currency: "EGP",
            times
        });
    } catch (error) {
        console.error("Availability error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// everything below requires login
router.use(authenticateToken);

// POST /api/bookings
// body: { museumId, visitDate, time, tourType, nationality, tourLanguage, visitors, paymentMethod, contact }
//   tourType:      regular | self_guided | robot
//   nationality:   egyptian | foreigner ("Other Nationality") | expatriate
//   visitors:      { adult, child, student } (1..8 in total), each type has its own price
//                  (old way still works: numPeople + isStudent)
//   paymentMethod: cash | card | wallet | instapay | apple_pay (default cash; "applepay", "Apple Pay", "Visa" also accepted)
//   contact:       { name, phone, email, nationality (country, e.g. "Kuwait (الكويت)") } optional (step "Contact Details"); the ticket email goes to contact.email
router.post("/", async (req, res) => {
    try {
        const { visitDate, tourLanguage, tourType } = req.body || {};
        const nationality = normalizeNationality(req.body?.nationality);
        const museumId = Number(req.body?.museumId ?? req.body?.landmarkId); // a landmark id works too
        const isStudent = req.body?.isStudent === true || req.body?.isStudent === "true";
        const time = req.body?.time;

        // Visitors: { adult, child, student } counts (like the +/- screen), or the old numPeople (+ isStudent)
        let visitors;
        if (req.body?.visitors !== undefined && req.body?.visitors !== null) {
            const v = req.body.visitors;
            if (typeof v !== "object" || Array.isArray(v)) {
                return res.status(400).json({ message: "visitors must be an object like { adult: 2, child: 1, student: 0 }" });
            }
            visitors = {};
            for (const type of [...VISITOR_TYPES, "senior"]) {
                const n = v[type] === undefined || v[type] === null || v[type] === "" ? 0 : Number(v[type]);
                if (!Number.isInteger(n) || n < 0) {
                    return res.status(400).json({ message: `visitors.${type} must be 0 or more` });
                }
                visitors[type] = n;
            }
            visitors.adult += visitors.senior; // seniors pay the adult price
            delete visitors.senior;
        } else {
            const n = req.body?.numPeople === undefined ? 1 : Number(req.body.numPeople);
            visitors = isStudent ? { adult: 0, child: 0, student: n } : { adult: n, child: 0, student: 0 };
        }
        const numPeople = visitors.adult + visitors.child + visitors.student;
        if (req.body?.visitors && req.body.numPeople !== undefined && Number(req.body.numPeople) !== numPeople) {
            return res.status(400).json({ message: `numPeople (${req.body.numPeople}) does not match the visitors total (${numPeople})` });
        }

        // Payment method chosen before confirming (paying itself happens later -> paymentStatus "pending")
        let paymentMethod = "cash";
        if (req.body?.paymentMethod !== undefined && req.body?.paymentMethod !== null && req.body?.paymentMethod !== "") {
            paymentMethod = normalizePaymentMethod(req.body.paymentMethod);
            if (!paymentMethod) {
                return res.status(400).json({ message: "Invalid paymentMethod", paymentMethods: PAYMENT_METHODS });
            }
        }

        // Contact details (optional): { name, phone, email, nationality }
        // nationality = the visitor's country from the web list, e.g. "Egypt (مصر)" / "Kuwait (الكويت)" -> stored as "Egypt" / "Kuwait".
        // (The ticket price still uses the booking's own "nationality": egyptian | foreigner | expatriate.)
        const c = req.body?.contact && typeof req.body.contact === "object" ? req.body.contact : {};
        const clean = (value, max) => (value === undefined || value === null || String(value).trim() === "" ? null : String(value).trim().slice(0, max));
        const rawCountry = clean(c.nationality ?? c.country, 100);
        // Phone: full "+201012345678", or the code chosen from the list (dialCode "+20") + the local number ("01012345678")
        let phone = clean(c.phone, 30);
        const dialCode = clean(c.dialCode ?? c.phoneCode ?? c.countryCode, 6);
        if (phone && dialCode && !phone.startsWith("+") && !phone.startsWith("00")) {
            if (!/^\+?\d{1,4}$/.test(dialCode)) {
                return res.status(400).json({ message: "contact.dialCode must look like +20", field: "contact.dialCode" });
            }
            phone = "+" + dialCode.replace("+", "") + phone.replace(/^0+/, "");
        }
        const contact = {
            name: clean(c.name, 100), phone: phone ? phone.slice(0, 30) : null, email: clean(c.email, 255),
            country: normalizeCountry(rawCountry)
        };
        if (contact.email && !EMAIL_RE.test(contact.email)) {
            return res.status(400).json({ message: "contact.email is not a valid email", field: "contact.email" });
        }
        if (contact.phone && !PHONE_RE.test(contact.phone)) {
            return res.status(400).json({ message: "contact.phone is not a valid phone number", field: "contact.phone" });
        }

        if (!Number.isInteger(museumId)) {
            return res.status(400).json({ message: "museumId is required" });
        }
        if (!TOUR_TYPES.includes(tourType)) {
            return res.status(400).json({ message: `tourType must be one of: ${TOUR_TYPES.join(", ")}` });
        }
        if (!nationality) {
            return res.status(400).json({ message: `nationality must be one of: ${NATIONALITIES.map(n => n.code).join(", ")}`, nationalities: NATIONALITIES });
        }
        const dateError = validateVisitDate(visitDate);
        if (dateError) {
            return res.status(400).json({ message: dateError });
        }
        if (!isValidTimeString(time)) {
            return res.status(400).json({ message: "time must be in HH:MM format, e.g. 09:00" });
        }
        if (isTimeInPast(visitDate, time)) {
            return res.status(400).json({ message: "This time has already passed" });
        }
        if (!Number.isInteger(numPeople) || numPeople < 1) {
            return res.status(400).json({ message: "numPeople must be at least 1" });
        }
        if (numPeople > MAX_GROUP_SIZE) {
            return res.status(400).json({ message: `One booking can be for up to ${MAX_GROUP_SIZE} people`, maxGroupSize: MAX_GROUP_SIZE });
        }

        // Language: required for robot / self-guided, optional for regular
        let language = null;
        if (tourLanguage !== undefined && tourLanguage !== null && tourLanguage !== "") {
            language = normalizeLanguage(tourLanguage);
            if (!language) {
                return res.status(400).json({ message: "Invalid tourLanguage", languages: TOUR_LANGUAGES });
            }
        } else if (LANGUAGE_REQUIRED.includes(tourType)) {
            return res.status(400).json({
                message: "tourLanguage is required for this ticket type",
                languages: TOUR_LANGUAGES
            });
        }

        const pool = await poolPromise;

        const ticketResult = await pool.request()
            .input("MuseumId", sql.Int, museumId)
            .input("TourType", sql.NVarChar(20), tourType)
            .input("Nationality", sql.NVarChar(20), nationality)
            .query(`
                SELECT TOP 1 t.Id, t.Name, t.Price, t.ChildPrice, t.StudentPrice, m.Name AS MuseumName
                FROM TicketTypes t
                JOIN Museums m ON m.Id = t.MuseumId AND m.IsActive = 1
                WHERE t.MuseumId = @MuseumId AND t.IsActive = 1
                  AND t.TourType = @TourType AND t.Nationality = @Nationality AND t.IsStudent = 0
            `);
        if (ticketResult.recordset.length === 0) {
            if (tourType === "robot") {
                return res.status(400).json({ message: "Robot tours are only available in museums. Choose regular or self_guided", field: "tourType" });
            }
            return res.status(404).json({ message: "This ticket is not available for this museum" });
        }
        const ticket = ticketResult.recordset[0];
        const ticketTypeId = ticket.Id;

        const transaction = new sql.Transaction(pool);
        await transaction.begin();

        try {
            const slots = await getSlots(transaction, { museumId, visitDate, tourType, time, lock: true });

            if (slots.length === 0) {
                await transaction.rollback();
                return res.status(400).json({ message: "No tour at this time for this museum" });
            }

            const slot = tourType === "robot"
                ? slots.find(s => placesFor(s, numPeople) >= numPeople)
                : slots[0]; // unlimited
            if (!slot) {
                await transaction.rollback();
                const maxRemaining = Math.max(...slots.map(s => placesFor(s, numPeople)));
                const groupRemaining = Math.max(...slots.map(s => s.Remaining));
                return res.status(409).json({
                    message: maxRemaining > 0
                        ? `Only ${maxRemaining} place(s) left at this time`
                        : numPeople === 1 && groupRemaining > 0
                            ? `This time is full for single visitors (only groups of 2+ can still book, up to ${groupRemaining})`
                            : "This time is fully booked",
                    remaining: maxRemaining
                });
            }

            const adultPrice = Number(ticket.Price);
            const childPrice = ticket.ChildPrice == null ? halfUp10(adultPrice) : Number(ticket.ChildPrice);
            const studentPrice = ticket.StudentPrice == null ? halfUp10(adultPrice) : Number(ticket.StudentPrice);
            const totalPrice = visitors.adult * adultPrice + visitors.child * childPrice
                + visitors.student * studentPrice + numPeople * Number(slot.Price);

            const inserted = await transaction.request()
                .input("UserId", sql.Int, req.user.id)
                .input("SlotId", sql.Int, slot.Id)
                .input("MuseumId", sql.Int, museumId)
                .input("TicketTypeId", sql.Int, ticketTypeId)
                .input("TourType", sql.NVarChar(20), tourType)
                .input("TourLanguage", sql.NVarChar(10), language)
                .input("QrCode", sql.NVarChar(64), generateQrCode())
                .input("NumPeople", sql.Int, numPeople)
                .input("TotalPrice", sql.Decimal(10, 2), totalPrice)
                .input("VisitDate", sql.Date, visitDate)
                .input("PaymentMethod", sql.NVarChar(20), paymentMethod)
                .input("Adults", sql.Int, visitors.adult)
                .input("Children", sql.Int, visitors.child)
                .input("Students", sql.Int, visitors.student)
                .input("ContactName", sql.NVarChar(100), contact.name)
                .input("ContactPhone", sql.NVarChar(30), contact.phone)
                .input("ContactEmail", sql.NVarChar(255), contact.email)
                .input("ContactCountry", sql.NVarChar(100), contact.country)
                .query(`
                    INSERT INTO Bookings
                        (UserId, SlotId, MuseumId, TicketTypeId, TourType, TourLanguage,
                         QrCode, NumPeople, TotalPrice, VisitDate, PaymentMethod, Adults, Children, Seniors, Students,
                         ContactName, ContactPhone, ContactEmail, ContactCountry)
                    OUTPUT INSERTED.Id
                    VALUES
                        (@UserId, @SlotId, @MuseumId, @TicketTypeId, @TourType, @TourLanguage,
                         @QrCode, @NumPeople, @TotalPrice, @VisitDate, @PaymentMethod, @Adults, @Children, 0, @Students,
                         @ContactName, @ContactPhone, @ContactEmail, @ContactCountry)
                `);

            await transaction.request()
                .input("UserId", sql.Int, req.user.id)
                .input("Title", sql.NVarChar(200), "Booking received")
                .input("Body", sql.NVarChar(1000),
                    `Your ${{ robot: "robot tour", self_guided: "self-guided visit", regular: "visit" }[tourType]} at ${ticket.MuseumName} on ${visitDate} at ${toTimeLabel(time)} is booked. Pay at the museum (${paymentMethod}) to confirm it.`)
                .query("INSERT INTO Notifications (UserId, Title, Body) VALUES (@UserId, @Title, @Body)");

            await transaction.commit();

            const booking = await getBookingForUser(pool, inserted.recordset[0].Id, req.user.id);
            res.status(201).json({
                message: "Booking created successfully",
                booking: formatBooking(req, booking)
            });

            // Email the QR ticket in the background (a mail problem never fails the booking)
            require("./tickets").emailTicket(req, booking.Id, req.user.id)
                .catch(err => console.error("Ticket email error:", err.message));
        } catch (error) {
            await transaction.rollback().catch(() => {});
            throw error;
        }
    } catch (error) {
        console.error("Create booking error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// GET /api/bookings?status=upcoming|completed|cancelled&tourType=regular|self_guided|robot
// -> "My bookings"
router.get("/", async (req, res) => {
    try {
        const { status, tourType } = req.query;
        const statuses = ["upcoming", "completed", "cancelled"];

        if (status && !statuses.includes(status)) {
            return res.status(400).json({ message: `status must be one of: ${statuses.join(", ")}` });
        }
        if (tourType && !TOUR_TYPES.includes(tourType)) {
            return res.status(400).json({ message: `tourType must be one of: ${TOUR_TYPES.join(", ")}` });
        }

        const pool = await poolPromise;
        const request = pool.request()
            .input("UserId", sql.Int, req.user.id)
            .input("Today", sql.Date, todayString());

        const where = ["b.UserId = @UserId"];
        if (status === "upcoming") {
            where.push("b.BookingStatus IN ('pending', 'confirmed') AND b.VisitDate >= @Today");
        }
        if (status === "completed") {
            where.push("(b.BookingStatus = 'completed' OR (b.BookingStatus IN ('pending', 'confirmed') AND b.VisitDate < @Today))");
        }
        if (status === "cancelled") {
            where.push("b.BookingStatus = 'cancelled'");
        }
        if (tourType) {
            request.input("TourType", sql.NVarChar(20), tourType);
            where.push("b.TourType = @TourType");
        }

        const order = status === "upcoming" ? "b.VisitDate ASC, s.StartTime ASC" : "b.VisitDate DESC, s.StartTime DESC";
        const result = await request.query(`${BOOKING_SELECT} WHERE ${where.join(" AND ")} ORDER BY ${order}`);

        const bookings = result.recordset.map(row => formatBooking(req, row));
        res.json({ count: bookings.length, bookings });
    } catch (error) {
        console.error("List bookings error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// GET /api/bookings/:id
router.get("/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) {
            return res.status(400).json({ message: "Invalid booking id" });
        }

        const pool = await poolPromise;
        const booking = await getBookingForUser(pool, id, req.user.id);
        if (!booking) {
            return res.status(404).json({ message: "Booking not found" });
        }

        res.json(formatBooking(req, booking));
    } catch (error) {
        console.error("Get booking error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

// PATCH /api/bookings/:id/cancel
router.patch("/:id/cancel", async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) {
            return res.status(400).json({ message: "Invalid booking id" });
        }

        const pool = await poolPromise;
        const booking = await getBookingForUser(pool, id, req.user.id);
        if (!booking) {
            return res.status(404).json({ message: "Booking not found" });
        }
        if (booking.BookingStatus === "cancelled") {
            return res.status(400).json({ message: "Booking is already cancelled" });
        }
        if (booking.BookingStatus === "completed" || booking.QrStatus === "used") {
            return res.status(400).json({ message: "This booking was already used" });
        }
        if (booking.VisitDate < todayString()) {
            return res.status(400).json({ message: "Past bookings cannot be cancelled" });
        }

        await pool.request()
            .input("Id", sql.Int, id)
            .query(`
                UPDATE Bookings
                SET BookingStatus = 'cancelled', QrStatus = 'expired', CancelledAt = SYSUTCDATETIME()
                WHERE Id = @Id
            `);

        await pool.request()
            .input("UserId", sql.Int, req.user.id)
            .input("Title", sql.NVarChar(200), "Booking cancelled")
            .input("Body", sql.NVarChar(1000), `Your booking at ${booking.MuseumName} on ${booking.VisitDate} was cancelled.`)
            .query("INSERT INTO Notifications (UserId, Title, Body) VALUES (@UserId, @Title, @Body)");

        const updated = await getBookingForUser(pool, id, req.user.id);
        res.json({ message: "Booking cancelled successfully", booking: formatBooking(req, updated) });
    } catch (error) {
        console.error("Cancel booking error:", error.message);
        res.status(500).json({ message: "Internal server error" });
    }
});

module.exports = router;
