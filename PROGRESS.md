# ShopKart polish · work log

Workspace `D:\Codes\ShopKart-main` · branch `shopkart-polish` · base `31c3ec0c717c2a56a1d8a37f247b626d21aa1472` (verified local HEAD and remote main). Use `git rev-parse HEAD` for the latest checkpoint and `git diff --name-only 31c3ec0..HEAD` for its full tracked file list. Main stays untouched.

## 2026-12-24 UTC · baseline

- Read project documentation, application, routes, controllers, data models, middleware, services, views, styles, scripts and tests. No project AGENTS.md. Existing CI runs checks only.
- Node 22.18.0, npm 10.9.3, MongoDB 8.2 in the local Server bin directory. Prepended it to PATH in test shells. Ran `npm test` (9/9) and `npm run test:integration` (20/20) before changes. Temporary replica sets only. No store database access.
- Verified headless Edge 159 launches with a temporary profile outside the restricted shell. Added Playwright Core for development checks. Local OAuth credentials unavailable. Keep Google exchange mocked, and all payments simulated.
- Next: capture the listing conflict and responsive baseline, then improve the shared UI and buyer, seller and admin flows. Add archive/restore, coupon eligibility, notification and validation coverage. Rerun regression suites, document and push only this branch.

## Continuation

Continue in the same ShopKart workspace and chat. Read this log, the attached task and the current branch status. Resume the outstanding work below the latest checkpoint without redoing verified changes. Use only isolated synthetic fixtures. Do not push to main, deploy, or touch the store database.


## 2026-12-24 22:21 UTC · test harness

- Added `tests/store.js` and `tests/browser.js`, a browser script in package.json, dev dependency in the lockfile and ignored local test-results. Headless Edge blocks all external app requests. Screenshots contain illustrations and invented test records only.
- Ran `npm run test:browser` at 320, 375, 430, 768, 1024 and 1440 px. 44 screens, 264 layouts. Seller performance spilled 11 px at 320. Sales report spilled 61 px at 320 and 6 px at 375. Other findings include duplicate password IDs, small actions and truncated navigation.
- Ran `node --test tests/listings.integration.js` twice. Both real seller and admin deletion paths returned HTTP 409 with the order-history message, even after resetting synthetic stock and sold counts to zero. Both call services/listings.js. The new failing regression is local until its fix lands.

## 2026-12-24 22:26 UTC · responsive foundation

- Based on `6e442b6`. Updated shared layouts, catalog, profile settings, seller reports, transaction forms, public styles/scripts and local fallback art. Replaced the external UI script and remote avatar fallbacks. All POST forms render CSRF fields. Added dialog focus handling, visible dismissible feedback, submission guards and navigation for each role.
- Ran `npm run build:css`, `npm test` (9/9), `npm run test:integration` (20/20). Edge `npm run test:browser` passed all 264 layouts, checking document overflow, duplicate IDs, control labels and POST tokens plus mobile navigation, filter cancellation, search and admin drawer behavior. Inspected actual 320, 430 and 1440 screenshots. Aligned the two mobile filter actions after inspection.
- Next: preserve history with archive/restore throughout storefront, inventory and checkout. Then finish buyer flows, seller/admin management, notification and coupon work, hardening and full regression.

## 2026-12-25 16:44 UTC · archive and storefront

- Resumed at `971b3f802024451a3decf31199d87aec2dc492f4`. The reported 409 came from listing deletion in `DELETE /api/products/:id` (seller) and `DELETE /api/admin/products/:id` (admin), both calling services/listings.js. No order deletion occurred. The shared controller now returns management feedback for conflicts. Both roles can archive and restore eligible listings. An admin hold requires admin restoration.
- Updated Product, Coupon, product/seller/admin/payment controllers and routes, listing, basket, catalog and checkout services, recommendations, seller analytics, pagination, shared listing controls, inventory, admin products, cart, wishlist, category, order and receipt views, workspace and generated styles. Historical dependencies block permanent deletion. Public discovery, active counts, variants and stock writes exclude archives. Stock and old snapshots are preserved.
- Added tests/listings.integration.js, extended checkout and Edge coverage. `npm run build:css`, `npm test` (9/9), `npm run test:integration` (28/28). Fixed missing await in recommendation fetch found by the archive regression. Tested concurrent archive/checkout, stale cart, cached categories, invoice preservation, other-seller denial and admin-only restoration. Edge required waiting for the filter close event and actual archive confirmation before checking navigation.
- Next work covers product details and reviews, saved addresses, checkout and order tracking, seller validation, scoped coupons, analytics, admin actions, notifications and remaining hardening. Real Google and media calls stay disabled.

