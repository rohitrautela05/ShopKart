require("dotenv").config();
const express = require("express");
const app = express();
require("./services/runtime").install(app);
const path = require("path")
const mongoose = require("mongoose");
const ejsMate = require('ejs-mate');
const methodOverride = require("method-override")
const session = require("express-session")
const flash = require("connect-flash")
const MongoStore = require("connect-mongo")
const isProduction = process.env.NODE_ENV === "production";
const dbUrl = process.env.MONGODB_ATLAS_URI || (isProduction ? undefined : "mongodb://127.0.0.1:27017/shopkart");
if (!dbUrl && isProduction) {
    throw new Error("FATAL: MONGODB_ATLAS_URI environment variable is required in production mode.");
}
const ExpressError = require("./utility/ExpressError");
const { User, Buyer } = require("./models/User");

// Express Hardening: Disable X-Powered-By header
app.disable("x-powered-by");

// Standard Security Headers
app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-XSS-Protection", "0");
    next();
});

// Safe session secret handling
let sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
    if (isProduction) {
        throw new Error("FATAL: SESSION_SECRET environment variable is required in production mode.");
    }
    sessionSecret = require("node:crypto").randomBytes(32).toString("hex");
}

if (isProduction) {
    app.set("trust proxy", 1);
}

let sessionOptions = {

    name: "shopkart.sid",
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: isProduction,
        maxAge: 7 * 24 * 60 * 60 * 1000,
    }
};

// Serve static files
app.use("/fonts", express.static(path.join(__dirname,"node_modules/@fontsource-variable/inter/files")));
app.use("/icons", express.static(path.join(__dirname, "node_modules/@fortawesome/fontawesome-free")));
app.use(express.static(path.join(__dirname, "public")));

// Body Parsers & Method Override (Must precede session, CSRF, and routes)
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride("_method"));

let sessionHandler;
app.locals.connected = require("./services/database").connect(dbUrl).then(client => {
    const store = MongoStore.create({ client, dbName:mongoose.connection.name, autoRemove:"disabled", touchAfter:86400 });
    sessionHandler = session({ ...sessionOptions, store });
});
app.use((req,res,next) => sessionHandler(req,res,next));
app.use(flash());

// Flash & View Locals Middleware (Configured before CSRF and routes)
app.use(async (req, res, next) => {
    res.set("Cache-Control","private, no-store");
    if (req.session.user) {
        const current = await User.findById(req.session.user._id)
            .select("name username email image role approvalPending sessionVersion preferences").lean();
        if (!current || current.role!==req.session.user.role ||
            (current.sessionVersion || 0)!==(req.session.user.sessionVersion || 0)) {
            await new Promise((resolve,reject)=>req.session.regenerate(err=>err?reject(err):resolve()));
            req.flash("error","Account access changed. Sign in again to continue.");
            return res.redirect("/api/auth/login");
        }
        req.session.user = {...current,_id:String(current._id)};
        req.verifiedAccount = current;
    }
    res.locals.pagePath = req.path;
    res.locals.googleEnabled = require("./controllers/google").enabled();
    res.locals.currUser = req.session ? req.session.user : null;
    res.locals.error = (req.flash && typeof req.flash === "function") ? req.flash("error") : [];
    res.locals.success = (req.flash && typeof req.flash === "function") ? req.flash("success") : [];
    res.locals.cartItems = 0;
    res.locals.wishlistItems = 0;
    const { comparisonLimit } = require("./utility/recommendations");
    if (Array.isArray(req.session?.comparison) && req.session.comparison.length > comparisonLimit) {
        req.session.comparison = req.session.comparison.slice(0, comparisonLimit);
    }
    res.locals.compareCount = req.session?.comparison?.length || 0;
    res.locals.unreadNotificationCount = 0;

    // Performance optimization: Only lookup badge counts for GET requests rendering pages
    // Mutating requests (POST, PUT, DELETE) immediately redirect, so fetching counts is wasted overhead
    const renderBadges=req.method==="GET" && req.path!=="/api/notifications/unread-count" && !req.xhr && !req.get("accept")?.includes("application/json");
    if (renderBadges && res.locals.currUser) {
        try {
            const notifService = require("./utility/notifications");
            res.locals.unreadNotificationCount = await notifService.getUnreadCount(res.locals.currUser._id);
        } catch {
            res.locals.unreadNotificationCount = 0;
        }
    }
    if (renderBadges && res.locals.currUser?.role === "buyer") {
        try {
            const buyer = await Buyer.findById(req.session.user._id)
                .select("cart wishlist")
                .populate({ path: "cart", select: "items" })
                .populate({ path: "wishlist", select: "items" })
                .lean();

            if (buyer && buyer.cart && Array.isArray(buyer.cart.items)) {
                res.locals.cartItems = buyer.cart.items.filter(item => item !== null).length;
            }
            if (buyer && buyer.wishlist && Array.isArray(buyer.wishlist.items)) {
                res.locals.wishlistItems = buyer.wishlist.items.filter(item => item !== null).length;
            }
        } catch (err) {
            console.warn(JSON.stringify({event:"badge_unavailable"}));
        }
    }

    next();
});

