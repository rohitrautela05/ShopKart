const mongoose = require("mongoose");
const Product = require("../models/Product");
const Order = require("../models/Order");
const { User, Buyer, Seller } = require("../models/User");
const Review = require("../models/Reviews");
const Cart = require("../models/Cart");
const Wishlist = require("../models/Wishlist");
const Coupon = require("../models/Coupon");
const cloudinary = require("cloudinary").v2;
const { asyncWrapper } = require("../utility/wrapAsync");
const { performOrderCancellation, performReturnApproval, performReturnRejection } = require("../utility/orderLifecycle");
const notificationService = require("../utility/notifications");

// Helper: Escape special regex characters to prevent ReDoS
function escapeRegex(text) {
    if (!text || typeof text !== "string") return "";
    return text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
}

// Helper: Build query string while omitting page
function buildQueryString(queryParams) {
    const params = { ...queryParams };
    delete params.page;
    const searchParams = new URLSearchParams();
    for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== "") {
            searchParams.set(key, val);
        }
    }
    const str = searchParams.toString();
    return str ? `?${str}&` : "?";
}

// ==========================================
// 1. DASHBOARD & REDIRECTS
// ==========================================

module.exports.redirectToDashboard = (req, res) => {
    return res.redirect("/api/admin/dashboard");
};

module.exports.renderDashboard = asyncWrapper(async (req, res) => {
    // 1. Core KPIs
    const [
        totalUsers,
        totalSellers,
        totalBuyers,
        totalProducts,
        totalOrders,
        stockAgg,
        salesAgg,
        recentOrders,
        topProducts,
        ordersByStatusAgg,
        paymentStatusAgg,
        totalCoupons,
        activeCoupons
    ] = await Promise.all([
        User.countDocuments(),
        User.countDocuments({ role: "seller" }),
        User.countDocuments({ role: "buyer" }),
        Product.countDocuments(),
        Order.countDocuments(),
        Product.aggregate([{ $group: { _id: null, totalStock: { $sum: "$stock" } } }]),
        Order.aggregate([
            { $match: { paymentStatus: "Paid" } },
            { $group: { _id: null, totalSales: { $sum: "$totalAmount" } } }
        ]),
        Order.find()
            .sort({ createdAt: -1 })
            .limit(6)
            .populate("buyer", "name username email")
            .populate("items.product", "title price image")
            .lean(),
        Product.find()
            .sort({ sold: -1 })
            .limit(5)
            .populate("owner", "name username email")
            .lean(),
        Order.aggregate([
            { $group: { _id: "$orderStatus", count: { $sum: 1 } } }
        ]),
        Order.aggregate([
            { $group: { _id: "$paymentStatus", count: { $sum: 1 } } }
        ]),
        Coupon.countDocuments(),
        Coupon.countDocuments({ active: true, $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] })
    ]);

    const stocks = (stockAgg && stockAgg.length > 0) ? (stockAgg[0].totalStock || 0) : 0;
    const totalSales = (salesAgg && salesAgg.length > 0) ? (salesAgg[0].totalSales || 0) : 0;

    // Order status map
    const orderStatusCounts = {
        Placed: 0,
        Packed: 0,
        Shipped: 0,
        Delivered: 0,
        Cancelled: 0
    };
    if (Array.isArray(ordersByStatusAgg)) {
        for (const item of ordersByStatusAgg) {
            if (item._id && orderStatusCounts[item._id] !== undefined) {
                orderStatusCounts[item._id] = item.count;
            }
        }
    }

    // Payment status map
    const paymentStatusCounts = {
        Paid: 0,
        Pending: 0,
        Failed: 0
    };
    if (Array.isArray(paymentStatusAgg)) {
        for (const item of paymentStatusAgg) {
            if (item._id && paymentStatusCounts[item._id] !== undefined) {
                paymentStatusCounts[item._id] = item.count;
            }
        }
    }

    // Top sellers based on active seller products sold
    const topSellersAgg = await Product.aggregate([
        { $group: { _id: "$owner", totalUnitsSold: { $sum: "$sold" }, productCount: { $sum: 1 } } },
        { $sort: { totalUnitsSold: -1 } },
        { $limit: 5 }
    ]);
    const sellerIds = topSellersAgg.map(s => s._id).filter(Boolean);
    const sellersData = await User.find({ _id: { $in: sellerIds } }).select("name username email image").lean();
    const sellerMap = new Map(sellersData.map(u => [String(u._id), u]));

    const topSellers = topSellersAgg.map(s => ({
        seller: sellerMap.get(String(s._id)) || { name: "Unknown", username: "unknown" },
        totalUnitsSold: s.totalUnitsSold || 0,
        productCount: s.productCount || 0
    }));

    // Pending orders count
    const pendingOrders = orderStatusCounts.Placed + (paymentStatusCounts.Pending || 0);

    res.render("admin/dashboard.ejs", {
        currentTab: "dashboard",
        totalUsers,
        totalSellers,
        totalBuyers,
        totalProducts,
        totalOrders,
        stocks,
        totalSales,
        pendingOrders,
        totalCoupons: totalCoupons || 0,
        activeCoupons: activeCoupons || 0,
        recentOrders: recentOrders || [],
        topProducts: topProducts || [],
        topSellers: topSellers || [],
        orderStatusCounts,
        paymentStatusCounts
    });
});

