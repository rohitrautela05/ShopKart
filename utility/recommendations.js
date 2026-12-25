const comparisonLimit = 2;
const mongoose = require("mongoose");
const Product = require("../models/Product");
const Order = require("../models/Order");
const { Buyer } = require("../models/User");

/**
 * Records a viewed product in the user's session.
 * Deduplicates, moves the item to the top, and bounds the list to 10 items.
 * 
 * @param {Object} req - Express request
 * @param {string|ObjectId} productId - Product ID to record
 */
function recordRecentlyViewed(req, productId) {
    if (!req || !req.session || !productId) return;
    const idStr = productId.toString();
    if (!mongoose.Types.ObjectId.isValid(idStr)) return;

    if (!Array.isArray(req.session.recentlyViewed)) {
        req.session.recentlyViewed = [];
    }

    // Deduplicate: remove existing occurrence
    const filtered = req.session.recentlyViewed.filter(id => id !== idStr);

    // Prepend to top and bound to max 10
    req.session.recentlyViewed = [idStr, ...filtered].slice(0, 10);
}

/**
 * Retrieves recently viewed products from the user's session.
 * Preserves exact chronological order and handles deleted products gracefully.
 * 
 * @param {Object} req - Express request
 * @param {Object} options - { excludeId, limit }
 * @returns {Promise<Array>} List of lean product objects
 */
async function getRecentlyViewedProducts(req, { excludeId = null, limit = 6 } = {}) {
    if (!req || !req.session || !Array.isArray(req.session.recentlyViewed) || req.session.recentlyViewed.length === 0) {
        return [];
    }

    const excludeStr = excludeId ? excludeId.toString() : null;
    const targetIds = req.session.recentlyViewed
        .filter(id => id !== excludeStr && mongoose.Types.ObjectId.isValid(id))
        .slice(0, limit);

    if (targetIds.length === 0) return [];

    const products = await Product.find({ archivedAt:null, _id: { $in: targetIds } })
        .select("title price discountPercentage discountPrice image category stock averageRating sold")
        .lean();

    // Sort to match exact chronological sequence in targetIds
    const idIndexMap = new Map(targetIds.map((id, idx) => [id, idx]));
    products.sort((a, b) => (idIndexMap.get(a._id.toString()) ?? 999) - (idIndexMap.get(b._id.toString()) ?? 999));

    return products;
}

/**
 * Retrieves related products in the same category.
 * Excludes the current product and prioritizes in-stock items.
 * 
 * @param {string|ObjectId} productId - Current product ID
 * @param {Object} options - { category, limit }
 * @returns {Promise<Array>} List of related products
 */
async function getRelatedProducts(productId, { category = null, limit = 4 } = {}) {
    if (!productId) return [];
    const prodId = new mongoose.Types.ObjectId(productId);

    let targetCategory = category;
    if (!targetCategory) {
        const prod = await Product.findById(prodId).select("category").lean();
        if (prod) targetCategory = prod.category;
    }

    const query = { archivedAt:null, stock:{$gt:0}, _id: { $ne: prodId } };
    if (targetCategory) {
        query.category = targetCategory;
    }

    const related = await Product.find(query)
        .select("title price discountPercentage discountPrice image category stock averageRating sold")
        .sort({ stock: -1, sold: -1, createdAt: -1 })
        .limit(limit)
        .lean();

    // If fewer than requested, supplement with top products from other categories
    if (related.length < limit) {
        const excludeIds = [prodId, ...related.map(r => r._id)];
        const supplement = await Product.find({ archivedAt:null, stock:{$gt:0}, _id: { $nin: excludeIds } })
            .select("title price discountPercentage discountPrice image category stock averageRating sold")
            .sort({ sold: -1, stock: -1, createdAt: -1 })
            .limit(limit - related.length)
            .lean();

        return [...related, ...supplement];
    }

    return related;
}