// Session-bound CSRF Protection
const { csrfProtection } = require("./utility/csrf");
app.use(csrfProtection);

// Routes
const userAuthRoutes = require("./routes/userAuth");
const userAccountRoutes = require("./routes/userAccount");
const productRoutes = require("./routes/product");
const sellerRoutes = require("./routes/seller");
const cartRoutes = require("./routes/cart");
const wishlistRoutes = require("./routes/wishlist");
const reviewRoutes = require("./routes/review");
const addressRoutes = require("./routes/address");
const adminRoutes = require("./routes/admin");
const paymentRoutes = require("./routes/payment");  
const notificationRoutes = require("./routes/notification");  

// use ejs-locals for all ejs templates:
app.engine('ejs', ejsMate);

// Set EJS as the view engine
app.set('view engine', 'ejs');

// Set the views directory
app.set('views', path.join(__dirname, 'views'));

app.get("/", (req, res) => {
    res.redirect(require("./utility/roleHome")(req.session.user?.role));
});

// User Payment
app.use("/api/payment/" , paymentRoutes)

// Admin Routes
app.use("/api/admin/", adminRoutes);

// Product Routes
app.use("/api/products/", productRoutes);
app.use("/api/products/:id/review/", reviewRoutes)

// Seller Routes
app.use("/api/seller/", sellerRoutes)

// User auth
app.use("/api/auth/", userAuthRoutes);


// User Account
app.use("/api/user/", userAccountRoutes);
app.use("/api/addresses/", addressRoutes);
app.use("/api/wishlist/", wishlistRoutes);
app.use("/api/cart/", cartRoutes);

// Notifications Route (Activity Center)
app.use("/api/notifications", notificationRoutes);
app.get("/notifications", (req, res) => res.redirect("/api/notifications"));

// --- NEW SUPPORT ROUTE (Placed BEFORE 404 handler) ---
app.get("/api/support", (req, res) => {
    res.render("support", { 
        currUser: req.session.user 
    });
});
// -----------------------------------------------------




// 404 Catch-All Middleware
app.use((req, res, next) => {

    next(new ExpressError("Page Not Found", 404));
});

// Error Handling Middleware
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.name === "VersionError") {
        return res.status(409).send("This record changed. Refresh and try again.");
    }
    let { message = "An error occurred", statusCode = 500 } = err;
    if (statusCode >= 500) {
        console.error(JSON.stringify({event:"request_error",id:res.getHeader("X-Request-Id"),type:err.name,code:err.code}));
        if (isProduction) {
            message = "An unexpected error occurred. Please try again later.";
        }
    }
    if (!res.locals.error) {
        res.locals.error = (req.flash && typeof req.flash === "function") ? req.flash("error") : [];
    }
    if (!res.locals.success) {
        res.locals.success = (req.flash && typeof req.flash === "function") ? req.flash("success") : [];
    }
    res.status(statusCode).render("error.ejs", { message, statusCode });
});

module.exports = app;
if (require.main === module) require("./server").main();