// ==========================================
// 2. PRODUCT MANAGEMENT
// ==========================================

module.exports.renderProducts = asyncWrapper(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const filter = {};
    const { search, category, stockStatus, sort } = req.query;

    // 1. Text Search
    if (search && typeof search === "string" && search.trim()) {
        const safeSearch = escapeRegex(search.trim().slice(0, 100));
        filter.$or = [
            { title: { $regex: safeSearch, $options: "i" } },
            { description: { $regex: safeSearch, $options: "i" } },
            { category: { $regex: safeSearch, $options: "i" } }
        ];
    }

    // 2. Category Filter
    if (category && typeof category === "string" && category.trim() && category !== "all") {
        filter.category = category.trim();
    }

    // 3. Stock Status Filter
    if (stockStatus === "inStock") {
        filter.stock = { $gt: 5 };
    } else if (stockStatus === "lowStock") {
        filter.stock = { $gt: 0, $lte: 5 };
    } else if (stockStatus === "outOfStock") {
        filter.stock = { $lte: 0 };
    }

    // 4. Sorting
    let sortObj = { createdAt: -1 };
    if (sort === "price_asc") sortObj = { price: 1 };
    else if (sort === "price_desc") sortObj = { price: -1 };
    else if (sort === "sold") sortObj = { sold: -1 };
    else if (sort === "stock_asc") sortObj = { stock: 1 };
    else if (sort === "stock_desc") sortObj = { stock: -1 };

    const [totalProducts, products, availableCategories] = await Promise.all([
        Product.countDocuments(filter),
        Product.find(filter)
            .populate("owner", "name username email")
            .sort(sortObj)
            .skip(skip)
            .limit(limit)
            .lean(),
        Product.distinct("category")
    ]);

    const totalPages = Math.ceil(totalProducts / limit) || 1;
    const paginationBase = `/api/admin/products${buildQueryString(req.query)}`;

    res.render("admin/products/index.ejs", {
        recentActivity: await require("../models/Activity").find().sort({at:-1}).limit(20).populate("actor","username").lean(),
        currentTab: "products",
        products: products || [],
        currentPage: page,
        totalPages,
        totalProducts,
        limit,
        searchQuery: search || "",
        selectedCategory: category || "all",
        selectedStockStatus: stockStatus || "all",
        selectedSort: sort || "newest",
        availableCategories: (availableCategories || []).filter(c => c && typeof c === "string").sort(),
        paginationBase
    });
});

module.exports.renderEditProductForm = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid product ID.");
        return res.redirect("/api/admin/products");
    }

    const product = await Product.findById(id).populate("owner", "name username email");
    if (!product) {
        req.flash("error", "Product not found.");
        return res.redirect("/api/admin/products");
    }

    const availableCategories = await Product.distinct("category");

    res.render("admin/products/edit.ejs", {
        currentTab: "products",
        product,
        availableCategories: (availableCategories || []).filter(Boolean).sort()
    });
});

module.exports.updateProduct = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid product ID.");
        return res.redirect("/api/admin/products");
    }

    const product = await Product.findById(id);
    if (!product) {
        req.flash("error", "Product not found.");
        return res.redirect("/api/admin/products");
    }

    const { title, description, price, stock, category, discountPercentage } = req.body.product || {};

    if (!title || !description || price === undefined || stock === undefined || !category) {
        req.flash("error", "All product fields are required.");
        return res.redirect(`/api/admin/products/${id}/edit`);
    }

    const parsedPrice = Number(price);
    const parsedStock = Number(stock);
    const parsedDiscount = Number(discountPercentage) || 0;

    if (isNaN(parsedPrice) || parsedPrice < 0 || isNaN(parsedStock) || parsedStock < 0) {
        req.flash("error", "Price and stock must be non-negative numbers.");
        return res.redirect(`/api/admin/products/${id}/edit`);
    }

    product.title = String(title).trim();
    product.description = String(description).trim();
    product.price = parsedPrice;
    const wasEmpty = product.stock === 0;
    const change = parsedStock - product.stock;
    if (change) {
        product.$where = {stock:product.stock};
        const record = await Product.findById(product._id).select("+movements");
        product.movements = [...(record.movements || []), {at:new Date(), reason:"Admin edit", change}].slice(-50);
    }
    product.stock = parsedStock;
    product.category = String(category).trim();
    product.discountPercentage = Math.min(100, Math.max(0, parsedDiscount));

    // Handle replacement images
    if (req.files && req.files.length > 0) {
        if (product.image && product.image.length > 0) {
            for (let img of product.image) {
                if (img && img.filename) {
                    await cloudinary.uploader.destroy(img.filename).catch(() => {});
                }
            }
        }
        product.image = req.files.map(file => ({
            filename: file.filename || file.public_id || file.originalname,
            url: file.path || file.url || file.secure_url
        }));
    }

    await product.save();
    if (wasEmpty && product.stock > 0) await require("../services/catalog").notifyRestock(product).catch(console.error);
    req.flash("success", `Product "${product.title}" updated successfully.`);
    return res.redirect("/api/admin/products");
});

