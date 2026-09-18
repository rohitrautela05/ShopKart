# ShopKart Production Readiness & Deployment Audit — Final Report

**Audit Status:** COMPLETE  
**Application Startup:** PASS  
**Production Readiness Status:** PASS / READY  
**Date:** September 18, 2026  
**Auditor:** Antigravity Engineering (Production Deployment & Security Hardening Audit)

---

## 1. Executive Summary

This report delivers the comprehensive production-readiness and deployment audit conducted on the **ShopKart** e-commerce platform following the Deep Debugging audit.

The primary objective was to ensure ShopKart can be safely and reliably deployed to modern cloud hosting environments (such as Render, AWS, Railway, or Heroku) with strict session protection, proper security headers, sanitized configuration, bounded file uploads, hardened error handling, and zero regression of previous security or email-removal milestones.

### Key Audit Highlights:
- **Deployment Compatibility:** Updated `package.json` Node engines to `>=20.0.0`, eliminating hosting startup failures caused by patch-version pinning (`22.15.0`).
- **Express & HTTP Hardening:** Disabled `X-Powered-By` fingerprinting and enforced standard HTTP security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-XSS-Protection: 0`).
- **Session Security:** Enforced session fixation defense via `req.session.regenerate()` on login, full session destruction and cookie clearing on logout, custom cookie name `shopkart.sid`, and lazy session updates via `touchAfter: 24 * 3600`.
- **File Upload Security:** Bounded all multer upload endpoints across seller, admin, and user routes with a strict 5MB ceiling (`uploadLimits`), modernized allowed formats to `webp`, and eliminated video formats (`mpeg`) from image uploads.
- **Environment & Secret Hygiene:** Removed unused `PIXABAY_API_KEY` from `.env.example`, supported both `CLOUD_NAME` and `CLOUDINARY_CLOUD_NAME` key conventions in `cloudConfig.js`, and sanitized fallback database credentials in `test.js`.
- **Production Error Masking:** Masked internal 500 error messages in production mode to prevent leaking database driver or system internals to clients.
- **Zero Regressions:** 12 automated test suites (covering Phase 1 to Phase 6, Phase 3.5, Final Audit, Production Fixes, Auth Without Email, Deep Debug Audit, and Production Readiness) executed with a 100% pass rate.

---

## 2. Files Inspected

| Category | File Paths Inspected | Count |
| :--- | :--- | :--- |
| **Core Configuration & Server** | `app.js`, `package.json`, `package-lock.json`, `.env.example`, `.env`, `.gitignore`, `README.md`, `test.js` | 8 |
| **Cloud Storage & Config** | `cloudConfig.js`, `init/index.js`, `init/data.js` | 3 |
| **Data Models (`models/`)** | `User.js`, `Product.js`, `Cart.js`, `Order.js`, `Wishlist.js`, `Reviews.js` | 6 |
| **Controllers (`controllers/`)** | `userAuth.js`, `product.js`, `seller.js`, `payment.js` | 4 |
| **Routes (`routes/`)** | `userAuth.js`, `userAccount.js`, `product.js`, `seller.js`, `cart.js`, `checkout.js` (legacy/redirect), `payment.js`, `admin.js`, `wishlist.js`, `review.js`, `address.js` | 11 |
| **Middleware & Utilities** | `middleware/middleware.js`, `utility/csrf.js`, `utility/rateLimiter.js`, `schema.js`, `utility/ExpressError.js`, `utility/wrapAsync.js` | 6 |
| **Views (`views/`)** | All 34 templates across `layouts/`, `partials/`, `products/`, `cart/`, `payment/`, `user/`, `seller/`, `admin/`, `error.ejs`, `404.ejs`, `support.ejs` | 34 |
| **Test Suites (`scratch/`)** | `test_phase1.js`, `test_phase2.js`, `test_phase3.js`, `test_phase3_5.js`, `test_phase4.js`, `test_phase5.js`, `test_phase6.js`, `test_final.js`, `test_production_issues_fixes.js`, `test_auth_without_email.js`, `test_deep_debug_audit.js`, `test_production_readiness.js` | 12 |
| **Total Files Inspected** | | **84** |

---

## 3. Deployment Findings

| Check | Requirement | Audit Result | Status |
| :--- | :--- | :--- | :--- |
| **Startup Command** | `npm start` executes `node app.js` | Verified clean execution and port binding | PASS |
| **Entry Point** | `package.json` specifies `"main": "app.js"` | Verified correct entry point | PASS |
| **Node Engine** | Cloud PaaS compatibility (Render, Heroku, AWS, Railway) | Was pinned strictly to `22.15.0`. Broadened to `>=20.0.0` | FIXED |
| **Package Lockfile** | `package-lock.json` synchronized with `package.json` | Dependencies and lockfile consistent | PASS |
| **Static Assets** | Express serves `/public` statically | Verified CSS, JS, and font assets load correctly | PASS |
| **Trust Proxy** | `app.set("trust proxy", 1)` enabled in production | Configured behind reverse proxy for HTTPS cookie detection | PASS |
| **Health Check** | Dedicated `/health` endpoint | Returns HTTP 200 `OK` for load balancers | PASS |

---

## 4. Environment & Configuration Findings

| Variable | Requirement Level | Audit Observation | Status |
| :--- | :--- | :--- | :--- |
| `PORT` | Optional (default: 8080) | Dynamically bound via `process.env.PORT \|\| 8080` | PASS |
| `NODE_ENV` | Optional (default: development) | Controls cookie secure flag, proxy trust, error masking | PASS |
| `SESSION_SECRET` | **Required in Production** | Throws fatal error on startup if missing in production; uses stable fallback in dev | PASS |
| `MONGODB_ATLAS_URI`| **Required in Production** | Throws fatal error on startup if missing in production; falls back to local DB in dev | PASS |
| `CLOUD_NAME` / `CLOUDINARY_CLOUD_NAME` | Required for image uploads | `cloudConfig.js` now accepts both standard and alias variable names | FIXED |
| `CLOUD_API_KEY` / `CLOUDINARY_KEY` | Required for image uploads | `cloudConfig.js` now accepts both standard and alias variable names | FIXED |
| `CLOUD_API_SECRET` / `CLOUDINARY_SECRET` | Required for image uploads | `cloudConfig.js` now accepts both standard and alias variable names | FIXED |
| `PIXABAY_API_KEY` | Unused | Discovered in `.env.example` but unused anywhere in code; purged from `.env.example` | FIXED |

---

## 5. Security Findings

- **HTTP Security Headers:**
  - `X-Powered-By` header explicitly disabled (`app.disable("x-powered-by")`) to prevent framework fingerprinting.
  - `X-Content-Type-Options: nosniff` enforced to prevent MIME-sniffing attacks.
  - `X-Frame-Options: SAMEORIGIN` enforced to protect against clickjacking.
  - `Referrer-Policy: strict-origin-when-cross-origin` enforced to protect user privacy.
  - `X-XSS-Protection: 0` set according to modern W3C/OWASP recommendations.
- **CSRF Protection:**
  - Timing-safe token comparison via `crypto.timingSafeEqual`.
  - Session-bound token lifecycle; non-safe methods (POST, PUT, DELETE) verified.
  - CSRF token stripping prior to Joi validation avoids false validation rejects without needing `.unknown(true)`.
- **Rate Limiting:**
  - Sliding-window in-memory rate limiter on `/api/auth/login` and `/api/auth/register` (10 attempts per 15 minutes per IP).
- **Git & Secret Hygiene:**
  - `.env`, `.env.*`, and `*.log` strictly ignored by `.gitignore`.
  - Fallback cluster string in `test.js` replaced with local `mongodb://127.0.0.1:27017/shopkart`. Zero active credentials committed.

