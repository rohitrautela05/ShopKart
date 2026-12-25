const mongoose = require("mongoose");
const Order = require("../models/Order");
const Product = require("../models/Product");

/**
 * Normalizes and validates date range boundaries.
 * 
 * @param {string} preset - "today" | "7days" | "30days" | "this_month" | "last_month" | "custom"
 * @param {string|Date} customStart 
 * @param {string|Date} customEnd 
 * @returns {Object} { startDate, endDate, preset, label, daysInPeriod }
 */
function getDateRangeBoundaries(preset = "30days", customStart = null, customEnd = null) {
    const now = new Date();
    let startDate;
    let endDate = new Date(now);
    let label = "Last 30 Days";
    let activePreset = preset;

    switch (preset) {
        case "today": {
            startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
            endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
            label = "Today";
            break;
        }
        case "7days": {
            startDate = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
            startDate.setHours(0, 0, 0, 0);
            endDate.setHours(23, 59, 59, 999);
            label = "Last 7 Days";
            break;
        }
        case "this_month": {
            startDate = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
            endDate.setHours(23, 59, 59, 999);
            label = "This Month";
            break;
        }
        case "last_month": {
            startDate = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
            endDate = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
            label = "Last Month";
            break;
        }
        case "custom": {
            if (customStart && customEnd) {
                const s = new Date(customStart);
                const e = new Date(customEnd);
                if (!isNaN(s.getTime()) && !isNaN(e.getTime())) {
                    if (s > e) {
                        startDate = new Date(e);
                        endDate = new Date(s);
                    } else {
                        startDate = new Date(s);
                        endDate = new Date(e);
                    }
                    startDate.setHours(0, 0, 0, 0);
                    endDate.setHours(23, 59, 59, 999);

                    // Clamp to maximum 365 days span to prevent unbounded queries
                    const oneYearMs = 365 * 24 * 60 * 60 * 1000;
                    if (endDate.getTime() - startDate.getTime() > oneYearMs) {
                        startDate = new Date(endDate.getTime() - oneYearMs);
                    }

                    const formatOptions = { month: "short", day: "numeric", year: "numeric" };
                    label = `${startDate.toLocaleDateString("en-US", formatOptions)} - ${endDate.toLocaleDateString("en-US", formatOptions)}`;
                    break;
                }
            }
            // Fallback if custom dates are invalid
            activePreset = "30days";
            startDate = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
            startDate.setHours(0, 0, 0, 0);
            endDate.setHours(23, 59, 59, 999);
            label = "Last 30 Days";
            break;
        }
        case "30days":
        default: {
            activePreset = "30days";
            startDate = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
            startDate.setHours(0, 0, 0, 0);
            endDate.setHours(23, 59, 59, 999);
            label = "Last 30 Days";
            break;
        }
    }

    const daysInPeriod = Math.max(1, Math.ceil((endDate.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000)));

    return {
        startDate,
        endDate,
        preset: activePreset,
        label,
        daysInPeriod
    };
}

/**
 * Computes all Seller Dashboard Core KPIs using MongoDB aggregation.
 * 
 * @param {string|ObjectId} sellerId 
 * @param {Object} dateRange - { startDate, endDate }
 * @returns {Promise<Object>}
 */