module.exports.deleteProduct = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid product ID.");
        return res.redirect("/api/admin/products");
    }

    const product = await Product.findById(id);
    if (!product) {
        req.flash("error", "Product not found.");
        return res.redirect("/api/admin/products");
    }

    // 1. Clean up Cloudinary images
    if (product.image && product.image.length > 0) {
        for (let img of product.image) {
            if (img && img.filename) {
                await cloudinary.uploader.destroy(img.filename).catch(() => {});
            }
        }
    }

    // 2. Delete associated reviews
    if (product.reviews && product.reviews.length > 0) {
        await Review.deleteMany({ _id: { $in: product.reviews } });
    }

    // 3. Pull product references from active Carts & Wishlists
    await Cart.updateMany({ "items.product": id }, { $pull: { items: { product: id } } });
    await Cart.updateMany({ items: id }, { $pull: { items: id } });
    await Wishlist.updateMany({ items: id }, { $pull: { items: id } });

    // 4. Remove from seller's product catalog
    if (product.owner) {
        await Seller.findByIdAndUpdate(product.owner, { $pull: { products: id } }).catch(() => {});
    }

    await Product.findByIdAndDelete(id);

    req.flash("success", `Product "${product.title}" deleted successfully.`);
    return res.redirect("/api/admin/products");
});

// ==========================================
// 3. ORDER MANAGEMENT
// ==========================================

module.exports.renderOrders = asyncWrapper(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const filter = {};
    const { search, orderStatus, paymentStatus, paymentMethod } = req.query;

    // Status Filters
    if (orderStatus && orderStatus !== "all") {
        filter.orderStatus = orderStatus;
    }
    if (paymentStatus && paymentStatus !== "all") {
        filter.paymentStatus = paymentStatus;
    }
    if (paymentMethod && paymentMethod !== "all") {
        filter.paymentMethod = paymentMethod;
    }

    // Search by Order ID or buyer details
    if (search && typeof search === "string" && search.trim()) {
        const trimmed = search.trim();
        if (mongoose.Types.ObjectId.isValid(trimmed)) {
            filter._id = trimmed;
        } else {
            const safeSearch = escapeRegex(trimmed);
            const matchingBuyers = await User.find({
                $or: [
                    { name: { $regex: safeSearch, $options: "i" } },
                    { username: { $regex: safeSearch, $options: "i" } },
                    { email: { $regex: safeSearch, $options: "i" } }
                ]
            }).select("_id").lean();
            const buyerIds = matchingBuyers.map(b => b._id);
            filter.buyer = { $in: buyerIds };
        }
    }

    const [totalOrders, orders] = await Promise.all([
        Order.countDocuments(filter),
        Order.find(filter)
            .populate("buyer", "name username email")
            .populate("items.product", "title price image category")
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean()
    ]);

    const totalPages = Math.ceil(totalOrders / limit) || 1;
    const paginationBase = `/api/admin/orders${buildQueryString(req.query)}`;

    res.render("admin/orders/index.ejs", {
        currentTab: "orders",
        orders: orders || [],
        currentPage: page,
        totalPages,
        totalOrders,
        limit,
        searchQuery: search || "",
        selectedOrderStatus: orderStatus || "all",
        selectedPaymentStatus: paymentStatus || "all",
        selectedPaymentMethod: paymentMethod || "all",
        paginationBase
    });
});

module.exports.renderOrderDetail = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid order reference.");
        return res.redirect("/api/admin/orders");
    }

    const order = await Order.findById(id)
        .populate("buyer", "name username email")
        .populate("items.product", "title price image category stock owner")
        .lean();

    if (!order) {
        req.flash("error", "Order not found.");
        return res.redirect("/api/admin/orders");
    }

    res.render("admin/orders/show.ejs", {
        currentTab: "orders",
        order
    });
});

