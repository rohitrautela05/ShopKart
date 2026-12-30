const Product = require("../models/Product");
const Order = require("../models/Order");
const { asyncWrapper } = require("../utility/wrapAsync.js");
const recommendations = require("../utility/recommendations");
const { json,problem } = require("../utility/httpFeedback");

// Helper to escape regex special characters to prevent ReDoS and query injection
function escapeRegex(text) {
    return text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
}

// Helper to build MongoDB filter and sort criteria from request query
function buildProductFilterAndSort(query) {
    const filter = { archivedAt:null };

    // 1. Search Query (sanitized & regex-escaped, max 100 chars)
    const rawQ = query.q;
    let sanitizedQuery = "";
    if (rawQ && typeof rawQ === "string" && rawQ.trim()) {
        sanitizedQuery = rawQ.trim().slice(0, 100);
        const safeRegex = new RegExp(escapeRegex(sanitizedQuery), "i");
        filter.$or = [
            { title: safeRegex },
            { category: safeRegex },
            { description: safeRegex }
        ];
    }

    // 2. Category Filter
    if (query.category && typeof query.category === "string" && query.category.trim() && query.category.trim().toLowerCase() !== "all") {
        filter.category = query.category.trim();
    }

    // 3. Price Filter (minPrice and maxPrice)
    const bound = v => typeof v === "string" && v.trim() && Number.isFinite(+v) && +v >= 0 ? +v : null;
    let low = bound(query.minPrice), high = bound(query.maxPrice);
    if (low != null && high != null && low > high) [low, high] = [high, low];
    if (low != null || high != null) {
        filter.salePrice = {};
        if (low != null) filter.salePrice.$gte = low;
        if (high != null) filter.salePrice.$lte = high;
    }

    // 4. Stock Availability Filter
    if (query.inStock === "true" || query.inStock === "1" || query.inStock === "on") {
        filter.stock = { $gt: 0 };
    }

    // 5. Discount Filter
    if (query.hasDiscount === "true" || query.hasDiscount === "1" || query.hasDiscount === "on") {
        filter.discountPercentage = { $gt: 0 };
    }

    // 6. Rating Filter
    const minRating = parseFloat(query.minRating);
    if (!isNaN(minRating) && minRating >= 1 && minRating <= 5) {
        filter.averageRating = { $gte: minRating };
    }

    // 7. Strict Whitelist Sorting (Prevents arbitrary Mongo operator or field injection)
    const allowedSorts = ["newest", "price_asc", "price_desc", "rating", "discount", "popular"];
    const sort = allowedSorts.includes(query.sort) ? query.sort : "newest";
    let sortOption = { createdAt: -1 };

    if (sort === "price_asc") {
        sortOption = { salePrice: 1, _id: 1 };
    } else if (sort === "price_desc") {
        sortOption = { salePrice: -1, _id: -1 };
    } else if (sort === "rating") {
        sortOption = { averageRating: -1, reviewCount: -1, createdAt: -1 };
    } else if (sort === "discount") {
        sortOption = { discountPercentage: -1, createdAt: -1 };
    } else if (sort === "popular") {
        sortOption = { sold: -1, createdAt: -1 };
    } else {
        sortOption = { createdAt: -1 };
    }

    return { filter, sortOption, sanitizedQuery, sort, low, high };
}