async function getSellerKPIs(sellerId, { startDate, endDate }) {
    if (!sellerId || !mongoose.Types.ObjectId.isValid(sellerId)) {
        return getZeroedKPIs();
    }
    const sellerObjId = new mongoose.Types.ObjectId(sellerId);

    // 1. Resolve all product IDs owned by this seller
    const sellerProductIds = await Product.find({ owner: sellerObjId }).distinct("_id");
    if (!sellerProductIds || sellerProductIds.length === 0) {
        return getZeroedKPIs();
    }

    // 2. Fetch matched orders with projected seller items
    const orders = await Order.aggregate([
        {
            $match: {
                "items.product": { $in: sellerProductIds },
                createdAt: { $gte: startDate, $lte: endDate }
            }
        },
        {
            $project: {
                orderStatus: 1,
                paymentStatus: 1,
                returnStatus: 1,
                subtotalAmount: 1,
                totalAmount: 1,
                coupon: 1,
                createdAt: 1,
                items: {
                    $filter: {
                        input: "$items",
                        as: "item",
                        cond: { $in: ["$$item.product", sellerProductIds] }
                    }
                }
            }
        }
    ]);

    let totalOrders = orders.length;
    let activeOrders = 0;
    let cancelledOrders = 0;
    let deliveredOrders = 0;
    let returnRequestedOrders = 0;
    let returnApprovedOrders = 0;
    let returnRejectedOrders = 0;

    let deliveredSales = 0, pendingSales = 0, knownCost = 0, missingCost = false;
    let grossSales = 0;
    let productDiscounts = 0;
    let couponDiscounts = 0;
    let unitsSold = 0;
    let cancelledAmount = 0;
    let cancelledUnits = 0;
    let refundedAmount = 0;

    for (const order of orders) {
        const isCancelled = order.orderStatus === "Cancelled";
        const isDelivered = order.orderStatus === "Delivered";
        const isReturnApproved = order.returnStatus === "Return Approved";
        const isReturnRequested = order.returnStatus === "Return Requested";
        const isReturnRejected = order.returnStatus === "Return Rejected";

        // Status tallies
        if (isCancelled) {
            cancelledOrders++;
        } else {
            activeOrders++;
        }

        if (isDelivered) deliveredOrders++;
        if (isReturnApproved) returnApprovedOrders++;
        if (isReturnRequested) returnRequestedOrders++;
        if (isReturnRejected) returnRejectedOrders++;

        // Calculate seller item sums for this order
        let orderSellerGross = 0;
        let orderSellerSubtotal = 0;
        let orderSellerUnits = 0;

        for (const item of (order.items || [])) {
            const qty = Math.max(1, Number(item.quantity) || 1);
            const effPrice = Math.max(0, Number(item.price) || 0);
            const origPrice = Math.max(effPrice, Number(item.originalPrice) || effPrice);

            orderSellerUnits += qty;
            orderSellerGross += origPrice * qty;
            orderSellerSubtotal += effPrice * qty;
        }

        const orderSellerProdDiscount = Math.max(0, orderSellerGross - orderSellerSubtotal);

        // Proportional coupon discount attribution
        let orderSellerCouponDiscount = 0;
        if (
            order.coupon &&
            typeof order.coupon.discount === "number" &&
            order.coupon.discount > 0 &&
            typeof order.subtotalAmount === "number" &&
            order.subtotalAmount > 0
        ) {
            const ratio = orderSellerSubtotal / order.subtotalAmount;
            orderSellerCouponDiscount = Math.round(order.coupon.discount * ratio * 100) / 100;
            orderSellerCouponDiscount = Math.min(orderSellerSubtotal, orderSellerCouponDiscount);
        }

        if (isCancelled) {
            cancelledAmount += orderSellerSubtotal;
            cancelledUnits += orderSellerUnits;
        } else {
            grossSales += orderSellerGross;
            productDiscounts += orderSellerProdDiscount;
            couponDiscounts += orderSellerCouponDiscount;
            unitsSold += orderSellerUnits;

            // If return approved, item value is refunded
            if (isReturnApproved || ["Refunded", "Refund Received", "Failed"].includes(order.paymentStatus)) {
                const itemNet = Math.max(0, orderSellerSubtotal - orderSellerCouponDiscount);
                refundedAmount += itemNet;
            } else if (isDelivered) {
                deliveredSales += orderSellerSubtotal - orderSellerCouponDiscount;
                for (const item of order.items) {
                    if (item.unitCost == null) missingCost = true;
                    else knownCost += item.quantity * item.unitCost;
                }
            } else {
                pendingSales += orderSellerSubtotal - orderSellerCouponDiscount;
            }
        }
    }

    grossSales = Math.round(grossSales * 100) / 100;
    productDiscounts = Math.round(productDiscounts * 100) / 100;
    couponDiscounts = Math.round(couponDiscounts * 100) / 100;
    refundedAmount = Math.round(refundedAmount * 100) / 100;

    const totalDiscounts = Math.round((productDiscounts + couponDiscounts) * 100) / 100;
    const netSales = Math.max(0, Math.round((grossSales - totalDiscounts - refundedAmount) * 100) / 100);
    const aov = activeOrders > 0 ? Math.round((netSales / activeOrders) * 100) / 100 : 0;

    const cancellationRate = totalOrders > 0 ? Math.round((cancelledOrders / totalOrders) * 1000) / 10 : 0;
    const returnRate = deliveredOrders > 0 ? Math.round((returnApprovedOrders / deliveredOrders) * 1000) / 10 : 0;

    return {
        deliveredSales: +deliveredSales.toFixed(2),
        pendingSales: +pendingSales.toFixed(2),
        grossProfit: missingCost ? null : +(deliveredSales - knownCost).toFixed(2),
        grossSales,
        productDiscounts,
        couponDiscounts,
        totalDiscounts,
        netSales,
        totalOrders,
        activeOrders,
        cancelledOrders,
        deliveredOrders,
        returnRequestedOrders,
        returnRequests: returnRequestedOrders,
        returnApprovedOrders,
        approvedReturns: returnApprovedOrders,
        returnRejectedOrders,
        rejectedReturns: returnRejectedOrders,
        unitsSold,
        cancelledAmount: Math.round(cancelledAmount * 100) / 100,
        cancelledUnits,
        refundedAmount,
        aov,
        cancellationRate,
        returnRate
    };
}

