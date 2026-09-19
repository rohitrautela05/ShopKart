/**
 * scratch/test_ux_polish.js
 * Comprehensive automated test suite for Phase 12: UX Polish, Responsiveness & Accessibility.
 */

process.env.MONGODB_ATLAS_URI = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/shopkart_test_ux_polish";

const mongoose = require("mongoose");
const http = require("http");
const { User, Buyer, Seller, Admin } = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");

let app;
let server;
let baseUrl;

class TestClient {
    constructor(baseUrl) {
        this.baseUrl = baseUrl;
        this.cookies = {};
    }

    _extractCookies(res) {
        const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
        for (const str of raw) {
            const pair = str.split(";")[0];
            const [k, v] = pair.split("=");
            if (k && v) this.cookies[k.trim()] = v.trim();
        }
    }

    _getCookieHeader() {
        return Object.entries(this.cookies)
            .map(([k, v]) => `${k}=${v}`)
            .join("; ");
    }

    async get(path, headers = {}) {
        const fullUrl = `${this.baseUrl}${path}`;
        const reqHeaders = {
            ...headers,
            Cookie: this._getCookieHeader()
        };
        const res = await fetch(fullUrl, { method: "GET", headers: reqHeaders, redirect: "manual" });
        this._extractCookies(res);
        const text = await res.text();
        return { status: res.status, headers: res.headers, text };
    }

    async post(path, body = {}, headers = {}) {
        const fullUrl = `${this.baseUrl}${path}`;
        const isUrlEncoded = !headers["Content-Type"] || headers["Content-Type"] === "application/x-www-form-urlencoded";
        const reqHeaders = {
            ...headers,
            Cookie: this._getCookieHeader()
        };
        let bodyData;
        if (isUrlEncoded) {
            reqHeaders["Content-Type"] = "application/x-www-form-urlencoded";
            bodyData = new URLSearchParams(body).toString();
        } else {
            bodyData = JSON.stringify(body);
        }

        const res = await fetch(fullUrl, {
            method: "POST",
            headers: reqHeaders,
            body: bodyData,
            redirect: "manual"
        });
        this._extractCookies(res);
        const text = await res.text();
        return { status: res.status, headers: res.headers, text };
    }

    extractCsrfToken(html) {
        const meta = html.match(/name="csrf-token"\s+content="([^"]+)"/);
        if (meta) return meta[1];
        const inp = html.match(/name="_csrf"\s+value="([^"]+)"/);
        return inp ? inp[1] : "";
    }
}

