const { transact } = require("../services/database");
const express = require("express");
const Cart = require("../models/Cart");
const Product = require("../models/Product");
const Wishlist = require("../models/Wishlist");
const { User, Buyer } = require("../models/User");
const { isLoggedIn, isBuyer } = require("../middleware/middleware");
const mongoose = require("mongoose");
const router = express.Router();

const { addItem } = require("../services/basket");

// 1. View Cart
router.get("/", isLoggedIn, isBuyer, async (req, res) => {
    try {
        let buyer = await Buyer.findById(req.session.user._id).populate({
            path: "cart",
            populate: { path: "items.product" }
        });

        if (!buyer) {
            req.flash("error", "Buyer account not found");
            return res.redirect("/api/products");
        }

        // Clear any leftover Buy Now session when explicitly visiting cart
        delete req.session.buyNowProduct;

        // A read never creates a competing empty cart or overwrites a concurrent edit.
        const cart = buyer.cart;
        const available = (cart?.items || []).filter(line => line.product && !line.product.archivedAt);
        const pricing = await require("../utility/pricing").calculateOrderPricing({items:available});
        res.render("user/Cart/userCarts.ejs", { buyer, pricing });
    } catch (err) {
        console.error("Cart retrieval error:", err);
        req.flash("error", "Could not load your cart");
        return res.redirect("/api/products");
    }
});

// 2. Add Item to Cart (Increments quantity if already present)
router.post("/:id", isLoggedIn, isBuyer, async (req, res) => {
    try {
        const { id } = req.params;

        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            req.flash("error", "Invalid product ID");
            return res.redirect("/api/products");
        }

        const fromWishlist = req.body?.fromWishlist === "1";
        const error = await addItem(req.session.user._id, id, Number(req.body?.quantity ?? 1), fromWishlist);
        req.flash(error ? "error" : "success", error || "Product added to your cart!");
        return res.redirect(fromWishlist ? "/api/wishlist" : (req.get("Referer") || "/api/cart"));
    } catch (err) {
        console.error("Add to cart error:", err);
        req.flash("error", "Something went wrong adding to cart.");
        return res.redirect("/api/products");
    }
});

router.post("/:itemId/save", isLoggedIn, isBuyer, async (req, res) => {
    const moved = await transact(async session => {
        const buyer = await Buyer.findById(req.session.user._id).session(session);
        const cart = await Cart.findById(buyer.cart).session(session);
        const line = cart?.items.id(req.params.itemId);
        if (!line || !await require("../services/listings").retainActive(line.product,session)) return false;
        const list = await Wishlist.findById(buyer.wishlist).session(session) || new Wishlist({ user: buyer._id });
        list.items.addToSet(line.product);
        buyer.wishlist = list._id;
        line.deleteOne();
        await list.save({ session });
        await buyer.save({ session });
        await cart.save({ session });
        return true;
    });
    req.flash(moved ? "success" : "error", moved ? "Saved to wishlist." : "Cart item has changed.");
    res.redirect("/api/cart");
});