- Edge passed 264/264 layouts and the seller confirmation, dismissal, archive, history lock and restore interaction on a 375 px phone. Visually reviewed updated cart at 320 and inventory at 430.

## 2026-12-25 16:49 UTC · browse and reviews

- Remote branch verified at `2b4ef9ce669fff5d47076779a38f0b778451ba0d` with main unchanged. Reworked product detail, gallery, recent items and two-column comparison. Updated product and login controllers, finishLogin, recommendation state and styles. Preserved bounded guest activity across session renewal for buyers. Added services/reviews.js and routed storefront and admin review moderation through it. Require the actual listing-review pair and a delivered purchase for submissions. Ratings, reviews and moderation history update transactionally.
- Added tests/buyer.integration.js and extended the integration script. Rebuilt CSS. `npm run test:integration` passed 31/31. Edge checked 48 layouts across eight pages. Reviewed desktop detail and phone comparison and detail screenshots. Next are buyer addresses, checkout, orders and shipments, followed by seller/admin, discounts, inbox, hardening and documentation.

## 2026-12-25 16:54 UTC · delivery and checkout

- Based on `aeccbb0`. Address utility, buyer-only address routes, shared fields and address lines, delivery estimate, checkout controller/view/script, payment failure and responsive styles updated. Scoped atomic edits and deletes preserve order snapshots. Validate Indian addresses and PINs. Require phone for saving, keep one-time and legacy delivery compatible. Use preset test instruments in the UI. Coupon changes replace the server quote and token together while preserving manual edits.
- Ran `npm run build:css`, `npm run test:integration` (31/31 before the last two tests), `node --test tests/buyer.integration.js` (5/5 with the new tests) and an 18-layout Edge check of addresses, checkout and receipt. The 375 px browser flow passed through gallery selection, quantity 2, Buy now, PIN estimate, applying and removing a real fixture coupon without losing address/EMI choices and placing a simulated card order. Inspected screenshots at 320, 375, 430.
- Next: shipment tracking and order history, seller/admin mutation validation, scoped promotions, notifications, full regression and docs.

## 2026-12-25 17:01 UTC · orders, payments and shipments

- Remote verified at `14826ef557beaad1ffa9f8d1b3b199717764a8d0`. Added controllers/orders.js and shipments.js, buyer receipt and history, seller shipment list and common actions, updated admin controls, Order model, orderLifecycle, checkout, fulfillment, inventory, invoice and orderEvents. Scoped searches and projections by buyer/seller, preserved historical ownership, required confirmation and version checks for staff edits, recorded return decisions. An unpaid cancellation now shows Not collected. COD becomes paid only at final delivery.
- Rebuilt CSS. `npm run test:integration` passed 33/33 and then the expanded `node --test tests/buyer.integration.js` passed 7/7. Edge passed 18 buyer and 18 seller/admin layouts plus completed checkout. Inspected receipt, orders and shipment screenshots. Widened the phone status picker after observing truncation. Added tests of duplicate restoration, shipment isolation, address and invoice ownership, version conflicts, COD, refund references and mixed order decisions. Next are listing validation and inventory alerts, scoped coupons and reporting, admin safeguards, notification center, security and final regression.

## 2026-12-25 17:12 UTC · catalog, uploads and account boundaries

- Based on `fdc1fd8`. Added catalogEdits service and controller, shared seller form and photo components, admin validation, live sale price controls, inventory history and notification hooks. Serialize catalog writes per seller. CSV imports and single listings share row validation, SKU/variant checks include archives, stale forms fail before overwriting stock. Fixed discount handler reading seller ID before initialization.
- Replaced the obsolete storage adapter with Cloudinary’s existing SDK and bounded multipart handling in cloudConfig.js, using Multer 2 (lockfile updated via `npm install --ignore-scripts --no-audit --no-fund`). Validate file signatures. Keep previous media until successful commit and clean up rejected uploads. Tests use mocked media only. Updated admin, profile and registration flows. Added services/accounts.js, permission/session renewal checks, audited admin edits/deletes and seller approval alerts, with tests of invalidated sessions, self-protection and protected history. No account migration.
- `npm run build:css`, `npm test` 9/9 (added the archive lookup mock after a unit timeout), `npm run test:integration` 40/40 before adding the last admin subtest. `node --test tests/seller.integration.js` 6/6 including that test. Mocked uploads, movement records, SKU races, rollback, low stock, price drops, restocks and concurrent session checks. 36/36 Edge layouts. Reviewed forms, discounts and revised seller shipment screen. Limited integration suite to three parallel replica sets.
- Next: eligibility and coupon management, historical allocations in reporting, inbox preferences and links, remaining admin and route checks, regression and docs. Real Google and Cloudinary credentials remain untested.

