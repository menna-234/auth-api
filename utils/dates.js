// Date helpers. "Today" and "now" use the server's local time.

const pad = n => String(n).padStart(2, "0");

function todayString() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function nowTimeString() {
    const d = new Date();
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isValidDateString(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(value + "T00:00:00Z");
    return !isNaN(d) && d.toISOString().slice(0, 10) === value;
}

function isValidTimeString(value) {
    return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function addDays(dateString, days) {
    const d = new Date(dateString + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

// "13:00" -> "01:00 PM"
function toTimeLabel(time) {
    const [h, m] = time.split(":").map(Number);
    const suffix = h >= 12 ? "PM" : "AM";
    return `${pad(h % 12 === 0 ? 12 : h % 12)}:${pad(m)} ${suffix}`;
}

module.exports = {
    todayString,
    nowTimeString,
    isValidDateString,
    isValidTimeString,
    addDays,
    toTimeLabel
};
