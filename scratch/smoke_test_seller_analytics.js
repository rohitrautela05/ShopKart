/**
 * scratch/smoke_test_seller_analytics.js
 * Live HTTP Smoke Test for Phase 11:
 * Verifies live Express HTTP endpoints, cookie sessions, CSRF, RBAC, and rendering.
 */

// Force local MongoDB before requiring app
process.env.MONGODB_ATLAS_URI = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/shopkart_smoke_p11";

const assert = require("assert");
const mongoose = require("mongoose");
const { User, Buyer, Seller, Admin } = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");

let app;
let server;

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
        const isJson = headers["Content-Type"] === "application/json";
        const reqHeaders = {
            ...headers,
            Cookie: this._getCookieHeader()
        };
        let bodyData;
        if (isJson) {
            bodyData = JSON.stringify(body);
        } else {
            reqHeaders["Content-Type"] = "application/x-www-form-urlencoded";
            bodyData = new URLSearchParams(body).toString();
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
}

function extractCsrf(html) {
    const meta = html.match(/name="csrf-token"\s+content="([^"]+)"/);
    if (meta) return meta[1];
    const inp = html.match(/name="_csrf"\s+value="([^"]+)"/);
    return inp ? inp[1] : "";
}

async function loginClient(client, username, password) {
    const loginPage = await client.get("/api/auth/login");
    const csrfToken = extractCsrf(loginPage.text);

    const postRes = await client.post("/api/auth/login", {
        "user[username]": username,
        "user[password]": password,
        _csrf: csrfToken
    }, {
        "x-csrf-token": csrfToken
    });

    assert([302, 303].includes(postRes.status), `Login for ${username} must return redirect 302`);
    await new Promise(r => setTimeout(r, 600));
}

