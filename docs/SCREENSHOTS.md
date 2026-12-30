# ShopKart screen gallery

These are browser captures from the [isolated preview fixtures](../tests/store.js). All people, orders, identifiers and products are fictional. The sign-in example uses a mocked Google client. Every checkout and refund is simulated.

## Shopping on a phone

| Google and password | Storefront | Filters |
| --- | --- | --- |
| [![Sign-in options](screenshots/google-options-375.png)](screenshots/google-options-375.png) | [![Two-column catalog](screenshots/store-430.png)](screenshots/store-430.png) | [![Mobile filter drawer](screenshots/filters-320.png)](screenshots/filters-320.png) |

| Product options | Coupon applied | Buyer inbox |
| --- | --- | --- |
| [![Product gallery and variants](screenshots/detail-320.png)](screenshots/detail-320.png) | [![Coupon and order total](screenshots/coupon-checkout-375.png)](screenshots/coupon-checkout-375.png) | [![Notification inbox](screenshots/inbox-430.png)](screenshots/inbox-430.png) |

## Managing listings and returns

| Seller archives | Buyer return request | Admin review |
| --- | --- | --- |
| [![Archived product with restore action](screenshots/archived-375.png)](screenshots/archived-375.png) | [![Buyer tracks a requested return](screenshots/requested-375.png)](screenshots/requested-375.png) | [![Administrator reviews a return](screenshots/review-return-430.png)](screenshots/review-return-430.png) |

The checkout screenshot shows a 10% coupon on two bags. The browser test then removes the coupon before completing the purchase, so the return shows the full ₹4,380 purchase amount.

## Storefront on desktop

![Desktop store with filters and availability](screenshots/store-1440.png)

## Seller dashboard

![Seller metrics with pending and delivered sales](screenshots/seller-1440.png)

## Admin dashboard

![Admin metrics, work queue and recent orders](screenshots/admin-1440.png)

[Return to the setup guide](../README.md)