module.exports.updateOrderStatus = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid order reference.");
        return res.redirect("/api/admin/orders");
    }

    const order = await Order.findById(id);
    if (!order) {
        req.flash("error", "Order not found.");
        return res.redirect("/api/admin/orders");
    }

    const { orderStatus, paymentStatus } = req.body;
    const validOrderStatuses = ["Placed", "Packed", "Shipped", "Delivered", "Cancelled"];
    const validPaymentStatuses = ["Pending", "Processing", "Paid", "Failed", "Refunded"];

    const oldOrderStatus = order.orderStatus;

    if (orderStatus && validOrderStatuses.includes(orderStatus)) {
        if (orderStatus === "Cancelled" && oldOrderStatus !== "Cancelled") {
            const reason = req.body.cancellationReason || req.body.reason || "Cancelled by administrator";
            await performOrderCancellation(order, { initiator: "admin", reason });
        } else {
            if (oldOrderStatus !== orderStatus && !require("../services/fulfillment").advance(order, orderStatus)) {
                req.flash("error", "Cannot reverse a shipment or reopen a cancelled order.");
                return res.redirect("/api/admin/orders/" + order._id);
            }

            // Phase 10: In-App Notification on status transition
            if (oldOrderStatus !== orderStatus) {
                try {
                    if (order.buyer) {
                        const shortId = String(order._id).slice(-8);
                        const buyerId = order.buyer._id || order.buyer;

                        let notifType = null;
                        let notifTitle = "";
                        let notifMsg = "";

                        if (orderStatus === "Packed") {
                            notifType = "ORDER_PACKED";
                            notifTitle = `Order Packed (#${shortId})`;
                            notifMsg = `Your Order #${shortId} has been packed and is ready for dispatch.`;
                        } else if (orderStatus === "Shipped") {
                            notifType = "ORDER_SHIPPED";
                            notifTitle = `Order Shipped (#${shortId})`;
                            notifMsg = `Great news! Your Order #${shortId} has been shipped and is on its way.`;
                        } else if (orderStatus === "Delivered") {
                            notifType = "ORDER_DELIVERED";
                            notifTitle = `Order Delivered (#${shortId})`;
                            notifMsg = `Your Order #${shortId} has been delivered. Thank you for shopping with us!`;
                        }

                        if (notifType) {
                            await notificationService.createNotification({
                                recipient: buyerId,
                                type: notifType,
                                title: notifTitle,
                                message: notifMsg,
                                link: "/api/user/orders",
                                relatedOrder: order._id
                            });
                        }
                    }
                } catch (notifErr) {
                    console.error("[NOTIFICATION FAILURE] Admin status update notification error:", notifErr.message);
                }
            }
        }
    }

    if (order.orderStatus !== "Cancelled" && order.returnStatus !== "Return Approved" && paymentStatus && validPaymentStatuses.includes(paymentStatus)) {
        order.paymentStatus = paymentStatus;
    }

    await order.save();
    await require("../models/Activity").create({ actor:req.session.user._id, summary:"Order " + order._id + " updated to " + order.orderStatus + " / " + order.paymentStatus });
    req.flash("success", `Order #${String(order._id).slice(-8)} status updated.`);
    return res.redirect(`/api/admin/orders/${order._id}`);
});

module.exports.reviewOrderReturn = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    const { action, adminComment } = req.body;
    const isJson = req.xhr || (req.headers.accept && req.headers.accept.includes("json"));

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        if (isJson) return res.status(400).json({ success: false, message: "Invalid order reference." });
        req.flash("error", "Invalid order reference.");
        return res.redirect("/api/admin/orders");
    }

    const order = await Order.findById(id);
    if (!order) {
        if (isJson) return res.status(404).json({ success: false, message: "Order not found." });
        req.flash("error", "Order not found.");
        return res.redirect("/api/admin/orders");
    }

    if (order.returnStatus !== "Return Requested") {
        const msg = `Order cannot be reviewed for return (current return status: '${order.returnStatus}').`;
        if (isJson) return res.status(400).json({ success: false, message: msg });
        req.flash("error", msg);
        return res.redirect(`/api/admin/orders/${order._id}`);
    }

    if (action === "approve") {
        await performReturnApproval(order, { adminComment });
        const msg = `Return request for Order #${String(order._id).slice(-8)} approved. Inventory restored and refund initiated.`;
        if (isJson) return res.status(200).json({ success: true, message: msg, order });
        req.flash("success", msg);
    } else if (action === "reject") {
        await performReturnRejection(order, { adminComment });
        const msg = `Return request for Order #${String(order._id).slice(-8)} declined.`;
        if (isJson) return res.status(200).json({ success: true, message: msg, order });
        req.flash("info", msg);
    } else {
        const msg = "Invalid return review action. Must be 'approve' or 'reject'.";
        if (isJson) return res.status(400).json({ success: false, message: msg });
        req.flash("error", msg);
    }

    return res.redirect(`/api/admin/orders/${order._id}`);
});

// ==========================================
// 4. USER MANAGEMENT
// ==========================================

module.exports.renderUsers = asyncWrapper(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const filter = {};
    const { search, role } = req.query;

    if (role && ["buyer", "seller", "admin"].includes(role)) {
        filter.role = role;
    }

    if (search && typeof search === "string" && search.trim()) {
        const safeSearch = escapeRegex(search.trim().slice(0, 100));
        filter.$or = [
            { name: { $regex: safeSearch, $options: "i" } },
            { username: { $regex: safeSearch, $options: "i" } },
            { email: { $regex: safeSearch, $options: "i" } }
        ];
    }

    const [totalUsers, users] = await Promise.all([
        User.countDocuments(filter),
        User.find(filter)
            .select("-password")
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean()
    ]);

    const totalPages = Math.ceil(totalUsers / limit) || 1;
    const paginationBase = `/api/admin/users${buildQueryString(req.query)}`;

    res.render("admin/users/index.ejs", {
        currentTab: "users",
        users: users || [],
        currentPage: page,
        totalPages,
        totalUsers,
        limit,
        searchQuery: search || "",
        selectedRole: role || "all",
        paginationBase
    });
});