/**
 * Computes deterministic personalized product recommendations based on user history.
 * Analyzes categories from recently viewed products, wishlist, and past orders.
 * Falls back to popular/newest products if history is sparse.
 * 
 * @param {Object} req - Express request
 * @param {Object} options - { limit }
 * @returns {Promise<Array>} Recommended products
 */
async function getPersonalizedRecommendations(req, { limit = 6, exclude = [] } = {}) {
    const categoryFrequency = new Map();
    const excludeIds = new Set(exclude.map(String));

    // 1. Collect categories from recently viewed products
    if (req && req.session && Array.isArray(req.session.recentlyViewed) && req.session.recentlyViewed.length > 0) {
        req.session.recentlyViewed.forEach(id => excludeIds.add(id));
        const viewedProds = await Product.find({ archivedAt:null, _id: { $in: req.session.recentlyViewed } })
            .select("category")
            .lean();

        for (const p of viewedProds) {
            if (p.category) {
                categoryFrequency.set(p.category, (categoryFrequency.get(p.category) || 0) + 2);
            }
        }
    }

    // 2. If user is authenticated buyer, collect categories from wishlist and orders
    if (req && req.session && req.session.user && req.session.user._id && req.session.user.role === "buyer") {
        const userId = req.session.user._id;

        try {
            // Wishlist items
            const buyer = await Buyer.findById(userId)
                .select("wishlist")
                .populate({ path: "wishlist", populate: { path: "items", select: "category", match:{archivedAt:null} } })
                .lean();

            if (buyer && buyer.wishlist && Array.isArray(buyer.wishlist.items)) {
                for (const item of buyer.wishlist.items) {
                    if (item && item._id) {
                        excludeIds.add(item._id.toString());
                        if (item.category) {
                            categoryFrequency.set(item.category, (categoryFrequency.get(item.category) || 0) + 3);
                        }
                    }
                }
            }

            // Past Order items
            const pastOrders = await Order.find({ buyer: userId, orderStatus:{$ne:"Cancelled"}, returnStatus:{$ne:"Return Approved"} }).sort({createdAt:-1})
                .select("items.product")
                .populate({ path: "items.product", select: "category" })
                .limit(5)
                .lean();

            for (const order of pastOrders) {
                if (Array.isArray(order.items)) {
                    for (const item of order.items) {
                        if (item && item.product && item.product._id) {
                            excludeIds.add(item.product._id.toString());
                            if (item.product.category) {
                                categoryFrequency.set(item.product.category, (categoryFrequency.get(item.product.category) || 0) + 4);
                            }
                        }
                    }
                }
            }
        } catch (err) {
            console.error("Personalized recommendations history lookup error:", err);
        }
    }

    // Sort categories by interaction weight
    const sortedCategories = Array.from(categoryFrequency.entries())
        .sort((a, b) => b[1] - a[1])
        .map(entry => entry[0]);

    let recommended = [];

    if (sortedCategories.length > 0) {
        const targetCategories = sortedCategories.slice(0, 3);
        recommended = await Product.find({ archivedAt:null,
            category: { $in: targetCategories },
            stock: { $gt: 0 },
            _id: { $nin: Array.from(excludeIds).map(id => new mongoose.Types.ObjectId(id)) }
        })
        .select("title price discountPercentage discountPrice image category stock averageRating sold")
        .sort({ sold: -1, averageRating: -1, createdAt: -1 })
        .limit(limit)
        .lean();
    }

    // Fallback: If recommended count is below limit, fill with top-selling & in-stock products
    if (recommended.length < limit) {
        const currentExcluded = [
            ...Array.from(excludeIds).map(id => new mongoose.Types.ObjectId(id)),
            ...recommended.map(p => p._id)
        ];

        const fallback = await Product.find({ archivedAt:null,
            _id: { $nin: currentExcluded },
            stock: { $gt: 0 }
        })
        .select("title price discountPercentage discountPrice image category stock averageRating sold")
        .sort({ sold: -1, averageRating: -1, createdAt: -1 })
        .limit(limit - recommended.length)
        .lean();

        recommended = [...recommended, ...fallback];
    }

    return recommended;
}

