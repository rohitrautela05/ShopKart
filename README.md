# ShopKart

ShopKart is a full-stack e-commerce web application built with Node.js, Express, MongoDB (Mongoose), and EJS.

## Google sign-in

Username and password sign-in remains available with or without Google.

1. Create a Web application OAuth client in [Google Cloud](https://console.cloud.google.com/auth/clients). Configure the consent screen and add test users if required.
2. Register `http://localhost:8080/api/auth/google/callback` for development. For production, register the exact public HTTPS address ending in `/api/auth/google/callback`.
3. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REDIRECT_URI` in the server environment or local ignored `.env`. Match the redirect URI to the environment. Restart ShopKart. Keep secrets out of Git.

New Google users get buyer accounts. For a seller account, register with a password first. Existing users sign in with their password, open Profile and choose **Link Google** with the same verified email. Future sign-ins use Google's stable account ID. Accounts are never merged by email alone.

The Google button stays disabled when configuration is missing. Integration tests use temporary MongoDB instances and simulate the Google token exchange.

## Features

- **Product Catalog**: Multi-parameter search, category filtering, price range, stock, discount, and sorting.
- **Authentication**: Direct account registration and password-based login for Buyers and Sellers. Passwords hashed securely using bcrypt with salt rounds of 12.
- **Security**: Strict session-bound CSRF protection, input validation via Joi, IDOR protections, and authentication rate limiting (`authLimiter`).
- **Shopping Cart & Wishlist**: Server-validated cart quantities, atomic inventory decrements, and live total calculations.
- **Checkout & Orders**: Simulated payment flows (Card, UPI, EMI, Cash on Delivery) with immutable address snapshots and single-use checkout attempts.
- **Role-Based Access Control**: Strict boundaries between Buyer, Seller, and Admin roles.

## Authentication Architecture

- **Registration**: Direct account creation with immediate login availability. Account creation does **not** require email verification, and no OTPs are issued.
- **Login**: Username and password, or Google when configured.
- **Password Management**: Authenticated users can change their password from their profile (`/api/user/profile/change-password`) by providing their existing password. Unauthenticated "Forgot Password" / email-based password recovery is intentionally not supported.
- **Email Services**: Zero external email dependencies. No SMTP, Brevo, Resend, or Nodemailer services are used.

## Getting Started

### Prerequisites
- Node.js (v20+ or v22+)
- MongoDB Atlas or a replica set. Standalone MongoDB cannot run the multi-document transactions used by checkout, returns, cancellation, save for later and CSV import.

### Installation
1. Clone the repository and install dependencies:
   ```bash
   npm ci --legacy-peer-deps
   ```

2. Configure environment variables in `.env` based on `.env.example`:
   ```env
   PORT=8080
   NODE_ENV=development
   SESSION_SECRET=your_session_secret
   MONGODB_ATLAS_URI=mongodb+srv://...
   CLOUDINARY_CLOUD_NAME=...
   CLOUDINARY_KEY=...
   CLOUDINARY_SECRET=...
   PIXABAY_API_KEY=...
   ```

3. Run the development server:
   ```bash
   npm start
   ```


## Store operations

- Run `npm test` for fast checks and `npm run test:integration` with `mongod` on PATH. Integration tests start a temporary replica set on loopback and use generated fixtures. They do not use the configured store database. The original database connectivity check is available via `npm run db:check`.
- Payment methods remain simulated. Each checkout quote lasts 30 minutes. Price, coupon and item changes require review. A stale quote cannot silently change an order total.
- Each seller advances their shipment independently. Buyers see the slowest shipment as the overall stage. Only the buyer or admin can cancel a mixed order, and only before any shipment has shipped. Returns cover the entire order. Older deliveries use the last available update time if no delivery timestamp exists.
- Order history offers demo PDF invoices. The built-in PDF font supports Latin text. These are not tax invoices.
- Set `DELIVERY_DAYS` to a comma-separated map of six-digit PIN codes and calendar days using the format `PIN:days,PIN:days`. Unconfigured areas have no delivery promise.
- Set `REQUIRE_SELLER_APPROVAL=true` to require approval for new sellers before listing. Existing sellers retain their listing status. Admins can approve sellers from Sellers and rename or merge categories from Products.
- In Seller Products, paste up to 100 CSV rows with the header below. Add images through Edit after import. Give separate listings a common variant group and individual labels. Each SKU is unique per seller. Use plain decimal numbers without currency symbols.

```csv
title,description,price,stock,category,sku,variantGroup,variantLabel
Trail Tee,Blue cotton tee,499,6,Clothing,TEE-BL-L,Trail Tee,Blue L
Trail Tee,Red cotton tee,499,4,Clothing,TEE-RD-M,Trail Tee,Red M
```

- Seller product totals use delivered items before coupons and exclude refunds. Return rates count returned units against delivered units. Sales reports allocate coupons proportionally. Gross profit uses cost at purchase and remains unavailable when historical costs are missing. Inventory history retains the latest 50 movements per product. Restocking via a seller or admin edit notifies buyers who saved the item.
- The category filter caches names for up to 30 seconds. Admin activity lists the last 20 category changes, seller approvals and order status edits.

## Storefront styling

Run `npm run build:css` after changing Tailwind classes in templates. Commit the generated `public/css/store.min.css` so the storefront can serve styles immediately. Catalog-specific rules live in `public/css/catalog.css`. Font Awesome comes from the installed npm package.

## Admin panel

Sign in as an administrator and open `/api/admin/dashboard`. The overview links to outstanding orders, return requests, seller approvals and products with five or fewer units. Sales reports exclude cancelled orders and approved returns. The six-month chart uses Indian Standard Time. Payment and refund flows are simulated for the college demo.

All admin pages share `views/admin/partials/shell.ejs`, `public/css/admin.css` and `public/js/admin.js`. The integration suite renders all 14 screens against temporary data. To check the layout manually, try a narrow phone viewport, open the navigation drawer, search for an order by its last eight characters and open its details.
