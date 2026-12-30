# ShopKart system design

ShopKart is one Express application with server-rendered EJS pages. MongoDB is the system of record for users, sessions, products, orders, coupons and inbox messages. The optional providers are Google for identity and Cloudinary for photos. Payments, refunds and delivery estimates are local simulations.

## Request flow

```mermaid
flowchart LR
    Browser --> Express["Express and EJS"]
    Express --> Guards["Session, CSRF, role and ownership checks"]
    Guards --> Routes["Routes and controllers"]
    Routes --> Services["Catalog, basket, pricing, orders and reports"]
    Services --> Mongo[("MongoDB replica set")]
    Express --> Sessions["connect-mongo sessions"]
    Sessions --> Mongo
    Routes -. "Optional sign-in" .-> Google["Google OAuth"]
    Services -. "Optional photo storage" .-> Cloudinary
    Express --> Assets["Local CSS, JavaScript, Inter and icons"]
```

- [server.js](server.js) connects, checks topology, creates missing collections and indexes, and exercises a transaction before accepting traffic. The database helper uses snapshot reads and majority writes in transactions. It does not drop indexes. Conflicting existing indexes or duplicate data need a reviewed correction.
- [app.js](app.js) serves static assets separately, checks the current account and role on session requests, applies CSRF checks and mounts the feature routers. Dynamic responses use private, no-store caching. The error handler provides page recovery links or JSON with an appropriate status. One-time messages survive redirects and background reads.
- The shared [store layout](views/boilerplate/boilerplate.ejs) and [admin shell](views/admin/partials/shell.ejs) own navigation and confirmation dialogs. Form submissions use POST and explicit method overrides for updates and removals. Browser validation helps with feedback. Controllers and services independently validate permissions and inputs.

## Identity and permissions

| Actor | Allowed scope |
| --- | --- |
| Guest | Public active catalog, filters, details, comparison, recent items, help and sign-in |
| Buyer | Own cart, wishlist, delivery addresses, orders, invoices, returns and reviews of delivered items |
| Seller | Own listings, SKU and variant groups, stock changes, seller offers, shipments and reports |
| Admin | Store-wide management, seller approvals, category changes, order and return decisions, moderation and audit history |

Passwords are hashed with bcrypt. Signing in rotates the session. Password changes and role changes invalidate obsolete sessions via a version check. Public registration permits buyers and sellers. Admin operations use the admin router and role checks. A seller’s order lines are selected by the seller ID captured at purchase. Older lines use product ownership only when the snapshot is absent.

