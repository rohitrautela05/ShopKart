const roleHome=require("./roleHome");

function returnPage(input) {
    if (typeof input!=="string" || input.length>1500 || !input.startsWith("/api/") ||
        /[\\\x00-\x1f\x7f]|%(?:0a|0d|2f|5c)/i.test(input.split("?")[0])) return null;
    const url=new URL(input,"https://shopkart.invalid");
    if (!/^\/api\/(?:products|user|addresses|payment|wishlist|cart|notifications)(?:\/|$)/.test(url.pathname)) return null;
    // Preserve browsing and tracking context without carrying credentials or actions.
    const query=new URLSearchParams();
    for (const [key,value] of url.searchParams) {
        if (["q","page","sort","category","filter","status","topic","inStock","minPrice","maxPrice"].includes(key)) {
            query.set(key,value.slice(0,120));
        }
    }
    return url.pathname+(query.size?"?"+query:"");
}

async function finishLogin(req,res,user) {
    const target=user.role==="buyer" && returnPage(res.locals.redirectUrl);
    const browsing={};
    if (user.role==="buyer" && (!req.session.user || String(req.session.user._id)===String(user._id))) {
        for (const [key,limit] of [["recentlyViewed",10],["comparison",2]]) {
            const ids=req.session[key];
            if (Array.isArray(ids)) browsing[key]=ids.filter(id=>typeof id==="string" && /^[a-f0-9]{24}$/i.test(id)).slice(0,limit);
        }
    }
    await new Promise((resolve,reject)=>req.session.regenerate(error=>error?reject(error):resolve()));
    const {_id,name,username,email,image,role,approvalPending,sessionVersion}=user;
    Object.assign(req.session,browsing);
    req.session.user={_id:String(_id),name,username,email,image,role,approvalPending,sessionVersion};
    req.flash("success","Login successful");
    return res.redirect(target || roleHome(role));
}
module.exports={finishLogin,returnPage};
