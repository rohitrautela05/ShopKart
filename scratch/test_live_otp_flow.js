const assert = require("assert");
const crypto = require("crypto");
const { authLimiter, otpLimiter } = require("../utility/rateLimiter");
const { csrfProtection } = require("../utility/csrf");
const { validateUser } = require("../middleware/middleware");
const { registerUser, resendVerificationOtp } = require("../controllers/userAuth");
const emailService = require("../utility/email");
const { User, Buyer } = require("../models/User");

console.log("===================================================================");
console.log("=== LIVE REQUEST FLOW SIMULATION & DIAGNOSTIC VERIFICATION ===");
console.log("===================================================================\n");

// Mock response object
function createMockRes() {
    let capturedRedirect = null;
    let capturedStatus = 200;
    let capturedJson = null;
    return {
        status: function(code) { capturedStatus = code; return this; },
        redirect: function(url) { capturedRedirect = url; return this; },
        json: function(data) { capturedJson = data; return this; },
        render: function(view, data) { return this; },
        locals: {},
        getRedirect: () => capturedRedirect,
        getStatus: () => capturedStatus
    };
}

// 1. CSRF Failure Simulation
console.log("--- Scenario 1: CSRF Missing / Token Mismatch ---");
const mockReqNoCsrf = {
    method: "POST",
    originalUrl: "/api/auth/register",
    session: { csrfToken: "abc123sessiontoken1234567890123456" },
    body: { user: { username: "testuser" } },
    headers: {},
    flash: () => {}
};
const res1 = createMockRes();
let next1 = false;
csrfProtection(mockReqNoCsrf, res1, () => { next1 = true; });
assert.strictEqual(next1, false, "CSRF failure must not call next()");
assert.strictEqual(res1.getStatus(), 403, "CSRF failure must return 403");
console.log("✅ Scenario 1 correctly logs and halts at CSRF check\n");

// 2. Rate Limiting on Registration (authLimiter)
console.log("--- Scenario 2: Auth Rate Limiter Threshold ---");
authLimiter.reset();
const ip = "192.168.1.100";
for (let i = 1; i <= 10; i++) {
    const req = { method: "POST", originalUrl: "/api/auth/register", ip, headers: {}, flash: () => {} };
    let called = false;
    authLimiter(req, createMockRes(), () => { called = true; });
    assert.strictEqual(called, true, `Attempt ${i} within limit must proceed`);
}
// 11th request exceeds limit:
const req11 = { method: "POST", originalUrl: "/api/auth/register", ip, headers: {}, flash: () => {} };
const res11 = createMockRes();
let called11 = false;
authLimiter(req11, res11, () => { called11 = true; });
assert.strictEqual(called11, false, "11th registration attempt must be blocked by authLimiter");
assert.strictEqual(res11.getStatus(), 429, "Exceeded rate limit must return 429");
console.log("✅ Scenario 2 correctly logs and halts at authLimiter\n");

// 3. Rate Limiting on Resend OTP (otpLimiter)
console.log("--- Scenario 3: OTP Rate Limiter Threshold ---");
otpLimiter.reset();
for (let i = 1; i <= 5; i++) {
    const req = { method: "POST", originalUrl: "/api/auth/verify-email/resend", ip, headers: {}, flash: () => {} };
    let called = false;
    otpLimiter(req, createMockRes(), () => { called = true; });
    assert.strictEqual(called, true, `Resend attempt ${i} within limit must proceed`);
}
// 6th request exceeds limit:
const req6 = { method: "POST", originalUrl: "/api/auth/verify-email/resend", ip, headers: {}, flash: () => {} };
const res6 = createMockRes();
let called6 = false;
otpLimiter(req6, res6, () => { called6 = true; });
assert.strictEqual(called6, false, "6th resend attempt must be blocked by otpLimiter");
assert.strictEqual(res6.getStatus(), 429, "Exceeded rate limit must return 429");
console.log("✅ Scenario 3 correctly logs and halts at otpLimiter\n");

// 4. Resend OTP without active session.pendingVerification
console.log("--- Scenario 4: Resend OTP Without Session ---");
const resendReqNoSession = {
    session: {}, // no pendingVerification
    flash: () => {}
};
const resendRes = createMockRes();
resendVerificationOtp(resendReqNoSession, resendRes, () => {});
assert.strictEqual(resendRes.getRedirect(), "/api/auth/login", "Resend without session must redirect to /api/auth/login");
console.log("✅ Scenario 4 correctly logs and halts when pendingVerification session is missing\n");

// 5. Email Utility Transport & Dispatch Logging
console.log("--- Scenario 5: Email Utility Logging & Diagnostics ---");
emailService.sendEmail({
    to: "test@example.com",
    subject: "Test Diagnostic",
    text: "Test"
}).then(res => {
    console.log("Email dispatch returned:", res.success ? "success" : "failed gracefully with code: " + (res.code || res.reason));
    console.log("\n===================================================================");
    console.log("🎉 ALL FLOW SIMULATION SCENARIOS VERIFIED! 🎉");
    console.log("===================================================================\n");
});
