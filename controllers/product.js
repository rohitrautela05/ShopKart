const cloudinary = require('cloudinary').v2;
const Product = require("../models/Product");
const Order = require("../models/Order");
const Cart = require("../models/Cart");
const Wishlist = require("../models/Wishlist");
const Review = require("../models/Reviews");
const { Seller } = require("../models/User");
const { asyncWrapper } = require("../utility/wrapAsync.js");

// Helper to escape regex special characters to prevent ReDoS and query injection
function escapeRegex(text) {
    return text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
}

// Helper to build MongoDB filter and sort criteria from request query
function buildProductFilterAndSort(query) {
    const filter = {};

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
    const minPrice = parseFloat(query.minPrice);
    const maxPrice = parseFloat(query.maxPrice);
    if (!isNaN(minPrice) && minPrice >= 0 && !isNaN(maxPrice) && maxPrice >= minPrice) {
        filter.price = { $gte: minPrice, $lte: maxPrice };
    } else if (!isNaN(minPrice) && minPrice >= 0) {
        filter.price = { $gte: minPrice };
    } else if (!isNaN(maxPrice) && maxPrice >= 0) {
        filter.price = { $lte: maxPrice };
    }

    // 4. Stock Availability Filter
    if (query.inStock === "true" || query.inStock === "1" || query.inStock === "on") {
        filter.stock = { $gt: 0 };
    }

    // 5. Discount Filter
    if (query.hasDiscount === "true" || query.hasDiscount === "1" || query.hasDiscount === "on") {
        filter.discountPercentage = { $gt: 0 };
    }

    // 6. Sorting
    let sortOption = { createdAt: -1 }; // default newest
    const sort = query.sort;
    if (sort === "price_asc") {
        sortOption = { price: 1 };
    } else if (sort === "price_desc") {
        sortOption = { price: -1 };
    } else if (sort === "discount") {
        sortOption = { discountPercentage: -1 };
    } else if (sort === "popular") {
        sortOption = { sold: -1, createdAt: -1 };
    } else if (sort === "newest") {
        sortOption = { createdAt: -1 };
    }

    return { filter, sortOption, sanitizedQuery };
}

// 1. All Products with Server-Side Pagination, Filtering & Sorting
module.exports.allProducts = asyncWrapper(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(48, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const skip = (page - 1) * limit;

    const { filter, sortOption, sanitizedQuery } = buildProductFilterAndSort(req.query);

    const [totalProducts, products, availableCategories] = await Promise.all([
        Product.countDocuments(filter),
        Product.find(filter)
            .populate("owner", "name username")
            .sort(sortOption)
            .skip(skip)
            .limit(limit)
            .lean(),
        Product.distinct("category")
    ]);

    const totalPages = Math.ceil(totalProducts / limit) || 1;

    // Construct URL query parameters string excluding 'page' to preserve all filters during pagination
    const queryParams = { ...req.query };
    delete queryParams.page;

    const searchParams = new URLSearchParams();
    for (const [key, val] of Object.entries(queryParams)) {
        if (val !== undefined && val !== null && val !== "") {
            searchParams.set(key, val);
        }
    }
    const queryString = searchParams.toString();
    const paginationBase = queryString ? `/api/products?${queryString}&` : '/api/products?';

    res.render("products/index.ejs", {
        products,
        currentPage: page,
        totalPages,
        totalProducts,
        limit,
        searchQuery: sanitizedQuery || req.query.q || "",
        currentFilters: {
            q: sanitizedQuery || req.query.q || "",
            category: req.query.category || "",
            sort: req.query.sort || "newest",
            minPrice: req.query.minPrice || "",
            maxPrice: req.query.maxPrice || "",
            inStock: req.query.inStock === "true" || req.query.inStock === "1" || req.query.inStock === "on",
            hasDiscount: req.query.hasDiscount === "true" || req.query.hasDiscount === "1" || req.query.hasDiscount === "on"
        },
        availableCategories: (availableCategories || []).filter(c => c && typeof c === 'string').sort(),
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

    let product = await Product.findById(id).populate("owner", "name username email").populate({
        path: "reviews", 
        populate: {
            path: "user",
            select: "name username"
        }
    });

    if (!product) {
        req.flash("error", "Product Not Found");
        return res.redirect("/api/products");
    }

    // Check if the logged-in user actually bought this product
    let hasPurchased = false;
    
    if (req.session.user && req.session.user.role === 'buyer') {
        const order = await Order.findOne({
            buyer: req.session.user._id,
            'items.product': product._id,
        }).select("_id").lean();

        if (order) {
            hasPurchased = true;
        }
    }

    res.render("products/show.ejs", { product, hasPurchased });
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
        console.error("Search error:", err);
        req.flash("error", "Error searching for products");
        res.redirect("/api/products");
    }
};

// 4. Destroy Product (Referential Integrity on Cart/Wishlist/Reviews)
module.exports.destroyProduct = asyncWrapper(async (req, res) => {
    let { id } = req.params;

    if (!id || !Product.base.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid product ID");
        return res.redirect("/api/products");
    }

    let productToBeDeleted = await Product.findById(id);
    if (!productToBeDeleted) {
        req.flash("error", "Product not found");
        return res.redirect("/api/products");
    }
    await Product.findByIdAndDelete(id);

    if (productToBeDeleted.image && productToBeDeleted.image.length > 0) {
        for (let image of productToBeDeleted.image) {
            if (image && image.filename) {
                await cloudinary.uploader.destroy(image.filename).catch(() => {});
            }
        }
    }

    // Clean up reviews on this product
    if (productToBeDeleted.reviews && productToBeDeleted.reviews.length > 0) {
        await Review.deleteMany({ _id: { $in: productToBeDeleted.reviews } });
    }

    // Remove references from carts (structured schema + legacy fallback) and wishlists
    await Cart.updateMany({ "items.product": id }, { $pull: { items: { product: id } } });
    await Cart.updateMany({ items: id }, { $pull: { items: id } }); // Legacy fallback
    await Wishlist.updateMany({ items: id }, { $pull: { items: id } });

    if (productToBeDeleted.owner) {
        await Seller.findByIdAndUpdate(productToBeDeleted.owner, { $pull: { products: id } });
    }

    req.flash("success", "Product Deleted successfully");
    res.redirect("/api/seller/products");
});