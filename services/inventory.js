const Product = require("../models/Product");
const Coupon = require("../models/Coupon");

async function restore(order, session) {
    const sellers = new Set();
    if (!order.isInventoryRestored) {
        for (const item of order.items) {
            const reason = order.orderStatus === "Cancelled" ? "Cancellation" : "Return";
            const product = await Product.findOneAndUpdate(
                { _id:item.product, sold:{ $gte:item.quantity } },
                { $inc:{ stock:item.quantity, sold:-item.quantity },
                  $push:{ movements:{ $each:[{at:new Date(),reason,change:item.quantity}], $slice:-50 } } },
                {session, projection:{owner:1}}
            );
            if (!product) throw Object.assign(new Error("Inventory could not be reconciled. Contact support with the order number."),{statusCode:409});
            sellers.add(String(product.owner));
        }
        order.isInventoryRestored = true;
    }
    if (order.orderStatus === "Cancelled" && !order.isCouponRestored) {
        if (order.coupon?.code) {
            const result = await Coupon.updateOne(
                { code:order.coupon.code, "usedBy.order":order._id, usedCount:{ $gt:0 } },
                { $inc:{usedCount:-1}, $pull:{usedBy:{order:order._id}} }, {session}
            );
            if (!result.matchedCount) throw Object.assign(new Error("Coupon records could not be reconciled. Contact support with the order number."),{statusCode:409});
        }
        order.isCouponRestored = true;
    }
    return sellers;
}

module.exports = { restore };
