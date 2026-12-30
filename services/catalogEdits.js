const {Seller} = require("../models/User");
const Product = require("../models/Product");
const Activity = require("../models/Activity");
const {transact} = require("./database");
const {CatalogError,listing,parseListings,notifyChange,invalidateCategories} = require("./catalog");
const {withImages} = require("../cloudConfig");
const {preserveOlder,recentLimit} = require("./stockHistory");

const key = s=>s?.normalize("NFC").toLowerCase();
const pair = row=>row.variantGroup && row.variantLabel ? JSON.stringify([key(row.variantGroup),key(row.variantLabel)]) : null;

// Serialize a seller's catalog changes so simultaneous imports cannot both
// claim a case-insensitive SKU or a variant without a destructive index migration.
async function lockSeller(owner, session, admin=false) {
    const filter = {_id:owner};
    if (!admin) filter.approvalPending={$ne:true};
    const result = await Seller.updateOne(filter,{$inc:{catalogRevision:1}},{session,timestamps:false});
    if (!result.matchedCount) throw new CatalogError("An approved seller account is required.","form",409);
}

async function unique(owner, rows, session, except) {
    const skus = rows.map(r=>r.sku).filter(Boolean), groups = rows.map(r=>r.variantGroup).filter(Boolean);
    if (!skus.length && !groups.length) return;
    const matches = await Product.find({owner,...(except && {_id:{$ne:except}}),
        $or:[{sku:{$in:skus}},{variantGroup:{$in:groups}}]})
        .collation({locale:"en",strength:2}).select("sku variantGroup variantLabel").session(session).lean();
    const used = new Set(matches.map(r=>key(r.sku)).filter(Boolean));
    const options = new Set(matches.map(pair).filter(Boolean));
    const canonical = new Map(matches.filter(r=>r.variantGroup).map(row=>[key(row.variantGroup),row.variantGroup]));
    for (const [index,row] of rows.entries()) {
        const prefix = rows.length>1 ? "Row "+(index+2)+" · " : "";
        const sku = key(row.sku), option = pair(row);
        if (sku && used.has(sku)) throw new CatalogError(prefix+"SKU already in use. Check existing listings and archives.","sku",409);
        if (option && options.has(option)) throw new CatalogError(prefix+"This option already belongs to that group.","variantLabel",409);
        if (sku) used.add(sku);
        if (option) {
            options.add(option);
            const group = key(row.variantGroup);
            row.variantGroup = canonical.get(group) || row.variantGroup;
            canonical.set(group,row.variantGroup);
        }
    }
}

function checkVersion(product,body) {
    if (String(product.stock)!==String(body.initialStock) || (product.updatedAt && body.revision!==product.updatedAt.toISOString())) {
        throw new CatalogError("This listing changed. Review the current stock, photos and price before saving.","form",409);
    }
}

async function create(actor, rows, files) {
    const owner = actor._id;
    if (actor.role!=="seller") throw new CatalogError("Seller account required.");
    const result = await withImages(files, images=>transact(async session=>{
        await lockSeller(owner,session);
        const batch = rows.map(row=>({...row}));
        await unique(owner,batch,session);
        const docs = await Product.insertMany(batch.map(row=>({...row,owner,image:images})),{session});
        await Seller.updateOne({_id:owner},{$addToSet:{products:{$each:docs.map(d=>d._id)}}},{session});
        return {result:docs.length};
    }));
    invalidateCategories();
    return result;
}

function publish(actor, body, files) {
    const row = listing(body.product);
    if (!files?.length) throw new CatalogError("Choose at least one product photo.","image");
    if (row.price<1) throw new CatalogError("A new listing must have a list price of at least ₹1.","price");
    if (row.discountPercentage!=null) throw new CatalogError("Set discounts from the pricing page after creating the listing.");
    return create(actor,[row],files);
}

async function importRows(actor,csv) {
    const rows = parseListings(csv);
    const empty = rows.findIndex(row=>row.price<1);
    if (empty!==-1) throw new CatalogError("Row "+(empty+2)+" · Set a list price of at least ₹1.");
    return create(actor,rows,[]);
}

function discountRate(product,body) {
    const price = body.newPrice, rate = body.discountPercentage;
    const hasPrice = price!=null && price!=="";
    const hasRate = rate!=null && rate!=="";
    if (hasPrice===hasRate) throw new CatalogError("Enter a sale price or a percentage. Use 0% to remove the discount.");
    const input = hasPrice ? price : rate;
    if (typeof input!=="string" || !/^\d+(?:\.\d{1,2})?$/.test(input.trim())) throw new CatalogError("Enter an amount with up to two decimal places.");
    if (hasPrice) {
        if (!product.price || Number(input)>product.price) throw new CatalogError("Sale price must be between zero and the list price.");
        return (product.price-Number(input))*100/product.price;
    }
    if (Number(input)>100) throw new CatalogError("Use a percentage between 0 and 100.");
    return Number(input);
}

async function change(actor,id,body,files,pricingOnly=false) {
    const admin = actor.role==="admin";
    if (!admin && actor.role!=="seller") throw new CatalogError("Seller account required.");
    const filter = {_id:id,...(!admin && {owner:actor._id}),...(pricingOnly && {archivedAt:null})};
    const edits = pricingOnly ? null : listing(body.product);
    if (!admin && edits?.discountPercentage!=null) throw new CatalogError("Manage discounts from the pricing page.");
    const result = await withImages(files,images=>transact(async session=>{
        const product = await Product.findOne(filter).select("+unitCost +movements").session(session);
        if (!product) throw new CatalogError("Listing unavailable.","form",404);
        if (!admin && product.archivedByAdmin) throw new CatalogError("An administrator manages this archive.","form",409);
        await lockSeller(product.owner,session,admin);
        const before = {stock:product.stock,price:product.discountPrice ?? product.price};
        const obsolete = images.length ? product.image.map(i=>({filename:i.filename})) : [];
        if (pricingOnly) {
            if (product.updatedAt && product.updatedAt.toISOString()!==body.revision) throw new CatalogError("Review the latest price before saving.","form",409);
            product.discountPercentage=discountRate(product,body);
        } else {
            checkVersion(product,body);
            const row = {...edits};
            if (!admin) {
                await unique(product.owner,[row],session,id);
                for (const name of ["sku","unitCost","variantGroup","variantLabel"]) {
                    if (Object.hasOwn(row,name)) product[name]=row[name];
                }
            } else if (row.discountPercentage!=null) product.discountPercentage=row.discountPercentage;
            for (const name of ["title","price","stock","category","description"]) product[name]=row[name];
            if (images.length) product.image=images;
            if (before.stock!==product.stock) {
                await preserveOlder(product,session);
                product.movements=[...(product.movements || []),{
                    at:new Date(),change:product.stock-before.stock,reason:admin?"Admin edit":"Seller edit"
                }].slice(-recentLimit);
            }
        }
        await product.save({session});
        if (admin) await Activity.create([{actor:actor._id,summary:"Updated product "+product.title+" ("+id+")"}],{session});
        await notifyChange(product,before,session);
        return {result:product,obsolete};
    }));
    invalidateCategories();
    return result;
}

module.exports = {publish,importRows,change,lockSeller};