/**
 * Returns default zeroed KPIs when seller has no products or orders.
 */
function getZeroedKPIs() {
    return {
        deliveredSales: 0, pendingSales: 0, grossProfit: 0,
        grossSales: 0,
        productDiscounts: 0,
        couponDiscounts: 0,
        totalDiscounts: 0,
        netSales: 0,
        totalOrders: 0,
        activeOrders: 0,
        cancelledOrders: 0,
        deliveredOrders: 0,
        returnRequestedOrders: 0,
        returnRequests: 0,
        returnApprovedOrders: 0,
        approvedReturns: 0,
        returnRejectedOrders: 0,
        rejectedReturns: 0,
        unitsSold: 0,
        cancelledAmount: 0,
        cancelledUnits: 0,
        refundedAmount: 0,
        aov: 0,
        cancellationRate: 0,
        returnRate: 0
    };
}

/**
 * Computes chronological sales trend for a seller, filling empty date buckets with 0.
 * 
 * @param {string|ObjectId} sellerId 
 * @param {Object} dateRange - { startDate, endDate, daysInPeriod }
 * @returns {Promise<Array<Object>>}
 */
async function getSellerSalesTrend(sellerId, { startDate, endDate, daysInPeriod }) {
    if (!sellerId || !mongoose.Types.ObjectId.isValid(sellerId)) return [];
    const sellerObjId = new mongoose.Types.ObjectId(sellerId);

    const sellerProductIds = await Product.find({ owner: sellerObjId }).distinct("_id");
    if (!sellerProductIds || sellerProductIds.length === 0) return [];

    // Decide grouping granularity based on daysInPeriod
    const groupBy = daysInPeriod > 90 ? "month" : "day";
    const dateFormat = groupBy === "month" ? "%Y-%m" : "%Y-%m-%d";

    const trendAgg = await Order.aggregate([
        {
            $match: {
                "items.product": { $in: sellerProductIds },
                orderStatus: { $ne: "Cancelled" },
                returnStatus: { $ne: "Return Approved" },
                paymentStatus: { $nin: ["Refunded", "Refund Received", "Failed"] },
                createdAt: { $gte: startDate, $lte: endDate }
            }
        },
        {
            $project: {
                dateBucket: { $dateToString: { format: dateFormat, date: "$createdAt" } },
                items: {
                    $filter: {
                        input: "$items",
                        as: "item",
                        cond: { $in: ["$$item.product", sellerProductIds] }
                    }
                }
            }
        },
        { $unwind: "$items" },
        {
            $group: {
                _id: "$dateBucket",
                revenue: { $sum: { $multiply: ["$items.price", "$items.quantity"] } },
                units: { $sum: "$items.quantity" },
                orderIds: { $addToSet: "$_id" }
            }
        },
        {
            $project: {
                date: "$_id",
                revenue: 1,
                units: 1,
                ordersCount: { $size: "$orderIds" }
            }
        },
        { $sort: { date: 1 } }
    ]);

    const trendMap = new Map();
    for (const item of trendAgg) {
        trendMap.set(item.date, {
            date: item.date,
            revenue: Math.round(item.revenue * 100) / 100,
            units: item.units,
            orders: item.ordersCount
        });
    }

    // Zero-fill missing dates
    const fullTrend = [];
    const current = new Date(startDate);
    const end = new Date(endDate);

    if (groupBy === "day") {
        while (current <= end) {
            const dateStr = current.toISOString().slice(0, 10);
            if (trendMap.has(dateStr)) {
                fullTrend.push(trendMap.get(dateStr));
            } else {
                fullTrend.push({ date: dateStr, revenue: 0, units: 0, orders: 0 });
            }
            current.setDate(current.getDate() + 1);
        }
    } else {
        // Month grouping
        const seenMonths = new Set();
        while (current <= end) {
            const monthStr = current.toISOString().slice(0, 7);
            if (!seenMonths.has(monthStr)) {
                seenMonths.add(monthStr);
                if (trendMap.has(monthStr)) {
                    fullTrend.push(trendMap.get(monthStr));
                } else {
                    fullTrend.push({ date: monthStr, revenue: 0, units: 0, orders: 0 });
                }
            }
            current.setMonth(current.getMonth() + 1);
        }
    }

    // Calculate max revenue for visual bar scaling
    const maxRevenue = Math.max(...fullTrend.map(t => t.revenue), 1);
    return fullTrend.map(t => ({
        ...t,
        percentage: Math.min(100, Math.max(2, Math.round((t.revenue / maxRevenue) * 100)))
    }));
}