module.exports.renderEditUserForm = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid user ID.");
        return res.redirect("/api/admin/users");
    }

    const user = await User.findById(id).select("-password");
    if (!user) {
        req.flash("error", "User not found.");
        return res.redirect("/api/admin/users");
    }

    res.render("admin/users/edit.ejs", {
        currentTab: "users",
        user
    });
});

module.exports.updateUser = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid user ID.");
        return res.redirect("/api/admin/users");
    }

    const user = await User.findById(id);
    if (!user) {
        req.flash("error", "User not found.");
        return res.redirect("/api/admin/users");
    }

    const { name, username, email, role } = req.body.user || {};

    if (!name || !username || !email) {
        req.flash("error", "Name, username, and email are required.");
        return res.redirect(`/api/admin/users/${id}/edit`);
    }

    // Check username/email conflicts if modified
    const existing = await User.findOne({
        _id: { $ne: id },
        $or: [{ email: String(email).trim().toLowerCase() }, { username: String(username).trim() }]
    });
    if (existing) {
        req.flash("error", "Another account already uses that email or username.");
        return res.redirect(`/api/admin/users/${id}/edit`);
    }

    user.name = String(name).trim();
    user.username = String(username).trim();
    user.email = String(email).trim().toLowerCase();

    if (role && ["buyer", "seller", "admin"].includes(role)) {
        user.role = role;
    }

    // Replace avatar if provided
    if (req.file) {
        if (user.image && user.image.filename) {
            await cloudinary.uploader.destroy(user.image.filename).catch(() => {});
        }
        user.image = {
            filename: req.file.filename,
            url: req.file.path
        };
    }

    await user.save();
    req.flash("success", `User "${user.name}" updated successfully.`);
    return res.redirect("/api/admin/users");
});

module.exports.deleteUser = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid user ID.");
        return res.redirect("/api/admin/users");
    }

    // Prevent admin from deleting their own currently authenticated account
    if (String(req.session.user._id) === String(id)) {
        req.flash("error", "Security action blocked: You cannot delete your own active admin account.");
        return res.redirect("/api/admin/users");
    }

    const user = await User.findById(id);
    if (!user) {
        req.flash("error", "User not found.");
        return res.redirect("/api/admin/users");
    }

    // 1. Destroy avatar in Cloudinary
    if (user.image && user.image.filename) {
        await cloudinary.uploader.destroy(user.image.filename).catch(() => {});
    }

    // 2. If seller, cascade delete products and their images/reviews
    const userProducts = await Product.find({ owner: id });
    for (const prod of userProducts) {
        if (prod.image && prod.image.length > 0) {
            for (let img of prod.image) {
                if (img && img.filename) {
                    await cloudinary.uploader.destroy(img.filename).catch(() => {});
                }
            }
        }
        if (prod.reviews && prod.reviews.length > 0) {
            await Review.deleteMany({ _id: { $in: prod.reviews } });
        }
        await Cart.updateMany({ "items.product": prod._id }, { $pull: { items: { product: prod._id } } });
        await Cart.updateMany({ items: prod._id }, { $pull: { items: prod._id } });
        await Wishlist.updateMany({ items: prod._id }, { $pull: { items: prod._id } });
        await Product.findByIdAndDelete(prod._id);
    }

    // 3. Delete reviews written by user
    await Review.deleteMany({ user: id });

    // 4. Delete user's Cart and Wishlist
    if (user.cart) await Cart.findByIdAndDelete(user.cart).catch(() => {});
    if (user.wishlist) await Wishlist.findByIdAndDelete(user.wishlist).catch(() => {});

    await User.findByIdAndDelete(id);

    req.flash("success", `User "${user.name}" and associated records deleted.`);
    return res.redirect("/api/admin/users");
});

// ==========================================
// 5. SELLER MANAGEMENT
// ==========================================

module.exports.renderSellers = asyncWrapper(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const filter = { role: "seller" };
    const { search } = req.query;

    if (search && typeof search === "string" && search.trim()) {
        const safeSearch = escapeRegex(search.trim().slice(0, 100));
        filter.$or = [
            { name: { $regex: safeSearch, $options: "i" } },
            { username: { $regex: safeSearch, $options: "i" } },
            { email: { $regex: safeSearch, $options: "i" } }
        ];
    }

    const [totalSellers, sellers] = await Promise.all([
        User.countDocuments(filter),
        User.find(filter)
            .select("-password")
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean()
    ]);

    // Compute live seller statistics for each seller
    const sellerIds = sellers.map(s => s._id);
    const sellerStatsAgg = await Product.aggregate([
        { $match: { owner: { $in: sellerIds } } },
        {
            $group: {
                _id: "$owner",
                productCount: { $sum: 1 },
                totalUnitsSold: { $sum: "$sold" },
                catalogValue: { $sum: { $multiply: ["$price", "$stock"] } }
            }
        }
    ]);

    const statsMap = new Map(sellerStatsAgg.map(stat => [String(stat._id), stat]));

    const enrichedSellers = sellers.map(seller => {
        const stat = statsMap.get(String(seller._id)) || {};
        return {
            ...seller,
            productCount: stat.productCount || 0,
            totalUnitsSold: stat.totalUnitsSold || 0,
            catalogValue: stat.catalogValue || 0
        };
    });

    const totalPages = Math.ceil(totalSellers / limit) || 1;
    const paginationBase = `/api/admin/sellers${buildQueryString(req.query)}`;

    res.render("admin/sellers/index.ejs", {
        currentTab: "sellers",
        sellers: enrichedSellers,
        currentPage: page,
        totalPages,
        totalSellers,
        limit,
        searchQuery: search || "",
        paginationBase
    });
});

