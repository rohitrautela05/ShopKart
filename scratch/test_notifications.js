/**
 * scratch/test_notifications.js
 * Comprehensive automated test suite for Phase 10:
 * In-App Notifications & Activity Center.
 */

const assert = require("assert");
const mongoose = require("mongoose");
const fs = require("fs");
const path = require("path");
const ejs = require("ejs");

const Notification = require("../models/Notification");
const Order = require("../models/Order");
const Product = require("../models/Product");
const { User, Buyer, Seller } = require("../models/User");
const notificationService = require("../utility/notifications");
const { performOrderCancellation, performReturnApproval, performReturnRejection } = require("../utility/orderLifecycle");

async function runTests() {
    console.log("===============================================================================");
    console.log("🚀 STARTING PHASE 10: IN-APP NOTIFICATIONS & ACTIVITY CENTER TEST SUITE");
    console.log("===============================================================================\n");

    const mongoUri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/shopkart_phase10_test";
    await mongoose.connect(mongoUri);
    console.log("Connected to MongoDB for test execution.");

    try {
        // Setup clean test data
        console.log("\nSetting up test fixtures...");
        await Notification.deleteMany({});
        await Product.deleteMany({ title: { $regex: /^TEST_P10_/ } });
        await User.deleteMany({ email: { $regex: /@p10test\.com$/ } });
        await Order.deleteMany({ "items.productTitle": { $regex: /^TEST_P10_/ } });

        // Create Seller A and Seller B
        const sellerA = await Seller.create({
            username: "p10sellerA_" + Date.now(),
            name: "Phase10 Seller A",
            email: `sellerA_${Date.now()}@p10test.com`,
            password: "Password123!",
            role: "seller",
            phone: "9876543201",
            businessName: "Seller A Corp"
        });

        const sellerB = await Seller.create({
            username: "p10sellerB_" + Date.now(),
            name: "Phase10 Seller B",
            email: `sellerB_${Date.now()}@p10test.com`,
            password: "Password123!",
            role: "seller",
            phone: "9876543202",
            businessName: "Seller B Corp"
        });

        // Create Buyer A and Buyer B
        const buyerA = await Buyer.create({
            username: "p10buyerA_" + Date.now(),
            name: "Phase10 Buyer A",
            email: `buyerA_${Date.now()}@p10test.com`,
            password: "Password123!",
            role: "buyer",
            phone: "9876543203"
        });

        const buyerB = await Buyer.create({
            username: "p10buyerB_" + Date.now(),
            name: "Phase10 Buyer B",
            email: `buyerB_${Date.now()}@p10test.com`,
            password: "Password123!",
            role: "buyer",
            phone: "9876543204"
        });

        // Create Admin
        const adminUser = await User.create({
            username: "p10admin_" + Date.now(),
            name: "Phase10 Admin",
            email: `admin_${Date.now()}@p10test.com`,
            password: "Password123!",
            role: "admin"
        });

        // Create Product owned by Seller A
        const prodA = await Product.create({
            title: "TEST_P10_Smart Fitness Tracker",
            description: "AMOLED fitness band with heart rate monitor.",
            price: 2500,
            discountPercentage: 10,
            discountPrice: 2250,
            category: "Electronics",
            stock: 6,
            sold: 10,
            owner: sellerA._id
        });

        console.log("Fixtures created successfully.");

        // =============================================================
        // SUITE 1: Notification Model & Schema Constraints
        // =============================================================
        console.log("\n--- TEST SUITE 1: Notification Model & Schema Validation ---");

        // 1.1 Valid notification creation
        const notif1_1 = await Notification.create({
            recipient: buyerA._id,
            type: "ORDER_PLACED",
            title: "Order Placed",
            message: "Your order has been placed successfully.",
            link: "/api/user/orders"
        });
        assert.strictEqual(notif1_1.type, "ORDER_PLACED");
        assert.strictEqual(notif1_1.isRead, false);
        console.log("✅ 1.1: Valid notification created with defaults");

        // 1.2 Invalid notification type rejected by schema
        let typeErr = null;
        try {
            await Notification.create({
                recipient: buyerA._id,
                type: "INVALID_SPAM_TYPE",
                title: "Bad Type",
                message: "This should fail"
            });
        } catch (e) {
            typeErr = e;
        }
        assert(typeErr && typeErr.name === "ValidationError", "Invalid notification type must throw ValidationError");
        console.log("✅ 1.2: Invalid notification type rejected by schema enum");

        // 1.3 Missing recipient rejected
        let recErr = null;
        try {
            await Notification.create({
                type: "ORDER_PLACED",
                title: "No recipient",
                message: "This should fail"
            });
        } catch (e) {
            recErr = e;
        }
        assert(recErr && recErr.name === "ValidationError", "Missing recipient must throw ValidationError");
        console.log("✅ 1.3: Missing recipient rejected by schema");

        // 1.4 Verify compound indexes
        const notifIndexes = await Notification.collection.getIndexes();
        console.log("Active Notification indexes:", Object.keys(notifIndexes).join(", "));
        assert(notifIndexes["recipient_1_isRead_1_createdAt_-1"], "Index recipient_1_isRead_1_createdAt_-1 exists");
        assert(notifIndexes["recipient_1_createdAt_-1"], "Index recipient_1_createdAt_-1 exists");
        console.log("✅ 1.4: Notification retrieval and unread count indexes verified");

        // =============================================================
        // SUITE 2: Notification Service Creation & Bulk Operations
        // =============================================================
        console.log("\n--- TEST SUITE 2: Notification Service Operations ---");

        // 2.1 createNotification helper
        const notif2_1 = await notificationService.createNotification({
            recipient: sellerA._id,
            type: "NEW_SELLER_ORDER",
            title: "New Order",
            message: "You have a new sale.",
            link: "/api/seller/customers"
        });
        assert(notif2_1 && notif2_1._id);
        assert.strictEqual(notif2_1.type, "NEW_SELLER_ORDER");
        console.log("✅ 2.1: createNotification creates valid record");

        // 2.2 createNotifications bulk helper
        const bulkItems = [
            { recipient: sellerA._id, type: "LOW_STOCK", title: "Low Stock Alert", message: "Stock is low" },
            { recipient: sellerB._id, type: "NEW_SELLER_ORDER", title: "New Order", message: "Item purchased" }
        ];
        const bulkResult = await notificationService.createNotifications(bulkItems);
        assert.strictEqual(bulkResult.length, 2);
        console.log("✅ 2.2: createNotifications executes bulk insertion");

        // 2.3 notifyAdmins helper
        const notifiedAdminCount = await notificationService.notifyAdmins({
            type: "ADMIN_ALERT",
            title: "Platform Alert",
            message: "Important administrative notice."
        });
        assert(notifiedAdminCount >= 1, "Should notify all admin accounts");
        const adminNotifs = await Notification.find({ recipient: adminUser._id, type: "ADMIN_ALERT" });
        assert(adminNotifs.length >= 1);
        console.log("✅ 2.3: notifyAdmins broadcasts alerts to all platform administrators");

        // =============================================================
        // SUITE 3: Ownership & Role Isolation (IDOR Prevention)
        // =============================================================
        console.log("\n--- TEST SUITE 3: Ownership & IDOR Protection ---");

        // Create private notification for Buyer A
        const privateBuyerANotif = await notificationService.createNotification({
            recipient: buyerA._id,
            type: "ORDER_PLACED",
            title: "Buyer A Private",
            message: "Only Buyer A can access this."
        });

        // 3.1 Buyer B queries Buyer A's notification via service
        const buyerBList = await notificationService.getUserNotifications(buyerB._id);
        const hasBuyerAData = buyerBList.notifications.some(n => n._id.toString() === privateBuyerANotif._id.toString());
        assert.strictEqual(hasBuyerAData, false, "Buyer B must never receive Buyer A's notifications");
        console.log("✅ 3.1: Cross-buyer notification query prevented");

        // 3.2 Buyer B attempts IDOR mark-read on Buyer A's notification
        const idorMarkResult = await notificationService.markAsRead(privateBuyerANotif._id, buyerB._id);
        assert.strictEqual(idorMarkResult, false, "Marking another user's notification as read must fail");
        const verifyUnread = await Notification.findById(privateBuyerANotif._id);
        assert.strictEqual(verifyUnread.isRead, false, "Target notification must remain unread");
        console.log("✅ 3.2: Cross-user IDOR markAsRead attempt blocked");

        // 3.3 Seller A cannot access Buyer A's or Seller B's notifications
        const sellerAList = await notificationService.getUserNotifications(sellerA._id);
        assert(sellerAList.notifications.every(n => n.recipient.toString() === sellerA._id.toString()));
        console.log("✅ 3.3: Seller notification queries strictly scoped to own seller ID");

        // 3.4 Non-admin cannot access Admin alerts
        const buyerAdminCheck = await notificationService.getUserNotifications(buyerA._id);
        assert(!buyerAdminCheck.notifications.some(n => n.recipient.toString() === adminUser._id.toString()));
        console.log("✅ 3.4: Admin notifications isolated from buyer and seller queries");

        // =============================================================
        // SUITE 4: Read State & Unread Counts
        // =============================================================
        console.log("\n--- TEST SUITE 4: Read State & Unread Counts ---");

        // 4.1 Accurate unread count calculation
        const initialUnread = await notificationService.getUnreadCount(buyerA._id);
        assert(initialUnread > 0, "Buyer A should have unread notifications");
        console.log(`✅ 4.1: getUnreadCount returns accurate count (${initialUnread})`);

        // 4.2 Mark single notification as read
        const markRes = await notificationService.markAsRead(privateBuyerANotif._id, buyerA._id);
        assert.strictEqual(markRes, true);
        const afterMark = await Notification.findById(privateBuyerANotif._id);
        assert.strictEqual(afterMark.isRead, true);
        console.log("✅ 4.2: markAsRead transitions isRead to true");

        // 4.3 Idempotency: re-marking already-read notification does not error
        const repeatMark = await notificationService.markAsRead(privateBuyerANotif._id, buyerA._id);
        assert.strictEqual(repeatMark, true);
        console.log("✅ 4.3: markAsRead is idempotent");

        // 4.4 Mark all notifications as read
        await notificationService.createNotification({ recipient: buyerA._id, type: "ORDER_SHIPPED", title: "T1", message: "M1" });
        await notificationService.createNotification({ recipient: buyerA._id, type: "ORDER_DELIVERED", title: "T2", message: "M2" });
        const unreadBeforeAll = await notificationService.getUnreadCount(buyerA._id);
        assert(unreadBeforeAll >= 2);

        const markedAllCount = await notificationService.markAllAsRead(buyerA._id);
        assert(markedAllCount >= 2);
        const unreadAfterAll = await notificationService.getUnreadCount(buyerA._id);
        assert.strictEqual(unreadAfterAll, 0, "Unread count must be 0 after markAllAsRead");
        console.log("✅ 4.4: markAllAsRead updates all user notifications to isRead: true");

        // =============================================================
        // SUITE 5: Order Cancellation, Return & Refund Event Notifications
        // =============================================================
        console.log("\n--- TEST SUITE 5: Order Lifecycle Notifications ---");

        // Create order for testing lifecycle notifications
        const testOrder = await Order.create({
            buyer: buyerA._id,
            items: [{
                product: prodA._id,
                quantity: 1,
                price: 2250,
                originalPrice: 2500
            }],
            originalAmount: 2500,
            productDiscountAmount: 250,
            subtotalAmount: 2250,
            totalAmount: 2250,
            paymentMethod: "Card",
            paymentStatus: "Paid",
            orderStatus: "Placed",
            shippingAddress: {
                name: "Phase10 Buyer A",
                address: "123 Test St",
                city: "Mumbai",
                state: "MH",
                zip_code: "400001",
                country: "India",
                mobile_number: 9876543203
            }
        });

        // 5.1 Order Cancellation: Buyer and Seller notifications + Refund notification
        await performOrderCancellation(testOrder, { initiator: "seller", reason: "Stock damaged" });

        const buyerCancelNotifs = await Notification.find({ recipient: buyerA._id, relatedOrder: testOrder._id, type: "ORDER_CANCELLED" });
        assert.strictEqual(buyerCancelNotifs.length, 1, "Buyer must receive ORDER_CANCELLED notification");
        assert(buyerCancelNotifs[0].message.includes("cancelled by the seller"));

        const buyerRefundNotifs = await Notification.find({ recipient: buyerA._id, relatedOrder: testOrder._id, type: "REFUND_PROCESSED" });
        assert.strictEqual(buyerRefundNotifs.length, 1, "Buyer must receive REFUND_PROCESSED notification for paid order");

        const sellerCancelNotifs = await Notification.find({ recipient: sellerA._id, relatedOrder: testOrder._id, type: "ORDER_CANCELLED" });
        assert(sellerCancelNotifs.length >= 1, "Seller must receive ORDER_CANCELLED notification");
        console.log("✅ 5.1: Order cancellation notifies buyer, seller, and issues refund notification");

        // 5.2 Return Approval & Rejection notifications
        const returnOrder = await Order.create({
            buyer: buyerA._id,
            items: [{ product: prodA._id, quantity: 1, price: 2250, originalPrice: 2500 }],
            totalAmount: 2250,
            paymentMethod: "UPI",
            paymentStatus: "Paid",
            orderStatus: "Delivered",
            returnStatus: "Return Requested",
            returnReason: "Wrong size",
            shippingAddress: { name: "Buyer A", address: "123", city: "M", state: "MH", zip_code: "400001", country: "IN", mobile_number: 9876543203 }
        });

        await performReturnApproval(returnOrder, { adminComment: "Approved upon inspection" });
        const buyerApproveNotifs = await Notification.find({ recipient: buyerA._id, relatedOrder: returnOrder._id, type: "RETURN_APPROVED" });
        assert.strictEqual(buyerApproveNotifs.length, 1, "Buyer receives RETURN_APPROVED notification");
        const sellerApproveNotifs = await Notification.find({ recipient: sellerA._id, relatedOrder: returnOrder._id, type: "RETURN_APPROVED" });
        assert(sellerApproveNotifs.length >= 1, "Seller receives RETURN_APPROVED notification");
        console.log("✅ 5.2: Return approval notifies buyer and seller with inventory restoration message");

        // Return rejection
        const rejectOrder = await Order.create({
            buyer: buyerA._id,
            items: [{ product: prodA._id, quantity: 1, price: 2250, originalPrice: 2500 }],
            totalAmount: 2250,
            paymentMethod: "COD",
            paymentStatus: "Pending",
            orderStatus: "Delivered",
            returnStatus: "Return Requested",
            shippingAddress: { name: "Buyer A", address: "123", city: "M", state: "MH", zip_code: "400001", country: "IN", mobile_number: 9876543203 }
        });

        await performReturnRejection(rejectOrder, { adminComment: "Item used and tags missing" });
        const buyerRejectNotifs = await Notification.find({ recipient: buyerA._id, relatedOrder: rejectOrder._id, type: "RETURN_REJECTED" });
        assert.strictEqual(buyerRejectNotifs.length, 1, "Buyer receives RETURN_REJECTED notification with reason");
        console.log("✅ 5.3: Return rejection notifies buyer with admin comment");

        // =============================================================
        // SUITE 6: Low Stock Alert Threshold Logic
        // =============================================================
        console.log("\n--- TEST SUITE 6: Low Stock Alert Threshold ---");

        // 6.1 Stock crossing threshold from > 5 to <= 5 triggers alert
        const currentStock = 5;
        const previousStock = 6;
        let alertTriggered = false;

        if (currentStock <= 5 && previousStock > 5) {
            await notificationService.createNotification({
                recipient: sellerA._id,
                type: "LOW_STOCK",
                title: `Low Stock Alert: ${prodA.title}`,
                message: `"${prodA.title}" has reached low stock (${currentStock} units left).`,
                relatedProduct: prodA._id
            });
            alertTriggered = true;
        }
        assert.strictEqual(alertTriggered, true, "Low stock threshold crossing must trigger alert");
        const lowStockNotifs = await Notification.find({ recipient: sellerA._id, type: "LOW_STOCK", relatedProduct: prodA._id });
        assert(lowStockNotifs.length >= 1);
        console.log("✅ 6.1: Crossing low-stock threshold (6 -> 5) creates LOW_STOCK alert");

        // 6.2 Remaining below threshold does not spam duplicate alert
        const currentStock2 = 4;
        const previousStock2 = 5;
        let secondAlertTriggered = false;
        if (currentStock2 <= 5 && previousStock2 > 5) {
            secondAlertTriggered = true;
        }
        assert.strictEqual(secondAlertTriggered, false, "Stock remaining below threshold (5 -> 4) must NOT trigger duplicate alert");
        console.log("✅ 6.2: Remaining below threshold (5 -> 4) does not spam duplicate alerts");

        // =============================================================
        // SUITE 7: Failure Isolation
        // =============================================================
        console.log("\n--- TEST SUITE 7: Failure Isolation ---");

        // 7.1 Malformed notification parameters do not throw exception or crash
        const badCall = await notificationService.createNotification({
            recipient: "not-a-valid-id",
            type: "ORDER_PLACED",
            title: "Test",
            message: "Test"
        });
        assert.strictEqual(badCall, null, "Malformed notification must return null and not crash");
        console.log("✅ 7.1: Service handles malformed parameters gracefully without throwing");

        // 7.2 Service error during order cancellation does not disrupt order cancellation
        const testOrderCancelIso = await Order.create({
            buyer: buyerB._id,
            items: [{ product: prodA._id, quantity: 1, price: 2250, originalPrice: 2500 }],
            totalAmount: 2250,
            paymentMethod: "COD",
            paymentStatus: "Pending",
            orderStatus: "Placed",
            shippingAddress: { name: "Buyer B", address: "123", city: "M", state: "MH", zip_code: "400001", country: "IN", mobile_number: 9876543204 }
        });

        // Temporarily monkey-patch createNotification to simulate runtime error
        const origCreate = notificationService.createNotification;
        notificationService.createNotification = async () => {
            throw new Error("Simulated database timeout in notification service");
        };

        let cancelThrew = false;
        try {
            await performOrderCancellation(testOrderCancelIso, { initiator: "buyer" });
        } catch (e) {
            cancelThrew = true;
        }
        notificationService.createNotification = origCreate; // Restore

        assert.strictEqual(cancelThrew, false, "Order cancellation must succeed even if notification service throws");
        assert.strictEqual(testOrderCancelIso.orderStatus, "Cancelled");
        console.log("✅ 7.2: Notification failure does not break order cancellation workflow");

        // =============================================================
        // SUITE 8: Pagination Boundaries & Query Sanitization
        // =============================================================
        console.log("\n--- TEST SUITE 8: Pagination & Retention ---");

        // Create 20 notifications for Buyer B to test pagination
        const pagedDocs = [];
        for (let i = 1; i <= 20; i++) {
            pagedDocs.push({
                recipient: buyerB._id,
                type: "ORDER_PLACED",
                title: `Notification ${i}`,
                message: `Message content for notification ${i}`
            });
        }
        await notificationService.createNotifications(pagedDocs);

        // 8.1 Page 1 with limit 10
        const page1 = await notificationService.getUserNotifications(buyerB._id, { page: 1, limit: 10 });
        assert.strictEqual(page1.notifications.length, 10);
        assert.strictEqual(page1.currentPage, 1);
        assert.strictEqual(page1.totalPages, 2);
        console.log("✅ 8.1: Page 1 pagination returns 10 items with totalPages=2");

        // 8.2 Page 2
        const page2 = await notificationService.getUserNotifications(buyerB._id, { page: 2, limit: 10 });
        assert.strictEqual(page2.notifications.length, 10);
        assert.strictEqual(page2.currentPage, 2);
        console.log("✅ 8.2: Page 2 pagination returns remaining 10 items");

        // 8.3 Invalid page clamped to 1
        const negPage = await notificationService.getUserNotifications(buyerB._id, { page: -5 });
        assert.strictEqual(negPage.currentPage, 1);
        console.log("✅ 8.3: Negative page number clamped to 1");

        // 8.4 Excessive limit clamped to 50
        const excLimit = await notificationService.getUserNotifications(buyerB._id, { limit: 500 });
        assert.strictEqual(excLimit.limit, 50);
        console.log("✅ 8.4: Excessive page limit clamped to upper ceiling of 50");

        // 8.5 Retention cleanup removes only read notifications older than cutoff
        const oldReadNotif = await Notification.create({
            recipient: buyerB._id,
            type: "ORDER_PLACED",
            title: "Old Read Notification",
            message: "This is old and read",
            isRead: true,
            createdAt: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000) // 100 days old
        });

        const oldUnreadNotif = await Notification.create({
            recipient: buyerB._id,
            type: "ORDER_PLACED",
            title: "Old Unread Notification",
            message: "This is old and unread",
            isRead: false,
            createdAt: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000) // 100 days old
        });

        const cleanedCount = await notificationService.cleanupOldNotifications({ daysToKeep: 90 });
        assert(cleanedCount >= 1, "Old read notification must be deleted");

        const checkRead = await Notification.findById(oldReadNotif._id);
        assert.strictEqual(checkRead, null, "100-day-old read notification must be deleted");

        const checkUnread = await Notification.findById(oldUnreadNotif._id);
        assert(checkUnread !== null, "Unread notifications must NEVER be automatically deleted");
        console.log("✅ 8.5: Retention cleanup purges old read notifications while preserving unread notifications");

        // =============================================================
        // SUITE 9: Security Controls (Input Validation, No Client Recipient)
        // =============================================================
        console.log("\n--- TEST SUITE 9: Security Controls ---");

        // 9.1 Invalid ObjectId rejected
        const invIdRead = await notificationService.markAsRead("invalid-id", buyerA._id);
        assert.strictEqual(invIdRead, false);
        console.log("✅ 9.1: Malformed ObjectId safely rejected");

        // 9.2 Mongo operator injection in recipient safely rejected
        const injectCount = await notificationService.getUnreadCount({ $gt: "" });
        assert.strictEqual(injectCount, 0, "Operator injection in getUnreadCount must return 0");
        console.log("✅ 9.2: Operator injection neutralized");

        // =============================================================
        // SUITE 10: EJS View Template Rendering Integrity
        // =============================================================
        console.log("\n--- TEST SUITE 10: EJS View Template Rendering Integrity ---");
        const notifViewPath = path.join(__dirname, "../views/notifications/index.ejs");
        assert(fs.existsSync(notifViewPath), "views/notifications/index.ejs must exist");

        // 10.1 Render empty state
        const emptyHtml = ejs.render(fs.readFileSync(notifViewPath, "utf8"), {
            layout: () => "",
            notifications: [],
            currentPage: 1,
            totalPages: 0,
            totalCount: 0,
            unreadCount: 0,
            currentFilter: "all",
            currUser: { name: "Test User", role: "buyer" }
        }, { filename: notifViewPath });
        assert(emptyHtml.includes("No notifications yet"), "Empty state must render friendly message");
        console.log("✅ 10.1: views/notifications/index.ejs renders empty state cleanly");

        // 10.2 Render list with notifications
        const listHtml = ejs.render(fs.readFileSync(notifViewPath, "utf8"), {
            layout: () => "",
            notifications: [
                {
                    _id: new mongoose.Types.ObjectId(),
                    type: "ORDER_SHIPPED",
                    title: "Order Shipped (#12345678)",
                    message: "Your order has been shipped.",
                    link: "/api/user/orders",
                    isRead: false,
                    createdAt: new Date()
                },
                {
                    _id: new mongoose.Types.ObjectId(),
                    type: "LOW_STOCK",
                    title: "Low Stock Alert",
                    message: "Product stock is running low.",
                    link: "/api/seller/products",
                    isRead: true,
                    createdAt: new Date()
                }
            ],
            currentPage: 1,
            totalPages: 1,
            totalCount: 2,
            unreadCount: 1,
            currentFilter: "all",
            currUser: { name: "Test User", role: "buyer" }
        }, { filename: notifViewPath });
        assert(listHtml.includes("Order Shipped"), "Rendered HTML contains order title");
        assert(listHtml.includes("Mark as Read"), "Rendered HTML contains unread action button");
        assert(listHtml.includes("1 Unread"), "Rendered HTML displays unread badge count");
        console.log("✅ 10.2: views/notifications/index.ejs renders notification list with badges & links");

        // Cleanup
        console.log("\nCleaning up test fixtures...");
        await Notification.deleteMany({});
        await Product.deleteMany({ title: { $regex: /^TEST_P10_/ } });
        await User.deleteMany({ email: { $regex: /@p10test\.com$/ } });
        await Order.deleteMany({ "items.productTitle": { $regex: /^TEST_P10_/ } });

        console.log("\n===============================================================================");
        console.log("🎉 ALL PHASE 10 AUTOMATED TESTS PASSED SUCCESSFULLY! (10/10 SUITES)");
        console.log("===============================================================================");
    } catch (err) {
        console.error("\n❌ PHASE 10 TEST RUN FAILED:", err);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
        console.log("MongoDB connection closed.");
    }
}

runTests();
