# ShopKart

ShopKart is a multi-seller store built with Node.js, Express, EJS, Tailwind CSS and MongoDB. Guests can browse without an account. Buyers can use a password or Google, check out with simulated payments, track shipments and manage returns. Sellers manage their own catalog and reports. Administrators review store activity, approvals and returns.

![ShopKart storefront with search, category filters and product cards](docs/screenshots/store-1440.png)

[Screen gallery](docs/SCREENSHOTS.md) · [System design](SYSTEM_DESIGN.md) · [Work and verification log](PROGRESS.md)

## Try a temporary store

For a local walkthrough, install Node.js 22 with npm and MongoDB Community Server 8.x. The `mongod` executable must be on your PATH. You do not need to start a database service, supply credentials, or create an `.env` for the preview.

```sh
git clone --branch shopkart-polish https://github.com/rohitrautela05/ShopKart.git
cd ShopKart
npm ci
npm run build:css
npm run preview
```

If you already have a checkout, switch to `shopkart-polish` and run the three npm commands there. In Windows PowerShell, if MongoDB is installed in its default location but `mongod` is missing from PATH, run this in the same terminal before the preview or tests.

```powershell
$mongo = Get-ChildItem 'C:\Program Files\MongoDB\Server\*\bin\mongod.exe' | Sort-Object FullName -Descending | Select-Object -First 1
if ($mongo) { $env:Path = $mongo.DirectoryName + ';' + $env:Path }
```

Choose a temporary password when prompted. Typing is hidden. Use the printed loopback URL and that password with any of these sample accounts. To switch roles, sign out or use separate browser profiles.

| Role | Username | Walkthrough |
| --- | --- | --- |
| Buyer | `mira` | Open the cart, apply `WEEKEND` for 10% off, place a demo order and download its invoice. |
| Seller | `studio` | Advance the buyer’s shipment through Packed, Shipped and Delivered. Open Inventory to archive and restore a listing. |
| Admin | `manager` | After the buyer requests a return, open Orders, review the reason, approve the return and check Activity. |

Press **Enter** in the terminal to stop and discard the temporary store. This mode uses a new loopback replica set, sample artwork and synthetic orders. It ignores the configured store database. Google is disabled and uploaded images use a local placeholder. Never use a real password, address, card or banking details in the demo.

## Run with a development database

