const { Seller } = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");
const { asyncWrapper } = require("../utility/wrapAsync.js");

const sellerAnalytics = require("../utility/sellerAnalytics");

// Show Seller's Products with Total Sold & Historical Revenue Calculation
module.exports.sellerProducts = asyncWrapper(async (req, res) => {
    const user = await Seller.findById(req.session.user._id).select("name approvalPending").lean();
    if (!user) {
        req.flash("error","Seller account not found.");
        return res.redirect("/api/products");
    }
    const archived = req.query.status === "archived";
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0,100) : "";
    const category = typeof req.query.category === "string" ? req.query.category.trim().slice(0,80) : "";
    const stock = req.query.stock;
    const filter = {owner:user._id, archivedAt:archived ? {$ne:null} : null};
    if (search) {
        const pattern = new RegExp(require("./product").escapeRegex(search),"i");
        filter.$or = [{title:pattern},{sku:pattern},{variantLabel:pattern}];
    }
    if (category) filter.category = category;
    if (stock === "low") filter.stock = {$gt:0,$lte:5};
    if (stock === "out") filter.stock = 0;
    if (stock === "in") filter.stock = {$gt:5};
    const [total, categories, stats, archivedCount] = await Promise.all([
        Product.countDocuments(filter), Product.distinct("category",{owner:user._id}),
        sellerAnalytics.getSellerInventoryStats(user._id), Product.countDocuments({owner:user._id,archivedAt:{$ne:null}})
    ]);
    const {page, pages, limit, url} = require("../utility/pagination")(req.query,total);
    let products = await Product.find(filter).select("title image sku variantLabel category price stock archivedAt archivedByAdmin discountPrice")
        .sort({createdAt:-1,_id:1}).skip((page-1)*limit).limit(limit).lean();
    if (archived) await require("../services/listings").markUnused(products);

    const productIds = products.map(p => p._id);

    const totals = await Order.aggregate([
        { $match: { "items.product": { $in: productIds }, orderStatus: "Delivered" } },
        { $unwind: "$items" },
        { $match: { "items.product": { $in: productIds } } },
        { $set: { retained: { $and: [
            { $ne: ["$returnStatus","Return Approved"] },
            { $not: [{ $in: ["$paymentStatus", ["Refunded","Refund Received","Failed"]] }] }
        ] } } },
        { $group: { _id: "$items.product", delivered: { $sum: "$items.quantity" },
            returned: { $sum: { $cond: [{ $eq:["$returnStatus","Return Approved"] }, "$items.quantity", 0] } },
            sold: { $sum: { $cond:["$retained", "$items.quantity", 0] } },
            revenue: { $sum: { $cond:["$retained", { $multiply:["$items.price","$items.quantity"] }, 0] } } } }
    ]);
    const byProduct = new Map(totals.map(row => [String(row._id), row]));
    products = products.map(product => {
        const total = byProduct.get(String(product._id));
        return { ...product, returnRate: total?.delivered ? +(100 * total.returned / total.delivered).toFixed(1) : 0, sold: total?.sold ?? 0, revenue: total?.revenue ?? 0 };
    });

    res.render("seller/product/products.ejs", {
        user, products, page, pages, url, stats, total, categories, archivedCount, search, category, stock, archived
    });
});

module.exports.sellerOrders = require("./shipments").list;

// =============================================================
// PHASE 11: SELLER INTELLIGENCE & ANALYTICS
// =============================================================

// 1. Render Main Seller Intelligence Dashboard
module.exports.renderSellerDashboard = asyncWrapper(async (req, res) => {
    const sellerId = req.session.user._id;
    const { range, startDate, endDate } = req.query;

    const dateRange = sellerAnalytics.getDateRangeBoundaries(range, startDate, endDate);

    const [kpis, salesTrend, topProducts, inventoryStats] = await Promise.all([
        sellerAnalytics.getSellerKPIs(sellerId, dateRange),
        sellerAnalytics.getSellerSalesTrend(sellerId, dateRange),
        sellerAnalytics.getSellerTopProducts(sellerId, dateRange, 5),
        sellerAnalytics.getSellerInventoryStats(sellerId)
    ]);

    res.render("seller/dashboard.ejs", {
        kpis,
        salesTrend,
        topProducts,
        inventoryStats,
        dateRange,
        currUser: req.session.user
    });
});

// 2. Render Dedicated Product Performance Analytics View
module.exports.renderProductPerformancePage = asyncWrapper(async (req, res) => {
    const sellerId = req.session.user._id;
    const { range, startDate, endDate, page, limit, sort, search, stockStatus } = req.query;

    const dateRange = sellerAnalytics.getDateRangeBoundaries(range, startDate, endDate);

    const performanceData = await sellerAnalytics.getSellerProductPerformance(sellerId, dateRange, {
        page,
        limit,
        sort,
        search,
        stockStatus
    });

    res.render("seller/productPerformance.ejs", {
        products: performanceData.products,
        totalCount: performanceData.totalCount,
        totalPages: performanceData.totalPages,
        currentPage: performanceData.currentPage,
        limit: performanceData.limit,
        dateRange,
        currentSort: sort || "revenue",
        searchQuery: search || "",
        stockStatus: stockStatus || "all",
        currUser: req.session.user
    });
});

// 3. Render Seller Sales Report
module.exports.renderSellerSalesReport = asyncWrapper(async (req, res) => {
    const sellerId = req.session.user._id;
    const { range, startDate, endDate } = req.query;

    const dateRange = sellerAnalytics.getDateRangeBoundaries(range, startDate, endDate);

    const [kpis, topProducts] = await Promise.all([
        sellerAnalytics.getSellerKPIs(sellerId, dateRange),
        sellerAnalytics.getSellerTopProducts(sellerId, dateRange, 10)
    ]);

    if (req.query.format === "csv") {
        const rows = Object.entries(kpis).filter(([, value]) => Number.isFinite(value));
        const csv = ["Metric,Value", ...rows.map(([name,value]) => name + "," + value)].join("\r\n");
        return res.attachment("shopkart-sales.csv").send(csv);
    }
    res.render("seller/salesReport.ejs", {
        kpis,
        topProducts,
        dateRange,
        currUser: req.session.user
    });
});
