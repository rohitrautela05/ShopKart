const { Buyer, User } = require("../models/User");
const Order = require("../models/Order");
const { OTP } = require("../utility/helper.js");
const express = require("express");
const router = express.Router({});
const multer = require("multer");
const cloudinary = require("cloudinary").v2;
const { storage } = require("../cloudConfig");
const upload = multer({ storage });
const crypto = require("crypto");
const { isLoggedIn } = require("../middleware/middleware");
const { otpLimiter } = require("../utility/rateLimiter");
const { sendPasswordResetEmail } = require("../utility/email");

// GET /api/user/profile - Get user profile
router.get("/profile", isLoggedIn, async (req, res, next) => {
    try {
        let currUser = req.session.user;
        let user = await User.findById(currUser._id).populate("products");
        
        res.render("user/Account/profile.ejs", { 
            user: user,
            currentUser: user 
        });
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to load profile");
        res.redirect("/api/products");
    }
});

// User Profile Edit Form
router.get("/profile/edit", isLoggedIn, async (req, res, next) => {
    try {
        let currUser = req.session.user;
        let user = await User.findById(currUser._id);
        res.render("user/Account/edit.ejs", { user });
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to load edit form");
        res.redirect("/api/user/profile");
    }
});

// PUT /api/user/profile - Update profile (Strictly whitelisted fields only, no role changes)
router.put("/profile", isLoggedIn, upload.single('user[image]'), async (req, res, next) => {
    try {
        const currUserId = req.session.user._id;
        const { name, email } = (req.body && req.body.user) ? req.body.user : {};

        let user = await User.findById(currUserId);
        if (!user) {
            req.flash("error", "User not found");
            return res.redirect("/api/auth/login");
        }

        // Whitelist editable fields - NEVER permit role changes or arbitrary field injection
        if (name && typeof name === "string" && name.trim()) {
            user.name = name.trim();
        }
        if (email && typeof email === "string" && email.trim()) {
            user.email = email.trim().toLowerCase();
        }

        if (req.file) {
            if (user.image && user.image.filename) {
                await cloudinary.uploader.destroy(user.image.filename);
            }
            user.image = {
                filename: req.file.filename,
                url: req.file.path
            };
        }

        await user.save();

        // Sync safe fields to session
        req.session.user.name = user.name;
        req.session.user.email = user.email;
        if (user.image) {
            req.session.user.image = user.image;
        }

        req.flash("success", "Profile updated successfully");
        res.redirect(`/api/user/profile`);
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to update profile: " + (err.message || ""));
        res.redirect("/api/user/profile/edit");
    }
});

// Render Change Password Form
router.get("/profile/change-password", isLoggedIn, async (req, res, next) => {
    try {
        let user = await User.findById(req.session.user._id);
        res.render("user/Account/changePassword.ejs", { user });
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to load password form");
        res.redirect("/api/user/profile");
    }
});

// Change Password for authenticated user
router.post("/profile", isLoggedIn, async (req, res, next) => {
    try {
        let user = await User.findById(req.session.user._id);
        let { oldPassword, newPassword, newPasswordAgain } = (req.body && req.body.user) ? req.body.user : {};

        if (!oldPassword || !newPassword || !newPasswordAgain) {
            req.flash("error", "All password fields are required");
            return res.redirect("/api/user/profile/change-password");
        }

        let isValid = await user.validatePassword(String(oldPassword));
        if (!isValid) {
            req.flash("error", "Current password is incorrect");
            return res.redirect("/api/user/profile/change-password");
        }

        if (newPassword.length < 6) {
            req.flash("error", "New password must be at least 6 characters long");
            return res.redirect("/api/user/profile/change-password");
        }

        if (newPassword !== newPasswordAgain) {
            req.flash("error", "New password confirmation does not match");
            return res.redirect("/api/user/profile/change-password");
        }

        user.password = newPassword;
        await user.save();

        req.flash("success", "Password changed successfully");
        return res.redirect("/api/user/profile");
    } catch (err) {
        console.error(err);
        req.flash("error", "Error changing password");
        return res.redirect("/api/user/profile/change-password");
    }
});

// Render Forgot Password Form
// Render Forgot Password Form
router.get("/profile/forgot-password", (req, res) => {
    res.render("user/Account/forgetPassword.ejs");
});

// Helper: Hash OTP using SHA-256 for secure storage
function hashResetOtp(otp) {
    return crypto.createHash("sha256").update(String(otp).trim()).digest("hex");
}

// Send Password Reset OTP to user email (Rate-limited, cryptographically secure, timing-safe, no user enumeration)
router.post("/profile/forgot-password", otpLimiter, async (req, res, next) => {
    try {
        let user;
        if (req.session.user && req.session.user._id) {
            user = await User.findById(req.session.user._id);
        } else if (req.body.user && (req.body.user.email || req.body.user.username)) {
            const query = req.body.user.email 
                ? { email: String(req.body.user.email).trim().toLowerCase() } 
                : { username: String(req.body.user.username).trim() };
            user = await User.findOne(query);
        }

        if (user) {
            // Generate cryptographically secure 6-digit numeric OTP
            const otp = crypto.randomInt(100000, 1000000).toString();
            user.resetOtpHash = hashResetOtp(otp);
            user.resetOtpExpiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 mins TTL
            user.resetOtpAttempts = 0;
            await user.save();

            req.session.resetUserId = user._id.toString();

            // Dispatch reset email using Brevo SMTP service
            await sendPasswordResetEmail(user.email, otp);
        }

        // Generic response to prevent account/email enumeration
        req.flash("success", "If an account exists, a 6-digit password reset code has been sent to the registered email.");
        return res.redirect("/api/user/profile/forgot-password");
    } catch (err) {
        console.error("Password reset dispatch error:", err.message);
        req.flash("error", "Failed to process password reset request.");
        return res.redirect("/api/user/profile/forgot-password");
    }
});

