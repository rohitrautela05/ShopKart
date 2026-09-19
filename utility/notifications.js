const mongoose = require("mongoose");
const Notification = require("../models/Notification");
const { User } = require("../models/User");

/**
 * Creates a single notification defensively.
 * Wrapped in try/catch to ensure failure isolation from commerce workflows.
 * 
 * @param {Object} data 
 * @returns {Promise<Object|null>} Created notification or null if failed
 */
async function createNotification({
    recipient,
    type,
    title,
    message,
    link = "",
    relatedOrder = null,
    relatedProduct = null
}) {
    if (mongoose.connection.readyState !== 1) {
        return null;
    }
    try {
        if (!recipient || !mongoose.Types.ObjectId.isValid(recipient)) {
            console.warn("[NOTIFICATION] Invalid recipient ObjectId skipped:", recipient);
            return null;
        }

        if (!Notification.notificationTypes.includes(type)) {
            console.warn("[NOTIFICATION] Unsupported notification type skipped:", type);
            return null;
        }

        const sanitizedTitle = String(title || "").trim().slice(0, 150);
        const sanitizedMessage = String(message || "").trim().slice(0, 500);
        const sanitizedLink = String(link || "").trim().slice(0, 200);

        if (!sanitizedTitle || !sanitizedMessage) {
            console.warn("[NOTIFICATION] Missing title or message for notification.");
            return null;
        }

        const notification = new Notification({
            recipient: new mongoose.Types.ObjectId(recipient),
            type,
            title: sanitizedTitle,
            message: sanitizedMessage,
            link: sanitizedLink,
            relatedOrder: relatedOrder && mongoose.Types.ObjectId.isValid(relatedOrder) ? new mongoose.Types.ObjectId(relatedOrder) : null,
            relatedProduct: relatedProduct && mongoose.Types.ObjectId.isValid(relatedProduct) ? new mongoose.Types.ObjectId(relatedProduct) : null
        });

        return await notification.save();
    } catch (err) {
        console.error("[NOTIFICATION FAILURE] Failed to create notification:", err.message);
        return null; // Do not disrupt primary business operations
    }
}

/**
 * Creates multiple notifications in bulk with failure isolation.
 * 
 * @param {Array<Object>} items 
 * @returns {Promise<Array>} Created notifications
 */
async function createNotifications(items) {
    if (mongoose.connection.readyState !== 1) return [];
    if (!Array.isArray(items) || items.length === 0) return [];
    try {
        const validDocs = [];
        for (const item of items) {
            if (
                item &&
                item.recipient &&
                mongoose.Types.ObjectId.isValid(item.recipient) &&
                Notification.notificationTypes.includes(item.type)
            ) {
                validDocs.push({
                    recipient: new mongoose.Types.ObjectId(item.recipient),
                    type: item.type,
                    title: String(item.title || "").trim().slice(0, 150),
                    message: String(item.message || "").trim().slice(0, 500),
                    link: String(item.link || "").trim().slice(0, 200),
                    relatedOrder: item.relatedOrder && mongoose.Types.ObjectId.isValid(item.relatedOrder) ? new mongoose.Types.ObjectId(item.relatedOrder) : null,
                    relatedProduct: item.relatedProduct && mongoose.Types.ObjectId.isValid(item.relatedProduct) ? new mongoose.Types.ObjectId(item.relatedProduct) : null,
                    isRead: false
                });
            }
        }

        if (validDocs.length === 0) return [];
        return await Notification.insertMany(validDocs, { ordered: false });
    } catch (err) {
        console.error("[NOTIFICATION FAILURE] Bulk notification creation failed:", err.message);
        return [];
    }
}

/**
 * Notifies all platform administrators about a high-priority event.
 * 
 * @param {Object} data 
 * @returns {Promise<number>} Number of admins notified
 */
async function notifyAdmins({ type = "ADMIN_ALERT", title, message, link = "", relatedOrder = null, relatedProduct = null }) {
    if (mongoose.connection.readyState !== 1) return 0;
    try {
        const admins = await User.find({ role: "admin" }).select("_id").lean();
        if (!admins || admins.length === 0) return 0;

        const adminNotifications = admins.map(admin => ({
            recipient: admin._id,
            type,
            title,
            message,
            link,
            relatedOrder,
            relatedProduct
        }));

        await createNotifications(adminNotifications);
        return admins.length;
    } catch (err) {
        console.error("[NOTIFICATION FAILURE] Failed to notify admins:", err.message);
        return 0;
    }
}