async function run() {
    console.log("=== PHASE 12: FINAL UX, RESPONSIVENESS & ACCESSIBILITY POLISH TESTS ===\n");
    let passed = 0;
    let failed = 0;

    function assert(cond, msg) {
        if (cond) {
            console.log(`  [PASS] ${msg}`);
            passed++;
        } else {
            console.error(`  [FAIL] ${msg}`);
            failed++;
        }
    }

    try {
        // Connect to test database and require app
        app = require("../app");
        await mongoose.connection.asPromise();

        // Clean up any previous test fixtures
        await Product.deleteMany({ title: /^UX_POLISH_/ });
        await User.deleteMany({ email: /@uxpolish\.com$/ });
        await Order.deleteMany({ "deliveryAddress.name": "Alice UX" });

        // Start HTTP server on ephemeral port
        server = http.createServer(app);
        await new Promise(resolve => server.listen(0, resolve));
        const port = server.address().port;
        baseUrl = `http://127.0.0.1:${port}`;

        // Create Seed Users
        const buyer = await Buyer.create({ username: "ux_buyer_p12", email: "ux_buyer@uxpolish.com", password: "Password123!", role: "buyer", name: "Alice UX" });
        const seller = await Seller.create({ username: "ux_seller_p12", email: "ux_seller@uxpolish.com", password: "Password123!", role: "seller", name: "Bob UX" });
        const admin = await Admin.create({ username: "ux_admin_p12", email: "ux_admin@uxpolish.com", password: "Password123!", role: "admin", name: "Carol UX" });

        // Create Sample Product
        const product = await Product.create({
            title: "UX_POLISH_Ergonomic_Chair",
            description: "High quality test chair.",
            price: 7999,
            category: "Furniture",
            stock: 20,
            owner: seller._id,
            discountPercentage: 15,
            discountPrice: 6799
        });

        // Initialize Clients & Authenticate
        const guestClient = new TestClient(baseUrl);
        const buyerClient = new TestClient(baseUrl);
        const sellerClient = new TestClient(baseUrl);
        const adminClient = new TestClient(baseUrl);

        async function loginUser(client, username, password) {
            const loginPage = await client.get("/api/auth/login");
            const csrf = client.extractCsrfToken(loginPage.text);
            const res = await client.post("/api/auth/login", {
                "user[username]": username,
                "user[password]": password,
                "_csrf": csrf
            }, {
                "x-csrf-token": csrf
            });
            await new Promise(r => setTimeout(r, 600));
            return res;
        }

        await loginUser(buyerClient, "ux_buyer_p12", "Password123!");
        await loginUser(sellerClient, "ux_seller_p12", "Password123!");
        await loginUser(adminClient, "ux_admin_p12", "Password123!");

        // TEST 1: Navigation Link Integrity
        console.log("--- Test 1: Navigation Link Integrity ---");
        const adminDash = await adminClient.get("/api/admin/dashboard");
        assert(adminDash.status === 200, "Admin dashboard renders with HTTP 200");
        assert(!adminDash.text.includes('href="/admin/coupons"'), "Admin dashboard does NOT link to dead route /admin/coupons");
        assert(adminDash.text.includes('href="/api/admin/coupons"'), "Admin dashboard links correctly to /api/admin/coupons");

        const sellerOrders = await sellerClient.get("/api/seller/customers");
        assert(sellerOrders.status === 200, "Seller orders page renders with HTTP 200");
        assert(sellerOrders.text.includes('href="/api/seller/dashboard"'), "Seller orders back button points to /api/seller/dashboard");
        assert(sellerOrders.text.includes("No orders found"), "Seller empty orders displays 'No orders found'");

        const sellerDiscount = await sellerClient.get("/api/seller/discount");
        assert(sellerDiscount.status === 200, "Seller discounts page renders with HTTP 200");
        assert(sellerDiscount.text.includes('href="/api/seller/dashboard"'), "Seller discounts back button points to /api/seller/dashboard");
        assert(!sellerDiscount.text.includes("placehold.co"), "Seller discounts does NOT use external placehold.co images");
        assert(sellerDiscount.text.includes('aria-label="Discount percentage"'), "Seller discounts cut input has aria-label");
        assert(sellerDiscount.text.includes('aria-label="Target discounted price"'), "Seller discounts target price input has aria-label");

        // TEST 2: Registration Form Accessibility & Double Submit
        console.log("\n--- Test 2: Registration Form Accessibility & Semantics ---");
        const regPage = await guestClient.get("/api/auth/register");
        assert(regPage.status === 200, "Register page renders with HTTP 200");
        assert(regPage.text.includes('for="userRole"'), "Register page has label for='userRole'");
        assert(regPage.text.includes('id="userRole"'), "Register page has select id='userRole'");
        assert(regPage.text.includes('aria-label="Account Role"'), "Register page role select has aria-label");
        assert(!regPage.text.includes('for="countries"'), "Register page has removed leftover label for='countries'");
        assert(regPage.text.includes("Creating account..."), "Register form includes double-submit guard text");
        assert(regPage.text.includes("Create Account</button>"), "Register button is clearly labeled 'Create Account'");

        // TEST 3: Login Form Double Submit Guard
        console.log("\n--- Test 3: Login Form Double-Submit Guard ---");
        const loginPage = await guestClient.get("/api/auth/login");
        assert(loginPage.status === 200, "Login page renders with HTTP 200");
        assert(loginPage.text.includes("Signing in..."), "Login form includes double-submit guard text");

        // TEST 4: Navbar Accessibility Controls
        console.log("\n--- Test 4: Navbar Accessibility Controls ---");
        const publicStore = await guestClient.get("/api/products");
        assert(publicStore.status === 200, "Public storefront renders with HTTP 200");
        assert(publicStore.text.includes('aria-label="Search products"'), "Navbar search has aria-label='Search products'");
        assert(publicStore.text.includes('aria-label="Toggle navigation menu"'), "Navbar hamburger button has aria-label");
        assert(publicStore.text.includes('aria-expanded="false"'), "Navbar buttons initialize aria-expanded='false'");
        assert(publicStore.text.includes('aria-controls="mobile-menu"'), "Navbar hamburger has aria-controls='mobile-menu'");
        assert(publicStore.text.includes('aria-haspopup="true"'), "Navbar account dropdown has aria-haspopup='true'");

        // TEST 5: Product Catalog Filter Accessibility
        console.log("\n--- Test 5: Product Catalog Filter Accessibility ---");
        assert(publicStore.text.includes('aria-label="Search catalog products"'), "Catalog search input has aria-label");
        assert(publicStore.text.includes('aria-label="Filter products by category"'), "Catalog category filter has aria-label");
        assert(publicStore.text.includes('aria-label="Filter products by minimum rating"'), "Catalog rating filter has aria-label");
        assert(publicStore.text.includes('aria-label="Sort catalog products"'), "Catalog sort select has aria-label");
        assert(publicStore.text.includes('aria-label="Minimum price in Rupees"'), "Catalog min price input has aria-label");
        assert(publicStore.text.includes('aria-label="Maximum price in Rupees"'), "Catalog max price input has aria-label");

        // TEST 6: Product Details Actions & Accessibility
        console.log("\n--- Test 6: Product Detail Actions & Accessibility ---");
        const prodShow = await buyerClient.get(`/api/products/${product._id}`);
        assert(prodShow.status === 200, "Product show page renders with HTTP 200");
        assert(prodShow.text.includes('aria-label="Decrease quantity"'), "Product detail minus button has aria-label");
        assert(prodShow.text.includes('aria-label="Increase quantity"'), "Product detail plus button has aria-label");
        assert(prodShow.text.includes("Adding..."), "Product detail Add to Cart has double-submission feedback");
        assert(prodShow.text.includes("Processing..."), "Product detail Buy Now has double-submission feedback");

        // TEST 7: Comparison Accessibility & Empty States
        console.log("\n--- Test 7: Product Comparison Accessibility & Empty States ---");
        const emptyCompare = await buyerClient.get("/api/products/compare");
        assert(emptyCompare.status === 200, "Empty compare page renders with HTTP 200");
        assert(emptyCompare.text.includes("No products in comparison"), "Empty compare page displays 'No products in comparison'");
        assert(emptyCompare.text.includes("Explore Products"), "Empty compare page provides 'Explore Products' link");

        // Add to compare and check remove aria-label
        const compCsrf = buyerClient.extractCsrfToken(emptyCompare.text);
        await buyerClient.post(`/api/products/compare/${product._id}`, { _csrf: compCsrf }, { "x-csrf-token": compCsrf });
        const compareWithProd = await buyerClient.get("/api/products/compare");
        assert(compareWithProd.status === 200, "Compare page with item renders with HTTP 200");
        assert(compareWithProd.text.includes('aria-label="Remove UX_POLISH_Ergonomic_Chair from comparison"'), "Comparison item remove button includes descriptive aria-label");

        // TEST 8: Empty Cart & Orders States
        console.log("\n--- Test 8: Empty Cart & Orders States ---");
        const emptyCart = await buyerClient.get("/api/cart");
        assert(emptyCart.status === 200, "Cart page renders with HTTP 200");
        assert(emptyCart.text.includes("Your cart is empty"), "Empty cart shows 'Your cart is empty'");
        assert(emptyCart.text.includes("Start Shopping"), "Empty cart provides 'Start Shopping' link");

        const emptyOrders = await buyerClient.get("/api/user/orders");
        assert(emptyOrders.status === 200, "Orders page renders with HTTP 200");
        assert(emptyOrders.text.includes("No Orders Yet"), "Empty orders shows 'No Orders Yet'");
        assert(emptyOrders.text.includes("Start Shopping"), "Empty orders provides 'Start Shopping' link");

        // TEST 9: Orders Page With Data & Dynamic Live Search Feedback
        console.log("\n--- Test 9: Orders Accessibility & Live Search Empty Element ---");
        const testOrder = await Order.create({
            buyer: buyer._id,
            items: [{
                product: product._id,
                quantity: 1,
                price: 6799
            }],
            totalAmount: 6799,
            orderStatus: "Placed",
            paymentMethod: "Card",
            paymentStatus: "Paid",
            shippingAddress: {
                name: "Alice UX",
                address: "42 Tech Park",
                city: "Bengaluru",
                state: "Karnataka",
                zip_code: 560001,
                mobile_number: 9876543210
            }
        });

        // Associate order with buyer
        await Buyer.findByIdAndUpdate(buyer._id, { $push: { orders: testOrder._id } });

        const ordersWithData = await buyerClient.get("/api/user/orders");
        assert(ordersWithData.status === 200, "Orders page with orders renders with HTTP 200");
        assert(ordersWithData.text.includes('aria-label="Search orders by product or order ID"'), "Orders search input has aria-label");
        assert(ordersWithData.text.includes('aria-label="Sort orders by date"'), "Orders sort select has aria-label");
        assert(ordersWithData.text.includes('id="noOrderSearchResults"'), "Orders page contains dynamic #noOrderSearchResults container");
        assert(ordersWithData.text.includes('role="dialog"'), "Orders cancellation modal has role='dialog'");
        assert(ordersWithData.text.includes('aria-modal="true"'), "Orders cancellation modal has aria-modal='true'");
        assert(ordersWithData.text.includes("Cancelling..."), "Cancellation form includes double-submit guard");

        // Verify seller status select now that seller has an order
        const sellerOrdersWithData = await sellerClient.get("/api/seller/customers");
        assert(sellerOrdersWithData.status === 200, "Seller orders with populated order renders HTTP 200");
        assert(sellerOrdersWithData.text.includes('aria-label="Update order status"'), "Seller orders status select includes aria-label");

        // TEST 10: Admin Header & Sidebar Accessibility
        console.log("\n--- Test 10: Admin Header & Sidebar Accessibility ---");
        assert(adminDash.text.includes('aria-label="Open sidebar menu"'), "Admin header has aria-label='Open sidebar menu'");
        assert(adminDash.text.includes('aria-label="Close sidebar menu"'), "Admin sidebar has aria-label='Close sidebar menu'");

        // TEST 11: Error Page Safety (No Stack Traces / Sensible Fallbacks)
        console.log("\n--- Test 11: Error Page Safety & Sensible Defaults ---");
        const notFound = await guestClient.get("/api/non-existent-ux-route-404");
        assert(notFound.status === 404, "Non-existent route yields 404 status code");
        assert(!notFound.text.includes("node_modules"), "Error page does NOT leak node_modules directory paths");
        assert(!notFound.text.includes("Error: Page Not Found at"), "Error page does NOT expose raw server call stack");
        assert(notFound.text.includes("Return Home"), "Error page provides recovery action 'Return Home'");

        // TEST 12: Security & RBAC Preservation
        console.log("\n--- Test 12: Security & RBAC Enforcement ---");
        const buyerSellerBlock = await buyerClient.get("/api/seller/dashboard");
        assert([302, 403].includes(buyerSellerBlock.status), "Buyer is strictly forbidden from accessing seller dashboard");

        const buyerAdminBlock = await buyerClient.get("/api/admin/dashboard");
        assert([302, 403].includes(buyerAdminBlock.status), "Buyer is strictly forbidden from accessing admin dashboard");

        const unauthOrdersBlock = await guestClient.get("/api/user/orders");
        assert(unauthOrdersBlock.status === 302, "Guest is redirected when trying to view protected orders");

        console.log(`\n========================================`);
        console.log(`TEST SUITE RESULTS: ${passed} PASSED, ${failed} FAILED`);
        console.log(`========================================\n`);

        if (failed > 0) {
            process.exit(1);
        }
    } catch (err) {
        console.error("Fatal error during UX test execution:", err);
        process.exit(1);
    } finally {
        if (server) server.close();
        await mongoose.connection.close();
        process.exit(failed > 0 ? 1 : 0);
    }
}

run();
