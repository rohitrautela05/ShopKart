const stages = ["Placed", "Packed", "Shipped", "Delivered"];

function sellerOf(item) {
    return String(item.seller?._id || item.seller || item.product?.owner?._id || item.product?.owner || "");
}

function advance(order, status, sellerId) {
    const target = stages.indexOf(status);
    if (target < 0 || order.orderStatus === "Cancelled") return false;
    const selected = order.items.filter(i => !sellerId || sellerOf(i) === sellerId);
    if (!selected.length || selected.some(i => stages.indexOf(i.fulfillment || order.orderStatus) > target)) return false;
    for (const item of order.items) {
        item.fulfillment ||= order.orderStatus;
        if (!sellerId || sellerOf(item) === sellerId) item.fulfillment = status;
    }
    // The whole order reaches a milestone once every shipment has reached it.
    order.orderStatus = stages[Math.min(...order.items.map(i => stages.indexOf(i.fulfillment)))];
    return true;
}

function shipments(order) {
    const groups = new Map();
    for (const line of order.items) {
        const key = sellerOf(line) || "legacy";
        if (!groups.has(key)) groups.set(key,{seller:key,items:[]});
        groups.get(key).items.push(line);
    }
    return [...groups.values()].map(group=>{
        const slowest = Math.min(...group.items.map(i=>stages.indexOf(i.fulfillment || order.orderStatus)));
        const status = order.orderStatus==="Cancelled" ? "Cancelled" : stages[slowest] || order.orderStatus;
        return {...group,status};
    });
}

function paymentLabel(order) {
    if (order.orderStatus==="Cancelled" && !order.refundTransactionId && !order.refundedAt &&
        ["COD","Cash on Delivery"].includes(order.paymentMethod) && ["Refunded","Pending"].includes(order.paymentStatus)) {
        return "Not collected";
    }
    return order.paymentStatus;
}

module.exports = { advance, sellerOf, shipments, paymentLabel, stages };
