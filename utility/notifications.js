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
            console.warn("[NOTIFICATION] Invalid recipient skipped.");
            return null;
        }

        if (!Notification.notificationTypes.includes(type)) {
            console.warn("[NOTIFICATION] Unsupported notification type skipped.");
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
        console.error("[NOTIFICATION FAILURE] Failed to create notification.");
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
        console.error("[NOTIFICATION FAILURE] Bulk notification creation failed.");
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
        console.error("[NOTIFICATION FAILURE] Failed to notify admins.");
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

    return Boolean(await readOne(notificationId,userId));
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
async function getUserNotifications(userId, {page=1,limit=15,unreadOnly=false,types,unreadCount}={}) {
    if (!mongoose.isObjectIdOrHexString(userId) || mongoose.connection.readyState!==1) {
        return {notifications:[],totalCount:0,unreadCount:0,totalPages:1,currentPage:1,limit:15};
    }
    const filter={recipient:userId};
    if (unreadOnly) filter.isRead=false;
    if (types?.length) filter.type={$in:types};
    const safeLimit=Math.min(50,Math.max(1,Number.parseInt(limit,10)||15));
    const unread=unreadCount ?? await getUnreadCount(userId);
    const totalCount=unreadOnly && !types?.length ? unread : await Notification.countDocuments(filter);
    const totalPages=Math.max(1,Math.ceil(totalCount/safeLimit));
    const currentPage=Math.min(totalPages,Math.max(1,Number.parseInt(page,10)||1));
    const notifications=await Notification.find(filter).select("-recipient")
        .sort({createdAt:-1,_id:-1}).skip((currentPage-1)*safeLimit).limit(safeLimit).lean();
    return {notifications,totalCount,unreadCount:unread,totalPages,currentPage,limit:safeLimit};
}

const topics={
    orders:["NEW_SELLER_ORDER","ORDER_PLACED","ORDER_PACKED","ORDER_SHIPPED","ORDER_DELIVERED","ORDER_CANCELLED"],
    returns:["RETURN_REQUESTED","RETURN_APPROVED","RETURN_REJECTED","REFUND_PROCESSED"],
    stock:["PRICE_DROP","BACK_IN_STOCK","LOW_STOCK","OUT_OF_STOCK"],
    account:["SELLER_APPROVED","ADMIN_ALERT"]
};

// Never follow arbitrary stored URLs, Referer or form targets. Destination routes also check ownership.
function destination(row,role) {
    const order=row.relatedOrder,product=row.relatedProduct;
    if (mongoose.isObjectIdOrHexString(product) && topics.stock.includes(row.type)) {
        if (role==="buyer") return "/api/products/"+product;
        if (role==="seller") return "/api/seller/products/"+product+"/edit";
    }
    if (mongoose.isObjectIdOrHexString(order)) {
        if (role==="buyer") return "/api/payment/confirmation/"+order;
        if (role==="seller") return "/api/seller/orders?q="+order;
        if (role==="admin") return "/api/admin/orders/"+order;
    }
    // Older alerts may have only a link. Only known in-app pages can be opened.
    const allowed={
        buyer:["/api/user/orders","/api/wishlist","/api/products","/api/user/profile"],
        seller:["/api/seller/products","/api/seller/orders","/api/seller/dashboard"],
        admin:["/api/admin/orders","/api/admin/dashboard","/api/admin/sellers","/api/admin/products"]
    };
    return allowed[role]?.includes(row.link) ? row.link : null;
}

async function readOne(id,recipient) {
    if (![id,recipient].every(mongoose.isObjectIdOrHexString)) return null;
    return Notification.findOneAndUpdate({_id:id,recipient},{$set:{isRead:true}},{new:true})
        .select("type relatedOrder relatedProduct link").lean();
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
        console.error("[NOTIFICATION CLEANUP] Failed.");
        return 0;
    }
}

module.exports = {
    createNotification,
    createNotifications,
    notifyAdmins,
    markAsRead, readOne, topics, destination,
    markAllAsRead,
    getUnreadCount,
    getUserNotifications,
    cleanupOldNotifications
};