// 1. All Products with Server-Side Pagination, Filtering & Sorting
module.exports.allProducts = asyncWrapper(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(48, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const { filter, sortOption, sanitizedQuery, sort, low, high } = buildProductFilterAndSort(req.query);
    const { salePrice, ...criteria } = filter;
    const stages = [{ $match: criteria }];
    if (salePrice || sortOption.salePrice) {
        stages.push({ $set: { salePrice: { $ifNull: ["$discountPrice", "$price"] } } });
        if (salePrice) stages.push({ $match: { salePrice } });
    }
    const [counts, availableCategories] = await Promise.all([
        Product.aggregate([...stages, { $count: "total" }]),
        require("../services/catalog").listCategories()
    ]);
    const totalProducts = counts[0]?.total || 0;
    const totalPages = Math.ceil(totalProducts / limit) || 1;
    const currentPage = Math.min(page, totalPages);
    const products = await
        Product.aggregate([...stages, { $sort: { ...sortOption, _id: sortOption._id || 1 } },
            { $skip: (currentPage - 1) * limit }, { $limit: limit },
            { $project: { title:1, image:1, category:1, price:1, discountPrice:1, discountPercentage:1,
                averageRating:1, reviewCount:1, stock:1 } }]);
    const recommendedProducts =
        (!req.session.user || req.session.user.role === "buyer") && totalProducts && !sanitizedQuery && !req.query.category && Object.keys(filter).length === 1 && currentPage === 1 ? await recommendations.getPersonalizedRecommendations(req, { limit: 4, exclude:products.map(p=>p._id) }) : [];

    // Construct URL query parameters string excluding 'page' to preserve all filters during pagination
    const queryParams = { ...req.query };
    delete queryParams.page;
    if (limit !== 12) queryParams.limit = limit;
    else delete queryParams.limit;

    const searchParams = new URLSearchParams();
    for (const [key, val] of Object.entries(queryParams)) {
        if (val !== undefined && val !== null && val !== "") {
            searchParams.set(key, val);
        }
    }
    const queryString = searchParams.toString();
    const paginationBase = queryString ? `/api/products?${queryString}&` : '/api/products?';

    for (const item of [...products, ...recommendedProducts]) {
        const image = item.image?.[0];
        if (image?.url?.startsWith("https://res.cloudinary.com/")) {
            image.url = image.url.replace("/image/upload/", "/image/upload/c_limit,w_640,f_auto,q_auto/");
        }
    }
    res.render("products/index.ejs", {
        catalogPage: true,
        products,
        currentPage,
        totalPages,
        totalProducts,
        limit,
        searchQuery: sanitizedQuery,
        currentFilters: {
            q: sanitizedQuery,
            category: req.query.category || "",
            sort: sort || "newest",
            minPrice: low ?? "",
            maxPrice: high ?? "",
            minRating: req.query.minRating || "",
            inStock: req.query.inStock === "true" || req.query.inStock === "1" || req.query.inStock === "on",
            hasDiscount: req.query.hasDiscount === "true" || req.query.hasDiscount === "1" || req.query.hasDiscount === "on"
        },
        availableCategories: (availableCategories || []).filter(c => c && typeof c === 'string').sort(),
        recommendedProducts: recommendedProducts || [],
        paginationBase
    });
});

// 2. Show Product Page (Validates ObjectId)
module.exports.showProduct = asyncWrapper(async (req, res) => {
    let { id } = req.params;

    if (!id || !Product.base.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid product ID");
        return res.redirect("/api/products");
    }

    let product = await Product.findOne({_id:id, archivedAt:null}).populate("owner", "name username").populate({
        path: "reviews", options:{sort:{createdAt:-1}},
        populate: {
            path: "user",
            select: "name username"
        }
    });

    if (!product) {
        req.flash("error", "This listing is no longer available. Browse similar products below.");
        return res.redirect("/api/products");
    }

    const shopping = !req.session.user || req.session.user.role === "buyer";
    if (shopping) recommendations.recordRecentlyViewed(req, product._id);

    // Fetch related products and recently viewed products in parallel
    const [variants, relatedProducts, recentlyViewedProducts] = await Promise.all([
        product.variantGroup ? Product.find({ archivedAt:null, owner:product.populated('owner') || product.owner, variantGroup:product.variantGroup })
            .select("title variantLabel stock").sort({variantLabel:1}).lean() : [],
        shopping ? recommendations.getRelatedProducts(product._id, { category: product.category, limit: 4 }) : [],
        shopping ? recommendations.getRecentlyViewedProducts(req, { excludeId: product._id, limit: 6 }) : []
    ]);

    // Check if current product is already in comparison
    const isInComparison = Array.isArray(req.session.comparison) && req.session.comparison.includes(product._id.toString());

    // Check if current buyer has purchased this product
    let hasPurchased = false;
    if (req.session && req.session.user && req.session.user.role === "buyer") {
        const delivered = await Order.exists({
            orderStatus: "Delivered",
            buyer: req.session.user._id,
            "items.product": product._id
        });
        hasPurchased = Boolean(delivered);
    }

    res.render("products/show.ejs", {
        variants,
        product,
        hasPurchased,
        relatedProducts: relatedProducts || [],
        recentlyViewedProducts: recentlyViewedProducts.filter(row=>!relatedProducts.some(p=>String(p._id)===String(row._id))).slice(0,4),
        isInComparison
    });
});

