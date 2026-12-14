const { Buyer, User } = require("../models/User");
const Order = require("../models/Order");
const express = require("express");
const router = express.Router({});
const multer = require("multer");
const cloudinary = require("cloudinary").v2;
const { storage, uploadLimits } = require("../cloudConfig");
const upload = multer({ storage, limits: uploadLimits });
const crypto = require("crypto");
const mongoose = require("mongoose");
const { isLoggedIn } = require("../middleware/middleware");
const { canCancelOrder, canReturnOrder, performOrderCancellation } = require("../utility/orderLifecycle");
const Product = require("../models/Product");
const notificationService = require("../utility/notifications");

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

router.get("/orders/:id/invoice.pdf", isLoggedIn, async (req, res) => {
    const order = mongoose.isObjectIdOrHexString(req.params.id) && await Order.findOne({
        _id:req.params.id, buyer:req.session.user._id
    }).populate("items.product", "title");
    if (!order) return res.sendStatus(404);
    const pdf = require("../services/invoice")(order);
    res.attachment("ShopKart-" + order._id + ".pdf");
    pdf.pipe(res);
    pdf.end();
});

// Buyer Order Cancellation
router.post("/orders/:id/cancel", isLoggedIn, async (req, res) => {
    const isJson = req.xhr || (req.headers.accept && req.headers.accept.includes("json"));
    try {
        const { id } = req.params;
        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            if (isJson) return res.status(400).json({ success: false, message: "Invalid order ID." });
            req.flash("error", "Invalid order ID.");
            return res.redirect("/api/user/orders");
        }

        const order = await Order.findById(id);
        if (!order) {
            if (isJson) return res.status(404).json({ success: false, message: "Order not found." });
            req.flash("error", "Order not found.");
            return res.redirect("/api/user/orders");
        }

        const buyerId = req.session.user._id.toString();
        if (order.buyer.toString() !== buyerId) {
            if (isJson) return res.status(403).json({ success: false, message: "Unauthorized: You can only cancel your own orders." });
            req.flash("error", "Unauthorized: You can only cancel your own orders.");
            return res.redirect("/api/user/orders");
        }

        const check = canCancelOrder(order);
        if (!check.allowed) {
            if (isJson) return res.status(400).json({ success: false, message: check.reason });
            req.flash("error", check.reason);
            return res.redirect("/api/user/orders");
        }

        const reason = (req.body.cancellationReason || req.body.reason)
            ? String(req.body.cancellationReason || req.body.reason).trim()
            : "Cancelled by buyer";

        await performOrderCancellation(order, { initiator: "buyer", reason });

        const shortId = String(order._id).slice(-8);
        const msg = `Order #${shortId} has been successfully cancelled.`;
        if (isJson) {
            return res.json({ success: true, message: msg, order });
        }
        req.flash("success", msg);
        return res.redirect("/api/user/orders");
    } catch (err) {
        console.error("Order Cancellation Error:", err);
        const msg = err.message || "Failed to cancel order.";
        if (isJson) return res.status(500).json({ success: false, message: msg });
        req.flash("error", msg);
        return res.redirect("/api/user/orders");
    }
});

// Buyer Return Request
router.post("/orders/:id/return", isLoggedIn, async (req, res) => {
    const isJson = req.xhr || (req.headers.accept && req.headers.accept.includes("json"));
    try {
        const { id } = req.params;
        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            if (isJson) return res.status(400).json({ success: false, message: "Invalid order ID." });
            req.flash("error", "Invalid order ID.");
            return res.redirect("/api/user/orders");
        }

        const order = await Order.findById(id);
        if (!order) {
            if (isJson) return res.status(404).json({ success: false, message: "Order not found." });
            req.flash("error", "Order not found.");
            return res.redirect("/api/user/orders");
        }

        const buyerId = req.session.user._id.toString();
        if (order.buyer.toString() !== buyerId) {
            if (isJson) return res.status(403).json({ success: false, message: "Unauthorized: You can only request returns for your own orders." });
            req.flash("error", "Unauthorized: You can only request returns for your own orders.");
            return res.redirect("/api/user/orders");
        }

        const check = canReturnOrder(order);
        if (!check.allowed) {
            if (isJson) return res.status(400).json({ success: false, message: check.reason });
            req.flash("error", check.reason);
            return res.redirect("/api/user/orders");
        }

        const reason = (req.body.returnReason || req.body.reason)
            ? String(req.body.returnReason || req.body.reason).trim()
            : "Product return requested by customer";

        order.returnStatus = "Return Requested";
        order.returnReason = reason;
        await order.save();

        const shortId = String(order._id).slice(-8);

        // Phase 10: In-App Notifications for Return Request
        try {
            // 1. Notify Buyer
            await notificationService.createNotification({
                recipient: buyerId,
                type: "RETURN_REQUESTED",
                title: `Return Requested (#${shortId})`,
                message: `Your return request for Order #${shortId} has been submitted and is currently being reviewed.`,
                link: "/api/user/orders",
                relatedOrder: order._id
            });

            // 2. Notify Admins
            await notificationService.notifyAdmins({
                type: "RETURN_REQUESTED",
                title: `New Return Request (#${shortId})`,
                message: `Customer requested a return for Order #${shortId}. Reason: "${reason}".`,
                link: `/api/admin/orders/${order._id}`,
                relatedOrder: order._id
            });

            // 3. Notify Sellers
            if (Array.isArray(order.items) && order.items.length > 0) {
                const productIds = order.items.map(it => it.product ? (it.product._id || it.product) : null).filter(Boolean);
                const prods = await Product.find({ _id: { $in: productIds } }).select("owner").lean();
                const sellerIds = Array.from(new Set(prods.map(p => p.owner ? p.owner.toString() : null).filter(Boolean)));

                for (const sId of sellerIds) {
                    await notificationService.createNotification({
                        recipient: sId,
                        type: "RETURN_REQUESTED",
                        title: `Return Requested (#${shortId})`,
                        message: `Customer requested a return for Order #${shortId} containing items from your store.`,
                        link: "/api/seller/customers",
                        relatedOrder: order._id
                    });
                }
            }
        } catch (notifErr) {
            console.error("[NOTIFICATION FAILURE] Return request notification error:", notifErr.message);
        }
        const msg = `Return request for Order #${shortId} has been submitted for review.`;
        if (isJson) {
            return res.json({ success: true, message: msg, order });
        }
        req.flash("success", msg);
        return res.redirect("/api/user/orders");
    } catch (err) {
        console.error("Order Return Request Error:", err);
        const msg = err.message || "Failed to submit return request.";
        if (isJson) return res.status(500).json({ success: false, message: msg });
        req.flash("error", msg);
        return res.redirect("/api/user/orders");
    }
});

module.exports = router;