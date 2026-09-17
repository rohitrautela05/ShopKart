const express = require("express");
const Product = require("../models/Product");
const Order = require("../models/Order");
const { User, Buyer, Seller } = require("../models/User");
const Review = require("../models/Reviews");
const Cart = require("../models/Cart");
const Wishlist = require("../models/Wishlist");
const { isLoggedIn, isAdmin } = require("../middleware/middleware");
const mongoose = require("mongoose");
const router = express.Router();
const cloudinary = require("cloudinary").v2;
const multer = require("multer");
const { storage } = require("../cloudConfig");
const upload = multer({ storage });

// Enforce admin authentication across all admin routes
router.use(isLoggedIn, isAdmin);

router.get("/", (req, res) => {
    return res.redirect("/api/admin/dashboard");
});

router.get("/dashboard", async (req, res) => {
    try {
        const [totalUsers, totalOrders, stockAgg, salesAgg, recentOrders] = await Promise.all([
            User.countDocuments(),
            Order.countDocuments(),
            Product.aggregate([{ $group: { _id: null, totalStock: { $sum: "$stock" } } }]),
            Order.aggregate([
                { $match: { paymentStatus: "Paid" } },
                { $group: { _id: null, totalSales: { $sum: "$totalAmount" } } }
            ]),
            Order.find()
                .sort({ createdAt: -1 })
                .limit(5)
                .populate("buyer", "name username email")
                .lean()
        ]);

        const stocks = (stockAgg && stockAgg.length > 0) ? (stockAgg[0].totalStock || 0) : 0;
        const totalSales = (salesAgg && salesAgg.length > 0) ? (salesAgg[0].totalSales || 0) : 0;

        res.render("admin/dashboard.ejs", {
            stocks,
            totalUsers,
            totalOrders,
            totalSales,
            recentOrders: recentOrders || []
        });
    } catch (err) {
        console.error("Dashboard error:", err);
        req.flash("error", "Failed to load dashboard");
        res.redirect("/api/products");
    }
});

// Admin Orders Management with Server-Side Pagination
router.get("/orders", async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
        const skip = (page - 1) * limit;

        const totalOrders = await Order.countDocuments();
        const totalPages = Math.ceil(totalOrders / limit) || 1;

        const orders = await Order.find()
            .populate("buyer", "name username email")
            .populate("items.product", "title price image")
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean();

        res.render("admin/orders/index.ejs", {
            orders: orders || [],
            currentPage: page,
            totalPages,
            totalOrders,
            limit
        });
    } catch (err) {
        console.error("Admin orders error:", err);
        req.flash("error", "Failed to load orders");
        res.redirect("/api/admin/dashboard");
    }
});

router.get("/sales-report", (req, res) => {
    res.render("admin/salesReport.ejs");
});

// User Management with Server-Side Pagination
router.get("/users", async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
        const skip = (page - 1) * limit;

        const totalUsers = await User.countDocuments();
        const totalPages = Math.ceil(totalUsers / limit) || 1;

        const users = await User.find()
            .select("-password")
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean();

        res.render("admin/users/index.ejs", {
            users,
            currentPage: page,
            totalPages,
            totalUsers,
            limit
        });
    } catch (err) {
        console.error("Admin users error:", err);
        req.flash("error", "Failed to load users");
        res.redirect("/api/admin/dashboard");
    }
});

// Render Edit form
router.get("/users/:id/edit", async (req, res) => {
    try {
        if (!req.params.id || !mongoose.Types.ObjectId.isValid(req.params.id)) {
            req.flash("error", "Invalid user ID");
            return res.redirect("/api/admin/users");
        }
        let user = await User.findById(req.params.id);
        if (!user) {
            req.flash("error", "User not found");
            return res.redirect("/api/admin/users");
        }
        res.render("admin/users/edit.ejs", { user });
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to find user");
        res.redirect("/api/admin/users");
    }
});