1. Install dependencies and build CSS as above. Copy [`.env.example`](.env.example) to a new ignored `.env` if you do not already have one. Keep existing local configuration private.
2. Set `MONGODB_ATLAS_URI` to a dedicated, writable **replica set or sharded cluster**. Use an initialized replica set or a development database in Atlas. A standalone server cannot perform the multi-document transactions. The example URI assumes a local replica set named `rs0`. A fresh database starts empty.
3. Set a private, random `SESSION_SECRET`. In development the app generates one for the current process if omitted. A restart then invalidates existing sessions.
4. Run `npm start` and open [the store](http://localhost:8080/api/products). The app checks database topology and creates missing collections and indexes before listening. Use [readiness](http://localhost:8080/health/ready) to confirm it can reach the database.
5. Register a buyer or seller through **Join**. The public form cannot create an admin. Use the isolated preview to explore admin tools without modifying any real accounts.

The local example binds to `127.0.0.1` on port `8080`. Without `HOST`, the server binds to `0.0.0.0`. Production requires `NODE_ENV=production`, a private session secret, the database URI and HTTPS. The current setup trusts one proxy hop and sets secure cookies in production. Review the hosting network and indexes before deploying.

### Password and Google sign-in

Password sign-in uses the existing username. Change the password from **My profile** with the current password. Registration does not send an OTP and there is no email password-reset service.

1. Configure a Web OAuth client in [Google Cloud](https://console.cloud.google.com/auth/clients). Use the [Google OpenID Connect guide](https://developers.google.com/identity/openid-connect/openid-connect) to review consent, test users and callback registration.
2. Register `http://localhost:8080/api/auth/google/callback` for development, or the exact public HTTPS callback for a reviewed deployment. Use the same hostname for browsing and the callback so the browser returns the original session cookie.
3. Supply `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REDIRECT_URI` on the server. Restart. **Continue with Google** stays disabled when the settings are missing or the callback is invalid. Password sign-in remains available.
4. New Google identities create buyers. For an existing account, including a seller, sign in with the password first, choose **My profile → Link Google**, and select the Google account with the matching verified email. Future logins use the saved Google account ID. Matching email alone never links accounts.

Tests simulate Google’s responses. For a live check, use an authorized test client, verify both ways into the same account and confirm that selecting a different Google identity fails.

### Optional configuration

| Settings | Effect |
| --- | --- |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_KEY`, `CLOUDINARY_SECRET` | Enable photo uploads. Existing `CLOUD_NAME`, `CLOUD_API_KEY` and `CLOUD_API_SECRET` settings take precedence. |
| `REQUIRE_SELLER_APPROVAL=true` | Newly registered sellers need admin approval before listing. Existing seller status stays unchanged. |
| `DELIVERY_DAYS=110001:3,400001:5` | Example PIN-to-calendar-day estimates. Other areas have no promised date. |
| `SUPPORT_EMAIL`, `SUPPORT_PHONE` | Show valid contact links on Help. Omit to use only in-app guidance. The app sends no emails or texts. |

## Store guide

- **Shopping.** Search, filter and sort products, compare two options, revisit recent items, save favorites and review delivered purchases. A line is limited to available stock or 10 units, whichever is lower. Archived items stay visible in existing carts and orders with appropriate guidance.
- **Checkout.** Confirm the delivery address and total. One coupon can apply per order. Quotes last 30 minutes. Changed prices, quantities, eligible items or a changed saved destination require review. The card, UPI, EMI and cash-on-delivery choices are simulations. Use the provided approved or declined presets.
- **Orders.** Each seller advances only their shipment. A mixed order can be cancelled by the buyer or admin before any shipment ships. A single seller can cancel an eligible order containing only that seller’s products. Returns cover the whole order within 14 days of delivery. A cancellation releases the coupon use. An approved return keeps that use consumed. Demo PDF invoices use a Latin font and are unsuitable as tax invoices.
- **Inventory.** Archive listings to stop new sales while keeping historical orders, invoices, returns and reports. Administrators must restore their own holds. Permanent removal is offered only for unused archives and checks dependencies again when submitted. Edit a product to see its stock history, including older recorded changes retained after this upgrade.
- **Coupons and reports.** Sellers create offers for their own items. Admins manage platform offers. Choose fixed or percentage discounts, caps, qualifying spend, dates, sale-item eligibility and usage limits. Product and category restrictions both apply when specified. Reports allocate discounts to qualifying lines, exclude cancellations and approved returns from sales, and mark unavailable historic costs or allocations as unknown. Date controls use India Standard Time.
- **Notifications.** Open the bell to filter or mark updates read and manage optional wishlist or inventory alerts. Order, shipment, return and refund messages stay in the recipient’s inbox. Admin activity history is separate.
- **Administration.** Open `/api/admin/dashboard` for pending actions. Products includes category rename and merge. Orders includes return filters. Users protects accounts linked to store history. Activity can filter by period, account and record ID.

### Import products

In **Inventory → Import products from CSV**, paste a header and 1–100 rows. The first five columns below are required. Enter decimal values without currency symbols. Add photos separately through Edit. A directly created listing needs a photo. Upload up to five JPEG, PNG or WebP files, each at most 5 MB. New photos replace the current set.

```csv
title,description,price,stock,category,sku,unitCost,variantGroup,variantLabel
Trail Tee,Blue cotton tee,499,6,Clothing,TEE-BL-L,230,Trail Tee,Blue L
Trail Tee,Red cotton tee,499,4,Clothing,TEE-RD-M,230,Trail Tee,Red M
```

A SKU is unique per seller, including archived listings. Use both a variant group and an option, or leave both blank. If a row fails validation, the batch stays uncommitted.

## Development and verification

```sh
npm run build:css
npm test
npm run test:integration
npm run test:browser
```

- Commit the generated `public/css/store.min.css` after Tailwind changes. The shared storefront styles live under `public/css`. Admin pages share `views/admin/partials/shell.ejs`, `admin.css` and `admin.js`.
- Integration and browser tests launch isolated MongoDB processes with temporary data. They require `mongod` on PATH. The old `npm run db:check` command uses a configured database and is unnecessary for these suites.
- Browser tests use Playwright Core with installed Edge on Windows or Chrome elsewhere. Set `BROWSER_CHANNEL` to `msedge` or `chrome` to override. The browser blocks external traffic. Inspect screenshots, `layout.json` and `accessibility.json` under ignored `test-results/`. Optional `SHOPKART_PAGES` selects a comma-separated subset such as `login,checkout,shipments,activity`. Clear it for a full run.
- GitHub checks install from the lockfile, build CSS and run unit and integration tests. Browser checks run locally. Automated accessibility checks supplement manual keyboard, screen-reader and device testing.

See [SYSTEM_DESIGN.md](SYSTEM_DESIGN.md) for data flow and safety rules and [PROGRESS.md](PROGRESS.md) for the verified results on this branch.
