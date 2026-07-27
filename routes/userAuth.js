const express = require("express");
const router = express.Router();
const multer = require("multer");
const { storage } = require("../cloudConfig");
const upload = multer({ storage });
const controllers = require("../controllers/userAuth"); 
const { validateUser, redirectUrl } = require("../middleware/middleware");

// --- Register Routes ---
router.route("/register")
    .get(controllers.renderRegisterForm)
    .post(upload.single('user[image]'), validateUser, controllers.registerUser);

// --- Login Routes ---
router.route("/login")
    .get(controllers.renderLoginForm)
    // NOTE: If using Passport.js, add passport.authenticate('local', { failureRedirect: '/login', failureFlash: true }) before your controller
    .post(redirectUrl, controllers.loginUser);

// --- Logout Route ---
router.post("/logout", controllers.logout);

module.exports = router;