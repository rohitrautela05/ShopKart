const { transact } = require("./database");
const { Buyer } = require("../models/User");
const Product = require("../models/Product");
const Cart = require("../models/Cart");
const Wishlist = require("../models/Wishlist");

async function addItem(buyerId, productId, quantity, fromWishlist) {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) return "Choose a positive whole quantity.";
    return transact(async session => {
        const buyer = await Buyer.findById(buyerId).session(session);
        const product = await Product.findById(productId).select("stock").session(session);
        if (!buyer || !product) return "Buyer or item unavailable.";
        const existing = buyer.cart && await Cart.findById(buyer.cart).session(session);
        const cart = existing || new Cart({user:buyerId,items:[]});
        const line = cart.items.find(i => i.product.equals(productId));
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
        const existing = buyer.wishlist && await Wishlist.findById(buyer.wishlist).session(session);
        const list = existing || new Wishlist({user:buyerId,items:[]});
        list.items.addToSet(productId);
        await list.save({session});
        if (!existing) {
            buyer.wishlist = list._id;
            await buyer.save({session});
        }
    });
}

module.exports = { addItem, saveToWishlist };
