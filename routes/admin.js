const express = require("express");
const router = express.Router();
const Product = require("../models/Product");
const Order = require("../models/Order");
const { User, Buyer, Seller } = require("../models/User");
const Review = require("../models/Reviews");
const Cart = require("../models/Cart");
const Wishlist = require("../models/Wishlist");
const { isLoggedIn, isAdmin } = require("../middleware/middleware");
const multer = require("multer");
const { storage, uploadLimits } = require("../cloudConfig");
const upload = multer({ storage, limits: uploadLimits });
const controllers = require("../controllers/admin");

// Enforce admin authentication & authorization across all admin routes
router.use(isLoggedIn, isAdmin);

const Activity = require("../models/Activity");
router.post("/sellers/:id/approve", async (req,res) => {
    await Seller.updateOne({_id:req.params.id}, {$set:{approvalPending:false}});
    await Activity.create({actor:req.session.user._id, summary:"Approved seller " + req.params.id});
    res.redirect("/api/admin/sellers");
});

router.post("/categories/rename", async (req,res) => {
    const from = String(req.body.from || "").trim();
    const to = String(req.body.to || "").trim();
    if (from && to && to !== from && to.length <= 80) {
        const result = await Product.updateMany({category:from}, {$set:{category:to}});
        await Activity.create({actor:req.session.user._id, summary:"Changed category from " + from + " to " + to + " on " + result.modifiedCount + " listings"});
        req.flash("success", result.modifiedCount + " products updated.");
    } else req.flash("error","Enter two different category names.");
    res.redirect("/api/admin/products");
});

// --- 1. Dashboard Routes ---
// Aggregates processed in controllers.renderDashboard:
// User.countDocuments()
// Order.countDocuments()
// recentOrders
router.get("/", controllers.redirectToDashboard);
router.get("/dashboard", controllers.renderDashboard);

// --- 2. Product Management Routes ---
router.get("/products", controllers.renderProducts);
router.get("/products/:id/edit", controllers.renderEditProductForm);
router.put("/products/:id", upload.array('product[images]', 5), controllers.updateProduct);
router.delete("/products/:id", controllers.deleteProduct);

// --- 3. Order Management Routes ---
router.get("/orders", controllers.renderOrders);
router.get("/orders/:id", controllers.renderOrderDetail);
router.put("/orders/:id/status", controllers.updateOrderStatus);
router.post("/orders/:id/return-review", controllers.reviewOrderReturn);

// --- 4. User Management Routes ---
router.get("/users", controllers.renderUsers);
router.get("/users/:id/edit", controllers.renderEditUserForm);
router.put("/users/:id", upload.single('user[image]'), controllers.updateUser);
router.delete("/users/:id", controllers.deleteUser);

// --- 5. Seller Management Routes ---
router.get("/sellers", controllers.renderSellers);
router.get("/sellers/:id", controllers.renderSellerDetail);

// --- 6. Review Management Routes ---
router.get("/reviews", controllers.renderReviews);
router.delete("/reviews/:id", controllers.deleteReview);

// --- 7. Sales Report & Analytics Routes ---
router.get("/sales-report", controllers.renderSalesReport);

// --- 8. Coupon Management Routes ---
router.get("/coupons", controllers.renderCoupons);
router.get("/coupons/new", controllers.renderCreateCouponForm);
router.post("/coupons", controllers.createCoupon);
router.get("/coupons/:id/edit", controllers.renderEditCouponForm);
router.put("/coupons/:id", controllers.updateCoupon);
router.patch("/coupons/:id/toggle", controllers.toggleCouponStatus);
router.delete("/coupons/:id", controllers.deleteCoupon);

module.exports = router;
