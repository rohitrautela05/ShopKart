const { User, Buyer, Seller } = require("../models/User");
const ExpressError = require("../utility/ExpressError");
const { asyncWrapper } = require("../utility/wrapAsync");
const crypto = require("crypto");
const { sendVerificationEmail } = require("../utility/email");

// Helper: Hash OTP using SHA-256 for secure storage
function hashOtp(otp) {
    return crypto.createHash("sha256").update(String(otp).trim()).digest("hex");
}

module.exports.renderRegisterForm = async (req, res) => {
    res.render("user/register.ejs");
};

// 1. Register User with Mandatory Email Verification & One Account per Email
module.exports.registerUser = asyncWrapper(async (req, res, next) => {
    console.log("[OTP DEBUG] registration route reached");
    try {
        const { username, name, email, password, role } = req.body.user || {};

        if (!username || !name || !email || !password) {
            console.warn("[OTP DEBUG] registration stopped: missing required fields");
            req.flash("error", "All fields are required.");
            return res.redirect("/api/auth/register");
        }

        const normalizedEmail = String(email).trim().toLowerCase();
        const normalizedUsername = String(username).trim();

        // Check if an account with this normalized email already exists
        const existingUser = await User.findOne({ email: normalizedEmail });

        if (existingUser) {
            // CASE B: Email exists and is already verified (or legacy verified)
            if (existingUser.emailVerified === true || existingUser.emailVerified === undefined) {
                console.warn("[OTP DEBUG] registration stopped: account with this email already exists and is verified");
                req.flash("error", "An account with this email already exists. Please log in or use Forgot Password.");
                return res.redirect("/api/auth/login");
            }

            // CASE C: Email exists but is unverified -> Generate new verification OTP, invalidate old one
            console.log("[OTP DEBUG] existing unverified account found");
            console.log("[OTP DEBUG] verification OTP generation reached");
            const newOtp = crypto.randomInt(100000, 1000000).toString();
            existingUser.verificationOtpHash = hashOtp(newOtp);
            existingUser.verificationOtpExpiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 mins TTL
            existingUser.verificationOtpAttempts = 0;
            await existingUser.save();

            // Send verification email via Brevo SMTP
            await sendVerificationEmail(existingUser.email, newOtp);

            req.session.pendingVerification = {
                userId: existingUser._id.toString(),
                email: existingUser.email
            };

            req.flash("error", "An unverified account with this email already exists. A new verification code has been sent.");
            return res.redirect("/api/auth/verify-email");
        }

        // Check username uniqueness
        const existingUsername = await User.findOne({ username: normalizedUsername });
        if (existingUsername) {
            console.warn("[OTP DEBUG] registration stopped: username already taken");
            req.flash("error", "That username is already taken. Please choose another one.");
            return res.redirect("/api/auth/register");
        }

        // CASE A: New account creation
        console.log("[OTP DEBUG] new user registration proceeding");
        console.log("[OTP DEBUG] verification OTP generation reached");
        const allowedRoles = ["buyer", "seller"];
        const assignedRole = allowedRoles.includes(role) ? role : "buyer";

        const otp = crypto.randomInt(100000, 1000000).toString();
        const hashedOtp = hashOtp(otp);

        let userData = {
            username: normalizedUsername,
            name: String(name).trim(),
            email: normalizedEmail,
            password: String(password),
            role: assignedRole,
            emailVerified: false,
            verificationOtpHash: hashedOtp,
            verificationOtpExpiresAt: new Date(Date.now() + 15 * 60 * 1000), // 15 min TTL
            verificationOtpAttempts: 0
        };

        if (req.file) {
            userData.image = {
                filename: req.file.filename,
                url: req.file.path
            };
        }

        let user;
        if (assignedRole === "seller") {
            user = new Seller(userData);
        } else {
            user = new Buyer(userData);
        }

        await user.save();

        // Dispatch verification email via Brevo SMTP
        await sendVerificationEmail(user.email, otp);

        // Store pending verification in session (do NOT establish authenticated user session yet)
        req.session.pendingVerification = {
            userId: user._id.toString(),
            email: user.email
        };

        req.flash("success", `Account created! A 6-digit verification code has been sent to ${user.email}.`);
        return res.redirect("/api/auth/verify-email");

    } catch (error) {
        console.warn(`[OTP DEBUG] registration error: ${error.message}`);
        // Intercept MongoDB Duplicate Key Error (Code 11000)
        if (error.code === 11000) {
            const duplicateField = Object.keys(error.keyPattern || {})[0] || "field";
            if (duplicateField === "email") {
                req.flash("error", "An account with this email already exists. Please log in or use Forgot Password.");
                return res.redirect("/api/auth/login");
            }
            req.flash("error", `That ${duplicateField} is already taken. Please try another one.`);
            return res.redirect("/api/auth/register");
        }
        next(error);
    }
});

// 2. Render Verification Page
module.exports.renderVerifyEmailForm = (req, res) => {
    if (!req.session.pendingVerification) {
        req.flash("error", "No pending email verification found. Please log in or register.");
        return res.redirect("/api/auth/login");
    }

    res.render("user/verifyEmail.ejs", {
        email: req.session.pendingVerification.email
    });
};

