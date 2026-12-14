const mongoose = require("mongoose");
const crypto = require("crypto");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const notificationService = require("./notifications");

/**
 * Validates whether an order can be cancelled.
 * Allowed only when order is in "Placed" or "Packed" state,
 * has not already been cancelled or delivered, and is not undergoing a return.
 * 
 * @param {Object} order 
 * @returns {{ allowed: boolean, reason?: string }}
 */
function canCancelOrder(order) {
    if (!order) {
        return { allowed: false, reason: "Order not found." };
    }
    if (order.orderStatus === "Cancelled") {
        return { allowed: false, reason: "This order has already been cancelled." };
    }
    if (order.orderStatus === "Shipped" || order.items?.some(i => ["Shipped", "Delivered"].includes(i.fulfillment))) {
        return { allowed: false, reason: "Shipped orders cannot be cancelled while in transit." };
    }
    if (order.orderStatus === "Delivered") {
        return { allowed: false, reason: "Delivered orders cannot be cancelled. You may submit a return request instead." };
    }
    if (order.returnStatus && order.returnStatus !== "None") {
        return { allowed: false, reason: "This order has already entered the return process." };
    }
    if (order.orderStatus !== "Placed" && order.orderStatus !== "Packed") {
        return { allowed: false, reason: `Orders in '${order.orderStatus}' status cannot be cancelled.` };
    }

    return { allowed: true };
}

/**
 * Validates whether an order is eligible for return.
 * Allowed only when order is "Delivered", returnStatus is "None",
 * and within the 14-day return window.
 * 
 * @param {Object} order 
 * @returns {{ allowed: boolean, reason?: string }}
 */
function canReturnOrder(order) {
    if (!order) {
        return { allowed: false, reason: "Order not found." };
    }
    if (order.orderStatus !== "Delivered") {
        return { allowed: false, reason: "Only delivered orders are eligible for return." };
    }
    if (order.returnStatus && order.returnStatus !== "None") {
        return { allowed: false, reason: `A return request has already been recorded (${order.returnStatus}).` };
    }

    // 14-day eligibility window from delivery (legacy orders use their last known timestamp)
    const referenceDate = new Date(order.deliveredAt || order.updatedAt || order.createdAt);
    const daysElapsed = (Date.now() - referenceDate.getTime()) / (1000 * 60 * 60 * 24);
    if (daysElapsed > 14) {
        return { allowed: false, reason: "The 14-day return window for this order has expired." };
    }

    return { allowed: true };
}

/**
 * Atomically performs order cancellation:
 * 1. Updates order status to 'Cancelled'
 * 2. Restores inventory and decrements sold counter idempotently
 * 3. Restores coupon usage idempotently
 * 4. Generates simulated refund record for prepaid orders
 * 
 * @param {Object} order - Mongoose Order document
 * @param {Object} options - { initiator: 'buyer'|'seller'|'admin', reason: string }
 * @returns {Promise<Object>} Updated order document
 */
