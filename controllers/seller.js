const { User, Seller } = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");
const mongoose = require("mongoose");
const { asyncWrapper } = require("../utility/wrapAsync.js");
const cloudinary = require("cloudinary").v2;
const { performOrderCancellation } = require("../utility/orderLifecycle");
const notificationService = require("../utility/notifications");
const sellerAnalytics = require("../utility/sellerAnalytics");

// Show Seller's Products with Total Sold & Historical Revenue Calculation
module.exports.sellerProducts = asyncWrapper(async (req, res) => {
    const user = await User.findOne({
        username: req.session.user.username
    });

    if (!user) {
        req.flash("error", "Seller account not found.");
        return res.redirect("/api/products");
    }

    // 1. Find all products owned by this seller
    let products = await Product.find({
        owner: user._id
    }).lean();

    const productIds = products.map(p => p._id);

    // 2. Find all orders containing any of these products
    const orders = await Order.find({ "items.product": { $in: productIds } }).lean();

    // 3. Calculate revenue STRICTLY using the historical price saved in the Order database
    products = products.map(product => {
        let totalSold = 0;
        let totalRevenue = 0;

        orders.forEach(order => {
            order.items.forEach(item => {
                // Ensure the product ID from the order perfectly matches the product we are calculating
                if (item.product && item.product.toString() === product._id.toString()) {
                    
                    let qty = item.quantity || 1;
                    let lockedInPrice = item.price || 0; 
                    
                    // Add to total units sold
                    totalSold += qty;

                    // Add the actual money paid for this specific item in this specific order.
                    // Note: We only multiply by quantity here because 'price' is per-unit. 
                    // This has nothing to do with current product prices!
                    totalRevenue += (lockedInPrice * qty); 
                }
            });
        });

        return {
            ...product,
            sold: totalSold,
            revenue: totalRevenue
        };
    });

    res.render("seller/product/products.ejs", {
        user,
        products
    });
});

// Render New Product Form
module.exports.renderNewProductForm = asyncWrapper(async (req, res) => {
    res.render("seller/product/new.ejs");
});

// Create New Product 
// Create New Product 
module.exports.createNewProduct = asyncWrapper(async (req, res) => {
    let { product } = req.body;
    let id = req.session.user._id;

    if (!req.files || req.files.length === 0) {
        req.flash("error", "Please upload at least one product image.");
        return res.redirect(`/api/seller/products/add`);
    }

    // 1. Instantiate the product strictly with the text data first
    let newProduct = new Product(product);

    // 2. Explicitly assign the owner
    newProduct.owner = id;

    // 3. Map the images with safe fallbacks to guarantee Mongoose gets the data
    newProduct.image = req.files.map((file) => ({
        // Fallback to file.url or file.secure_url if file.path is undefined
        url: file.path || file.url || file.secure_url,
        // Fallback to originalname if filename is undefined
        filename: file.filename || file.public_id || file.originalname
    }));

    let productRes = await newProduct.save();
    
    if (!productRes) {
        req.flash("error", "Product could not be saved in Database");
        return res.redirect(`/api/seller/products/add`);
    }

    let objectId = productRes._id;
    let seller = await Seller.findById(id);
    if (seller) {
        seller.products.push(objectId);
        await seller.save();
    }

    req.flash("success", "Product Created Successfully");
    return res.redirect(`/api/seller/products`);
});

// Render Edit Product Form
module.exports.renderEditProductForm = asyncWrapper(async (req, res) => {
    let { id } = req.params;
    let product = await Product.findById(id);
    if (!product) {
        req.flash("error", "The Product You're Trying to edit doesn't exist.");
        return res.redirect("/api/products");
    }
    res.render("seller/product/edit.ejs", { product });
});

