const { User, Seller } = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");
const { asyncWrapper } = require("../utility/wrapAsync.js");
const cloudinary = require("cloudinary").v2;

// Show Seller's Products with Total Sold & Historical Revenue Calculation
module.exports.sellerProducts = asyncWrapper(async (req, res) => {
    const user = await User.findOne({
        username: req.session.user.username
    });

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
    seller.products.push(objectId);
    await seller.save();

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
    let { product } = req.body;

    let oldProduct = await Product.findById(id);

    if (!oldProduct) {
        req.flash("error", "Product not found");
        return res.redirect("/api/products");
    }

    if (req.files && req.files.length > 0) {
        for (let image of oldProduct.image) {
            await cloudinary.uploader.destroy(image.filename);
        }
    }

    let productToBeUpdated = await Product.findByIdAndUpdate(id, { ...product }, { new: true });
    
    if (req.files && req.files.length > 0) {
        productToBeUpdated.image = req.files.map((file) => {
            return {
                filename: file.filename,
                url: file.path,
            };
        });

        await productToBeUpdated.save();
    }
    req.flash("success", "Product Updated Successfully");
    return res.redirect(`/api/seller/products`);
});

// Seller Orders History
module.exports.sellerOrders = asyncWrapper(async (req, res) => {
    const sellerId = req.session.user._id;

    const orders = await Order.find()
        .populate("buyer")
        .populate("items.product");

    const sellerOrders = [];

    for (const order of orders) {
        const sellerItems = order.items.filter(item =>
            item.product &&
            item.product.owner &&
            item.product.owner.toString() === sellerId.toString()
        );

        if (sellerItems.length > 0) {
            sellerOrders.push({
                ...order.toObject(),
                items: sellerItems
            });
        }
    }

    res.render("seller/orders.ejs", {
        orders: sellerOrders
    });
});

// Render Seller Customers & Orders History Page
module.exports.renderCustomersPage = asyncWrapper(async (req, res) => {
    const sellerId = req.session.user._id.toString();

    const sellerProducts = await Product.find({ owner: sellerId });
    const sellerProductIds = sellerProducts.map(p => p._id.toString());

    const allOrders = await Order.find({})
        .populate('buyer')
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

// Update Order Status
// Update Order Status[cite: 3]
module.exports.updateOrderStatus = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    const { orderStatus } = req.body;
    
    // Prepare the update fields[cite: 3]
    let updateData = { orderStatus: orderStatus };

    // Automatically change payment status to Refund Received if the order is cancelled
    if (orderStatus === 'Cancelled') {
        updateData.paymentStatus = 'Refund Received';
    }

    // Find the order by ID and update the status and payment status[cite: 3]
    const updatedOrder = await Order.findByIdAndUpdate(
        id, 
        updateData, 
        { new: true, runValidators: true } 
    );

    if (!updatedOrder) {
        req.flash("error", "Order not found or could not be updated.");
        return res.redirect("back");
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

// Update Product Discount & Calculate Percentage
module.exports.updateProductDiscount = asyncWrapper(async (req, res) => {
    const { id } = req.params;
    const { discountPercentage, newPrice } = req.body;

    const product = await Product.findById(id);
    if (!product) {
        req.flash("error", "Product not found.");
        return res.redirect("/api/seller/discount");
    }

    let basePrice = product.price;

    if (newPrice && parseFloat(newPrice) < basePrice) {
        let parsedNewPrice = parseFloat(newPrice);
        let calculatedPercentage = Math.round(((basePrice - parsedNewPrice) / basePrice) * 100);
        
        product.discountPrice = parsedNewPrice;
        product.discountPercentage = calculatedPercentage;
    } else if (discountPercentage) {
        let parsedPercentage = parseFloat(discountPercentage);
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