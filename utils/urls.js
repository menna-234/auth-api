// Images are stored in the DB as paths like "/uploads/museums/gem-1.jpg".
// This turns them into full URLs using the address the app called the server on,
// so they work on localhost, ngrok or any deployed server without changing the DB.
// Set PUBLIC_BASE_URL in .env to force a specific address (e.g. https://api.athar.com).

function baseUrl(req) {
    if (process.env.PUBLIC_BASE_URL) {
        return process.env.PUBLIC_BASE_URL.replace(/\/+$/, "");
    }
    return `${req.protocol}://${req.get("host")}`;
}

function publicUrl(req, path) {
    if (!path) return null;
    if (/^https?:\/\//i.test(path)) return path; // already a full URL (e.g. external storage)
    return baseUrl(req) + (path.startsWith("/") ? path : "/" + path);
}

module.exports = { publicUrl };