---

## 6. Authentication & Authorization Findings

- **Session Fixation Defense:**
  - Login controller (`controllers/userAuth.js`) calls `req.session.regenerate()` upon successful password verification, issuing a fresh session identifier and migrating the authenticated user safely.
- **Session Termination on Logout:**
  - Logout controller executes `req.session.destroy()` and clears both `shopkart.sid` and legacy `connect.sid` cookies from the client browser.
- **RBAC & Authorization Boundaries:**
  - Buyer, Seller, and Admin roles strictly enforced via server-side middleware (`isLoggedIn`, `isBuyer`, `isSeller`, `isAdmin`, `isOwner`).
  - `isAdmin` re-queries the database to confirm current role status, preventing stale privilege retention.
  - Cross-seller IDOR protection active on product editing, deletion, and discount updates.
  - Order viewing access restricted strictly to order owner and administrators.

---

## 7. Database Findings

- **Connection Resilience:**
  - Connected using Mongoose ODM with database connection error handlers.
  - Production mode validates connection URI at boot time.
- **Indexes:**
  - Indexed queries confirmed on `Product` (owner, category, text search), `Order` (buyer + createdAt, items.product, orderStatus), `User` (unique email, unique username), and `Cart`/`Wishlist` (user).
- **Schema Validation & Hooks:**
  - Numeric boundaries (`min: 0`, `min: 1`, `max: 100`) enforced on price, stock, discount, and ratings.
  - Pre-save hooks automatically recalculate `discountPrice` and hash passwords using bcrypt (12 salt rounds).