// Update Product Form
module.exports.updateProduct = asyncWrapper(async (req, res) => {
    let { id } = req.params;
    let { product } = req.body || {};

    if (!id || !Product.base.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid product ID");
        return res.redirect("/api/seller/products");
    }

    let oldProduct = await Product.findById(id);

    if (!oldProduct) {
        req.flash("error", "Product not found");
        return res.redirect("/api/seller/products");
    }

    const sellerId = req.session.user._id.toString();
    const ownerId = oldProduct.owner && oldProduct.owner._id ? oldProduct.owner._id.toString() : (oldProduct.owner ? oldProduct.owner.toString() : null);
    const isAdmin = req.session.user.role === "admin";

    if (ownerId !== sellerId && !isAdmin) {
        req.flash("error", "Unauthorized: You can only edit your own products.");
        return res.redirect("/api/seller/products");
    }

    // Whitelist allowed fields
    const { title, description, price, stock, category } = product || {};
    if (title) oldProduct.title = String(title).trim();
    if (description) oldProduct.description = String(description).trim();
    if (price !== undefined) {
        oldProduct.price = Math.max(0, Number(price) || 0);
        if (oldProduct.discountPercentage > 0) {
            const calc = oldProduct.price - (oldProduct.price * (oldProduct.discountPercentage / 100));
            oldProduct.discountPrice = Math.round(calc * 100) / 100;
        } else {
            oldProduct.discountPrice = null;
        }
    }
    if (stock !== undefined) oldProduct.stock = Math.max(0, Number(stock) || 0);
    if (category) oldProduct.category = String(category).trim();

    if (req.files && req.files.length > 0) {
        if (oldProduct.image && oldProduct.image.length > 0) {
            for (let image of oldProduct.image) {
                if (image && image.filename) {
                    await cloudinary.uploader.destroy(image.filename);
                }
            }
        }

        oldProduct.image = req.files.map((file) => ({
            filename: file.filename || file.public_id || file.originalname,
            url: file.path || file.url || file.secure_url
        }));
    }

    await oldProduct.save();
    req.flash("success", "Product Updated Successfully");
    return res.redirect(`/api/seller/products`);
});

// Seller Orders History (Optimized: queries only orders containing this seller's products)
module.exports.sellerOrders = asyncWrapper(async (req, res) => {
    const sellerId = req.session.user._id.toString();

    const sellerProducts = await Product.find({ owner: sellerId }).select("_id").lean();
    const sellerProductIds = sellerProducts.map(p => p._id);

    const orders = await Order.find({ "items.product": { $in: sellerProductIds } })
        .populate("buyer", "name email username")
        .populate("items.product")
        .sort({ createdAt: -1 });

    const sellerOrders = [];

    for (const order of orders) {
        const sellerItems = order.items.filter(item =>
            item.product &&
            item.product.owner &&
            item.product.owner.toString() === sellerId
        );

        if (sellerItems.length > 0) {
            let totalValue = sellerItems.reduce((sum, item) => {
                let itemPrice = item.price || (item.product && item.product.price) || 0;
                return sum + (itemPrice * (item.quantity || 1));
            }, 0);

            sellerOrders.push({
                ...order.toObject(),
                items: sellerItems,
                totalValue: totalValue
            });
        }
    }

    res.render("seller/orders.ejs", {
        orders: sellerOrders
    });
});

// Render Seller Customers & Orders History Page (Optimized query with indexing)
module.exports.renderCustomersPage = asyncWrapper(async (req, res) => {
    const sellerId = req.session.user._id.toString();

    const sellerProducts = await Product.find({ owner: sellerId }).select("_id").lean();
    const sellerProductIds = sellerProducts.map(p => p._id);

    const allOrders = await Order.find({ "items.product": { $in: sellerProductIds } })
        .populate('buyer', 'name email username')
        .populate('items.product')
        .sort({ createdAt: -1 });

    const orders = [];

    for (const order of allOrders) {
        let totalValue = 0;
        const filteredItems = [];

        if (order.items && order.items.length > 0) {
            order.items.forEach(item => {
                if (item.product && item.product.owner) {
                    const productOwnerId = item.product.owner.toString();
                    if (productOwnerId === sellerId) {
                        filteredItems.push({
                            product: item.product,
                            quantity: item.quantity || 1
                        });
                    }
                }
            });
        }

        if (filteredItems.length > 0) {
            totalValue = filteredItems.reduce((sum, item) => {
                let itemPrice = item.price || item.product.price || 0; 
                return sum + (itemPrice * item.quantity);
            }, 0);

            orders.push({
                _id: order._id,
                orderStatus: order.orderStatus,
                createdAt: order.createdAt,
                buyer: order.buyer,
                items: filteredItems,
                totalValue: totalValue
            });
        }
    }

    res.render("seller/orders.ejs", { orders });
});

