const express = require("express");
const Cart = require("../models/Cart");
const Product = require("../models/Product");
const { User, Buyer } = require("../models/User");
const { isLoggedIn, isBuyer } = require("../middleware/middleware");
const router = express.Router();

// Cart Item 
router.get("/", isLoggedIn, isBuyer, async (req, res) => {
    if (req.session.user.role === "buyer") {
        let buyer = await Buyer.findById(req.session.user._id).populate({
            path: "cart", 
            populate: { path: "items" }
        });

        res.render("user/Cart/userCarts.ejs", { buyer });
    } else {
        req.flash("error", "You're not a Buyer");
        return res.redirect("/api/products");
    }
});

// Add Items in Cart (and remove from Wishlist if present)
const Wishlist = require("../models/Wishlist"); // Make sure to import Wishlist at top if not imported

// Add Items in Cart (and remove from Wishlist if present)
router.post("/:id", isLoggedIn, isBuyer, async (req, res) => {
    try {
        const { id } = req.params;
        const product = await Product.findById(id);
        const buyer = await Buyer.findById(req.session.user._id).populate("cart");

        // 1. Add item to Cart
        if (!buyer.cart) {
            const cart = new Cart({
                items: [product._id],
                user: buyer._id
            });
            await cart.save();
            buyer.cart = cart._id;
        } else {
            const cart = await Cart.findById(buyer.cart);
            if (!cart.items.includes(product._id)) {
                cart.items.push(product._id);
                await cart.save();
            }
        }
        await buyer.save();

        // 2. Determine where the click came from
        const referer = req.get("Referer") || "";

        // Only pull from wishlist if the request originated on the wishlist page
        if (referer.includes("/wishlist") && buyer.wishlist) {
            const wishlist = await Wishlist.findById(buyer.wishlist);
            if (wishlist && wishlist.items) {
                wishlist.items = wishlist.items.filter(
                    (itemId) => String(itemId) !== String(product._id)
                );
                await wishlist.save();
            }
        }

        req.flash("success", "Product added to cart!");

        // 3. Redirect back to whatever page the user was currently on
        return res.redirect(referer || `/api/products/${id}`);

    } catch (err) {
        req.flash("error", "Something went wrong adding to cart.");
        return res.redirect("back");
    }
});

// Clear Entire Cart
router.delete("/clear", isLoggedIn, isBuyer, async(req, res) => {
    let currUser = await User.findById(req.session.user._id);
    let cart = await Cart.findById(currUser.cart);

    console.log(cart.items.length);
    cart.items.splice(0, cart.items.length);
    await cart.save();
    req.flash("success", "Cart Cleared Successfully");
    return res.redirect("/api/cart");
});

// Delete One Item
router.delete("/:itemId", isLoggedIn, isBuyer, async (req, res) => {
    let { itemId } = req.params;
    let currUser = await User.findById(req.session.user._id);
    let cartItemToBeDeleted = await Cart.findById(currUser.cart);
    
    let itemToBeDeletedIdx = cartItemToBeDeleted.items.findIndex(el => {
        return String(el._id) === String(itemId);
    });
    cartItemToBeDeleted.items.splice(itemToBeDeletedIdx, 1);
    await cartItemToBeDeleted.save();
    req.flash("success", "Item Successfully deleted");
    return res.redirect(`/api/cart`);
});

module.exports = router;