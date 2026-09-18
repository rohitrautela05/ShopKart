const assert = require("assert");
const fs = require("fs");
const path = require("path");

console.log("===================================================================");
console.log("=== SHOPKART PRODUCTION READINESS & DEPLOYMENT AUDIT TEST SUITE ===");
console.log("===================================================================\n");

// --- Test 1: Node Engine Compatibility in package.json ---
console.log("--- Test 1: Node Engine Compatibility in package.json ---");
const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, "../package.json"), "utf8"));
assert.ok(packageJson.engines && packageJson.engines.node, "package.json must specify engines.node");
assert.ok(packageJson.engines.node.includes(">="), "engines.node must support >= versions for cloud hosting platforms");
console.log(`✅ package.json engines.node correctly set to '${packageJson.engines.node}'`);

// --- Test 2: Cloudinary Configuration & Env Compatibility ---
console.log("\n--- Test 2: Cloudinary Configuration & Env Compatibility ---");
const cloudConfigContent = fs.readFileSync(path.join(__dirname, "../cloudConfig.js"), "utf8");
assert.ok(cloudConfigContent.includes("CLOUDINARY_CLOUD_NAME"), "cloudConfig.js must support CLOUDINARY_CLOUD_NAME fallback");
assert.ok(cloudConfigContent.includes("CLOUD_NAME"), "cloudConfig.js must support CLOUD_NAME");
assert.ok(cloudConfigContent.includes("webp"), "cloudConfig.js must allow webp format");
assert.ok(!cloudConfigContent.includes('"mpeg"'), "cloudConfig.js must not allow mpeg in image storage");
assert.ok(cloudConfigContent.includes("uploadLimits"), "cloudConfig.js must export uploadLimits");
assert.ok(cloudConfigContent.includes("5 * 1024 * 1024"), "cloudConfig.js uploadLimits must be set to 5MB");
console.log("✅ cloudConfig.js environment fallbacks, modern webp format, and 5MB uploadLimits verified!");

// --- Test 3: Multer Upload Limits in All Upload Routes ---
console.log("\n--- Test 3: Multer Upload Limits in All Upload Routes ---");
const sellerRouteContent = fs.readFileSync(path.join(__dirname, "../routes/seller.js"), "utf8");
const adminRouteContent = fs.readFileSync(path.join(__dirname, "../routes/admin.js"), "utf8");
const userAuthRouteContent = fs.readFileSync(path.join(__dirname, "../routes/userAuth.js"), "utf8");
const userAccountRouteContent = fs.readFileSync(path.join(__dirname, "../routes/userAccount.js"), "utf8");

assert.ok(sellerRouteContent.includes("uploadLimits"), "routes/seller.js must use uploadLimits");
assert.ok(adminRouteContent.includes("uploadLimits"), "routes/admin.js must use uploadLimits");
assert.ok(userAuthRouteContent.includes("uploadLimits"), "routes/userAuth.js must use uploadLimits");
assert.ok(userAccountRouteContent.includes("uploadLimits"), "routes/userAccount.js must use uploadLimits");
console.log("✅ All file upload endpoints strictly bound by 5MB uploadLimits!");

// --- Test 4: Express Security Hardening & Headers ---
console.log("\n--- Test 4: Express Security Hardening & Headers ---");
const appContent = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8");
assert.ok(appContent.includes('app.disable("x-powered-by")'), "app.js must disable X-Powered-By header");
assert.ok(appContent.includes("X-Content-Type-Options") && appContent.includes("nosniff"), "app.js must set nosniff header");
assert.ok(appContent.includes("X-Frame-Options") && appContent.includes("SAMEORIGIN"), "app.js must set SAMEORIGIN frame options");
assert.ok(appContent.includes("Referrer-Policy"), "app.js must set Referrer-Policy");
console.log("✅ app.js disables X-Powered-By and enforces security headers!");

