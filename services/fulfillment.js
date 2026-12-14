const stages = ["Placed", "Packed", "Shipped", "Delivered"];

function sellerOf(item) {
    return String(item.seller || item.product?.owner?._id || item.product?.owner || "");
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

module.exports = { advance, sellerOf };
