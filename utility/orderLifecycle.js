const { transact } = require("../services/database");
const mongoose = require("mongoose");
const crypto = require("crypto");
const Order = require("../models/Order");
const Notification = require("../models/Notification");
const { restore } = require("../services/inventory");
const { recordRestoration } = require("../services/orderEvents");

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

// Re-read on every driver retry. A stale caller must never overwrite a newer shipment.
async function change(original, apply) {
    const snapshot = await transact(async session => {
        const order = await Order.findById(original._id).session(session);
        if (!order || order.__v !== original.__v) {
            throw new mongoose.Error.VersionError(original, original.__v, ["orderStatus"]);
        }
        await apply(order, session);
        await order.save({session});
        return order.toObject();
    });
    // Callers render the original document. Publish its state only after commit.
    original.init(snapshot);
    return original;
}

function refund(order, prefix) {
    order.paymentStatus = "Refunded";
    order.refundedAt = new Date();
    order.refundTransactionId = prefix + crypto.randomUUID();
}

async function performOrderCancellation(original, { initiator = "buyer", reason = "Cancelled by user" } = {}) {
    if (original.orderStatus === "Cancelled" && original.isInventoryRestored) return original;
    return change(original, async (order, session) => {
        const check = canCancelOrder(order);
        if (!check.allowed) throw new Error(check.reason);
        order.orderStatus = "Cancelled";
        order.cancellationReason = String(reason).trim() || "Cancelled by user";
        order.cancelledAt = new Date();
        order.cancellationInitiator = initiator;
        if (order.paymentStatus === "Paid") refund(order, "REF_CAN_");
        else if (["COD","Cash on Delivery"].includes(order.paymentMethod)) order.paymentStatus = "Refunded";
        const sellers = await restore(order, session);
        await recordRestoration(order, sellers, session);
    });
}

function checkReturn(order) {
    if (order.orderStatus !== "Delivered" || order.returnStatus !== "Return Requested") {
        throw new Error("A delivered order with an open return request is required.");
    }
}

async function performReturnApproval(original, {adminComment = "Return approved"} = {}) {
    return change(original, async (order, session) => {
        checkReturn(order);
        order.returnStatus = "Return Approved";
        order.returnedAt = new Date();
        order.returnAdminComment = String(adminComment).trim();
        refund(order, "REF_RET_");
        const sellers = await restore(order, session);
        await recordRestoration(order, sellers, session);
    });
}

async function performReturnRejection(original, {adminComment = "Return declined"} = {}) {
    return change(original, async (order, session) => {
        checkReturn(order);
        order.returnStatus = "Return Rejected";
        order.returnAdminComment = String(adminComment).trim();
        await Notification.create([{
            recipient:order.buyer, type:"RETURN_REJECTED",
            title:"Return declined #" + String(order._id).slice(-8),
            message:order.returnAdminComment.slice(0,450) || "Your return request was declined.",
            link:"/api/user/orders", relatedOrder:order._id
        }], {session});
    });
}

async function requestReturn(original, reason) {
    return change(original, async (order, session) => {
        const result = canReturnOrder(order);
        if (!result.allowed) throw new Error(result.reason);
        order.returnStatus = "Return Requested";
        order.returnReason = reason;
        const admins = await require("../models/User").Admin.distinct("_id", {}).session(session);
        const owners = await require("../models/Product").distinct("owner", {
            _id:{$in:order.items.map(i => i.product)}
        }).session(session);
        const event = {type:"RETURN_REQUESTED", title:"Return requested #" + String(order._id).slice(-8), relatedOrder:order._id};
        await Notification.insertMany([
            {...event, recipient:order.buyer, message:"Your request is under review.", link:"/api/user/orders"},
            ...admins.map(recipient => ({...event, recipient, message:"Return reason: " + reason.slice(0,400), link:"/api/admin/orders/" + order._id})),
            ...owners.map(recipient => ({...event, recipient, message:"A return was requested for your shipment.", link:"/api/seller/orders"}))
        ],{session});
    });
}

async function updateShipment(original, {stage, sellerId, payment, adminId}) {
    return change(original, async (order, session) => {
        const previous = order.orderStatus;
        if (stage && (stage !== previous || sellerId)) {
            if (!require("../services/fulfillment").advance(order, stage, sellerId)) {
                throw Object.assign(new Error("Cannot reverse shipment status."), {statusCode:409});
            }
        }
        if (payment && order.orderStatus !== "Cancelled" && order.returnStatus !== "Return Approved") {
            order.paymentStatus = payment;
        }
        if (adminId) {
            await require("../models/Activity").create([{
                actor:adminId, summary:"Order " + order._id + " updated to " + order.orderStatus + " / " + order.paymentStatus
            }],{session});
        }
        if (previous !== order.orderStatus) {
            await Notification.create([{
                recipient: order.buyer, type:"ORDER_" + order.orderStatus.toUpperCase(),
                title:"Order #" + String(order._id).slice(-8),
                message:"Your order is now " + order.orderStatus.toLowerCase() + ".",
                link:"/api/user/orders", relatedOrder:order._id
            }],{session});
        }
    });
}

module.exports = {
    requestReturn,
    updateShipment,
    canCancelOrder,
    canReturnOrder,
    performOrderCancellation,
    performReturnApproval,
    performReturnRejection
};