async function performOrderCancellation(order, { initiator = "buyer", reason = "Cancelled by user" } = {}) {
    if (!order) {
        throw new Error("Order document is required for cancellation.");
    }

    const check = canCancelOrder(order);
    if (!check.allowed && order.orderStatus !== "Cancelled") {
        throw new Error(check.reason);
    }

    // If order was already cancelled and restored, prevent double-action
    if (order.orderStatus === "Cancelled" && order.isInventoryRestored && order.isCouponRestored) {
        return order;
    }

    // Each driver retry must use the original restoration state.
    const restoreInventory = !order.isInventoryRestored;
    const restoreCoupon = !order.isCouponRestored;
    await mongoose.connection.transaction(async session => {
        order.orderStatus = "Cancelled";
        order.cancelledAt = order.cancelledAt || new Date();
        order.cancellationReason = (reason && String(reason).trim()) ? String(reason).trim() : "Cancelled by user";
        order.cancellationInitiator = ["buyer", "seller", "admin"].includes(initiator) ? initiator : "buyer";

        // Payment / Simulated Refund
        if (order.paymentStatus === "Paid") {
            order.paymentStatus = "Refunded";
            order.refundedAt = new Date();
            order.refundTransactionId = `REF_CAN_${Date.now()}_${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
        } else if (order.paymentMethod === "Cash on Delivery" || order.paymentMethod === "COD") {
            order.paymentStatus = "Refunded";
        }

        // Idempotent Inventory & Sold Counter Restoration
        if (restoreInventory && Array.isArray(order.items)) {
            for (const item of order.items) {
                if (item && item.product) {
                    const prodId = item.product._id || item.product;
                    await Product.findByIdAndUpdate(prodId, {
                        $inc: { stock: item.quantity, sold: -item.quantity },
                        $push: { movements: { $each:[{at:new Date(), reason:order.orderStatus === "Cancelled" ? "Cancellation" : "Return", change:item.quantity}], $slice:-50 } }
                    }, { session });
                }
            }
            order.isInventoryRestored = true;
        }

        // Idempotent Coupon Restoration
        if (order.coupon && order.coupon.code && restoreCoupon) {
            await Coupon.updateOne(
                { code: order.coupon.code, "usedBy.order": order._id, usedCount: { $gt: 0 } },
                {
                    $inc: { usedCount: -1 },
                    $pull: { usedBy: { order: order._id } }
                }, { session }
            );
            order.isCouponRestored = true;
        }

        await order.save({ session });
    });

    // --- Phase 10: In-App Notifications for Order Cancellation ---
    try {
        const shortId = String(order._id).slice(-8);

        // 1. Notify Buyer
        if (order.buyer) {
            const buyerId = order.buyer._id || order.buyer;
            let cancelMsg = `Your Order #${shortId} has been cancelled.`;
            if (initiator === "seller") cancelMsg = `Your Order #${shortId} was cancelled by the seller. Reason: ${reason}.`;
            else if (initiator === "admin") cancelMsg = `Your Order #${shortId} was cancelled by administration. Reason: ${reason}.`;

            await notificationService.createNotification({
                recipient: buyerId,
                type: "ORDER_CANCELLED",
                title: `Order Cancelled (#${shortId})`,
                message: cancelMsg,
                link: "/api/user/orders",
                relatedOrder: order._id
            });

            // If refund was processed
            if (order.paymentStatus === "Refunded" && order.refundTransactionId) {
                await notificationService.createNotification({
                    recipient: buyerId,
                    type: "REFUND_PROCESSED",
                    title: `Refund Processed (#${shortId})`,
                    message: `A refund of ₹${order.totalAmount.toLocaleString('en-IN')} for Order #${shortId} has been initiated (Ref: ${order.refundTransactionId}).`,
                    link: "/api/user/orders",
                    relatedOrder: order._id
                });
            }
        }

        // 2. Notify Sellers
        if (Array.isArray(order.items) && order.items.length > 0) {
            const productIds = order.items.map(it => it.product ? (it.product._id || it.product) : null).filter(Boolean);
            const prods = await Product.find({ _id: { $in: productIds } }).select("owner").lean();
            const sellerIds = Array.from(new Set(prods.map(p => p.owner ? p.owner.toString() : null).filter(Boolean)));

            for (const sId of sellerIds) {
                await notificationService.createNotification({
                    recipient: sId,
                    type: "ORDER_CANCELLED",
                    title: `Order Cancelled (#${shortId})`,
                    message: `Order #${shortId} containing items from your catalog was cancelled (${initiator}). Inventory has been restored.`,
                    link: "/api/seller/customers",
                    relatedOrder: order._id
                });
            }
        }
    } catch (notifErr) {
        console.error("[NOTIFICATION FAILURE] Order cancellation notifications error:", notifErr.message);
    }

    return order;
}

/**
 * Approves a customer return request:
 * 1. Sets returnStatus to 'Return Approved'
 * 2. Restores inventory idempotently
 * 3. Sets paymentStatus to 'Refunded' with simulated refund ID
 * 
 * @param {Object} order - Mongoose Order document
 * @param {Object} options - { adminComment: string }
 * @returns {Promise<Object>} Updated order document
 */
async function performReturnApproval(order, { adminComment = "Return approved upon inspection" } = {}) {
    if (!order) {
        throw new Error("Order document is required for return approval.");
    }
    if (order.returnStatus !== "Return Requested") {
        throw new Error(`Order return status must be 'Return Requested' to approve (current: '${order.returnStatus}').`);
    }

    // Each driver retry must use the original restoration state.
    const restoreInventory = !order.isInventoryRestored;
    await mongoose.connection.transaction(async session => {
        order.returnStatus = "Return Approved";
        order.returnedAt = new Date();
        order.returnAdminComment = (adminComment && String(adminComment).trim()) ? String(adminComment).trim() : "Return approved upon review";

        // Issue simulated refund
        order.paymentStatus = "Refunded";
        order.refundedAt = new Date();
        order.refundTransactionId = `REF_RET_${Date.now()}_${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

        // Restore inventory
        if (restoreInventory && Array.isArray(order.items)) {
            for (const item of order.items) {
                if (item && item.product) {
                    const prodId = item.product._id || item.product;
                    await Product.findByIdAndUpdate(prodId, {
                        $inc: { stock: item.quantity, sold: -item.quantity },
                        $push: { movements: { $each:[{at:new Date(), reason:order.orderStatus === "Cancelled" ? "Cancellation" : "Return", change:item.quantity}], $slice:-50 } }
                    }, { session });
                }
            }
            order.isInventoryRestored = true;
        }

        await order.save({ session });
    });

    // --- Phase 10: In-App Notifications for Return Approval ---
    try {
        const shortId = String(order._id).slice(-8);

        // 1. Notify Buyer
        if (order.buyer) {
            const buyerId = order.buyer._id || order.buyer;
            await notificationService.createNotification({
                recipient: buyerId,
                type: "RETURN_APPROVED",
                title: `Return Approved (#${shortId})`,
                message: `Your return request for Order #${shortId} has been approved. A refund of ₹${order.totalAmount.toLocaleString('en-IN')} has been initiated.`,
                link: "/api/user/orders",
                relatedOrder: order._id
            });

            if (order.refundTransactionId) {
                await notificationService.createNotification({
                    recipient: buyerId,
                    type: "REFUND_PROCESSED",
                    title: `Refund Processed (#${shortId})`,
                    message: `Refund of ₹${order.totalAmount.toLocaleString('en-IN')} for returned Order #${shortId} was processed (Ref: ${order.refundTransactionId}).`,
                    link: "/api/user/orders",
                    relatedOrder: order._id
                });
            }
        }

        // 2. Notify Sellers
        if (Array.isArray(order.items) && order.items.length > 0) {
            const productIds = order.items.map(it => it.product ? (it.product._id || it.product) : null).filter(Boolean);
            const prods = await Product.find({ _id: { $in: productIds } }).select("owner").lean();
            const sellerIds = Array.from(new Set(prods.map(p => p.owner ? p.owner.toString() : null).filter(Boolean)));

            for (const sId of sellerIds) {
                await notificationService.createNotification({
                    recipient: sId,
                    type: "RETURN_APPROVED",
                    title: `Customer Return Approved (#${shortId})`,
                    message: `Return request for Order #${shortId} was approved by admin. Item stock has been restored.`,
                    link: "/api/seller/customers",
                    relatedOrder: order._id
                });
            }
        }
    } catch (notifErr) {
        console.error("[NOTIFICATION FAILURE] Return approval notifications error:", notifErr.message);
    }

    return order;
}

