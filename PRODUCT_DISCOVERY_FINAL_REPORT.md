# PHASE 9 — PRODUCT DISCOVERY, RECOMMENDATIONS & PRODUCT COMPARISON FINAL REPORT

**Project:** ShopKart  
**Phase:** Phase 9 — Product Discovery, Recommendations & Product Comparison  
**Status:** COMPLETE & VERIFIED  
**Date:** September 20, 2026  

---

## 1. Executive Summary

Phase 9 significantly elevates ShopKart's discovery experience by introducing a production-grade suite of product exploration, personalized merchandising, and side-by-side comparison features built seamlessly on top of the established Phase 1–8 foundations.

Key achievements in this phase include:
- **Advanced Search & Multi-Parameter Filtering:** Hardened keyword search querying title, category, and description with ReDoS and regex character escaping; combined with category, price range, stock availability, discount, and minimum customer rating filters.
- **Strict Whitelist Sorting:** Server-side sorting strictly whitelisted against an explicit list (`newest`, `price_asc`, `price_desc`, `rating`, `discount`, `popular`), completely neutralizing MongoDB query operator injection.
- **Pre-computed Rating Metadata & Indexes:** Added `averageRating` and `reviewCount` to the Product schema, with background synchronization on review creation and deletion, eliminating expensive N+1 aggregation queries.
- **Recently Viewed Products:** Bounded, deduplicated session tracking (capped at 10 items) that moves viewed products to the top and gracefully filters out deleted items.
- **Related Products Merchandising:** Context-aware product recommendations displayed on product detail pages, prioritizing in-stock items within the same category and excluding the current product.
- **Personalized Recommendations:** Deterministic recommendation algorithm that analyzes interaction category weights from the user's recently viewed history, wishlist, and past orders, with automatic fallback to popular and top-rated in-stock items.
- **Product Comparison Engine:** Side-by-side comparison page supporting up to 4 products with safe attribute display, duplicate prevention, and remove/clear controls.
- **100% Test Suite Pass Rate:** All 10 suites in the new automated test suite (`scratch/test_product_discovery.js`), along with all 15 previous regression suites and `npm test`, passed without errors.

---

## 2. Files Changed & Created

### Modified Files:
1. `models/Product.js`:
   - Added `averageRating` (Number, default 0, min 0, max 5).
   - Added `reviewCount` (Number, default 0, min 0).
   - Added compound and single-field performance indexes: `{ category: 1, price: 1 }`, `{ price: 1 }`, `{ averageRating: -1 }`, `{ createdAt: -1 }`, `{ sold: -1 }`.
2. `routes/review.js`:
   - Added `syncProductRatings(productId)` helper to calculate and update `product.averageRating` and `product.reviewCount` when reviews are posted or deleted.
3. `controllers/product.js`:
   - Updated `buildProductFilterAndSort` to support sanitized search queries, rating filtering (`minRating`), and strict whitelist sorting.
   - Updated `allProducts` to fetch and pass `recommendedProducts`.
   - Updated `showProduct` to record views, fetch `relatedProducts` and `recentlyViewedProducts`, and pass `isInComparison`.
   - Added comparison controller actions: `renderComparePage`, `addCompareProduct`, `removeCompareProduct`, `clearCompareProducts`.
   - Exported `buildProductFilterAndSort` and `escapeRegex` for testability.
4. `routes/product.js`:
   - Registered `/compare` routes (`GET /compare`, `POST /compare/clear`, `POST /compare/:id/remove`, `POST /compare/:id`) **before** `/:id` to prevent routing collisions.
5. `app.js`:
   - Added global `res.locals.compareCount` badge counter.
   - Wrapped `app.listen` in `if (require.main === module)` and exported `app` for testing compatibility.
6. `views/layouts/navbar.ejs`:
   - Added "Compare" navigation links with real-time count badges to desktop navbar and mobile drawer.
7. `views/products/index.ejs`:
   - Added Min Rating filter dropdown and "Highest Rated" sort option.
   - Added "Recommended For You" merchandising section.
   - Added Compare button on product cards and average rating badges.
8. `views/products/show.ejs`:
   - Added "Add to Compare" / "Compared" button in the product details header.
   - Added customer rating badge with review count.
   - Added Related Products grid section.
   - Added Recently Viewed Products strip.

### Created Files:
1. `utility/recommendations.js`:
   - Modular helper utility providing `recordRecentlyViewed`, `getRecentlyViewedProducts`, `getRelatedProducts`, `getPersonalizedRecommendations`, `addToComparison`, `removeFromComparison`, `clearComparison`, and `getComparisonProducts`.
2. `views/products/compare.ejs`:
   - Responsive side-by-side comparison view displaying up to 4 products with available slot placeholders, remove buttons, clear all button, and complete product attribute rows.
3. `scratch/test_product_discovery.js`:
   - Comprehensive automated test suite covering search, filtering, sorting, pagination, recently viewed, related products, recommendations, comparison, security hardening, and EJS template integrity.

---

