const express = require("express");
const router = express.Router();
const controllers = require("../controllers/payment");
const { isLoggedIn, isBuyer } = require("../middleware/middleware");

// Enforce login and buyer permissions on all payment & checkout endpoints
router.use(isLoggedIn, isBuyer);

// 1. Render Checkout Page
router.get("/", controllers.renderCheckoutPage);
router.get("/checkout", controllers.renderCheckoutPage);

router.get("/delivery/:pin", (req,res) => {
    const {pin} = req.params;
    if (!/^[1-9][0-9]{5}$/.test(pin)) return res.status(400).json({days:null,message:"Enter a six-digit PIN."});
    const map = (process.env.DELIVERY_DAYS || "").split(",").map(pair => pair.trim().split(":"));
    const days = Number(map.find(([code]) => code === pin)?.[1]);
    res.json({days:Number.isInteger(days) && days > 0 ? days : null});
});

// 2. Buy Now Trigger
router.get("/buy/:id", (req,res) => res.redirect("/api/products/" + encodeURIComponent(req.params.id)));
router.post("/buy/:id", controllers.buyNow);

// 3. Coupon Application & Removal
router.post("/coupon/apply", controllers.applyCoupon);
router.post("/coupon/remove", controllers.removeCoupon);

// 4. Process Simulated Payment & Create Order
router.post("/process", controllers.processPayment);

// 5. Order Confirmation Page
router.get("/confirmation/:orderId", controllers.renderConfirmationPage);

module.exports = router;