/**
 * Rejects a customer return request:
 * 1. Sets returnStatus to 'Return Rejected'
 * 2. Retains 'Delivered' orderStatus without inventory/payment changes
 * 
 * @param {Object} order - Mongoose Order document
 * @param {Object} options - { adminComment: string }
 * @returns {Promise<Object>} Updated order document
 */
async function performReturnRejection(order, { adminComment = "Return request declined" } = {}) {
    if (!order) {
        throw new Error("Order document is required for return rejection.");
    }
    if (order.returnStatus !== "Return Requested") {
        throw new Error(`Order return status must be 'Return Requested' to reject (current: '${order.returnStatus}').`);
    }

    order.returnStatus = "Return Rejected";
    order.returnAdminComment = (adminComment && String(adminComment).trim()) ? String(adminComment).trim() : "Return request declined upon review";

    await order.save();

    // --- Phase 10: In-App Notifications for Return Rejection ---
    try {
        const shortId = String(order._id).slice(-8);

        // Notify Buyer
        if (order.buyer) {
            const buyerId = order.buyer._id || order.buyer;
            await notificationService.createNotification({
                recipient: buyerId,
                type: "RETURN_REJECTED",
                title: `Return Request Declined (#${shortId})`,
                message: `Your return request for Order #${shortId} was declined by administration. Reason: "${order.returnAdminComment}".`,
                link: "/api/user/orders",
                relatedOrder: order._id
            });
        }
    } catch (notifErr) {
        console.error("[NOTIFICATION FAILURE] Return rejection notifications error:", notifErr.message);
    }

    return order;
}

module.exports = {
    canCancelOrder,
    canReturnOrder,
    performOrderCancellation,
    performReturnApproval,
    performReturnRejection
};
