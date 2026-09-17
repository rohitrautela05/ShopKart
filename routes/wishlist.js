const express = require("express");
const mongoose = require("mongoose");
const Product = require("../models/Product");
const { User, Buyer } = require("../models/User");
const router = express.Router();
const Wishlist = require("../models/Wishlist");
const { isLoggedIn, isBuyer } = require("../middleware/middleware");

router.get("/", isLoggedIn, isBuyer, async (req, res) => {
    try {
        let currUser = await User.findById(req.session.user._id).populate({
            path: "wishlist",
            populate: {
                path: "items"
            }
        });

        // Clean up any stale/deleted products that populated as null
        if (currUser && currUser.wishlist && currUser.wishlist.items) {
            const originalLength = currUser.wishlist.items.length;
            const validItems = currUser.wishlist.items.filter(item => item !== null && item !== undefined && item._id);
            if (validItems.length !== originalLength) {
                await Wishlist.findByIdAndUpdate(currUser.wishlist._id, {
                    items: validItems.map(item => item._id)
                });
                currUser.wishlist.items = validItems;
            }
        }

        res.render("user/Wishlist/userWishlist.ejs", { buyer: currUser });
    } catch (err) {
        console.error(err);
        req.flash("error", "Could not load your wishlist");
        return res.redirect("/api/products");
    }
});

router.post("/:id", isLoggedIn, isBuyer, async (req, res) => {
    try {
        let { id } = req.params;
        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            req.flash("error", "Invalid product ID");
            return res.redirect("/api/products");
        }
        let product = await Product.findById(id);
        if (!product) {
            req.flash("error", "Product not found");
            return res.redirect("/api/products");
        }

        let currUser = await User.findById(req.session.user._id);

        let wishlist;
        if (!currUser.wishlist) {
            wishlist = new Wishlist({
                items: [product._id],
                user: currUser._id
            });

            let newWishlist = await wishlist.save();
            currUser.wishlist = newWishlist._id;
        } else {
            wishlist = await Wishlist.findById(currUser.wishlist);
            const alreadyInWishlist = wishlist.items.some(
                itemId => String(itemId && itemId._id ? itemId._id : itemId) === String(product._id)
            );
            if (!alreadyInWishlist) {
                wishlist.items.push(product._id);
                await wishlist.save();
            }
        }

        await currUser.save();
        req.flash("success", "Product Added successfully");
        return res.redirect(`/api/products/${id}`);
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to add to wishlist");
        return res.redirect(`/api/products/${req.params.id}`);
    }
});

// Delete One Item
router.delete("/:itemId", isLoggedIn, isBuyer, async (req, res) => {
    try {
        let { itemId } = req.params;
        if (!itemId || !mongoose.Types.ObjectId.isValid(itemId)) {
            req.flash("error", "Invalid item reference");
            return res.redirect("/api/wishlist");
        }
        let currUser = await User.findById(req.session.user._id);
        if (!currUser || !currUser.wishlist) {
            req.flash("error", "Wishlist not found");
            return res.redirect("/api/wishlist");
        }

        let wishlistItemToBeDeleted = await Wishlist.findById(currUser.wishlist);
        if (!wishlistItemToBeDeleted || !wishlistItemToBeDeleted.items || wishlistItemToBeDeleted.items.length === 0) {
            req.flash("error", "Your wishlist is empty");
            return res.redirect("/api/wishlist");
        }

        let itemToBeDeletedIdx = wishlistItemToBeDeleted.items.findIndex(el => {
            const currentId = el && el._id ? String(el._id) : String(el);
            return currentId === String(itemId);
        });

        if (itemToBeDeletedIdx === -1) {
            req.flash("error", "Item not found in your wishlist");
            return res.redirect("/api/wishlist");
        }

        wishlistItemToBeDeleted.items.splice(itemToBeDeletedIdx, 1);
        await wishlistItemToBeDeleted.save();
        req.flash("success", "Item Successfully deleted");
        return res.redirect(`/api/wishlist`);
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to delete item from wishlist");
        return res.redirect("/api/wishlist");
    }
});

module.exports = router;