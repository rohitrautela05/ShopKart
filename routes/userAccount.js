const { User } = require("../models/User");
const express = require("express");
const router = express.Router({});
const { avatar } = require("../cloudConfig");
const { isLoggedIn } = require("../middleware/middleware");



// GET /api/user/profile - Get user profile
router.get("/profile", isLoggedIn, async (req, res, next) => {
    try {
        let currUser = req.session.user;
        let user = await User.findById(currUser._id).select("name username email image role googleId password");
        
        res.render("user/Account/profile.ejs", { 
            hasPassword: !!user.password,
            user: user,
            currentUser: user 
        });
    } catch (err) {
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
        req.flash("error", "Failed to load edit form");
        res.redirect("/api/user/profile");
    }
});

// PUT /api/user/profile - Update profile (Strictly whitelisted fields only, no role changes)
router.put("/profile", isLoggedIn, avatar, async (req, res, next) => {
    try {
        const user = await require("../services/accounts").edit(req.session.user,req.session.user._id,req.body?.user,req.file,false,req.body?.revision);
        Object.assign(req.session.user,{name:user.name,email:user.email,...(user.image && {image:user.image})});
        req.flash("success", "Profile updated successfully");
        res.redirect(`/api/user/profile`);
    } catch (err) {
        req.flash("error",err.code===11000?"That email is already registered.":err instanceof require("../services/accounts").AccountError?err.message:"Check your details and photo, then try again.");
        res.redirect("/api/user/profile/edit");
    }
});

// Render Change Password Form
router.get("/profile/change-password", isLoggedIn, async (req, res, next) => {
    try {
        const user = await User.findById(req.session.user._id).select("password");
        if (!user?.password) {
            req.flash("error","This account uses Google sign-in.");
            return res.redirect("/api/user/profile");
        }
        res.render("user/Account/changePassword.ejs");
    } catch (err) {
        req.flash("error", "Failed to load password form");
        res.redirect("/api/user/profile");
    }
});

// Change Password for authenticated user
router.post("/profile", isLoggedIn, require("../utility/rateLimiter").passwordLimiter, async (req, res, next) => {
    try {
        let user = await User.findById(req.session.user._id);
        let { oldPassword, newPassword, newPasswordAgain } = (req.body && req.body.user) ? req.body.user : {};

        if (![oldPassword,newPassword,newPasswordAgain].every(value=>typeof value==="string" && value)) {
            req.flash("error", "All password fields are required");
            return res.redirect("/api/user/profile/change-password");
        }

        let isValid = await user.validatePassword(String(oldPassword));
        if (!isValid) {
            req.flash("error", "Current password is incorrect");
            return res.redirect("/api/user/profile/change-password");
        }

        if (newPassword.length < 6 || Buffer.byteLength(newPassword,"utf8")>72) {
            req.flash("error", "Use at least 6 characters and up to 72 bytes.");
            return res.redirect("/api/user/profile/change-password");
        }

        if (newPassword !== newPasswordAgain) {
            req.flash("error", "New password confirmation does not match");
            return res.redirect("/api/user/profile/change-password");
        }

        user.password = newPassword;
        user.sessionVersion = (user.sessionVersion || 0)+1;
        await user.save();
        const current = {...req.session.user,sessionVersion:user.sessionVersion};
        await new Promise((resolve,reject)=>req.session.regenerate(err=>err?reject(err):resolve()));
        req.session.user=current;

        req.flash("success", "Password changed successfully");
        return res.redirect("/api/user/profile");
    } catch (err) {
        req.flash("error", "Error changing password");
        return res.redirect("/api/user/profile/change-password");
    }
});

const orders = require("../controllers/orders");
router.use("/orders",isLoggedIn,require("../middleware/middleware").isBuyer);
router.get("/orders",orders.history);
router.get("/orders/:id/invoice.pdf",orders.invoice);
router.post("/orders/:id/cancel",orders.cancel);
router.post("/orders/:id/return",orders.requestReturn);

module.exports = router;
