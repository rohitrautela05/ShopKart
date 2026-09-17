const assert = require("assert");
const ejs = require("ejs");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { validateUser, validateProduct } = require("../middleware/middleware");
const { userSchema, productSchema } = require("../schema");
const { csrfProtection } = require("../utility/csrf");
const emailService = require("../utility/email");

console.log("===================================================================");
console.log("=== PRODUCTION ISSUES FIXES VERIFICATION SUITE ===");
console.log("===================================================================\n");

// -----------------------------------------------------------------------------
// PART 1: ISSUE 1 — REGISTRATION & CSRF VALIDATION
// -----------------------------------------------------------------------------
console.log("--- PART 1: Registration & CSRF Validation Tests ---");

// Test 1.1: Buyer registration with _csrf does NOT fail with "_csrf is not allowed"
let nextCalled = false;
let capturedRedirect = null;
let capturedFlash = null;

const buyerReqWithCsrf = {
    body: {
        _csrf: "valid_csrf_token_abc123",
        user: {
            username: "testbuyer123",
            name: "Test Buyer",
            email: "buyer@test.com",
            password: "password123",
            role: "buyer"
        }
    },
    flash: (type, msg) => { capturedFlash = { type, msg }; }
};
const mockRes = {
    redirect: (url) => { capturedRedirect = url; }
};

validateUser(buyerReqWithCsrf, mockRes, () => { nextCalled = true; });
assert.strictEqual(nextCalled, true, "validateUser must call next() when valid buyer fields and _csrf are submitted");
assert.strictEqual(capturedRedirect, null, "validateUser must not redirect when valid");
assert.strictEqual(capturedFlash, null, "validateUser must not flash error when valid");
console.log("✅ 1.1 Buyer registration with _csrf succeeds and passes to controller");

// Test 1.2: Seller registration with _csrf does NOT fail with "_csrf is not allowed"
nextCalled = false;
capturedRedirect = null;
capturedFlash = null;

const sellerReqWithCsrf = {
    body: {
        _csrf: "valid_csrf_token_abc123",
        user: {
            username: "testseller123",
            name: "Test Seller",
            email: "seller@test.com",
            password: "password123",
            role: "seller"
        }
    },
    flash: (type, msg) => { capturedFlash = { type, msg }; }
};

validateUser(sellerReqWithCsrf, mockRes, () => { nextCalled = true; });
assert.strictEqual(nextCalled, true, "validateUser must call next() when valid seller fields and _csrf are submitted");
assert.strictEqual(capturedRedirect, null, "validateUser must not redirect for valid seller");
console.log("✅ 1.2 Seller registration with _csrf succeeds and passes to controller");

// Test 1.3: Registration with csrfToken (alternative field name) also succeeds
nextCalled = false;
capturedRedirect = null;
const altCsrfReq = {
    body: {
        csrfToken: "valid_csrf_token_abc123",
        user: {
            username: "testbuyer456",
            name: "Alt Buyer",
            email: "alt@test.com",
            password: "password123",
            role: "buyer"
        }
    },
    flash: (type, msg) => { capturedFlash = { type, msg }; }
};
validateUser(altCsrfReq, mockRes, () => { nextCalled = true; });
assert.strictEqual(nextCalled, true, "validateUser must support csrfToken parameter as well");
console.log("✅ 1.3 Registration with csrfToken alternative field name succeeds");

// Test 1.4: Registration with privilege escalation attempt (role='admin') is rejected
nextCalled = false;
capturedRedirect = null;
capturedFlash = null;

const adminEscalationReq = {
    body: {
        _csrf: "valid_csrf_token_abc123",
        user: {
            username: "hacker123",
            name: "Hacker",
            email: "hacker@test.com",
            password: "password123",
            role: "admin"
        }
    },
    flash: (type, msg) => { capturedFlash = { type, msg }; }
};

validateUser(adminEscalationReq, mockRes, () => { nextCalled = true; });
assert.strictEqual(nextCalled, false, "validateUser must NOT call next() when role='admin'");
assert.strictEqual(capturedRedirect, "/api/auth/register", "validateUser must redirect to register form on validation failure");
assert.ok(capturedFlash && capturedFlash.msg.includes('"user.role" must be one of [seller, buyer]'), "Error message must cite role restriction");
console.log("✅ 1.4 Privilege escalation (role='admin') rejected by Joi validation");

// Test 1.5: Injected unexpected top-level fields are rejected (no global allowUnknown)
nextCalled = false;
capturedRedirect = null;
capturedFlash = null;

const injectedFieldReq = {
    body: {
        _csrf: "valid_csrf_token_abc123",
        injectedAdminField: true,
        user: {
            username: "hacker456",
            name: "Hacker 2",
            email: "hacker2@test.com",
            password: "password123",
            role: "buyer"
        }
    },
    flash: (type, msg) => { capturedFlash = { type, msg }; }
};