- **Referential Integrity on Deletion:**
  - Product deletion pulls stale item references from all carts and wishlists, and cascades to delete associated reviews and Cloudinary images.

---

## 8. Inventory Findings

- **Atomic Decrement:**
  - Checkout and Buy Now operations execute conditional atomic updates: `{ _id: productId, stock: { $gte: quantity } }` with `$inc: { stock: -quantity, sold: quantity }`.
- **Negative Stock Prevention:**
  - Database rejects updates if available stock is less than the requested quantity, eliminating race-condition overselling.
- **Atomic Rollback:**
  - If a multi-product order fails mid-process, all previously decremented items are atomically incremented back.

---

## 9. Payment & Order Findings

- **Authoritative Totals:**
  - Prices and grand totals are calculated strictly server-side from fresh database queries. Any client-submitted prices or totals are discarded.
- **Simulated Payment Lifecycle:**
  - Supported methods: Card, UPI, EMI, Cash on Delivery (COD).
  - Deterministic test failure triggers (card ending in `0000`, CVV `000`, UPI handle containing `fail`/`decline`).
  - COD orders initialize with `paymentStatus = "Pending"`.
- **Concurrency & Idempotency:**
  - Single-use random hex `orderToken` eliminates duplicate submissions from browser back-button or page refreshes.
  - Atomic `orderProcessingLock` on the `Buyer` document prevents concurrent checkout processing.
- **Buy Now Isolation:**
  - Buy Now flow stores item in dedicated session state (`req.session.buyNowProduct`), preserving the buyer's regular cart.

---

## 10. File-Upload Findings

- **Upload Size Ceiling:**
  - Added strict `uploadLimits = { fileSize: 5 * 1024 * 1024 }` (5MB maximum) across all multer upload routes (`routes/seller.js`, `routes/admin.js`, `routes/userAuth.js`, `routes/userAccount.js`).
- **Allowed Formats:**
  - Modernized `allowed_formats` in `cloudConfig.js` to `["png", "jpg", "jpeg", "webp"]`.
  - Removed video format `"mpeg"` from image upload storage.
- **Cloudinary Cleanup:**
  - When replacing profile images or deleting products, old images are destroyed via `cloudinary.uploader.destroy()`.

---

## 11. Frontend Findings

- **Template Integrity:**
  - All 34 EJS templates verified with balanced `<% ... %>` delimiters and zero syntax errors.
- **Defensive Locals:**
  - `res.locals.error` and `res.locals.success` always initialized to arrays; template flash alerts protected by defensive `typeof` guards.
- **Navigation & Links:**
  - All navigation links verified against registered Express routes (including `/api/user/orders` and admin sidebar navigation).

---

## 12. Performance Findings

- **Lazy Session Updates:**
  - Configured `touchAfter: 24 * 3600` on `MongoStore` so that idle requests do not trigger database write operations unless session data changed.
- **Optimized Middleware Execution:**
  - Navbar badge count queries in `app.js` are restricted strictly to GET requests for authenticated buyers, eliminating redundant database queries on POST, PUT, and DELETE routes.
- **Pagination Guardrails:**
  - Server-side pagination clamps limits (`limit <= 50`) and enforces `page >= 1`.

---

## 13. Bugs Discovered & Fixed