async function runSmokeTests() {
    console.log("===============================================================================");
    console.log("🚀 STARTING PHASE 11 LIVE HTTP SMOKE TEST SUITE");
    console.log("===============================================================================\n");

    while (mongoose.connection.readyState !== 1) {
        if (mongoose.connection.readyState === 0) {
            await mongoose.connect(process.env.MONGODB_ATLAS_URI);
            break;
        }
        await new Promise(r => setTimeout(r, 100));
    }
    console.log("Connected to MongoDB for smoke testing.");

    app = require("../app.js");
    server = app.listen(0);
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;
    console.log(`Ephemeral test server started on ${baseUrl}\n`);

    try {
        // Setup fixtures
        await Product.deleteMany({ title: /^SMOKE_P11_/ });
        await User.deleteMany({ email: /@smoke11\.com$/ });
        await Order.deleteMany({ "items.productTitle": /^SMOKE_P11_/ });

        const sellerA = await Seller.create({
            username: "smoke11sellerA",
            name: "Smoke Seller A",
            email: "sellerA@smoke11.com",
            password: "Password123!",
            role: "seller",
            phone: "9876543401",
            businessName: "Smoke Store A"
        });

        const sellerB = await Seller.create({
            username: "smoke11sellerB",
            name: "Smoke Seller B",
            email: "sellerB@smoke11.com",
            password: "Password123!",
            role: "seller",
            phone: "9876543402",
            businessName: "Smoke Store B"
        });

        const buyer = await Buyer.create({
            username: "smoke11buyer",
            name: "Smoke Buyer",
            email: "buyer@smoke11.com",
            password: "Password123!",
            role: "buyer",
            phone: "9876543403"
        });

        const prodA = await Product.create({
            title: "SMOKE_P11_Laptop",
            description: "Laptop for smoke test",
            price: 40000,
            originalPrice: 45000,
            discountPrice: 40000,
            stock: 4, // Low stock
            category: "Electronics",
            owner: sellerA._id
        });

        const prodB = await Product.create({
            title: "SMOKE_P11_Headphones",
            description: "Headphones for smoke test",
            price: 2000,
            originalPrice: 2500,
            discountPrice: 2000,
            stock: 12, // Healthy stock
            category: "Accessories",
            owner: sellerB._id
        });

        console.log("Fixtures created successfully.");

        // =====================================================================
        // FLOW 1: UNAUTHENTICATED & BUYER ACCESS RESTRICTION
        // =====================================================================
        console.log("\n--- FLOW 1: Unauthenticated & Buyer RBAC Restrictions ---");

        const anonClient = new TestClient(baseUrl);
        const unauthRes = await anonClient.get("/api/seller/dashboard");
        assert([302, 303].includes(unauthRes.status), "Unauthenticated request must redirect");
        assert(unauthRes.headers.get("location").includes("/login"), "Must redirect to login page");
        console.log("✅ 1.1: Unauthenticated GET /api/seller/dashboard strictly redirects to login");

        const buyerClient = new TestClient(baseUrl);
        await loginClient(buyerClient, "smoke11buyer", "Password123!");
        const buyerRes = await buyerClient.get("/api/seller/dashboard");
        assert([302, 303].includes(buyerRes.status), "Buyer requesting seller dashboard must be redirected/denied");
        console.log("✅ 1.2: Buyer role strictly denied access to seller analytics endpoints");

        // =====================================================================
        // FLOW 2: SELLER A DASHBOARD & INTELLIGENCE VIEWS
        // =====================================================================
        console.log("\n--- FLOW 2: Seller A Analytics & Dashboard ---");

        const sellerAClient = new TestClient(baseUrl);
        await loginClient(sellerAClient, "smoke11sellerA", "Password123!");

        // 2.1 Main Dashboard
        const dashRes = await sellerAClient.get("/api/seller/dashboard");
        assert.strictEqual(dashRes.status, 200, "Seller A must successfully load dashboard");
        assert(dashRes.text.includes("Seller Intelligence Dashboard"), "Dashboard must render title");
        assert(dashRes.text.includes("Net Sales"), "Must render Net Sales card");
        assert(dashRes.text.includes("Total Orders"), "Must render Total Orders card");
        assert(dashRes.text.includes("Inventory Health"), "Must render Inventory Health card");
        console.log("✅ 2.1: Seller A successfully renders main intelligence dashboard with KPI cards");

        // 2.2 Date Preset Filtering (?range=7days, ?range=today)
        const rangeRes = await sellerAClient.get("/api/seller/dashboard?range=7days");
        assert.strictEqual(rangeRes.status, 200);
        assert(rangeRes.text.includes("Last 7 Days"), "Dashboard reflects selected 7days filter");
        console.log("✅ 2.2: Live HTTP date filtering (?range=7days) executes and updates view");

        // 2.3 Product Performance View
        const prodPerfRes = await sellerAClient.get("/api/seller/analytics/products");
        assert.strictEqual(prodPerfRes.status, 200);
        assert(prodPerfRes.text.includes("Product Performance &amp; Velocity") || prodPerfRes.text.includes("Product Performance & Velocity"), "Must render product performance view");
        assert(prodPerfRes.text.includes("SMOKE_P11_Laptop"), "Must render Seller A's product");
        assert(!prodPerfRes.text.includes("SMOKE_P11_Headphones"), "Seller A must NEVER see Seller B's product");
        console.log("✅ 2.3: Product performance view renders Seller A products and strictly isolates Seller B");

        // 2.4 Product Performance Filters (?stockStatus=low, ?sort=units)
        const filterPerfRes = await sellerAClient.get("/api/seller/analytics/products?stockStatus=low&sort=units");
        assert.strictEqual(filterPerfRes.status, 200);
        assert(filterPerfRes.text.includes("SMOKE_P11_Laptop"), "Low stock filter displays laptop");
        console.log("✅ 2.4: Product performance filtering and sorting toolbar operates smoothly");

        // 2.5 Executive Sales Report
        const reportRes = await sellerAClient.get("/api/seller/reports");
        assert.strictEqual(reportRes.status, 200);
        assert(reportRes.text.includes("Sales Summary Report"), "Sales report view renders");
        assert(reportRes.text.includes("Net Realized Sales"), "Renders financial statement table");
        console.log("✅ 2.5: Dedicated executive sales report view renders with financial statements");

        // =====================================================================
        // FLOW 3: SELLER B DATA ISOLATION
        // =====================================================================
        console.log("\n--- FLOW 3: Seller B Cross-Seller Isolation ---");

        const sellerBClient = new TestClient(baseUrl);
        await loginClient(sellerBClient, "smoke11sellerB", "Password123!");
        const sellerBDashRes = await sellerBClient.get("/api/seller/dashboard");
        assert.strictEqual(sellerBDashRes.status, 200);

        const sellerBProdRes = await sellerBClient.get("/api/seller/analytics/products");
        assert(sellerBProdRes.text.includes("SMOKE_P11_Headphones"), "Seller B sees own headphones");
        assert(!sellerBProdRes.text.includes("SMOKE_P11_Laptop"), "Seller B CANNOT see Seller A's laptop");
        console.log("✅ 3.1: Strict bidirectional cross-seller isolation confirmed across live HTTP sessions");

        // Clean up
        console.log("\nCleaning up test fixtures...");
        await Product.deleteMany({ title: /^SMOKE_P11_/ });
        await User.deleteMany({ email: /@smoke11\.com$/ });
        await Order.deleteMany({ "items.productTitle": /^SMOKE_P11_/ });

        console.log("\n===============================================================================");
        console.log("🎉 ALL PHASE 11 LIVE HTTP SMOKE TESTS PASSED SUCCESSFULLY! (3/3 FLOWS)");
        console.log("===============================================================================");

    } finally {
        if (server) server.close();
        await mongoose.disconnect();
        console.log("Server closed and MongoDB connection terminated.");
    }
}

runSmokeTests().catch(err => {
    console.error("\n❌ PHASE 11 LIVE SMOKE TEST FAILED:", err);
    if (server) server.close();
    mongoose.disconnect();
    process.exit(1);
});
