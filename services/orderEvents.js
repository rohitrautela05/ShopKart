const Notification = require("../models/Notification");
const { Admin } = require("../models/User");

// The in-app inbox lives in MongoDB. Insert its rows in the order transaction
// instead of starting a second, fallible request after the order commits.
async function recordPlacement(order, items, session) {
    const number = String(order._id).slice(-8);
    const total = order.totalAmount.toLocaleString("en-IN");
    const entries = [{
        recipient: order.buyer, type: "ORDER_PLACED", title: "Order placed #" + number,
        message: "Your order for INR " + total + " has been placed.", link:"/api/payment/confirmation/"+order._id
    }];
    const sellers = new Map();
    for (const {product, quantity} of items) {
        const seller = String(product.owner);
        const row = sellers.get(seller) || {count:0, subtotal:0};
        row.count += quantity;
        row.subtotal += (product.discountPrice ?? product.price) * quantity;
        sellers.set(seller, row);
        const remaining = product.stock - quantity;
        if (remaining <= 5 && product.stock > 5) entries.push({
            recipient:product.owner, type:"LOW_STOCK", relatedProduct:product._id,
            title:"Low stock", message:product.title.slice(0,150) + " has " + remaining + " units left.",
            link:"/api/seller/products"
        });
    }
    for (const [recipient, row] of sellers) entries.push({
        recipient, type:"NEW_SELLER_ORDER", title:"New order #" + number,
        message:row.count + " units ordered for INR " + row.subtotal.toLocaleString("en-IN") + " before coupons.",
        link:"/api/seller/orders?q="+order._id
    });
    const admins = await Admin.find().select("_id").session(session).lean();
    for (const admin of admins) entries.push({
        recipient:admin._id, type:"ORDER_PLACED", title:"New order #" + number,
        message:"Order value INR " + total, link:"/api/admin/orders/" + order._id
    });
    await Notification.insertMany(entries.map(e => ({...e, relatedOrder:order._id})), {session});
}

async function recordRestoration(order, sellers, session) {
    const cancelled = order.orderStatus === "Cancelled";
    const number = String(order._id).slice(-8);
    const event = {
        relatedOrder:order._id, type:cancelled ? "ORDER_CANCELLED" : "RETURN_APPROVED",
        title:(cancelled ? "Order cancelled #" : "Return approved #") + number
    };
    const entries = [{
        ...event, recipient:order.buyer, link:"/api/payment/confirmation/"+order._id,
        message:cancelled ? "Your order was cancelled. " + order.cancellationReason.slice(0,350)
            : "Your return was approved." + (order.refundTransactionId ? " A demo refund was recorded." : "")
    }];
    if (order.refundTransactionId) entries.push({
        ...event, recipient:order.buyer, link:"/api/payment/confirmation/"+order._id, type:"REFUND_PROCESSED",
        title:"Demo refund #" + number, message:"INR " + order.totalAmount + " refunded in simulation. Reference " + order.refundTransactionId
    });
    for (const recipient of sellers) entries.push({
        ...event, recipient, link:"/api/seller/orders?q="+order._id, message:"Inventory restored for order #" + number
    });
    await Notification.insertMany(entries,{session});
}

module.exports = { recordPlacement, recordRestoration };