[Google sign-in](controllers/google.js) starts from a CSRF-protected form. The session holds a short-lived state, nonce, PKCE verifier and initiating user ID. The callback checks the original session and state, exchanges the code and verifies the ID token, audience, nonce and verified email. New identities create buyers. Linking requires an authenticated profile with a matching email and no previous Google link. The Google subject is unique. See the [Google OpenID Connect reference](https://developers.google.com/identity/openid-connect/openid-connect).

Session cookies are HTTP-only and SameSite Lax. Production uses secure cookies and trusts one proxy hop. Per-process rate limits cover sign-in, registration, Google initiation and password changes. Logout and other mutations use session-bound CSRF tokens. Multipart forms have bounded in-memory parsing before a body token is checked. External photo writes occur only after verification.

## Checkout and coupons

```mermaid
sequenceDiagram
    participant B as Buyer
    participant C as Checkout
    participant M as MongoDB
    B->>C: Open cart or Buy now
    C->>M: Read products, eligibility and saved addresses
    C->>M: Store buyer-bound quote with 30-minute expiry
    C-->>B: Show lines, discounts, delivery choices and total
    B->>C: Submit token, address and demo payment selection
    C->>M: Look up an existing receipt for this buyer and token
    alt Already committed
        C-->>B: Return the original receipt
    else New attempt
        C->>M: Begin transaction and consume the unexpired attempt
        C->>M: Recheck destination, products, prices and coupon
        C->>M: Reserve coupon use and conditionally deduct stock
        C->>M: Save order, cart, history and inbox messages
        alt All checks succeed
            C->>M: Commit
            C-->>B: Redirect to order receipt
        else Stale data, unavailable stock or write failure
            C->>M: Roll back all changes
            C-->>B: Ask for review or retry
        end
    end
```

[Pricing](utility/pricing.js) computes item discounts and qualifying spend from server data. Each [attempt](services/checkout.js) binds the buyer, cart versus direct purchase, item IDs, names, variants, quantities, effective prices, coupon allocation, total and saved address revisions. A quote reserves no inventory. Conditional stock writes require an active product and enough units. A unique buyer and checkout-token index protects committed orders. The transaction restores the attempt on failure.

Only one coupon applies. Seller offers are limited to that seller’s lines. Product, category and sale-item restrictions intersect. The service checks start and expiry times, minimum eligible spend, caps and total and per-buyer limits. A guarded coupon update prevents racing redemptions from exceeding the limits. Applying or removing a coupon refreshes the quote. A stale saved address or changed cart requires review.

[Discount allocation](utility/discountAllocation.js) uses whole paise and assigns remaining paise by largest remainder, with stable line order for ties. Orders store each line’s share, purchase price, original price, seller, option and any known unit cost. Legacy unscoped coupons can use historical line weights. Incomplete scoped allocations or missing historical costs remain unavailable.

## Shipments, returns and reporting

```mermaid
stateDiagram-v2
    [*] --> Placed
    Placed --> Packed
    Packed --> Shipped
    Shipped --> Delivered
    Placed --> Cancelled: Before any dispatch
    Packed --> Cancelled: Before any dispatch
    Delivered --> Requested: Whole order within 14 days
    Requested --> Approved: Restore inventory
    Requested --> Declined: Keep sale
    Approved --> [*]
    Declined --> [*]
    Cancelled --> [*]
```

The diagram shows the normal sequence. A shipment may advance directly to a later milestone. It cannot move backwards. The overall stage reflects the slowest shipment. Cash on delivery is collected when the final shipment is delivered. A seller cannot change payment status or cancel another seller’s shipment.

[Order changes](utility/orderLifecycle.js) re-read the current version inside the transaction. Only the buyer or admin may cancel a mixed order. Cancellation and approved returns restore stock once and simulate refunds only for paid orders. Cancellation releases a recorded coupon use once. Returns keep it consumed. The return window uses delivery time, falling back to the latest known update or creation date for older records. Order history and downloadable invoices use saved delivery and pricing details.

[Seller reports](services/salesLedger.js) separate delivered sales from pending amounts and exclude cancelled and approved-return sales. Admin paid totals include paid orders before delivery. These figures answer different questions. Refunds and missing cost records remain visible in the relevant reports. Reporting periods use India Standard Time.

## Listing safety and inventory

The reported conflict came from **deleting a product** through `DELETE /api/products/:id` or `DELETE /api/admin/products/:id`. Both reach [listing actions](controllers/product.js) and the [listing service](services/listings.js). A normal form receives an explanation and a route back to management. Programmatic requests can still receive a conflict status.

- A missing or null `archivedAt` means active. Seller and admin management forms post to `/api/{seller|admin}/products/:id/archive` or `.../restore`. An admin hold requires an admin to restore it. An approved owner is required for restoration.
- Archived items disappear from new discovery and purchases. A saved cart item can still be removed. The server checks eligibility again at checkout. Past orders, invoices and refund workflows remain usable.
- The interface offers permanent deletion only for unused archives. The transaction checks orders, sold counts, embedded and older movements, reviews, cart references including legacy data, wishlists, coupons and alerts. Reference creation and deletion both write the listing to serialize conflicts. Historical accounts are protected separately.
- SKU and variant checks serialize catalog writes by seller. Manual edits check the stock and edit revision. The newest 50 stock changes stay embedded. [Older changes](services/stockHistory.js) move into an indexed collection in the same transaction. Data already discarded before the upgrade cannot be recovered.
- [Media handling](cloudConfig.js) stores provider IDs. New uploads precede the database change. Old files are removed after commit. A known rollback triggers cleanup of replacement uploads. An unknown commit outcome or provider cleanup failure needs reconciliation.

## Notifications, caching and operations

Order creation, shipment changes, returns, refunds and alert events write in-app notifications. Recipient filters protect unread counts, list queries and read actions. Links go to local role-appropriate destinations. Optional settings control inventory and wishlist alerts. A stock threshold crossing, restock or price reduction triggers an alert when applicable. No external messages are sent. The admin activity log records privileged decisions separately.

Only public category names are cached by the catalog service, for up to 30 seconds per process. Catalog mutations invalidate the local entry. Other processes may see old names until expiry. Checkout always uses current database records. `/health/live` checks the process. `/health/ready` also checks database connectivity. Neither endpoint is scheduled here.

[Local preview and verification](README.md) use disposable loopback replica sets, synthetic users, fake provider responses and simulated payments. The preview is a separate command. It introduces no public role-switch or account creation bypass into the running store.