module.exports.renderSellerDetail = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid seller ID.");
        return res.redirect("/api/admin/sellers");
    }

    const seller = await User.findOne({ _id: id, role: "seller" }).select("-password").lean();
    if (!seller) {
        req.flash("error", "Seller account not found.");
        return res.redirect("/api/admin/sellers");
    }

    const products = await Product.find({ owner: id }).sort({ createdAt: -1 }).lean();

    const productIds = products.map(p => p._id);
    const totalUnitsSold = products.reduce((acc, p) => acc + (p.sold || 0), 0);
    const totalInventory = products.reduce((acc, p) => acc + (p.stock || 0), 0);

    // Calculate revenue from completed orders
    const ordersWithSellerProducts = await Order.find({
        "items.product": { $in: productIds },
        paymentStatus: "Paid"
    }).lean();

    let totalRevenue = 0;
    for (const order of ordersWithSellerProducts) {
        for (const item of order.items) {
            if (productIds.some(pid => String(pid) === String(item.product))) {
                totalRevenue += (item.price || 0) * (item.quantity || 1);
            }
        }
    }

    res.render("admin/sellers/show.ejs", {
        currentTab: "sellers",
        seller,
        products,
        totalUnitsSold,
        totalInventory,
        totalRevenue
    });
});

// ==========================================
// 6. REVIEW MANAGEMENT
// ==========================================

module.exports.renderReviews = asyncWrapper(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const filter = {};
    const { search, rating } = req.query;

    if (rating && ["1", "2", "3", "4", "5"].includes(rating)) {
        filter.rating = parseInt(rating, 10);
    }

    if (search && typeof search === "string" && search.trim()) {
        const safeSearch = escapeRegex(search.trim().slice(0, 100));
        filter.comment = { $regex: safeSearch, $options: "i" };
    }

    const [totalReviews, reviews] = await Promise.all([
        Review.countDocuments(filter),
        Review.find(filter)
            .populate("user", "name username email image")
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean()
    ]);

    // Find products containing these reviews to show associated product
    const reviewIds = reviews.map(r => r._id);
    const productsWithReviews = await Product.find({ reviews: { $in: reviewIds } })
        .select("_id title image price")
        .lean();

    const productMap = new Map();
    for (const prod of productsWithReviews) {
        if (prod.reviews) {
            for (const rId of prod.reviews) {
                productMap.set(String(rId), prod);
            }
        }
    }

    const enrichedReviews = reviews.map(rev => ({
        ...rev,
        product: productMap.get(String(rev._id)) || null
    }));

    const totalPages = Math.ceil(totalReviews / limit) || 1;
    const paginationBase = `/api/admin/reviews${buildQueryString(req.query)}`;

    res.render("admin/reviews/index.ejs", {
        currentTab: "reviews",
        reviews: enrichedReviews,
        currentPage: page,
        totalPages,
        totalReviews,
        limit,
        searchQuery: search || "",
        selectedRating: rating || "all",
        paginationBase
    });
});

module.exports.deleteReview = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid review ID.");
        return res.redirect("/api/admin/reviews");
    }

    const review = await Review.findById(id);
    if (!review) {
        req.flash("error", "Review not found.");
        return res.redirect("/api/admin/reviews");
    }

    // Pull from Product.reviews
    await Product.updateMany({ reviews: id }, { $pull: { reviews: id } });
    await Review.findByIdAndDelete(id);

    req.flash("success", "Review removed successfully.");
    return res.redirect("/api/admin/reviews");
});

// ==========================================
// 7. SALES REPORT & ANALYTICS
// ==========================================

