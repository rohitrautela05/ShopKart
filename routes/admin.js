const express = require("express");
const Product = require("../models/Product");
const { User } = require("../models/User");
const router = express.Router();
const cloudinary = require("cloudinary").v2;
const multer = require("multer");
const { storage } = require("../cloudConfig");
const upload = multer({ storage });

router.get("/", (req, res) => {
    return res.redirect("/api/admin/dashboard");
});

router.get("/dashboard", async (req, res) => {
    let products = await Product.find({});
    let users = await User.find({});
    let arrOfStocks = products.map(obj => {
        return obj.stock;
    });

    let sumOfStock = 0;
    for (let stock in arrOfStocks) {
        sumOfStock += arrOfStocks[stock];
    }

    res.render("admin/dashboard.ejs", { stocks: sumOfStock });
});

router.get("/sales-report", (req, res) => {
    res.render("admin/salesReport.ejs");
});

// User Management
router.get("/users", async (req, res) => {
    let users = await User.find();
    res.render("admin/users/index.ejs", { users });
});

// Render Edit form
router.get("/users/:id/edit", async (req, res, next) => {
    let user = await User.findById(req.params.id);
    res.render("admin/users/edit.ejs", { user });
});

// Update the User
router.put("/users/:id", upload.single('user[image]'), async (req, res) => {
    let { id } = req.params;
    if (req.file && req.file.filename && req.file.path) {
        let user = await User.findById(id);
        if (user && user.image && user.image.filename) {
            await cloudinary.uploader.destroy(user.image.filename);
        }
        let updatedUser = await User.findByIdAndUpdate(id, {
            ...req.body.user, image: {
                filename: req.file.filename,
                url: req.file.path,
            }
        });
        req.flash("success", "User Updated Successfully");
        return res.redirect(`/api/admin/users`);
    }
    req.flash("error", "User Updation Failed");
    return res.redirect(`/api/admin/users`);
});

// Delete The User (Task Implementation)
router.delete("/users/:id", async (req, res) => {
    let userId = req.params.id;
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
                await cloudinary.uploader.destroy(image.filename);
            }
        }
        // Also delete all reviews associated with each of these products
        await Review.deleteMany({ _id: { $in: product.reviews } });
        await Product.findByIdAndDelete(product._id);
    }

    // 3. Delete all reviews written by this user across any products
    await Review.deleteMany({ user: userId });

    // 4. Finally, delete the user document
    await User.findByIdAndDelete(userId);

    req.flash("success", "User and all related products/reviews deleted successfully");
    return res.redirect("/api/admin/users/");
});

// Product Management
router.get("/products", async (req, res) => {
    let products = await Product.find();
    res.render("admin/products/index.ejs", { products });
});

// Product Edit Page 
router.get("/products/:id/edit", async (req, res) => {
    let product = await Product.findById(req.params.id);
    res.render("admin/products/edit.ejs", { product });
});

// Update The Product 
router.put("/products/:id", upload.array('product[images]', 5), async (req, res) => {
    let { id } = req.params;
    if (req.files && req.files.length > 0) {
        let product = await Product.findById(id);
        if (product && product.image) {
            for (let image of product.image) {
                await cloudinary.uploader.destroy(image.filename);
            }
        }

        let images = req.files.map(obj => {
            return {
                filename: obj.filename,
                url: obj.path
            };
        });
        let updatedProduct = await Product.findByIdAndUpdate(id, {
            ...req.body.product, image: images
        });
        req.flash("success", "Product Updated Successfully");
        return res.redirect(`/api/admin/products`);
    }
    req.flash("error", "Product Updation Failed");
    return res.redirect(`/api/admin/products`);
});

// Delete The Product (Task Implementation)
router.delete("/products/:id", async (req, res) => {
    let productId = req.params.id;
    let product = await Product.findById(productId);

    if (!product) {
        req.flash("error", "Product not found");
        return res.redirect("/api/admin/products");
    }

    // 1. Delete all product images from Cloudinary
    if (product.image && product.image.length > 0) {
        for (let image of product.image) {
            await cloudinary.uploader.destroy(image.filename);
        }
    }

    // 2. Delete all reviews associated with this product
    if (product.reviews && product.reviews.length > 0) {
        await Review.deleteMany({ _id: { $in: product.reviews } });
    }

    // 3. Delete the product itself
    await Product.findByIdAndDelete(productId);

    req.flash("success", "Product and its reviews deleted successfully");
    return res.redirect("/api/admin/products");
});

module.exports = router;