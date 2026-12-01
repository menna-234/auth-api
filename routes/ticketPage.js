const express = require("express");
const { poolPromise, sql } = require("../db");
const { BOOKING_SELECT, formatBooking } = require("../utils/bookings");
const { toPngBuffer } = require("../utils/qr");
const { toTimeLabel } = require("../utils/dates");
const { publicUrl } = require("../utils/urls");

const router = express.Router();

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// "3 (2 adults, 1 child)"
function peopleLabel(b) {
    const v = b.visitors || {};
    const parts = [[v.adult, "adult", "adults"], [v.child, "child", "children"], [v.student, "student", "students"]]
        .filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
    return parts.length > 1 || (v.adult || 0) !== b.numPeople ? `${b.numPeople} (${parts.join(", ")})` : String(b.numPeople);
}

const TOUR_NAMES = { robot: "Robot guided tour", self_guided: "Self-guided tour", regular: "Regular visit" };
const LANGUAGE_NAMES = { ar: "Arabic", en: "English", fr: "French", de: "German", es: "Spanish", it: "Italian" };
const STATUS = {
    unused:    { text: "Valid ticket", color: "#1e7b3c", bg: "#e3f4e8" },
    used:      { text: "Ticket already used", color: "#8a5a2b", bg: "#f6ecdf" },
    expired:   { text: "Ticket expired", color: "#8c8178", bg: "#eeeae5" },
    cancelled: { text: "This booking was cancelled", color: "#b3261e", bg: "#fbe4e2" },
    unpaid:    { text: "Awaiting payment at the museum", color: "#9a6700", bg: "#fff4d6" }
};

const page = (title, inner) => `<!doctype html>
<html lang="en" dir="ltr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<link rel="icon" type="image/png" href="/favicon.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>${escapeHtml(title)}</title>
<style>
  body{margin:0;background:#ece6dc;font-family:Arial,Helvetica,sans-serif;color:#2b2118}
  .card{max-width:420px;margin:24px auto;background:#f7f7f7;border-radius:16px;padding:24px 20px;text-align:center;box-shadow:0 2px 12px rgba(0,0,0,.08)}
  h1{margin:0 0 4px;color:#8a5a2b;font-size:22px}
  .museum{font-size:18px;font-weight:bold;margin:12px 0 4px}
  .badge{display:inline-block;padding:6px 14px;border-radius:999px;font-weight:bold;margin:8px 0 16px}
  img.qr{width:220px;height:220px;image-rendering:pixelated;margin:4px auto 4px;display:block}
  .code{font-family:Consolas,monospace;font-size:11px;color:#8c8178;direction:ltr;word-break:break-all}
  table{width:100%;border-collapse:collapse;margin-top:16px;font-size:15px}
  td{padding:8px 6px;border-top:1px solid #e4ddd3}
  td.k{color:#8c8178;text-align:left}
  td.v{text-align:right;font-weight:bold}
  .foot{margin-top:20px;font-size:12px;color:#8c8178}
</style></head><body><div class="card">${inner}
<p class="foot">Athar | أثر · a-thar.systems</p></div></body></html>`;

// GET /t/:code  -> the ticket page that opens when someone scans the QR with a phone camera
router.get("/:code", async (req, res) => {
    try {
        const code = String(req.params.code || "").trim().toUpperCase();
        if (!/^ATH-[0-9A-F]{8,60}$/.test(code)) {
            return res.status(404).type("html").send(page("Ticket not found", `<h1>Athar | أثر</h1><p>Ticket not found</p>`));
        }

        const pool = await poolPromise;
        const result = await pool.request()
            .input("QrCode", sql.NVarChar(64), code)
            .query(`${BOOKING_SELECT.replace("SELECT", "SELECT COALESCE(b.ContactName, u.Name) AS VisitorName,")}
                    JOIN Users u ON u.Id = b.UserId
                    WHERE b.QrCode = @QrCode`);
        const row = result.recordset[0];
        if (!row) {
            return res.status(404).type("html").send(page("Ticket not found", `<h1>Athar | أثر</h1><p>Ticket not found</p>`));
        }

        const b = formatBooking(req, row);
        const state = b.status === "cancelled" ? STATUS.cancelled
            : (b.qrStatus === "unused" && b.paymentStatus !== "paid" ? STATUS.unpaid : (STATUS[b.qrStatus] || STATUS.expired));
        const qr = toPngBuffer(b.qrUrl, { scale: 8, margin: 2 }).toString("base64");
        const rows = [
            ["Name", row.VisitorName],
            ["Tour type", TOUR_NAMES[b.tourType] || b.tourType],
            ["Date", b.visitDate],
            ["Time", b.startTime ? toTimeLabel(b.startTime) + (b.endTime ? " - " + toTimeLabel(b.endTime) : "") : "All day"],
            ["Visitors", peopleLabel(b)],
            ["Ticket", b.ticketType.name],
            b.tourLanguage ? ["Tour language", LANGUAGE_NAMES[b.tourLanguage] || b.tourLanguage] : null,
            b.robot ? ["Robot", b.robot.name] : null,
            ["Total", `${b.totalPrice} ${b.currency}`],
            ["Booking no.", "#" + b.id]
        ].filter(Boolean).map(([k, v]) => `<tr><td class="k">${k}</td><td class="v">${escapeHtml(v)}</td></tr>`).join("");

        res.set("Cache-Control", "no-store").type("html").send(page(`Ticket - ${b.museum.name}`, `
<h1>Athar | أثر</h1>
<div class="museum">${escapeHtml(b.museum.name)}</div>
<div>${escapeHtml(b.museum.city || "")}</div>
<div class="badge" style="color:${state.color};background:${state.bg}">${state.text}</div>
<img class="qr" src="data:image/png;base64,${qr}" alt="QR">
<div class="code">${escapeHtml(b.qrCode)}</div>
<table>${rows}</table>`));
    } catch (error) {
        console.error("Ticket page error:", error.message);
        res.status(500).type("html").send(page("Error", "<h1>Athar | أثر</h1><p>Something went wrong, please try again</p>"));
    }
});

module.exports = router;
