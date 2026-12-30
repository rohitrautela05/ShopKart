const mongoose = require("mongoose");
const Product = require("../models/Product");
const Order = require("../models/Order");
const { User, Buyer, Seller } = require("../models/User");
const Review = require("../models/Reviews");
const Coupon = require("../models/Coupon");
const { asyncWrapper } = require("../utility/wrapAsync");


// Helper: Escape special regex characters to prevent ReDoS
const {sellerUnits, report} = require("../services/adminSales");
const {couponFilter} = require("../services/coupons");
const Activity = require("../models/Activity");
const {paymentLabel}=require("../services/fulfillment");

function escapeRegex(text) {
    if (!text || typeof text !== "string") return "";
    return text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
}

// Reject ambiguous repeated filters and keep skip values within MongoDB's supported range.
function listWindow(query) {
    const number=(value,fallback)=>typeof value==="string" && /^\d+$/.test(value) ? Number(value) : fallback;
    const limit=Math.max(1,Math.min(50,number(query.limit,10)));
    const page=Math.max(1,Math.min(Math.floor(2147483647/limit),number(query.page,1)));
    return {page,limit,skip:(page-1)*limit};
}

const term=value=>typeof value==="string"?value.trim().slice(0,100):"";

// Helper: Build query string while omitting page
function buildQueryString(queryParams) {
    const params = { ...queryParams };
    delete params.page;
    const searchParams = new URLSearchParams();
    for (const [key, val] of Object.entries(params)) {
        if (typeof val==="string" && val && !["_csrf","csrfToken","state","code","password"].includes(key)) {
            searchParams.set(key,val.slice(0,100));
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
        report({rankings:false}), User.countDocuments(), Seller.countDocuments(), Buyer.countDocuments(), Product.countDocuments({archivedAt:null}),
        Coupon.countDocuments(),Coupon.countDocuments(couponFilter("active")),
        Order.find().select("createdAt buyer orderStatus paymentStatus paymentMethod totalAmount refundTransactionId refundedAt").sort({createdAt:-1,_id:-1}).limit(6).populate("buyer","name username").lean(),
        Order.aggregate([{ $group:{_id:"$orderStatus",count:{$sum:1}} }]),
        Product.countDocuments({archivedAt:null,stock:{$lte:5}}),Order.countDocuments({returnStatus:"Return Requested"}),
        Seller.countDocuments({approvalPending:true}),
        Product.aggregate([{$match:{archivedAt:null}},{$group:{_id:null,total:{$sum:"$stock"}}}]),
        sellerUnits()
    ]);
    for (const o of recentOrders) o.paymentStatus=paymentLabel(o);
    res.render("admin/dashboard", {currentTab:"dashboard",...sales,totalUsers,totalSellers,totalBuyers,
        totalProducts,totalCoupons,activeCoupons,recentOrders,lowStock,returns,approvals,leaders,
        stocks:stock[0]?.total||0,counts:Object.fromEntries(statuses.map(x=>[x._id,x.count]))});
});

// ==========================================
// 2. PRODUCT MANAGEMENT
// ==========================================

