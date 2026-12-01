// OpenAPI 3 description of the Athar API, served at /api-docs (JSON) and /docs (Swagger UI).
// Keep it in sync when endpoints change.

const errorResponse = (description, example) => ({
    description,
    content: { "application/json": { schema: { $ref: "#/components/schemas/Error" }, example: { message: example } } }
});

const auth = [{ bearerAuth: [] }];

module.exports = function buildSpec(serverUrl) {
    return {
        openapi: "3.0.3",
        info: {
            title: "Athar API",
            version: "1.0.0",
            description:
                "API for the Athar museum app.\n\n" +
                "**Every request** must send the header `ngrok-skip-browser-warning: true` (while the server runs through ngrok).\n\n" +
                "Endpoints marked with a lock need `Authorization: Bearer <token>` — get the token from `POST /api/auth/login` (valid 30 days).\n\n" +
                "All prices are in EGP. Dates are `YYYY-MM-DD`, times are `HH:MM` (24h)."
        },
        servers: [{ url: serverUrl }],
        tags: [
            { name: "Auth" },
            { name: "Home & Museums" },
            { name: "Booking" },
            { name: "Notifications" },
            { name: "Forgot password", description: "4-digit code sent by email. Flow: send-otp → verify-otp (gets resetToken) → reset-password." },
            { name: "Tickets", description: "The QR ticket is emailed automatically after every booking. This endpoint resends it." },
            { name: "Moderators", description: "Dashboard only. Owner account required." },
            { name: "Dashboard", description: "Owner, or a moderator with the matching page permission. A moderator tied to one museum only sees that museum." },
            { name: "Robot", description: "Used by the robot only (header `x-robot-key`), not by the app." }
        ],
        components: {
            securitySchemes: {
                bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
                robotKey: { type: "apiKey", in: "header", name: "x-robot-key" }
            },
            schemas: {
                Error: { type: "object", properties: { message: { type: "string" }, field: { type: "string", description: "Which input the error is about (when relevant)" } } },
                Moderator: {
                    type: "object",
                    properties: {
                        id: { type: "integer", example: 21 },
                        name: { type: "string", example: "Ahmed Ali" },
                        email: { type: "string", example: "ahmed@example.com" },
                        role: { type: "string", example: "moderator" },
                        active: { type: "boolean", example: true },
                        permissions: { type: "array", items: { type: "string" }, example: ["dashboard", "bookings"] },
                        createdAt: { type: "string", format: "date-time" },
                        lastLogin: { type: "string", format: "date-time", nullable: true }
                    }
                },
                User: {
                    type: "object",
                    properties: {
                        id: { type: "integer", example: 1 },
                        name: { type: "string", example: "Menna" },
                        email: { type: "string", example: "menna@example.com" },
                        role: { type: "string", enum: ["owner", "moderator", "user"], description: "user = normal app/web account. owner/moderator = dashboard" },
                        active: { type: "boolean", example: true },
                        permissions: { type: "array", items: { type: "string", enum: ["dashboard", "museums", "artifacts", "robots", "bookings", "setting"] }, example: [], description: "Dashboard pages this account can open (owner: all, user: [])" },
                        avatarUrl: { type: "string", nullable: true }
                    }
                },
                MuseumCard: {
                    type: "object",
                    properties: {
                        id: { type: "integer", example: 1 },
                        name: { type: "string", example: "The Grand Egyptian Museum" },
                        city: { type: "string", example: "Giza" },
                        category: { type: "string", example: "Pharaonic" },
                        image: { type: "string", example: `${serverUrl}/uploads/museums/gem-1.jpg` },
                        startingPrice: { type: "number", example: 100 },
                        currency: { type: "string", example: "EGP" }
                    }
                },
                Museum: {
                    type: "object",
                    properties: {
                        id: { type: "integer", example: 1 },
                        type: { type: "string", enum: ["museum", "landmark"], example: "museum" },
                        name: { type: "string", example: "The Grand Egyptian Museum" },
                        description: { type: "string" },
                        address: { type: "string" },
                        city: { type: "string", example: "Giza" },
                        category: { type: "string", example: "Pharaonic" },
                        latitude: { type: "number", example: 29.9946 },
                        longitude: { type: "number", example: 31.1193 },
                        openingHours: { type: "string", example: "09:00 - 18:00" },
                        isFeatured: { type: "boolean" },
                        startingPrice: { type: "number", example: 100 },
                        currency: { type: "string", example: "EGP" },
                        images: {
                            type: "array",
                            items: { type: "string" },
                            example: [`${serverUrl}/uploads/museums/gem-1.jpg`, `${serverUrl}/uploads/museums/gem-2.jpg`]
                        }
                    }
                },
                TicketType: {
                    type: "object",
                    properties: {
                        id: { type: "integer" },
                        name: { type: "string", example: "Robot Tour - Egyptian" },
                        price: { type: "number", example: 300, description: "Adult" },
                        childPrice: { type: "number", example: 150 },
                        studentPrice: { type: "number", example: 150 },
                        tourType: { type: "string", enum: ["regular", "self_guided", "robot"] },
                        nationality: { type: "string", enum: ["egyptian", "foreigner", "expatriate"] },
                        isStudent: { type: "boolean" }
                    }
                },
                TimeSlot: {
                    type: "object",
                    properties: {
                        time: { type: "string", example: "09:00", description: "Send this value as `time` when booking" },
                        label: { type: "string", example: "09:00 AM" },
                        endTime: { type: "string", example: "11:00" },
                        rangeLabel: { type: "string", example: "09:00 AM - 11:00 AM", description: "Show this in the app (2-hour session)" },
                        remainingSingle: { type: "integer", nullable: true, example: 5, description: "Robot: 0 = a single person can no longer book this time (groups still can)" },
                        remaining: { type: "integer", nullable: true, example: 8, description: "Robot: places left for a group. null = unlimited" },
                        extraPrice: { type: "number", example: 0 },
                        available: { type: "boolean", description: "false = full or time already passed (disable it)" }
                    }
                },
                Booking: {
                    type: "object",
                    properties: {
                        id: { type: "integer", example: 1 },
                        tourType: { type: "string", enum: ["regular", "self_guided", "robot"] },
                        nationality: { type: "string", enum: ["egyptian", "foreigner", "expatriate"] },
                        isStudent: { type: "boolean" },
                        status: { type: "string", enum: ["upcoming", "completed", "cancelled"] },
                        museum: {
                            type: "object",
                            properties: {
                                id: { type: "integer" }, name: { type: "string" }, city: { type: "string" },
                                address: { type: "string" }, image: { type: "string" }
                            }
                        },
                        visitDate: { type: "string", example: "2026-12-01" },
                        startTime: { type: "string", example: "09:00" },
                        endTime: { type: "string", example: "10:00" },
                        ticketType: {
                            type: "object",
                            properties: { id: { type: "integer" }, name: { type: "string" }, price: { type: "number" } }
                        },
                        numPeople: { type: "integer", example: 3 },
                        visitors: { type: "object", properties: { adult: { type: "integer", example: 2 }, child: { type: "integer", example: 1 }, student: { type: "integer", example: 0 } } },
                        contact: { type: "object", nullable: true, properties: { name: { type: "string" }, phone: { type: "string" }, email: { type: "string" }, country: { type: "string", nullable: true, example: "Kuwait" } } },
                        bookingStatus: { type: "string", enum: ["pending", "confirmed", "completed", "cancelled"], description: "pending = not paid yet" },
                        paymentStatus: { type: "string", enum: ["pending", "paid", "refunded"] },
                        paymentMethod: { type: "string", nullable: true, enum: ["cash", "card", "wallet", "instapay", "apple_pay"] },
                        tourLanguage: { type: "string", nullable: true, example: "en" },
                        robot: {
                            type: "object", nullable: true,
                            properties: { id: { type: "integer" }, name: { type: "string", example: "Athar Robot 01" } }
                        },
                        totalPrice: { type: "number", example: 150 },
                        currency: { type: "string", example: "EGP" },
                        qrCode: { type: "string", example: "ATH-3E43D187A91C4B2F8D0E6A7B1C9D2E3F", description: "The ticket code (show it as text under the QR)" },
                        qrUrl: { type: "string", example: "https://your-server.example/t/ATH-3E43D187A91C4B2F8D0E6A7B1C9D2E3F", description: "Draw THIS as the QR image (qr_flutter). A phone camera opens the ticket page; the robot reads the code from it" },
                        qrStatus: { type: "string", enum: ["unused", "used", "expired"] },
                        createdAt: { type: "string", format: "date-time" },
                        cancelledAt: { type: "string", format: "date-time", nullable: true }
                    }
                },
                Notification: {
                    type: "object",
                    properties: {
                        id: { type: "integer" }, title: { type: "string", example: "Booking confirmed" },
                        body: { type: "string" }, isRead: { type: "boolean" }, createdAt: { type: "string", format: "date-time" }
                    }
                }
            }
        },
        paths: {
            "/api/auth/register": {
                post: {
                    tags: ["Auth"], summary: "Create an account",
                    requestBody: {
                        required: true,
                        content: { "application/json": { schema: {
                            type: "object", required: ["name", "email", "password"],
                            properties: {
                                name: { type: "string", example: "Menna" },
                                email: { type: "string", example: "menna@example.com" },
                                password: { type: "string", minLength: 8, example: "12345678" }
                            }
                        } } }
                    },
                    responses: {
                        201: { description: "Created", content: { "application/json": { example: { message: "User registered successfully" } } } },
                        400: errorResponse("Missing fields / short password", "Password must be at least 8 characters"),
                        409: errorResponse("Email already used", "Email already registered")
                    }
                }
            },
            "/api/auth/login": {
                post: {
                    tags: ["Auth"], summary: "Log in and get the token",
                    requestBody: {
                        required: true,
                        content: { "application/json": { schema: {
                            type: "object", required: ["email", "password"],
                            properties: { email: { type: "string", example: "menna@example.com" }, password: { type: "string", example: "12345678" } }
                        } } }
                    },
                    responses: {
                        200: {
                            description: "Logged in. Save `token` and send it as `Authorization: Bearer <token>`.",
                            content: { "application/json": { schema: {
                                type: "object",
                                properties: {
                                    message: { type: "string", example: "Login successful" },
                                    user: { $ref: "#/components/schemas/User" },
                                    token: { type: "string", example: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..." }
                                }
                            } } }
                        },
                        401: errorResponse("Wrong email or password", "Invalid email or password"),
                        403: errorResponse("Account disabled by the owner", "This account has been disabled")
                    }
                }
            },
            "/api/auth/profile": {
                get: {
                    tags: ["Auth"], summary: "Check the token", security: auth,
                    responses: { 200: { description: "Token is valid" }, 401: errorResponse("No token", "Access token required"), 403: errorResponse("Expired token", "Invalid or expired token") }
                }
            },
            "/api/auth/send-otp": {
                post: {
                    tags: ["Forgot password"], summary: "Email a 4-digit code (valid 5 minutes, new code every 30 s)",
                    requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["email"], properties: {
                        email: { type: "string", example: "user@mail.com" } } } } } },
                    responses: {
                        200: { description: "Code sent (the code is never in the response)", content: { "application/json": { example: { message: "OTP sent", expiresInMinutes: 5, resendAfterSeconds: 30 } } } },
                        400: errorResponse("Invalid email, or a Google account", "This account uses Google. Please use “Login with Google”"),
                        404: errorResponse("No account with this email (show it under the email field)", "No account found with this email"),
                        429: errorResponse("Asked again before 30 s (response has retryAfter seconds) or too many requests", "Please wait before requesting another code"),
                        502: errorResponse("Email could not be sent", "Could not send the email, please try again")
                    }
                }
            },
            "/api/auth/verify-otp": {
                post: {
                    tags: ["Forgot password"], summary: "Check the code → returns resetToken (valid 10 minutes, one use)",
                    requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["email", "code"], properties: {
                        email: { type: "string", example: "user@mail.com" },
                        code: { type: "string", example: "4821" } } } } } },
                    responses: {
                        200: { description: "Correct", content: { "application/json": { example: { verified: true, resetToken: "9f2c... (64 hex characters)", expiresInMinutes: 10 } } } },
                        400: { description: "Wrong or expired code", content: { "application/json": { examples: {
                            wrong: { value: { message: "Wrong code", field: "code", attemptsLeft: 2 } },
                            expired: { value: { message: "Code expired or not found", field: "code" } } } } } },
                        429: errorResponse("3 wrong attempts: the code is cancelled, ask for a new one", "Too many attempts, request a new code")
                    }
                }
            },
            "/api/auth/reset-password": {
                post: {
                    tags: ["Forgot password"], summary: "Set the new password (8–16 chars, a capital letter and a symbol)",
                    requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["email", "resetToken", "password"], properties: {
                        email: { type: "string", example: "user@mail.com" },
                        resetToken: { type: "string", description: "From the verify-otp response (valid 10 minutes, one use)" },
                        password: { type: "string", example: "NewPass1!" },
                        confirmPassword: { type: "string", example: "NewPass1!", description: "Optional. If sent it must equal password" } } } } } },
                    responses: {
                        200: { description: "Updated: the old password no longer works, log in with the new one", content: { "application/json": { example: { message: "Password updated" } } } },
                        400: errorResponse("Weak password (field: password), passwords do not match (field: confirmPassword), or token expired / already used", "Passwords do not match")
                    }
                }
            },
            "/api/tickets/send-qr": {
                post: {
                    tags: ["Tickets"], summary: "Email the booking QR ticket again to the logged-in user", security: auth,
                    requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["bookingId"], properties: {
                        bookingId: { type: "integer", example: 12 } } } } } },
                    responses: {
                        200: { description: "Sent", content: { "application/json": { example: { message: "QR sent", email: "user@mail.com" } } } },
                        400: errorResponse("Cancelled booking", "This booking is cancelled"),
                        404: errorResponse("Not your booking / not found", "Booking not found"),
                        429: errorResponse("More than 5 emails in 10 minutes", "Too many emails, please try again later"),
                        502: errorResponse("Email could not be sent", "Could not send the email, please try again")
                    }
                }
            },
            "/api/moderators": {
                get: {
                    tags: ["Moderators"], summary: "List moderators (owner only)", security: auth,
                    responses: {
                        200: { description: "Array of moderators (never includes passwords)", content: { "application/json": { schema: { type: "array", items: { $ref: "#/components/schemas/Moderator" } } } } },
                        403: errorResponse("Not the owner", "You do not have permission to do this")
                    }
                },
                post: {
                    tags: ["Moderators"], summary: "Add a moderator (owner only)", security: auth,
                    requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["name", "email", "password"], properties: {
                        name: { type: "string", example: "Ahmed Ali" },
                        email: { type: "string", example: "ahmed@example.com" },
                        password: { type: "string", example: "StrongPassword1!", description: "8+ characters" },
                        permissions: { type: "array", items: { type: "string", enum: ["dashboard", "museums", "artifacts", "robots", "bookings", "setting"] }, example: ["dashboard", "bookings"], description: "Default: [\"dashboard\"]" }
                    } } } } },
                    responses: {
                        201: { description: "Created", content: { "application/json": { schema: { type: "object", properties: { moderator: { $ref: "#/components/schemas/Moderator" } } } } } },
                        400: errorResponse("Missing / invalid data or unknown permission", "Name, email, and password are required"),
                        409: { description: "Email already used", content: { "application/json": { example: { message: "This email already has access", field: "email" } } } }
                    }
                }
            },
            "/api/moderators/{id}": {
                patch: {
                    tags: ["Moderators"], summary: "Edit / change permissions / disable or enable (owner only). Send only what changes; empty password keeps the old one", security: auth,
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: {
                        name: { type: "string" }, email: { type: "string" }, password: { type: "string" },
                        active: { type: "boolean", description: "false = blocked immediately (login and every request)" },
                        permissions: { type: "array", items: { type: "string" } }
                    } }, example: { active: false, permissions: ["dashboard", "robots", "bookings"] } } } },
                    responses: {
                        200: { description: "Updated", content: { "application/json": { schema: { type: "object", properties: { moderator: { $ref: "#/components/schemas/Moderator" } } } } } },
                        404: errorResponse("Not a moderator", "Moderator not found"),
                        409: { description: "Email already used", content: { "application/json": { example: { message: "This email already has access", field: "email" } } } }
                    }
                },
                delete: {
                    tags: ["Moderators"], summary: "Remove a moderator (owner only). Their access stops immediately", security: auth,
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    responses: { 200: { description: "Removed", content: { "application/json": { example: { ok: true } } } }, 404: errorResponse("Not a moderator", "Moderator not found") }
                }
            },
            "/api/admin/stats": {
                get: {
                    tags: ["Dashboard"], summary: "Numbers for the Dashboard page (page permission: dashboard)", security: auth,
                    parameters: [{ name: "museumId", in: "query", schema: { type: "integer" }, description: "Optional: one museum only (owner)" }],
                    responses: {
                        200: { description: "OK", content: { "application/json": { example: {
                            today: "2026-11-27", currency: "EGP", museumId: null,
                            totals: { bookings: 120, upcoming: 35, cancelled: 8, todayBookings: 12, todayVisitors: 30, bookedToday: 9, revenue: 54200, revenueThisMonth: 18300, users: 250 },
                            byTourType: [{ tourType: "regular", bookings: 70, people: 150, revenue: 21000 }, { tourType: "self_guided", bookings: 30, people: 60, revenue: 15000 }, { tourType: "robot", bookings: 20, people: 70, revenue: 18200 }],
                            byMuseum: [{ museumId: 1, name: "The Grand Egyptian Museum", bookings: 50, revenue: 30000 }],
                            last7Days: [{ date: "2026-11-21", bookings: 4, revenue: 1800 }],
                            robots: { total: 10, available: 7, busy: 2, charging: 1, maintenance: 0, offline: 0, toursToday: 5 },
                            recentBookings: ["…same shape as /api/admin/bookings items…"]
                        } } } },
                        403: errorResponse("No dashboard permission", "You do not have permission to do this")
                    }
                }
            },
            "/api/admin/bookings": {
                get: {
                    tags: ["Dashboard"], summary: "ALL visitors' bookings with filters + paging (page permission: bookings)", security: auth,
                    description: "Not the same as GET /api/bookings (that one is the logged-in user's own bookings, for the app). A moderator tied to one museum only sees that museum. In these dashboard responses `nationality` is the visitor's country (\"Egypt\", \"Japan\", ...; old bookings without a country show \"Egypt\" / \"Foreigner\" / \"Expatriate\"), and `nationalityCategory` is the price category (egyptian | foreigner | expatriate).",
                    parameters: [
                        { name: "status", in: "query", schema: { type: "string", enum: ["upcoming", "completed", "cancelled"] } },
                        { name: "paymentStatus", in: "query", schema: { type: "string", enum: ["pending", "paid", "refunded"] }, description: "Response also has paymentCounts { pending, paid, refunded } for the tabs" },
                        { name: "paymentMethod", in: "query", schema: { type: "string", enum: ["cash", "card", "wallet", "instapay", "apple_pay"] } },
                        { name: "tourType", in: "query", schema: { type: "string", enum: ["regular", "self_guided", "robot"] } },
                        { name: "museumId", in: "query", schema: { type: "integer" } },
                        { name: "date", in: "query", schema: { type: "string", example: "2026-11-27" }, description: "Visit date (exact)" },
                        { name: "from", in: "query", schema: { type: "string" }, description: "Visit date from (YYYY-MM-DD)" },
                        { name: "to", in: "query", schema: { type: "string" }, description: "Visit date to (YYYY-MM-DD)" },
                        { name: "search", in: "query", schema: { type: "string" }, description: "Visitor name, email, QR code, booking id, or contact name / phone / email / country" },
                        { name: "page", in: "query", schema: { type: "integer", default: 1 } },
                        { name: "limit", in: "query", schema: { type: "integer", default: 1000, maximum: 1000 }, description: "Default 1000 = all bookings in one page" }
                    ],
                    responses: {
                        200: { description: "OK", content: { "application/json": { example: {
                            total: 42, page: 1, limit: 20, totalPages: 3,
                            counts: { all: 50, upcoming: 30, completed: 12, cancelled: 8 },
                            bookings: [{ id: 12, tourType: "robot", status: "upcoming", visitDate: "2026-11-28", startTime: "11:00", numPeople: 2, totalPrice: 700, currency: "EGP", qrStatus: "unused",
                                museum: { id: 1, name: "The Grand Egyptian Museum" }, robot: { id: 1, name: "Horus-1" },
                                user: { id: 9, name: "Osama Omran", email: "visitor@mail.com" } }]
                        } } } },
                        400: errorResponse("Bad filter value", "status must be one of: upcoming, completed, cancelled"),
                        403: errorResponse("No bookings permission", "You do not have permission to do this")
                    }
                }
            },
            "/api/admin/bookings/{id}": {
                get: {
                    tags: ["Dashboard"], summary: "One booking with visitor info and robot tours (page permission: bookings)", security: auth,
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    responses: { 200: { description: "OK" }, 404: errorResponse("Not found", "Booking not found") }
                },
                patch: {
                    tags: ["Dashboard"], summary: "Change ONLY status, paymentStatus and paymentMethod (page permission: bookings). Other fields are ignored and listed in `ignored`. New bookings start pending. Confirmed = paid: send status confirmed OR paymentStatus paid (either one sets both) and the money counts in revenue. Cancelling / confirming notifies the visitor", security: auth,
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: {
                        status: { type: "string", enum: ["pending", "confirmed", "completed", "cancelled"] },
                        paymentStatus: { type: "string", enum: ["pending", "paid", "refunded"] },
                        paymentMethod: { type: "string", nullable: true, enum: ["cash", "card", "wallet", "instapay", "apple_pay"], description: "Labels like Visa / Apple Pay / Not set are accepted too (null or Not set = clear)" },
                        reason: { type: "string", description: "Optional, sent to the visitor when cancelling" }
                    } }, example: { status: "confirmed", paymentStatus: "paid" } } } },
                    responses: { 200: { description: "{ message, booking } (booking has bookingStatus + paymentStatus)" }, 400: errorResponse("Invalid value / cancelled booking can't be re-confirmed", "status must be one of: confirmed, completed, cancelled"), 404: errorResponse("Not found", "Booking not found") }
                }
            },
            "/api/admin/bookings/{id}/cancel": {
                patch: {
                    tags: ["Dashboard"], summary: "Cancel a visitor's booking (page permission: bookings). The visitor gets a notification", security: auth,
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    requestBody: { content: { "application/json": { schema: { type: "object", properties: { reason: { type: "string", example: "Robot maintenance" } } } } } },
                    responses: { 200: { description: "Cancelled" }, 400: errorResponse("Already cancelled / used", "Booking is already cancelled"), 404: errorResponse("Not found", "Booking not found") }
                }
            },
            "/api/admin/robots": {
                get: {
                    tags: ["Dashboard"], summary: "All robots with live status (page permission: robots)", security: auth,
                    parameters: [{ name: "museumId", in: "query", schema: { type: "integer" } }],
                    responses: { 200: { description: "OK", content: { "application/json": { example: [{
                        id: 1, name: "Horus-1", serialNumber: "ATH-R-001", status: "available", online: true, batteryLevel: 86, isCharging: false,
                        voltage: 24.1, current: 1.2, position: { x: 12.5, y: 4.2 }, lastSeenAt: "2026-11-27T10:15:00Z",
                        museum: { id: 1, name: "The Grand Egyptian Museum" }, toursToday: 3, currentTour: null
                    }] } } } }
                }
            },
            "/api/admin/robots/{id}": {
                get: {
                    tags: ["Dashboard"], summary: "One robot: status + last 20 tours + last 50 tracking points (page permission: robots)", security: auth,
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    responses: { 200: { description: "OK" }, 404: errorResponse("Not found", "Robot not found") }
                }
            },
            "/api/home": {
                get: {
                    tags: ["Home & Museums"], summary: "Everything the Home screen needs",
                    description: "Token is optional. With a token it also returns the user, their next booking and unread notifications.",
                    security: [{}, { bearerAuth: [] }],
                    responses: {
                        200: {
                            description: "OK",
                            content: { "application/json": { schema: {
                                type: "object",
                                properties: {
                                    isLoggedIn: { type: "boolean" },
                                    user: { allOf: [{ $ref: "#/components/schemas/User" }], nullable: true },
                                    upcomingBooking: { allOf: [{ $ref: "#/components/schemas/Booking" }], nullable: true },
                                    upcomingBookingsCount: { type: "integer" },
                                    unreadNotifications: { type: "integer" },
                                    featured: { type: "array", items: { $ref: "#/components/schemas/MuseumCard" }, description: "Feature Museums" },
                                    cities: { type: "array", items: { type: "object", properties: { name: { type: "string" }, count: { type: "integer" } } } },
                                    categories: { type: "array", items: { type: "string" } },
                                    museums: { type: "array", items: { $ref: "#/components/schemas/MuseumCard" }, description: "See All" }
                                }
                            } } }
                        }
                    }
                }
            },
            "/api/museums": {
                get: {
                    tags: ["Home & Museums"], summary: "List museums (search / filter)",
                    parameters: [
                        { name: "search", in: "query", schema: { type: "string" }, example: "egyptian" },
                        { name: "city", in: "query", schema: { type: "string" }, example: "Cairo" },
                        { name: "category", in: "query", schema: { type: "string" }, example: "Pharaonic" }
                    ],
                    responses: {
                        200: { description: "OK", content: { "application/json": { schema: {
                            type: "object",
                            properties: { count: { type: "integer", example: 20 }, museums: { type: "array", items: { $ref: "#/components/schemas/Museum" } } }
                        } } } }
                    }
                }
            },
            "/api/museums/{id}": {
                get: {
                    tags: ["Home & Museums"], summary: "One museum (details page)",
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" }, example: 1 }],
                    responses: {
                        200: { description: "Museum + its 9 ticket types. `tourTypes` = what can be booked here", content: { "application/json": { schema: {
                            allOf: [{ $ref: "#/components/schemas/Museum" }, {
                                type: "object",
                                properties: {
                                    tourTypes: { type: "array", items: { type: "string" }, example: ["regular", "self_guided", "robot"] },
                                    ticketTypes: { type: "array", items: { $ref: "#/components/schemas/TicketType" } }
                                }
                            }]
                        } } } },
                        404: errorResponse("Not found", "Museum not found")
                    }
                }
            },
            "/api/landmarks": {
                get: {
                    tags: ["Home & Museums"], summary: "List landmarks / archaeological sites (same shape and filters as /api/museums)",
                    description: "Pyramids, temples, citadels... Each item has `type: \"landmark\"`. Booking works exactly like a museum: call /api/bookings/availability and POST /api/bookings with the landmark id as `museumId` (or `landmarkId`). Landmarks have regular and self_guided tours only (no robot).",
                    parameters: [
                        { name: "search", in: "query", schema: { type: "string" }, example: "temple" },
                        { name: "city", in: "query", schema: { type: "string" }, example: "Luxor" },
                        { name: "category", in: "query", schema: { type: "string" }, example: "Pharaonic" }
                    ],
                    responses: {
                        200: { description: "OK", content: { "application/json": { schema: {
                            type: "object",
                            properties: { count: { type: "integer", example: 10 }, landmarks: { type: "array", items: { $ref: "#/components/schemas/Museum" } } }
                        } } } }
                    }
                }
            },
            "/api/landmarks/{id}": {
                get: {
                    tags: ["Home & Museums"], summary: "One landmark (details page): same shape as a museum, 6 ticket types (no robot)",
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" }, example: 21 }],
                    responses: {
                        200: { description: "Landmark + its ticket types. `tourTypes` = [\"regular\", \"self_guided\"]", content: { "application/json": { schema: {
                            allOf: [{ $ref: "#/components/schemas/Museum" }, {
                                type: "object",
                                properties: {
                                    tourTypes: { type: "array", items: { type: "string" }, example: ["regular", "self_guided"] },
                                    ticketTypes: { type: "array", items: { $ref: "#/components/schemas/TicketType" } }
                                }
                            }]
                        } } } },
                        404: errorResponse("Not found", "Landmark not found")
                    }
                }
            },
            "/api/bookings/countries": {
                get: {
                    tags: ["Bookings"],
                    summary: "Country list for the Nationality and phone-code dropdowns (Contact Details). Public, no token",
                    description: "Show `label` in the dropdown and send it (or `code` / `name`) as `contact.nationality`. It is saved as the English `name` and returned as `contact.country`. The same list is also in /availability as `countries`. Not used for the price.",
                    security: [],
                    responses: { 200: { description: "Countries", content: { "application/json": { example: { countries: [
                        { code: "EG", name: "Egypt", nameAr: "مصر", dialCode: "+20", label: "Egypt (مصر)" },
                        { code: "KW", name: "Kuwait", nameAr: "الكويت", dialCode: "+965", label: "Kuwait (الكويت)" },
                        { code: "BR", name: "Brazil", nameAr: "البرازيل", dialCode: "+55", label: "Brazil (البرازيل)" },
                        { code: "other", name: "Other", nameAr: "أخرى", dialCode: null, label: "Other" }
                    ] } } } } }
                }
            },
            "/api/bookings/availability": {
                get: {
                    tags: ["Booking"], summary: "Available times + prices + languages (call it before showing \"Select Time\"). No login needed",
                    parameters: [
                        { name: "museumId", in: "query", required: true, schema: { type: "integer" }, example: 1 },
                        { name: "date", in: "query", required: true, schema: { type: "string" }, example: "2026-12-01", description: "YYYY-MM-DD, today .. +90 days. You can also send it as visitDate" },
                        { name: "tourType", in: "query", required: true, schema: { type: "string", enum: ["regular", "self_guided", "robot"] }, example: "robot",
                          description: "Regular Ticket = regular, Ticket with Robot = robot, Self-Guided Ticket = self_guided" }
                    ],
                    responses: {
                        200: {
                            description: "OK",
                            content: { "application/json": {
                                schema: {
                                    type: "object",
                                    properties: {
                                        museum: { type: "object", properties: { id: { type: "integer" }, name: { type: "string" } } },
                                        date: { type: "string" },
                                        tourType: { type: "string" },
                                        maxPeople: { type: "integer", nullable: true, description: "Most people the app can book now (max 8)" },
                                        maxGroupSize: { type: "integer", description: "Max people in ONE booking (8). Limit the +/- counters to this" },
                                        sharedCapacity: { type: "integer", nullable: true, description: "Robot: single-person bookings stop when the trip has 5 people; group bookings (2+) fill it up to 8" },
                                        visitorTypes: { type: "array", items: { type: "string" }, example: ["adult", "child", "student"] },
                                        nationalities: { type: "array", items: { type: "object", properties: { code: { type: "string" }, name: { type: "string" } } }, description: "Buttons: Egyptian / Other Nationality / Expatriate" },
                                        priceTable: { type: "object", description: "Price per person: priceTable[nationality][adult|child|student]" },
                                        paymentMethods: { type: "array", items: { type: "object", properties: { code: { type: "string" }, name: { type: "string" } } } },
                                        prices: {
                                            type: "object", description: "Price per person",
                                            properties: { egyptian: { type: "number" }, egyptianStudent: { type: "number" }, foreigner: { type: "number" }, expatriate: { type: "number" } }
                                        },
                                        languages: { type: "array", items: { type: "object", properties: { code: { type: "string" }, name: { type: "string" } } } },
                                        languageRequired: { type: "boolean", description: "true for robot and self_guided" },
                                        currency: { type: "string" },
                                        times: { type: "array", items: { $ref: "#/components/schemas/TimeSlot" } }
                                    }
                                },
                                example: {
                                    museum: { id: 1, name: "The Grand Egyptian Museum" },
                                    date: "2026-12-01", tourType: "robot", maxPeople: 8, maxGroupSize: 8, sharedCapacity: 5, visitorTypes: ["adult", "child", "student"],
                                    nationalities: [{ code: "egyptian", name: "Egyptian" }, { code: "foreigner", name: "Other Nationality" }, { code: "expatriate", name: "Expatriate" }],
                                    priceTable: { egyptian: { adult: 300, child: 150, student: 150 }, foreigner: { adult: 2330, child: 1170, student: 1170 }, expatriate: { adult: 1170, child: 590, student: 590 } },
                                    paymentMethods: [{ code: "cash", name: "Cash at the museum" }, { code: "card", name: "Credit / debit card" }, { code: "wallet", name: "Mobile wallet (Vodafone Cash, ...)" }, { code: "instapay", name: "InstaPay" }, { code: "apple_pay", name: "Apple Pay" }],
                                    prices: { egyptian: 300, egyptianStudent: 150, foreigner: 2330, expatriate: 1170 },
                                    languages: [{ code: "ar", name: "العربية" }, { code: "en", name: "English" }, { code: "fr", name: "Français" },
                                        { code: "de", name: "Deutsch" }, { code: "es", name: "Español" }, { code: "it", name: "Italiano" }],
                                    languageRequired: true, currency: "EGP",
                                    times: [
                                        { time: "09:00", label: "09:00 AM", endTime: "11:00", rangeLabel: "09:00 AM - 11:00 AM", remaining: 8, remainingSingle: 5, extraPrice: 0, available: true },
                                        { time: "11:00", label: "11:00 AM", endTime: "13:00", rangeLabel: "11:00 AM - 01:00 PM", remaining: 0, remainingSingle: 0, extraPrice: 0, available: false },
                                        { time: "17:00", label: "05:00 PM", endTime: "19:00", rangeLabel: "05:00 PM - 07:00 PM", remaining: 8, remainingSingle: 5, extraPrice: 0, available: true, note: "only on Wednesday & Saturday" }
                                    ]
                                }
                            } }
                        },
                        400: errorResponse("Bad date / tourType", "visitDate cannot be in the past"),
                        404: errorResponse("Museum not found", "Museum not found")
                    }
                }
            },
            "/api/bookings": {
                post: {
                    tags: ["Booking"], summary: "Create a booking (regular / robot / self-guided)",
                    description: "One booking = up to 8 people (send `visitors`). Robot trip: group bookings (2+ people) share it up to 8 people in total (3 + 3 is fine); a single-person booking is accepted only while the trip has fewer than 5. Regular and self-guided times are unlimited. `paymentMethod` is chosen before confirming; the booking starts with paymentStatus pending. The response contains `qrCode` and `qrUrl`.",
                    security: auth,
                    requestBody: {
                        required: true,
                        content: { "application/json": {
                            schema: {
                                type: "object",
                                required: ["museumId", "visitDate", "time", "tourType", "nationality"],
                                properties: {
                                    museumId: { type: "integer", example: 1 },
                                    visitDate: { type: "string", example: "2026-12-01" },
                                    time: { type: "string", example: "09:00", description: "`time` from availability.times" },
                                    tourType: { type: "string", enum: ["regular", "self_guided", "robot"], example: "robot" },
                                    nationality: { type: "string", enum: ["egyptian", "foreigner", "expatriate"], example: "foreigner", description: "Other Nationality = foreigner" },
                                    isStudent: { type: "boolean", default: false, description: "Old way (with numPeople): all visitors are students. Use visitors.student instead" },
                                    tourLanguage: { type: "string", enum: ["ar", "en", "fr", "de", "es", "it"], example: "en", description: "Required for robot and self_guided" },
                                    visitors: { type: "object", description: "Counts from the Adult / Child / Student counters (total 1..8). Each has its own price (see priceTable)", properties: { adult: { type: "integer", example: 2 }, child: { type: "integer", example: 1 }, student: { type: "integer", example: 0 } } },
                                    contact: { type: "object", description: "Step 2 Contact Details (optional). The ticket email goes to contact.email", properties: { name: { type: "string", example: "Mona Ali" }, phone: { type: "string", example: "+201001234567", description: "Full number with the country code, or the local number together with dialCode" }, dialCode: { type: "string", example: "+20", description: "Optional. Phone country code picked from the list (countries[].dialCode). Joined with phone: \"+20\" + \"01001234567\" -> \"+201001234567\"" }, email: { type: "string", example: "mona@example.com" }, nationality: { type: "string", example: "Kuwait (الكويت)", description: "Visitor's country (any country). Saved as \"Kuwait\" and returned as contact.country. Not used for the price: the price uses the booking's nationality (egyptian / foreigner / expatriate)" } } },
                                    paymentMethod: { type: "string", enum: ["cash", "card", "wallet", "instapay", "apple_pay"], default: "cash", example: "card" },
                                    numPeople: { type: "integer", default: 1, minimum: 1, maximum: 8, description: "Old way: total only. Not needed when you send visitors" }
                                }
                            },
                            examples: {
                                robot: { summary: "Robot ticket", value: { museumId: 1, visitDate: "2026-12-01", time: "09:00", tourType: "robot", nationality: "foreigner", tourLanguage: "en", visitors: { adult: 2, child: 1, student: 0 }, paymentMethod: "card", contact: { name: "Mona Ali", phone: "+201001234567", email: "mona@example.com", nationality: "Kuwait (الكويت)" } } },
                                regular: { summary: "Regular ticket", value: { museumId: 1, visitDate: "2026-12-01", time: "11:00", tourType: "regular", nationality: "foreigner" } }
                            }
                        } }
                    },
                    responses: {
                        201: { description: "Booked", content: { "application/json": { schema: {
                            type: "object",
                            properties: { message: { type: "string", example: "Booking created successfully" }, booking: { $ref: "#/components/schemas/Booking" } }
                        } } } },
                        400: errorResponse("Validation error", "tourLanguage is required for this ticket type"),
                        401: errorResponse("No token", "Access token required"),
                        403: errorResponse("Expired token", "Invalid or expired token"),
                        404: errorResponse("Ticket not available", "This ticket is not available for this museum"),
                        409: {
                            description: "Robot time is full",
                            content: { "application/json": { examples: {
                                full: { value: { message: "This time is fully booked", remaining: 0 } },
                                partly: { value: { message: "Only 2 place(s) left at this time", remaining: 2 } }
                            } } }
                        }
                    }
                },
                get: {
                    tags: ["Booking"], summary: "My bookings", security: auth,
                    parameters: [
                        { name: "status", in: "query", schema: { type: "string", enum: ["upcoming", "completed", "cancelled"] } },
                        { name: "tourType", in: "query", schema: { type: "string", enum: ["regular", "self_guided", "robot"] } }
                    ],
                    responses: {
                        200: { description: "OK", content: { "application/json": { schema: {
                            type: "object",
                            properties: { count: { type: "integer" }, bookings: { type: "array", items: { $ref: "#/components/schemas/Booking" } } }
                        } } } }
                    }
                }
            },
            "/api/bookings/{id}": {
                get: {
                    tags: ["Booking"], summary: "One booking", security: auth,
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    responses: {
                        200: { description: "OK", content: { "application/json": { schema: { $ref: "#/components/schemas/Booking" } } } },
                        404: errorResponse("Not found", "Booking not found")
                    }
                }
            },
            "/api/bookings/{id}/cancel": {
                patch: {
                    tags: ["Booking"], summary: "Cancel an upcoming booking", security: auth,
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    responses: {
                        200: { description: "Cancelled", content: { "application/json": { schema: {
                            type: "object", properties: { message: { type: "string" }, booking: { $ref: "#/components/schemas/Booking" } }
                        } } } },
                        400: errorResponse("Already cancelled / used / past", "Booking is already cancelled"),
                        404: errorResponse("Not found", "Booking not found")
                    }
                }
            },
            "/api/notifications": {
                get: {
                    tags: ["Notifications"], summary: "My notifications", security: auth,
                    responses: { 200: { description: "OK", content: { "application/json": { schema: {
                        type: "object",
                        properties: {
                            count: { type: "integer" }, unreadCount: { type: "integer" },
                            notifications: { type: "array", items: { $ref: "#/components/schemas/Notification" } }
                        }
                    } } } } }
                }
            },
            "/api/notifications/{id}/read": {
                patch: {
                    tags: ["Notifications"], summary: "Mark one as read", security: auth,
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    responses: { 200: { description: "OK" }, 404: errorResponse("Not found", "Notification not found") }
                }
            },
            "/api/notifications/read-all": {
                patch: { tags: ["Notifications"], summary: "Mark all as read", security: auth, responses: { 200: { description: "OK" } } }
            },
            "/api/robot/scan": {
                post: {
                    tags: ["Robot"], summary: "Robot scans a booking QR and starts the tour", security: [{ robotKey: [] }],
                    requestBody: { required: true, content: { "application/json": { schema: {
                        type: "object", required: ["robotId", "qrCode"],
                        properties: { robotId: { type: "integer", example: 1 }, qrCode: { type: "string", description: "The scanned QR text: the code (ATH-...) or the ticket link (https://.../t/ATH-...), both work" } }
                    } } } },
                    responses: {
                        200: { description: "Tour started" },
                        400: { description: "NOT_ROBOT_TOUR | CANCELLED | NOT_TODAY" },
                        403: { description: "WRONG_MUSEUM" }, 404: { description: "INVALID_QR" },
                        402: { description: "NOT_PAID: booking not paid yet (pay at the museum desk first)" }, 409: { description: "ALREADY_USED" }, 410: { description: "EXPIRED" }
                    }
                }
            },
            "/api/robot/tours/{id}/end": {
                patch: {
                    tags: ["Robot"], summary: "Robot finished the tour", security: [{ robotKey: [] }],
                    parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
                    requestBody: { content: { "application/json": { schema: { type: "object", properties: { robotId: { type: "integer" } } } } } },
                    responses: { 200: { description: "Tour completed" } }
                }
            },
            "/api/robot/heartbeat": {
                post: {
                    tags: ["Robot"], summary: "Robot live status", security: [{ robotKey: [] }],
                    requestBody: { content: { "application/json": { schema: {
                        type: "object",
                        properties: {
                            robotId: { type: "integer" }, batteryLevel: { type: "integer" }, voltage: { type: "number" },
                            current: { type: "number" }, isCharging: { type: "boolean" }, x: { type: "number" }, y: { type: "number" }, tourId: { type: "integer" }
                        }
                    } } } },
                    responses: { 200: { description: "ok" } }
                }
            }
        }
    };
};