## 2026-12-29 19:40 UTC · scoped offers and redemptions

- Verified previous push at `a74eceecbf14e4ab7cfb874e8123bde07c183e62`. Added routes/coupons.js, services/coupons.js, utility/discountAllocation.js, a seller coupon editor and list, shared admin form, buyer feedback and tests/coupons.integration.js. Updated Coupon and Order models, pricing, checkout, inventory, admin category changes, routes, controllers, styles and browser flows. Codes support product/category intersection, seller ownership, optional sale exclusion, fixed or percentage savings, caps, IST dates, minimum eligible spend, global and per-buyer limits. Paise allocations persist per item. Admin pauses and used coupon history are protected. Renames update category restrictions in the same transaction.
- Ran `npm run build:css`, `npm test` (11/11), `npm run test:integration` (47/47). Repeated `node --test tests/coupons.integration.js` (6/6) after adding admin delete revision checks. Real replica set races for both usage limits and duplicate cancellation passed. Edge covered 36 layouts and another six seller editor layouts after a correction. Search preserved selected products and the saved coupon reopened correctly.
- Next work covers reports and correct historical coupon allocation, inbox preferences, route/security audit, complete regression and final setup and architecture docs.

## 2026-12-29 19:51 UTC · seller and admin sales

- Based on verified remote `3f3cf2753aa4ad07588b589e82b8e1fe0db65db5`. Added services/salesLedger.js and views/seller/period.ejs. Updated utility/sellerAnalytics.js and discountAllocation.js, adminSales, checkout, seller/admin/shipments controllers, sales and inventory views, admin seller catalog, responsive styles, CSV export and print action. One projected cursor per report uses purchase-time seller and coupon snapshots, integer paise and explicit missing-cost handling. Legacy unscoped discounts use proportional allocation from stored line values. Added date presets and bounded custom periods in IST, catalog search and paging. Admin stock counts exclude archives, leader figures now count paid units.
- Ran `npm run build:css`, `npm test` (13/13), targeted checkout and coupon integration (25/25), and Edge seller/admin checks (24 and 48 layouts). Reviewed 320, 430 and 1440 px screenshots. A subsequent regression run caught incorrect MongoDB variable references that removed shipment items. Repaired the projection and the same bug in the final coupon write guard, added direct database and browser assertions and fixed a timestamp scope error during extraction. Reran `npm run test:integration` (47/47) and Edge shipment and sales checks (12/12 including content). `git diff --check` clean.
- Next: inbox, alerts and preferences, security and route coverage, full regression and docs. Do not use store credentials or run scripts against the real database.

## 2026-12-29 19:57 UTC · in-app notifications

- Verified branch at `227843b575e859bed19adaca4a74bcf8ad70b75f`. Updated existing notification utilities, routes, controller, inbox and header views, workspace/admin CSS, app locals, catalog, inventory, listings, orderEvents and orderLifecycle. Added recipient-only open/read, safe internal destinations, paginated type and read filters, optional per-role preferences, unread badge counts, seller coupon-adjusted messages and threshold-based stock alerts. Restocks from cancellation, return and restoration respect preferences and archive status. No external messages.
- Added tests/notifications.integration.js and updated package.json and tests/browser.js. Ran `npm run build:css`, targeted notification integration (6/6), `npm test` (13/13), `npm run test:integration` (53/53) and 24 Edge layouts. Inspected 320 and 430 px inbox screenshots. Browser set an optional preference, opened a notification to the correct receipt and verified the unread filter emptied. `git diff --check` clean.
- Remaining: error handling, authentication, route and security checks, final browser and test sweep, README, SYSTEM_DESIGN and handoff.

## 2026-12-29 20:05 UTC · sign-in, forms and error recovery