// 3. Update Cart Item Quantity (+ / - or direct input)
router.post("/:itemId/quantity", isLoggedIn, isBuyer, async (req, res) => {
    try {
        const { itemId } = req.params;
        if (!itemId || !mongoose.Types.ObjectId.isValid(itemId)) {
            req.flash("error", "Invalid item reference");
            return res.redirect("/api/cart");
        }
        const { action, quantity } = req.body || {};

        let buyer = await Buyer.findById(req.session.user._id);
        if (!buyer || !buyer.cart) {
            req.flash("error", "Cart not found");
            return res.redirect("/api/cart");
        }

        let cart = await Cart.findById(buyer.cart).populate("items.product");
        if (!cart || !cart.items || cart.items.length === 0) {
            req.flash("error", "Your cart is empty");
            return res.redirect("/api/cart");
        }

        // Find the specific item by cart item _id or product _id
        const item = cart.items.find(el => {
            const elItemId = el._id ? String(el._id) : null;
            const elProdId = el.product && el.product._id ? String(el.product._id) : String(el.product);
            return elItemId === String(itemId) || elProdId === String(itemId);
        });

        if (!item || !item.product) {
            req.flash("error", "Item not found in your cart");
            return res.redirect("/api/cart");
        }

        const maxStock = item.product.archivedAt ? 0 : Math.min(10, item.product.stock ?? 0);
        if (maxStock <= 0) {
            req.flash("error", "Out of stock. Remove this item or save it for later.");
            return res.redirect("/api/cart");
        }
        let currentQty = item.quantity || 1;

        if (action === "increase") {
            if (currentQty + 1 > maxStock) {
                req.flash("error", `Maximum available for this order is ${maxStock}.`);
                return res.redirect("/api/cart");
            }
            item.quantity = currentQty + 1;
        } else if (action === "decrease") {
            if (currentQty <= 1) {
                req.flash("error", "Minimum quantity is 1. Click Remove to delete the item.");
                return res.redirect("/api/cart");
            }
            item.quantity = currentQty - 1;
        } else if (quantity !== undefined) {
            const parsed = Number(quantity);
            if (!Number.isSafeInteger(parsed) || parsed < 1) {
                req.flash("error", "Quantity must be at least 1.");
                return res.redirect("/api/cart");
            }
            if (parsed > maxStock) {
                req.flash("error", `Maximum available for this order is ${maxStock}.`);
                return res.redirect("/api/cart");
            } else {
                item.quantity = parsed;
            }
        } else {
            req.flash("error","Choose a quantity before updating.");
            return res.redirect("/api/cart");
        }

        await cart.save();
        req.flash("success", "Cart updated successfully");
        return res.redirect("/api/cart");
    } catch (err) {
        console.error("Cart quantity update error:", err);
        req.flash("error", "Failed to update quantity");
        return res.redirect("/api/cart");
    }
});

// 4. Clear Entire Cart (Declared before /:itemId to prevent route shadowing)
router.delete("/clear", isLoggedIn, isBuyer, async (req, res) => {
    try {
        let currUser = await User.findById(req.session.user._id);
        if (currUser && currUser.cart) {
            let cart = await Cart.findById(currUser.cart);
            if (cart && cart.items) {
                cart.items = [];
                await cart.save();
            }
        }
        req.flash("success", "Cart cleared successfully");
        return res.redirect("/api/cart");
    } catch (err) {
        console.error("Clear cart error:", err);
        req.flash("error", "Failed to clear cart");
        return res.redirect("/api/cart");
    }
});

// 5. Delete One Item from Cart
router.delete("/:itemId", isLoggedIn, isBuyer, async (req, res) => {
    try {
        let { itemId } = req.params;
        if (!itemId || !mongoose.Types.ObjectId.isValid(itemId)) {
            req.flash("error", "Invalid item reference");
            return res.redirect("/api/cart");
        }
        let currUser = await User.findById(req.session.user._id);
        if (!currUser || !currUser.cart) {
            req.flash("error", "Cart not found");
            return res.redirect("/api/cart");
        }

        let cart = await Cart.findById(currUser.cart);
        if (!cart || !cart.items || cart.items.length === 0) {
            req.flash("error", "Your cart is empty");
            return res.redirect("/api/cart");
        }

        const itemToBeDeletedIdx = cart.items.findIndex(el => {
            const elItemId = el._id ? String(el._id) : null;
            const elProdId = el.product && el.product._id ? String(el.product._id) : String(el.product);
            const rawId = String(el);
            return elItemId === String(itemId) || elProdId === String(itemId) || rawId === String(itemId);
        });

        if (itemToBeDeletedIdx === -1) {
            req.flash("error", "Item not found in your cart");
            return res.redirect("/api/cart");
        }

        cart.items.splice(itemToBeDeletedIdx, 1);
        await cart.save();
        req.flash("success", "Item successfully deleted from cart");
        return res.redirect("/api/cart");
    } catch (err) {
        console.error("Delete cart item error:", err);
        req.flash("error", "Failed to delete item from cart");
        return res.redirect("/api/cart");
    }
});

module.exports = router;