const roleHome = require("./roleHome");

exports.finishLogin = (req, res, user) => {
    const target = res.locals.redirectUrl;
    const destination = typeof target === "string" && /^\/(?![\\/])/.test(target) && !/[\r\n\t]/.test(target)
        ? target : roleHome(user.role);
    req.session.regenerate(error => {
        if (error) return res.status(500).send("Unable to start your session. Please try again.");
        const { _id, name, username, email, image, role, approvalPending } = user;
        req.session.user = { _id, name, username, email, image, role, approvalPending };
        req.flash("success", "Login successful");
        res.redirect(destination);
    });
};
