require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const path = require("path");
const express = require("express");
const cors = require("cors");
const app = express();      
const museumRoutes = require("./routes/museums");
const authRoutes = require("./routes/auth");
const bookingRoutes = require("./routes/bookings");
const homeRoutes = require("./routes/home");
const robotRoutes = require("./routes/robot");
const notificationRoutes = require("./routes/notifications");
const authenticateToken = require("./middleware/authmiddleware");
const PORT = process.env.PORT || 3000;

// Needed behind ngrok / hosting proxies so image URLs use the right https address
app.set("trust proxy", true);

app.use(cors({
  origin: [
    // any local dev port (Vite picks 5173, 5174, 5175, 5176... when one is busy)
    /^http:\/\/(localhost|127\.0\.0\.1):\d+$/,
    'https://osamaomran491.github.io',
    'https://athar-src.vercel.app',
    'https://clarafahem-cell.github.io'
  ],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'ngrok-skip-browser-warning', 'x-robot-key'],
  credentials: true
}));

// "//api/home" (base URL ending with "/" + path starting with "/") -> "/api/home"
app.use((req, res, next) => {
    const q = req.url.indexOf("?");
    const path = q === -1 ? req.url : req.url.slice(0, q);
    if (path.includes("//")) req.url = path.replace(/\/{2,}/g, "/") + (q === -1 ? "" : req.url.slice(q));
    next();
});

// Allow API to receive JSON
app.use(express.json());

// Images (museums, avatars, ...) served from the uploads folder:
//   http://<server>/uploads/museums/gem-1.jpg
const UPLOADS_DIR = path.join(__dirname, "uploads");
// Browser tab icon (ticket page, docs): the Athar logo
app.get(["/favicon.ico", "/favicon.png", "/apple-touch-icon.png"], (req, res) => {
    res.set("Cache-Control", "public, max-age=604800").type("image/png").sendFile(path.join(UPLOADS_DIR, "logo-email.png"));
});
app.use("/uploads", express.static(UPLOADS_DIR, { maxAge: "7d" }));
// If an image file is missing, return a placeholder instead of a broken image
app.get("/uploads/*splat", (req, res) => {
    // JPG so Flutter's Image.network can display it
    res.type("image/jpeg").sendFile(path.join(UPLOADS_DIR, "placeholder.jpg"));
});

// API documentation: /docs (Swagger UI page) and /api-docs (OpenAPI JSON, importable in Postman)
const buildOpenApi = require("./docs/openapi");
const { publicUrl } = require("./utils/urls");
app.get(["/api-docs", "/openapi.json", "/swagger.json"], (req, res) => {
    res.json(buildOpenApi(publicUrl(req, "/").replace(/\/$/, "")));
});
app.get(["/docs", "/swagger", "/swagger-ui", "/api/docs"], (req, res) => {
    res.type("html").send(`<!doctype html>
<html><head><meta charset="utf-8"><title>Athar API Docs</title>
<link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css"></head>
<body><div id="swagger"></div>
<script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
<script>
SwaggerUIBundle({
  url: "/api-docs",
  dom_id: "#swagger",
  persistAuthorization: true,
  requestInterceptor: r => { r.headers["ngrok-skip-browser-warning"] = "true"; return r; }
});
</script></body></html>`);
});

// Register and Login routes
app.use("/api/auth", authRoutes);
// Forgot password (email OTP via Brevo): send-otp, verify-otp, reset-password
app.use("/api/auth", require("./routes/password"));
app.use("/api/tickets", require("./routes/tickets"));
app.use("/api/moderators", require("./routes/moderators"));
app.use("/api/admin", require("./routes/admin")); // dashboard: stats, all bookings, robots

app.use("/api/museums", museumRoutes);
app.use("/api/landmarks", museumRoutes.landmarks); // archaeological sites: same shape as museums
app.use("/api/bookings", bookingRoutes);
app.use("/api/home", homeRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/robot", robotRoutes);
// Ticket page opened by scanning the booking QR with a phone camera
app.use("/t", require("./routes/ticketPage"));

// Test route
app.get("/", (req, res) => {
    res.json({
        message: "My first API is working!"
    });
});


app.get("/api/auth/profile", authenticateToken, (req, res) => {
    res.json({
        message: "Token is valid",
        user: req.user
    });
});

// Unknown path -> JSON (not an HTML page), so apps can show/print the real problem
app.use((req, res) => {
    res.status(404).json({
        message: `Route not found: ${req.method} ${req.path}`,
        hint: "Check the path in /docs (all endpoints start with /api/...)"
    });
});

app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});
