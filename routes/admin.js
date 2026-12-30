const express = require("express");
const router = express.Router();
const Product = require("../models/Product");
const Order = require("../models/Order");
const { User, Buyer, Seller } = require("../models/User");
const Review = require("../models/Reviews");
const Cart = require("../models/Cart");
const Wishlist = require("../models/Wishlist");
const { isLoggedIn, isAdmin } = require("../middleware/middleware");
const {avatar,productPhotos} = require("../cloudConfig");
const catalog = require("../controllers/catalogEdits");
const controllers = require("../controllers/admin");

// Enforce admin authentication & authorization across all admin routes
router.use(isLoggedIn, isAdmin);
const { transact } = require("../services/database");
router.use((req,res,next) => {
    res.locals.ui = require("../services/adminView");
    res.locals.query = req.query;
    res.locals.adminPath = req.path;
    res.set("Cache-Control","no-store");
    next();
});

const Activity = require("../models/Activity");
router.post("/sellers/:id/approve", async (req,res) => {
    if (!require("mongoose").isObjectIdOrHexString(req.params.id)) {
        req.flash("error","Select a valid seller.");
        return res.redirect("/api/admin/sellers");
    }
    const approved = await transact(async session => {
        const result = await Seller.updateOne({_id:req.params.id,approvalPending:true}, {$set:{approvalPending:false}}, {session});
        if (!result.modifiedCount) return false;
        await require("../models/Notification").create([{recipient:req.params.id,type:"SELLER_APPROVED",title:"Seller account approved",message:"Your store is ready. Add a product or import listings.",link:"/api/seller/products"}],{session});
        await Activity.create([{actor:req.session.user._id, summary:"Approved seller " + req.params.id}],{session});
        return true;
    });
    req.flash(approved ? "success" : "error", approved ? "Seller approved." : "This seller is no longer awaiting approval.");
    res.redirect("/api/admin/sellers");
});

router.post("/categories/rename", async (req,res) => {
    const name = value=>typeof value==="string" ? value.trim() : "";
    const from=name(req.body?.from),to=name(req.body?.to);
    if (!from || from.length>80 || !to || from===to || to.toLowerCase()==="all" || to.length>80) {
        req.flash("error","Enter two different, specific category names of up to 80 characters.");
        return res.redirect("/api/admin/products");
    }
    const result = await transact(async session=>{
        const coupons = await require("../models/Coupon").find({eligibleCategories:{$in:[from,to]}}).session(session);
        const merge = await Product.exists({category:to}).session(session);
        const broadens = coupons.some(c=>{
            const source = c.eligibleCategories.includes(from), target = c.eligibleCategories.includes(to);
            return !source || (merge && !target);
        });
        if (broadens) return {error:"This change would expand coupon eligibility. Review category rules on affected coupons before merging."};
        const updated = await Product.updateMany({category:from},{$set:{category:to}},{session});
        if (!updated.modifiedCount) return {error:"The source category is no longer available."};
        for (const coupon of coupons) {
            const categories=[...new Set(coupon.eligibleCategories.map(v=>v===from?to:v))];
            await require("../models/Coupon").updateOne({_id:coupon._id},{$set:{eligibleCategories:categories}},{session});
        }
        await Activity.create([{actor:req.session.user._id,summary:"Changed category from "+from+" to "+to+
            " on "+updated.modifiedCount+" listings and "+coupons.length+" coupons"}],{session});
        return {count:updated.modifiedCount};
    });
    require("../services/catalog").invalidateCategories();
    req.flash(result.error?"error":"success",result.error || result.count+" listings updated.");
    res.redirect("/api/admin/products");
});

// --- 1. Dashboard Routes ---
// Aggregates processed in controllers.renderDashboard:
// User.countDocuments()
// Order.countDocuments()
// recentOrders
router.get("/", controllers.redirectToDashboard);
router.get("/dashboard", controllers.renderDashboard);
router.get("/activity",controllers.renderActivity);

// --- 2. Product Management Routes ---
router.get("/products", controllers.renderProducts);
router.get("/products/:id/edit", catalog.render);
router.put("/products/:id", productPhotos, catalog.save, catalog.imageError);
const { listingAction } = require("../controllers/product");
router.post("/products/:id/archive", listingAction("archive"));
router.post("/products/:id/restore", listingAction("restore"));
router.delete("/products/:id", listingAction("delete"));

// --- 3. Order Management Routes ---
router.get("/orders", controllers.renderOrders);
router.get("/orders/:id", controllers.renderOrderDetail);
router.put("/orders/:id/status", controllers.updateOrderStatus);
router.post("/orders/:id/return-review", controllers.reviewOrderReturn);

// --- 4. User Management Routes ---
router.get("/users", controllers.renderUsers);
router.get("/users/:id/edit", controllers.renderEditUserForm);
router.put("/users/:id", avatar, controllers.updateUser);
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
router.use("/coupons",require("./coupons"));

module.exports = router;