/**
 * Retrieves seller's top-performing products ranked by revenue or units sold.
 * 
 * @param {string|ObjectId} sellerId 
 * @param {Object} dateRange - { startDate, endDate }
 * @param {number} limit 
 * @returns {Promise<Array<Object>>}
 */
async function getSellerTopProducts(sellerId, { startDate, endDate }, limit = 5) {
    if (!sellerId || !mongoose.Types.ObjectId.isValid(sellerId)) return [];
    const sellerObjId = new mongoose.Types.ObjectId(sellerId);

    const sellerProductIds = await Product.find({ owner: sellerObjId }).distinct("_id");
    if (!sellerProductIds || sellerProductIds.length === 0) return [];

    const safeLimit = Math.min(20, Math.max(1, parseInt(limit, 10) || 5));

    const topAgg = await Order.aggregate([
        {
            $match: {
                "items.product": { $in: sellerProductIds },
                orderStatus: { $ne: "Cancelled" },
                returnStatus: { $ne: "Return Approved" },
                paymentStatus: { $nin: ["Refunded", "Refund Received", "Failed"] },
                createdAt: { $gte: startDate, $lte: endDate }
            }
        },
        { $unwind: "$items" },
        {
            $match: {
                "items.product": { $in: sellerProductIds }
            }
        },
        {
            $group: {
                _id: "$items.product",
                unitsSold: { $sum: "$items.quantity" },
                revenue: { $sum: { $multiply: ["$items.price", "$items.quantity"] } },
                orderIds: { $addToSet: "$_id" }
            }
        },
        { $sort: { revenue: -1, unitsSold: -1 } },
        { $limit: safeLimit },
        {
            $lookup: {
                from: "products",
                localField: "_id",
                foreignField: "_id",
                as: "product"
            }
        },
        { $unwind: { path: "$product", preserveNullAndEmptyArrays: true } },
        {
            $project: {
                productId: "$_id",
                unitsSold: 1,
                revenue: { $round: ["$revenue", 2] },
                orderCount: { $size: "$orderIds" },
                title: { $ifNull: ["$product.title", "Deleted Product"] },
                price: { $ifNull: ["$product.price", 0] },
                stock: { $ifNull: ["$product.stock", 0] },
                category: { $ifNull: ["$product.category", "General"] },
                image: { $ifNull: [{ $arrayElemAt: ["$product.image", 0] }, null] }
            }
        }
    ]);

    return topAgg;
}