// Update the User
router.put("/users/:id", upload.single('user[image]'), async (req, res) => {
    let { id } = req.params;
    try {
        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            req.flash("error", "Invalid user ID");
            return res.redirect("/api/admin/users");
        }
        let user = await User.findById(id);
        if (!user) {
            req.flash("error", "User not found");
            return res.redirect("/api/admin/users");
        }

        const { name, username, email, role } = req.body.user || {};

        if (!name || !username || !email) {
            req.flash("error", "Name, username, and email are required.");
            return res.redirect(`/api/admin/users/${id}/edit`);
        }

        user.name = name.trim();
        user.username = username.trim();
        user.email = email.trim();

        if (role && ["buyer", "seller", "admin"].includes(role)) {
            user.role = role;
        }

        // Only replace image if a new image was explicitly uploaded
        if (req.file && req.file.filename && req.file.path) {
            if (user.image && user.image.filename) {
                await cloudinary.uploader.destroy(user.image.filename);
            }
            user.image = {
                filename: req.file.filename,
                url: req.file.path,
            };
        }

        await user.save();
        req.flash("success", "User Updated Successfully");
        return res.redirect(`/api/admin/users`);
    } catch (err) {
        console.error(err);
        req.flash("error", "User Updation Failed: " + (err.message || ""));
        return res.redirect(`/api/admin/users/${id}/edit`);
    }
});

// Delete The User (Task Implementation)
router.delete("/users/:id", async (req, res) => {
    try {
        let userId = req.params.id;
        if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
            req.flash("error", "Invalid user ID");
            return res.redirect("/api/admin/users");
        }
        let user = await User.findById(userId);
        
        if (!user) {
            req.flash("error", "User not found");
            return res.redirect("/api/admin/users/");
        }

        // 1. Delete user profile image from Cloudinary if it exists
        if (user.image && user.image.filename) {
            await cloudinary.uploader.destroy(user.image.filename);
        }

        // 2. Find and delete all products owned by this user, including their images
        let userProducts = await Product.find({ owner: userId });
        for (let product of userProducts) {
            if (product.image && product.image.length > 0) {
                for (let image of product.image) {
                    if (image && image.filename) {
                        await cloudinary.uploader.destroy(image.filename);
                    }
                }
            }
            // Delete reviews on these products
            if (product.reviews && product.reviews.length > 0) {
                await Review.deleteMany({ _id: { $in: product.reviews } });
            }
            // Pull from any carts (structured + legacy fallback) / wishlists
            await Cart.updateMany({ "items.product": product._id }, { $pull: { items: { product: product._id } } });
            await Cart.updateMany({ items: product._id }, { $pull: { items: product._id } });
            await Wishlist.updateMany({ items: product._id }, { $pull: { items: product._id } });

            await Product.findByIdAndDelete(product._id);
        }

        // 3. Delete all reviews written by this user across any products
        await Review.deleteMany({ user: userId });

        // 4. Clean up user's own Cart and Wishlist if present
        if (user.cart) await Cart.findByIdAndDelete(user.cart);
        if (user.wishlist) await Wishlist.findByIdAndDelete(user.wishlist);

        // 5. Finally, delete the user document
        await User.findByIdAndDelete(userId);

        req.flash("success", "User and all related products/reviews deleted successfully");
        return res.redirect("/api/admin/users/");
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to delete user: " + (err.message || ""));
        return res.redirect("/api/admin/users/");
    }
});

// Product Management with Server-Side Pagination
router.get("/products", async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
        const skip = (page - 1) * limit;

        const totalProducts = await Product.countDocuments();
        const totalPages = Math.ceil(totalProducts / limit) || 1;

        const products = await Product.find()
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean();

        res.render("admin/products/index.ejs", {
            products,
            currentPage: page,
            totalPages,
            totalProducts,
            limit
        });
    } catch (err) {
        console.error("Admin products error:", err);
        req.flash("error", "Failed to load products");
        res.redirect("/api/admin/dashboard");
    }
});