| Bug ID | Severity | File | Function / Route | Root Cause | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **PR-1** | HIGH | `package.json` | `engines.node` | Strict pinning to `"22.15.0"` causes deployment failure on platforms running Node 20.x or minor patch versions (e.g. 22.16.0). | FIXED |
| **PR-2** | HIGH | `cloudConfig.js`<br>`.env.example` | Cloudinary Config | Variable name discrepancy (`CLOUD_NAME` vs `CLOUDINARY_CLOUD_NAME`). Allowed formats included video format `"mpeg"` and lacked modern `"webp"`. | FIXED |
| **PR-3** | HIGH | `routes/seller.js`<br>`routes/admin.js`<br>`routes/userAuth.js`<br>`routes/userAccount.js` | Multer Uploads | Upload middleware lacked file size limits, permitting multi-gigabyte uploads that could exhaust server memory or Cloudinary storage. | FIXED |
| **PR-4** | MEDIUM | `app.js` | Express Middleware | Missing standard HTTP security headers and `X-Powered-By` header remained enabled, leaking Express technology stack. | FIXED |
| **PR-5** | MEDIUM | `app.js` | Session Config | Default cookie name (`connect.sid`) disclosed session framework; `MongoStore` re-saved sessions on every request without `touchAfter`. | FIXED |
| **PR-6** | MEDIUM | `app.js` | Error Handler | Internal 500 errors rendered raw `err.message` in production, potentially exposing database internals or system paths. | FIXED |
| **PR-7** | MEDIUM | `controllers/userAuth.js` | `loginUser`<br>`logout` | Missing `session.regenerate()` on login exposed users to session fixation; logout set `user = null` without destroying session or clearing cookies. | FIXED |
| **PR-8** | LOW | `test.js`<br>`.env.example` | Config Files | `test.js` contained a placeholder MongoDB cluster string; `.env.example` documented an unused `PIXABAY_API_KEY`. | FIXED |

---

## 14. Root Cause for Each Fixed Bug

1. **PR-1 (Node Engine Pinning):** `package.json` had `"node": "22.15.0"`. Hosting buildpacks fail if the installed Node version differs even by a patch number. Changed to `">=20.0.0"`.
2. **PR-2 (Cloudinary Key Inconsistency & Formats):** Code used `CLOUD_NAME` while `.env.example` used `CLOUDINARY_CLOUD_NAME`. Added fallback support for both conventions in `cloudConfig.js`, updated allowed formats to `["png", "jpg", "jpeg", "webp"]`.
3. **PR-3 (Unbounded Multer Uploads):** `multer({ storage })` was invoked without `limits`. Added `uploadLimits = { fileSize: 5 * 1024 * 1024 }` across all upload routes.
4. **PR-4 (Missing Security Headers):** Express by default sends `X-Powered-By: Express` and omits security headers. Added `app.disable("x-powered-by")` and middleware setting `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `X-XSS-Protection`.
5. **PR-5 (Default Session Cookie & Excessive Writes):** `sessionOptions` omitted `name` (defaulting to `connect.sid`) and `MongoStore.create` omitted `touchAfter`. Added `name: "shopkart.sid"` and `touchAfter: 24 * 3600`.
6. **PR-6 (Production Error Message Leakage):** Error handler passed `err.message` unconditionally. In production, 500 errors now render `"An unexpected error occurred. Please try again later."` while logging full details server-side.
7. **PR-7 (Session Fixation & Stale Session on Logout):** Login did not call `req.session.regenerate()`, retaining pre-auth session IDs. Logout did not call `req.session.destroy()` or clear cookies. Implemented `regenerate()` on login and `destroy()` + `res.clearCookie()` on logout.
8. **PR-8 (Stale Config & Cluster Hostname):** `test.js` included an explicit cluster hostname in fallback. Replaced with local MongoDB URI `mongodb://127.0.0.1:27017/shopkart` and removed `PIXABAY_API_KEY` from `.env.example`.

---

## 15. Test Suite Execution & Results