/**
 * Aggregates inventory health for a seller.
 * 
 * @param {string|ObjectId} sellerId 
 * @returns {Promise<Object>}
 */
async function getSellerInventoryStats(sellerId) {
    if (!sellerId || !mongoose.Types.ObjectId.isValid(sellerId)) {
        return { totalProducts: 0, totalStock: 0, outOfStockCount: 0, lowStockCount: 0, healthyStockCount: 0 };
    }
    const sellerObjId = new mongoose.Types.ObjectId(sellerId);

    const agg = await Product.aggregate([
        { $match: { owner: sellerObjId, archivedAt:null } },
        {
            $group: {
                _id: null,
                totalProducts: { $sum: 1 },
                totalStock: { $sum: "$stock" },
                outOfStockCount: { $sum: { $cond: [{ $eq: ["$stock", 0] }, 1, 0] } },
                lowStockCount: { $sum: { $cond: [{ $and: [{ $gt: ["$stock", 0] }, { $lte: ["$stock", 5] }] }, 1, 0] } },
                healthyStockCount: { $sum: { $cond: [{ $gt: ["$stock", 5] }, 1, 0] } }
            }
        }
    ]);

    if (!agg || agg.length === 0) {
        return { totalProducts: 0, totalStock: 0, outOfStockCount: 0, lowStockCount: 0, healthyStockCount: 0 };
    }

    return {
        totalProducts: agg[0].totalProducts || 0,
        totalStock: agg[0].totalStock || 0,
        outOfStockCount: agg[0].outOfStockCount || 0,
        lowStockCount: agg[0].lowStockCount || 0,
        healthyStockCount: agg[0].healthyStockCount || 0
    };
}

/**
 * Retrieves comprehensive product-by-product performance metrics with pagination.
 * Handles products with zero sales gracefully.
 * 
 * @param {string|ObjectId} sellerId 
 * @param {Object} dateRange - { startDate, endDate, daysInPeriod }
 * @param {Object} options - { page, limit, sort, search, status }
 * @returns {Promise<Object>}
 */