- Based on remote `6e9811c63baf048c92f8dac22422788d4e24c21b`. Updated app.js, services/runtime.js, cloudConfig.js, account, product, cart, wishlist and auth routes/controllers, middleware and schema. Added utility/httpFeedback.js, rewrote token and rate-limit feedback, updated finishLogin, recommendation logging and error/registration/profile/upload templates. Removed form tokens from URLs and logs. Bounded file parsing precedes verification for ordinary multipart forms. Only verified requests can save media. Replaced raw conflict, rate limit and outage responses with role-aware recovery links or JSON. Restricted login return paths, Google callback configuration and OAuth session checks. Added S256 PKCE to the existing Google client. Kept password login for existing users and capped new bcrypt inputs at 72 bytes.
- Rebuilt CSS. Ran targeted seller, checkout, notifications integration (31/31), then full integration (53/53). Expanded tests/auth.integration.js and tests/shop.test.js, ran `npm test` (15/15) and mocked `node --test tests/auth.integration.js` (1/1) including wrong account, stale state, replay, nonce, PKCE, unverified email, no automatic merge and session rotation. Added and ran `node --test tests/security.integration.js` (7/7) across all admin sections, error handling, 429, bad tokens, file forms and permissions. No real Google or Cloudinary exchanges.
- Next: rendered route/link and responsive error-state checks, remaining store and admin quality review, full regression, README and SYSTEM_DESIGN.

## 2026-12-30 07:18 UTC · help and route coverage

- Resumed at verified branch head `f71ca066f512bc8bb86376370e73ff6fa6bb4c5b`. Updated app.js, views/support.ejs, workspace styles, tests/browser.js and tests/store.js. Added tests/renderedRoutes.js. Removed unverified default support contacts, supplied role-specific help and optional contact settings. Added missing-page, address editing and simulated decline browser scenarios. Checked the form method and destination against the running Express stack, visited internal links, rejected token-bearing URLs and checked page anchors and assets. Fixed the test after a cart button named action shadowed the DOM property.
- Ran `npm run build:css`. The final saved browser report from 2026-12-29 20:09 UTC records 300 layouts, 182 local links, 131 form targets, zero failures and zero issues. Reviewed the help, 404, payment decline, storefront and admin phone screenshots. Will repeat the full run after the remaining checks. `git diff --check` clean.
- Next: admin audit access, remaining historical data and query checks, final documentation, installation and regression.

## 2026-12-30 07:28 UTC · admin audit trail and accessibility

- Resumed from `eceb44f112e5290b2bfdd9adb67c60f9f11cd78f` on shopkart-polish. Updated controllers/admin.js, routes/admin.js and userAccount.js, models/Activity.js, services/accounts.js, adminView.js and listings.js, admin and profile views, catalog tiles, comparison, search landmarks, dashboard headers and admin.css. Added a searchable activity history, date filters, status and approval filters, bounded pagination, account edit revision checks, and dependency checks before deleting an unused account. Existing sales and account history remain intact.
- Extended tests/checkout.integration.js, security.integration.js, browser.js and added tests/accessibility.js plus the development-only axe-core dependency. Ran `node --test --test-concurrency=2 tests/security.integration.js tests/checkout.integration.js tests/seller.integration.js` (33/33). Ran `npm run build:css` and full browser checks twice. 306 layouts, 183 local links and 129 form targets had no structural issues. 102 scans initially reported 40 accessibility rules across screens, then 15 copies of one header label. Corrected the profile link and reran seven representative screens including admin at all six widths (42/42 layouts, 14 scans with zero violations). The browser saved an edited profile, cancelled a change in a dialog, confirmed an order update and found it in the activity history. Performed a dry run of npm ci without legacy peer flags in a separate directory.
- Next: final checkout, inventory history and visual quality review, full browser rerun, clean install and regression, documentation and handoff. Continue with synthetic data only.

## 2026-12-30 07:33 UTC · stock history

- GitHub checks passed at `ad8727fd9b1e537da91297a7ea0c0d2acdf2b43d`. Added models/StockMovement.js, services/stockHistory.js and views/layouts/stockHistory.ejs. Updated checkout, inventory, catalogEdits and listings, the seller and admin editors and styles, tests/store.js, browser, seller, checkout and listings tests. Preserved the latest 50 embedded stock changes for compatibility. Displaced rows are retained in the same transaction from now on, including purchases, cancellations, returns and manual adjustments. Earlier entries already discarded by the old version cannot be reconstructed. The editor shows 10 at a time. Removal checks also cover older stock rows and legacy cart references.
- Ran `node --test --test-concurrency=2 tests/checkout.integration.js tests/listings.integration.js tests/seller.integration.js tests/notifications.integration.js` (41/41), then expanded and reran listings (8/8). Rebuilt Tailwind. Edge verified both editors (12 layouts, 28 local links, four form targets, four accessibility scans without violations), navigated history both ways and saved 320 px screenshots.
- Remaining: cross-role browser review including returns, final regression, README, SYSTEM_DESIGN and delivery.

## 2026-12-30 07:37 UTC · checkout across tabs and roles