module.exports.renderSalesReport = asyncWrapper(async (req, res) => {
    // 1. Core aggregate metrics from valid paid orders
    const [revenueAgg, totalOrdersCount, totalUnitsAgg, topProducts, topCategoriesAgg] = await Promise.all([
        Order.aggregate([
            { $match: { paymentStatus: "Paid" } },
            { $group: { _id: null, totalRevenue: { $sum: "$totalAmount" }, paidOrdersCount: { $sum: 1 } } }
        ]),
        Order.countDocuments(),
        Order.aggregate([
            { $match: { paymentStatus: "Paid" } },
            { $unwind: "$items" },
            { $group: { _id: null, totalUnits: { $sum: "$items.quantity" } } }
        ]),
        Product.find()
            .sort({ sold: -1 })
            .limit(5)
            .select("title price sold category image")
            .lean(),
        Product.aggregate([
            { $group: { _id: "$category", count: { $sum: 1 }, totalSold: { $sum: "$sold" } } },
            { $sort: { totalSold: -1 } },
            { $limit: 6 }
        ])
    ]);

    const totalRevenue = (revenueAgg && revenueAgg.length > 0) ? (revenueAgg[0].totalRevenue || 0) : 0;
    const paidOrders = (revenueAgg && revenueAgg.length > 0) ? (revenueAgg[0].paidOrdersCount || 0) : 0;
    const totalUnits = (totalUnitsAgg && totalUnitsAgg.length > 0) ? (totalUnitsAgg[0].totalUnits || 0) : 0;
    const aov = paidOrders > 0 ? Math.round((totalRevenue / paidOrders) * 100) / 100 : 0;

    // Monthly orders distribution for the last 6 months
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

    const monthlySalesAgg = await Order.aggregate([
        { $match: { createdAt: { $gte: sixMonthsAgo }, paymentStatus: "Paid" } },
        {
            $group: {
                _id: {
                    year: { $year: "$createdAt" },
                    month: { $month: "$createdAt" }
                },
                monthlyRevenue: { $sum: "$totalAmount" },
                orderCount: { $sum: 1 }
            }
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } }
    ]);

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthlyData = monthlySalesAgg.map(item => ({
        label: `${monthNames[item._id.month - 1]} ${item._id.year}`,
        revenue: item.monthlyRevenue,
        orders: item.orderCount
    }));

    res.render("admin/salesReport.ejs", {
        currentTab: "sales",
        totalRevenue,
        totalOrders: totalOrdersCount,
        paidOrders,
        totalUnits,
        aov,
        topProducts: topProducts || [],
        topCategories: topCategoriesAgg || [],
        monthlyData: monthlyData || []
    });
});

// ==========================================
// 8. COUPON MANAGEMENT
// ==========================================

module.exports.renderCoupons = asyncWrapper(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const filter = {};
    const { search, status } = req.query;

    if (search && typeof search === "string" && search.trim()) {
        const safeSearch = escapeRegex(search.trim().slice(0, 50));
        filter.code = { $regex: safeSearch, $options: "i" };
    }

    const now = new Date();
    if (status === "active") {
        filter.active = true;
        filter.expiresAt = { $gt: now };
    } else if (status === "expired") {
        filter.expiresAt = { $lte: now };
    } else if (status === "inactive") {
        filter.active = false;
    }

    const [totalCoupons, coupons] = await Promise.all([
        Coupon.countDocuments(filter),
        Coupon.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate("createdBy", "name username")
            .lean()
    ]);

    const totalPages = Math.ceil(totalCoupons / limit) || 1;
    const paginationBase = `/api/admin/coupons${buildQueryString(req.query)}`;

    res.render("admin/coupons/index.ejs", {
        currentTab: "coupons",
        coupons: coupons || [],
        currentPage: page,
        totalPages,
        totalCoupons,
        limit,
        searchQuery: search || "",
        selectedStatus: status || "all",
        paginationBase
    });
});

module.exports.renderCreateCouponForm = asyncWrapper(async (req, res) => {
    res.render("admin/coupons/new.ejs", {
        currentTab: "coupons"
    });
});

module.exports.createCoupon = asyncWrapper(async (req, res) => {
    const {
        code,
        discountType,
        discountValue,
        minimumOrderValue,
        maximumDiscount,
        startsAt,
        expiresAt,
        usageLimit,
        perUserLimit,
        active
    } = req.body || {};

    if (!code || !discountType || discountValue === undefined || !expiresAt) {
        req.flash("error", "Code, discount type, discount value, and expiration date are required.");
        return res.redirect("/api/admin/coupons/new");
    }

    const normalizedCode = String(code).trim().toUpperCase();
    if (normalizedCode.length < 2) {
        req.flash("error", "Coupon code must be at least 2 characters.");
        return res.redirect("/api/admin/coupons/new");
    }

    const existing = await Coupon.findOne({ code: normalizedCode });
    if (existing) {
        req.flash("error", `A coupon with code "${normalizedCode}" already exists.`);
        return res.redirect("/api/admin/coupons/new");
    }

    const parsedVal = parseFloat(discountValue);
    if (isNaN(parsedVal) || parsedVal <= 0) {
        req.flash("error", "Discount value must be greater than 0.");
        return res.redirect("/api/admin/coupons/new");
    }

    if (discountType === "PERCENTAGE" && parsedVal > 100) {
        req.flash("error", "Percentage discount cannot exceed 100%.");
        return res.redirect("/api/admin/coupons/new");
    }

    const startDate = startsAt ? new Date(startsAt) : new Date();
    const expiryDate = new Date(expiresAt);

    if (isNaN(expiryDate.getTime())) {
        req.flash("error", "Invalid expiration date.");
        return res.redirect("/api/admin/coupons/new");
    }

    if (expiryDate <= startDate) {
        req.flash("error", "Expiration date must be after the start date.");
        return res.redirect("/api/admin/coupons/new");
    }

    const coupon = new Coupon({
        code: normalizedCode,
        discountType: ["PERCENTAGE", "FIXED"].includes(discountType) ? discountType : "PERCENTAGE",
        discountValue: parsedVal,
        minimumOrderValue: Math.max(0, parseFloat(minimumOrderValue) || 0),
        maximumDiscount: maximumDiscount ? Math.max(0, parseFloat(maximumDiscount) || 0) : null,
        startsAt: startDate,
        expiresAt: expiryDate,
        usageLimit: usageLimit ? Math.max(1, parseInt(usageLimit, 10) || 1) : null,
        perUserLimit: perUserLimit ? Math.max(1, parseInt(perUserLimit, 10) || 1) : 1,
        active: (active === "false" || active === false) ? false : true,
        createdBy: req.session.user ? req.session.user._id : null
    });

    await coupon.save();
    req.flash("success", `Coupon "${coupon.code}" created successfully.`);
    return res.redirect("/api/admin/coupons");
});

