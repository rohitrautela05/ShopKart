const express = require("express");
const Review = require("../models/Reviews");
const Product = require("../models/Product");
const { isLoggedIn } = require("../middleware/middleware");
const mongoose = require("mongoose");
const router = express.Router({ mergeParams: true });

// Helper to keep Product averageRating and reviewCount in sync
async function syncProductRatings(productId) {
    try {
        const prod = await Product.findById(productId).populate("reviews", "rating");
        if (!prod) return;
        const count = Array.isArray(prod.reviews) ? prod.reviews.length : 0;
        let avg = 0;
        if (count > 0) {
            const sum = prod.reviews.reduce((acc, r) => acc + (Number(r.rating) || 0), 0);
            avg = Math.round((sum / count) * 10) / 10;
        }
        prod.averageRating = avg;
        prod.reviewCount = count;
        await prod.save();
    } catch (e) {
        console.error("Failed to sync product ratings:", e);
    }
}

// Add review (Authenticated users only)
router.post("/", isLoggedIn, async (req, res) => {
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

        const delivered = await require("../models/Order").exists({
            buyer: req.session.user._id, orderStatus:"Delivered", "items.product":id
        });
        if (!delivered) {
            req.flash("error", "You can review this product after delivery.");
            return res.redirect("/api/products/" + id);
        }
        const { rating, comment } = (req.body && req.body.review) ? req.body.review : {};
        const parsedRating = Number(rating);

        if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
            req.flash("error", "Rating must be between 1 and 5");
            return res.redirect(`/api/products/${id}`);
        }

        if (!comment || typeof comment !== "string" || !comment.trim()) {
            req.flash("error", "Comment is required");
            return res.redirect(`/api/products/${id}`);
        }

        let review = new Review({
            rating: parsedRating,
            comment: comment.trim(),
            user: req.session.user._id
        });

        let savedReview = await review.save();
        product.reviews.push(savedReview._id);
        await product.save();
        await syncProductRatings(id);

        req.flash("success", "Review Successfully Added");
        return res.redirect(`/api/products/${id}`);
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to add review: " + (err.message || ""));
        return res.redirect(`/api/products/${req.params.id}`);
    }
});

// Delete review (Authorized: author, product owner, or admin)
router.delete("/:reviewId", isLoggedIn, async (req, res) => {
    try {
        let { id, reviewId } = req.params;

        if (!id || !mongoose.Types.ObjectId.isValid(id) || !reviewId || !mongoose.Types.ObjectId.isValid(reviewId)) {
            req.flash("error", "Invalid review or product ID");
            return res.redirect("/api/products");
        }

        let product = await Product.findById(id);
        let review = await Review.findById(reviewId);

        if (!product || !review) {
            req.flash("error", "Review or Product not found");
            return res.redirect(`/api/products/${id}`);
        }

        const currUserId = req.session.user._id.toString();
        const isAuthor = review.user && review.user.toString() === currUserId;
        const productOwnerId = product.owner && product.owner._id 
            ? product.owner._id.toString() 
            : (product.owner ? product.owner.toString() : null);
        const isProductOwner = productOwnerId === currUserId;
        const isAdmin = req.session.user.role === "admin";

        // Enforce authorization: only author, product owner, or admin can delete
        if (!isAuthor && !isProductOwner && !isAdmin) {
            req.flash("error", "Unauthorized: You do not have permission to delete this review");
            return res.redirect(`/api/products/${id}`);
        }

        await Review.findByIdAndDelete(reviewId);
        // Atomically pull reviewId from product.reviews array
        await Product.findByIdAndUpdate(id, { $pull: { reviews: reviewId } });
        await syncProductRatings(id);

        req.flash("success", "Review Successfully Deleted");
        return res.redirect(`/api/products/${id}`);
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to delete review");
        return res.redirect(`/api/products/${req.params.id}`);
    }
});

module.exports = router;