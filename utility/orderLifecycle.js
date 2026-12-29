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
    if (!Number.isFinite(daysElapsed) || daysElapsed < 0) return {allowed:false,reason:"Delivery date unavailable. Contact support to request a return."};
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
        const legacy = order.items.filter(i=>!i.seller);
        if (legacy.length) {
            const products = await require("../models/Product").find({_id:{$in:legacy.map(i=>i.product)}}).select("owner").session(session);
            const owner = new Map(products.map(p=>[String(p._id),p.owner]));
            for (const item of legacy) item.seller = owner.get(String(item.product));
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
    if (order.paymentStatus!=="Paid") return;
    order.paymentStatus = "Refunded";
    order.refundedAt = new Date();
    order.refundTransactionId = prefix + crypto.randomUUID();
}

async function performOrderCancellation(original, { initiator = "buyer", reason = "Cancelled by user", actor } = {}) {
    if (original.orderStatus === "Cancelled" && original.isInventoryRestored) return original;
    return change(original, async (order, session) => {
        const check = canCancelOrder(order);
        if (!check.allowed) throw Object.assign(new Error(check.reason),{statusCode:409});
        if (initiator==="seller" && (!actor || order.items.some(i=>String(i.seller)!==String(actor)))) {
            throw Object.assign(new Error("Only a single-seller order can be cancelled here."),{statusCode:409});
        }
        if (initiator!=="buyer" && actor) await require("../models/Activity").create([{
            actor,summary:"Cancelled order "+order._id
        }],{session});
        order.orderStatus = "Cancelled";
        order.cancellationReason = String(reason).trim() || "Cancelled by user";
        order.cancelledAt = new Date();
        order.cancellationInitiator = initiator;
        if (order.paymentStatus === "Paid") refund(order, "REF_CAN_");
        else if (["Pending","Processing"].includes(order.paymentStatus)) order.paymentStatus = "Not collected";
        const sellers = await restore(order, session);
        await recordRestoration(order, sellers, session);
    });
}

function checkReturn(order) {
    if (order.orderStatus !== "Delivered" || order.returnStatus !== "Return Requested") {
        throw new Error("A delivered order with an open return request is required.");
    }
}

async function performReturnApproval(original, {adminComment = "Return approved",adminId} = {}) {
    return change(original, async (order, session) => {
        checkReturn(order);
        if (adminId) await require("../models/Activity").create([{actor:adminId,summary:"Approved return "+order._id}],{session});
        order.returnStatus = "Return Approved";
        order.returnedAt = new Date();
        order.returnAdminComment = String(adminComment).trim();
        refund(order, "REF_RET_");
        const sellers = await restore(order, session);
        await recordRestoration(order, sellers, session);
    });
}

async function performReturnRejection(original, {adminComment = "Return declined",adminId} = {}) {
    return change(original, async (order, session) => {
        checkReturn(order);
        if (adminId) await require("../models/Activity").create([{actor:adminId,summary:"Declined return "+order._id}],{session});
        order.returnStatus = "Return Rejected";
        order.returnAdminComment = String(adminComment).trim();
        const event={type:"RETURN_REJECTED",title:"Return declined #"+String(order._id).slice(-8),relatedOrder:order._id};
        const sellers=[...new Set(order.items.filter(i=>i.seller).map(i=>String(i.seller)))];
        await Notification.insertMany([{
            ...event,recipient:order.buyer,
            message:order.returnAdminComment.slice(0,450) || "Your return request was declined.",
            link:"/api/payment/confirmation/"+order._id
        },...sellers.map(recipient=>({...event,recipient,message:"The return request for your shipment was declined.",
            link:"/api/seller/orders?q="+order._id}))],{session});
    });
}

