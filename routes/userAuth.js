const express = require("express");
const router = express.Router();
const multer = require("multer");
const { storage } = require("../cloudConfig");
const upload = multer({ storage });
const controllers = require("../controllers/userAuth"); 
const { validateUser, redirectUrl } = require("../middleware/middleware");
const { authLimiter, otpLimiter } = require("../utility/rateLimiter");

// --- Register Routes ---
router.route("/register")
    .get(controllers.renderRegisterForm)
    .post(authLimiter, upload.single('user[image]'), validateUser, controllers.registerUser);

// --- Email Verification Routes ---
router.route("/verify-email")
    .get(controllers.renderVerifyEmailForm)
    .post(otpLimiter, controllers.verifyEmail);

router.post("/verify-email/resend", otpLimiter, controllers.resendVerificationOtp);

// --- Login Routes ---
router.route("/login")
    .get(controllers.renderLoginForm)
    .post(authLimiter, redirectUrl, controllers.loginUser);

// --- Logout Route ---
router.post("/logout", controllers.logout);

module.exports = router;