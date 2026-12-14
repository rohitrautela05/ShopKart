const { User, Buyer, Seller } = require("../models/User");
const ExpressError = require("../utility/ExpressError");
const { asyncWrapper } = require("../utility/wrapAsync");

module.exports.renderRegisterForm = async (req, res) => {
    res.render("user/register.ejs");
};

// 1. Register User (Immediate Account Creation, No Verification/OTP)
module.exports.registerUser = asyncWrapper(async (req, res, next) => {
    try {
        const { username, name, email, password, role } = req.body.user || {};

        if (!username || !name || !email || !password) {
            req.flash("error", "All fields are required.");
            return res.redirect("/api/auth/register");
        }

        const normalizedEmail = String(email).trim().toLowerCase();
        const normalizedUsername = String(username).trim();

        // Enforce one account per email
        const existingUser = await User.findOne({ email: normalizedEmail });
        if (existingUser) {
            req.flash("error", "An account with this email already exists. Please log in.");
            return res.redirect("/api/auth/login");
        }

        // Check username uniqueness
        const existingUsername = await User.findOne({ username: normalizedUsername });
        if (existingUsername) {
            req.flash("error", "That username is already taken. Please choose another one.");
            return res.redirect("/api/auth/register");
        }

        const allowedRoles = ["buyer", "seller"];
        const assignedRole = allowedRoles.includes(role) ? role : "buyer";

        let userData = {
            username: normalizedUsername,
            name: String(name).trim(),
            email: normalizedEmail,
            password: String(password),
            role: assignedRole
        };

        if (req.file) {
            userData.image = {
                filename: req.file.filename,
                url: req.file.path
            };
        }

        let user;
        if (assignedRole === "seller") {
            user = new Seller({ ...userData, approvalPending: process.env.REQUIRE_SELLER_APPROVAL === "true" });
        } else {
            user = new Buyer(userData);
        }

        await user.save();

        req.flash("success", "Account created successfully! Please log in.");
        return res.redirect("/api/auth/login");

    } catch (error) {
        // Intercept MongoDB Duplicate Key Error (Code 11000)
        if (error.code === 11000) {
            const duplicateField = Object.keys(error.keyPattern || {})[0] || "field";
            if (duplicateField === "email") {
                req.flash("error", "An account with this email already exists. Please log in.");
                return res.redirect("/api/auth/login");
            }
            req.flash("error", `That ${duplicateField} is already taken. Please try another one.`);
            return res.redirect("/api/auth/register");
        }
        next(error);
    }
});

module.exports.renderLoginForm = async (req, res) => {
    res.render("user/login.ejs");
};

// 2. Login User (Direct Authentication, No Verification Block)
module.exports.loginUser = async (req, res) => {
    try {
        const { username, password } = req.body.user || {};

        if (!username || !password) {
            req.flash("error", "Username and password are required");
            return res.redirect("/api/auth/login");
        }

        const user = await User.findOne({ username: String(username).trim() });

        if (!user) {
            req.flash("error", "Invalid username or password");
            return res.redirect("/api/auth/login");
        }

        const isValid = await user.validatePassword(String(password));

        if (!isValid) {
            req.flash("error", "Invalid username or password");
            return res.redirect("/api/auth/login");
        }

        const home = require("../utility/roleHome")(user.role);
        let redirectUrl = res.locals.redirectUrl || home;
        delete req.session.redirectUrl;
        if (typeof redirectUrl !== "string" || !redirectUrl.startsWith("/") || redirectUrl.startsWith("//")) {
            redirectUrl = home;
        }

        if (req.session && typeof req.session.regenerate === "function") {
            req.session.regenerate((err) => {
                if (err) {
                    console.error("Session regeneration error:", err);
                }
                req.session.user = user;
                req.flash("success", "Login successful");
                return res.redirect(redirectUrl);
            });
        } else {
            req.session.user = user;
            req.flash("success", "Login successful");
            return res.redirect(redirectUrl);
        }
    } catch (err) {
        console.error(err);
        req.flash("error", "An error occurred during login");
        return res.redirect("/api/auth/login");
    }
};

// 3. Logout User
module.exports.logout = (req, res) => {
    if (req.session && req.session.user) {
        req.session.destroy((err) => {
            if (err) {
                console.error("Session destroy error:", err);
            }
            res.clearCookie("shopkart.sid");
            res.clearCookie("connect.sid");
            return res.redirect("/api/products");
        });
    } else {
        req.flash("error", "No user in the Session");
        res.redirect("/api/auth/login");
    }
};