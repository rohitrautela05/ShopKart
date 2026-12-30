const Product = require("../models/Product");
const edits = require("../services/catalogEdits");
const {CatalogError,listCategories} = require("../services/catalog");
const {ImageError} = require("../cloudConfig");
const pagination = require("../utility/pagination");
const {isObjectIdOrHexString} = require("mongoose");

function expected(error) {
    if (error instanceof CatalogError || error instanceof ImageError) return error;
    if (error.code===11000) return new CatalogError("SKU already in use. Check your other listings and archives.","sku",409);
    if (error.name==="VersionError") return new CatalogError("Listing changed. Check the latest values before trying again.","form",409);
    throw error;
}

async function editor(req,res,problem) {
    const actor = req.session.user, admin = actor.role==="admin", id = req.params.id;
    const base = "/api/"+actor.role+"/products";
    let product;
    if (id && isObjectIdOrHexString(id)) {
        const query = Product.findOne({_id:id,...(!admin && {owner:actor._id})});
        query.select("+movements");
        if (admin) query.populate("owner","name username");
        else query.select("+unitCost");
        product = await query.lean();
    }
    if (id && (!product || !admin && product.archivedByAdmin)) {
        req.flash("error","This listing is unavailable for editing.");
        return res.redirect(base);
    }
    const history = product ? await require("../services/stockHistory").historyPage(product,req.query.page) : null;
    const values = {...product};
    if (problem && !(problem.statusCode===409 && problem.field==="form")) {
        for (const [key,value] of Object.entries(req.body?.product || {})) {
            if (["title","description","price","stock","category","sku","variantLabel","variantGroup","unitCost","discountPercentage"].includes(key)
                && typeof value==="string") values[key]=value;
        }
    }
    const errors = problem?.errors || (problem ? {[problem.field || "image"]:problem.message} : {});
    return res.status(problem?.statusCode || 200).render(admin?"admin/products/edit":id?"seller/product/edit":"seller/product/new",{
        currentTab:"products",product,history,values,errors,availableCategories:[...await listCategories()].filter(Boolean).sort()
    });
}

async function save(req,res) {
    const actor=req.session.user;
    try {
        if (req.params.id) {
            if (!isObjectIdOrHexString(req.params.id)) return res.redirect("/api/"+actor.role+"/products");
            await edits.change(actor,req.params.id,req.body,req.files);
        } else await edits.publish(actor,req.body,req.files);
        req.flash("success",req.params.id?"Product updated.":"Product added to your inventory.");
        return res.redirect("/api/"+actor.role+"/products");
    } catch(error) {
        return editor(req,res,expected(error));
    }
}

async function importRows(req,res) {
    try {
        const count = await edits.importRows(req.session.user,req.body?.csv);
        req.flash("success",count+" listings imported. Open Edit to add photos.");
    } catch(error) {
        req.flash("error",expected(error).message+" No listings imported.");
    }
    return res.redirect("/api/seller/products");
}

async function promotions(req,res) {
    const filter = {owner:req.session.user._id,archivedAt:null};
    const term = typeof req.query.q==="string"?req.query.q.trim().slice(0,80):"";
    if (term) {
        const regex = new RegExp(require("./product").escapeRegex(term),"i");
        filter.$or = [{title:regex},{sku:regex}];
    }
    const sale = req.query.sale==="true";
    if (sale) filter.discountPercentage={$gt:0};
    const total = await Product.countDocuments(filter);
    const pager = pagination(req.query,total);
    const products = await Product.find(filter).select("title sku image price discountPrice discountPercentage updatedAt")
        .sort({title:1,_id:1}).skip((pager.page-1)*pager.limit).limit(pager.limit).lean();
    return res.render("seller/discount",{products,term,sale,total,pager});
}

async function discount(req,res) {
    try {
        await edits.change(req.session.user,req.params.id,req.body,[],true);
        req.flash("success","Discount updated.");
    } catch(error) {
        req.flash("error",expected(error).message);
    }
    return res.redirect("/api/seller/discount");
}

function imageError(error,req,res,next) {
    if (error instanceof ImageError) return editor(req,res,error);
    next(error);
}

module.exports = {render:(req,res)=>editor(req,res),save,importRows,promotions,discount,imageError};
