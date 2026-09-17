const Product = require("../models/Product");
const { User } = require("../models/User");
const { productSchema, userSchema } = require("../schema");

// Helper: Strip CSRF tokens that have already been validated by the CSRF middleware
function sanitizeValidationPayload(body) {
    if (!body || typeof body !== "object") return {};
    const { _csrf, csrfToken, ...payload } = body;
    return payload;
}

module.exports.validateProduct = (req, res, next) => {
    const payload = sanitizeValidationPayload(req.body);
    let { error } = productSchema.validate(payload);
    if (error) {
        req.flash("error", error.details[0].message);
        // Add return res.redirect("back") so the request doesn't hang on error
        return res.redirect("back"); 
    }
    return next();
};

module.exports.validateUser = (req, res, next) => {
    console.log("[OTP DEBUG] registration validation reached");
    const payload = sanitizeValidationPayload(req.body);
    let { error } = userSchema.validate(payload);
    if (error) {
        console.warn(`[OTP DEBUG] registration validation failed: ${error.details[0].message}`);
        req.flash("error", error.details[0].message);
        return res.redirect("/api/auth/register");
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
        let currUser = req.session.user;

        if (!currUser) {
            req.flash("error", "You must be logged in.");
            return res.redirect("/api/auth/login");
        }

        if (!id || !Product.base.Types.ObjectId.isValid(id)) {
            req.flash("error", "Invalid product ID.");
            return res.redirect("/api/products");
        }

        let product = await Product.findById(id);
        if (!product) {
            req.flash("error", "Product not found.");
            return res.redirect("/api/products");
        }

        // Support both raw ObjectId and populated owner object
        const ownerId = product.owner && product.owner._id ? product.owner._id : product.owner;
        const isUserOwner = ownerId && String(ownerId) === String(currUser._id);
        const isUserAdmin = currUser.role === "admin";

        if (!isUserOwner && !isUserAdmin) {
            req.flash("error", "You do not have permission for this product.");
            return res.redirect("/api/products");
        }
        return next();
    } catch (err) {
        console.error(err);
        req.flash("error", "Error checking product ownership.");
        return res.redirect("/api/products");
    }
};

module.exports.isAdmin = async (req, res, next) => {
    try {
        // Check if a user is logged into the session
        if (!req.session.user) {
            req.flash("error", "You must be logged in to access the admin panel.");
            return res.redirect("/api/auth/login");
        }

        // Fetch the latest user data from DB to confirm their role
        let user = await User.findById(req.session.user._id);

        // Verify if the user exists and has the 'admin' role
        if (!user || user.role !== "admin") {
            req.flash("error", "You do not have permission to access the admin panel.");
            return res.redirect("/api/products");
        }

        return next();
    } catch (err) {
        console.error(err);
        req.flash("error", "An error occurred while checking permissions.");
        return res.redirect("/api/products");
    }
};