// Update Order Status (Verifies seller ownership of at least one product in the order)
module.exports.updateOrderStatus = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    const { orderStatus } = req.body;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid order ID.");
        return res.redirect("/api/seller/customers");
    }

    const order = await Order.findById(id).populate("items.product");
    if (!order) {
        req.flash("error", "Order not found.");
        return res.redirect("/api/seller/customers");
    }

    const sellerId = req.session.user._id.toString();
    const isAdmin = req.session.user.role === "admin";

    // Ownership check: seller can only update orders containing products they own
    const ownsItemInOrder = order.items.some(item => {
        if (!item.product) return false;
        const ownerId = item.product.owner && item.product.owner._id 
            ? item.product.owner._id.toString() 
            : (item.product.owner ? item.product.owner.toString() : null);
        return ownerId === sellerId;
    });

    if (!ownsItemInOrder && !isAdmin) {
        req.flash("error", "Unauthorized: You do not have permission to update this order.");
        return res.redirect("/api/seller/customers");
    }

    const allowedStatuses = ["Placed", "Packed", "Shipped", "Delivered", "Cancelled"];
    if (!allowedStatuses.includes(orderStatus)) {
        req.flash("error", "Invalid order status value.");
        return res.redirect("/api/seller/customers");
    }

    if (order.orderStatus === "Cancelled") {
        req.flash("error", "Cannot modify an order that has already been cancelled.");
        return res.redirect("/api/seller/customers");
    }

    if (order.returnStatus === "Return Approved") {
        req.flash("error", "Cannot modify an order that has been returned and refunded.");
        return res.redirect("/api/seller/customers");
    }

    const prevStatus = order.orderStatus;

    if (orderStatus === "Cancelled") {
        const reason = req.body.cancellationReason || "Cancelled by seller";
        await performOrderCancellation(order, { initiator: "seller", reason });
    } else {
        if (prevStatus !== orderStatus) {
            order.orderStatus = orderStatus;
            await order.save();

            // Phase 10: In-App Notification on status transition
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
                console.error("[NOTIFICATION FAILURE] Seller status update notification error:", notifErr.message);
            }
        }
    }
    
    req.flash("success", `Order status updated to ${orderStatus}`);
    res.redirect("/api/seller/customers");
});

// Render Seller Discount Management Page
module.exports.renderDiscountPage = asyncWrapper(async (req, res) => {
    const sellerId = req.session.user._id.toString();

    const products = await Product.find({ owner: sellerId });

    res.render("seller/discount.ejs", { products });
});

// Update Product Discount & Calculate Percentage (Verifies seller owns product)
module.exports.updateProductDiscount = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    const { discountPercentage, newPrice } = req.body || {};

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid product ID.");
        return res.redirect("/api/seller/discount");
    }

    const product = await Product.findById(id);
    if (!product) {
        req.flash("error", "Product not found.");
        return res.redirect("/api/seller/discount");
    }

    const sellerId = req.session.user._id.toString();
    const ownerId = product.owner && product.owner._id ? product.owner._id.toString() : (product.owner ? product.owner.toString() : null);
    const isAdmin = req.session.user.role === "admin";

    // Strict backend ownership verification
    if (ownerId !== sellerId && !isAdmin) {
        req.flash("error", "Unauthorized: You can only modify discounts for your own products.");
        return res.redirect("/api/seller/discount");
    }

    let basePrice = Number(product.price);
    if (isNaN(basePrice) || basePrice < 0) {
        req.flash("error", "Invalid product base price.");
        return res.redirect("/api/seller/discount");
    }

    if (newPrice !== undefined && newPrice !== "" && !isNaN(Number(newPrice))) {
        let parsedNewPrice = parseFloat(newPrice);
        if (parsedNewPrice < 0 || parsedNewPrice > basePrice) {
            req.flash("error", "Discount price must be between 0 and the base price.");
            return res.redirect("/api/seller/discount");
        }
        let calculatedPercentage = basePrice > 0 ? Math.round(((basePrice - parsedNewPrice) / basePrice) * 100) : 0;
        
        product.discountPrice = parsedNewPrice;
        product.discountPercentage = calculatedPercentage;
    } else if (discountPercentage !== undefined && discountPercentage !== "" && !isNaN(Number(discountPercentage))) {
        let parsedPercentage = parseFloat(discountPercentage);
        if (parsedPercentage < 0 || parsedPercentage > 100) {
            req.flash("error", "Discount percentage must be between 0 and 100.");
            return res.redirect("/api/seller/discount");
        }
        let calculatedDiscountPrice = basePrice - (basePrice * (parsedPercentage / 100));
        
        product.discountPercentage = parsedPercentage;
        product.discountPrice = Math.round(calculatedDiscountPrice * 100) / 100;
    } else {
        product.discountPercentage = 0;
        product.discountPrice = null;
    }

    await product.save();
    req.flash("success", "Discount updated successfully!");
    return res.redirect("/api/seller/discount");
});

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

    res.render("seller/salesReport.ejs", {
        kpis,
        topProducts,
        dateRange,
        currUser: req.session.user
    });
});