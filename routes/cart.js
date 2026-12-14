const express = require("express");
const Cart = require("../models/Cart");
const Product = require("../models/Product");
const Wishlist = require("../models/Wishlist");
const { User, Buyer } = require("../models/User");
const { isLoggedIn, isBuyer } = require("../middleware/middleware");
const mongoose = require("mongoose");
const router = express.Router();

const { migrateLegacyCartItems } = require("../models/Cart");

// Helper: Normalize and sanitize cart items for backward compatibility
function normalizeCartItems(items) {
    return migrateLegacyCartItems(items);
}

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

        // Initialize cart if none exists
        if (!buyer.cart) {
            const newCart = new Cart({ user: buyer._id, items: [] });
            await newCart.save();
            buyer.cart = newCart;
            await buyer.save();
        }

        let cart = buyer.cart;

        // Clean up stale/deleted products (where product is null) and backward-compatible normalization
        if (cart && cart.items) {
            let modified = false;
            const validItems = [];

            for (let item of cart.items) {
                // If populated product is missing/deleted, discard it
                if (!item || !item.product) {
                    modified = true;
                    continue;
                }

                // Ensure positive quantity
                if (!item.quantity || item.quantity < 1) {
                    item.quantity = 1;
                    modified = true;
                }

                validItems.push(item);
            }

            if (modified || validItems.length !== cart.items.length) {
                cart.items = validItems;
                await cart.save();
            }
        }

        const pricing = await require("../utility/pricing").calculateOrderPricing({items:cart?.items || []});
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

        const product = await Product.findById(id);
        if (!product) {
            req.flash("error", "Product not found");
            return res.redirect("/api/products");
        }

        if (product.stock <= 0) {
            req.flash("error", "Sorry, this product is currently out of stock.");
            return res.redirect(`/api/products/${id}`);
        }

        const requestedQty = Math.max(1, parseInt(req.body.quantity, 10) || 1);
        let buyer = await Buyer.findById(req.session.user._id);
        let cart;

        if (!buyer.cart) {
            const addQty = Math.min(requestedQty, product.stock);
            cart = new Cart({
                items: [{ product: product._id, quantity: addQty }],
                user: buyer._id
            });
            await cart.save();
            buyer.cart = cart._id;
            await buyer.save();
        } else {
            cart = await Cart.findById(buyer.cart);
            if (!cart) {
                cart = new Cart({ items: [], user: buyer._id });
                await cart.save();
                buyer.cart = cart._id;
                await buyer.save();
            }

            // Normalize legacy items if needed
            cart.items = normalizeCartItems(cart.items);

            // Check if product is already in the cart
            const existingIndex = cart.items.findIndex(item => {
                const existingProdId = item.product && item.product._id ? item.product._id : item.product;
                return String(existingProdId) === String(product._id);
            });

            if (existingIndex !== -1) {
                // Increment quantity, capped by product stock
                const currentQty = cart.items[existingIndex].quantity || 1;
                if (currentQty + requestedQty > product.stock) {
                    req.flash("error", `Cannot add more. Available stock limit is ${product.stock}.`);
                    return res.redirect("/api/cart");
                }
                cart.items[existingIndex].quantity = currentQty + requestedQty;
            } else {
                const addQty = Math.min(requestedQty, product.stock);
                cart.items.push({
                    product: product._id,
                    quantity: addQty
                });
            }

            await cart.save();
        }

        // Remove from wishlist if requested from wishlist page
        const referer = req.get("Referer") || "";
        if (referer.includes("/wishlist") && buyer.wishlist) {
            const wishlist = await Wishlist.findById(buyer.wishlist);
            if (wishlist && wishlist.items) {
                wishlist.items = wishlist.items.filter(
                    itemId => String(itemId && itemId._id ? itemId._id : itemId) !== String(product._id)
                );
                await wishlist.save();
            }
        }

        req.flash("success", "Product added to your cart!");
        return res.redirect(referer || `/api/products/${id}`);
    } catch (err) {
        console.error("Add to cart error:", err);
        req.flash("error", "Something went wrong adding to cart.");
        return res.redirect("/api/products");
    }
});

router.post("/:itemId/save", isLoggedIn, isBuyer, async (req, res) => {
    const moved = await mongoose.connection.transaction(async session => {
        const buyer = await Buyer.findById(req.session.user._id).session(session);
        const cart = await Cart.findById(buyer.cart).session(session);
        const line = cart?.items.id(req.params.itemId);
        if (!line) return false;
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

        const maxStock = item.product.stock ?? 0;
        if (maxStock <= 0) {
            req.flash("error", "Out of stock. Remove this item or save it for later.");
            return res.redirect("/api/cart");
        }
        let currentQty = item.quantity || 1;

        if (action === "increase") {
            if (currentQty + 1 > maxStock) {
                req.flash("error", `Cannot increase. Only ${maxStock} item(s) in stock.`);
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
            const parsed = parseInt(quantity, 10);
            if (isNaN(parsed) || parsed < 1) {
                req.flash("error", "Quantity must be at least 1.");
                return res.redirect("/api/cart");
            }
            if (parsed > maxStock) {
                item.quantity = maxStock;
                req.flash("error", `Quantity adjusted to maximum available stock (${maxStock}).`);
            } else {
                item.quantity = parsed;
            }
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