const home = require("./roleHome");
const ExpressError = require("./ExpressError");

const problems={
    400:["Check your request","Some information was missing or invalid. Review your entries and try again."],
    401:["Sign in to continue","Sign in again to access this page."],
    403:["Access unavailable","This account cannot perform that action."],
    404:["Page not found","The page may have moved, or the item may no longer be available."],
    409:["This record changed","Open the latest version and review it before trying again."],
    413:["Upload too large","Reduce the size of your photos or form and try again."],
    422:["Check your details","Review the information you entered before submitting again."],
    429:["Try again shortly","Please wait a few minutes before trying again."],
    500:["We couldn’t finish that","Try again in a moment. If you placed an order, check your orders before submitting again."],
    503:["Store temporarily unavailable","Please try again in a few moments."]
};
const json=req=>Boolean(req.xhr || req.get("accept")?.includes("json"));
function recovery(req,status) {
    const role=req.session?.user?.role;
    const path=req.originalUrl?.split("?")[0] || req.path || "";
    if (status===401 || path.startsWith("/api/auth/")) return ["/api/auth/login","Back to sign in"];
    if (role==="buyer" && path.startsWith("/api/payment")) return ["/api/user/orders","Check my orders"];
    if (role==="buyer" && path.startsWith("/api/cart")) return ["/api/cart","Review cart"];
    if (role && path.startsWith("/api/user/profile")) return ["/api/user/profile","Back to profile"];
    if (role && path.startsWith("/api/notifications")) return ["/api/notifications","Back to notifications"];
    if (role==="buyer" && path.startsWith("/api/user/orders")) return ["/api/user/orders","Back to orders"];
    if (role==="buyer" && path.startsWith("/api/addresses")) return ["/api/addresses","Back to addresses"];
    if (role==="seller" || role==="admin") {
        for (const page of ["products","orders","coupons",...(role==="admin"?["sellers","users","reviews"]:[])]) {
            const base="/api/"+role+"/"+page;
            if (path.startsWith(base)) return [base,"Back to "+page];
        }
        return [home(role),"Back to dashboard"];
    }
    return ["/api/products","Browse products"];
}

function problem(req,res,status,message,extra={}) {
    const [title,fallback]=problems[status] || problems[500];
    const [href,action]=recovery(req,status);
    const detail=message || fallback;
    res.set("Cache-Control","private, no-store").status(status);
    if (json(req)) return res.json({success:false,message:detail,error:detail,...extra});
    return res.render("error",{statusCode:status,title,message:detail,href,action,
        csrfToken:res.locals.csrfToken || "",requestId:status>=500 ? res.getHeader("X-Request-Id") : null});
}

function handleError(err,req,res,next) {
    if (res.headersSent) return next(err);
    if (err.name==="VersionError" || err.code===11000) return problem(req,res,409);
    if (err.name==="CastError" || err instanceof URIError || err.type==="entity.parse.failed") return problem(req,res,400);
    if (err.name==="ValidationError") return problem(req,res,422);
    const status=Number(err.statusCode || err.status);
    if (status>=400 && status<500) {
        const safe=err instanceof ExpressError || err instanceof require("../cloudConfig").ImageError;
        return problem(req,res,Object.hasOwn(problems,status) ? status : 400,safe ? err.message : undefined);
    }
    console.error(JSON.stringify({event:"request_error",id:res.getHeader("X-Request-Id")}));
    return problem(req,res,status===503 ? 503 : 500);
}
module.exports={problem,handleError,json};