async function requestReturn(original, reason) {
    return change(original, async (order, session) => {
        const result = canReturnOrder(order);
        if (!result.allowed) throw new Error(result.reason);
        order.returnStatus = "Return Requested";
        order.returnReason = reason;
        const admins = await require("../models/User").Admin.distinct("_id", {}).session(session);
        const owners = [...new Set(order.items.filter(i=>i.seller).map(i=>String(i.seller)))];
        const event = {type:"RETURN_REQUESTED", title:"Return requested #" + String(order._id).slice(-8), relatedOrder:order._id};
        await Notification.insertMany([
            {...event, recipient:order.buyer, message:"Your request is under review.", link:"/api/payment/confirmation/"+order._id},
            ...admins.map(recipient => ({...event, recipient, message:"Return reason: " + reason.slice(0,400), link:"/api/admin/orders/" + order._id})),
            ...owners.map(recipient => ({...event, recipient, message:"A return was requested for your shipment.", link:"/api/seller/orders?q="+order._id}))
        ],{session});
    });
}

function paymentOptions(order) {
    const current = order.paymentStatus;
    const cod = ["COD","Cash on Delivery"].includes(order.paymentMethod);
    if (cod || ["Cancelled","Delivered"].includes(order.orderStatus)) return [current];
    const transitions = {Pending:["Processing","Paid","Failed"],Processing:["Paid","Failed"],Failed:["Processing","Paid"]};
    return [current,...(transitions[current] || [])];
}

async function updateShipment(original, {stage, sellerId, payment, adminId}) {
    const {advance, sellerOf} = require("../services/fulfillment");
    const conflict = message => {throw Object.assign(new Error(message),{statusCode:409});};
    return change(original, async (order, session) => {
        if (order.orderStatus==="Cancelled" || order.returnStatus==="Return Approved") conflict("This order is already closed.");
        const previous = order.orderStatus;
        const oldPayment = order.paymentStatus;
        if (payment && (!adminId || !paymentOptions(order).includes(payment))) conflict("Use the cancellation or return process to record refunds.");
        if (payment) order.paymentStatus = payment;
        const selected = order.items.filter(i=>!sellerId || sellerOf(i)===String(sellerId));
        if (!selected.length) conflict("This shipment is unavailable.");
        const changed = stage && selected.some(i=>(i.fulfillment || previous)!==stage);
        if (changed && (stage!==previous || sellerId)) {
            if (!advance(order,stage,sellerId && String(sellerId))) conflict("Shipments cannot move backwards. Review the latest status.");
        } else if (payment===oldPayment || !payment) {
            conflict("This status is already recorded. Choose a new shipment or payment status.");
        }
        const cod = ["Cash on Delivery","COD"].includes(order.paymentMethod);
        if (order.orderStatus==="Delivered" && previous!=="Delivered" && cod && ["Pending","Processing"].includes(order.paymentStatus)) {
            order.paymentStatus = "Paid";
        }
        if (order.orderStatus==="Delivered" && previous!=="Delivered" && order.paymentStatus!=="Paid") {
            conflict("Payment must be complete before marking this order delivered.");
        }
        if (adminId) await require("../models/Activity").create([{
            actor:adminId, summary:"Order "+order._id+" updated to "+order.orderStatus+" / "+order.paymentStatus
        }],{session});
        if (changed && (sellerId || previous!==order.orderStatus)) {
            const mixed = sellerId && selected.length<order.items.length;
            const label = mixed ? "Shipment" : "Order";
            const sample = selected.find(i=>i.title)?.title?.slice(0,100);
            const subject = mixed && sample ? "Your shipment with "+sample : "Your "+label.toLowerCase();
            await Notification.create([{
                recipient:order.buyer, type:"ORDER_"+stage.toUpperCase(),
                title:label+" "+stage.toLowerCase()+" #"+String(order._id).slice(-8),
                message:subject+" is now "+stage.toLowerCase()+".",
                link:"/api/payment/confirmation/"+order._id, relatedOrder:order._id
            }],{session});
        }
    });
}

module.exports = {
    requestReturn,
    paymentOptions,
    updateShipment,
    canCancelOrder,
    canReturnOrder,
    performOrderCancellation,
    performReturnApproval,
    performReturnRejection
};
