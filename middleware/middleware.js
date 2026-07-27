const Product = require("../models/Product");
const { User } = require("../models/User");
const { productSchema, userSchema } = require("../schema");

module.exports.validateProduct = (req, res, next) => {
    let { error } = productSchema.validate(req.body);
    if (error) {
        req.flash("error", error.details[0].message);
        // Add return res.redirect("back") so the request doesn't hang on error
        return res.redirect("back"); 
    }
    return next();
};

module.exports.validateUser = (req, res, next) => {
    let { error } = userSchema.validate(req.body);
    if (error) {
        req.flash("error", error.details[0].message);
        return res.redirect("/api/user/register");
    }
    return next();
};

module.exports.isLoggedIn = (req, res, next) => {
    let currUser = req.session.user;
    
    if (!currUser) {
        // FIX: Only save the redirect URL if the user is actually being blocked!
        req.session.redirectUrl = req.originalUrl;
        req.flash("error", "You are not logged in");
        return res.redirect("/api/auth/login");
    }
    
    return next();
};

module.exports.isSeller = (req, res, next) => {
    let currUser = req.session.user;
    // FIX: Check if currUser exists first to prevent app crashes
    if (!currUser || currUser.role !== "seller") {
        req.flash("error", "You're Not the Seller.");
        return res.redirect("/api/products");
    }
    return next();
};

module.exports.isBuyer = (req, res, next) => {
    let currUser = req.session.user;
    // FIX: Check if currUser exists first to prevent app crashes
    if (!currUser || currUser.role !== "buyer") {
        req.flash("error", "You're Not the Buyer.");
        return res.redirect("/api/products");
    }
    return next();
};

module.exports.redirectUrl = (req, res, next) => {
    if (req.session.redirectUrl) {
        res.locals.redirectUrl = req.session.redirectUrl;
    }
    return next();
};

module.exports.isOwner = async (req, res, next) => {
    try {
        let { id } = req.params;
        let product = await Product.findById(id);
        let currUser = req.session.user;
        
        // Safety check to ensure currUser and product exist before comparing IDs
        if (!currUser || !product || String(product.owner._id) !== String(currUser._id)) {
            req.flash("error", "You are not the Owner of the Product");
            return res.redirect(`/product/${id}`);
        }
        return next();
    } catch (err) {
        console.error(err);
        req.flash("error", "Product not found.");
        return res.redirect("/api/products");
    }
};

module.exports.isAdmin = async (req, res, next) => {
    try {
        let { username } = req.params;
        let user = await User.findOne({ username: username });
        let currUser = req.session.user;
        
        // Safety check to ensure both user profiles exist before comparing
        if (!currUser || !user || String(currUser._id) !== String(user._id)) {
            req.flash("error", "You're Not Admin of that Profile");
            return res.redirect(`/admin/${currUser ? currUser.username : ''}`);
        }
        return next();
    } catch (err) {
        console.error(err);
        req.flash("error", "User not found.");
        return res.redirect("/");
    }
};  