// 3. Safe Regex Product Search with Server-Side Pagination
module.exports.searchProducts = async (req, res, next) => {
    try {
        const rawQ = req.query.q;
        if (!rawQ || typeof rawQ !== "string" || !rawQ.trim()) {
            return res.redirect("/api/products");
        }

        return module.exports.allProducts(req, res, next);
    } catch (err) {
        req.flash("error", "Error searching for products");
        res.redirect("/api/products");
    }
};

// Both management surfaces use the same transaction and feedback.
module.exports.listingAction = action => asyncWrapper(async (req, res) => {
    const actor = req.session.user;
    const target = "/api/" + actor.role + "/products";
    const { removeListing, setArchived, ListingConflict } = require("../services/listings");
    function reply(status,message) {
        const success=status===200;
        if (json(req)) {
            if (!success) return problem(req,res,status,message,{href:target});
            return res.json({success,message,href:target});
        }
        req.flash(success?"success":"error",message);
        return res.redirect(target);
    }
    if (!Product.base.isObjectIdOrHexString(req.params.id)) return reply(400,"Invalid listing reference.");
    try {
        const product = action === "delete" ? await removeListing(req.params.id, actor)
            : await setArchived(req.params.id, actor, action === "archive");
        const message = {
            archive:"Listing archived. Find it under Archived to restore it.",
            restore:"Listing restored. Customers can buy it when it is in stock.",
            delete:"Unused listing deleted."
        };
        return product ? reply(200,message[action]) : reply(404,"Listing unavailable.");
    } catch (err) {
        if (!(err instanceof ListingConflict)) throw err;
        return reply(409,err.message);
    }
});

// 5. Product Comparison Controllers
module.exports.renderComparePage = asyncWrapper(async (req, res) => {
    const comparisonProducts = await recommendations.getComparisonProducts(req);
    res.locals.compareCount = comparisonProducts.length;
    res.render("products/compare.ejs", {
        products: comparisonProducts || [],
        comparisonLimit: recommendations.comparisonLimit,
        comparisonProducts: comparisonProducts || []
    });
});

module.exports.addCompareProduct = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    const isJson = req.xhr || (req.headers.accept && req.headers.accept.includes("json"));

    const result = await recommendations.addToComparison(req, id);

    if (isJson) {
        return res.status(result.success ? 200 : 400).json(result);
    }

    if (!result.success) {
        req.flash("error", result.message);
    } else {
        req.flash("success", result.message);
    }

    return res.redirect("/api/products/compare");
});

module.exports.removeCompareProduct = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    const isJson = req.xhr || (req.headers.accept && req.headers.accept.includes("json"));

    const result = recommendations.removeFromComparison(req, id);

    if (isJson) {
        return res.status(200).json(result);
    }

    req.flash("success", result.message);
    return res.redirect("/api/products/compare");
});

module.exports.clearCompareProducts = asyncWrapper(async (req, res) => {
    const isJson = req.xhr || (req.headers.accept && req.headers.accept.includes("json"));

    const result = recommendations.clearComparison(req);

    if (isJson) {
        return res.status(200).json(result);
    }

    req.flash("success", result.message);
    return res.redirect("/api/products/compare");
});

module.exports.buildProductFilterAndSort = buildProductFilterAndSort;
module.exports.escapeRegex = escapeRegex;