module.exports.renderProducts = asyncWrapper(async (req, res) => {
    const {page,limit,skip}=listWindow(req.query);

    const filter = {archivedAt:req.query.status==="archived" ? {$ne:null} : null};
    const { search, category, stockStatus, sort } = req.query;

    // 1. Text Search
    if (search && typeof search === "string" && search.trim()) {
        const safeSearch = escapeRegex(search.trim().slice(0, 100));
        filter.$or = [
            { title: { $regex: safeSearch, $options: "i" } },
            { description: { $regex: safeSearch, $options: "i" } },
            { sku: { $regex: safeSearch, $options: "i" } },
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
    if (req.query.status === "archived") await require("../services/listings").markUnused(products);
    const paginationBase = `/api/admin/products${buildQueryString(req.query)}`;

    res.render("admin/products/index.ejs", {
        recentActivity: await Activity.find().sort({at:-1,_id:-1}).limit(6).populate("actor","username").lean(),
        currentTab: "products",
        products: products || [],
        currentPage: page,
        totalPages,
        totalProducts,
        limit,
        searchQuery: term(search),
        selectedCategory: category || "all",
        selectedStockStatus: stockStatus || "all",
        selectedSort: sort || "newest",
        availableCategories: (availableCategories || []).filter(c => c && typeof c === "string").sort(),
        paginationBase
    });
});

// ==========================================
// 3. ORDER MANAGEMENT
// ==========================================

module.exports.renderOrders = asyncWrapper(async (req, res) => {
    const {page,limit,skip}=listWindow(req.query);

    const filter = {};
    const { search, orderStatus, paymentStatus, paymentMethod } = req.query;

    // Status Filters
    const returns=new Map([["requested","Return Requested"],["approved","Return Approved"],["rejected","Return Rejected"]]);
    if (returns.has(req.query.returns)) filter.returnStatus=returns.get(req.query.returns);
    if ([...require("../services/fulfillment").stages,"Cancelled"].includes(orderStatus)) filter.orderStatus=orderStatus;
    if (Order.schema.path("paymentStatus").enumValues.includes(paymentStatus)) filter.paymentStatus=paymentStatus;
    if (Order.schema.path("paymentMethod").enumValues.includes(paymentMethod)) {
        filter.paymentMethod = paymentMethod === "COD" ? {$in:["COD","Cash on Delivery"]} : paymentMethod;
    }

    // Search by Order ID or buyer details
    if (search && typeof search === "string" && search.trim()) {
        const trimmed = term(search).replace(/^#/,"");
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
            .select("buyer shippingAddress.name createdAt orderStatus paymentStatus paymentMethod totalAmount returnStatus refundTransactionId refundedAt")
            .populate("buyer","name")
            .sort({ createdAt: -1, _id:-1 })
            .skip(skip)
            .limit(limit)
            .lean()
    ]);

    const totalPages = Math.ceil(totalOrders / limit) || 1;
    if (page > totalPages) return res.redirect(req.baseUrl + req.path + buildQueryString(req.query) + "page=" + totalPages);
    const paginationBase = `/api/admin/orders${buildQueryString(req.query)}`;

    for (const o of orders) o.paymentStatus=paymentLabel(o);
    res.render("admin/orders/index.ejs", {
        currentTab: "orders",
        orders: orders || [],
        currentPage: page,
        totalPages,
        totalOrders,
        limit,
        searchQuery: term(search),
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

    order.paymentStatus=paymentLabel(order);
    res.render("admin/orders/show.ejs", {
        paymentOptions:require("../utility/orderLifecycle").paymentOptions(order),
        currentTab: "orders",
        order
    });
});

module.exports.updateOrderStatus = require("./shipments").update;
module.exports.reviewOrderReturn = require("./shipments").decideReturn;

// ==========================================
// 4. USER MANAGEMENT
// ==========================================

module.exports.renderUsers = asyncWrapper(async (req, res) => {
    const {page,limit,skip}=listWindow(req.query);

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
            .select("name username email createdAt role")
            .sort({ createdAt: -1, _id:-1 })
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
        searchQuery: term(search),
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

    const user = await User.findById(id).select("-password -googleId");
    if (!user) {
        req.flash("error", "User not found.");
        return res.redirect("/api/admin/users");
    }

    res.render("admin/users/edit.ejs", {
        currentTab: "users",
        usage:String(user._id)===String(req.session.user._id)?null:await require("../services/listings").accountUsage(user),
        user
    });
});

module.exports.updateUser = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid user ID.");
        return res.redirect("/api/admin/users");
    }

    const {edit,AccountError} = require("../services/accounts");
    try {
        await edit(req.session.user,id,req.body?.user,req.file,true,req.body?.revision);
        req.flash("success","Account updated.");
        return res.redirect("/api/admin/users");
    } catch(error) {
        if (!(error instanceof AccountError) && error.code!==11000) throw error;
        req.flash("error",error.code===11000?"Another account already uses that email or username.":error.message);
        return res.redirect("/api/admin/users/"+id+"/edit");
    }
});

module.exports.deleteUser = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid user ID.");
        return res.redirect("/api/admin/users");
    }

    // Prevent admin from deleting their own currently authenticated account
    if (String(req.session.user._id) === String(id)) {
        req.flash("error", "You cannot delete your own administrator account.");
        return res.redirect("/api/admin/users");
    }

    const {removeAccount,ListingConflict} = require("../services/listings");
    try {
        await removeAccount(id,req.session.user._id,req.body?.revision);
        req.flash("success","Unused account removed.");
    } catch (error) {
        if (!(error instanceof ListingConflict) && !(error instanceof require("../services/accounts").AccountError)) throw error;
        req.flash("error",error.message);
    }
    return res.redirect("/api/admin/users");
});

// ==========================================
// 5. SELLER MANAGEMENT
// ==========================================

