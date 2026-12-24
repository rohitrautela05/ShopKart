const { randomBytes } = require("node:crypto");
const { OAuth2Client } = require("google-auth-library");
const { User, Buyer } = require("../models/User");
const { finishLogin } = require("../utility/finishLogin");

const random = () => randomBytes(32).toString("hex");
const client = () => new OAuth2Client(process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET, process.env.GOOGLE_REDIRECT_URI);
exports.enabled = () => Boolean(process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REDIRECT_URI);

function fail(req, res, message = "Google sign-in failed. Please try again.") {
    req.flash("error", message);
    return res.redirect(req.session.user ? "/api/user/profile" : "/api/auth/login");
}

exports.start = (req, res) => {
    if (!exports.enabled()) return fail(req, res, "Google sign-in is unavailable.");
    const state = random();
    const nonce = random();
    req.session.google = { state, nonce, expires: Date.now() + 600000, userId: req.session.user?._id };
    return res.redirect(client().generateAuthUrl({
        state, nonce, scope: ["openid", "email", "profile"], prompt: "select_account"
    }));
};

exports.callback = async (req, res) => {
    const pending = req.session.google;
    delete req.session.google;
    if (!exports.enabled() || !pending || pending.expires <= Date.now() ||
        pending.state !== req.query.state || typeof req.query.code !== "string" ||
        pending.userId !== req.session.user?._id) return fail(req, res);

    try {
        const oauth = client();
        const { tokens } = await oauth.getToken(req.query.code);
        const ticket = await oauth.verifyIdToken({
            idToken: tokens.id_token, audience: process.env.GOOGLE_CLIENT_ID
        });
        const identity = ticket.getPayload();
        if (identity.nonce !== pending.nonce || !identity.sub ||
            identity.email_verified !== true || !identity.email) return fail(req, res);
        const googleId = identity.sub;
        const email = identity.email.trim().toLowerCase();

        // Only an authenticated profile can link an existing account.
        if (pending.userId) {
            const result = await User.updateOne(
                { _id: pending.userId, email, googleId: { $exists: false } },
                { $set: { googleId } }
            );
            if (!result.modifiedCount) return fail(req, res, "Choose the Google account matching your profile email.");
            req.flash("success", "Google connected. You can now use either sign-in method.");
            return res.redirect("/api/user/profile");
        }

        let user = await User.findOne({ googleId });
        if (!user) {
            if (await User.exists({ email })) {
                return fail(req, res, "Sign in with your password first, then select Link Google in your profile.");
            }
            user = await Buyer.create({
                googleId, email, username: "buyer_" + random().slice(0, 12),
                name: identity.name?.trim() || email.split("@")[0]
            });
        }
        return finishLogin(req, res, user);
    } catch (error) {
        // OAuth errors may contain tokens and client credentials.
        return fail(req, res, error.code === 11000 ? "This account is already connected." : undefined);
    }
};
