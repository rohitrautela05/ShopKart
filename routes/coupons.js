// Mounted behind the appropriate role middleware in seller.js and admin.js.
const router = require("express").Router();
const {isObjectIdOrHexString} = require("mongoose");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const {scope,mutate,OfferError,couponFilter} = require("../services/coupons");
const {CatalogError} = require("../services/catalog");
const pagination = require("../utility/pagination");
const {escapeRegex} = require("../controllers/product");
const typed = value=>typeof value==="string"?value.trim().slice(0,64):"";

router.use((req,res,next)=>{
    const admin=req.session.user.role==="admin";
    Object.assign(res.locals,{admin,currentTab:"coupons",base:admin?"/api/admin/coupons":"/api/seller/coupons",ui:require("../services/adminView")});
    next();
});

router.get("/",async(req,res)=>{
    const searchQuery=typed(req.query.search);
    const status=typed(req.query.status);
    const filter={...scope(req.session.user),...couponFilter(status)};
    if (searchQuery) filter.code=new RegExp(escapeRegex(searchQuery),"i");
    const totalCoupons=await Coupon.countDocuments(filter);
    const limit=Math.min(50,Math.max(1,Number.parseInt(req.query.limit,10)||10));
    const pager=pagination(req.query,totalCoupons,limit);
    const coupons=await Coupon.find(filter).select("-usedBy").sort({createdAt:-1,_id:-1})
        .skip((pager.page-1)*limit).limit(limit).lean();
    const params=new URLSearchParams({search:searchQuery,status,limit});
    res.render(res.locals.admin?"admin/coupons/index":"seller/coupons",{
        coupons,totalCoupons,pager,searchQuery,status,limit,currentPage:pager.page,totalPages:pager.pages,
        paginationBase:res.locals.base+"?"+params+"&"
    });
});

function productFilter(req,owner) {
    const match = {archivedAt:null};
    if (owner) match.owner=owner;
    const q=typed(req.query.q);
    if (q) {
        const regex=new RegExp(escapeRegex(q),"i");
        match.$or=[{title:regex},{sku:regex}];
    }
    return match;
}
const results = filter=>Product.find(filter).sort({title:1,_id:1}).limit(30).select("title sku category").lean();

router.get("/products",async(req,res)=>{
    let owner=res.locals.admin ? null : req.session.user._id;
    if (res.locals.admin && isObjectIdOrHexString(req.query.coupon)) owner=(await Coupon.findById(req.query.coupon).select("seller"))?.seller;
    return res.json(await results(productFilter(req,owner)));
});

async function editor(req,res,problem) {
    const {id}=req.params;
    let c={active:true,allowSaleItems:true,eligibleProducts:[],eligibleCategories:[]};
    if (id) {
        c=isObjectIdOrHexString(id) && await Coupon.findOne({_id:id,...scope(req.session.user)}).select("-usedBy").lean();
        if (!c || !res.locals.admin && c.pausedByAdmin) {
            req.flash("error","Coupon unavailable for editing.");
            return res.redirect(res.locals.base);
        }
    }
    const owner=res.locals.admin ? c.seller : req.session.user._id;
    const match=productFilter(req,owner);
    const original=(c.eligibleProducts || []).map(String);
    if (problem) {
        const input=req.body;
        for(const name of ["code","discountValue","discountType","minimumOrderValue","maximumDiscount","usageLimit","perUserLimit"]) {
            if (typeof input[name]==="string") c[name]=input[name].slice(0,64);
        }
        c.active=input.active==="true";
        c.allowSaleItems=input.allowSaleItems!=="false";
        for(const name of ["eligibleProducts","eligibleCategories"]) {
            c[name]=[input[name] || []].flat().filter(v=>typeof v==="string" && (name==="eligibleCategories" || isObjectIdOrHexString(v))).slice(0,100);
        }
    }
    const [choices,selected,names]=await Promise.all([
        results(match),
        Product.find({_id:{$in:c.eligibleProducts || []},...(owner && {owner}),$or:[{archivedAt:null},{_id:{$in:original}}]})
            .select("title sku category archivedAt").lean(),
        Product.distinct("category",{...(owner && {owner}),archivedAt:null})
    ]);
    const products=[...new Map([...selected,...choices].map(p=>[String(p._id),p])).values()];
    const categories=[...new Set([...names,...(c.eligibleCategories||[])])].filter(Boolean).sort();
    const dates=problem?{startsAt:typed(req.body.startsAt),expiresAt:typed(req.body.expiresAt)}:{};
    const template=res.locals.admin?(id?"admin/coupons/edit":"admin/coupons/new"):"seller/coupon";
    return res.status(problem?.statusCode || 200).render(template,{c,coupon:c,products,categories,dates,problem:problem?.message});
}
router.get("/new",(req,res)=>editor(req,res));
router.get("/:id/edit",(req,res)=>editor(req,res));

const change = action=>async(req,res)=>{
    try {
        const message=await mutate(req.session.user,req.params.id,req.body || {},action);
        req.flash("success",message);
    } catch(error) {
        if (!(error instanceof OfferError || error instanceof CatalogError)) throw error;
        if (action==="save" && error.statusCode===422) return editor(req,res,error);
        req.flash("error",error.message);
    }
    return res.redirect(res.locals.base);
};
router.post("/",change("save"));
router.put("/:id",change("save"));
router.patch("/:id/toggle",change("toggle"));
router.delete("/:id",change("delete"));
module.exports = router;
