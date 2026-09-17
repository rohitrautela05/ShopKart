/**
 * Lightweight, zero-dependency in-memory rate limiter for sensitive endpoints
 */
function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 10, message, redirectUrl }) {
    const hits = new Map();

    // Prune expired records periodically
    const timer = setInterval(() => {
        const now = Date.now();
        for (const [key, record] of hits.entries()) {
            if (now > record.resetTime) {
                hits.delete(key);
            }
        }
    }, 5 * 60 * 1000);

    if (timer.unref) {
        timer.unref();
    }

    const limiter = function (req, res, next) {
        const ip = req.ip || 
            (req.headers['x-forwarded-for'] ? req.headers['x-forwarded-for'].split(',')[0].trim() : null) || 
            req.socket.remoteAddress || 
            '127.0.0.1';

        const now = Date.now();
        let record = hits.get(ip);

        if (!record || now > record.resetTime) {
            record = { count: 1, resetTime: now + windowMs };
            hits.set(ip, record);
            return next();
        }

        record.count += 1;

        if (record.count > max) {
            console.warn(`[OTP DEBUG] rate limit exceeded on ${req.method} ${req.originalUrl} (${record.count}/${max})`);
            res.status(429);
            const remainingMinutes = Math.max(1, Math.ceil((record.resetTime - now) / 60000));
            const limitMessage = message || `Too many requests. Please try again after ${remainingMinutes} minute(s).`;

            if (req.flash) {
                req.flash("error", limitMessage);
            }

            if (redirectUrl) {
                return res.redirect(redirectUrl);
            }

            if (req.headers.accept && req.headers.accept.includes("application/json")) {
                return res.json({ error: limitMessage, retryAfter: remainingMinutes * 60 });
            }

            return res.redirect(req.headers.referer || "/");
        }

        return next();
    };

    // Helper for testing resets
    limiter.reset = () => hits.clear();
    limiter.getHits = () => hits;

    return limiter;
}

// 10 attempts per 15 minutes for authentication
const authLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: "Too many authentication attempts from this IP. Please try again after 15 minutes.",
    redirectUrl: "/api/auth/login"
});

// 5 attempts per 15 minutes for password resets & OTP requests
const otpLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: "Too many password reset or OTP attempts. Please try again after 15 minutes.",
    redirectUrl: "/api/user/profile/forgot-password"
});

module.exports = {
    createRateLimiter,
    authLimiter,
    otpLimiter
};
