const express = require("express");
const Review = require("../models/Reviews");
const Product = require("../models/Product");
const { isLoggedIn } = require("../middleware/middleware");
const mongoose = require("mongoose");
const router = express.Router({ mergeParams: true });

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

        const { rating, comment } = (req.body && req.body.review) ? req.body.review : {};
        const parsedRating = Number(rating);

        if (isNaN(parsedRating) || parsedRating < 1 || parsedRating > 5) {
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

        req.flash("success", "Review Successfully Deleted");
        return res.redirect(`/api/products/${id}`);
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to delete review");
        return res.redirect(`/api/products/${req.params.id}`);
    }
});

module.exports = router;