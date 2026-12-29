const { parse } = require("csv-parse/sync");
const { productSchema } = require("../schema");
const Product = require("../models/Product");
const Wishlist = require("../models/Wishlist");
const Notification = require("../models/Notification");
const {Buyer,Seller} = require("../models/User");

class CatalogError extends Error {
    constructor(message,field="form",status=422) {
        super(message);
        this.field = field;
        this.statusCode = status;
    }
}

function listing(input) {
    const {value,error} = productSchema.validate({product:input},{abortEarly:false,errors:{wrap:{label:false}}});
    const errors = {};
    if (error) for (const entry of error.details) {
        const field = entry.path[1] || "form";
        errors[field] = entry.type==="object.unknown" ? "Unexpected product field." : entry.message;
    }
    const row = value?.product;
    if (!row || typeof row!=="object") throw new CatalogError("Complete the product fields.");
    for (const name of ["price","unitCost","discountPercentage","stock"]) {
        const raw = input[name];
        if (raw===undefined || name==="unitCost" && raw==="") continue;
        if (!["string","number"].includes(typeof raw) || !/^\d+(?:\.\d{1,2})?$/.test(String(raw).trim())) {
            errors[name] = name==="stock" ? "Use a non-negative whole quantity." : "Enter a non-negative amount with up to two decimal places.";
        }
    }
    if (row.category?.toLowerCase?.()==="all") errors.category = "Use a specific category name.";
    if (!!row.variantGroup !== !!row.variantLabel) errors.variantLabel = "Enter both a group and an option, or leave both blank.";
    if (Object.keys(errors).length) {
        const field = Object.keys(errors)[0];
        throw Object.assign(new CatalogError(errors[field],field),{errors});
    }
    if (input.unitCost==="") row.unitCost=undefined;
    return row;
}

function parseListings(csv) {
    if (typeof csv!=="string") throw new CatalogError("Paste CSV text with a header.");
    let rows;
    try {
        rows = parse(csv,{trim:true,skip_empty_lines:true,bom:true,columns:headers=>{
            const keys = ["title","description","price","stock","category","sku","unitCost","variantGroup","variantLabel"];
            if (!keys.slice(0,5).every(key=>headers.includes(key)) || headers.some(h=>!keys.includes(h)) || new Set(headers).size!==headers.length) {
                throw new CatalogError("Use the sample header. Required columns are title, description, price, stock and category.");
            }
            return headers;
        }});
    } catch(error) {
        if (error instanceof CatalogError) throw error;
        throw new CatalogError("Check quotes and column count"+(error.lines?" near line "+error.lines:"")+".");
    }
    if (!rows.length || rows.length>100) throw new CatalogError("Import 1 to 100 products at a time.");
    return rows.map((row,index)=>{
        try {return listing(row);}
        catch(error){throw new CatalogError("Row "+(index+2)+" · "+error.message);}
    });
}

async function notifyChange(product, before, session) {
    if (product.archivedAt) return;
    const name = product.title.slice(0,120);
    const entries = [];
    const low = product.stock <= 5 && before.stock>5;
    const out = product.stock===0 && before.stock>0;
    if ((low || out) && await Seller.exists({_id:product.owner,"preferences.inventory":{$ne:false}}).session(session)) {
        entries.push({recipient:product.owner,type:out?"OUT_OF_STOCK":"LOW_STOCK",
            title:out?"Sold out":"Low stock",message:out?name+" is out of stock.":name+" has "+product.stock+(product.stock===1?" unit":" units")+" left.",
            relatedProduct:product._id,link:"/api/seller/products/"+product._id+"/edit"});
    }
    const price = product.discountPrice ?? product.price;
    const restock = before.stock===0 && product.stock>0;
    if (product.stock>0 && (restock || price<before.price)) {
        const ids = await Wishlist.distinct("user",{items:product._id}).session(session);
        const recipients = await Buyer.distinct("_id",{_id:{$in:ids},"preferences.wishlist":{$ne:false}}).session(session);
        for (const recipient of recipients) entries.push({
            recipient, type:restock?"BACK_IN_STOCK":"PRICE_DROP", title:restock?"Back in stock":"Price drop",
            message:name+(restock?" is available again for ₹":" is now ₹")+price.toLocaleString("en-IN")+".",
            relatedProduct:product._id,link:"/api/products/"+product._id
        });
    }
    if (entries.length) await Notification.insertMany(entries,{session});
}

let revision = 0;
function invalidateCategories() {
    revision++;
    refreshAt = 0;
}
let categories;
let refreshAt = 0;
async function listCategories() {
    if (Date.now() >= refreshAt) {
        const before = revision;
        const names = await Product.distinct("category",{archivedAt:null});
        if (revision !== before) return listCategories();
        categories = names;
        refreshAt = Date.now() + 30000;
    }
    return categories;
}

module.exports = { CatalogError, listing, parseListings, notifyChange, listCategories, invalidateCategories };
