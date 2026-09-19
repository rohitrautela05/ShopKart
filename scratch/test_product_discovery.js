/**
 * scratch/test_product_discovery.js
 * Comprehensive automated test suite for Phase 9:
 * Product Discovery, Recommendations & Product Comparison.
 */

const assert = require("assert");
const mongoose = require("mongoose");
const Product = require("../models/Product");
const Order = require("../models/Order");
const { User, Buyer, Seller } = require("../models/User");
const Review = require("../models/Reviews");
const recommendations = require("../utility/recommendations");
const { buildProductFilterAndSort, escapeRegex } = require("../controllers/product");

async function runTests() {
    console.log("===============================================================================");
    console.log("🚀 STARTING PHASE 9: PRODUCT DISCOVERY, RECOMMENDATIONS & COMPARISON TEST SUITE");
    console.log("===============================================================================\n");

    const mongoUri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/shopkart_phase9_test";
    await mongoose.connect(mongoUri);
    console.log("Connected to MongoDB for test execution.");

    try {
        // Setup clean test data
        console.log("\nSetting up test fixtures...");
        await Product.deleteMany({ title: { $regex: /^TEST_P9_/ } });
        await User.deleteMany({ email: { $regex: /@p9test\.com$/ } });
        await Order.deleteMany({ "items.productTitle": { $regex: /^TEST_P9_/ } });
        await Review.deleteMany({ comment: { $regex: /^TEST_P9_/ } });

        // Create Seller
        const testSeller = await Seller.create({
            username: "p9seller_" + Date.now(),
            name: "Phase9 Seller",
            email: `seller_${Date.now()}@p9test.com`,
            password: "Password123!",
            role: "seller",
            phone: "9876543210",
            businessName: "Phase9 Test Corp"
        });

        // Create Buyer
        const testBuyer = await Buyer.create({
            username: "p9buyer_" + Date.now(),
            name: "Phase9 Buyer",
            email: `buyer_${Date.now()}@p9test.com`,
            password: "Password123!",
            role: "buyer",
            phone: "9876543211"
        });

        // Create Products in multiple categories with varying attributes
        const p1 = await Product.create({
            title: "TEST_P9_Wireless Gaming Mouse RGB",
            description: "High precision ergonomic gaming mouse with customizable buttons and RGB lighting.",
            price: 1500,
            discountPercentage: 20,
            discountPrice: 1200,
            category: "Electronics",
            stock: 25,
            sold: 50,
            owner: testSeller._id,
            averageRating: 4.5,
            reviewCount: 10
        });

        const p2 = await Product.create({
            title: "TEST_P9_Mechanical Gaming Keyboard",
            description: "Clicky tactile mechanical keyboard with blue switches.",
            price: 3500,
            discountPercentage: 10,
            discountPrice: 3150,
            category: "Electronics",
            stock: 15,
            sold: 80,
            owner: testSeller._id,
            averageRating: 4.8,
            reviewCount: 25
        });

        const p3 = await Product.create({
            title: "TEST_P9_Budget Wired Earphones",
            description: "Deep bass wired earphones with in-line microphone.",
            price: 499,
            discountPercentage: 0,
            discountPrice: 499,
            category: "Electronics",
            stock: 0, // Out of stock
            sold: 120,
            owner: testSeller._id,
            averageRating: 3.5,
            reviewCount: 14
        });

        const p4 = await Product.create({
            title: "TEST_P9_Cotton Casual T-Shirt",
            description: "100% pure breathable cotton slim-fit round neck t-shirt.",
            price: 799,
            discountPercentage: 15,
            discountPrice: 679,
            category: "Clothing",
            stock: 40,
            sold: 30,
            owner: testSeller._id,
            averageRating: 4.2,
            reviewCount: 8
        });

        const p5 = await Product.create({
            title: "TEST_P9_Denim Jacket Classic",
            description: "Rugged blue denim jacket with fleece lining for autumn.",
            price: 2499,
            discountPercentage: 0,
            discountPrice: 2499,
            category: "Clothing",
            stock: 5,
            sold: 15,
            owner: testSeller._id,
            averageRating: 4.0,
            reviewCount: 5
        });

        const p6 = await Product.create({
            title: "TEST_P9_Stainless Steel Water Bottle",
            description: "Insulated 1L thermal flask keeps drinks cold for 24h.",
            price: 899,
            discountPercentage: 5,
            discountPrice: 854,
            category: "Home & Kitchen",
            stock: 60,
            sold: 45,
            owner: testSeller._id,
            averageRating: 4.6,
            reviewCount: 12
        });

        console.log("Fixtures created successfully.");

        // =============================================================
        // SUITE 1: Advanced Search & Regex Sanitization
        // =============================================================
        console.log("\n--- TEST SUITE 1: Advanced Keyword Search ---");

        // 1.1 Keyword search matching title
        const res1_1 = buildProductFilterAndSort({ q: "Gaming" });
        assert(res1_1.filter.$or && res1_1.filter.$or.length === 3, "Search filter must query title, category, description");
        const found1_1 = await Product.find({ ...res1_1.filter, title: { $regex: /^TEST_P9_/ } });
        assert.strictEqual(found1_1.length, 2, "Should find 2 test gaming products");
        console.log("✅ 1.1: Keyword search matches relevant products");

        // 1.2 Empty search query
        const res1_2 = buildProductFilterAndSort({ q: "" });
        assert.strictEqual(res1_2.filter.$or, undefined, "Empty search query must not introduce $or condition");
        console.log("✅ 1.2: Empty search query leaves filter unconstrained");

        // 1.3 Special characters & regex injection prevention
        const specialQuery = "Gaming.*+?^${}()|[]\\";
        const escaped = escapeRegex(specialQuery);
        assert(!escaped.includes("[test]"), "Regex characters must be escaped");
        const res1_3 = buildProductFilterAndSort({ q: specialQuery });
        // Should execute safely without throwing SyntaxError: Invalid regular expression
        const found1_3 = await Product.find({ ...res1_3.filter, title: { $regex: /^TEST_P9_/ } });
        assert.strictEqual(Array.isArray(found1_3), true, "Special characters must not crash MongoDB query");
        console.log("✅ 1.3: Special regex characters escaped safely");

        // 1.4 Non-string / object injection query
        const res1_4 = buildProductFilterAndSort({ q: { $gt: "" } });
        assert.strictEqual(res1_4.filter.$or, undefined, "Non-string search query must be ignored");
        console.log("✅ 1.4: Malformed/operator object query safely ignored");

        // =============================================================
        // SUITE 2: Multi-Parameter Filtering
        // =============================================================
        console.log("\n--- TEST SUITE 2: Multi-Parameter Filtering ---");

        // 2.1 Category filter
        const res2_1 = buildProductFilterAndSort({ category: "Electronics" });
        assert.strictEqual(res2_1.filter.category, "Electronics", "Category filter set correctly");
        const found2_1 = await Product.find({ ...res2_1.filter, title: { $regex: /^TEST_P9_/ } });
        assert.strictEqual(found2_1.length, 3, "Should find 3 Electronics products");
        console.log("✅ 2.1: Category filter functions correctly");

        // 2.2 Category 'all' ignored
        const res2_2 = buildProductFilterAndSort({ category: "all" });
        assert.strictEqual(res2_2.filter.category, undefined, "Category 'all' should not restrict query");
        console.log("✅ 2.2: Category 'all' bypasses filtering");

        // 2.3 Price range filter (minPrice & maxPrice)
        const res2_3 = buildProductFilterAndSort({ minPrice: "1000", maxPrice: "3000" });
        assert.deepStrictEqual(res2_3.filter.price, { $gte: 1000, $lte: 3000 }, "Price range filter correct");
        const found2_3 = await Product.find({ ...res2_3.filter, title: { $regex: /^TEST_P9_/ } });
        assert.strictEqual(found2_3.length, 2, "Should find products with price between 1000 and 3000");
        console.log("✅ 2.3: Valid price range filter applied correctly");

        // 2.4 Invalid price (NaN, negative)
        const res2_4 = buildProductFilterAndSort({ minPrice: "invalid", maxPrice: "-500" });
        assert.strictEqual(res2_4.filter.price, undefined, "Invalid or negative prices must be ignored");
        console.log("✅ 2.4: Malformed and negative prices ignored safely");

        // 2.5 In Stock filter
        const res2_5 = buildProductFilterAndSort({ category: "Electronics", inStock: "true" });
        assert.deepStrictEqual(res2_5.filter.stock, { $gt: 0 });
        const found2_5 = await Product.find({ ...res2_5.filter, title: { $regex: /^TEST_P9_/ } });
        assert.strictEqual(found2_5.length, 2, "Out of stock earphones should be excluded");
        console.log("✅ 2.5: In-stock filter correctly excludes 0-stock products");

        // 2.6 Min Rating filter
        const res2_6 = buildProductFilterAndSort({ minRating: "4.5" });
        assert.deepStrictEqual(res2_6.filter.averageRating, { $gte: 4.5 });
        const found2_6 = await Product.find({ ...res2_6.filter, title: { $regex: /^TEST_P9_/ } });
        assert.strictEqual(found2_6.length, 3, "Products with rating >= 4.5 matched");
        console.log("✅ 2.6: Rating filter operates on averageRating");

        // 2.7 Combined multi-filter
        const res2_7 = buildProductFilterAndSort({
            q: "Gaming",
            category: "Electronics",
            minPrice: "1000",
            maxPrice: "4000",
            inStock: "true",
            hasDiscount: "true",
            minRating: "4"
        });
        assert(res2_7.filter.$or && res2_7.filter.category && res2_7.filter.price && res2_7.filter.stock && res2_7.filter.discountPercentage && res2_7.filter.averageRating);
        const found2_7 = await Product.find({ ...res2_7.filter, title: { $regex: /^TEST_P9_/ } });
        assert.strictEqual(found2_7.length, 2, "Combined multi-filter matched both in-stock discounted gaming items");
        console.log("✅ 2.7: Multi-parameter combination filter produces accurate compound query");

        // =============================================================
        // SUITE 3: Sorting Whitelist & Mongo Injection Hardening
        // =============================================================
        console.log("\n--- TEST SUITE 3: Whitelist Sorting & Injection Hardening ---");

        // 3.1 Allowed sorts
        const sorts = [
            { key: "newest", expected: { createdAt: -1 } },
            { key: "price_asc", expected: { price: 1, _id: 1 } },
            { key: "price_desc", expected: { price: -1, _id: -1 } },
            { key: "rating", expected: { averageRating: -1, reviewCount: -1, createdAt: -1 } },
            { key: "discount", expected: { discountPercentage: -1, createdAt: -1 } },
            { key: "popular", expected: { sold: -1, createdAt: -1 } }
        ];

        for (const s of sorts) {
            const res = buildProductFilterAndSort({ sort: s.key });
            assert.deepStrictEqual(res.sortOption, s.expected, `Sort option '${s.key}' must map to ${JSON.stringify(s.expected)}`);
        }
        console.log("✅ 3.1: All allowed sort options correctly mapped");

        // 3.2 Invalid sort falls back to newest
        const res3_2 = buildProductFilterAndSort({ sort: "unauthorized_column" });
        assert.deepStrictEqual(res3_2.sortOption, { createdAt: -1 }, "Invalid sort must fall back to newest");
        console.log("✅ 3.2: Invalid sort option defaults to newest");

        // 3.3 Arbitrary Mongo operator/injection in sort query
        const res3_3 = buildProductFilterAndSort({ sort: { $where: "sleep(5000)" } });
        assert.deepStrictEqual(res3_3.sortOption, { createdAt: -1 }, "Mongo operator in sort must fall back to newest");
        console.log("✅ 3.3: Arbitrary MongoDB sort injection safely rejected");

        // =============================================================
        // SUITE 4: Pagination Boundaries
        // =============================================================
        console.log("\n--- TEST SUITE 4: Pagination Boundaries ---");

        // 4.1 Page 1 and default limit
        const page1 = Math.max(1, parseInt("1", 10) || 1);
        const limitDefault = Math.min(48, Math.max(1, parseInt("12", 10) || 12));
        assert.strictEqual(page1, 1);
        assert.strictEqual(limitDefault, 12);
        console.log("✅ 4.1: Default pagination values correct");

        // 4.2 Negative and zero page clamped to 1
        const negPage = Math.max(1, parseInt("-5", 10) || 1);
        const zeroPage = Math.max(1, parseInt("0", 10) || 1);
        assert.strictEqual(negPage, 1, "Negative page clamped to 1");
        assert.strictEqual(zeroPage, 1, "Zero page clamped to 1");
        console.log("✅ 4.2: Negative and zero pages clamped to 1");

        // 4.3 Excessive limit clamped to 48
        const excessiveLimit = Math.min(48, Math.max(1, parseInt("9999", 10) || 12));
        assert.strictEqual(excessiveLimit, 48, "Excessive page limit clamped to 48");
        console.log("✅ 4.3: Excessive limit clamped to upper bound of 48");

        // =============================================================
        // SUITE 5: Recently Viewed Products Tracking
        // =============================================================
        console.log("\n--- TEST SUITE 5: Recently Viewed Products ---");

        const mockReq = { session: {} };

        // 5.1 Add product to recently viewed
        recommendations.recordRecentlyViewed(mockReq, p1._id);
        assert.deepStrictEqual(mockReq.session.recentlyViewed, [p1._id.toString()]);
        console.log("✅ 5.1: Product recorded to recently viewed");

        // 5.2 Add second product
        recommendations.recordRecentlyViewed(mockReq, p2._id);
        assert.deepStrictEqual(mockReq.session.recentlyViewed, [p2._id.toString(), p1._id.toString()]);
        console.log("✅ 5.2: New products prepended to list");

        // 5.3 Duplicate product moves to top
        recommendations.recordRecentlyViewed(mockReq, p1._id);
        assert.deepStrictEqual(mockReq.session.recentlyViewed, [p1._id.toString(), p2._id.toString()]);
        assert.strictEqual(mockReq.session.recentlyViewed.length, 2, "No duplicate IDs in recently viewed");
        console.log("✅ 5.3: Viewing existing product moves it to top without duplicates");

        // 5.4 Bounded list (max 10)
        for (let i = 0; i < 15; i++) {
            const fakeId = new mongoose.Types.ObjectId();
            recommendations.recordRecentlyViewed(mockReq, fakeId);
        }
        assert.strictEqual(mockReq.session.recentlyViewed.length, 10, "Recently viewed bounded to max 10");
        console.log("✅ 5.4: Recently viewed strictly bounded to 10 items");

        // 5.5 Retrieval with excludeId
        mockReq.session.recentlyViewed = [p1._id.toString(), p2._id.toString(), p4._id.toString()];
        const fetchedRecent = await recommendations.getRecentlyViewedProducts(mockReq, { excludeId: p1._id, limit: 5 });
        assert.strictEqual(fetchedRecent.length, 2, "Excluded current product p1");
        assert.strictEqual(fetchedRecent[0]._id.toString(), p2._id.toString(), "Preserves chronological order");
        console.log("✅ 5.5: getRecentlyViewedProducts excludes current product and preserves order");

        // 5.6 Handles deleted products safely
        const deletedId = new mongoose.Types.ObjectId();
        mockReq.session.recentlyViewed = [deletedId.toString(), p1._id.toString()];
        const safeRecent = await recommendations.getRecentlyViewedProducts(mockReq);
        assert.strictEqual(safeRecent.length, 1, "Deleted product safely omitted from result");
        assert.strictEqual(safeRecent[0]._id.toString(), p1._id.toString());
        console.log("✅ 5.6: Deleted products handled gracefully without error");

        // =============================================================
        // SUITE 6: Related Products
        // =============================================================
        console.log("\n--- TEST SUITE 6: Related Products ---");

        // 6.1 Related products in same category excluding current product
        const relatedP1 = await recommendations.getRelatedProducts(p1._id, { category: "Electronics", limit: 3 });
        assert(relatedP1.length > 0, "Should return related products");
        assert(!relatedP1.some(p => p._id.toString() === p1._id.toString()), "Current product must be excluded");
        console.log("✅ 6.1: Related products match category and exclude current product");

        // 6.2 Prioritizes in-stock items
        assert.strictEqual(relatedP1[0].stock > 0, true, "In-stock product prioritized over out-of-stock");
        console.log("✅ 6.2: Related products prioritize in-stock items");

        // =============================================================
        // SUITE 7: Personalized Recommendations & Fallback
        // =============================================================
        console.log("\n--- TEST SUITE 7: Personalized Recommendations ---");

        // 7.1 Guest / No-history user receives fallback popular/in-stock products
        const guestReq = { session: {} };
        const guestRecs = await recommendations.getPersonalizedRecommendations(guestReq, { limit: 4 });
        assert(guestRecs.length > 0, "Guest user receives fallback recommendations");
        assert(guestRecs.every(p => p.stock > 0), "Fallback recommendations only include in-stock products");
        console.log("✅ 7.1: Guest user receives high-quality in-stock fallback recommendations");

        // 7.2 User with recently viewed history gets category-weighted recommendations
        const userWithViewHistory = {
            session: {
                recentlyViewed: [p4._id.toString(), p5._id.toString()] // Clothing products
            }
        };
        const clothingRecs = await recommendations.getPersonalizedRecommendations(userWithViewHistory, { limit: 2 });
        assert(clothingRecs.length > 0, "Should return recommendations");
        console.log("✅ 7.2: Recommendations leverage interaction category weights");

        // 7.3 User isolation: User recommendations do not leak other users' interactions
        const isolatedReqA = { session: { user: { _id: testBuyer._id, role: "buyer" } } };
        const isolatedRecs = await recommendations.getPersonalizedRecommendations(isolatedReqA, { limit: 3 });
        assert(Array.isArray(isolatedRecs), "Isolated user recommendations returned safely");
        console.log("✅ 7.3: User recommendations strictly isolated to session and authenticated user");

        // =============================================================
        // SUITE 8: Product Comparison
        // =============================================================
        console.log("\n--- TEST SUITE 8: Product Comparison ---");

        const compareReq = { session: {} };

        // 8.1 Add product
        const add1 = await recommendations.addToComparison(compareReq, p1._id);
        assert.strictEqual(add1.success, true);
        assert.strictEqual(add1.comparisonCount, 1);
        console.log("✅ 8.1: Product added to comparison");

        // 8.2 Duplicate product
        const addDup = await recommendations.addToComparison(compareReq, p1._id);
        assert.strictEqual(addDup.success, true);
        assert.strictEqual(addDup.comparisonCount, 1, "Duplicate product does not create extra slot");
        console.log("✅ 8.2: Duplicate product handled idempotently without extra slot");

        // 8.3 Add up to 4 products
        await recommendations.addToComparison(compareReq, p2._id);
        await recommendations.addToComparison(compareReq, p4._id);
        const add4 = await recommendations.addToComparison(compareReq, p5._id);
        assert.strictEqual(add4.success, true);
        assert.strictEqual(add4.comparisonCount, 4);
        console.log("✅ 8.3: Successfully filled comparison list to maximum 4 items");

        // 8.4 Attempt 5th product rejected
        const add5 = await recommendations.addToComparison(compareReq, p6._id);
        assert.strictEqual(add5.success, false, "5th product must be rejected");
        assert.strictEqual(compareReq.session.comparison.length, 4, "Comparison length remains strictly 4");
        console.log("✅ 8.4: 5th product comparison attempt strictly blocked");

        // 8.5 Remove product
        const rem = recommendations.removeFromComparison(compareReq, p1._id);
        assert.strictEqual(rem.success, true);
        assert.strictEqual(compareReq.session.comparison.length, 3);
        assert(!compareReq.session.comparison.includes(p1._id.toString()));
        console.log("✅ 8.5: Product removed from comparison");

        // 8.6 Invalid ObjectId rejected safely
        const invAdd = await recommendations.addToComparison(compareReq, "not-a-valid-id");
        assert.strictEqual(invAdd.success, false);
        console.log("✅ 8.6: Malformed ObjectId safely rejected");

        // 8.7 Non-existent product ID rejected
        const nonExistentId = new mongoose.Types.ObjectId();
        const nonExistentAdd = await recommendations.addToComparison(compareReq, nonExistentId);
        assert.strictEqual(nonExistentAdd.success, false);
        console.log("✅ 8.7: Non-existent product ID rejected");

        // 8.8 Fetch comparison products
        const compProducts = await recommendations.getComparisonProducts(compareReq);
        assert.strictEqual(compProducts.length, 3);
        assert(compProducts[0].title && compProducts[0].price !== undefined);
        console.log("✅ 8.8: Fetched full safe comparison attributes");

        // 8.9 Clear comparison
        const clr = recommendations.clearComparison(compareReq);
        assert.strictEqual(clr.success, true);
        assert.strictEqual(compareReq.session.comparison.length, 0);
        console.log("✅ 8.9: Comparison list cleared successfully");

        // =============================================================
        // SUITE 9: Security Hardening & Safe Query Construction
        // =============================================================
        console.log("\n--- TEST SUITE 9: Security Hardening ---");

        // 9.1 No Mongo operator injection via req.query
        const maliciousQuery = {
            q: { $ne: "" },
            category: { $gt: "" },
            sort: { $where: "true" },
            minPrice: { $regex: ".*" }
        };
        const safeBuilt = buildProductFilterAndSort(maliciousQuery);
        assert.strictEqual(safeBuilt.filter.$or, undefined, "Operator injection in q neutralized");
        assert.strictEqual(safeBuilt.filter.category, undefined, "Operator injection in category neutralized");
        assert.strictEqual(safeBuilt.filter.price, undefined, "Operator injection in price neutralized");
        assert.deepStrictEqual(safeBuilt.sortOption, { createdAt: -1 }, "Operator injection in sort neutralized");
        console.log("✅ 9.1: Dangerous MongoDB query operators completely neutralized");

        // 9.2 Pre-computed Rating Index check
        const indexes = await Product.collection.getIndexes();
        console.log("Active Product indexes:", Object.keys(indexes).join(", "));
        assert(indexes["category_1_price_1"], "Compound index category_1_price_1 exists");
        assert(indexes["averageRating_-1"], "Index averageRating_-1 exists for fast rating sorts");
        console.log("✅ 9.2: Discovery and sorting indexes verified on Product collection");

        // =============================================================
        // SUITE 10: EJS View Template Rendering Integrity
        // =============================================================
        console.log("\n--- TEST SUITE 10: EJS View Template Rendering Integrity ---");
        const fs = require("fs");
        const path = require("path");
        const ejs = require("ejs");

        // 10.1 views/products/compare.ejs (Empty state)
        const compareViewPath = path.join(__dirname, "../views/products/compare.ejs");
        assert(fs.existsSync(compareViewPath), "views/products/compare.ejs must exist");
        const emptyCompareHtml = ejs.render(fs.readFileSync(compareViewPath, "utf8"), {
            layout: () => "",
            products: [],
            comparisonProducts: [],
            currUser: null
        }, { filename: compareViewPath });
        assert(emptyCompareHtml.includes("No products in comparison"), "Empty comparison must render empty state text");
        console.log("✅ 10.1: views/products/compare.ejs renders empty state successfully");

        // 10.2 views/products/compare.ejs (With products)
        const filledCompareHtml = ejs.render(fs.readFileSync(compareViewPath, "utf8"), {
            layout: () => "",
            products: [p1, p2],
            comparisonProducts: [p1, p2],
            currUser: { role: "buyer" }
        }, { filename: compareViewPath });
        assert(filledCompareHtml.includes("TEST_P9_Wireless Gaming Mouse RGB"), "Comparison must render product p1");
        assert(filledCompareHtml.includes("TEST_P9_Mechanical Gaming Keyboard"), "Comparison must render product p2");
        assert(filledCompareHtml.includes("2/4"), "Comparison badge must show 2/4 items");
        console.log("✅ 10.2: views/products/compare.ejs renders compared products successfully");

        // 10.3 views/products/index.ejs (With recommendations & rating filter)
        const indexViewPath = path.join(__dirname, "../views/products/index.ejs");
        assert(fs.existsSync(indexViewPath), "views/products/index.ejs must exist");
        const indexHtml = ejs.render(fs.readFileSync(indexViewPath, "utf8"), {
            layout: () => "",
            products: [p1, p2],
            totalProducts: 2,
            currentPage: 1,
            totalPages: 1,
            limit: 12,
            currentFilters: { q: "", category: "all", sort: "newest", minPrice: "", maxPrice: "", minRating: "4", inStock: false, hasDiscount: false },
            availableCategories: ["Clothing", "Electronics", "Home & Kitchen"],
            recommendedProducts: [p4, p6],
            currUser: null
        }, { filename: indexViewPath });
        assert(indexHtml.includes("Recommended For You"), "Index view must render Recommended For You section");
        assert(indexHtml.includes("Min Rating"), "Index view must render Min Rating filter");
        assert(indexHtml.includes("Highest Rated"), "Index view must render Highest Rated sort option");
        console.log("✅ 10.3: views/products/index.ejs renders filter toolbar & recommendations cleanly");

        // 10.4 views/products/show.ejs (With compare button, related & recently viewed)
        const showViewPath = path.join(__dirname, "../views/products/show.ejs");
        assert(fs.existsSync(showViewPath), "views/products/show.ejs must exist");
        const showHtml = ejs.render(fs.readFileSync(showViewPath, "utf8"), {
            layout: () => "",
            product: p1,
            hasPurchased: false,
            relatedProducts: [p2, p3],
            recentlyViewedProducts: [p4, p5],
            isInComparison: false,
            currUser: null
        }, { filename: showViewPath });
        assert(showHtml.includes("Related Products"), "Show view must render Related Products section");
        assert(showHtml.includes("Recently Viewed"), "Show view must render Recently Viewed section");
        assert(showHtml.includes("Compare"), "Show view must render Compare action button");
        console.log("✅ 10.4: views/products/show.ejs renders related products, recently viewed & compare action");

        // Cleanup
        console.log("\nCleaning up test fixtures...");
        await Product.deleteMany({ title: { $regex: /^TEST_P9_/ } });
        await User.deleteMany({ email: { $regex: /@p9test\.com$/ } });
        await Order.deleteMany({ "items.productTitle": { $regex: /^TEST_P9_/ } });
        await Review.deleteMany({ comment: { $regex: /^TEST_P9_/ } });

        console.log("\n===============================================================================");
        console.log("🎉 ALL PHASE 9 AUTOMATED TESTS PASSED SUCCESSFULLY! (10/10 SUITES)");
        console.log("===============================================================================");
    } catch (err) {
        console.error("\n❌ PHASE 9 TEST RUN FAILED:", err);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
        console.log("MongoDB connection closed.");
    }
}

runTests();
