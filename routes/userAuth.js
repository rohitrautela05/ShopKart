const express = require("express");
const router = express.Router();
const multer = require("multer");
const { storage, uploadLimits } = require("../cloudConfig");
const upload = multer({ storage, limits: uploadLimits });
const controllers = require("../controllers/userAuth"); 
const { validateUser, redirectUrl } = require("../middleware/middleware");
const { authLimiter } = require("../utility/rateLimiter");

// --- Register Routes ---
router.route("/register")
    .get(controllers.renderRegisterForm)
    .post(authLimiter, upload.single('user[image]'), validateUser, controllers.registerUser);

// --- Login Routes ---
router.route("/login")
    .get(controllers.renderLoginForm)
    .post(authLimiter, redirectUrl, controllers.loginUser);

const google = require("../controllers/google");
router.post("/google", authLimiter, google.start);
router.get("/google/callback", redirectUrl, google.callback);

// --- Logout Route ---
router.post("/logout", controllers.logout);

module.exports = router;