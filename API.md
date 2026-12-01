# Athar API

Base URL: `http://<server>:3000`
Logged-in requests send: `Authorization: Bearer <token>` (from `POST /api/auth/login`).

## Setup
```
npm run init-db   # creates all tables (ERD) + seeds museums, ticket types, robots, time slots
npm run dev
```
`.env`: `JWT_SECRET`, `ROBOT_API_KEY` (key the robots send), optional `PUBLIC_BASE_URL` (e.g. `https://api.athar.com`) to force image URLs.

## Images
Stored in the DB as paths (`/uploads/museums/gem-1.jpg`), returned as full URLs built from the
server address the app called (localhost / ngrok / hosting), so they work after deploying.
Put image files in `uploads/museums/` with the seeded names, or upload them (admin). A missing file returns a placeholder PNG.

## Connecting from Flutter
- Phone on the same Wi-Fi: `http://<PC IP>:3000` (allow Node.js / port 3000 in Windows Firewall; Android needs `android:usesCleartextTraffic="true"` for http).
- Or `ngrok http 3000` → use the https URL, and send header `ngrok-skip-browser-warning: true` on every request.

## Museums
| | |
|---|---|
| `GET /api/museums?city=&category=&search=` | list |
| `GET /api/museums/:id` | details + `imageList` (with ids) + `ticketTypes` (9: `tourType`, `nationality`, `isStudent`, `price`) |
| `POST /api/museums/:id/images` (admin/staff) | body = raw image file with `Content-Type: image/jpeg|png|webp`, **or** JSON `{ "imageUrl": "https://..." }` |
| `DELETE /api/museums/:id/images/:imageId` (admin/staff) | |

Make a user admin: `UPDATE Users SET Role = 'admin' WHERE Email = '...'` then log in again.

## Home
`GET /api/home` (token optional) → `user`, `upcomingBooking`, `upcomingBookingsCount`, `unreadNotifications`, `featured`, `cities`, `categories`, `museums`.

## Booking (login required)
Matches the app's booking screen:

| App field | API field | Values |
|---|---|---|
| Choose Ticket Type | `tourType` | `regular` (Regular Ticket) · `robot` (Ticket with Robot) · `self_guided` (Self-Guided Ticket) |
| Choose a Museum | `museumId` | from `GET /api/museums` |
| Choose Visit Date | `visitDate` | `YYYY-MM-DD` (today … +90 days) |
| Select Time | `time` | `"09:00"` from `availability.times[].time` (show `label`, e.g. `09:00 AM`) |
| Tour Language | `tourLanguage` | `ar` `en` `fr` `de` `es` `it` — **required for `robot` and `self_guided`**, optional for `regular` |
| Nationality | `nationality` | `egyptian` · `foreigner` |
| Are you a Student | `isStudent` | `true/false` — **Egyptians only** (hide it when foreigner) |
| (optional) | `numPeople` | default `1` |

Each museum has 9 prices: tour type × (Egyptian / Egyptian student / Foreigner).
Robot slots hold max **5 people**. Regular and self-guided have **no limit** (`remaining` and `maxPeople` are `null`).
Each booking gets a unique `qrCode` — show it as a QR image.

1. `GET /api/bookings/availability?museumId=1&date=2026-12-01&tourType=regular|self_guided|robot`
   ```json
   { "prices": { "egyptian": 200, "egyptianStudent": 100, "foreigner": 1200 },
     "languages": [{ "code": "ar", "name": "العربية" }, ...],
     "languageRequired": false, "maxPeople": null, "currency": "EGP",
     "times": [{ "time": "09:00", "label": "09:00 AM", "endTime": "10:00", "remaining": null, "available": true }] }
   ```
2. `POST /api/bookings`
   ```json
   { "museumId": 1, "visitDate": "2026-12-01", "time": "09:00",
     "tourType": "robot", "nationality": "egyptian", "isStudent": true, "tourLanguage": "en" }
   ```
   `201` → `{ booking }` · `409` = time full · `400` = validation message.
3. `GET /api/bookings?status=upcoming|completed|cancelled&tourType=regular|self_guided|robot` — my bookings
4. `GET /api/bookings/:id`
5. `PATCH /api/bookings/:id/cancel`

Booking fields: `id`, `tourType`, `nationality`, `isStudent`, `status` (upcoming/completed/cancelled), `museum { id, name, city, address, image }`, `visitDate`, `startTime`, `endTime`, `ticketType { id, name, price }`, `numPeople`, `tourLanguage`, `robot`, `totalPrice`, `currency`, `qrCode`, `qrStatus` (unused/used/expired).

## Notifications (login required)
`GET /api/notifications` · `PATCH /api/notifications/:id/read` · `PATCH /api/notifications/read-all`

## Robot (header `x-robot-key: <ROBOT_API_KEY>`)
| | |
|---|---|
| `POST /api/robot/scan` `{ robotId, qrCode }` | checks the QR, marks it used, starts a tour, returns visitor name, people, language, slot and route stops |
| `PATCH /api/robot/tours/:id/end` `{ robotId }` | tour + booking completed, robot available |
| `POST /api/robot/heartbeat` `{ robotId, batteryLevel, voltage, current, isCharging, x, y, tourId }` | live status → `Robots` + `RobotTracking` |

Scan errors return a `code`: `INVALID_QR`, `WRONG_MUSEUM`, `NOT_ROBOT_TOUR`, `CANCELLED`, `ALREADY_USED`, `EXPIRED`, `NOT_TODAY`.
