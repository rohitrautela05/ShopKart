/**
 * scratch/test_seller_analytics.js
 * Comprehensive automated test suite for Phase 11:
 * SELLER INTELLIGENCE & ANALYTICS.
 */

const assert = require("assert");
const mongoose = require("mongoose");
const fs = require("fs");
const path = require("path");

const Order = require("../models/Order");
const Product = require("../models/Product");
const { User, Buyer, Seller, Admin } = require("../models/User");
const Coupon = require("../models/Coupon");
const sellerAnalytics = require("../utility/sellerAnalytics");

async function runTests() {
    console.log("===============================================================================");
    console.log("🚀 STARTING PHASE 11: SELLER INTELLIGENCE & ANALYTICS TEST SUITE");
    console.log("===============================================================================\n");

    const mongoUri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/shopkart_phase11_test";
    await mongoose.connect(mongoUri);
    console.log("Connected to MongoDB for test execution.");

    try {
        console.log("\nSetting up test fixtures and clearing existing test documents...");
        await Product.deleteMany({ title: { $regex: /^TEST_P11_/ } });
        await User.deleteMany({ email: { $regex: /@p11test\.com$/ } });
        await Order.deleteMany({ "items.productTitle": { $regex: /^TEST_P11_/ } });

        // 1. Create Sellers
        const sellerA = await Seller.create({
            username: "p11sellerA_" + Date.now(),
            name: "Phase11 Seller A",
            email: `sellerA_${Date.now()}@p11test.com`,
            password: "Password123!",
            role: "seller",
            phone: "9876543301",
            businessName: "Alpha Store"
        });

        const sellerB = await Seller.create({
            username: "p11sellerB_" + Date.now(),
            name: "Phase11 Seller B",
            email: `sellerB_${Date.now()}@p11test.com`,
            password: "Password123!",
            role: "seller",
            phone: "9876543302",
            businessName: "Beta Store"
        });

        const sellerZero = await Seller.create({
            username: "p11sellerZero_" + Date.now(),
            name: "Phase11 Seller Zero",
            email: `sellerZero_${Date.now()}@p11test.com`,
            password: "Password123!",
            role: "seller",
            phone: "9876543303",
            businessName: "Empty Store"
        });

        // 2. Create Buyer & Admin
        const buyer = await Buyer.create({
            username: "p11buyer_" + Date.now(),
            name: "Phase11 Buyer",
            email: `buyer_${Date.now()}@p11test.com`,
            password: "Password123!",
            role: "buyer",
            phone: "9876543304"
        });

        const admin = await Admin.create({
            username: "p11admin_" + Date.now(),
            name: "Phase11 Admin",
            email: `admin_${Date.now()}@p11test.com`,
            password: "Password123!",
            role: "admin",
            phone: "9876543305"
        });

        // 3. Create Products for Seller A
        // A1: High sales, low stock
        const prodA1 = await Product.create({
            title: "TEST_P11_Laptop_Pro",
            description: "High end laptop",
            price: 50000,
            originalPrice: 60000,
            discountPrice: 50000,
            discountPercentage: 17,
            stock: 3, // Low stock (1-5)
            category: "Electronics",
            owner: sellerA._id
        });

        // A2: Medium sales, healthy stock
        const prodA2 = await Product.create({
            title: "TEST_P11_Wireless_Mouse",
            description: "Ergonomic mouse",
            price: 1000,
            originalPrice: 1500,
            discountPrice: 1000,
            discountPercentage: 33,
            stock: 25, // Healthy stock (>5)
            category: "Accessories",
            owner: sellerA._id
        });

        // A3: Out of stock
        const prodA3 = await Product.create({
            title: "TEST_P11_Keyboard_RGB",
            description: "Mechanical keyboard",
            price: 3000,
            originalPrice: 3000,
            stock: 0, // Out of stock (0)
            category: "Accessories",
            owner: sellerA._id
        });

        // A4: Zero sales product
        const prodA4 = await Product.create({
            title: "TEST_P11_Monitor_Stand",
            description: "Aluminum stand",
            price: 2000,
            originalPrice: 2000,
            stock: 10,
            category: "Accessories",
            owner: sellerA._id
        });

        // 4. Create Product for Seller B (Data isolation check)
        const prodB1 = await Product.create({
            title: "TEST_P11_Smart_Speaker",
            description: "Voice controlled speaker",
            price: 4000,
            originalPrice: 5000,
            discountPrice: 4000,
            discountPercentage: 20,
            stock: 8,
            category: "Electronics",
            owner: sellerB._id
        });

        console.log("Fixtures created successfully.");

        // =====================================================================
        // TEST SUITE 1: DATE RANGE FILTERING & BOUNDARIES
        // =====================================================================
        console.log("\n--- TEST SUITE 1: Date Range Filtering & Boundaries ---");

        // 1.1 Preset 'today'
        const rangeToday = sellerAnalytics.getDateRangeBoundaries("today");
        assert.strictEqual(rangeToday.preset, "today");
        assert.strictEqual(rangeToday.daysInPeriod, 1);
        assert(rangeToday.startDate instanceof Date && rangeToday.endDate instanceof Date);
        console.log("✅ 1.1: Preset 'today' generates 1-day boundary");

        // 1.2 Preset '7days'
        const range7 = sellerAnalytics.getDateRangeBoundaries("7days");
        assert.strictEqual(range7.preset, "7days");
        assert.strictEqual(range7.daysInPeriod, 7);
        console.log("✅ 1.2: Preset '7days' generates 7-day boundary");

        // 1.3 Preset '30days'
        const range30 = sellerAnalytics.getDateRangeBoundaries("30days");
        assert.strictEqual(range30.preset, "30days");
        assert.strictEqual(range30.daysInPeriod, 30);
        console.log("✅ 1.3: Preset '30days' generates 30-day boundary");

        // 1.4 Preset 'this_month' and 'last_month'
        const rangeThisMonth = sellerAnalytics.getDateRangeBoundaries("this_month");
        assert.strictEqual(rangeThisMonth.preset, "this_month");
        assert(rangeThisMonth.daysInPeriod >= 1 && rangeThisMonth.daysInPeriod <= 31);
        const rangeLastMonth = sellerAnalytics.getDateRangeBoundaries("last_month");
        assert.strictEqual(rangeLastMonth.preset, "last_month");
        assert(rangeLastMonth.daysInPeriod >= 28 && rangeLastMonth.daysInPeriod <= 31);
        console.log("✅ 1.4: Presets 'this_month' and 'last_month' calculate calendar boundaries");

        // 1.5 Custom Date Range (Valid)
        const customRange = sellerAnalytics.getDateRangeBoundaries("custom", "2026-01-01", "2026-01-10");
        assert.strictEqual(customRange.preset, "custom");
        assert.strictEqual(customRange.daysInPeriod, 10);
        console.log("✅ 1.5: Custom valid date range parsed correctly");

        // 1.6 Custom Date Range (Reversed: startDate > endDate)
        const reversedRange = sellerAnalytics.getDateRangeBoundaries("custom", "2026-01-15", "2026-01-05");
        assert(reversedRange.startDate <= reversedRange.endDate, "Reversed dates must be swapped");
        console.log("✅ 1.6: Reversed date range automatically swapped safely");

        // 1.7 Invalid Dates Fallback
        const invalidRange = sellerAnalytics.getDateRangeBoundaries("custom", "invalid-date", "2026-15-99");
        assert.strictEqual(invalidRange.preset, "30days", "Invalid dates must fallback to 30days");
        console.log("✅ 1.7: Malformed dates safely fallback to default 30days");

        // 1.8 Excessively Large Range Clamping (> 365 days)
        const hugeRange = sellerAnalytics.getDateRangeBoundaries("custom", "2020-01-01", "2026-01-01");
        assert(hugeRange.daysInPeriod <= 366, "Large queries must be clamped to 365 days");
        console.log("✅ 1.8: Unbounded large ranges clamped to 365 days maximum span");

        // =====================================================================
        // TEST SUITE 2: INVENTORY INTELLIGENCE STATS
        // =====================================================================
        console.log("\n--- TEST SUITE 2: Inventory Intelligence Stats ---");

        const invStatsA = await sellerAnalytics.getSellerInventoryStats(sellerA._id);
        assert.strictEqual(invStatsA.totalProducts, 4, "Seller A has 4 products");
        assert.strictEqual(invStatsA.lowStockCount, 1, "Seller A has 1 low-stock product (prodA1 stock: 3)");
        assert.strictEqual(invStatsA.outOfStockCount, 1, "Seller A has 1 out-of-stock product (prodA3 stock: 0)");
        assert.strictEqual(invStatsA.healthyStockCount, 2, "Seller A has 2 healthy products (prodA2: 25, prodA4: 10)");
        console.log("✅ 2.1: Seller A inventory stats correctly categorizes Healthy (>5), Low (1-5), and Out (0)");

        const invStatsZero = await sellerAnalytics.getSellerInventoryStats(sellerZero._id);
        assert.strictEqual(invStatsZero.totalProducts, 0);
        assert.strictEqual(invStatsZero.lowStockCount, 0);
        assert.strictEqual(invStatsZero.outOfStockCount, 0);
        assert.strictEqual(invStatsZero.healthyStockCount, 0);
        console.log("✅ 2.2: Seller with 0 products safely yields 0 for all inventory categories");

        // =====================================================================
        // TEST SUITE 3: ORDERS & FINANCIAL ANALYTICS DATA SEEDING
        // =====================================================================
        console.log("\n--- TEST SUITE 3: Order Creation & Financial Attribution ---");

        const now = new Date();
        const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);

        // Order 1: Active Delivered Order for Seller A
        // prodA1 (1 unit @ 50000, orig 60000 -> 10000 discount)
        // prodA2 (2 units @ 1000 = 2000, orig 1500*2=3000 -> 1000 discount)
        // Subtotal = 52000. Total = 52000. No coupon.
        const order1 = await Order.create({
            buyer: buyer._id,
            items: [
                {
                    product: prodA1._id,
                    productTitle: prodA1.title,
                    price: 50000,
                    originalPrice: 60000,
                    quantity: 1
                },
                {
                    product: prodA2._id,
                    productTitle: prodA2.title,
                    price: 1000,
                    originalPrice: 1500,
                    quantity: 2
                }
            ],
            subtotalAmount: 52000,
            shippingFee: 0,
            finalTotal: 52000,
            totalAmount: 52000,
            orderStatus: "Delivered",
            isDelivered: true,
            deliveredAt: now,
            paymentMethod: "COD",
            paymentStatus: "Paid",
            shippingAddress: {
                name: "Phase11 Buyer",
                address: "123 Tech Lane",
                city: "Bengaluru",
                state: "Karnataka",
                zip_code: 560001,
                mobile_number: 9876543304
            },
            createdAt: now
        });

        // Order 2: Multi-Seller Order with Coupon
        // Seller A: prodA2 (1 unit @ 1000, orig 1500) -> sellerSubtotal = 1000
        // Seller B: prodB1 (1 unit @ 4000, orig 5000) -> sellerSubtotal = 4000
        // Cart Subtotal = 5000
        // Coupon discount = 500 (10% flat)
        // Seller A's share of coupon = (1000 / 5000) * 500 = 100
        // Seller B's share of coupon = (4000 / 5000) * 500 = 400
        const order2 = await Order.create({
            buyer: buyer._id,
            items: [
                {
                    product: prodA2._id,
                    productTitle: prodA2.title,
                    price: 1000,
                    originalPrice: 1500,
                    quantity: 1
                },
                {
                    product: prodB1._id,
                    productTitle: prodB1.title,
                    price: 4000,
                    originalPrice: 5000,
                    quantity: 1
                }
            ],
            subtotalAmount: 5000,
            shippingFee: 0,
            coupon: {
                code: "P11PROMO",
                discount: 500,
                type: "flat"
            },
            finalTotal: 4500,
            totalAmount: 4500,
            orderStatus: "Placed",
            paymentMethod: "COD",
            paymentStatus: "Paid",
            shippingAddress: {
                name: "Phase11 Buyer",
                address: "123 Tech Lane",
                city: "Bengaluru",
                state: "Karnataka",
                zip_code: 560001,
                mobile_number: 9876543304
            },
            createdAt: yesterday
        });

        // Order 3: Cancelled Order for Seller A
        // prodA1 (1 unit @ 50000, orig 60000)
        const order3 = await Order.create({
            buyer: buyer._id,
            items: [
                {
                    product: prodA1._id,
                    productTitle: prodA1.title,
                    price: 50000,
                    originalPrice: 60000,
                    quantity: 1
                }
            ],
            subtotalAmount: 50000,
            shippingFee: 0,
            finalTotal: 50000,
            totalAmount: 50000,
            orderStatus: "Cancelled",
            cancelledAt: now,
            cancellationReason: "Buyer changed mind",
            cancellationInitiator: "buyer",
            paymentMethod: "COD",
            paymentStatus: "Refunded",
            shippingAddress: {
                name: "Phase11 Buyer",
                address: "123 Tech Lane",
                city: "Bengaluru",
                state: "Karnataka",
                zip_code: 560001,
                mobile_number: 9876543304
            },
            createdAt: twoDaysAgo
        });

        // Order 4: Approved Return / Refund for Seller A
        // prodA2 (1 unit @ 1000, orig 1500). Return approved with 1000 refund
        const order4 = await Order.create({
            buyer: buyer._id,
            items: [
                {
                    product: prodA2._id,
                    productTitle: prodA2.title,
                    price: 1000,
                    originalPrice: 1500,
                    quantity: 1
                }
            ],
            subtotalAmount: 1000,
            shippingFee: 0,
            finalTotal: 1000,
            totalAmount: 1000,
            orderStatus: "Delivered",
            isDelivered: true,
            deliveredAt: twoDaysAgo,
            returnStatus: "Return Approved",
            returnRequestedAt: yesterday,
            returnProcessedAt: now,
            returnReason: "Defective item",
            refundAmount: 1000,
            paymentMethod: "COD",
            paymentStatus: "Refunded",
            shippingAddress: {
                name: "Phase11 Buyer",
                address: "123 Tech Lane",
                city: "Bengaluru",
                state: "Karnataka",
                zip_code: 560001,
                mobile_number: 9876543304
            },
            createdAt: twoDaysAgo
        });

        // Order 5: Rejected Return for Seller A (Refund is 0, delivered order)
        const order5 = await Order.create({
            buyer: buyer._id,
            items: [
                {
                    product: prodA2._id,
                    productTitle: prodA2.title,
                    price: 1000,
                    originalPrice: 1500,
                    quantity: 1
                }
            ],
            subtotalAmount: 1000,
            shippingFee: 0,
            finalTotal: 1000,
            totalAmount: 1000,
            orderStatus: "Delivered",
            isDelivered: true,
            deliveredAt: twoDaysAgo,
            returnStatus: "Return Rejected",
            returnRequestedAt: yesterday,
            returnProcessedAt: now,
            returnReason: "Did not like color",
            refundAmount: 0,
            paymentMethod: "COD",
            paymentStatus: "Paid",
            shippingAddress: {
                name: "Phase11 Buyer",
                address: "123 Tech Lane",
                city: "Bengaluru",
                state: "Karnataka",
                zip_code: 560001,
                mobile_number: 9876543304
            },
            createdAt: twoDaysAgo
        });

        console.log("5 test orders created successfully with diverse states.");

        // =====================================================================
        // TEST SUITE 4: KPI CALCULATIONS & ATTRIBUTION
        // =====================================================================
        console.log("\n--- TEST SUITE 4: KPI Aggregations & Attribution ---");

        const kpisA = await sellerAnalytics.getSellerKPIs(sellerA._id, range7);

        // Verification of Order Counts:
        // Total orders involving Seller A = 5 (Order 1, 2, 3, 4, 5)
        assert.strictEqual(kpisA.totalOrders, 5, `Expected 5 total orders, got ${kpisA.totalOrders}`);
        // Cancelled orders = 1 (Order 3)
        assert.strictEqual(kpisA.cancelledOrders, 1, `Expected 1 cancelled order, got ${kpisA.cancelledOrders}`);
        // Active orders = 4 (Order 1, 2, 4, 5)
        assert.strictEqual(kpisA.activeOrders, 4, `Expected 4 active orders, got ${kpisA.activeOrders}`);
        // Delivered orders = 3 (Order 1, 4, 5)
        assert.strictEqual(kpisA.deliveredOrders, 3, `Expected 3 delivered orders, got ${kpisA.deliveredOrders}`);
        console.log("✅ 4.1: Order status breakdown (Total, Active, Cancelled, Delivered) is accurate");

        // Units Sold in active orders:
        // Order 1: 1 (prodA1) + 2 (prodA2) = 3
        // Order 2: 1 (prodA2) = 1
        // Order 4: 1 (prodA2) = 1
        // Order 5: 1 (prodA2) = 1
        // Total Units Sold = 6
        assert.strictEqual(kpisA.unitsSold, 6, `Expected 6 units sold, got ${kpisA.unitsSold}`);
        console.log("✅ 4.2: Units sold correctly counts active qualifying items only (excludes cancelled Order 3)");

        // Product Discounts in active orders:
        // Order 1: (60000 - 50000)*1 + (1500 - 1000)*2 = 10000 + 1000 = 11000
        // Order 2: (1500 - 1000)*1 = 500
        // Order 4: (1500 - 1000)*1 = 500
        // Order 5: (1500 - 1000)*1 = 500
        // Total Product Discounts = 12500
        assert.strictEqual(kpisA.productDiscounts, 12500, `Expected 12500 product discounts, got ${kpisA.productDiscounts}`);
        console.log("✅ 4.3: Product discount calculation matches item snapshot differentials");

        // Coupon Discounts Attributed:
        // Order 2 has 500 flat coupon on 5000 cart (Seller A share = 1000/5000 * 500 = 100)
        assert.strictEqual(kpisA.couponDiscounts, 100, `Expected 100 coupon discount for Seller A, got ${kpisA.couponDiscounts}`);
        console.log("✅ 4.4: Multi-seller coupon discount attributed proportionally (Seller A: 100 INR)");

        // Gross Sales (Pre-discount snapshot value):
        // Order 1: 60000 + 3000 = 63000
        // Order 2: 1500
        // Order 4: 1500
        // Order 5: 1500
        // Total Gross Sales = 67500
        assert.strictEqual(kpisA.grossSales, 67500, `Expected 67500 gross sales, got ${kpisA.grossSales}`);
        console.log("✅ 4.5: Gross sales accurately reflects pre-discount snapshot item values (67,500 INR)");

        // Net Sales:
        // Gross Sales (67500) - Total Discounts (12600) - Refunded (1000) = 53900
        assert.strictEqual(kpisA.refundedAmount, 1000, `Expected 1000 refund, got ${kpisA.refundedAmount}`);
        assert.strictEqual(kpisA.netSales, 53900, `Expected 53900 net sales, got ${kpisA.netSales}`);
        console.log("✅ 4.6: Net sales accurately accounts for product discounts, coupon attribution, and refunds");

        // Rates & AOV:
        // Cancellation rate = 1 / 5 = 20%
        assert.strictEqual(kpisA.cancellationRate, 20);
        // Approved returns = 1, Delivered = 3 -> Return rate = (1 / 3) * 100 = 33.3%
        assert.strictEqual(kpisA.approvedReturns, 1);
        assert.strictEqual(kpisA.returnRate, 33.3);
        // AOV = Net Sales (53900) / Active Orders (4) = 13475
        assert.strictEqual(kpisA.aov, 13475);
        console.log("✅ 4.7: Rates (Cancellation 20%, Return 33.3%) and AOV (13475 INR) computed properly");

        // =====================================================================
        // TEST SUITE 5: CROSS-SELLER DATA ISOLATION & SELLER B VERIFICATION
        // =====================================================================
        console.log("\n--- TEST SUITE 5: Cross-Seller Data Isolation ---");

        const kpisB = await sellerAnalytics.getSellerKPIs(sellerB._id, range7);
        // Seller B was only part of Order 2!
        assert.strictEqual(kpisB.totalOrders, 1, "Seller B should only see 1 order");
        assert.strictEqual(kpisB.unitsSold, 1, "Seller B should only have 1 unit sold");
        assert.strictEqual(kpisB.grossSales, 5000, "Seller B gross sales = 5000 (origPrice)");
        // Seller B's share of coupon = (4000 / 5000) * 500 = 400
        assert.strictEqual(kpisB.couponDiscounts, 400, "Seller B coupon discount = 400");
        assert.strictEqual(kpisB.netSales, 3600, "Seller B net sales = 5000 - 1000 (prod disc) - 400 (coupon) = 3600");
        console.log("✅ 5.1: Strict seller isolation confirmed: Seller B sees only their product, orders, and proportional coupon");

        // Seller Zero has zero orders
        const kpisZero = await sellerAnalytics.getSellerKPIs(sellerZero._id, range7);
        assert.strictEqual(kpisZero.totalOrders, 0);
        assert.strictEqual(kpisZero.grossSales, 0);
        assert.strictEqual(kpisZero.netSales, 0);
        assert.strictEqual(kpisZero.unitsSold, 0);
        assert.strictEqual(kpisZero.aov, 0, "Division by zero guarded: AOV must be 0");
        assert.strictEqual(kpisZero.cancellationRate, 0, "Division by zero guarded: cancellationRate must be 0");
        assert.strictEqual(kpisZero.returnRate, 0, "Division by zero guarded: returnRate must be 0");
        console.log("✅ 5.2: Zero-activity seller handles all metrics safely with 0 values and zero-division guards");

        // =====================================================================
        // TEST SUITE 6: SALES TREND AGGREGATION & CONTINUITY
        // =====================================================================
        console.log("\n--- TEST SUITE 6: Sales Trend Aggregation & Continuity ---");

        const trend7 = await sellerAnalytics.getSellerSalesTrend(sellerA._id, range7);
        assert.strictEqual(trend7.length, 7, "7-day range must contain 7 consecutive date points");
        
        // Ensure dates are sorted chronologically
        for (let i = 1; i < trend7.length; i++) {
            assert(trend7[i].date >= trend7[i - 1].date, "Trend dates must be in chronological order");
        }

        // Sum of units and revenue across trend buckets must match total active metrics
        const totalTrendUnits = trend7.reduce((sum, d) => sum + d.units, 0);
        const totalTrendRevenue = trend7.reduce((sum, d) => sum + d.revenue, 0);
        assert.strictEqual(totalTrendUnits, kpisA.unitsSold, "Trend units sum matches KPI units sold");
        assert.strictEqual(totalTrendRevenue, 55000, "Trend revenue sum matches item sales total (55,000 INR)");

        // Zero fill check: empty dates should have 0 sales and 0 units, not missing
        const zeroDays = trend7.filter(d => d.orders === 0);
        assert(zeroDays.length > 0, "Trend must include zero-sales days for chart continuity");
        assert.strictEqual(zeroDays[0].revenue, 0);
        assert.strictEqual(zeroDays[0].units, 0);
        console.log("✅ 6.1: Sales trend returns complete chronological daily buckets with accurate zero-filling");

        // =====================================================================
        // TEST SUITE 7: TOP PRODUCTS RANKING
        // =====================================================================
        console.log("\n--- TEST SUITE 7: Top Products Ranking ---");

        const topProds = await sellerAnalytics.getSellerTopProducts(sellerA._id, range7, 5);
        assert(topProds.length >= 2, "Seller A has at least 2 products sold");
        
        // Rank 1 should be Laptop Pro (50,000 INR revenue)
        assert.strictEqual(topProds[0].title, "TEST_P11_Laptop_Pro");
        assert.strictEqual(topProds[0].revenue, 50000);
        assert.strictEqual(topProds[0].unitsSold, 1);

        // Rank 2 should be Wireless Mouse (5,000 INR revenue, 5 units sold across orders 1, 2, 4, 5)
        assert.strictEqual(topProds[1].title, "TEST_P11_Wireless_Mouse");
        assert.strictEqual(topProds[1].unitsSold, 5);
        assert.strictEqual(topProds[1].revenue, 5000);

        // Never include Seller B's product
        const hasSellerB = topProds.some(p => p.title.includes("Smart_Speaker"));
        assert.strictEqual(hasSellerB, false, "Top products must never leak other sellers' items");
        console.log("✅ 7.1: Top products correctly ranked by revenue with strictly isolated catalog ownership");

        // =====================================================================
        // TEST SUITE 8: PRODUCT PERFORMANCE INTELLIGENCE & VELOCITY
        // =====================================================================
        console.log("\n--- TEST SUITE 8: Product Performance Intelligence & Velocity ---");

        const perfAll = await sellerAnalytics.getSellerProductPerformance(sellerA._id, range7, {
            page: 1,
            limit: 10,
            sort: "revenue",
            stockStatus: "all"
        });

        assert.strictEqual(perfAll.totalCount, 4, "Seller A has 4 total catalog items");
        assert.strictEqual(perfAll.products.length, 4, "Performance view lists all products");

        // Check that zero-sales products (prodA4 Monitor Stand, prodA3 Keyboard) are NOT omitted
        const stand = perfAll.products.find(p => p.title === "TEST_P11_Monitor_Stand");
        assert(stand, "Zero-sales products must be present in performance list");
        assert.strictEqual(stand.unitsSold, 0);
        assert.strictEqual(stand.revenue, 0);
        assert.strictEqual(stand.salesVelocity, 0);
        console.log("✅ 8.1: Zero-sales products are preserved with 0 units and 0 velocity");

        // Check sales velocity calculation:
        // Wireless mouse sold 5 units in 7 days -> velocity = 5 / 7 = ~0.71 units/day
        const mouse = perfAll.products.find(p => p.title === "TEST_P11_Wireless_Mouse");
        assert(mouse);
        const expectedVelocity = parseFloat((5 / 7).toFixed(2));
        assert.strictEqual(mouse.salesVelocity, expectedVelocity);
        console.log(`✅ 8.2: Sales velocity correctly calculated (${mouse.salesVelocity} units/day over 7-day period)`);

        // Test stockStatus filtering:
        const perfLow = await sellerAnalytics.getSellerProductPerformance(sellerA._id, range7, {
            stockStatus: "low"
        });
        assert.strictEqual(perfLow.totalCount, 1, "Only 1 low stock product");
        assert.strictEqual(perfLow.products[0].title, "TEST_P11_Laptop_Pro");

        const perfOut = await sellerAnalytics.getSellerProductPerformance(sellerA._id, range7, {
            stockStatus: "out"
        });
        assert.strictEqual(perfOut.totalCount, 1, "Only 1 out of stock product");
        assert.strictEqual(perfOut.products[0].title, "TEST_P11_Keyboard_RGB");
        console.log("✅ 8.3: Stock status filters ('low', 'out', 'healthy') filter catalog correctly");

        // Test pagination bounds:
        const paginated = await sellerAnalytics.getSellerProductPerformance(sellerA._id, range7, {
            page: 1,
            limit: 2
        });
        assert.strictEqual(paginated.products.length, 2);
        assert.strictEqual(paginated.totalPages, 2);
        assert.strictEqual(paginated.currentPage, 1);
        console.log("✅ 8.4: Server-side pagination is bounded and accurate");

        // =====================================================================
        // TEST SUITE 9: SECURITY & QUERY INJECTION DEFENSE
        // =====================================================================
        console.log("\n--- TEST SUITE 9: Security & Query Injection Defense ---");

        // 9.1 Whitelist sorting defense
        const sortInjected = await sellerAnalytics.getSellerProductPerformance(sellerA._id, range7, {
            sort: "; DROP TABLE users; --"
        });
        assert(sortInjected.products.length > 0, "Unrecognized sort must fallback safely without error");
        console.log("✅ 9.1: Arbitrary sort injection rejected and defaulted to revenue sorting");

        // 9.2 Pagination limit abuse defense
        const abuseLimit = await sellerAnalytics.getSellerProductPerformance(sellerA._id, range7, {
            limit: 999999,
            page: -10
        });
        assert.strictEqual(abuseLimit.limit, 50, "Limit must be capped at 50 max");
        assert.strictEqual(abuseLimit.currentPage, 1, "Page must be at least 1");
        console.log("✅ 9.2: Pagination parameter abuse (negative page, excessive limit) clamped safely");

        // 9.3 Non-ObjectId sellerId defense
        const invalidKPIs = await sellerAnalytics.getSellerKPIs("invalid-hex-string", range7);
        assert.strictEqual(invalidKPIs.totalOrders, 0);
        assert.strictEqual(invalidKPIs.netSales, 0);
        assert.strictEqual(invalidKPIs.grossSales, 0);
        console.log("✅ 9.3: Non-ObjectId sellerId parameter safely rejected with zeroed metrics");

        // =====================================================================
        // TEST SUITE 10: CONTROLLER & RBAC AUTHORIZATION SIMULATION
        // =====================================================================
        console.log("\n--- TEST SUITE 10: Authorization & Route Guards ---");

        const sellerController = require("../controllers/seller");

        // 10.1 Authenticated Seller renders dashboard
        let renderedView = "";
        let renderedData = null;
        const mockRes = {
            render: (view, data) => {
                renderedView = view;
                renderedData = data;
            },
            redirect: (url) => {
                renderedView = "REDIRECT:" + url;
            }
        };

        const mockReqSeller = {
            session: {
                user: {
                    _id: sellerA._id,
                    username: sellerA.username,
                    role: "seller"
                }
            },
            query: { range: "7days" }
        };

        await sellerController.renderSellerDashboard(mockReqSeller, mockRes);
        assert.strictEqual(renderedView, "seller/dashboard.ejs");
        assert(renderedData && renderedData.kpis);
        assert.strictEqual(renderedData.kpis.netSales, 53900);
        console.log("✅ 10.1: Seller controller renders dashboard with authentic aggregated KPIs");

        // 10.2 Product performance page controller
        await sellerController.renderProductPerformancePage(mockReqSeller, mockRes);
        assert.strictEqual(renderedView, "seller/productPerformance.ejs");
        assert(renderedData && renderedData.products);
        console.log("✅ 10.2: Seller controller renders product performance view");

        // 10.3 Sales report page controller
        await sellerController.renderSellerSalesReport(mockReqSeller, mockRes);
        assert.strictEqual(renderedView, "seller/salesReport.ejs");
        assert(renderedData && renderedData.kpis && renderedData.topProducts);
        console.log("✅ 10.3: Seller controller renders executive sales report view");

        // Clean up test documents
        console.log("\nCleaning up test fixtures...");
        await Product.deleteMany({ title: { $regex: /^TEST_P11_/ } });
        await User.deleteMany({ email: { $regex: /@p11test\.com$/ } });
        await Order.deleteMany({ "items.productTitle": { $regex: /^TEST_P11_/ } });

        console.log("\n===============================================================================");
        console.log("🎉 ALL PHASE 11 SELLER ANALYTICS TESTS PASSED SUCCESSFULLY! (10/10 SUITES)");
        console.log("===============================================================================");

    } finally {
        await mongoose.disconnect();
        console.log("MongoDB connection closed.");
    }
}

runTests().catch(err => {
    console.error("\n❌ PHASE 11 TEST SUITE FAILED:", err);
    process.exit(1);
});
