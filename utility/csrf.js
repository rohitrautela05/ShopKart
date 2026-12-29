const crypto=require("node:crypto");
const {problem}=require("./httpFeedback");
const hex=/^[a-f0-9]{64}$/;

function matches(token,expected) {
    return typeof token==="string" && hex.test(token) && typeof expected==="string" && hex.test(expected) &&
        crypto.timingSafeEqual(Buffer.from(token,"hex"),Buffer.from(expected,"hex"));
}

function csrfProtection(req,res,next) {
    if (!req.session) return next(new Error("Session unavailable."));
    if (!req.session.csrfToken) req.session.csrfToken=crypto.randomBytes(32).toString("hex");
    res.locals.csrfToken=req.session.csrfToken;
    if (["GET","HEAD","OPTIONS"].includes(req.method)) return next();
    const deny=()=>problem(req,res,403,"This form has expired. Reopen the page and submit it again.");
    const header=req.get("x-csrf-token") || req.get("csrf-token") || req.get("x-xsrf-token");
    if (header) return matches(header,req.session.csrfToken) ? next() : deny();
    const verify=err=>{
        if (err) return next(err);
        const token=req.body?._csrf ?? req.body?.csrfToken;
        return matches(token,req.session.csrfToken) ? next() : deny();
    };
    if (!req.is("multipart/form-data")) return verify();
    // Uploaded bytes stay in bounded memory. No upload or database mutation precedes verification.
    if (req.get("sec-fetch-site")==="cross-site") return deny();
    const parser=require("../cloudConfig").photoForm(req);
    return parser ? parser(req,res,verify) : deny();
}

module.exports={csrfProtection,matches};