/**
 * Adds a product to the user's comparison list.
 * Enforces the comparison limit and prevents duplicates.
 * 
 * @param {Object} req - Express request
 * @param {string|ObjectId} productId - Product ID to compare
 * @returns {Promise<Object>} { success, message, comparisonCount }
 */
async function addToComparison(req, productId) {
    if (!req || !req.session) {
        return { success: false, message: "Session unavailable." };
    }
    if (!productId || !mongoose.Types.ObjectId.isValid(productId)) {
        return { success: false, message: "Invalid product ID." };
    }

    const idStr = productId.toString();
    if (!Array.isArray(req.session.comparison)) {
        req.session.comparison = [];
    }

    if (req.session.comparison.length) await getComparisonProducts(req);
    if (req.session.comparison.includes(idStr)) {
        return {
            success: true,
            message: "Product is already in comparison.",
            comparisonCount: req.session.comparison.length
        };
    }

    if (req.session.comparison.length >= comparisonLimit) {
        return {
            success: false,
            message: "Remove one of the two products before comparing another.",
            comparisonCount: req.session.comparison.length
        };
    }

    const product = await Product.findOne({_id:idStr, archivedAt:null}).select("_id title").lean();
    if (!product) {
        return { success: false, message: "Product not found." };
    }

    req.session.comparison.push(idStr);

    return {
        success: true,
        message: `"${product.title}" added to comparison.`,
        comparisonCount: req.session.comparison.length
    };
}

/**
 * Removes a product from the user's comparison list.
 * 
 * @param {Object} req - Express request
 * @param {string|ObjectId} productId - Product ID to remove
 * @returns {Object} { success, message, comparisonCount }
 */
function removeFromComparison(req, productId) {
    if (!req || !req.session) {
        return { success: false, message: "Session unavailable." };
    }
    if (!Array.isArray(req.session.comparison)) {
        req.session.comparison = [];
    }

    const idStr = productId ? productId.toString() : "";
    req.session.comparison = req.session.comparison.filter(id => id !== idStr);

    return {
        success: true,
        message: "Product removed from comparison.",
        comparisonCount: req.session.comparison.length
    };
}

/**
 * Clears the user's comparison list.
 * 
 * @param {Object} req - Express request
 * @returns {Object} { success, message }
 */
function clearComparison(req) {
    if (req && req.session) {
        req.session.comparison = [];
    }
    return { success: true, message: "Comparison list cleared." };
}

/**
 * Retrieves full product details for items in the user's comparison list.
 * Handles deleted products gracefully and synchronizes the session.
 * 
 * @param {Object} req - Express request
 * @returns {Promise<Array>} List of compared products
 */
async function getComparisonProducts(req) {
    if (!req || !req.session || !Array.isArray(req.session.comparison) || req.session.comparison.length === 0) {
        return [];
    }

    const validIds = req.session.comparison.filter(id => mongoose.Types.ObjectId.isValid(id));
    if (validIds.length === 0) {
        req.session.comparison = [];
        return [];
    }

    const products = await Product.find({ archivedAt:null, _id: { $in: validIds } })
        .select("title description price discountPercentage discountPrice stock sold image category averageRating reviewCount")
        .lean();

    // Preserve exact order from session
    const idMap = new Map(products.map(p => [p._id.toString(), p]));
    const ordered = validIds.map(id => idMap.get(id)).filter(Boolean);

    // Sync session with surviving products in case any were deleted from DB
    req.session.comparison = ordered.map(p => p._id.toString());

    return ordered;
}

module.exports = {
    comparisonLimit,
    recordRecentlyViewed,
    getRecentlyViewedProducts,
    getRelatedProducts,
    getPersonalizedRecommendations,
    addToComparison,
    removeFromComparison,
    clearComparison,
    getComparisonProducts
};
