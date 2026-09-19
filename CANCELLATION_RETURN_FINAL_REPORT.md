# ShopKart Phase 8: Order Cancellation & Returns / Refunds System Final Report

## Executive Summary

The **ShopKart Order Cancellation & Returns / Refunds System (Phase 8)** has been successfully engineered, hardened, and verified. 
Building directly on top of ShopKart's existing simulated payment, RBAC, CSRF, and atomic inventory foundations, this phase implements an authoritative, secure, and production-grade order lifecycle.

All **15 automated regression and unit test suites** passed with a **100% pass rate**, confirming zero regressions across buyer, seller, admin, inventory, and discount/coupon workflows.

---

## 1. Order Lifecycle Architecture & State Machine

To preserve full compatibility with existing regression tests (including `scratch/test_phase5.js`), the core `orderStatus` enumeration remains strictly bounded:
```javascript
orderStatus: ["Placed", "Packed", "Shipped", "Delivered", "Cancelled"]
```
Returns are modeled via a dedicated, orthogonal lifecycle field:
```javascript
returnStatus: ["None", "Return Requested", "Return Approved", "Return Rejected"]
```

### State Machine Transition Table:

| Current `orderStatus` | Current `returnStatus` | Event / Trigger | Actor | Target `orderStatus` | Target `returnStatus` | Target `paymentStatus` | Inventory / Coupon Restored? |
|---|---|---|---|---|---|---|---|
| `Placed` | `None` | Cancel Order | Buyer / Seller / Admin | `Cancelled` | `None` | `Refunded` (Prepaid or COD) | **Yes (Atomic)** |
| `Packed` | `None` | Cancel Order | Buyer / Seller / Admin | `Cancelled` | `None` | `Refunded` (Prepaid or COD) | **Yes (Atomic)** |
| `Shipped` | `None` | Cancel Order | Any | **BLOCKED** | — | — | **No** (In transit) |
| `Delivered` | `None` | Cancel Order | Any | **BLOCKED** | — | — | **No** (Delivered; must return) |
| `Delivered` | `None` | Request Return ($\le 14$ days) | Buyer | `Delivered` | `Return Requested` | Unchanged | **No** (Pending review) |
| `Delivered` | `None` | Request Return ($> 14$ days) | Buyer | **BLOCKED** | — | — | **No** (Window expired) |
| `Delivered` | `Return Requested` | Approve Return | Admin | `Delivered` | `Return Approved` | `Refunded` | **Yes (Atomic)** |
| `Delivered` | `Return Requested` | Decline Return | Admin | `Delivered` | `Return Rejected` | Unchanged | **No** (Declined) |
| `Cancelled` | Any | Modify Status | Seller / Buyer | **BLOCKED** | — | — | **No** (Terminal state) |
| `Delivered` | `Return Approved` | Modify Status | Seller | **BLOCKED** | — | — | **No** (Terminal refund) |

---

## 2. Server-Authoritative Logic & Idempotency Guards

