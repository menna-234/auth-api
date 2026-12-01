// Ready-made emails (English): OTP code and booking ticket (with QR image)
const { sendMail } = require("./mailer");
const { toPngBuffer } = require("./qr");
const { toTimeLabel } = require("./dates");
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const layout = inner => `
<div dir="ltr" style="background:#ece6dc;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#2b2118">
  <div style="max-width:480px;margin:0 auto;background:#f7f7f7;border-radius:12px;padding:28px 24px;text-align:center">
    <h2 style="margin:0 0 16px;color:#8a5a2b">Athar | أثر</h2>
    ${inner}
    <p style="margin-top:28px;font-size:12px;color:#8c8178">Athar Team · a-thar.systems</p>
  </div>
</div>`;

async function sendOtpEmail(to, code, ttlMinutes) {
    return sendMail({
        to,
        subject: "Your Athar verification code",
        text: `Your Athar verification code is: ${code}\nThe code is valid for ${ttlMinutes} minutes. Do not share it with anyone.\nIf you didn't request this code, you can ignore this email.`,
        html: layout(`
    <p style="margin:0">Your verification code is:</p>
    <p style="font-size:38px;letter-spacing:10px;font-weight:bold;margin:16px 0">${escapeHtml(code)}</p>
    <p style="margin:0">The code is valid for ${ttlMinutes} minutes. Do not share it with anyone.</p>
    <p style="margin:16px 0 0;font-size:12px;color:#8c8178">If you didn't request this code, you can ignore this email.</p>`),
        attachments: []
    });
}

// "3 (2 adults, 1 child)"
function peopleLabel(b) {
    const v = b.visitors || {};
    const word = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const parts = [[v.adult, "adult", "adults"], [v.child, "child", "children"], [v.student, "student", "students"]]
        .filter(([n]) => n > 0).map(([n, one, many]) => word(n, one, many));
    return parts.length > 1 || (v.adult || 0) !== b.numPeople ? `${b.numPeople} (${parts.join(", ")})` : String(b.numPeople);
}

const TOUR_NAMES = { robot: "Robot guided tour", self_guided: "Self-guided tour", regular: "Regular visit" };

// booking = formatBooking(...) output
async function sendTicketEmail(to, name, booking) {
    // QR holds the ticket link (phone camera opens the ticket page); the robot extracts the code from it
    const qr = toPngBuffer(booking.qrUrl || booking.qrCode, { scale: 8, margin: 4 });
    const paid = booking.paymentStatus === "paid";
    const rows = [
        ["Museum", booking.museum.name],
        ["Tour type", TOUR_NAMES[booking.tourType] || booking.tourType],
        ["Date", booking.visitDate],
        ["Time", booking.startTime ? toTimeLabel(booking.startTime) + (booking.endTime ? " - " + toTimeLabel(booking.endTime) : "") : "-"],
        ["Visitors", peopleLabel(booking)],
        ["Total", `${booking.totalPrice} ${booking.currency}`]
    ].map(([k, v]) => `<tr><td style="padding:6px 10px;color:#8c8178;text-align:left">${k}</td><td style="padding:6px 10px;text-align:right;font-weight:bold">${escapeHtml(v)}</td></tr>`).join("");

    return sendMail({
        to,
        subject: `Your ticket for ${booking.museum.name} - Athar`,
        text: `Hello ${name || ""},\nYour booking at ${booking.museum.name} on ${booking.visitDate} is ${paid ? "confirmed" : "received (please pay at the museum to confirm it)"}.\nTicket code: ${booking.qrCode}\nShow the QR code at the entrance.`,
        html: layout(`
    <p style="margin:0 0 8px">Hello ${escapeHtml(name || "")}, ${paid ? "your booking is confirmed ✅" : "your booking has been received ✅"}</p>
    ${paid ? "" : `<p style="margin:0 0 12px;color:#8a5a2b">Please pay at the museum desk. Your booking is confirmed once it's paid.</p>`}
    <p style="margin:0 0 16px">Show this QR code at the entrance${booking.tourType === "robot" ? " or to the robot" : ""}:</p>
    <img src="cid:qrcode" width="240" height="240" alt="QR Code" style="display:block;margin:0 auto">
    <p style="font-family:Consolas,monospace;font-size:12px;color:#8c8178;margin:8px 0 20px">${escapeHtml(booking.qrCode)}</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;border-top:1px solid #eee">${rows}</table>`),
        attachments: [{ filename: "ticket-qr.png", content: qr, contentType: "image/png", cid: "qrcode" }]
    });
}

module.exports = { sendOtpEmail, sendTicketEmail };
