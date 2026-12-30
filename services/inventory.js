const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const {notifyChange} = require("./catalog");

const {preserveOlder,recentLimit} = require("./stockHistory");

// Positive quantities sell stock. A cancellation or return reverses a sale,
// even for a listing that has since been archived.
async function adjustSale(id, quantity, reason, session) {
    const gate=quantity>0 ? {archivedAt:null,stock:{$gte:quantity}} : {sold:{$gte:-quantity}};
    const before=await Product.findOneAndUpdate(
        {_id:id,...gate},
        {$inc:{stock:-quantity,sold:quantity},
         $push:{movements:{$each:[{at:new Date(),reason,change:-quantity}],$slice:-recentLimit}}},
        {session,returnDocument:"before",projection:{movements:1,owner:1,stock:1,archivedAt:1,title:1,price:1,discountPrice:1}}
    ).lean();
    if (!before) return null;
    await preserveOlder(before,session);
    return {...before,stock:before.stock-quantity};
}

async function restore(order, session) {
    const sellers = new Set();
    if (!order.isInventoryRestored) {
        for (const item of order.items) {
            const reason = order.orderStatus === "Cancelled" ? "Cancellation" : "Return";
            const product = await adjustSale(item.product,-item.quantity,reason,session);
            if (!product) throw Object.assign(new Error("Inventory could not be reconciled. Contact support with the order number."),{statusCode:409});
            sellers.add(String(item.seller || product.owner));
            if (product.stock===item.quantity) await notifyChange(product,{stock:0},session);
        }
        order.isInventoryRestored = true;
    }
    if (order.orderStatus === "Cancelled" && !order.isCouponRestored) {
        if (order.coupon?.code) {
            const result = await Coupon.updateOne(
                { ...(order.coupon.couponId ? {_id:order.coupon.couponId} : {code:order.coupon.code}),
                  usedBy:{$elemMatch:{order:order._id,user:order.buyer}}, usedCount:{$gt:0} },
                { $inc:{usedCount:-1}, $pull:{usedBy:{order:order._id}} }, {session}
            );
            if (!result.matchedCount) throw Object.assign(new Error("Coupon records could not be reconciled. Contact support with the order number."),{statusCode:409});
        }
        order.isCouponRestored = true;
    }
    return sellers;
}

module.exports = { restore,adjustSale };
