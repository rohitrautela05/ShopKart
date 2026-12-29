const router = require("express").Router();
const {isLoggedIn,isSeller,isOwner} = require("../middleware/middleware");
const {productPhotos} = require("../cloudConfig");
const controllers = require("../controllers/seller");
const catalog = require("../controllers/catalogEdits");
const {Seller} = require("../models/User");

async function approvedToList(req, res, next) {
    const seller = await Seller.findById(req.session.user._id);
    if (seller && !seller.approvalPending) return next();
    req.flash("error", "An administrator needs to approve your seller account before you can list products.");
    res.redirect("/api/seller/products");
}

//  Seller’s own products
router.get("/products", isLoggedIn, isSeller, controllers.sellerProducts)

router.post("/products/import",isLoggedIn,isSeller,approvedToList,catalog.importRows);
router.get("/products/add",isLoggedIn,isSeller,approvedToList,catalog.render);
router.post("/products",isLoggedIn,isSeller,approvedToList,productPhotos,catalog.save,catalog.imageError);
router.get("/products/:id/edit",isLoggedIn,isSeller,isOwner,catalog.render);
router.put("/products/:id",isLoggedIn,isSeller,isOwner,approvedToList,productPhotos,catalog.save,catalog.imageError);

const { listingAction } = require("../controllers/product");
router.post("/products/:id/archive", isLoggedIn, isSeller, isOwner, listingAction("archive"));
router.post("/products/:id/restore", isLoggedIn, isSeller, isOwner, approvedToList, listingAction("restore"));

// See orders
router.get("/orders", isLoggedIn, isSeller, controllers.sellerOrders);

// See customers & purchase history
router.get("/customers", isLoggedIn, isSeller, (req,res)=>res.redirect("/api/seller/orders"));

// Update Order Status
router.put("/orders/:id/status", isLoggedIn, isSeller, require("../controllers/shipments").update);

router.use("/coupons",isLoggedIn,isSeller,approvedToList,require("./coupons"));

// See Discount & Coupons Management Page
router.get("/discount", isLoggedIn, isSeller, catalog.promotions);

// Save/Update Product Discounts
router.post("/discount/:id", isLoggedIn, isSeller, isOwner, approvedToList,catalog.discount);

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