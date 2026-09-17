# Phase 5 Report

## Executive Summary
Phase 5 conducted a comprehensive, independent quality-assurance and frontend/UX audit across the entire ShopKart application. Every major buyer, seller, and admin user flow was audited across backend controllers, Mongoose models, Express routes, EJS view templates, client-side scripts, and responsive layouts. The audit identified and resolved several critical and moderate defects: an order status enumeration mismatch preventing seller status progressions, an incomplete two-step password reset/OTP request view, missing login navigation to password reset, broken admin sidebar links, client-side script null-dereference errors, and mobile horizontal overflow caused by improper viewport width classes (`w-screen`). All existing regression suites from Phases 1–4 and a newly authored Phase 5 QA verification suite passed with 100% success.

---

## Buyer QA
- **Registration**: Successfully handles valid buyer registration, sanitizes input, checks duplicate username/email, and blocks role escalation attempts.
- **Login & Logout**: Authenticates password via PBKDF2/crypto comparison, establishes authenticated session, safely flashes alerts, and invalidates session on logout.
- **Password Reset & OTP**: Fixed a gap where unauthenticated users visiting the password reset page lacked a form to request the OTP code. Added a "Forgot password?" link on the login page and implemented a clean two-step OTP request and verification view.
- **Catalog Browsing & Search**: Search bar in desktop/mobile navbar now acts as an active form targeting `/api/products/search?q=...` across all site pages while preserving live client-side filtering on catalog pages.
- **Product Details & Reviews**: Verified stock status alerts, reviews list, and purchasing eligibility check (`Order.findOne({ buyer, 'items.product': id })`) ensuring only verified purchasers can review products.
- **Cart & Wishlist**: Verified item addition, stock boundary enforcement, quantity controls (`+` / `-`), item removal, clear cart, savings calculations, and moving items from wishlist to cart.
- **Buy Now & Checkout**: Verified isolated session handling for Buy Now without corrupting active cart items, address selection (saved vs. new), and server-side total calculation.
- **Payment Simulations**: Tested simulated Card (with deterministic decline on ending `0000`), UPI (decline on `fail@upi`), EMI (installments calculated across 3/6/9/12 months), and Cash on Delivery (order initializes as `Pending`).
- **Orders & Receipts**: Added a direct "View Receipt &rarr;" link on each order card in `views/user/Account/orders.ejs` pointing directly to `/api/payment/confirmation/:id`.

---

## Seller QA
- **Authentication & Authorization**: `isSeller` middleware guards all seller routes. Unauthorized non-sellers are rejected.
- **Product Management**: Add, edit, and delete product flows enforce ownership (`isOwner`). Price and stock boundaries (`min: 0`) and automatic discount synchronization work reliably.
- **Order Management & Status Progression**: Discovered and fixed a critical defect in `controllers/seller.js` where `allowedStatuses` (`["Pending", "Processing", ...]`) did not match the `Order` model enum and UI options (`["Placed", "Packed", "Shipped", "Delivered", "Cancelled"]`). Updated the controller whitelist to allow all valid workflow progressions.
- **Store Orders & Customers**: Verified seller order queries correctly filter and attribute orders containing products owned by the seller without full-database in-memory scans.

---

## Admin QA
- **Authentication & Authorization**: `isAdmin` middleware guards `/api/admin/*`. Non-admins are redirected.
- **Dashboard Metrics**: MongoDB aggregation `$group` correctly sums active store inventory. Fixed broken sidebar links (`href="#"` replaced with `/api/admin/users`, `/api/admin/products`, and `/api/products`).
- **User & Product Management**: Server-side pagination (`page`, `limit`) functions properly with page navigation controls. Added defensive ObjectId validation on all ID parameter routes to gracefully redirect on malformed IDs.
- **Cascade Deletion**: Product deletion cleanly pulls references from structured cart items (`items.product`), legacy cart entries, wishlists, and seller product arrays.

---