// Product Edit Page 
router.get("/products/:id/edit", async (req, res) => {
    try {
        if (!req.params.id || !mongoose.Types.ObjectId.isValid(req.params.id)) {
            req.flash("error", "Invalid product ID");
            return res.redirect("/api/admin/products");
        }
        let product = await Product.findById(req.params.id);
        if (!product) {
            req.flash("error", "Product not found");
            return res.redirect("/api/admin/products");
        }
        res.render("admin/products/edit.ejs", { product });
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to find product");
        res.redirect("/api/admin/products");
    }
});

// Update The Product 
router.put("/products/:id", upload.array('product[images]', 5), async (req, res) => {
    let { id } = req.params;
    try {
        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            req.flash("error", "Invalid product ID");
            return res.redirect("/api/admin/products");
        }
        let product = await Product.findById(id);
        if (!product) {
            req.flash("error", "Product not found");
            return res.redirect("/api/admin/products");
        }

        const { title, description, price, stock, category } = req.body.product || {};

        if (!title || !description || price === undefined || stock === undefined || !category) {
            req.flash("error", "All product fields are required.");
            return res.redirect(`/api/admin/products/${id}/edit`);
        }

        if (Number(price) < 0 || Number(stock) < 0) {
            req.flash("error", "Price and stock must be positive numbers.");
            return res.redirect(`/api/admin/products/${id}/edit`);
        }

        product.title = title.trim();
        product.description = description.trim();
        product.price = Number(price);
        product.stock = Number(stock);
        product.category = category.trim();

        // If new images were uploaded, destroy old ones and save new ones
        if (req.files && req.files.length > 0) {
            if (product.image && product.image.length > 0) {
                for (let image of product.image) {
                    if (image && image.filename) {
                        await cloudinary.uploader.destroy(image.filename);
                    }
                }
            }

            product.image = req.files.map(obj => ({
                filename: obj.filename || obj.public_id || obj.originalname,
                url: obj.path || obj.url || obj.secure_url
            }));
        }

        await product.save();
        req.flash("success", "Product Updated Successfully");
        return res.redirect(`/api/admin/products`);
    } catch (err) {
        console.error(err);
        req.flash("error", "Product Updation Failed: " + (err.message || ""));
        return res.redirect(`/api/admin/products/${id}/edit`);
    }
});

// Delete The Product (Task Implementation)
router.delete("/products/:id", async (req, res) => {
    try {
        let productId = req.params.id;
        if (!productId || !mongoose.Types.ObjectId.isValid(productId)) {
            req.flash("error", "Invalid product ID");
            return res.redirect("/api/admin/products");
        }
        let product = await Product.findById(productId);

        if (!product) {
            req.flash("error", "Product not found");
            return res.redirect("/api/admin/products");
        }

        // 1. Delete all product images from Cloudinary
        if (product.image && product.image.length > 0) {
            for (let image of product.image) {
                if (image && image.filename) {
                    await cloudinary.uploader.destroy(image.filename);
                }
            }
        }

        // 2. Delete all reviews associated with this product
        if (product.reviews && product.reviews.length > 0) {
            await Review.deleteMany({ _id: { $in: product.reviews } });
        }

        // 3. Remove product reference from carts (structured + legacy fallback), wishlists, and seller product lists
        await Cart.updateMany({ "items.product": productId }, { $pull: { items: { product: productId } } });
        await Cart.updateMany({ items: productId }, { $pull: { items: productId } });
        await Wishlist.updateMany({ items: productId }, { $pull: { items: productId } });
        if (product.owner) {
            await Seller.findByIdAndUpdate(product.owner, { $pull: { products: productId } });
        }

        // 4. Delete the product itself
        await Product.findByIdAndDelete(productId);

        req.flash("success", "Product and its reviews deleted successfully");
        return res.redirect("/api/admin/products");
    } catch (err) {
        console.error(err);
        req.flash("error", "Failed to delete product: " + (err.message || ""));
        return res.redirect("/api/admin/products");
    }
});

module.exports = router;