- Verified GitHub success at `a80aad3df836b56d20453aa56b88cbf1b83ac8df`. Updated models/User.js, routes/address.js, services/checkout.js, controllers/payment.js, views/payment/checkout.ejs, views/user/Addresses/address.ejs and public/js/checkout.js. Saved address revisions now guard concurrent edits and deletions. Checkout binds selected saved address versions to the quote and rechecks the destination in the order transaction. Coupon updates require a review if items, prices or saved addresses changed while the form was open. Product names are included in the quote.
- Extended tests/browser.js, tests/buyer.integration.js and added tests/orderJourney.js. Ran buyer, checkout and coupon suites (33/33). Headless Edge tested a stale address in two tabs and the same synthetic order in three roles. Corrected the test context setup and a return panel selector. Final targeted run passed at 18 layouts, 37 links, 10 form targets and nine accessibility scans. Verified decline then successful checkout, seller packing, shipping and delivery, return request, admin approval, inventory restoration, simulated refund and actual invoice download with a PDF signature. Reviewed the three new narrow-screen captures.
- Next: descriptive tab titles and final presentation checks, setup and architecture documentation, full regression, commit and push.

## 2026-12-30 13:44 UTC · browser and regression checkpoint

- GitHub success verified for `56a5024bef6a3c9a9cace0c1e0c3163432a6b24c`. Added descriptive EJS page titles across the store, accounts and admin pages. Aligned invoice and review dates to IST. Added tests/googleBrowser.js and extended tests/browser.js with mock-only Google sign-in, new-buyer empty states, posting a review and page title assertions. Updated package.json description and the checks-only workflow to use ordinary npm ci and rebuild CSS.
- Ran `npm run build:css`, `npm test` (15/15), `npm run test:integration` (63/63), and `npm run test:browser` (1/1). 51 screens × 6 widths, 186 distinct local links by role and 131 form targets checked. 112 automated accessibility scans including extra UI states had zero violations. Manual checks remain useful for background images, icon labels and assistive technology. Reviewed the two-option sign-in and empty basket captures. Browser uses Edge with synthetic users and no external requests. No live OAuth or Cloudinary exchange.
- Next: clean-install verification, disposable store preview for local review, final setup and architecture documentation, screenshots and release checks.

## 2026-12-30 13:46 UTC · local review

- GitHub confirmed a clean install, CSS build and successful tests at `2416a66435f09681099e6b74fb502a698cea3ce6`. Added `npm run preview`, scripts/preview.js and tests/preview.integration.js, and extended the isolated tests/store.js setup. A locally supplied temporary password stays hidden. The preview binds to a random loopback port with synthetic parties, products, orders, stock and coupon WEEKEND. Google is disabled, upload responses are simulated, and no configured store URI is used.
- Ran `node --test tests/preview.integration.js` (1/1). Confirmed rejection of a short password, no password echo, all three dashboard logins and successful shutdown. Reviewed desktop storefront, admin and seller captures plus phone filters, coupons, archive and inbox. Next: setup and architecture guides, final release verification.

## 2026-12-30 13:50 UTC · one-time feedback and complete regression

- Remote checks passed for `e5ef76372d250c4bb4e336b3eb4f9bb279410374`. Replaced the deprecated connect-flash dependency with middleware/messages.js and updated app.js, package.json, package-lock.json and tests/security.integration.js. Continue reading the existing session message format. Background JSON requests and redirects no longer consume success and error messages before an actual page renders.
- Targeted security, auth, buyer and preview suites passed (18/18). Ran `npm run build:css`, `npm test` (15/15), `npm run test:integration` (65/65, zero skipped) and `npm run test:browser` (1/1, 306 layouts, 186 local links, 131 form targets, 112 accessibility scans with zero violations). Real app startup was exercised with a separate temporary database. No live store or provider touched.
- Remaining: finalize the documentation and screenshot gallery, verify branch state and GitHub checks.

## 2026-12-30 13:53 UTC · listing API and release candidate

- Verified remote GitHub checks at `fa7f71c0075642d3d34afad86f9bd118d2e6b6e0`. Reviewed controllers/product.js against the original 409 report and extended tests/listings.integration.js. Both seller and admin product actions now distinguish JSON requests from form posts. A JSON conflict includes an explanation and a management link. Browser forms continue to return to management with a one-time message. Added invalid ID, unauthorized, missing record, conflict and successful restore cases.
- Targeted listing and security integration passed (18/18). Rebuilt Tailwind with no generated change. Unit checks passed (15/15) and full integration passed (66/66 with zero skipped). Checked the full diff against the main base for whitespace and sensitive file paths. Next: complete the repeat browser run and publish the documentation checkpoint.