/**
 * Marks an individual notification as read.
 * Enforces recipient ownership to prevent IDOR attacks.
 * 
 * @param {string|ObjectId} notificationId 
 * @param {string|ObjectId} userId 
 * @returns {Promise<boolean>}
 */
async function markAsRead(notificationId, userId) {
    if (mongoose.connection.readyState !== 1) return false;
    if (!notificationId || !userId) return false;
    if (!mongoose.Types.ObjectId.isValid(notificationId) || !mongoose.Types.ObjectId.isValid(userId)) {
        return false;
    }

    const result = await Notification.updateOne(
        { _id: new mongoose.Types.ObjectId(notificationId), recipient: new mongoose.Types.ObjectId(userId) },
        { $set: { isRead: true } }
    );

    return result.modifiedCount > 0 || result.matchedCount > 0;
}

/**
 * Marks all notifications for a given user as read.
 * 
 * @param {string|ObjectId} userId 
 * @returns {Promise<number>} Number of notifications modified
 */
async function markAllAsRead(userId) {
    if (mongoose.connection.readyState !== 1) return 0;
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return 0;

    const result = await Notification.updateMany(
        { recipient: new mongoose.Types.ObjectId(userId), isRead: false },
        { $set: { isRead: true } }
    );

    return result.modifiedCount || 0;
}

/**
 * Retrieves the count of unread notifications for a user.
 * 
 * @param {string|ObjectId} userId 
 * @returns {Promise<number>}
 */
async function getUnreadCount(userId) {
    if (mongoose.connection.readyState !== 1) return 0;
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return 0;

    try {
        return await Notification.countDocuments({
            recipient: new mongoose.Types.ObjectId(userId),
            isRead: false
        });
    } catch {
        return 0;
    }
}

/**
 * Retrieves paginated notifications for a user.
 * 
 * @param {string|ObjectId} userId 
 * @param {Object} options 
 * @returns {Promise<Object>}
 */
async function getUserNotifications(userId, { page = 1, limit = 15, unreadOnly = false } = {}) {
    if (mongoose.connection.readyState !== 1) {
        return { notifications: [], totalCount: 0, unreadCount: 0, totalPages: 0, currentPage: 1, limit: 15 };
    }
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
        return { notifications: [], totalCount: 0, unreadCount: 0, totalPages: 0, currentPage: 1 };
    }

    const userObjId = new mongoose.Types.ObjectId(userId);
    const filter = { recipient: userObjId };
    if (unreadOnly) {
        filter.isRead = false;
    }

    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 15));
    const skip = (safePage - 1) * safeLimit;

    const [totalCount, unreadCount, notifications] = await Promise.all([
        Notification.countDocuments(filter),
        Notification.countDocuments({ recipient: userObjId, isRead: false }),
        Notification.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(safeLimit)
            .lean()
    ]);

    const totalPages = Math.ceil(totalCount / safeLimit) || 1;

    return {
        notifications,
        totalCount,
        unreadCount,
        totalPages,
        currentPage: safePage,
        limit: safeLimit
    };
}

/**
 * Notification retention cleanup: removes read notifications older than `daysToKeep`.
 * Never deletes unread notifications.
 * 
 * @param {Object} options 
 * @returns {Promise<number>} Number of deleted records
 */
async function cleanupOldNotifications({ daysToKeep = 90 } = {}) {
    if (mongoose.connection.readyState !== 1) return 0;
    try {
        const cutoffDate = new Date(Date.now() - daysToKeep * 24 * 60 * 60 * 1000);
        const result = await Notification.deleteMany({
            isRead: true,
            createdAt: { $lt: cutoffDate }
        });
        return result.deletedCount || 0;
    } catch (err) {
        console.error("[NOTIFICATION CLEANUP] Failed:", err.message);
        return 0;
    }
}

module.exports = {
    createNotification,
    createNotifications,
    notifyAdmins,
    markAsRead,
    markAllAsRead,
    getUnreadCount,
    getUserNotifications,
    cleanupOldNotifications
};
