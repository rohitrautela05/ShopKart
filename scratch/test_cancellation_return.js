/**
 * scratch/test_cancellation_return.js
 * Comprehensive automated test suite for Phase 8:
 * Order Cancellation + Returns / Refunds System.
 */

const assert = require("assert");
const mongoose = require("mongoose");
const Order = require("../models/Order");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const { User, Buyer, Seller } = require("../models/User");
const {
    canCancelOrder,
    canReturnOrder,
    performOrderCancellation,
    performReturnApproval,
    performReturnRejection
} = require("../utility/orderLifecycle");

async function runTests() {
    console.log("===============================================================================");
    console.log("🚀 STARTING PHASE 8: ORDER CANCELLATION & RETURN/REFUND AUTOMATED TEST SUITE");
    console.log("===============================================================================\n");

    const mongoUri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/shopkart_phase8_test";
    await mongoose.connect(mongoUri);
    console.log("Connected to MongoDB for test execution.");

    try {
        // -------------------------------------------------------------
        // TEST SUITE 1: Schema Invariants & Enums
        // -------------------------------------------------------------
        console.log("\n--- TEST SUITE 1: Schema Invariants & Enums ---");
        
        // Critical requirement: orderStatus.enumValues MUST match ["Placed", "Packed", "Shipped", "Delivered", "Cancelled"]
        const orderStatusEnum = Order.schema.path("orderStatus").enumValues;
        assert.deepStrictEqual(
            orderStatusEnum,
            ["Placed", "Packed", "Shipped", "Delivered", "Cancelled"],
            "CRITICAL: orderStatus.enumValues must remain strictly ['Placed', 'Packed', 'Shipped', 'Delivered', 'Cancelled']"
        );
        console.log("✅ 1.1: orderStatus.enum strictly matches expected regression schema");

        const returnStatusEnum = Order.schema.path("returnStatus").enumValues;
        assert.deepStrictEqual(
            returnStatusEnum,
            ["None", "Return Requested", "Return Approved", "Return Rejected"],
            "returnStatus.enumValues must contain None, Return Requested, Return Approved, Return Rejected"
        );
        console.log("✅ 1.2: returnStatus.enum configured with complete lifecycle states");

        const cancelInitiatorEnum = Order.schema.path("cancellationInitiator").enumValues;
        assert.deepStrictEqual(
            cancelInitiatorEnum,
            ["buyer", "seller", "admin"],
            "cancellationInitiator must support buyer, seller, admin"
        );
        console.log("✅ 1.3: cancellationInitiator supports ['buyer', 'seller', 'admin']");

        const paymentStatusEnum = Order.schema.path("paymentStatus").enumValues;
        assert.ok(paymentStatusEnum.includes("Refunded"), "paymentStatus must include 'Refunded'");
        console.log("✅ 1.4: paymentStatus supports 'Refunded'");

        // -------------------------------------------------------------
        // TEST SUITE 2: Pure Lifecycle Rule Functions
        // -------------------------------------------------------------
        console.log("\n--- TEST SUITE 2: Lifecycle Rule Functions (canCancelOrder & canReturnOrder) ---");

        // 2.1: canCancelOrder tests
        assert.strictEqual(canCancelOrder({ orderStatus: "Placed" }).allowed, true);
        assert.strictEqual(canCancelOrder({ orderStatus: "Packed" }).allowed, true);
        
        const shippedCancel = canCancelOrder({ orderStatus: "Shipped" });
        assert.strictEqual(shippedCancel.allowed, false);
        assert.ok(shippedCancel.reason.includes("Shipped"));

        const deliveredCancel = canCancelOrder({ orderStatus: "Delivered" });
        assert.strictEqual(deliveredCancel.allowed, false);
        assert.ok(deliveredCancel.reason.includes("Delivered"));

        const cancelledCancel = canCancelOrder({ orderStatus: "Cancelled" });
        assert.strictEqual(cancelledCancel.allowed, false);
        assert.ok(cancelledCancel.reason.includes("already been cancelled"));

        const returnPendingCancel = canCancelOrder({ orderStatus: "Placed", returnStatus: "Return Requested" });
        assert.strictEqual(returnPendingCancel.allowed, false);
        assert.ok(returnPendingCancel.reason.includes("return process"));

        console.log("✅ 2.1: canCancelOrder correctly enforces Placed/Packed and blocks Shipped/Delivered/Cancelled/ReturnPending");

        // 2.2: canReturnOrder tests
        const deliveredOrderRecent = {
            orderStatus: "Delivered",
            returnStatus: "None",
            updatedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) // 2 days ago
        };
        assert.strictEqual(canReturnOrder(deliveredOrderRecent).allowed, true);

        const deliveredOrderExpired = {
            orderStatus: "Delivered",
            returnStatus: "None",
            updatedAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000) // 15 days ago
        };
        const expiredReturn = canReturnOrder(deliveredOrderExpired);
        assert.strictEqual(expiredReturn.allowed, false);
        assert.ok(expiredReturn.reason.includes("14-day"));

        const placedOrderReturn = { orderStatus: "Placed", returnStatus: "None", updatedAt: new Date() };
        const placedReturn = canReturnOrder(placedOrderReturn);
        assert.strictEqual(placedReturn.allowed, false);
        assert.ok(placedReturn.reason.includes("Only delivered"));

        const alreadyReturnedOrder = { orderStatus: "Delivered", returnStatus: "Return Requested", updatedAt: new Date() };
        assert.strictEqual(canReturnOrder(alreadyReturnedOrder).allowed, false);

        console.log("✅ 2.2: canReturnOrder correctly enforces Delivered state and 14-day eligibility window");

        // -------------------------------------------------------------
        // TEST SUITE 3: Atomic Cancellation, Inventory & Coupon Restoration
        // -------------------------------------------------------------
        console.log("\n--- TEST SUITE 3: Order Cancellation & Inventory / Coupon Restoration ---");

        // Create test seller, buyer, product, coupon
        const testSeller = await User.create({
            name: "Test Seller P8",
            username: `seller_p8_${Date.now()}`,
            email: `seller_p8_${Date.now()}@shopkart.test`,
            role: "seller",
            password: "Password123!"
        });

        const testBuyer = await User.create({
            name: "Test Buyer P8",
            username: `buyer_p8_${Date.now()}`,
            email: `buyer_p8_${Date.now()}@shopkart.test`,
            role: "buyer",
            password: "Password123!"
        });

        const testProduct = await Product.create({
            title: "Cancellation Test Product",
            description: "High quality test item for cancel suite",
            price: 500,
            stock: 20,
            sold: 5,
            owner: testSeller._id,
            category: "Electronics"
        });

        const testCoupon = await Coupon.create({
            code: `CANP8_${Date.now().toString().slice(-4)}`,
            discountType: "PERCENTAGE",
            discountValue: 10,
            minimumOrderValue: 200,
            maximumDiscount: 100,
            usageLimit: 10,
            usedCount: 1,
            isActive: true,
            startsAt: new Date(Date.now() - 3600000),
            expiresAt: new Date(Date.now() + 86400000),
            usedBy: []
        });

        const orderDoc = await Order.create({
            buyer: testBuyer._id,
            items: [
                {
                    product: testProduct._id,
                    quantity: 3,
                    price: 500
                }
            ],
            totalAmount: 1350,
            originalAmount: 1500,
            coupon: {
                code: testCoupon.code,
                discount: 150
            },
            shippingAddress: {
                name: "Test Receiver",
                address: "123 Phase 8 St",
                city: "Metropolis",
                state: "Delhi",
                zip_code: 110001,
                country: "India",
                mobile_number: 9988776655
            },
            paymentMethod: "Card",
            paymentStatus: "Paid",
            orderStatus: "Placed",
            transactionId: "TXN_P8_INIT"
        });

        testCoupon.usedBy.push({ user: testBuyer._id, order: orderDoc._id });
        await testCoupon.save();

        // Perform cancellation
        const cancelledOrder = await performOrderCancellation(orderDoc, {
            initiator: "buyer",
            reason: "Accidentally placed duplicate order"
        });

        assert.strictEqual(cancelledOrder.orderStatus, "Cancelled");
        assert.strictEqual(cancelledOrder.paymentStatus, "Refunded");
        assert.ok(cancelledOrder.refundTransactionId && cancelledOrder.refundTransactionId.startsWith("REF_CAN_"));
        assert.strictEqual(cancelledOrder.cancellationInitiator, "buyer");
        assert.strictEqual(cancelledOrder.cancellationReason, "Accidentally placed duplicate order");
        assert.strictEqual(cancelledOrder.isInventoryRestored, true);
        assert.strictEqual(cancelledOrder.isCouponRestored, true);

        // Verify Product stock and sold counters updated
        const updatedProduct = await Product.findById(testProduct._id);
        assert.strictEqual(updatedProduct.stock, 23, "Product stock should be incremented by 3 (20 -> 23)");
        assert.strictEqual(updatedProduct.sold, 2, "Product sold count should be decremented by 3 (5 -> 2)");

        // Verify Coupon usage updated
        const updatedCoupon = await Coupon.findOne({ code: testCoupon.code });
        assert.strictEqual(updatedCoupon.usedCount, 0, "Coupon usedCount should be rolled back to 0");
        assert.strictEqual(updatedCoupon.usedBy.length, 0, "Order reference should be pulled from usedBy");

        console.log("✅ 3.1: performOrderCancellation successfully restored stock, sold counter, and coupon usage");

        // -------------------------------------------------------------
        // TEST SUITE 4: Idempotency Protection
        // -------------------------------------------------------------
        console.log("\n--- TEST SUITE 4: Idempotency Guards ---");

        // Calling performOrderCancellation again on already cancelled order
        const reCancelled = await performOrderCancellation(cancelledOrder, {
            initiator: "buyer",
            reason: "Duplicate cancel attempt"
        });

        const recheckedProduct = await Product.findById(testProduct._id);
        const recheckedCoupon = await Coupon.findOne({ code: testCoupon.code });

        assert.strictEqual(recheckedProduct.stock, 23, "Stock must NOT increment again on repeat cancellation");
        assert.strictEqual(recheckedProduct.sold, 2, "Sold counter must NOT decrement again on repeat cancellation");
        assert.strictEqual(recheckedCoupon.usedCount, 0, "Coupon usedCount must NOT decrement below 0");
        console.log("✅ 4.1: Repeat cancellation idempotent; inventory and coupon protected against double-restoration");

        // -------------------------------------------------------------
        // TEST SUITE 5: COD Cancellation Behavior
        // -------------------------------------------------------------
        console.log("\n--- TEST SUITE 5: Cash on Delivery Cancellation ---");

        const codOrder = await Order.create({
            buyer: testBuyer._id,
            items: [
                {
                    product: testProduct._id,
                    quantity: 2,
                    price: 500
                }
            ],
            totalAmount: 1000,
            shippingAddress: {
                name: "COD Receiver",
                address: "456 COD Ave",
                city: "Jaipur",
                state: "Rajasthan",
                zip_code: 302001,
                country: "India"
            },
            paymentMethod: "Cash on Delivery",
            paymentStatus: "Pending",
            orderStatus: "Packed"
        });

        // Set stock baseline
        await Product.findByIdAndUpdate(testProduct._id, { stock: 15, sold: 10 });

        const cancelledCod = await performOrderCancellation(codOrder, {
            initiator: "seller",
            reason: "Out of delivery area"
        });

        assert.strictEqual(cancelledCod.orderStatus, "Cancelled");
        assert.strictEqual(cancelledCod.paymentStatus, "Refunded");
        assert.strictEqual(cancelledCod.cancellationInitiator, "seller");

        const codProductCheck = await Product.findById(testProduct._id);
        assert.strictEqual(codProductCheck.stock, 17, "COD cancellation must restore stock (15 -> 17)");
        assert.strictEqual(codProductCheck.sold, 8, "COD cancellation must decrement sold counter (10 -> 8)");
        console.log("✅ 5.1: COD cancellation properly handled with inventory restoration and Refunded payment status");

        // -------------------------------------------------------------
        // TEST SUITE 6: Return Workflow (Requested -> Approved / Rejected)
        // -------------------------------------------------------------
        console.log("\n--- TEST SUITE 6: Return Approval & Rejection Workflow ---");

        // 6.1: Return Approval
        const deliveredOrderForApproval = await Order.create({
            buyer: testBuyer._id,
            items: [
                {
                    product: testProduct._id,
                    quantity: 1,
                    price: 500
                }
            ],
            totalAmount: 500,
            shippingAddress: {
                name: "Delivered Receiver",
                address: "789 Delivery St",
                city: "Bangalore",
                state: "Karnataka",
                zip_code: 560001,
                country: "India"
            },
            paymentMethod: "Card",
            paymentStatus: "Paid",
            orderStatus: "Delivered",
            returnStatus: "Return Requested",
            returnReason: "Defective item upon arrival",
            transactionId: "TXN_DELIV_1"
        });

        await Product.findByIdAndUpdate(testProduct._id, { stock: 10, sold: 5 });

        const approvedReturn = await performReturnApproval(deliveredOrderForApproval, {
            adminComment: "Item received at warehouse and verified defective"
        });

        assert.strictEqual(approvedReturn.returnStatus, "Return Approved");
        assert.strictEqual(approvedReturn.paymentStatus, "Refunded");
        assert.ok(approvedReturn.refundTransactionId && approvedReturn.refundTransactionId.startsWith("REF_RET_"));
        assert.strictEqual(approvedReturn.returnAdminComment, "Item received at warehouse and verified defective");
        assert.strictEqual(approvedReturn.isInventoryRestored, true);

        const returnProductCheck = await Product.findById(testProduct._id);
        assert.strictEqual(returnProductCheck.stock, 11, "Return approval must restock item (10 -> 11)");
        assert.strictEqual(returnProductCheck.sold, 4, "Return approval must decrement sold count (5 -> 4)");
        console.log("✅ 6.1: Return Approval successfully issues refund and restocks inventory");

        // 6.2: Return Rejection
        const deliveredOrderForRejection = await Order.create({
            buyer: testBuyer._id,
            items: [
                {
                    product: testProduct._id,
                    quantity: 1,
                    price: 500
                }
            ],
            totalAmount: 500,
            shippingAddress: {
                name: "Reject Receiver",
                address: "101 Reject St",
                city: "Pune",
                state: "Maharashtra",
                zip_code: 411001,
                country: "India"
            },
            paymentMethod: "Card",
            paymentStatus: "Paid",
            orderStatus: "Delivered",
            returnStatus: "Return Requested",
            returnReason: "Did not like color after opening package tags removed",
            transactionId: "TXN_DELIV_2"
        });

        await Product.findByIdAndUpdate(testProduct._id, { stock: 11, sold: 4 });

        const rejectedReturn = await performReturnRejection(deliveredOrderForRejection, {
            adminComment: "Tags removed and seal broken; ineligible for return"
        });

        assert.strictEqual(rejectedReturn.returnStatus, "Return Rejected");
        assert.strictEqual(rejectedReturn.orderStatus, "Delivered", "Order status remains Delivered on rejection");
        assert.strictEqual(rejectedReturn.paymentStatus, "Paid", "Payment status remains Paid on rejection");
        assert.strictEqual(rejectedReturn.isInventoryRestored, false, "Inventory must NOT be restored on rejection");
        assert.strictEqual(rejectedReturn.returnAdminComment, "Tags removed and seal broken; ineligible for return");

        const rejectProductCheck = await Product.findById(testProduct._id);
        assert.strictEqual(rejectProductCheck.stock, 11, "Stock unchanged on return rejection");
        assert.strictEqual(rejectProductCheck.sold, 4, "Sold count unchanged on return rejection");
        console.log("✅ 6.2: Return Rejection retains Delivered state and does not alter inventory or payment");

        // -------------------------------------------------------------
        // TEST SUITE 7: Controller Handlers & Authorization Tests
        // -------------------------------------------------------------
        console.log("\n--- TEST SUITE 7: Controller Handlers & Security Enforcement ---");
        const adminControllers = require("../controllers/admin");
        const sellerControllers = require("../controllers/seller");

        // 7.1 Admin reviewOrderReturn handler
        const testOrderForReview = await Order.create({
            buyer: testBuyer._id,
            items: [{ product: testProduct._id, quantity: 1, price: 500 }],
            totalAmount: 500,
            shippingAddress: { name: "Review Test", address: "123 St", city: "City", state: "State", zip_code: 123456 },
            paymentMethod: "Card",
            paymentStatus: "Paid",
            orderStatus: "Delivered",
            returnStatus: "Return Requested",
            returnReason: "Defective switch"
        });

        // Test approve via admin controller
        let adminResJson = null;
        let adminResCode = null;
        const mockReqApprove = {
            params: { id: testOrderForReview._id.toString() },
            body: { action: "approve", adminComment: "Approved by test" },
            xhr: true,
            headers: { accept: "application/json" },
            flash: () => {}
        };
        const mockResApprove = {
            status: (code) => { adminResCode = code; return mockResApprove; },
            json: (payload) => { adminResJson = payload; return mockResApprove; },
            redirect: () => {}
        };
        await adminControllers.reviewOrderReturn(mockReqApprove, mockResApprove);
        assert.strictEqual(adminResJson.success, true);
        assert.strictEqual(adminResJson.order.returnStatus, "Return Approved");
        assert.strictEqual(adminResJson.order.paymentStatus, "Refunded");
        console.log("✅ 7.1: admin.reviewOrderReturn successfully approves return requests via controller");

        // 7.2 Seller cannot modify an order that has been Returned & Refunded
        let sellerFlashMsg = null;
        let sellerRedirect = null;
        const mockReqSeller = {
            params: { id: testOrderForReview._id.toString() },
            body: { orderStatus: "Shipped" },
            session: { user: { _id: testSeller._id, role: "seller" } },
            flash: (type, msg) => { sellerFlashMsg = msg; }
        };
        const mockResSeller = {
            redirect: (url) => { sellerRedirect = url; }
        };
        await sellerControllers.updateOrderStatus(mockReqSeller, mockResSeller);
        assert.ok(sellerFlashMsg && sellerFlashMsg.includes("Cannot modify an order"));
        console.log("✅ 7.2: seller.updateOrderStatus correctly blocks modification to returned/refunded orders");

        // 7.3 Seller cancellation via seller controller
        const sellerCancelOrder = await Order.create({
            buyer: testBuyer._id,
            items: [{ product: testProduct._id, quantity: 2, price: 500 }],
            totalAmount: 1000,
            shippingAddress: { name: "Seller Cancel Test", address: "123 St", city: "City", state: "State", zip_code: 123456 },
            paymentMethod: "Card",
            paymentStatus: "Paid",
            orderStatus: "Placed"
        });

        const mockReqSellerCancel = {
            params: { id: sellerCancelOrder._id.toString() },
            body: { orderStatus: "Cancelled", cancellationReason: "Item discontinued by seller" },
            session: { user: { _id: testSeller._id, role: "seller" } },
            flash: () => {}
        };
        const mockResSellerCancel = {
            redirect: () => {}
        };
        await sellerControllers.updateOrderStatus(mockReqSellerCancel, mockResSellerCancel);
        const postSellerCancelOrder = await Order.findById(sellerCancelOrder._id);
        assert.strictEqual(postSellerCancelOrder.orderStatus, "Cancelled");
        assert.strictEqual(postSellerCancelOrder.cancellationInitiator, "seller");
        assert.strictEqual(postSellerCancelOrder.cancellationReason, "Item discontinued by seller");
        assert.strictEqual(postSellerCancelOrder.paymentStatus, "Refunded");
        console.log("✅ 7.3: seller.updateOrderStatus seamlessly delegates to performOrderCancellation");

        // -------------------------------------------------------------
        // Clean up test documents
        // -------------------------------------------------------------
        await Order.deleteMany({ buyer: testBuyer._id });
        await Product.findByIdAndDelete(testProduct._id);
        await Coupon.findByIdAndDelete(testCoupon._id);
        await User.deleteMany({ _id: { $in: [testSeller._id, testBuyer._id] } });

        console.log("\n===============================================================================");
        console.log("🎉 ALL PHASE 8 UNIT & INTEGRATION TESTS PASSED SUCCESSFULLY!");
        console.log("===============================================================================\n");
    } finally {
        await mongoose.disconnect();
    }
}

runTests().catch(err => {
    console.error("❌ TEST FAILURE:", err);
    process.exit(1);
});
