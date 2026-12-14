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


// Helper: Escape special regex characters to prevent ReDoS
const {paid, report} = require("../services/adminSales");
function couponFilter(status, now = new Date()) {
    const current = {active:true, expiresAt:{$gt:now}, startsAt:{$lte:now}};
    const exhausted = { $and:[{$ne:["$usageLimit",null]},{$gte:["$usedCount","$usageLimit"]}] };
    switch(status) {
        case "expired": return {expiresAt:{$lte:now}};
        case "inactive": return {active:false,expiresAt:{$gt:now}};
        case "scheduled": return {active:true,startsAt:{$gt:now},expiresAt:{$gt:now}};
        case "exhausted": return {...current,$expr:exhausted};
        case "active": return {...current,$expr:{$not:[exhausted]}};
        default: return {};
    }
}
function couponDate(input) {
    return new Date(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(input) ? input + ":00+05:30" : input);
}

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
    const [sales,totalUsers,totalSellers,totalBuyers,totalProducts,totalCoupons,activeCoupons,
        recentOrders,statuses,lowStock,returns,approvals,stock,leaders] = await Promise.all([
        report(), User.countDocuments(), Seller.countDocuments(), Buyer.countDocuments(), Product.countDocuments(),
        Coupon.countDocuments(),Coupon.countDocuments(couponFilter("active")),
        Order.find().sort({createdAt:-1,_id:-1}).limit(6).populate("buyer","name username").lean(),
        Order.aggregate([{ $group:{_id:"$orderStatus",count:{$sum:1}} }]),
        Product.countDocuments({stock:{$lte:5}}),Order.countDocuments({returnStatus:"Return Requested"}),
        Seller.countDocuments({approvalPending:true}),
        Product.aggregate([{$group:{_id:null,total:{$sum:"$stock"}}}]),
        Product.aggregate([{$group:{_id:"$owner",units:{$sum:"$sold"}}},{$sort:{units:-1}},{$limit:5},
            {$lookup:{from:"users",localField:"_id",foreignField:"_id",as:"seller"}},{$project:{units:1,name:{$first:"$seller.name"}}}])
    ]);
    res.render("admin/dashboard", {currentTab:"dashboard",...sales,totalUsers,totalSellers,totalBuyers,
        totalProducts,totalCoupons,activeCoupons,recentOrders,lowStock,returns,approvals,leaders,
        stocks:stock[0]?.total||0,counts:Object.fromEntries(statuses.map(x=>[x._id,x.count]))});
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
    if (stockStatus === "needsStock") filter.stock = {$lte:5};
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
            .sort({...sortObj,_id:1})
            .skip(skip)
            .limit(limit)
            .lean(),
        Product.distinct("category")
    ]);

    const totalPages = Math.ceil(totalProducts / limit) || 1;
    if (page > totalPages) return res.redirect(req.baseUrl + req.path + buildQueryString(req.query) + "page=" + totalPages);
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
    const parsedDiscount = Number(discountPercentage || 0);
    if (req.body.initialStock != null && Number(req.body.initialStock) !== product.stock) {
        req.flash("error", "Stock changed while you were editing. Check the latest quantity and try again.");
        return res.redirect("/api/admin/products/"+id+"/edit");
    }
    if (!String(price).trim() || !String(stock).trim() || !Number.isFinite(parsedDiscount)) {
        req.flash("error", "Enter valid prices, stock and discount.");
        return res.redirect("/api/admin/products/"+id+"/edit");
    }

    if (!Number.isFinite(parsedPrice) || parsedPrice < 0 || !Number.isSafeInteger(parsedStock) || parsedStock < 0) {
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
    const previousImages = req.files?.length ? product.image.map(img=>img.filename).filter(Boolean) : [];
    if (req.files?.length) {
        product.image = req.files.map(file => ({
            filename: file.filename || file.public_id || file.originalname,
            url: file.path || file.url || file.secure_url
        }));
    }

    await product.save();
    for (const filename of previousImages) {
        if (!product.image.some(img=>img.filename===filename)) await cloudinary.uploader.destroy(filename).catch(()=>{});
    }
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

    const removed = await require("../services/listings").removeListing(id);
    req.flash(removed ? "success" : "error", removed ? "Product deleted." : "Product not found.");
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
    if (req.query.returns === "requested") filter.returnStatus = "Return Requested";
    if (orderStatus && orderStatus !== "all") {
        filter.orderStatus = orderStatus;
    }
    if (paymentStatus && paymentStatus !== "all") {
        filter.paymentStatus = paymentStatus;
    }
    if (paymentMethod && paymentMethod !== "all") {
        filter.paymentMethod = paymentMethod === "COD" ? {$in:["COD","Cash on Delivery"]} : paymentMethod;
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
            filter.$or = [{ buyer:{ $in:buyerIds } }, {"shippingAddress.name":{$regex:safeSearch,$options:"i"}}];
            const shortId = trimmed.replace(/^#/,"");
            if (/^[a-f0-9]{8}$/i.test(shortId)) {
                filter.$or.push({$expr:{$eq:[{$substrBytes:[{$toString:"$_id"},16,8]},shortId.toLowerCase()]}});
            }
        }
    }

    const [totalOrders, orders] = await Promise.all([
        Order.countDocuments(filter),
        Order.find(filter)
            .populate("buyer", "name username email")
            .populate("items.product", "title price image category")
            .sort({ createdAt: -1, _id:-1 })
            .skip(skip)
            .limit(limit)
            .lean()
    ]);

    const totalPages = Math.ceil(totalOrders / limit) || 1;
    if (page > totalPages) return res.redirect(req.baseUrl + req.path + buildQueryString(req.query) + "page=" + totalPages);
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

    if (req.body.version != null && Number(req.body.version) !== (order.__v ?? 0)) {
        req.flash("error", "This order changed. Review the latest status and try again.");
        return res.redirect("/api/admin/orders/"+order._id);
    }
    const { orderStatus, paymentStatus } = req.body;
    const validOrderStatuses = ["Placed", "Packed", "Shipped", "Delivered", "Cancelled"];
    const validPaymentStatuses = ["Pending", "Processing", "Paid", "Failed", "Refunded", "Refund Received"];

    if (orderStatus === "Cancelled" && order.orderStatus !== "Cancelled") {
        const reason = req.body.cancellationReason || req.body.reason || "Cancelled by administrator";
        await performOrderCancellation(order, { initiator:"admin", reason });
    } else {
        await require("../utility/orderLifecycle").updateShipment(order, {
            stage:validOrderStatuses.includes(orderStatus) ? orderStatus : undefined,
            payment:validPaymentStatuses.includes(paymentStatus) ? paymentStatus : undefined,
            adminId:req.session.user._id
        });
    }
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
        req.flash("success", msg);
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
    if (page > totalPages) return res.redirect(req.baseUrl + req.path + buildQueryString(req.query) + "page=" + totalPages);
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

    const previousImage = user.image?.filename;
    if (req.file) user.image = {filename:req.file.filename, url:req.file.path};
    if (role && role !== user.role) {
        const linked = String(req.session.user._id) === String(id) || user.cart || user.wishlist ||
            user.addresses?.length || user.orders?.length || user.products?.length ||
            await Order.exists({buyer:id}) || await Product.exists({owner:id}) || await Review.exists({user:id});
        if (linked || !["buyer","seller","admin"].includes(role)) {
            req.flash("error", "This account must keep its current type.");
            return res.redirect("/api/admin/users/"+id+"/edit");
        }
        const fields = {name:user.name, username:user.username, email:user.email, role};
        if (req.file) fields.image = user.image;
        if (role === "seller") fields.approvalPending = true;
        // A role change crosses Mongoose discriminators. Validate the profile first.
        await user.validate();
        fields.updatedAt = new Date();
        const update = {$set:fields};
        if (user.role === "seller") update.$unset = {approvalPending:"",products:""};
        if (user.role === "buyer") update.$unset = {addresses:"",orders:"",cart:"",wishlist:""};
        const changed = await User.collection.updateOne(
            {_id:user._id,role:user.role,updatedAt:user.updatedAt},update);
        if (!changed.matchedCount) {
            req.flash("error", "Account changed. Review the latest details and try again.");
            return res.redirect("/api/admin/users/"+id+"/edit");
        }
    } else {
        await user.save();
    }
    if (req.file && previousImage && previousImage !== req.file.filename) {
        await cloudinary.uploader.destroy(previousImage).catch(()=>{});
    }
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

    await require("../services/listings").removeAccount(id);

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
    if (req.query.approval === "pending") filter.approvalPending = true;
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
            .sort({ createdAt: -1, _id:-1 })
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
    if (page > totalPages) return res.redirect(req.baseUrl + req.path + buildQueryString(req.query) + "page=" + totalPages);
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

    const products = await Product.find({ owner: id }).sort({ createdAt: -1, _id:-1 }).lean();

    const productIds = products.map(p => p._id);
    const totalUnitsSold = products.reduce((acc, p) => acc + (p.sold || 0), 0);
    const totalInventory = products.reduce((acc, p) => acc + (p.stock || 0), 0);

    // Calculate revenue from completed orders
    const ordersWithSellerProducts = await Order.find({
        "items.product": { $in: productIds },
        ...paid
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
            .sort({ createdAt: -1, _id:-1 })
            .skip(skip)
            .limit(limit)
            .lean()
    ]);

    // Find products containing these reviews to show associated product
    const reviewIds = reviews.map(r => r._id);
    const productsWithReviews = await Product.find({ reviews: { $in: reviewIds } })
        .select("_id title image price reviews")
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
    if (page > totalPages) return res.redirect(req.baseUrl + req.path + buildQueryString(req.query) + "page=" + totalPages);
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
    await require("../services/database").transact(async session => {
        const product = await Product.findOne({reviews:id}).session(session);
        await Review.deleteOne({_id:id},{session});
        if (product) {
            const kept = await Review.find({_id:{$in:product.reviews}}).select("rating").session(session);
            product.reviews = kept.map(r=>r._id);
            product.reviewCount = kept.length;
            product.averageRating = kept.length ? +(kept.reduce((n,r)=>n+r.rating,0)/kept.length).toFixed(1) : 0;
            await product.save({session});
        }
    });

    req.flash("success", "Review removed successfully.");
    return res.redirect("/api/admin/reviews");
});

