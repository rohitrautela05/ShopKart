const Product = require("../models/Product");
const { User } = require("../models/User");
const { userSchema } = require("../schema");
const {problem,json}=require("../utility/httpFeedback");
const {returnPage}=require("../utility/finishLogin");

// Helper: Strip CSRF tokens that have already been validated by the CSRF middleware
function sanitizeValidationPayload(body) {
    if (!body || typeof body !== "object") return {};
    const { _csrf, csrfToken, ...payload } = body;
    return payload;
}

module.exports.validateUser = (req, res, next) => {
    const payload = sanitizeValidationPayload(req.body);
    let { error } = userSchema.validate(payload);
    if (error) {
        req.flash("error", error.details[0].message);
        return res.redirect("/api/auth/register");
    }
    return next();
};

module.exports.isLoggedIn = (req, res, next) => {
    let currUser = req.session.user;
    
    if (!currUser) {
        // A sign-in redirect can only return to a page, never resubmit a form.
        if (json(req)) return problem(req,res,401);
        if (req.method === "GET") req.session.redirectUrl = returnPage(req.originalUrl);
        else delete req.session.redirectUrl;
        req.flash("error", "You are not logged in");
        return res.redirect("/api/auth/login");
    }
    
    return next();
};

module.exports.isSeller = (req, res, next) => {
    let currUser = req.session.user;
    // FIX: Check if currUser exists first to prevent app crashes
    if (!currUser || currUser.role !== "seller") {
        if (json(req)) return problem(req,res,403);
        req.flash("error", "This page is for sellers.");
        return res.redirect(require("../utility/roleHome")(currUser?.role));
    }
    return next();
};

module.exports.isBuyer = (req, res, next) => {
    let currUser = req.session.user;
    // FIX: Check if currUser exists first to prevent app crashes
    if (!currUser || currUser.role !== "buyer") {
        if (json(req)) return problem(req,res,403);
        req.flash("error", "Shopping actions are available to buyer accounts.");
        return res.redirect(require("../utility/roleHome")(currUser?.role));
    }
    return next();
};

module.exports.redirectUrl = (req, res, next) => {
    if (req.session.redirectUrl) {
        res.locals.redirectUrl = req.session.redirectUrl;
    }
    return next();
};

module.exports.isOwner=async(req,res,next)=>{
    const actor=req.session.user;
    const {id}=req.params;
    if (!actor) return module.exports.isLoggedIn(req,res,next);
    const valid=Product.base.isObjectIdOrHexString(id);
    const owner=valid && ["admin","seller"].includes(actor.role) &&
        await Product.exists({_id:id,...(actor.role==="seller" && {owner:actor._id})});
    if (owner) return next();
    if (json(req)) return problem(req,res,valid?404:400);
    req.flash("error",valid?"Listing unavailable for this account.":"Invalid listing reference.");
    return res.redirect(actor.role==="seller"?"/api/seller/products":"/api/products");
};

module.exports.isAdmin=async(req,res,next)=>{
    if (!req.session.user) return module.exports.isLoggedIn(req,res,next);
    const user=req.verifiedAccount || await User.findById(req.session.user._id).select("role");
    if (user?.role==="admin") return next();
    if (json(req)) return problem(req,res,403);
    req.flash("error","This area is for administrators.");
    return res.redirect(require("../utility/roleHome")(req.session.user.role));
};
