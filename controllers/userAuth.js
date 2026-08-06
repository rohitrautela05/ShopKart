const { User, Buyer, Seller } = require("../models/User");
const ExpressError = require("../utility/ExpressError")
const { asyncWrapper } = require("../utility/wrapAsync")

module.exports.renderRegisterForm = async (req, res) => {
    res.render("user/register.ejs")
}
module.exports.registerUser = asyncWrapper(async (req, res, next) => {
    try {
        const { username, name, email, password, role } = req.body.user;
        let userData = { username, name, email, password, role };
        
        // If image is uploaded
        if (req.file) {
            userData.image = {
                filename: req.file.filename,
                url: req.file.path
            };
        }

        let user;

        if (role === "buyer") {
            user = new Buyer(userData);
        } else if (role === "seller") {
            user = new Seller(userData);
        } else {
            user = new User(userData);
        }
        
        // This is where MongoDB checks for duplicates
        await user.save(); 
        
        req.session.user = user;
        req.flash("success", `${name} registered successfully!`);
        return res.redirect("/api/products");

    } catch (error) {
        // Intercept the MongoDB Duplicate Key Error (Code 11000)
        if (error.code === 11000) {
            // Find out exactly which field caused the error (usually 'username' or 'email')
            const duplicateField = Object.keys(error.keyPattern)[0]; 
            
            req.flash("error", `That ${duplicateField} is already taken. Please try another one.`);
            return res.redirect("/api/auth/register"); // Adjust this path if your GET route is different!
        }
        
        // If it's a completely different error, pass it to your global Express error handler
        next(error); 
    }
});

module.exports.renderLoginForm = async (req, res) => {
    res.render("user/login.ejs")
}

module.exports.loginUser = async (req, res) => {
    const { username, password } = req.body.user;

    const user = await User.findOne({ username });

    if (!user) {
        req.flash("error", "User does not exist");
        return res.redirect("/api/user/login");
    }

    const isValid = await user.validatePassword(password);

    if (!isValid) {
        req.flash("error", "Incorrect password");
        return res.redirect("/api/user/login");
    }

    req.session.user = user;
    req.flash("success", "Login successful");

    const redirectUrl = res.locals.redirectUrl || "/api/products";
    return res.redirect(redirectUrl);
};

module.exports.logout = (req, res) => {
    if (req.session.user) {
        req.flash("success", "User successfully logged in")
        req.session.user = null;
        res.redirect("/api/products")
    } else {
        req.flash("error", "No user in the Session")
        res.redirect("/api/user/login"); // Even if user wasn't logged in
    }
}