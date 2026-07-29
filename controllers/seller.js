const { User, Seller } = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");
const { asyncWrapper } = require("../utility/wrapAsync.js");
const cloudinary = require("cloudinary").v2;

// Show Seller's Products with Total Sold & Historical Revenue Calculation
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

    // 3. Calculate revenue strictly by adding the money from the orders (No multiplication)
    products = products.map(product => {
        let totalSold = 0;
        let totalRevenue = 0;

        orders.forEach(order => {
            order.items.forEach(item => {
                // Safely extract the ID in case Mongoose returned it as an object instead of a flat string
                let itemProductId = item.product._id ? item.product._id.toString() : item.product.toString();
                
                // If this item in the order matches the current product loop
                if (itemProductId === product._id.toString()) {
                    
                    // Track units sold
                    totalSold += (item.quantity || 1);

                    // STRICTLY add the money from the order. 
                    // This assumes the money for this item is saved under `item.price` in the Order model.
                    // It will just add the value exactly as it exists in the database.
                    totalRevenue += (item.price || 0); 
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

    
// });

// Render New Product Form
module.exports.renderNewProductForm = asyncWrapper(async (req, res) => {
    res.render("seller/product/new.ejs");
});

// Create New Product 
module.exports.createNewProduct = asyncWrapper(async (req, res) => {
    let { product } = req.body;
    let id = req.session.user._id;

    if (!req.files || req.files.length === 0) {
        req.flash("error", "Please upload at least one product image.");
        return res.redirect(`/api/seller/products/add`);
    }

    let newProduct = new Product({
        ...product,
        image: req.files.map((file) => ({
            filename: file.filename,
            url: file.path
        })),
        owner: id
    });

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
            totalValue = order.totalAmount || 0;

            orders.push({
                createdAt: order.createdAt,
                buyer: order.buyer,
                items: filteredItems,
                totalValue: totalValue
            });
        }
    }

    res.render("seller/orders.ejs", { orders });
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