// ==========================================
// 7. SALES REPORT & ANALYTICS
// ==========================================

module.exports.renderSalesReport = asyncWrapper(async (req,res) => {
    res.render("admin/salesReport", { currentTab:"sales", ...await report() });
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

    Object.assign(filter, couponFilter(status));

    const [totalCoupons, coupons] = await Promise.all([
        Coupon.countDocuments(filter),
        Coupon.find(filter)
            .sort({ createdAt: -1, _id:-1 })
            .skip(skip)
            .limit(limit)
            .populate("createdBy", "name username")
            .lean()
    ]);

    const totalPages = Math.ceil(totalCoupons / limit) || 1;
    if (page > totalPages) return res.redirect(req.baseUrl + req.path + buildQueryString(req.query) + "page=" + totalPages);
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

    const startDate = startsAt ? couponDate(startsAt) : new Date();
    const expiryDate = couponDate(expiresAt);

    if (isNaN(startDate.getTime()) || isNaN(expiryDate.getTime())) {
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

    const startDate = startsAt ? couponDate(startsAt) : coupon.startsAt;
    const expiryDate = couponDate(expiresAt);

    if (isNaN(startDate.getTime()) || isNaN(expiryDate.getTime())) {
        req.flash("error", "Invalid expiration date.");
        return res.redirect(`/api/admin/coupons/${id}/edit`);
    }

    if (expiryDate <= startDate) {
        req.flash("error", "Expiration date must be after the start date.");
        return res.redirect(`/api/admin/coupons/${id}/edit`);
    }

    if (coupon.code !== normalizedCode) {
        if (coupon.usedCount) {
            req.flash("error","Used coupons cannot be renamed.");
            return res.redirect("/api/admin/coupons");
        }
        coupon.$where = {usedCount:0};
        coupon.code = normalizedCode;
    }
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

    if (!await Coupon.findOneAndDelete({_id:id, usedCount:0})) {
        req.flash("error", "This coupon has usage history. Deactivate it instead.");
        return res.redirect("/api/admin/coupons");
    }
    req.flash("success", `Coupon "${coupon.code}" permanently deleted.`);
    return res.redirect("/api/admin/coupons");
});
