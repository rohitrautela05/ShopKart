# ShopKart Phase 7: Discount & Coupon System Improvement Final Report

## Executive Summary

The **ShopKart Discount & Coupon System (Phase 7)** has been successfully designed, implemented, hardened, and verified. 
Existing product-level discounts have been preserved and unified with a brand-new, server-authoritative **Coupon System**. The system guarantees zero price tampering, atomic usage increments with concurrency protections, seamless Cart and Buy Now checkout parity, and comprehensive Admin management with live dashboard KPI tracking.

All **15 automated regression and unit test suites** passed with a **100% pass rate**.

---

## 1. Authoritative Pricing Architecture & Hierarchy

To prevent client-side price tampering or inconsistent multi-tier discount math, all order calculations are centralized server-side in [`utility/pricing.js`](file:///d:/Codes/ShopKart-main/utility/pricing.js).

### Strict Calculation Hierarchy:
1. **Gross Product Base Price**: authoritatively derived from the database [`Product.price`](file:///d:/Codes/ShopKart-main/models/Product.js).
2. **Product-Level Discount**:
   $$\text{unitEffectivePrice} = \begin{cases} \text{product.discountPrice} & \text{if } \text{product.discountPercentage} > 0 \text{ and } \text{discountPrice} > 0 \\ \text{product.price} & \text{otherwise} \end{cases}$$
3. **Subtotal (Post-Product Discount)**:
   $$\text{subtotal} = \sum (\text{unitEffectivePrice} \times \text{quantity})$$
4. **Coupon Discount**:
   - Evaluated **strictly against the subtotal** (never against the gross price prior to product discounts).
   - **Percentage Discounts**: $\text{subtotal} \times \frac{\text{discountValue}}{100}$, capped at `maximumDiscount` if defined.
   - **Fixed Amount Discounts**: $\min(\text{subtotal}, \text{discountValue})$.
   - **Clamping**: The coupon discount can never exceed the subtotal.
5. **Final Payable Total**:
   $$\text{finalTotal} = \max(0, \text{subtotal} - \text{couponDiscount})$$
   *(Negative order totals are mathematically impossible).*

---

## 2. Models & Data Architecture

### A. Coupon Model ([`models/Coupon.js`](file:///d:/Codes/ShopKart-main/models/Coupon.js))
- **`code`**: Unique, trimmed, and normalized to uppercase via schema setters and pre-save hooks (`save20` $\rightarrow$ `SAVE20`).
- **`discountType`**: Enum `["PERCENTAGE", "FIXED"]`.
- **`discountValue`**: Validated positive number; percentage discounts strictly validated $\le 100\%$.
- **`minimumOrderValue`**: Minimum required subtotal for coupon eligibility.
- **`maximumDiscount`**: Optional ceiling cap for percentage discounts.
- **`startsAt` & `expiresAt`**: Promotion date boundaries.
- **`usageLimit` & `usedCount`**: Global campaign limits with atomic reservations.
- **`perUserLimit` & `usedBy`**: Array tracking `{ user, order, usedAt }` enforcing per-buyer restrictions.
- **`active`**: Fast administrative enable/disable toggle.
- **Indexes**: Unique index on `code`; compound index on `{ active: 1, expiresAt: 1 }`.

### B. Order Model Snapshots ([`models/Order.js`](file:///d:/Codes/ShopKart-main/models/Order.js))
Financial records remain immutable and verifiable even if product prices or coupons change later:
- **`items[].originalPrice`**: Base catalog price at the moment of checkout.
- **`items[].price`**: Effective discounted unit price paid.
- **`originalAmount`**: Gross order total before any discounts.
- **`productDiscountAmount`**: Total savings from catalog-level product discounts.
- **`subtotalAmount`**: Net amount before coupon application.
- **`coupon.code` & `coupon.discount`**: Snapshot of the coupon applied and exact monetary deduction.
- **`totalAmount`**: Final amount paid by customer.

---

## 3. Checkout & Buyer Experience

### Features Implemented:
1. **Cart & Buy Now Parity**: Both cart checkout and single-product "Buy Now" flow support coupon application, dynamic recalculation, and removal.
2. **HTML Nested-Form Guard**: Standard HTML forbids nesting `<form>` elements. In [`views/payment/checkout.ejs`](file:///d:/Codes/ShopKart-main/views/payment/checkout.ejs), the coupon application and removal actions use standalone hidden forms outside the primary checkout form, triggered cleanly via JavaScript helper functions (`submitCouponAction()`).
3. **Session State Isolation**: `req.session.appliedCoupon` tracks active buyer coupons across redirects. If cart contents change such that minimum order value is no longer satisfied, the checkout engine automatically notifies the buyer and clears the invalid coupon.
4. **Detailed Receipt Breakdown**:
   - Checkout page, Admin order views ([`views/admin/orders/show.ejs`](file:///d:/Codes/ShopKart-main/views/admin/orders/show.ejs)), and Buyer order confirmation ([`views/payment/confirmation.ejs`](file:///d:/Codes/ShopKart-main/views/payment/confirmation.ejs)) clearly itemize **Gross Total**, **Product Savings**, **Coupon Savings**, and **Final Amount**.

---

## 4. Admin Coupon Management

A complete administrative interface has been added to the marketplace management suite:
- **Index View ([`views/admin/coupons/index.ejs`](file:///d:/Codes/ShopKart-main/views/admin/coupons/index.ejs))**:
  - Live filter by status (`All`, `Active`, `Expired`, `Inactive`).
  - Search by coupon code.
  - Badges for status: Active, Expired, Usage Limit Reached, Inactive.
  - Quick action buttons: Quick Toggle (Active/Inactive), Edit, and Delete with CSRF tokens.
- **Creation View ([`views/admin/coupons/new.ejs`](file:///d:/Codes/ShopKart-main/views/admin/coupons/new.ejs))**:
  - Interactive form with dynamic unit indicators (`%` vs `₹`), live uppercase code formatting, date pickers, and limits.
- **Edit View ([`views/admin/coupons/edit.ejs`](file:///d:/Codes/ShopKart-main/views/admin/coupons/edit.ejs))**:
  - Pre-filled inputs with usage statistics banner (`X uses recorded`).
- **Sidebar & Dashboard Integration**:
  - Added dedicated **Coupons** link with ticket icon and active tab detection in [`views/admin/partials/sidebar.ejs`](file:///d:/Codes/ShopKart-main/views/admin/partials/sidebar.ejs).
  - Added 5th metric card for **Active Coupons** directly on the Admin Dashboard ([`views/admin/dashboard.ejs`](file:///d:/Codes/ShopKart-main/views/admin/dashboard.ejs)).

---

## 5. Concurrency, Atomicity & Rollback Guarantees

1. **Atomic Coupon Reservation**:
   - When an order is submitted, coupon consumption uses atomic `Coupon.findOneAndUpdate`:
     ```javascript
     {
         code: couponCode,
         active: true,
         $or: [{ usageLimit: null }, { $expr: { $lt: ["$usedCount", "$usageLimit"] } }]
     },
     {
         $inc: { usedCount: 1 },
         $push: { usedBy: { user: buyerId, usedAt: new Date() } }
     }
     ```
   - If parallel checkouts exceed the campaign limit, the query returns `null` and the request safely halts before inventory is touched.
2. **Multi-Item Inventory Safety**:
   - Stock decrements atomically conditional on `{ stock: { $gte: quantity } }`.
   - If stock decrement or order creation fails, both inventory and coupon usage counts are immediately rolled back.
3. **Order Cancellation Restoration**:
   - When an administrator cancels an order via [`controllers/admin.js`](file:///d:/Codes/ShopKart-main/controllers/admin.js) (`updateOrderStatus`), product stock is restored and the coupon's `usedCount` is atomically decremented (`$inc: { usedCount: -1 }`).

---

## 6. Verification & Test Results

All 15 test suites were executed sequentially and verified with zero errors:

| Test Suite | Focus Area | Result |
| :--- | :--- | :---: |
| `scratch/test_discount_coupon.js` | Coupon Model, Pricing Engine, Checkout, Concurrency, Rollbacks, Views | **PASS (0)** |
| `scratch/test_admin_overhaul.js` | Admin Routes, RBAC, Financial Aggregations, Stock Restoration | **PASS (0)** |
| `scratch/test_production_readiness.js` | Node 20+, Multer 5MB, Security Headers, Session Fixation | **PASS (0)** |
| `scratch/test_deep_debug_audit.js` | Address Mobile Number, Cart Routes, Orders Navigation, Null Safety | **PASS (0)** |
| `scratch/test_auth_without_email.js` | Direct Login, Zero Email/OTP Remnants, Password Hashing | **PASS (0)** |
| `scratch/test_production_issues_fixes.js` | CSRF Middleware, Boilerplate Flash Locals, Joi Schemas | **PASS (0)** |
| `scratch/test_final.js` | Full Production Gate, Realistic User Journeys A–F | **PASS (0)** |
| `scratch/test_phase6.js` | Filtering, Sorting, Pagination Query Preservation, Quantities | **PASS (0)** |
| `scratch/test_phase5.js` | Full QA, EJS Syntax, Error Templates, Seller Consistency | **PASS (0)** |
| `scratch/test_phase4.js` | DB Indexes, Referential Integrity, Schema Constraints | **PASS (0)** |
| `scratch/test_phase3_5.js` | Idempotency Tokens, DB Concurrency Lock, Stock Ceiling | **PASS (0)** |
| `scratch/test_phase3.js` | Checkout, Fake Payment (Card, UPI, COD, EMI), Stock Decrement | **PASS (0)** |
| `scratch/test_phase2.js` | Privilege Escalation, IDOR, Address Safety, CSRF, Rate Limiter | **PASS (0)** |
| `scratch/test_phase1.js` | Cart/Wishlist Deletion Logic, Admin Updates, Image Fallbacks | **PASS (0)** |
| `npm test` | Application Entrypoint Database Connection Validation | **PASS (0)** |

---

## 7. Security & Business Continuity Compliance

- **No Email / OTP**: Zero email sending, OTP flows, or password reset dependencies were introduced.
- **No External Payment Services**: Simulated fake payment mechanism remained fully intact with zero Razorpay remnants.
- **CSRF Protection**: All coupon management and checkout endpoints require valid CSRF tokens.
- **RBAC Authorization**: Admin coupon routes are protected with `isAdmin`; checkout is protected with buyer authentication.