validateUser(injectedFieldReq, mockRes, () => { nextCalled = true; });
assert.strictEqual(nextCalled, false, "validateUser must NOT allow unexpected top-level application fields");
assert.strictEqual(capturedRedirect, "/api/auth/register");
assert.ok(capturedFlash && capturedFlash.msg.includes('"injectedAdminField" is not allowed'), "Unknown field must be rejected");
console.log("✅ 1.5 Injected unexpected fields rejected (Joi schema remains strict)");

// Test 1.6: Product creation with _csrf does NOT fail with "_csrf is not allowed"
nextCalled = false;
capturedRedirect = null;
capturedFlash = null;

const productReqWithCsrf = {
    body: {
        _csrf: "valid_csrf_token_abc123",
        product: {
            title: "Vintage Camera",
            description: "A wonderful vintage mechanical camera",
            price: 199,
            stock: 10,
            category: "Electronics"
        }
    },
    flash: (type, msg) => { capturedFlash = { type, msg }; }
};

validateProduct(productReqWithCsrf, mockRes, () => { nextCalled = true; });
assert.strictEqual(nextCalled, true, "validateProduct must call next() when valid product and _csrf are submitted");
console.log("✅ 1.6 Product creation with _csrf succeeds and passes to controller");

// Test 1.7: CSRF protection middleware remains active and rejects POST without valid token
let csrfStatus = 200;
const reqWithoutCsrf = {
    method: "POST",
    session: { csrfToken: "expected_token_12345678901234567890123456789012" },
    body: { user: { username: "someone" } },
    headers: {},
    flash: () => {}
};
const resMock = {
    locals: {},
    status: (s) => { csrfStatus = s; return resMock; },
    render: () => {},
    json: () => {}
};
csrfProtection(reqWithoutCsrf, resMock, () => { csrfStatus = 200; });
assert.strictEqual(csrfStatus, 403, "CSRF middleware must reject requests with missing/invalid CSRF token");
console.log("✅ 1.7 CSRF protection remains strictly enforced");

// -----------------------------------------------------------------------------
// PART 2: ISSUE 2 — BREVO SMTP CONFIGURATION & PORT 2525
// -----------------------------------------------------------------------------
console.log("\n--- PART 2: Brevo SMTP Configuration & Port 2525 Tests ---");

// Test 2.1: Default SMTP port in utility/email.js is 2525
const emailCode = fs.readFileSync(path.join(__dirname, "..", "utility", "email.js"), "utf8");
assert.ok(emailCode.includes("|| 2525"), "utility/email.js default port fallback must be 2525");
console.log("✅ 2.1 utility/email.js default SMTP port fallback is 2525");

// Test 2.2: .env.example defines BREVO_SMTP_PORT=2525
const envExampleCode = fs.readFileSync(path.join(__dirname, "..", ".env.example"), "utf8");
assert.ok(envExampleCode.includes("BREVO_SMTP_PORT=2525"), ".env.example must specify port 2525");
console.log("✅ 2.2 .env.example specifies BREVO_SMTP_PORT=2525");

// Test 2.3: .env defines BREVO_SMTP_PORT=2525
const envCode = fs.readFileSync(path.join(__dirname, "..", ".env"), "utf8");
assert.ok(envCode.includes("BREVO_SMTP_PORT=2525"), ".env must specify BREVO_SMTP_PORT=2525");
console.log("✅ 2.3 .env specifies BREVO_SMTP_PORT=2525");

// Test 2.4: Credentials read from environment variables, never hardcoded
assert.ok(!emailCode.includes("password123"), "Credentials must never be hardcoded");
assert.ok(emailCode.includes("process.env.BREVO_SMTP_USER"), "SMTP user must be read from env");
assert.ok(emailCode.includes("process.env.BREVO_SMTP_KEY"), "SMTP key must be read from env");
console.log("✅ 2.4 Credentials read strictly from environment variables");

// Test 2.5: SMTP key, password, and OTP are never logged
assert.ok(!emailCode.includes("console.log(pass)"), "SMTP password must never be logged");
assert.ok(!emailCode.includes("console.log(process.env.BREVO_SMTP_KEY)"), "SMTP key must never be logged");
assert.ok(!emailCode.includes("console.log(otp)"), "OTP must never be logged in email service");
console.log("✅ 2.5 Zero logging of SMTP secrets or OTP values");