// 3. Verify Email with 6-Digit OTP
module.exports.verifyEmail = asyncWrapper(async (req, res) => {
    if (!req.session.pendingVerification) {
        req.flash("error", "Verification session expired. Please log in again to verify.");
        return res.redirect("/api/auth/login");
    }

    const { otp } = req.body || {};
    const inputOtp = String(otp || "").trim();

    if (!inputOtp || !/^\d{6}$/.test(inputOtp)) {
        req.flash("error", "Please enter a valid 6-digit verification code.");
        return res.redirect("/api/auth/verify-email");
    }

    const user = await User.findById(req.session.pendingVerification.userId);
    if (!user) {
        delete req.session.pendingVerification;
        req.flash("error", "Account not found. Please register again.");
        return res.redirect("/api/auth/register");
    }

    if (user.emailVerified === true) {
        delete req.session.pendingVerification;
        req.flash("success", "Email is already verified! Please log in.");
        return res.redirect("/api/auth/login");
    }

    // Check expiration
    if (!user.verificationOtpHash || !user.verificationOtpExpiresAt || Date.now() > user.verificationOtpExpiresAt) {
        req.flash("error", "Verification code has expired. Please click Resend Code below.");
        return res.redirect("/api/auth/verify-email");
    }

    // Attempt count check (Max 5 attempts)
    user.verificationOtpAttempts = (user.verificationOtpAttempts || 0) + 1;
    if (user.verificationOtpAttempts > 5) {
        user.verificationOtpHash = null;
        user.verificationOtpExpiresAt = null;
        await user.save();
        req.flash("error", "Too many invalid attempts. This code has been invalidated. Please request a new one.");
        return res.redirect("/api/auth/verify-email");
    }

    // Constant-time hash comparison
    const inputHash = hashOtp(inputOtp);
    const expectedHash = user.verificationOtpHash;

    const isMatch = (inputHash.length === expectedHash.length) &&
        crypto.timingSafeEqual(Buffer.from(inputHash), Buffer.from(expectedHash));

    if (!isMatch) {
        await user.save();
        const remaining = 5 - user.verificationOtpAttempts;
        req.flash("error", `Invalid verification code. ${remaining} attempt(s) remaining.`);
        return res.redirect("/api/auth/verify-email");
    }

    // Mark as verified & clear verification OTP fields
    user.emailVerified = true;
    user.verificationOtpHash = null;
    user.verificationOtpExpiresAt = null;
    user.verificationOtpAttempts = 0;
    await user.save();

    delete req.session.pendingVerification;

    // Log user in automatically
    req.session.user = user;
    req.flash("success", "Email successfully verified! Welcome to ShopKart.");
    return res.redirect("/api/products");
});

// 4. Resend Verification OTP
module.exports.resendVerificationOtp = asyncWrapper(async (req, res) => {
    console.log("[OTP DEBUG] resend OTP route reached");
    if (!req.session.pendingVerification) {
        console.warn("[OTP DEBUG] resend OTP stopped: no pendingVerification session found");
        req.flash("error", "No pending verification session. Please log in.");
        return res.redirect("/api/auth/login");
    }

    const user = await User.findById(req.session.pendingVerification.userId);
    if (!user) {
        console.warn("[OTP DEBUG] resend OTP stopped: user not found");
        delete req.session.pendingVerification;
        req.flash("error", "User not found.");
        return res.redirect("/api/auth/register");
    }

    if (user.emailVerified === true) {
        console.warn("[OTP DEBUG] resend OTP stopped: account is already verified");
        delete req.session.pendingVerification;
        req.flash("success", "Your email is already verified. Please log in.");
        return res.redirect("/api/auth/login");
    }

    // Generate new OTP & invalidate previous
    console.log("[OTP DEBUG] resend verification OTP generation reached");
    const newOtp = crypto.randomInt(100000, 1000000).toString();
    user.verificationOtpHash = hashOtp(newOtp);
    user.verificationOtpExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
    user.verificationOtpAttempts = 0;
    await user.save();

    // Send email via Brevo SMTP
    await sendVerificationEmail(user.email, newOtp);

    req.flash("success", `A new verification code has been sent to ${user.email}.`);
    return res.redirect("/api/auth/verify-email");
});

module.exports.renderLoginForm = async (req, res) => {
    res.render("user/login.ejs");
};

// 5. Login User with Verification Enforcement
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

        // ENFORCE EMAIL VERIFICATION ACROSS ALL ROLES (Buyer, Seller, Admin)
        // Legacy accounts without emailVerified (undefined) are treated as verified
        const isVerified = user.emailVerified === true || user.emailVerified === undefined;

        if (!isVerified) {
            // Block normal login
            req.session.pendingVerification = {
                userId: user._id.toString(),
                email: user.email
            };

            // If OTP is missing or expired, generate and send a fresh one
            if (!user.verificationOtpHash || !user.verificationOtpExpiresAt || Date.now() > user.verificationOtpExpiresAt) {
                const otp = crypto.randomInt(100000, 1000000).toString();
                user.verificationOtpHash = hashOtp(otp);
                user.verificationOtpExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
                user.verificationOtpAttempts = 0;
                await user.save();
                await sendVerificationEmail(user.email, otp);
            }

            req.flash("error", "Email verification is required before accessing your account. A verification code has been sent to your email.");
            return res.redirect("/api/auth/verify-email");
        }

        req.session.user = user;
        req.flash("success", "Login successful");

        let redirectUrl = res.locals.redirectUrl || "/api/products";
        delete req.session.redirectUrl;
        if (typeof redirectUrl !== "string" || !redirectUrl.startsWith("/") || redirectUrl.startsWith("//")) {
            redirectUrl = "/api/products";
        }
        return res.redirect(redirectUrl);
    } catch (err) {
        console.error(err);
        req.flash("error", "An error occurred during login");
        return res.redirect("/api/auth/login");
    }
};

module.exports.logout = (req, res) => {
    if (req.session.user) {
        req.flash("success", "User successfully logged out");
        req.session.user = null;
        res.redirect("/api/products");
    } else {
        req.flash("error", "No user in the Session");
        res.redirect("/api/auth/login");
    }
};