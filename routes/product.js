const express = require("express");
const router = express.Router();
const controllers = require("../controllers/product");
const { isSeller, isLoggedIn, isOwner, } = require("../middleware/middleware");
const Product = require("../models/Product");

// Show Products
router.get("/", controllers.allProducts);

router.get("/recent", async (req, res) => {
    const products = await require("../utility/recommendations").getRecentlyViewedProducts(req, { limit: 10 });
    res.render("products/recent", { products });
});

router.get("/suggestions", async (req,res) => {
    const term = String(req.query.q || "").trim().slice(0,60);
    const titles = term.length < 2 ? [] : await Product.find({archivedAt:null,title:new RegExp(controllers.escapeRegex(term),"i")})
        .select("title").limit(5).lean();
    res.json(titles.map(p=>p.title));
});

// Category Show Page
router.get("/categories", async (req, res) => {
    const categories = await require("../services/catalog").listCategories();
    res.render("products/categories.ejs", { products: categories.filter(Boolean).sort().map(category=>({category})) });
});

router.get("/categories/:category", (req,res) => {
    res.redirect("/api/products?category=" + encodeURIComponent(req.params.category));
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
router.delete("/:id", isLoggedIn, isSeller, isOwner, controllers.listingAction("delete"));

module.exports = router;