## 3. Features Implemented

### 1. Advanced Product Search
- Keyword searches across `title`, `category`, and `description` using MongoDB `$or` queries.
- Input string length capped at 100 characters.
- Sanitized using `escapeRegex` to prevent ReDoS (Regular Expression Denial of Service) and regex syntax errors.
- Empty search queries cleanly omitted from the MongoDB query filter.

### 2. Multi-Parameter Filtering
- **Category:** Matches category or bypasses when set to "all".
- **Price Range:** Validates numeric values; ensures `minPrice >= 0` and `maxPrice >= minPrice`. Malformed or negative prices are discarded safely.
- **Stock Availability:** `inStock=true` filters for `stock > 0`.
- **Discount:** `hasDiscount=true` filters for `discountPercentage > 0`.
- **Customer Rating:** `minRating` (1 to 5) filters for `averageRating >= minRating`.
- **Compound Queries:** All filters can be combined simultaneously into a single optimized query.

### 3. Server-Side Whitelist Sorting
- Strictly accepts only whitelisted sorting identifiers:
  - `newest` -> `{ createdAt: -1 }` (Default)
  - `price_asc` -> `{ price: 1, _id: 1 }`
  - `price_desc` -> `{ price: -1, _id: -1 }`
  - `rating` -> `{ averageRating: -1, reviewCount: -1, createdAt: -1 }`
  - `discount` -> `{ discountPercentage: -1, createdAt: -1 }`
  - `popular` -> `{ sold: -1, createdAt: -1 }`
- Unrecognized or malicious sort strings (e.g. `?sort[$where]=...`) immediately fall back to `newest`.

### 4. Server-Side Pagination
- Default page size: 12 items (clamped between 1 and 48).
- Page numbers clamped to `page >= 1`.
- Total products calculated via `Product.countDocuments(filter)`.
- Query parameters preserved across pagination links to maintain active filters during browsing.

### 5. Recently Viewed Products
- Stored in `req.session.recentlyViewed`.
- Strictly bounded to the latest 10 products.
- Deduplication: Viewing an already viewed product moves it to position 0 (most recent).
- Safe retrieval: Product existence verified via database lookup; deleted or invalid product IDs are pruned automatically.

### 6. Related Products
- Displayed on the product detail page (`/api/products/:id`).
- Queries items sharing the current product's category while strictly excluding the current product ID.
- Prioritizes in-stock items and top sellers (`{ stock: -1, sold: -1, createdAt: -1 }`).
- If category has fewer than 4 items, supplements with top-rated items from other categories.

### 7. Deterministic Personalized Recommendations
- Multi-signal scoring algorithm analyzing:
  - Recently viewed categories (+2 weight per view)
  - Wishlist categories (+3 weight per item)
  - Past order categories (+4 weight per item)
- Identifies top interaction categories and retrieves in-stock products, excluding items the user has already viewed or purchased.
- Fallback mechanism: For guests or users without interaction history, automatically retrieves top-selling, highest-rated in-stock products.
- Strict isolation: Only accesses the calling user's authorized session and user ID.

### 8. Product Comparison
- Session-backed list (`req.session.comparison`) with maximum capacity of 4 products.
- Validates all ObjectIds server-side.
- Idempotent: Adding an existing item does not consume extra comparison slots.
- Exposes only safe public attributes (title, price, discountPrice, stock, category, rating, sold, image, description).
- Actions supported:
  - `POST /api/products/compare/:id` (Add product)
  - `POST /api/products/compare/:id/remove` (Remove single product)
  - `POST /api/products/compare/clear` (Clear all products)
  - `GET /api/products/compare` (Render comparison page)

---

## 4. Security Measures

1. **MongoDB Operator Injection Prevention:**
   All query fields (`q`, `category`, `minPrice`, `maxPrice`, `sort`, `minRating`, `inStock`, `hasDiscount`) are sanitized and cast. No raw user query objects are passed into Mongoose filter objects.
2. **ReDoS (Regular Expression Denial of Service) Protection:**
   The `escapeRegex` utility escapes all special regex characters (`[-[\]{}()*+?.,\\^$|#\s]`) before compiling `RegExp`.
3. **Strict Whitelist Sorting:**
   Sort inputs are strictly compared against an array of allowed strings.
4. **ObjectId Validation:**
   All product ID inputs across comparison, recently viewed, and detail routes validate `mongoose.Types.ObjectId.isValid()`.
5. **Session-Bound Storage & Isolation:**
   Comparison lists and recently viewed records are scoped to the individual user session. Recommendations query only the authenticated user's records.
6. **CSRF Protection Preservation:**
   All state-mutating comparison endpoints (`POST /compare/:id`, `POST /compare/:id/remove`, `POST /compare/clear`) respect CSRF protection and support both standard form submissions and XHR/JSON requests.

---

## 5. Database & Performance Optimizations

1. **Denormalized Rating Metadata:**
   Added `averageRating` and `reviewCount` to `Product.js`. Maintained asynchronously during review creation and deletion, avoiding expensive aggregate queries during catalog browsing.