async function getSellerProductPerformance(sellerId, { startDate, endDate, daysInPeriod }, {
    page = 1,
    limit = 10,
    sort = "revenue",
    search = "",
    stockStatus = "all"
} = {}) {
    if (!sellerId || !mongoose.Types.ObjectId.isValid(sellerId)) {
        return { products: [], totalCount: 0, totalPages: 0, currentPage: 1, limit: 10 };
    }
    const sellerObjId = new mongoose.Types.ObjectId(sellerId);

    // Build filter for seller's products
    const productFilter = { owner: sellerObjId, archivedAt:null };

    if (search && typeof search === "string" && search.trim()) {
        const safeSearch = search.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
        productFilter.title = { $regex: safeSearch, $options: "i" };
    }

    if (stockStatus === "out") {
        productFilter.stock = 0;
    } else if (stockStatus === "low") {
        productFilter.stock = { $gt: 0, $lte: 5 };
    } else if (stockStatus === "healthy") {
        productFilter.stock = { $gt: 5 };
    }

    // 1. Fetch matching seller products
    const allProducts = await Product.find(productFilter)
        .select("_id title price discountPrice discountPercentage stock category image sold createdAt")
        .lean();

    if (!allProducts || allProducts.length === 0) {
        return { products: [], totalCount: 0, totalPages: 0, currentPage: 1, limit: 10 };
    }

    const matchedProductIds = allProducts.map(p => p._id);

    // 2. Aggregate period sales for these products
    const salesAgg = await Order.aggregate([
        {
            $match: {
                "items.product": { $in: matchedProductIds },
                orderStatus: { $ne: "Cancelled" },
                returnStatus: { $ne: "Return Approved" },
                paymentStatus: { $nin: ["Refunded", "Refund Received", "Failed"] },
                createdAt: { $gte: startDate, $lte: endDate }
            }
        },
        { $unwind: "$items" },
        {
            $match: {
                "items.product": { $in: matchedProductIds }
            }
        },
        {
            $group: {
                _id: "$items.product",
                unitsSold: { $sum: "$items.quantity" },
                revenue: { $sum: { $multiply: ["$items.price", "$items.quantity"] } },
                orderIds: { $addToSet: "$_id" }
            }
        },
        {
            $project: {
                unitsSold: 1,
                revenue: 1,
                ordersCount: { $size: "$orderIds" }
            }
        }
    ]);

    const salesMap = new Map();
    for (const item of salesAgg) {
        salesMap.set(item._id.toString(), item);
    }

    // 3. Merge metrics
    let enriched = allProducts.map(prod => {
        const pIdStr = prod._id.toString();
        const sale = salesMap.get(pIdStr) || { unitsSold: 0, revenue: 0, ordersCount: 0 };

        let inventoryStatus = "Healthy";
        let inventoryClass = "emerald";
        if (prod.stock === 0) {
            inventoryStatus = "Out of Stock";
            inventoryClass = "red";
        } else if (prod.stock <= 5) {
            inventoryStatus = "Low Stock";
            inventoryClass = "amber";
        }

        const velocity = Math.round((sale.unitsSold / daysInPeriod) * 100) / 100;

        return {
            _id: prod._id,
            title: prod.title,
            price: prod.price,
            discountPrice: prod.discountPrice,
            discountPercentage: prod.discountPercentage,
            stock: prod.stock,
            lifetimeSold: prod.sold || 0,
            category: prod.category || "General",
            image: prod.image && prod.image.length > 0 ? prod.image[0] : null,
            unitsSold: sale.unitsSold,
            revenue: Math.round(sale.revenue * 100) / 100,
            ordersCount: sale.ordersCount,
            inventoryStatus,
            inventoryClass,
            salesVelocity: velocity,
            createdAt: prod.createdAt
        };
    });

    // 4. Sort
    switch (sort) {
        case "units":
            enriched.sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue);
            break;
        case "stock_asc":
            enriched.sort((a, b) => a.stock - b.stock);
            break;
        case "stock_desc":
            enriched.sort((a, b) => b.stock - a.stock);
            break;
        case "price_asc":
            enriched.sort((a, b) => a.price - b.price);
            break;
        case "price_desc":
            enriched.sort((a, b) => b.price - a.price);
            break;
        case "newest":
            enriched.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
            break;
        case "revenue":
        default:
            enriched.sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold);
            break;
    }

    // 5. Paginate
    const totalCount = enriched.length;
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
    const totalPages = Math.ceil(totalCount / safeLimit) || 1;
    const skip = (safePage - 1) * safeLimit;

    const paginatedProducts = enriched.slice(skip, skip + safeLimit);

    return {
        products: paginatedProducts,
        totalCount,
        totalPages,
        currentPage: safePage,
        limit: safeLimit
    };
}

module.exports = {
    getDateRangeBoundaries,
    getSellerKPIs,
    getSellerSalesTrend,
    getSellerTopProducts,
    getSellerInventoryStats,
    getSellerProductPerformance
};