## Frontend/EJS QA
- **Navigation & Links**: Fixed broken sidebar links in admin dashboard and sales reports. Wrapped navbar search inputs in forms targeting `/api/products/search`.
- **Forms & CSRF**: All POST, PUT, and DELETE forms in EJS templates either explicitly include `<input type="hidden" name="_csrf" ...>` or are automatically populated by the layout CSRF injector.
- **Empty & Error States**: Added clear empty state displays for product search/catalog (`views/products/index.ejs`), categories (`views/products/categories.ejs`), and category products (`views/products/categoryProducts.ejs`).
- **Layout Path Resolution**: Corrected Windows-unsafe leading slash in `views/error.ejs` (`/boilerplate/boilerplate.ejs` &rarr; `./boilerplate/boilerplate.ejs`).

---

## Responsive UX QA
- **Viewport Layout**: Replaced `w-screen` with `w-full` across `views/products/categoryProducts.ejs`, `views/user/register.ejs`, `views/admin/users/edit.ejs`, and `views/admin/products/edit.ejs` to eliminate unintended horizontal scrollbars on desktop browsers with standard vertical scrollbars.
- **Navbar & Drawer**: Verified mobile drawer toggle and desktop dropdown menus close on outside clicks.
- **Order Tables & Cards**: Verified responsive switching between desktop data tables and mobile cards in seller orders, admin product/user management, and buyer order histories.

---

## Client-Side JavaScript QA
- **Safe DOM Dereferencing**: Added `productImg` null-check in `public/js/script.js` to eliminate browser console TypeErrors when thumbnails or check elements exist without a `.productImg` element.
- **Live Search**: Maintained responsive real-time client-side card filtering on the catalog page while enabling native Enter-key and button form submissions across all pages.
- **Checkout Submission Lock**: Verified client-side double-submission prevention in `views/payment/checkout.ejs` disabling the submit button upon first click.

---

## Error Handling QA
- **404 Handling**: Unmatched routes trigger `ExpressError("Page Not Found", 404)` and render `views/error.ejs` with a 404 badge and "Return Home" navigation.
- **500 & Unhandled Errors**: Handled gracefully by Express global error middleware passing status code and sanitized message without exposing stack traces.
- **Invalid ObjectIds**: Checked across product show, seller edit, admin user/product edit/delete routes; invalid IDs flash user-friendly alerts and redirect safely.
- **Payment Decline States**: Simulated payment declines redirect to `views/payment/failure.ejs` preserving cart contents and inventory.

---

## Security Regression QA
- **Zero Razorpay Remnants**: Verified 0 dependencies in `package.json`, 0 environment variables, and 0 active SDK imports.
- **CSRF Protection**: Verified meta-tag extraction, form hidden field injection, and header verification (`X-CSRF-Token`).
- **Rate Limiting**: Auth rate limiter (10 req/15min) and OTP limiter (5 req/15min) actively protect against brute-force attacks.
- **Server-Side Pricing**: Order totals and line-item prices are strictly computed server-side from database records.
- **Role & Privilege Escalation**: Registration schema rejects `role: "admin"`; profile updates restrict edits strictly to `name` and `email`.

---

## Issues Found

### 1. Order Status Enumeration Mismatch
- **Severity**: High
- **Affected File/Route**: `controllers/seller.js` (`PUT /api/seller/orders/:id/status`)
- **Root Cause**: `allowedStatuses` in controller allowed `["Pending", "Processing", "Shipped", "Delivered", "Cancelled"]`, whereas the Mongoose `Order` model enum and `views/seller/orders.ejs` UI dropdown use `["Placed", "Packed", "Shipped", "Delivered", "Cancelled"]`.
- **Fix**: Updated `allowedStatuses` in `controllers/seller.js` to match the model enum.
- **Verification**: Verified via `scratch/test_phase5.js` checking schema and controller acceptance of valid statuses and rejection of invalid ones.

### 2. Incomplete Password Reset Flow & Missing Login Link
- **Severity**: High
- **Affected File/Route**: `views/user/login.ejs`, `views/user/Account/forgetPassword.ejs` (`GET/POST /api/user/profile/forgot-password`)
- **Root Cause**: Login page had no link to forgot password. Furthermore, `forgetPassword.ejs` only contained the OTP verification form with no input to enter an email/username to request the OTP code.
- **Fix**: Added "Forgot password?" link to `login.ejs`. Implemented a two-step card in `forgetPassword.ejs` supporting both Step 1 (Request OTP) and Step 2 (Verify OTP).
- **Verification**: Verified via `scratch/test_phase5.js` testing OTP generation, session expiry, timing-safe validation, and attempt limiting.

