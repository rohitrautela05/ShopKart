const { transact } = require("./database");
const { adjustSale } = require("./inventory");
const mongoose = require("mongoose");
const Product = require("../models/Product");
const Cart = require("../models/Cart");
const Order = require("../models/Order");
const Coupon = require("../models/Coupon");
const { Buyer } = require("../models/User");
const { calculateOrderPricing } = require("../utility/pricing");

const Attempt = mongoose.model("CheckoutAttempt", new mongoose.Schema({
    _id: String,
    buyer: mongoose.Schema.Types.ObjectId,
    buyNow: Boolean,
    quote: String,
    addressVersions:[String],
    expiresAt: { type: Date, expires: 0 }
}));

class CheckoutError extends Error {}

function quote(pricing) {
    return JSON.stringify({
        items: pricing.items.map(i => [String(i.productId), i.quantity, i.effectivePrice, i.couponDiscount || 0,i.product?.variantLabel || null,i.title]),
        coupon: pricing.couponCode ? [pricing.couponCode,String(pricing.coupon?.id),pricing.coupon?.eligibleSubtotal] : null,
        total: pricing.finalTotal
    });
}

const version = row => String(row._id)+"."+(row.revision || "");

async function startAttempt(token, buyer, buyNow, pricing, addresses=[]) {
    await Attempt.create({ _id: token, buyer, buyNow, quote: quote(pricing),addressVersions:addresses.map(version),
        expiresAt: new Date(Date.now() + 30 * 60000) });
}

function redemptionFilter(couponId,buyerId,orderId,now=new Date()) {
    return {
        _id:couponId, active:true, expiresAt:{$gt:now},
        $or:[{startsAt:null},{startsAt:{$lte:now}}],
        "usedBy.order":{$ne:orderId},
        $expr:{$and:[
            {$lt:[{$ifNull:["$usedCount",0]},{$ifNull:["$usageLimit",Number.MAX_SAFE_INTEGER]}]},
            {$lt:[{$size:{$filter:{input:{$ifNull:["$usedBy",[]]},as:"entry",cond:{$eq:["$$entry.user",buyerId]}}}},
                {$ifNull:["$perUserLimit",1]}]}
        ]}
    };
}

// A consumed attempt and its order commit together. There is no persistent buyer lock.
async function placeOrder({ token, buyerId, isBuyNow, pricing, details, saveAddress, addressId }) {
    return transact(async session => {
        const attempt = await Attempt.findOneAndDelete({
            _id: token, buyer: buyerId, buyNow: isBuyNow, expiresAt: { $gt: new Date() }
        }, { session });
        if (!attempt || attempt.quote !== quote(pricing)) {
            throw new CheckoutError("Checkout changed or expired. Review your items and total.");
        }
        const buyer = await Buyer.findById(buyerId).session(session);
        if (!buyer) throw new CheckoutError("Buyer account no longer available.");
        let shippingAddress=details.shippingAddress;
        if (addressId) {
            const address=buyer.addresses.find(row=>String(row._id)===addressId);
            if (!address || !attempt.addressVersions.includes(version(address))) {
                throw new CheckoutError("Your saved address changed. Review the delivery address before placing your order.");
            }
            shippingAddress=require("../utility/address").normalize(address).value;
            if (!shippingAddress) throw new CheckoutError("Update your saved address before placing your order.");
        }
        const products = await Product.find({ archivedAt:null, _id: { $in: pricing.items.map(i => i.productId) } }).select("+unitCost").session(session);
        const byId = new Map(products.map(p => [String(p._id), p]));
        const items = pricing.items.map(i => {
            const product = byId.get(String(i.productId));
            if (!product) throw new CheckoutError("A product is no longer available.");
            return { product, quantity: i.quantity };
        });
        if (byId.size!==items.length) throw new CheckoutError("Duplicate product. Review your quantities.");
        const fresh = await calculateOrderPricing({ items, couponCode: pricing.couponCode,
            userId: buyerId, options: { session } });
        if (!fresh.valid || fresh.couponError || quote(fresh) !== attempt.quote) {
            throw new CheckoutError("Pricing changed. Confirm the new total before ordering.");
        }
        const paise = amount => Math.round(amount * 100);
        if (!items.length || items.some(({quantity}) => !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10)
            || !Number.isSafeInteger(paise(fresh.finalTotal)) || fresh.finalTotal < 0
            || paise(fresh.finalTotal) !== paise(fresh.subtotal) - paise(fresh.couponDiscount)) {
            throw new CheckoutError("Order totals or quantities are invalid.");
        }
        const order = new Order({
            ...details, shippingAddress, buyer: buyerId, checkoutToken:token,
            items: fresh.items.map(i => ({ product: i.productId, seller: i.product.owner,
                title: i.title, variantLabel:i.product.variantLabel, couponDiscount:i.couponDiscount, unitCost: i.product.unitCost, price: i.effectivePrice, originalPrice: i.originalPrice, quantity: i.quantity })),
            originalAmount: fresh.originalTotal, productDiscountAmount: fresh.productDiscountTotal,
            subtotalAmount: fresh.subtotal, totalAmount: fresh.finalTotal,
            coupon: { couponId:fresh.coupon?.id, code:fresh.couponCode, discount:fresh.couponDiscount, eligibleSubtotal:fresh.coupon?.eligibleSubtotal }
        });
        if (fresh.coupon) {
            const now=new Date();
            const redemption=redemptionFilter(fresh.coupon.id,buyer._id,order._id,now);
            const result = await Coupon.updateOne(redemption,
                {$inc:{usedCount:1},$push:{usedBy:{user:buyer._id,order:order._id,usedAt:now}}},{session});
            if (!result.matchedCount) throw new CheckoutError("Coupon expired or exhausted. Review your total.");
        }
        const cart = !isBuyNow && await Cart.findById(buyer.cart).session(session);
        for (const { product, quantity } of items) {
            const updated = await adjustSale(product._id,quantity,"Purchase",session);
            if (!updated) throw new CheckoutError(product.title + " has insufficient stock.");
            if (!isBuyNow) {
                const line = cart?.items.find(i => String(i.product) === String(product._id));
                if (!line || line.quantity < quantity) throw new CheckoutError("Your cart changed. Review checkout.");
                line.quantity -= quantity;
            }
        }
        if (cart) {
            cart.items = cart.items.filter(i => i.quantity > 0);
            await cart.save({ session });
        }
        if (saveAddress && !addressId) buyer.addresses.push(shippingAddress);
        buyer.orders.push(order._id);
        await order.save({ session });
        await buyer.save({ session });
        await require("./orderEvents").recordPlacement(order, items, session);
        return order;
    });
}

module.exports = { redemptionFilter, startAttempt, placeOrder, CheckoutError, Attempt };
