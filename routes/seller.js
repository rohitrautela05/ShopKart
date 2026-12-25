const { transact } = require("../services/database");
// File: routes/seller.js (or whatever you named your routes file)
const express = require("express");
const { isLoggedIn, isSeller, isAdmin, isOwner, validateProduct } = require("../middleware/middleware");
const router = express.Router();
const multer = require("multer")
const { storage, uploadLimits } = require("../cloudConfig");
const controllers = require("../controllers/seller");
const { User, Seller } = require("../models/User");
const ExpressError = require("../utility/ExpressError");
const upload = multer({ storage, limits: uploadLimits });

async function approvedToList(req, res, next) {
    const seller = await Seller.findById(req.session.user._id);
    if (seller && !seller.approvalPending) return next();
    req.flash("error", "An administrator needs to approve your seller account before you can list products.");
    res.redirect("/api/seller/products");
}

//  Seller’s own products
router.get("/products", isLoggedIn, isSeller, controllers.sellerProducts)

router.post("/products/import", isLoggedIn, isSeller, approvedToList, async (req, res) => {
    const owner = req.session.user._id;
    try {
        const rows = require("../services/catalog").parseListings(req.body.csv);
        await transact(async session => {
            const docs = await require("../models/Product").insertMany(rows.map(row => ({ ...row, owner })), { session });
            await Seller.updateOne({ _id:owner }, { $push:{ products:{ $each:docs.map(d => d._id) } } }, {session});
        });
        require("../services/catalog").invalidateCategories();
        req.flash("success", rows.length + " listings imported. Add photos from Edit.");
    } catch (error) {
        req.flash("error", error.code === 11000 ? "A SKU is already in use." : "Import failed. Check the header, prices and stock.");
    }
    res.redirect("/api/seller/products");
});

//Show New Product Form
router.get("/products/add", isLoggedIn, isSeller, controllers.renderNewProductForm)

// Add new product
router.post("/products", isLoggedIn, isSeller, approvedToList, upload.array("product[images]", 5), validateProduct, controllers.createNewProduct);

// Render Edit product Form
router.get("/products/:id/edit", isLoggedIn, isSeller, isOwner, controllers.renderEditProductForm);

// Edit Product
router.put("/products/:id", isLoggedIn, isSeller, isOwner, upload.array("product[images]", 5), controllers.updateProduct)

const { listingAction } = require("../controllers/product");
router.post("/products/:id/archive", isLoggedIn, isSeller, isOwner, listingAction("archive"));
router.post("/products/:id/restore", isLoggedIn, isSeller, isOwner, approvedToList, listingAction("restore"));

// See orders
router.get("/orders", isLoggedIn, isSeller, controllers.sellerOrders);

// See customers & purchase history
router.get("/customers", isLoggedIn, isSeller, (req,res)=>res.redirect("/api/seller/orders"));

// Update Order Status
router.put("/orders/:id/status", isLoggedIn, isSeller, controllers.updateOrderStatus);

// See Discount & Coupons Management Page
router.get("/discount", isLoggedIn, isSeller, controllers.renderDiscountPage);

// Save/Update Product Discounts
router.post("/discount/:id", isLoggedIn, isSeller, isOwner, controllers.updateProductDiscount);

// =============================================================
// PHASE 11: SELLER INTELLIGENCE & ANALYTICS ROUTES
// =============================================================

// Main Seller Intelligence Dashboard
router.get("/dashboard", isLoggedIn, isSeller, controllers.renderSellerDashboard);
router.get("/analytics", isLoggedIn, isSeller, (req, res) => res.redirect("/api/seller/dashboard"));

// Dedicated Product Performance View
router.get("/analytics/products", isLoggedIn, isSeller, controllers.renderProductPerformancePage);

// Detailed Seller Sales Report
router.get("/reports", isLoggedIn, isSeller, controllers.renderSellerSalesReport);

// Seller Root Redirect
router.get("/", isLoggedIn, isSeller, (req, res) => res.redirect("/api/seller/dashboard"));

module.exports = router; 