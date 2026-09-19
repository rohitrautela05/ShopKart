const express = require("express");
const router = express.Router();
const controllers = require("../controllers/product");
const { isSeller, isLoggedIn, isOwner, } = require("../middleware/middleware");
const Product = require("../models/Product");

// Show Products
router.get("/", controllers.allProducts);

// Category Show Page
router.get("/categories", async (req, res) => {
    try {
        let products = await Product.find({}).lean();

        // Extract unique categories
        let categoriesSet = new Set();
        let uniqueCategories = [];

        for (let product of products) {
            if (!categoriesSet.has(product.category)) {
                categoriesSet.add(product.category);
                uniqueCategories.push(product);
            }
        }

        res.render("products/categories.ejs", { products: uniqueCategories });
    } catch (err) {
        console.error("Categories error:", err);
        req.flash("error", "Error loading categories");
        res.redirect("/api/products");
    }
});

router.get("/categories/:category", async (req, res) => {
    try {
        let { category } = req.params;
        let products = await Product.find({ category }).lean();
        res.render("products/categoryProducts.ejs", { products });
    } catch (err) {
        console.error("Category products error:", err);
        req.flash("error", "Error loading category products");
        res.redirect("/api/products");
    }
});


router.get("/search", controllers.searchProducts);

// Product Comparison Routes (Must be mounted before /:id to prevent routing collision)
router.get("/compare", controllers.renderComparePage);
router.post("/compare/clear", controllers.clearCompareProducts);
router.post("/compare/:id/remove", controllers.removeCompareProduct);
router.post("/compare/:id", controllers.addCompareProduct);

// Product Show Page
router.get("/:id", controllers.showProduct);

// Delete Product and Cloudinary Images
router.delete("/:id", isLoggedIn, isSeller, isOwner, controllers.destroyProduct);

module.exports = router;