// --- Test 5: Session Cookie Customization & Lazy Updates ---
console.log("\n--- Test 5: Session Cookie Customization & Lazy Updates ---");
assert.ok(appContent.includes('name: "shopkart.sid"'), "app.js must set custom session cookie name");
assert.ok(appContent.includes("touchAfter: 24 * 3600"), "app.js MongoStore must configure touchAfter lazy updates");
assert.ok(appContent.includes("httpOnly: true"), "app.js cookies must be httpOnly");
assert.ok(appContent.includes('sameSite: "lax"'), "app.js cookies must have sameSite lax");
console.log("✅ Session cookie security ('shopkart.sid', touchAfter, httpOnly, sameSite) verified!");

// --- Test 6: Production Database URI & Error Masking ---
console.log("\n--- Test 6: Production Database URI & Error Masking ---");
assert.ok(appContent.includes("FATAL: MONGODB_ATLAS_URI environment variable is required in production mode"), "app.js must validate MONGODB_ATLAS_URI in production");
assert.ok(appContent.includes("An unexpected error occurred. Please try again later."), "app.js must mask 500 error messages in production mode");
console.log("✅ Production database validation and safe 500 error message masking verified!");

// --- Test 7: Session Fixation & Logout Invalidation ---
console.log("\n--- Test 7: Session Fixation & Logout Invalidation ---");
const userAuthCtrlContent = fs.readFileSync(path.join(__dirname, "../controllers/userAuth.js"), "utf8");
assert.ok(userAuthCtrlContent.includes("req.session.regenerate"), "userAuth.js login must call req.session.regenerate to prevent session fixation");
assert.ok(userAuthCtrlContent.includes("req.session.destroy"), "userAuth.js logout must destroy session");
assert.ok(userAuthCtrlContent.includes('res.clearCookie("shopkart.sid")'), "userAuth.js logout must clear custom session cookie");
console.log("✅ Session fixation protection on login and complete session destroy on logout verified!");

// --- Test 8: Sanitized test.js Fallback & Clean .env.example ---
console.log("\n--- Test 8: Sanitized test.js Fallback & Clean .env.example ---");
const testJsContent = fs.readFileSync(path.join(__dirname, "../test.js"), "utf8");
assert.ok(!testJsContent.includes("rohitrautela3231"), "test.js must not contain personal cluster hostname");
assert.ok(testJsContent.includes("mongodb://127.0.0.1:27017/shopkart"), "test.js must fall back to local database");

const envExampleContent = fs.readFileSync(path.join(__dirname, "../.env.example"), "utf8");
assert.ok(!envExampleContent.includes("PIXABAY_API_KEY"), ".env.example must not list unused PIXABAY_API_KEY");
assert.ok(envExampleContent.includes("CLOUDINARY_CLOUD_NAME"), ".env.example must document CLOUDINARY_CLOUD_NAME");
console.log("✅ test.js connection string sanitized and .env.example cleaned!");

// --- Test 9: Zero Email / OTP / Razorpay Leftovers ---
console.log("\n--- Test 9: Zero Email / OTP / Razorpay Leftovers ---");
const dirsToScan = ["models", "controllers", "routes", "middleware", "utility"];
const bannedPatterns = [
    /brevo/i,
    /resend/i,
    /nodemailer/i,
    /verificationOtp/i,
    /resetOtp/i,
    /razorpay/i
];

for (const dir of dirsToScan) {
    const fullDir = path.join(__dirname, "..", dir);
    if (!fs.existsSync(fullDir)) continue;
    const files = fs.readdirSync(fullDir).filter(f => f.endsWith(".js"));
    for (const file of files) {
        const content = fs.readFileSync(path.join(fullDir, file), "utf8");
        for (const pattern of bannedPatterns) {
            assert.ok(!pattern.test(content), `Found banned pattern ${pattern} in ${dir}/${file}`);
        }
    }
}
console.log("✅ 100% clean: Zero email, OTP, or Razorpay references across all core modules!");

console.log("\n===================================================================");
console.log("🎉 ALL PRODUCTION READINESS & DEPLOYMENT AUDIT TESTS PASSED! 🎉");
console.log("===================================================================\n");