### 3. Broken Admin Sidebar Navigation Links
- **Severity**: Medium
- **Affected File/Route**: `views/admin/dashboard.ejs`, `views/admin/salesReport.ejs`
- **Root Cause**: Users and Products links in the admin sidebar were placeholder hashes (`href="#"`).
- **Fix**: Replaced `#` with `/api/admin/users`, `/api/admin/products`, and added a Storefront link (`/api/products`).
- **Verification**: Verified template links and route targets.

### 4. Search Bar Usability & Cross-Page Submission
- **Severity**: Medium
- **Affected File/Route**: `views/layouts/navbar.ejs`
- **Root Cause**: Search inputs were plain `<div>` containers without `<form>` elements; pressing Enter on non-catalog pages did nothing.
- **Fix**: Wrapped navbar search inputs in `<form action="/api/products/search" method="GET">` with input `name="q"`.
- **Verification**: Verified form markup and query submission.

### 5. Client-Side Script TypeError on Missing Image Selector
- **Severity**: Medium
- **Affected File/Route**: `public/js/script.js`
- **Root Cause**: `productImg.src = image.src;` executed without checking if `productImg` was non-null.
- **Fix**: Added `if (productImg)` check before setting property.
- **Verification**: Verified in `public/js/script.js`.

### 6. Missing Order Details / Receipt Link in Order History
- **Severity**: Medium
- **Affected File/Route**: `views/user/Account/orders.ejs`
- **Root Cause**: Order history cards displayed order summary but did not link to the detailed confirmation receipt.
- **Fix**: Added "View Receipt &rarr;" link targeting `/api/payment/confirmation/:id`.
- **Verification**: Verified in `views/user/Account/orders.ejs`.

### 7. Responsive Horizontal Overflow from `w-screen`
- **Severity**: Low
- **Affected File/Route**: `views/products/categoryProducts.ejs`, `views/user/register.ejs`, `views/admin/users/edit.ejs`, `views/admin/products/edit.ejs`
- **Root Cause**: Tailwind `w-screen` (100vw) includes browser vertical scrollbar width on Windows, causing horizontal page overflow.
- **Fix**: Changed `w-screen` to `w-full`.
- **Verification**: Verified template classes across all affected views in `scratch/test_phase5.js`.

### 8. Unsafe Error Layout Path & Incomplete Error Rendering
- **Severity**: Low
- **Affected File/Route**: `views/error.ejs`, `app.js`
- **Root Cause**: `views/error.ejs` had Windows-unsafe path `<% layout("/boilerplate/boilerplate.ejs") %>` and did not display HTTP status codes.
- **Fix**: Changed to `./boilerplate/boilerplate.ejs`, passed `statusCode` from `app.js`, and added navigation buttons.
- **Verification**: Verified in `scratch/test_phase5.js`.

---

## Fixes Applied
1. Updated `controllers/seller.js` `allowedStatuses` to `["Placed", "Packed", "Shipped", "Delivered", "Cancelled"]`.
2. Added "Forgot password?" link in `views/user/login.ejs`.
3. Created two-step OTP request & verification card in `views/user/Account/forgetPassword.ejs`.
4. Fixed placeholder sidebar links in `views/admin/dashboard.ejs` and `views/admin/salesReport.ejs`.
5. Converted navbar search containers to GET forms targeting `/api/products/search` in `views/layouts/navbar.ejs`.
6. Guarded `productImg` against null in `public/js/script.js`.
7. Added "View Receipt" link to `views/user/Account/orders.ejs`.
8. Replaced `w-screen` with `w-full` in `register.ejs`, `categoryProducts.ejs`, and admin edit views.
9. Added empty state displays in `index.ejs`, `categories.ejs`, and `categoryProducts.ejs`.
10. Added graceful ObjectId validation checks in `routes/admin.js`.
11. Updated `views/error.ejs` and `app.js` error handler to render status codes and home navigation cleanly.

---

## Files Changed

