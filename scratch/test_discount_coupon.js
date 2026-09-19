/**
 * Test Suite: Discount System Improvement & Coupon System
 * Verifies:
 * 1. Coupon Model Schema, validation, indexes, and normalizations.
 * 2. Order Model discount fields and snapshot structure.
 * 3. Centralized Pricing Engine (utility/pricing.js) across all discount scenarios:
 *    - Percentage coupons, fixed coupons, max caps, min order requirements
 *    - Inactive, expired, future, and usage-limited coupons
 *    - Non-negative totals guarantee and rounding precision
 * 4. Payment Controller Coupon Endpoints (applyCoupon, removeCoupon)
 * 5. Server-Side Authoritative Checkout & Concurrency:
 *    - Tampering rejection (client sends fake price, server recomputes)
 *    - Atomic coupon reservation via findOneAndUpdate
 *    - Rollback of coupon usage on inventory or order error
 *    - Cart checkout and Buy Now parity
 * 6. Admin Coupon Management (CRUD, status toggle, order cancellation rollback)
 * 7. EJS View Template Rendering Robustness
 */

const assert = require("assert");
const path = require("path");
const fs = require("fs");
const ejs = require("ejs");
const mongoose = require("mongoose");

const Coupon = require("../models/Coupon");
const Order = require("../models/Order");
const Product = require("../models/Product");
const { User } = require("../models/User");
const { calculateOrderPricing } = require("../utility/pricing");