2. **Compound & Single Indexes:**
   - `{ category: 1, price: 1 }`: Fast category filtering with price sorting.
   - `{ price: 1 }`: Fast price range queries and price sorting.
   - `{ averageRating: -1 }`: Fast index scan for highest-rated queries.
   - `{ createdAt: -1 }`: Fast newest product queries.
   - `{ sold: -1 }`: Fast best-seller queries.
3. **Lean Queries & Selective Projection:**
   All discovery, recommendation, recently viewed, and comparison queries use `.lean()` and explicit `.select(...)` projections.

---

## 6. Automated Test Results

### Phase 9 Test Suite (`scratch/test_product_discovery.js`)

| Test Suite | Description | Status |
|---|---|---|
| **Suite 1** | Advanced Keyword Search & Regex Escaping | **PASS** |
| **Suite 2** | Multi-Parameter Filtering (Category, Price, Rating, Stock) | **PASS** |
| **Suite 3** | Whitelist Sorting & MongoDB Injection Hardening | **PASS** |
| **Suite 4** | Pagination Boundaries & Limit Clamping | **PASS** |
| **Suite 5** | Recently Viewed Products Tracking & Deduplication | **PASS** |
| **Suite 6** | Related Products Query & Exclusion Logic | **PASS** |
| **Suite 7** | Deterministic Recommendations & Fallback Behavior | **PASS** |
| **Suite 8** | Product Comparison (Capacity 4, Duplicate, Remove, Clear) | **PASS** |
| **Suite 9** | Security Hardening & Pre-computed Index Verification | **PASS** |
| **Suite 10** | EJS View Template Rendering Integrity | **PASS** |

### Complete Regression Test Results (Previous Phases)

| Test Suite | File | Status |
|---|---|---|
| Order Cancellation & Returns / Refunds | `scratch/test_cancellation_return.js` | **PASS** |
| Discount & Coupon System | `scratch/test_discount_coupon.js` | **PASS** |
| Admin Panel Overhaul | `scratch/test_admin_overhaul.js` | **PASS** |
| Authentication Without Email / OTP | `scratch/test_auth_without_email.js` | **PASS** |
| Deep Debugging & Reliability Audit | `scratch/test_deep_debug_audit.js` | **PASS** |
| Production Issues & CSRF Fixes | `scratch/test_production_issues_fixes.js` | **PASS** |
| Production Readiness & Deployment Audit | `scratch/test_production_readiness.js` | **PASS** |
| Final Production Gate & Audit | `scratch/test_final.js` | **PASS** |
| Phase 1: Cart, Wishlist & Admin Dependencies | `scratch/test_phase1.js` | **PASS** |
| Phase 2: Security, Access Control & IDOR | `scratch/test_phase2.js` | **PASS** |
| Phase 3: Checkout, Simulated Payment & Order Safety | `scratch/test_phase3.js` | **PASS** |
| Phase 3.5: Concurrency & Lock Verification | `scratch/test_phase3_5.js` | **PASS** |
| Phase 4: Database Constraints & Architecture | `scratch/test_phase4.js` | **PASS** |
| Phase 5: Full QA & Frontend Layouts | `scratch/test_phase5.js` | **PASS** |
| Phase 6: Product Features & Live Metrics | `scratch/test_phase6.js` | **PASS** |
| Project Standard Test Script | `npm test` (`test.js`) | **PASS** |

---

## 7. Manual Smoke Test Verification

A live HTTP smoke test was executed against the running application instance on port 8081:

| Route / Action | Expected Result | Actual Result |
|---|---|---|
| `GET /api/products` | 200 OK — Render catalog with filter toolbar & recommendations | **PASS** (HTTP 200) |
| `GET /api/products/compare` | 200 OK — Render comparison table / empty state | **PASS** (HTTP 200) |
| `GET /api/products/search?q=test` | 200 OK — Render keyword search results | **PASS** (HTTP 200) |
| `GET /api/products?category=all&sort=rating&minRating=4` | 200 OK — Render rated products sorted by rating | **PASS** (HTTP 200) |
| `GET /api/products?minPrice=100&maxPrice=5000&sort=price_asc` | 200 OK — Render price filtered catalog sorted by price | **PASS** (HTTP 200) |

---

## 8. Known Limitations & Future Improvements

1. **Guest Recommendations Across Sessions:**
   Currently, guest recommendations rely on `req.session.recentlyViewed`. If a guest clears browser cookies, their browsing history resets to the fallback recommendations.
2. **Comparison Table Expandability:**
   The comparison table displays key structured attributes (pricing, category, stock, rating, popularity, description). Custom seller specifications (e.g. dimensions, color variants) could be added if product schemas are expanded in future phases.

---

## 9. Final Conclusion

Phase 9 (Product Discovery, Recommendations & Product Comparison) has been implemented cleanly, securely, and in full compliance with all specifications and architectural constraints. All automated unit, integration, and regression suites passed with zero failures.