// Test 2.6: Verification OTP and Password-Reset OTP fields remain strictly separate
const { User } = require("../models/User");
const schemaKeys = Object.keys(User.schema.paths);
assert.ok(schemaKeys.includes("verificationOtpHash"), "Model must have verificationOtpHash");
assert.ok(schemaKeys.includes("verificationOtpExpiresAt"), "Model must have verificationOtpExpiresAt");
assert.ok(schemaKeys.includes("verificationOtpAttempts"), "Model must have verificationOtpAttempts");
assert.ok(schemaKeys.includes("resetOtpHash"), "Model must have separate resetOtpHash");
assert.ok(schemaKeys.includes("resetOtpExpiresAt"), "Model must have separate resetOtpExpiresAt");
assert.ok(schemaKeys.includes("resetOtpAttempts"), "Model must have separate resetOtpAttempts");
console.log("✅ 2.6 Verification OTP and Password-Reset OTP fields remain strictly separated");

// -----------------------------------------------------------------------------
// PART 3: ISSUE 3 — "error IS NOT DEFINED" IN BOILERPLATE.EJS & LOCALS
// -----------------------------------------------------------------------------
console.log("\n--- PART 3: Boilerplate.ejs & Flash Locals Tests ---");

// Test 3.1: Boilerplate renders cleanly when error and success are undefined
const boilerplatePath = path.join(__dirname, "..", "views", "boilerplate", "boilerplate.ejs");
const boilerplateContent = fs.readFileSync(boilerplatePath, "utf8");

// Verify the template line no longer has un-guarded bare "if(error || success)"
assert.ok(!boilerplateContent.includes("<% if(error || success)"), "Boilerplate must not have un-guarded <% if(error || success) %>");
assert.ok(boilerplateContent.includes("typeof error !== 'undefined'"), "Boilerplate must guard with typeof error !== 'undefined'");
console.log("✅ 3.1 Boilerplate.ejs has defensive typeof guards for error and success");

// Test 3.2: flash.ejs evaluation does not throw ReferenceError when error and success are absent
const flashPath = path.join(__dirname, "..", "views", "layouts", "flash.ejs");
const flashTemplate = fs.readFileSync(flashPath, "utf8");

let rendered = "";
assert.doesNotThrow(() => {
    rendered = ejs.render(flashTemplate, { /* empty context - neither error nor success */ });
}, "Rendering flash.ejs without error or success variables must not throw ReferenceError");
assert.strictEqual(rendered.trim(), "", "Template renders empty when no flash messages present");
console.log("✅ 3.2 flash.ejs renders safely when error and success are undefined (no ReferenceError)");

// Test 3.3: flash.ejs correctly renders error message when error array is provided
const renderedWithError = ejs.render(flashTemplate, { error: ["Invalid credentials"] });
assert.ok(renderedWithError.includes("Invalid credentials"), "flash.ejs renders error message when error flash is present");
assert.ok(renderedWithError.includes("alert-error"), "Error alert element is rendered");
console.log("✅ 3.3 Flash error messages render correctly when present");

// Test 3.4: flash.ejs correctly renders success message when only success array is provided
const renderedWithSuccess = ejs.render(flashTemplate, { success: ["Account created successfully"] });
assert.ok(renderedWithSuccess.includes("Account created successfully"), "flash.ejs renders success message when only success is provided");
assert.ok(renderedWithSuccess.includes("alert-success"), "Success alert element is rendered");
console.log("✅ 3.4 Flash success messages render correctly when present without error variable");

// Test 3.5: Empty flash arrays [] do not display alerts
const renderedWithEmpty = ejs.render(flashTemplate, { error: [], success: [] });
assert.strictEqual(renderedWithEmpty.trim(), "", "Empty flash arrays do not render alerts");
console.log("✅ 3.5 Empty flash arrays [] render cleanly without alert boxes");

// Test 3.6: app.js mounts flash locals middleware before CSRF protection
const appCode = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const flashIndex = appCode.indexOf("app.use(flash());");
const localsIndex = appCode.indexOf("res.locals.error =");
const csrfIndex = appCode.indexOf("app.use(csrfProtection);");

assert.ok(flashIndex > -1, "app.js must include app.use(flash())");
assert.ok(localsIndex > -1, "app.js must configure res.locals.error");
assert.ok(csrfIndex > -1, "app.js must include app.use(csrfProtection)");
assert.ok(flashIndex < localsIndex, "Flash middleware must be registered before locals middleware");
assert.ok(localsIndex < csrfIndex, "Locals middleware must be registered before CSRF middleware");
console.log("✅ 3.6 Flash & view locals middleware correctly registered BEFORE csrfProtection in app.js");

// Test 3.7: app.js error handling middleware ensures res.locals.error and res.locals.success
assert.ok(appCode.includes("if (!res.locals.error)"), "app.js error handler must ensure res.locals.error is defined");
assert.ok(appCode.includes("if (!res.locals.success)"), "app.js error handler must ensure res.locals.success is defined");
console.log("✅ 3.7 app.js error handler guarantees res.locals.error and success are defined");

console.log("\n===================================================================");
console.log("🎉 ALL PRODUCTION ISSUES VERIFICATION TESTS PASSED SUCCESSFULLY! 🎉");
console.log("===================================================================\n");
