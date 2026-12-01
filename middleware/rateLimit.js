// Small in-memory rate limiter: rateLimit({ windowMs, max, key? })
// Default key is the client IP. Enough for a single server; resets when the server restarts.
function rateLimit({ windowMs, max, key = req => req.ip, message = "Too many requests, please try again later" }) {
    const hits = new Map();

    setInterval(() => {
        const now = Date.now();
        for (const [k, entry] of hits) if (entry.reset <= now) hits.delete(k);
    }, windowMs).unref();

    return (req, res, next) => {
        const k = key(req);
        const now = Date.now();
        let entry = hits.get(k);
        if (!entry || entry.reset <= now) {
            entry = { count: 0, reset: now + windowMs };
            hits.set(k, entry);
        }
        entry.count++;
        if (entry.count > max) {
            res.set("Retry-After", String(Math.ceil((entry.reset - now) / 1000)));
            return res.status(429).json({ message });
        }
        next();
    };
}

module.exports = rateLimit;