// Get Reset Password Form (Guarded: only accessible after successful OTP verification)
router.get("/profile/reset-password", (req, res) => {
    if (!req.session.resetOtpVerified) {
        req.flash("error", "Please verify your reset code before creating a new password.");
        return res.redirect("/api/user/profile/forgot-password");
    }
    res.render("user/Account/resetPassword.ejs");
});

// Verify Password Reset OTP (Enforces expiration, attempt limits, timing-safe compare, single-use)
router.post("/profile/reset-password", otpLimiter, async (req, res) => {
    try {
        const inputOtp = (req.body.user && req.body.user.otp) ? String(req.body.user.otp).trim() : "";

        const targetUserId = req.session.resetUserId || (req.session.user && req.session.user._id);
        if (!targetUserId) {
            req.flash("error", "No active password reset request found. Please request a new code.");
            return res.redirect("/api/user/profile/forgot-password");
        }

        const user = await User.findById(targetUserId);
        if (!user || !user.resetOtpHash || !user.resetOtpExpiresAt) {
            req.flash("error", "No active reset code found. Please request a new one.");
            return res.redirect("/api/user/profile/forgot-password");
        }

        // Expiration check
        if (Date.now() > user.resetOtpExpiresAt) {
            user.resetOtpHash = null;
            user.resetOtpExpiresAt = null;
            await user.save();
            req.flash("error", "Password reset code has expired. Please request a new one.");
            return res.redirect("/api/user/profile/forgot-password");
        }

        // Attempt limit check (Max 5 attempts)
        user.resetOtpAttempts = (user.resetOtpAttempts || 0) + 1;
        if (user.resetOtpAttempts > 5) {
            user.resetOtpHash = null;
            user.resetOtpExpiresAt = null;
            await user.save();
            req.flash("error", "Too many invalid attempts. This reset code has been invalidated. Please request a new code.");
            return res.redirect("/api/user/profile/forgot-password");
        }

        const inputHash = hashResetOtp(inputOtp);
        const expectedHash = user.resetOtpHash;
        const isMatch = (inputHash.length === expectedHash.length) && 
            crypto.timingSafeEqual(Buffer.from(inputHash), Buffer.from(expectedHash));

        if (isMatch) {
            req.session.resetOtpVerified = true;
            user.resetOtpHash = null; // Clear raw reset OTP so it cannot be re-verified
            await user.save();

            req.flash("success", "Code verified! Please enter your new password.");
            return res.redirect("/api/user/profile/reset-password");
        } else {
            await user.save();
            const remaining = 5 - user.resetOtpAttempts;
            req.flash("error", `Invalid code. ${remaining} attempt(s) remaining.`);
            return res.redirect("/api/user/profile/forgot-password");
        }
    } catch (err) {
        console.error("Reset OTP verification error:", err.message);
        req.flash("error", "Failed to verify reset code.");
        return res.redirect("/api/user/profile/forgot-password");
    }
});

// Change Password / Set New Password (Guarded by resetOtpVerified)
router.put("/profile/reset-password", otpLimiter, async (req, res) => {
    try {
        if (!req.session.resetOtpVerified) {
            req.flash("error", "Unauthorized: You must verify your reset code first.");
            return res.redirect("/api/user/profile/forgot-password");
        }

        const targetUserId = req.session.resetUserId || (req.session.user && req.session.user._id);
        if (!targetUserId) {
            req.flash("error", "Session expired. Please request a new reset code.");
            return res.redirect("/api/user/profile/forgot-password");
        }

        const { newPassword, newPasswordAgain } = (req.body && req.body.user) ? req.body.user : {};

        if (!newPassword || newPassword.length < 6) {
            req.flash("error", "New password must be at least 6 characters long.");
            return res.redirect("/api/user/profile/reset-password");
        }

        if (newPassword !== newPasswordAgain) {
            req.flash("error", "Passwords do not match.");
            return res.redirect("/api/user/profile/reset-password");
        }

        const user = await User.findById(targetUserId);
        if (!user) {
            req.flash("error", "User account not found.");
            return res.redirect("/api/auth/login");
        }

        user.password = newPassword; // Automatically hashed via pre-save hook with bcrypt
        user.resetOtpHash = null;
        user.resetOtpExpiresAt = null;
        user.resetOtpAttempts = 0;
        await user.save();

        // Invalidate reset session state completely
        delete req.session.resetOtpVerified;
        delete req.session.resetUserId;

        req.flash("success", "Password successfully updated! Please log in with your new password.");
        return res.redirect("/api/auth/login");
    } catch (err) {
        console.error("Password reset update error:", err.message);
        req.flash("error", "Failed to update password: " + (err.message || ""));
        return res.redirect("/api/user/profile/reset-password");
    }
});

// My Orders
router.get("/orders", isLoggedIn, async (req, res) => {
    try {
        const user = await User.findById(req.session.user._id)
            .populate({
                path: "orders",
                populate: {
                    path: "items.product"
                }
            });

        const orders = (user && user.orders) ? user.orders : [];

        res.render("user/Account/orders", {
            orders: orders
        });
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to load orders");
        res.redirect("/api/user/profile");
    }
});

module.exports = router;