module.exports.renderEditCouponForm = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid coupon ID.");
        return res.redirect("/api/admin/coupons");
    }

    const coupon = await Coupon.findById(id);
    if (!coupon) {
        req.flash("error", "Coupon not found.");
        return res.redirect("/api/admin/coupons");
    }

    res.render("admin/coupons/edit.ejs", {
        currentTab: "coupons",
        coupon
    });
});

module.exports.updateCoupon = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid coupon ID.");
        return res.redirect("/api/admin/coupons");
    }

    const coupon = await Coupon.findById(id);
    if (!coupon) {
        req.flash("error", "Coupon not found.");
        return res.redirect("/api/admin/coupons");
    }

    const {
        code,
        discountType,
        discountValue,
        minimumOrderValue,
        maximumDiscount,
        startsAt,
        expiresAt,
        usageLimit,
        perUserLimit,
        active
    } = req.body || {};

    if (!code || !discountType || discountValue === undefined || !expiresAt) {
        req.flash("error", "Code, discount type, discount value, and expiration date are required.");
        return res.redirect(`/api/admin/coupons/${id}/edit`);
    }

    const normalizedCode = String(code).trim().toUpperCase();
    const existing = await Coupon.findOne({ _id: { $ne: id }, code: normalizedCode });
    if (existing) {
        req.flash("error", `Another coupon already uses code "${normalizedCode}".`);
        return res.redirect(`/api/admin/coupons/${id}/edit`);
    }

    const parsedVal = parseFloat(discountValue);
    if (isNaN(parsedVal) || parsedVal <= 0) {
        req.flash("error", "Discount value must be greater than 0.");
        return res.redirect(`/api/admin/coupons/${id}/edit`);
    }

    if (discountType === "PERCENTAGE" && parsedVal > 100) {
        req.flash("error", "Percentage discount cannot exceed 100%.");
        return res.redirect(`/api/admin/coupons/${id}/edit`);
    }

    const startDate = startsAt ? new Date(startsAt) : coupon.startsAt;
    const expiryDate = new Date(expiresAt);

    if (isNaN(expiryDate.getTime())) {
        req.flash("error", "Invalid expiration date.");
        return res.redirect(`/api/admin/coupons/${id}/edit`);
    }

    if (expiryDate <= startDate) {
        req.flash("error", "Expiration date must be after the start date.");
        return res.redirect(`/api/admin/coupons/${id}/edit`);
    }

    coupon.code = normalizedCode;
    coupon.discountType = ["PERCENTAGE", "FIXED"].includes(discountType) ? discountType : "PERCENTAGE";
    coupon.discountValue = parsedVal;
    coupon.minimumOrderValue = Math.max(0, parseFloat(minimumOrderValue) || 0);
    coupon.maximumDiscount = maximumDiscount ? Math.max(0, parseFloat(maximumDiscount) || 0) : null;
    coupon.startsAt = startDate;
    coupon.expiresAt = expiryDate;
    coupon.usageLimit = usageLimit ? Math.max(1, parseInt(usageLimit, 10) || 1) : null;
    coupon.perUserLimit = perUserLimit ? Math.max(1, parseInt(perUserLimit, 10) || 1) : 1;
    coupon.active = (active === "true" || active === true || active === "on");

    await coupon.save();
    req.flash("success", `Coupon "${coupon.code}" updated successfully.`);
    return res.redirect("/api/admin/coupons");
});

module.exports.toggleCouponStatus = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid coupon ID.");
        return res.redirect("/api/admin/coupons");
    }

    const coupon = await Coupon.findById(id);
    if (!coupon) {
        req.flash("error", "Coupon not found.");
        return res.redirect("/api/admin/coupons");
    }

    coupon.active = !coupon.active;
    await coupon.save();

    req.flash("success", `Coupon "${coupon.code}" is now ${coupon.active ? 'Active' : 'Inactive'}.`);
    return res.redirect("/api/admin/coupons");
});

module.exports.deleteCoupon = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid coupon ID.");
        return res.redirect("/api/admin/coupons");
    }

    const coupon = await Coupon.findById(id);
    if (!coupon) {
        req.flash("error", "Coupon not found.");
        return res.redirect("/api/admin/coupons");
    }

    await Coupon.findByIdAndDelete(id);
    req.flash("success", `Coupon "${coupon.code}" permanently deleted.`);
    return res.redirect("/api/admin/coupons");
});
