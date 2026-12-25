const roleHome = require("./roleHome");

exports.finishLogin = (req, res, user) => {
    const target = user.role === "buyer" && res.locals.redirectUrl;
    const browsing = {};
    if (user.role === "buyer") {
        for (const [key, limit] of [["recentlyViewed",10],["comparison",2]]) {
            const ids = req.session[key];
            if (Array.isArray(ids)) browsing[key] = ids.filter(id=>typeof id==="string" && /^[a-f0-9]{24}$/i.test(id)).slice(0,limit);
        }
    }
    const destination = typeof target === "string" && /^\/(?![\\/])/.test(target) && !/[\r\n\t]/.test(target)
        ? target : roleHome(user.role);
    req.session.regenerate(error => {
        if (error) return res.status(500).send("Unable to start your session. Please try again.");
        const { _id, name, username, email, image, role, approvalPending, sessionVersion } = user;
        Object.assign(req.session,browsing);
        req.session.user = { _id, name, username, email, image, role, approvalPending, sessionVersion };
        req.flash("success", "Login successful");
        res.redirect(destination);
    });
};
