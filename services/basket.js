const { transact } = require("./database");
const { Buyer } = require("../models/User");
const { retainActive } = require("./listings");
const Cart = require("../models/Cart");
const Wishlist = require("../models/Wishlist");

async function addItem(buyerId, productId, quantity, fromWishlist) {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) return "Choose a positive whole quantity.";
    return transact(async session => {
        const buyer = await Buyer.findById(buyerId).session(session);
        const product = await retainActive(productId,session);
        if (!buyer || !product) return "Buyer or item unavailable.";
        const existing = buyer.cart && await Cart.findById(buyer.cart).session(session);
        const cart = existing || new Cart({user:buyerId,items:[]});
        const line = cart.items.find(i => i.product.equals(productId));
        if ((line?.quantity || 0) + quantity > 10) return "The limit is 10 of each product per order.";
        if ((line?.quantity || 0) + quantity > product.stock) return "Only " + product.stock + " available.";
        if (line) line.quantity += quantity;
        else cart.items.push({product:productId, quantity});
        await cart.save({session});
        if (!existing) {
            buyer.cart = cart._id;
            await buyer.save({session});
        }
        if (fromWishlist && buyer.wishlist) {
            await Wishlist.updateOne({_id:buyer.wishlist}, {$pull:{items:productId}, $inc:{__v:1}}, {session});
        }
        return null;
    });
}

async function saveToWishlist(buyerId, productId) {
    return transact(async session => {
        const buyer = await Buyer.findById(buyerId).session(session);
        if (!buyer || !await retainActive(productId, session)) return false;
        const existing = buyer.wishlist && await Wishlist.findById(buyer.wishlist).session(session);
        const list = existing || new Wishlist({user:buyerId,items:[]});
        list.items.addToSet(productId);
        await list.save({session});
        if (!existing) {
            buyer.wishlist = list._id;
            await buyer.save({session});
        }
        return true;
    });
}

module.exports = { addItem, saveToWishlist };
