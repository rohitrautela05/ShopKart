const crypto = require("crypto");

/**
 * Session-bound CSRF Protection Middleware
 */
function csrfProtection(req, res, next) {
    // Ensure session exists
    if (!req.session) {
        return next(new Error("CSRF protection requires an active session middleware."));
    }

    // Generate or reuse CSRF token bound to this user session
    if (!req.session.csrfToken) {
        req.session.csrfToken = crypto.randomBytes(32).toString("hex");
    }

    // Expose token to all views through res.locals
    res.locals.csrfToken = req.session.csrfToken;

    // Safe HTTP methods do not mutate state
    const safeMethods = ["GET", "HEAD", "OPTIONS"];
    if (safeMethods.includes(req.method)) {
        return next();
    }

    // Extract submitted token from request
    const clientToken = (req.body && (req.body._csrf || req.body.csrfToken)) ||
                        (req.query && req.query._csrf) ||
                        req.headers["x-csrf-token"] ||
                        req.headers["csrf-token"] ||
                        req.headers["x-xsrf-token"];

    const sessionToken = req.session.csrfToken;

    if (!clientToken || typeof clientToken !== "string" || !sessionToken || clientToken.length !== sessionToken.length) {
        console.warn(`[CSRF DEBUG] CSRF check failed on ${req.method} ${req.originalUrl}: missing or invalid token`);
        res.status(403);
        const errorMsg = "Forbidden: Invalid or missing CSRF token. Please refresh the page and try again.";
        if (req.flash) {
            req.flash("error", errorMsg);
        }
        if (req.headers.accept && req.headers.accept.includes("application/json")) {
            return res.json({ error: errorMsg });
        }
        if (!res.locals.error) res.locals.error = [];
        if (!res.locals.success) res.locals.success = [];
        return res.render("error.ejs", { message: errorMsg, statusCode: 403 });
    }

    const isValid = crypto.timingSafeEqual(
        Buffer.from(clientToken, "utf8"),
        Buffer.from(sessionToken, "utf8")
    );

    if (!isValid) {
        console.warn(`[CSRF DEBUG] CSRF check failed on ${req.method} ${req.originalUrl}: token mismatch`);
        res.status(403);
        const errorMsg = "Forbidden: CSRF token mismatch.";
        if (req.flash) {
            req.flash("error", errorMsg);
        }
        if (req.headers.accept && req.headers.accept.includes("application/json")) {
            return res.json({ error: errorMsg });
        }
        if (!res.locals.error) res.locals.error = [];
        if (!res.locals.success) res.locals.success = [];
        return res.render("error.ejs", { message: errorMsg, statusCode: 403 });
    }

    return next();
}

module.exports = { csrfProtection };