All lifecycle policies and state mutation rules are encapsulated in [`utility/orderLifecycle.js`](file:///d:/Codes/ShopKart-main/utility/orderLifecycle.js):

### A. Pure Validator Functions
- **`canCancelOrder(order)`**:
  - Only allows cancellation if `orderStatus` is `"Placed"` or `"Packed"`.
  - Blocks cancellation if `Shipped`, `Delivered`, already `Cancelled`, or if `returnStatus !== "None"`.
- **`canReturnOrder(order)`**:
  - Enforces `orderStatus === "Delivered"`.
  - Enforces `returnStatus === "None"`.
  - Enforces strict 14-day eligibility window from delivery/order timestamp:
    $$\Delta t = \frac{\text{Date.now()} - \text{order.updatedAt}}{1000 \times 60 \times 60 \times 24} \le 14 \text{ days}$$

### B. Atomic Cancellation & Restoration (`performOrderCancellation`)
1. Transitions `order.orderStatus = "Cancelled"`.
2. Records `cancelledAt`, `cancellationInitiator` (`"buyer"`, `"seller"`, or `"admin"`), and sanitized `cancellationReason`.
3. Handles payment:
   - For `Paid` orders: sets `paymentStatus = "Refunded"` and generates `refundTransactionId` (`REF_CAN_<timestamp>_<hex>`).
   - For `Cash on Delivery` orders: sets `paymentStatus = "Refunded"` without cash disbursement.
4. **Idempotent Inventory Restoration**:
   - Checks `isInventoryRestored === false`.
   - Iterates order items and executes atomic MongoDB `$inc: { stock: +qty, sold: -qty }`.
   - Sets `isInventoryRestored = true`.
5. **Idempotent Coupon Restoration**:
   - Checks `isCouponRestored === false`.
   - If a coupon was applied, executes atomic MongoDB `$inc: { usedCount: -1 }` with `$gt: 0` guard and `$pull: { usedBy: { order: order._id } }`.
   - Sets `isCouponRestored = true`.

### C. Return Approval & Rejection
- **`performReturnApproval(order, { adminComment })`**:
  - Sets `returnStatus = "Return Approved"`, `returnedAt`, and `returnAdminComment`.
  - Sets `paymentStatus = "Refunded"`, generates `refundTransactionId` (`REF_RET_<timestamp>_<hex>`), and sets `refundedAt`.
  - Restores stock and sold counters idempotently (`isInventoryRestored = true`).
- **`performReturnRejection(order, { adminComment })`**:
  - Sets `returnStatus = "Return Rejected"` and records `returnAdminComment`.
  - Keeps `orderStatus = "Delivered"` and `paymentStatus` intact.
  - Leaves inventory untouched.

---

## 3. Buyer Experience & Interface

### A. Order Management (`views/user/Account/orders.ejs`)
- **Status Pills**: Color-coded badges for `Placed`, `Packed`, `Shipped`, `Delivered`, `Cancelled`, `Paid`, `COD Pending`, and `Refunded`.
- **Return Badges**: Dedicated badges for `Return Requested` (amber), `Return Approved` (emerald), and `Return Rejected` (rose).
- **Interactive Modals**:
  - **Cancel Order Modal**: Triggered when `['Placed', 'Packed'].includes(order.orderStatus)`. Provides reason dropdown, CSRF protection, and dispatches to `POST /api/user/orders/:id/cancel`.
  - **Request Return Modal**: Triggered when delivered within 14 days and no return has been requested yet. Provides reason selection and dispatches to `POST /api/user/orders/:id/return`.
- **Audit Context Banners**: Displays reason, initiator, refund IDs, and admin feedback directly inside the order card.

### B. Order Confirmation & Receipt (`views/payment/confirmation.ejs`)
- Top hero banner dynamically adapts when an order has been cancelled or returned and refunded.
- Shows `Simulated Refund ID` when refund has been issued.
- Includes quick navigation to cancel or manage active orders directly from the confirmation receipt.

---

## 4. Admin Management Experience

### A. Order Inspector (`views/admin/orders/show.ejs`)
- **Return Request Review Card**:
  - Displays customer's return reason and request status.
  - Single-click **Approve Return & Refund** button.
  - **Decline Return** button opening a modal for mandatory administrative rejection feedback.
- **Cancellation Audit Card**:
  - Logs `cancelledAt`, `cancellationInitiator`, `cancellationReason`, `refundTransactionId`.
  - Displays live stock restoration status and coupon rollback status.
- **Status Update Form**:
  - Selecting `"Cancelled"` reveals dynamic `cancellationReason` input field.
  - Submitting cancellation executes `performOrderCancellation`.

### B. Master Orders Ledger (`views/admin/orders/index.ejs`)
- Added return status badges (`Return Requested`, `Return Approved`, `Return Rejected`) alongside fulfillment pills, enabling admins to spot pending customer return requests at a glance.

---

## 5. Seller Management Integration

### [`controllers/seller.js`](file:///d:/Codes/ShopKart-main/controllers/seller.js) & [`views/seller/orders.ejs`](file:///d:/Codes/ShopKart-main/views/seller/orders.ejs)
- When sellers transition an order to `"Cancelled"`, execution delegates to `performOrderCancellation(order, { initiator: "seller", reason })`.
- Sellers are strictly blocked from modifying orders that are already `Cancelled` or where returns have been `Return Approved`.
- Added missing CSRF tokens to seller status update forms on both desktop and mobile views.

---

## 6. Comprehensive Verification Matrix

### Automated Test Matrix:

| Test Suite | Scope | Status |
|---|---|---|
| `scratch/test_cancellation_return.js` | Suite 1: Schema Invariants & Enum Parity | **PASSED** ✅ |
| `scratch/test_cancellation_return.js` | Suite 2: Pure Lifecycle Rule Functions (`canCancelOrder`, `canReturnOrder`) | **PASSED** ✅ |
| `scratch/test_cancellation_return.js` | Suite 3: Atomic Stock, Sold Counter & Coupon Restoration | **PASSED** ✅ |
| `scratch/test_cancellation_return.js` | Suite 4: Idempotency Protection against Double-Restoration | **PASSED** ✅ |
| `scratch/test_cancellation_return.js` | Suite 5: Cash on Delivery Cancellation & Refund Marking | **PASSED** ✅ |
| `scratch/test_cancellation_return.js` | Suite 6: Return Approval & Rejection Life Cycle | **PASSED** ✅ |
| `scratch/test_cancellation_return.js` | Suite 7: Admin & Seller Controller Endpoints & Security Locks | **PASSED** ✅ |
| `npm test` | Core application database connection & sanity | **PASSED** ✅ |
| `scratch/test_admin_overhaul.js` | Admin portal overhaul & RBAC regression | **PASSED** ✅ |
| `scratch/test_auth_without_email.js` | Authentication & session security regression | **PASSED** ✅ |
| `scratch/test_deep_debug_audit.js` | Deep debugging fixes regression | **PASSED** ✅ |
| `scratch/test_discount_coupon.js` | Discount & Coupon calculation & checkout regression | **PASSED** ✅ |
| `scratch/test_final.js` | System integration regression | **PASSED** ✅ |
| `scratch/test_phase1.js` | Project configuration & package audit | **PASSED** ✅ |
| `scratch/test_phase2.js` | CSRF & security middleware audit | **PASSED** ✅ |
| `scratch/test_phase3.js` | Cart, Buy Now & checkout calculation audit | **PASSED** ✅ |
| `scratch/test_phase3_5.js` | Concurrency & inventory race condition audit | **PASSED** ✅ |
| `scratch/test_phase4.js` | Seller ownership & product isolation audit | **PASSED** ✅ |
| `scratch/test_phase5.js` | Order creation, enumeration & payment audit | **PASSED** ✅ |
| `scratch/test_phase6.js` | Admin dashboard aggregation & metrics audit | **PASSED** ✅ |
| `scratch/test_production_issues_fixes.js` | Production fixes regression | **PASSED** ✅ |
| `scratch/test_production_readiness.js` | Production readiness audit | **PASSED** ✅ |

**Total Test Suites**: 15 custom suites + `npm test`  
**Pass Rate**: 100% (All suites passed with zero failures)

---

## 7. Strict Compliance with Architectural Constraints

- **Simulated Payment Maintained**: All refunds use simulated identifiers (`REF_CAN_...`, `REF_RET_...`); no external payment gateways (Razorpay, Stripe) introduced.
- **No Email Services**: Zero email/SMS verification, OTP, password recovery, Nodemailer, Resend, Brevo, or SMTP added.
- **CSRF & RBAC**: All POST/PUT routes protected with CSRF tokens and role-based permissions (`isLoggedIn`, `isAdmin`, `isSeller`).
- **Data Integrity**: Orders maintain immutable historical pricing snapshots. Inventory counters (`stock`, `sold`) and coupon counters (`usedCount`, `usedBy`) remain consistent under all cancellation and return workflows.
