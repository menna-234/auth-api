const crypto = require("crypto");

// Robots authenticate with a shared key sent in the "x-robot-key" header.
// The key is set as ROBOT_API_KEY in .env.
function robotAuth(req, res, next) {
    const expected = process.env.ROBOT_API_KEY;
    const provided = req.headers["x-robot-key"];

    if (!expected) {
        return res.status(500).json({ message: "ROBOT_API_KEY is not configured on the server" });
    }

    const valid = typeof provided === "string"
        && provided.length === expected.length
        && crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));

    if (!valid) {
        return res.status(401).json({ message: "Invalid robot key" });
    }

    next();
}

module.exports = robotAuth;
