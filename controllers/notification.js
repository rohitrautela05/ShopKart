const mongoose = require("mongoose");
const notificationService = require("../utility/notifications");
const { asyncWrapper } = require("../utility/wrapAsync");

// 1. Render Notifications Page (Buyer, Seller, Admin Activity Center)
module.exports.renderNotificationsPage = asyncWrapper(async (req, res) => {
    const userId = req.session.user && req.session.user._id;
    if (!userId) {
        req.flash("error", "Please sign in to view your notifications.");
        return res.redirect("/api/auth/login");
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const filter = (req.query.filter === "unread") ? "unread" : "all";

    const data = await notificationService.getUserNotifications(userId, {
        page,
        limit: 15,
        unreadOnly: filter === "unread"
    });

    res.render("notifications/index.ejs", {
        notifications: data.notifications || [],
        currentPage: data.currentPage,
        totalPages: data.totalPages,
        totalCount: data.totalCount,
        unreadCount: data.unreadCount,
        currentFilter: filter,
        currUser: req.session.user
    });
});

// 2. Mark Single Notification As Read
module.exports.markNotificationAsRead = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    const userId = req.session.user && req.session.user._id;
    const isJson = req.xhr || (req.headers.accept && req.headers.accept.includes("json"));

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        if (isJson) return res.status(400).json({ success: false, message: "Invalid notification ID." });
        req.flash("error", "Invalid notification ID.");
        return res.redirect("/api/notifications");
    }

    const success = await notificationService.markAsRead(id, userId);
    const unreadCount = await notificationService.getUnreadCount(userId);

    if (isJson) {
        return res.status(200).json({ success, message: success ? "Notification marked as read." : "Notification not found or access denied.", count: unreadCount, unreadCount });
    }

    const backUrl = req.headers.referer || "/api/notifications";
    return res.redirect(backUrl);
});

// 3. Mark All Notifications As Read
module.exports.markAllNotificationsAsRead = asyncWrapper(async (req, res) => {
    const userId = req.session.user && req.session.user._id;
    const isJson = req.xhr || (req.headers.accept && req.headers.accept.includes("json"));

    const modifiedCount = await notificationService.markAllAsRead(userId);

    if (isJson) {
        return res.status(200).json({ success: true, message: `Marked ${modifiedCount} notification(s) as read.`, count: 0, unreadCount: 0 });
    }

    req.flash("success", "All notifications marked as read.");
    const backUrl = req.headers.referer || "/api/notifications";
    return res.redirect(backUrl);
});

// 4. Get Unread Count API
module.exports.getUnreadNotificationCount = asyncWrapper(async (req, res) => {
    const userId = req.session.user && req.session.user._id;
    if (!userId) {
        return res.status(200).json({ count: 0, unreadCount: 0 });
    }

    const count = await notificationService.getUnreadCount(userId);
    return res.status(200).json({ count, unreadCount: count });
});
