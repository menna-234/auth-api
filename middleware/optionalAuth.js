const jwt = require("jsonwebtoken");

// Like authenticateToken, but never blocks the request.
// If a valid token is sent, req.user is set; otherwise req.user stays undefined.
function optionalAuth(req, res, next) {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(" ")[1];

    if (token) {
        try {
            req.user = jwt.verify(token, process.env.JWT_SECRET);
        } catch (error) {
            // Invalid / expired token -> treat as guest
        }
    }

    next();
}

module.exports = optionalAuth;
