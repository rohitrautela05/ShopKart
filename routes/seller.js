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

//  Seller’s own products
router.get("/products", isLoggedIn, isSeller, controllers.sellerProducts)

//Show New Product Form
router.get("/products/add", isLoggedIn, isSeller, controllers.renderNewProductForm)

// Add new product
router.post("/products", isLoggedIn, isSeller, upload.array("product[images]", 5), validateProduct, controllers.createNewProduct);

// Render Edit product Form
router.get("/products/:id/edit", isLoggedIn, isSeller, isOwner, controllers.renderEditProductForm);

// Edit Product
router.put("/products/:id", isLoggedIn, isSeller, isOwner, upload.array("product[images]", 5), controllers.updateProduct)

// See orders
router.get("/orders", isLoggedIn, isSeller, controllers.sellerOrders);

// See customers & purchase history
router.get("/customers", isLoggedIn, isSeller, controllers.renderCustomersPage);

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