| File | Changes Made |
| :--- | :--- |
| `controllers/seller.js` | Synchronized `allowedStatuses` with `Order` model enum |
| `views/user/login.ejs` | Added "Forgot password?" link |
| `views/user/Account/forgetPassword.ejs` | Implemented Step 1 (Request OTP) and Step 2 (Verify OTP) UI |
| `views/layouts/navbar.ejs` | Converted search inputs to `<form action="/api/products/search" method="GET">` |
| `public/js/script.js` | Added null guard for `productImg` |
| `views/user/Account/orders.ejs` | Added "View Receipt &rarr;" link pointing to `/api/payment/confirmation/:id` |
| `views/admin/dashboard.ejs` | Fixed sidebar links to Users, Products, and Storefront |
| `views/admin/salesReport.ejs` | Fixed sidebar links to Users, Products, and Storefront |
| `views/products/index.ejs` | Added empty state when search/catalog returns 0 products |
| `views/products/categories.ejs` | Added empty state and enhanced category card styling |
| `views/products/categoryProducts.ejs` | Changed `w-screen` to `w-full`, added safe image fallback and empty state |
| `views/user/register.ejs` | Changed `w-screen` to `w-full` for responsive stability |
| `views/admin/users/edit.ejs` | Changed `w-screen` to `w-full` |
| `views/admin/products/edit.ejs` | Changed `w-screen` to `w-full` |
| `routes/admin.js` | Added `ObjectId.isValid` validation for user and product ID routes |
| `views/error.ejs` | Fixed layout path to relative `./boilerplate/boilerplate.ejs`, added status code and navigation |
| `app.js` | Passed `statusCode` to `error.ejs` in global error handler |

---

## Tests Created
- **`scratch/test_phase5.js`**:
  - Test 1: Buyer Password Reset & OTP Verification Flow (OTP generation, timing-safe buffer compare, attempt exhaustion).
  - Test 2: Product Search & Category Filtering Logic (Regex sanitization, category set uniqueness).
  - Test 3: Seller Order Status Enum Consistency (Mongoose enum parity, invalid status rejection).
  - Test 4: Admin Management Parameter Guards (ObjectId validation tests).
  - Test 5: EJS Views Syntax & Layout Verification (35 templates scanned for valid layout paths and responsive classes).
  - Test 6: Error & 404 Graceful Template Rendering (Validates status codes and return home link).
  - Test 7: Security Regressions & Razorpay Zero-Check (Confirms 0 Razorpay dependencies/imports, active CSRF meta tags).

---

## Tests Run
1. `node -c <all backend files>`: Syntax check across all JavaScript source files.
2. `node test.js`: MongoDB Atlas live connection smoke test.
3. `node scratch/test_phase1.js`: Phase 1 regression suite (cart/wishlist deletion, data integrity).
4. `node scratch/test_phase2.js`: Phase 2 regression suite (security, privilege escalation, CSRF, rate limiter).
5. `node scratch/test_phase3.js`: Phase 3 regression suite (checkout, fake payment simulation, order creation).
6. `node scratch/test_phase3_5.js`: Phase 3.5 verification suite (inventory concurrency, atomicity, idempotency locks).
7. `node scratch/test_phase4.js`: Phase 4 regression suite (database constraints, indexes, query optimizations, pagination).
8. `node scratch/test_phase5.js`: Phase 5 QA verification suite.

---

## Test Results

```text
Syntax Check:              ✅ PASSED (0 syntax errors across all JS files)
MongoDB Connection:        ✅ PASSED (Clean Atlas connection, 0 leaked credentials)
Phase 1 Test Suite:        ✅ PASSED (6/6 integration tests passed)
Phase 2 Test Suite:        ✅ PASSED (9/9 security tests passed)
Phase 3 Test Suite:        ✅ PASSED (9/9 checkout & payment tests passed)
Phase 3.5 Test Suite:      ✅ PASSED (11/11 concurrency & hardening tests passed)
Phase 4 Test Suite:        ✅ PASSED (7/7 database & performance tests passed)
Phase 5 Test Suite:        ✅ PASSED (7/7 QA & frontend audit tests passed)
```

---

## Remaining Issues
- None. All identified functional, security, UX, and layout issues have been addressed and verified.

---

## Final Status
**GATE STATUS: PASSED**
- No critical issues remain.
- No high-severity functional issues remain undocumented or unaddressed.
- All regression suites (Phases 1, 2, 3, 3.5, 4, 5) pass cleanly.
- Major buyer, seller, and admin flows have been comprehensively verified.
- `PHASE_5_REPORT.md` has been successfully created.