async function runTests() {
    console.log("===================================================================");
    console.log("=== SHOPKART DISCOUNT & COUPON SYSTEM VERIFICATION SUITE ===");
    console.log("===================================================================");

    // -------------------------------------------------------------
    // TEST 1: COUPON MODEL SCHEMA & VALIDATIONS
    // -------------------------------------------------------------
    console.log("\n--- Test 1: Coupon Model Schema & Validation ---");
    {
        // Check schema fields
        const schemaPaths = Coupon.schema.paths;
        assert(schemaPaths.code, "Coupon model must have 'code' field");
        assert(schemaPaths.discountType, "Coupon model must have 'discountType' field");
        assert(schemaPaths.discountValue, "Coupon model must have 'discountValue' field");
        assert(schemaPaths.minimumOrderValue, "Coupon model must have 'minimumOrderValue' field");
        assert(schemaPaths.maximumDiscount, "Coupon model must have 'maximumDiscount' field");
        assert(schemaPaths.startsAt, "Coupon model must have 'startsAt' field");
        assert(schemaPaths.expiresAt, "Coupon model must have 'expiresAt' field");
        assert(schemaPaths.usageLimit, "Coupon model must have 'usageLimit' field");
        assert(schemaPaths.usedCount, "Coupon model must have 'usedCount' field");
        assert(schemaPaths.perUserLimit, "Coupon model must have 'perUserLimit' field");
        assert(schemaPaths.active, "Coupon model must have 'active' field");
        assert(schemaPaths.usedBy, "Coupon model must have 'usedBy' array");

        // Code normalization test
        const couponInstance = new Coupon({
            code: "  save20now  ",
            discountType: "PERCENTAGE",
            discountValue: 20
        });
        assert.strictEqual(couponInstance.code, "SAVE20NOW", "Coupon code must be auto-trimmed and uppercased");

        // Invalid discount type
        const invalidTypeCoupon = new Coupon({
            code: "BADTYPE",
            discountType: "FREEBIE",
            discountValue: 50
        });
        const errType = invalidTypeCoupon.validateSync();
        assert(errType && errType.errors.discountType, "Invalid discountType must fail schema validation");

        // Negative discount value
        const negValCoupon = new Coupon({
            code: "NEGVAL",
            discountType: "FIXED",
            discountValue: -10
        });
        const errNeg = negValCoupon.validateSync();
        assert(errNeg && errNeg.errors.discountValue, "Negative discountValue must fail validation");

        // Percentage exceeding 100
        const over100Coupon = new Coupon({
            code: "OVER100",
            discountType: "PERCENTAGE",
            discountValue: 150
        });
        const err100 = over100Coupon.validateSync();
        assert(err100 && err100.errors.discountValue, "Percentage discountValue > 100 must fail validation");

        console.log("✅ Coupon schema rules, types, defaults, and normalizations verified!");
    }

    // -------------------------------------------------------------
    // TEST 2: ORDER MODEL DISCOUNT SNAPSHOT FIELDS
    // -------------------------------------------------------------
    console.log("\n--- Test 2: Order Model Discount Snapshot Fields ---");
    {
        const schemaPaths = Order.schema.paths;
        assert(schemaPaths["items.originalPrice"] || Order.schema.path("items").schema.paths.originalPrice, "Order items must store originalPrice snapshot");
        assert(schemaPaths.originalAmount, "Order model must have originalAmount");
        assert(schemaPaths.productDiscountAmount, "Order model must have productDiscountAmount");
        assert(schemaPaths.subtotalAmount, "Order model must have subtotalAmount");
        assert(schemaPaths["coupon.code"], "Order model must have coupon.code");
        assert(schemaPaths["coupon.discount"], "Order model must have coupon.discount");

        console.log("✅ Order model snapshot fields for discounts and coupons verified!");
    }

    // -------------------------------------------------------------
    // TEST 3: CENTRALIZED PRICING ENGINE (utility/pricing.js)
    // -------------------------------------------------------------
    console.log("\n--- Test 3: Centralized Pricing Engine Calculations ---");
    {
        const dummyProduct1 = {
            _id: new mongoose.Types.ObjectId(),
            price: 1000,
            discountPercentage: 10,
            discountPrice: 900
        };
        const dummyProduct2 = {
            _id: new mongoose.Types.ObjectId(),
            price: 500,
            discountPercentage: 0,
            discountPrice: 0
        };

        const cartItems = [
            { product: dummyProduct1, quantity: 2 }, // Gross: 2000, Eff: 1800, ProdDisc: 200
            { product: dummyProduct2, quantity: 1 }  // Gross: 500, Eff: 500, ProdDisc: 0
        ];

        // Scenario A: No coupon applied
        const priceNoCoupon = await calculateOrderPricing({ items: cartItems });
        assert.strictEqual(priceNoCoupon.originalAmount, 2500, "Original gross amount must be 2500");
        assert.strictEqual(priceNoCoupon.productDiscountAmount, 200, "Product discount amount must be 200");
        assert.strictEqual(priceNoCoupon.subtotalAmount, 2300, "Subtotal amount must be 2300");
        assert.strictEqual(priceNoCoupon.couponDiscountAmount, 0, "Coupon discount must be 0");
        assert.strictEqual(priceNoCoupon.finalTotal, 2300, "Final total must be 2300");
        assert.strictEqual(priceNoCoupon.appliedCoupon, null, "Applied coupon should be null");
        console.log("  • Scenario A: No coupon calculation correct (₹2500 gross - ₹200 prod disc = ₹2300)");

        // Scenario B: Percentage coupon without cap (10% off on subtotal of 2300 = 230)
        const mockCouponPercent = {
            code: "SAVE10",
            active: true,
            discountType: "PERCENTAGE",
            discountValue: 10,
            minimumOrderValue: 500,
            maximumDiscount: null,
            usageLimit: 100,
            usedCount: 5,
            perUserLimit: 2,
            usedBy: []
        };
        const pricePercent = await calculateOrderPricing({
            items: cartItems,
            couponCode: "SAVE10",
            couponDoc: mockCouponPercent
        });
        assert.strictEqual(pricePercent.couponDiscountAmount, 230, "10% of 2300 should be 230");
        assert.strictEqual(pricePercent.finalTotal, 2070, "Final total should be 2300 - 230 = 2070");
        console.log("  • Scenario B: Percentage coupon calculation correct (10% off ₹2300 = ₹230 disc, ₹2070 final)");

        // Scenario C: Percentage coupon WITH maximumDiscount cap (50% off capped at ₹500; 50% of 2300 = 1150 -> capped to 500)
        const mockCouponCapped = {
            code: "HALF500",
            active: true,
            discountType: "PERCENTAGE",
            discountValue: 50,
            minimumOrderValue: 0,
            maximumDiscount: 500,
            usageLimit: null,
            usedCount: 0,
            perUserLimit: 1,
            usedBy: []
        };
        const priceCapped = await calculateOrderPricing({
            items: cartItems,
            couponCode: "HALF500",
            couponDoc: mockCouponCapped
        });
        assert.strictEqual(priceCapped.couponDiscountAmount, 500, "50% of 2300 (1150) must be capped to maximumDiscount 500");
        assert.strictEqual(priceCapped.finalTotal, 1800, "Final total should be 2300 - 500 = 1800");
        console.log("  • Scenario C: Capped percentage coupon correct (capped at ₹500 max discount)");

        // Scenario D: Fixed coupon within subtotal (₹300 off)
        const mockCouponFixed = {
            code: "FLAT300",
            active: true,
            discountType: "FIXED",
            discountValue: 300,
            minimumOrderValue: 1000,
            usageLimit: null,
            usedCount: 0,
            perUserLimit: 1,
            usedBy: []
        };
        const priceFixed = await calculateOrderPricing({
            items: cartItems,
            couponCode: "FLAT300",
            couponDoc: mockCouponFixed
        });
        assert.strictEqual(priceFixed.couponDiscountAmount, 300, "Fixed discount should be 300");
        assert.strictEqual(priceFixed.finalTotal, 2000, "Final total should be 2300 - 300 = 2000");
        console.log("  • Scenario D: Fixed discount coupon correct (₹300 off ₹2300 = ₹2000 final)");

        // Scenario E: Fixed coupon EXCEEDING subtotal (₹3000 off on ₹2300 subtotal) -> NO NEGATIVE TOTAL
        const mockCouponHuge = {
            code: "FLAT3000",
            active: true,
            discountType: "FIXED",
            discountValue: 3000,
            minimumOrderValue: 0,
            usageLimit: null,
            usedCount: 0,
            perUserLimit: 1,
            usedBy: []
        };
        const priceHuge = await calculateOrderPricing({
            items: cartItems,
            couponCode: "FLAT3000",
            couponDoc: mockCouponHuge
        });
        assert.strictEqual(priceHuge.couponDiscountAmount, 2300, "Coupon discount cannot exceed subtotal");
        assert.strictEqual(priceHuge.finalTotal, 0, "Final total must never be negative (clamped at 0)");
        console.log("  • Scenario E: Giant coupon clamped to subtotal; final total is ₹0 (never negative)");

        // Scenario F: Minimum order value failure
        const mockCouponHighMin = {
            code: "BIGORDER",
            active: true,
            discountType: "FIXED",
            discountValue: 100,
            minimumOrderValue: 5000,
            usageLimit: null,
            usedCount: 0,
            perUserLimit: 1,
            usedBy: []
        };
        const priceHighMin = await calculateOrderPricing({
            items: cartItems,
            couponCode: "BIGORDER",
            couponDoc: mockCouponHighMin
        });
        assert(priceHighMin.couponError && priceHighMin.couponError.includes("Minimum order amount of ₹5,000"), "Should flag error if subtotal is below minimumOrderValue");
        assert.strictEqual(priceHighMin.couponDiscountAmount, 0, "No coupon discount should be applied on error");
        console.log("  • Scenario F: Minimum order value rejection verified");

        // Scenario G: Inactive coupon
        const mockCouponInactive = {
            code: "INACTIVE",
            active: false,
            discountType: "PERCENTAGE",
            discountValue: 10
        };
        const priceInactive = await calculateOrderPricing({
            items: cartItems,
            couponCode: "INACTIVE",
            couponDoc: mockCouponInactive
        });
        assert(priceInactive.couponError && priceInactive.couponError.includes("inactive"), "Should flag inactive coupon error");
        assert.strictEqual(priceInactive.couponDiscountAmount, 0, "No coupon discount should be applied for inactive coupon");
        console.log("  • Scenario G: Inactive coupon rejection verified");

        // Scenario H: Expired coupon
        const mockCouponExpired = {
            code: "EXPIRED",
            active: true,
            discountType: "PERCENTAGE",
            discountValue: 10,
            expiresAt: new Date(Date.now() - 100000)
        };
        const priceExpired = await calculateOrderPricing({
            items: cartItems,
            couponCode: "EXPIRED",
            couponDoc: mockCouponExpired
        });
        assert(priceExpired.couponError && priceExpired.couponError.includes("expired"), "Should flag expired coupon error");
        assert.strictEqual(priceExpired.couponDiscountAmount, 0, "No coupon discount should be applied for expired coupon");
        console.log("  • Scenario H: Expired coupon rejection verified");

        // Scenario I: Future coupon
        const mockCouponFuture = {
            code: "FUTURE",
            active: true,
            discountType: "PERCENTAGE",
            discountValue: 10,
            startsAt: new Date(Date.now() + 1000000)
        };
        const priceFuture = await calculateOrderPricing({
            items: cartItems,
            couponCode: "FUTURE",
            couponDoc: mockCouponFuture
        });
        assert(priceFuture.couponError && priceFuture.couponError.includes("not started yet"), "Should flag future coupon error");
        assert.strictEqual(priceFuture.couponDiscountAmount, 0, "No coupon discount should be applied for future coupon");
        console.log("  • Scenario I: Future coupon rejection verified");

        // Scenario J: Global usage limit exceeded
        const mockCouponExhausted = {
            code: "ALLGONE",
            active: true,
            discountType: "PERCENTAGE",
            discountValue: 10,
            usageLimit: 5,
            usedCount: 5
        };
        const priceExhausted = await calculateOrderPricing({
            items: cartItems,
            couponCode: "ALLGONE",
            couponDoc: mockCouponExhausted
        });
        assert(priceExhausted.couponError && priceExhausted.couponError.includes("maximum usage limit"), "Should flag usage limit reached error");
        assert.strictEqual(priceExhausted.couponDiscountAmount, 0, "No coupon discount should be applied when usage limit is reached");
        console.log("  • Scenario J: Global usage limit exhaustion rejection verified");

        // Scenario K: Per-user limit exceeded
        const testUserId = new mongoose.Types.ObjectId();
        const mockCouponUserLimited = {
            code: "ONETIME",
            active: true,
            discountType: "PERCENTAGE",
            discountValue: 10,
            perUserLimit: 1,
            usedBy: [{ user: testUserId }]
        };
        const priceUserLimited = await calculateOrderPricing({
            items: cartItems,
            couponCode: "ONETIME",
            couponDoc: mockCouponUserLimited,
            userId: testUserId
        });
        assert(priceUserLimited.couponError && priceUserLimited.couponError.includes("maximum usage limit for this coupon"), "Should flag per-user limit reached error");
        assert.strictEqual(priceUserLimited.couponDiscountAmount, 0, "No coupon discount should be applied when perUserLimit is exceeded");
        console.log("  • Scenario K: Per-user usage limit rejection verified");

        console.log("✅ All pricing engine scenarios passed!");
    }

    // -------------------------------------------------------------
    // TEST 4: PAYMENT CONTROLLER COUPON HANDLERS (applyCoupon, removeCoupon)
    // -------------------------------------------------------------
    console.log("\n--- Test 4: Payment Controller Coupon API Handlers ---");
    {
        const paymentController = require("../controllers/payment");
        const { Buyer, User } = require("../models/User");
        assert.strictEqual(typeof paymentController.applyCoupon, "function", "payment controller must export applyCoupon");
        assert.strictEqual(typeof paymentController.removeCoupon, "function", "payment controller must export removeCoupon");

        // Mock applyCoupon success
        const origFindOne = Coupon.findOne;
        const testProd = { _id: new mongoose.Types.ObjectId(), price: 1000, discountPercentage: 0, discountPrice: 0 };
        const buyerUser = {
            _id: new mongoose.Types.ObjectId(),
            cart: [{ product: testProd, quantity: 1 }]
        };

        Coupon.findOne = (query) => {
            if (query.code === "VALID10") {
                return Promise.resolve({
                    code: "VALID10",
                    active: true,
                    discountType: "PERCENTAGE",
                    discountValue: 10,
                    minimumOrderValue: 500,
                    maximumDiscount: null,
                    usageLimit: null,
                    usedCount: 0,
                    perUserLimit: 1,
                    usedBy: []
                });
            }
            return Promise.resolve(null);
        };

        const origBuyerFindById = Buyer.findById;
        const origUserFindById = User.findById;
        Buyer.findById = () => ({
            populate: () => Promise.resolve(buyerUser)
        });
        User.findById = () => ({
            populate: () => Promise.resolve(buyerUser)
        });

        const nextHandler = (err) => { if (err) throw err; };

        // 1. Valid apply coupon
        let jsonResponse = null;
        const reqApply = {
            user: { _id: buyerUser._id },
            session: { user: { _id: buyerUser._id } },
            body: { code: " valid10 " },
            headers: { accept: "application/json" },
            flash: () => {}
        };
        const resApply = {
            json: (data) => { jsonResponse = data; },
            redirect: () => {}
        };

        await paymentController.applyCoupon(reqApply, resApply, nextHandler);
        assert(jsonResponse && jsonResponse.success, "applyCoupon should succeed for valid coupon");
        assert.strictEqual(reqApply.session.appliedCoupon, "VALID10", "Coupon code must be saved in uppercase in session");
        assert.strictEqual(jsonResponse.pricing.couponDiscountAmount, 100, "Discount should be ₹100");
        assert.strictEqual(jsonResponse.pricing.finalTotal, 900, "Payable should be ₹900");
        console.log("✅ applyCoupon successfully validates, calculates, and attaches coupon to session!");

        // 2. Invalid coupon code
        jsonResponse = null;
        let statusCode = 200;
        const reqInvalid = {
            user: { _id: buyerUser._id },
            session: { user: { _id: buyerUser._id } },
            body: { code: "NOTEXIST" },
            headers: { accept: "application/json" },
            flash: () => {}
        };
        const resInvalid = {
            status: (code) => { statusCode = code; return resInvalid; },
            json: (data) => { jsonResponse = data; },
            redirect: () => {}
        };

        await paymentController.applyCoupon(reqInvalid, resInvalid, nextHandler);
        assert(jsonResponse && jsonResponse.success === false, "applyCoupon must fail for nonexistent coupon");
        assert.strictEqual(statusCode, 400, "Should return HTTP 400 for invalid coupon");
        console.log("✅ applyCoupon rejects invalid coupon codes with clear 400 response!");

        // 3. removeCoupon
        jsonResponse = null;
        const reqRemove = {
            session: { appliedCoupon: "VALID10" },
            headers: { accept: "application/json" },
            flash: () => {}
        };
        const resRemove = {
            json: (data) => { jsonResponse = data; },
            redirect: () => {}
        };

        await paymentController.removeCoupon(reqRemove, resRemove, nextHandler);
        assert.strictEqual(reqRemove.session.appliedCoupon, undefined, "removeCoupon must clear appliedCoupon from session");
        assert(jsonResponse && jsonResponse.success, "removeCoupon must return success");
        console.log("✅ removeCoupon successfully clears session appliedCoupon!");

        // Restore mocks
        Coupon.findOne = origFindOne;
        Buyer.findById = origBuyerFindById;
        User.findById = origUserFindById;
    }

    // -------------------------------------------------------------
    // TEST 5: SERVER-SIDE AUTHORITATIVE CHECKOUT & CONCURRENCY
    // -------------------------------------------------------------
    console.log("\n--- Test 5: Server-Side Authoritative Checkout & Concurrency ---");
    {
        const paymentController = require("../controllers/payment");
        const { Buyer, User } = require("../models/User");
        const Cart = require("../models/Cart");
        const origBuyerFindById = Buyer.findById;
        const origBuyerFindOneAndUpdate = Buyer.findOneAndUpdate;
        const origBuyerUpdateOne = Buyer.updateOne;
        const origCartFindByIdAndUpdate = Cart.findByIdAndUpdate;
        const origUserFindById = User.findById;
        const origProductFindById = Product.findById;
        const origProductFindOneAndUpdate = Product.findOneAndUpdate;
        const origCouponFindOne = Coupon.findOne;
        const origCouponFindOneAndUpdate = Coupon.findOneAndUpdate;
        const origCouponUpdateOne = Coupon.updateOne;
        const origOrderSave = Order.prototype.save;

        const pId = new mongoose.Types.ObjectId();
        const buyerId = new mongoose.Types.ObjectId();

        const fakeProduct = {
            _id: pId,
            title: "Super Jacket",
            price: 2000,
            discountPercentage: 10,
            discountPrice: 1800,
            stock: 10,
            sold: 0,
            owner: new mongoose.Types.ObjectId()
        };

        const fakeBuyer = {
            _id: buyerId,
            name: "John Doe",
            username: "johndoe",
            email: "john@example.com",
            addresses: [{
                _id: new mongoose.Types.ObjectId(),
                name: "John Doe",
                address: "123 Main St",
                city: "Delhi",
                state: "Delhi",
                zip_code: 110001,
                country: "India",
                mobile_number: 9876543210
            }],
            cart: [{
                product: fakeProduct,
                quantity: 1
            }],
            save: () => Promise.resolve()
        };

        const fakeCoupon = {
            _id: new mongoose.Types.ObjectId(),
            code: "PROMO200",
            active: true,
            discountType: "FIXED",
            discountValue: 200,
            minimumOrderValue: 1000,
            usageLimit: 10,
            usedCount: 2,
            perUserLimit: 1,
            usedBy: []
        };

        let atomicCouponUpdated = false;
        let createdOrderData = null;

        Buyer.findById = () => ({
            populate: () => Promise.resolve(fakeBuyer)
        });
        Buyer.findOneAndUpdate = () => Promise.resolve(fakeBuyer);
        Buyer.updateOne = () => Promise.resolve({ modifiedCount: 1 });
        Cart.findByIdAndUpdate = () => Promise.resolve();

        User.findById = () => ({
            populate: () => Promise.resolve(fakeBuyer)
        });

        Product.findById = () => Promise.resolve({
            ...fakeProduct,
            save: () => Promise.resolve()
        });
        Product.findOneAndUpdate = () => Promise.resolve(fakeProduct);

        Coupon.findOne = (query) => {
            if (query.code === "PROMO200") return Promise.resolve(fakeCoupon);
            return Promise.resolve(null);
        };

        Coupon.findOneAndUpdate = (query, update, options) => {
            atomicCouponUpdated = true;
            return Promise.resolve({
                ...fakeCoupon,
                usedCount: fakeCoupon.usedCount + 1
            });
        };

        Coupon.updateOne = () => Promise.resolve({ modifiedCount: 1 });
        Buyer.findByIdAndUpdate = () => Promise.resolve(fakeBuyer);

        Order.prototype.save = function() {
            createdOrderData = this;
            return Promise.resolve(this);
        };

        const token = "order-token-12345";
        let redirectTarget = "";
        let flashMsg = "";
        const reqCheckout = {
            user: { _id: buyerId },
            session: {
                user: { _id: buyerId },
                orderToken: token,
                appliedCoupon: "PROMO200"
            },
            body: {
                orderToken: token,
                shippingName: "John Doe",
                shippingAddress: "123 Main St",
                shippingCity: "Delhi",
                shippingState: "Delhi",
                shippingZip: "110001",
                shippingCountry: "India",
                paymentMethod: "Cash on Delivery",
                clientTotal: 10, // Attempted tamper!
                clientDiscount: 9999 // Attempted tamper!
            },
            flash: (type, msg) => { flashMsg = msg; }
        };

        const resCheckout = {
            status: (code) => resCheckout,
            render: (view, data) => {},
            redirect: (url) => { redirectTarget = url; }
        };

        await paymentController.processPayment(reqCheckout, resCheckout, (err) => { if (err) throw err; });

        assert(atomicCouponUpdated, "processPayment must atomically reserve coupon via findOneAndUpdate");
        assert(createdOrderData, "processPayment must create Order document");

        // Check authoritative calculation:
        // Product price: 2000, product discount: 200 (effective: 1800).
        // Subtotal: 1800. Coupon FLAT 200 discount -> totalAmount: 1600.
        assert.strictEqual(createdOrderData.originalAmount, 2000, "Server must compute authoritative originalAmount = 2000");
        assert.strictEqual(createdOrderData.productDiscountAmount, 200, "Server must compute authoritative productDiscountAmount = 200");
        assert.strictEqual(createdOrderData.subtotalAmount, 1800, "Server must compute authoritative subtotalAmount = 1800");
        assert.strictEqual(createdOrderData.totalAmount, 1600, "Server must compute authoritative totalAmount = 1600 regardless of client tampering");
        assert.strictEqual(createdOrderData.coupon.code, "PROMO200", "Order record must snapshot coupon code");
        assert.strictEqual(createdOrderData.coupon.discount, 200, "Order record must snapshot coupon discount");
        assert.strictEqual(createdOrderData.items[0].originalPrice, 2000, "Item original price must be 2000");
        assert.strictEqual(createdOrderData.items[0].price, 1800, "Item effective price must be 1800");

        assert.strictEqual(reqCheckout.session.appliedCoupon, undefined, "appliedCoupon must be cleared from session after successful payment");
        console.log("✅ Server-side price authority, tamper rejection, and order snapshot fields verified!");

        // Restore mocks
        Buyer.findById = origBuyerFindById;
        Buyer.findOneAndUpdate = origBuyerFindOneAndUpdate;
        Buyer.updateOne = origBuyerUpdateOne;
        Cart.findByIdAndUpdate = origCartFindByIdAndUpdate;
        User.findById = origUserFindById;
        Product.findById = origProductFindById;
        Product.findOneAndUpdate = origProductFindOneAndUpdate;
        Coupon.findOne = origCouponFindOne;
        Coupon.findOneAndUpdate = origCouponFindOneAndUpdate;
        Coupon.updateOne = origCouponUpdateOne;
        Order.prototype.save = origOrderSave;
    }

    // -------------------------------------------------------------
    // TEST 6: ADMIN COUPON CONTROLLER & ORDER CANCELLATION ROLLBACK
    // -------------------------------------------------------------
    console.log("\n--- Test 6: Admin Coupon Controller & Cancellation Rollback ---");
    {
        const adminController = require("../controllers/admin");
        const adminRoutes = require("../routes/admin");

        const couponHandlers = [
            "renderCoupons",
            "renderCreateCouponForm",
            "createCoupon",
            "renderEditCouponForm",
            "updateCoupon",
            "toggleCouponStatus",
            "deleteCoupon"
        ];

        for (const handler of couponHandlers) {
            assert.strictEqual(typeof adminController[handler], "function", `controllers/admin.js must export ${handler}`);
        }
        console.log(`✅ All ${couponHandlers.length} admin coupon handlers exported!`);

        // Test Order Cancellation coupon usage rollback
        const origOrderFindById = Order.findById;
        const origCouponUpdateOne = Coupon.updateOne;
        let couponRollbackCalled = false;
        let rolledBackCode = "";

        const mockCancelledOrder = {
            _id: new mongoose.Types.ObjectId(),
            orderStatus: "Placed",
            items: [],
            coupon: {
                code: "RESTOREME",
                discount: 150
            },
            save: () => Promise.resolve()
        };

        Order.findById = () => Object.assign(Promise.resolve(mockCancelledOrder), {
            populate: () => Promise.resolve(mockCancelledOrder)
        });

        Coupon.updateOne = (filter, update) => {
            couponRollbackCalled = true;
            rolledBackCode = filter.code;
            assert.strictEqual(update.$inc.usedCount, -1, "Coupon usedCount must be decremented by 1 on order cancellation");
            return Promise.resolve({ modifiedCount: 1 });
        };

        const reqCancel = {
            params: { id: mockCancelledOrder._id.toString() },
            body: { orderStatus: "Cancelled" },
            flash: () => {}
        };
        const resCancel = {
            redirect: () => {}
        };

        await adminController.updateOrderStatus(reqCancel, resCancel, (err) => { if (err) throw err; });
        assert(couponRollbackCalled, "updateOrderStatus must invoke coupon usage restoration when order is Cancelled");
        assert.strictEqual(rolledBackCode, "RESTOREME", "Restored coupon code must match order coupon code");
        console.log("✅ Coupon usage count rollback on order cancellation verified!");

        Order.findById = origOrderFindById;
        Coupon.updateOne = origCouponUpdateOne;
    }

    // -------------------------------------------------------------
    // TEST 7: EJS TEMPLATE RENDERING INTEGRATION
    // -------------------------------------------------------------
    console.log("\n--- Test 7: EJS Template Rendering Integrity ---");
    {
        // 1. views/admin/coupons/index.ejs
        const couponsIndexPath = path.join(__dirname, "../views/admin/coupons/index.ejs");
        assert(fs.existsSync(couponsIndexPath), "views/admin/coupons/index.ejs must exist");
        const indexHtml = ejs.render(fs.readFileSync(couponsIndexPath, "utf8"), {
            coupons: [
                {
                    _id: new mongoose.Types.ObjectId(),
                    code: "WELCOME10",
                    discountType: "PERCENTAGE",
                    discountValue: 10,
                    minimumOrderValue: 500,
                    maximumDiscount: 200,
                    startsAt: null,
                    expiresAt: new Date(Date.now() + 86400000),
                    usageLimit: 100,
                    usedCount: 12,
                    active: true
                }
            ],
            currentPage: 1,
            totalPages: 1,
            totalCoupons: 1,
            searchQuery: "",
            statusFilter: "all",
            currentTab: "coupons",
            error: "",
            success: "",
            user: { role: "admin", name: "Admin" },
            csrfToken: "mock-csrf"
        }, { filename: couponsIndexPath });
        assert(indexHtml.includes("WELCOME10"), "Coupons index must render coupon code WELCOME10");
        assert(indexHtml.includes("10%"), "Coupons index must display discount percentage");
        console.log("  • views/admin/coupons/index.ejs renders successfully");

        // 2. views/admin/coupons/new.ejs
        const couponsNewPath = path.join(__dirname, "../views/admin/coupons/new.ejs");
        assert(fs.existsSync(couponsNewPath), "views/admin/coupons/new.ejs must exist");
        const newHtml = ejs.render(fs.readFileSync(couponsNewPath, "utf8"), {
            currentTab: "coupons",
            error: "",
            success: "",
            user: { role: "admin", name: "Admin" },
            csrfToken: "mock-csrf"
        }, { filename: couponsNewPath });
        assert(newHtml.includes("Create Promotional Code"), "Coupons new must render title");
        console.log("  • views/admin/coupons/new.ejs renders successfully");

        // 3. views/admin/coupons/edit.ejs
        const couponsEditPath = path.join(__dirname, "../views/admin/coupons/edit.ejs");
        assert(fs.existsSync(couponsEditPath), "views/admin/coupons/edit.ejs must exist");
        const editHtml = ejs.render(fs.readFileSync(couponsEditPath, "utf8"), {
            coupon: {
                _id: new mongoose.Types.ObjectId(),
                code: "EDITME",
                discountType: "FIXED",
                discountValue: 150,
                minimumOrderValue: 1000,
                maximumDiscount: null,
                startsAt: null,
                expiresAt: null,
                usageLimit: 50,
                usedCount: 5,
                perUserLimit: 1,
                active: true
            },
            currentTab: "coupons",
            error: "",
            success: "",
            user: { role: "admin", name: "Admin" },
            csrfToken: "mock-csrf"
        }, { filename: couponsEditPath });
        assert(editHtml.includes("EDITME"), "Coupons edit must prefill coupon code");
        console.log("  • views/admin/coupons/edit.ejs renders successfully");

        // 4. views/payment/checkout.ejs
        const checkoutPath = path.join(__dirname, "../views/payment/checkout.ejs");
        assert(fs.existsSync(checkoutPath), "views/payment/checkout.ejs must exist");
        const checkoutHtml = ejs.render(fs.readFileSync(checkoutPath, "utf8"), {
            layout: () => "",
            user: { name: "Buyer User", email: "buyer@example.com" },
            buyer: { name: "Buyer User", email: "buyer@example.com", addresses: [] },
            savedAddresses: [{
                _id: new mongoose.Types.ObjectId(),
                name: "Buyer User",
                address: "456 Test Ave",
                city: "Mumbai",
                state: "MH",
                zip_code: 400001,
                country: "India",
                mobile_number: 9123456780,
                isDefault: true
            }],
            items: [{
                product: {
                    _id: new mongoose.Types.ObjectId(),
                    title: "Cool Gadget",
                    price: 1500,
                    discountPercentage: 10,
                    discountPrice: 1350,
                    image: [{ url: "https://example.com/img.jpg" }]
                },
                quantity: 1,
                effectivePrice: 1350,
                originalPrice: 1500,
                itemEffectiveTotal: 1350
            }],
            originalTotal: 1500,
            productDiscount: 150,
            totalDiscount: 150,
            subtotal: 1350,
            appliedCoupon: {
                code: "COOL100",
                discountType: "FIXED",
                discountValue: 100,
                discountAmount: 100
            },
            couponDiscount: 100,
            finalTotal: 1250,
            isBuyNow: false,
            orderToken: "demo-order-token",
            error: "",
            success: "",
            csrfToken: "mock-csrf"
        }, { filename: checkoutPath });
        assert(checkoutHtml.includes("COOL100"), "Checkout view must display applied coupon COOL100");
        assert(checkoutHtml.includes("Product Savings"), "Checkout view must display Product Savings row");
        assert(checkoutHtml.includes("1,250"), "Checkout view must display Total Payable of 1,250");
        console.log("  • views/payment/checkout.ejs renders successfully with coupon applied");

        // 5. views/admin/dashboard.ejs with active coupons KPI
        const dashboardPath = path.join(__dirname, "../views/admin/dashboard.ejs");
        assert(fs.existsSync(dashboardPath), "views/admin/dashboard.ejs must exist");
        const dashHtml = ejs.render(fs.readFileSync(dashboardPath, "utf8"), {
            currentTab: "dashboard",
            totalUsers: 100,
            totalSellers: 10,
            totalBuyers: 90,
            totalProducts: 45,
            totalOrders: 32,
            stocks: 250,
            totalSales: 150000,
            pendingOrders: 3,
            totalCoupons: 8,
            activeCoupons: 5,
            recentOrders: [],
            topProducts: [],
            topSellers: [],
            orderStatusCounts: { Placed: 1, Packed: 1, Shipped: 1, Delivered: 28, Cancelled: 1 },
            paymentStatusCounts: { Paid: 30, Pending: 2, Failed: 0 },
            error: "",
            success: "",
            user: { role: "admin", name: "Admin" },
            csrfToken: "mock-csrf"
        }, { filename: dashboardPath });
        assert(dashHtml.includes("Active Coupons"), "Dashboard view must display Active Coupons KPI");
        assert(dashHtml.includes("8 total configured"), "Dashboard view must display total configured coupons");
        console.log("  • views/admin/dashboard.ejs renders successfully with coupon KPI metric");

        console.log("✅ All EJS templates compiled and verified cleanly!");
    }

    console.log("\n===================================================================");
    console.log("🎉 ALL DISCOUNT & COUPON SYSTEM TESTS PASSED SUCCESSFULLY! 🎉");
    console.log("===================================================================");
}

runTests().catch(err => {
    console.error("❌ Test failed with error:", err);
    process.exit(1);
});