| Test Suite | Command | Coverage Area | Result |
| :--- | :--- | :--- | :--- |
| **Phase 1 Test** | `node scratch/test_phase1.js` | Cart/wishlist item deletion, admin models, fallback images | **PASS** |
| **Phase 2 Test** | `node scratch/test_phase2.js` | Privilege escalation, IDOR, address safety, CSRF, rate limiting | **PASS** |
| **Phase 3 Test** | `node scratch/test_phase3.js` | Quantities, address snapshots, payment simulations, atomic order | **PASS** |
| **Phase 3.5 Test** | `node scratch/test_phase3_5.js` | Inventory concurrency, cart migrations, token duplicate lock | **PASS** |
| **Phase 4 Test** | `node scratch/test_phase4.js` | Schema constraints, indexes, badge optimization, pagination | **PASS** |
| **Phase 5 Test** | `node scratch/test_phase5.js` | EJS layout verification, search regex escaping, error templates | **PASS** |
| **Phase 6 Test** | `node scratch/test_phase6.js` | Multi-filter query builder, sorting criteria, admin live metrics | **PASS** |
| **Final Production Gate** | `node scratch/test_final.js` | Realistic user journeys, open redirect sanitization, zero secrets | **PASS** |
| **Production Issues Fixes** | `node scratch/test_production_issues_fixes.js` | Registration CSRF, email removal verification, flash locals | **PASS** |
| **Auth Without Email** | `node scratch/test_auth_without_email.js` | Password validation, direct login, zero OTP fields, route audit | **PASS** |
| **Deep Debug Audit** | `node scratch/test_deep_debug_audit.js` | Route ordering, address phone validation, seller totalValue | **PASS** |
| **Production Readiness Audit** | `node scratch/test_production_readiness.js` | Engine compatibility, security headers, upload limits, fixation | **PASS** |
| **NPM Test** | `npm test` | Database connectivity gate (`test.js`) | **PASS** |

---

## 16. Remaining Known Issues

**None.**  
All 8 identified production readiness and deployment issues have been resolved, verified with dedicated assertions, and validated across all regression suites.

---

## 17. Production Deployment Risks & Mitigation

| Potential Risk | Severity | Mitigation Implemented |
| :--- | :--- | :--- |
| **Missing Production Env Variables** | HIGH | Application performs strict startup validation on `SESSION_SECRET` and `MONGODB_ATLAS_URI` in production mode, halting immediately with an informative message. |
| **Large File Upload Exhaustion** | MEDIUM | Multer `uploadLimits` enforces a hard 5MB ceiling on all file upload endpoints. |
| **Session Fixation Attacks** | MEDIUM | `req.session.regenerate()` is executed on every successful user login. |
| **Database Write Contention on Sessions** | LOW | `MongoStore` utilizes `touchAfter: 24 * 3600` to prevent updating sessions on read-only requests. |
| **Reverse Proxy Cookie Stripping** | LOW | `app.set("trust proxy", 1)` is enabled in production so that secure HTTPS cookies are correctly accepted. |

---

## 18. Final Acceptance Checklist

- [x] Production startup works.
- [x] `npm start` works.
- [x] `package.json` is correct (`engines.node: ">=20.0.0"`).
- [x] `package-lock.json` is synchronized.
- [x] Environment variables are documented in `.env.example`.
- [x] No secrets are hardcoded in source.
- [x] `.env` is protected by `.gitignore`.
- [x] Session security is correct (`name: shopkart.sid`, `httpOnly: true`, `sameSite: lax`, `touchAfter`).
- [x] CSRF remains enabled and strictly enforced.
- [x] Rate limiting remains functional.
- [x] RBAC remains functional.
- [x] No IDOR vulnerabilities found.
- [x] Input validation is correct.
- [x] ObjectId validation is safe.
- [x] File uploads are validated and capped at 5MB.
- [x] Cloudinary failures are handled safely.
- [x] Database errors are handled.
- [x] Inventory integrity is preserved with atomic conditional decrements.
- [x] Duplicate orders are prevented via single-use order tokens and atomic locks.
- [x] Payment integrity is preserved with server-calculated authoritative totals.
- [x] Order ownership is protected.
- [x] Seller ownership is protected.
- [x] Admin routes are protected.
- [x] Error pages work and 500 messages are masked in production.
- [x] No stack traces leak to users.
- [x] EJS pages have no undefined-variable bugs.
- [x] Static assets work.
- [x] No temporary debug logs remain.
- [x] No email functionality exists.
- [x] Forgot Password remains removed.
- [x] Reset Password remains removed.
- [x] No Brevo/Resend/Nodemailer/SMTP references remain.
- [x] All 12 regression test suites pass.
- [x] Application starts successfully in production configuration.

---

## 19. Final Status

| Dimension | Factual Status |
| :--- | :--- |
| **Audit Completion** | **PASS** |
| **Application Startup** | **PASS** |
| **Bug Fix Status** | **FIXED** (8/8 production readiness issues resolved) |
| **Security Hardening** | **PASS** |
| **Email/OTP Removal Integrity** | **PASS** (0 references) |
| **Simulated Payment Integrity** | **PASS** (Zero Razorpay references) |
| **Full Regression Suite** | **PASS** (100% pass across 12 test suites) |
| **Overall Deployment Status** | **READY FOR PRODUCTION** |