module.exports.renderSellers = asyncWrapper(async (req, res) => {
    const {page,limit,skip}=listWindow(req.query);

    const filter = { role: "seller" };
    if (req.query.approval === "pending") filter.approvalPending = true;
    if (req.query.approval === "approved") filter.approvalPending = {$ne:true};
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
    const [sellerStatsAgg,units] = await Promise.all([Product.aggregate([
        { $match: { owner: { $in: sellerIds }, archivedAt:null } },
        {
            $group: {
                _id: "$owner",
                productCount: { $sum: 1 },
                catalogValue: { $sum: { $multiply: ["$price", "$stock"] } }
            }
        }
    ]),sellerUnits(sellerIds)]);

    const paidUnitMap=new Map(units.map(row=>[String(row._id),row.units]));
    const statsMap = new Map(sellerStatsAgg.map(stat => [String(stat._id), stat]));

    const enrichedSellers = sellers.map(seller => {
        const stat = statsMap.get(String(seller._id)) || {};
        return {
            ...seller,
            productCount: stat.productCount || 0,
            totalUnitsSold: paidUnitMap.get(String(seller._id)) || 0,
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
        searchQuery: term(search),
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

    const searchQuery=typeof req.query.search==="string"?req.query.search.trim().slice(0,100):"";
    const filter={owner:seller._id};
    if (req.query.status==="archived") filter.archivedAt={$ne:null};
    if (req.query.status==="active") filter.archivedAt=null;
    if (searchQuery) {
        const pattern=new RegExp(escapeRegex(searchQuery),"i");
        filter.$or=[{title:pattern},{sku:pattern},{category:pattern}];
    }
    const [total,stats,sales]=await Promise.all([
        Product.countDocuments(filter),
        require("../utility/sellerAnalytics").getSellerInventoryStats(id),
        require("../services/salesLedger").summarize(id)
    ]);
    const limit=Math.min(50,Math.max(1,Number.parseInt(req.query.limit,10)||10));
    const {page,pages}=require("../utility/pagination")(req.query,total,limit);
    const products=await Product.find(filter).select("title category price discountPrice stock archivedAt sku")
        .sort({createdAt:-1,_id:-1}).skip((page-1)*limit).limit(limit).lean();
    for (const product of products) product.sold=sales.products.get(String(product._id))?.paidUnits || 0;
    res.render("admin/sellers/show.ejs", {
        currentTab:"sellers",seller,products,stats,total,searchQuery,currentPage:page,totalPages:pages,limit,
        paginationBase:"/api/admin/sellers/"+id+buildQueryString(req.query),
        totalUnitsSold:sales.kpis.paidUnits,totalRevenue:sales.kpis.paidSales
    });
});

// ==========================================
// 6. REVIEW MANAGEMENT
// ==========================================

module.exports.renderReviews = asyncWrapper(async (req, res) => {
    const {page,limit,skip}=listWindow(req.query);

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
        .select("_id title archivedAt reviews")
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
        searchQuery: term(search),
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

    const removed = await require("../services/reviews").remove(null,id,req.session.user);
    req.flash(removed?"success":"error",removed ? "Review removed." : "Review not found.");
    return res.redirect("/api/admin/reviews");
});

// ==========================================
// 7. SALES REPORT & ANALYTICS
// ==========================================

module.exports.renderSalesReport = asyncWrapper(async (req,res) => {
    res.render("admin/salesReport", { currentTab:"sales", ...await report() });
});

module.exports.renderActivity=asyncWrapper(async(req,res)=>{
    const searchQuery=term(req.query.search);
    const filter={};
    if (searchQuery) {
        const pattern=new RegExp(escapeRegex(searchQuery),"i");
        const ids=await User.distinct("_id",{$or:[{name:pattern},{username:pattern}]});
        filter.$or=[{summary:pattern},{actor:{$in:ids}}];
    }
    if (["7","30","90"].includes(req.query.period)) {
        filter.at={$gte:new Date(Date.now()-Number(req.query.period)*86400000)};
    }
    const {limit}=listWindow(req.query);
    const total=await Activity.countDocuments(filter);
    const {page,pages}=require("../utility/pagination")(req.query,total,limit);
    const events=await Activity.find(filter).populate("actor","username name").sort({at:-1,_id:-1})
        .skip((page-1)*limit).limit(limit).lean();
    return res.render("admin/activity",{
        currentTab:"activity",searchQuery,limit,currentPage:page,totalPages:pages,events,total,
        paginationBase:"/api/admin/activity"+buildQueryString(req.query)
    });
});
