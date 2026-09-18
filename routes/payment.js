const express = require("express");
const router = express.Router();
const controllers = require("../controllers/payment");
const { isLoggedIn, isBuyer } = require("../middleware/middleware");

// Enforce login and buyer permissions on all payment & checkout endpoints
router.use(isLoggedIn, isBuyer);

// 1. Render Checkout Page
router.get("/", controllers.renderCheckoutPage);
router.get("/checkout", controllers.renderCheckoutPage);

// 2. Buy Now Trigger
router.get("/buy/:id", controllers.buyNow);
router.post("/buy/:id", controllers.buyNow);

// 3. Coupon Application & Removal
router.post("/coupon/apply", controllers.applyCoupon);
router.post("/coupon/remove", controllers.removeCoupon);

// 4. Process Simulated Payment & Create Order
router.post("/process", controllers.processPayment);

// 5. Order Confirmation Page
router.get("/confirmation/:orderId", controllers.renderConfirmationPage);

module.exports = router;