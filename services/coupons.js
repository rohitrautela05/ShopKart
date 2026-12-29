const {isObjectIdOrHexString} = require("mongoose");
const Coupon = require("../models/Coupon");
const Product = require("../models/Product");
const Activity = require("../models/Activity");
const Order = require("../models/Order");
const {transact} = require("./database");
const {lockSeller} = require("./catalogEdits");

class OfferError extends Error {
    constructor(message,statusCode=422) { super(message); this.statusCode=statusCode; }
}

function amount(input,name,{min=0,integer=false,optional=false,max=1000000000}={}) {
    if (optional && (input==null || input==="")) return null;
    const valid = integer ? /^\d+$/ : /^\d+(?:\.\d{1,2})?$/;
    if (typeof input!=="string" || !valid.test(input.trim()) || Number(input)<min || Number(input)>max) {
        throw new OfferError("Check "+name+". Use "+(integer?"a whole number":"an amount with up to two decimal places")+" between "+min+" and "+max+".");
    }
    return Number(input);
}

function when(value) {
    if (typeof value!=="string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) {
        throw new OfferError("Enter a valid date and time in India Standard Time.");
    }
    const parsed = new Date(value+":00+05:30");
    if (!Number.isFinite(parsed.getTime()) || new Date(parsed.getTime()+19800000).toISOString().slice(0,16)!==value) {
        throw new OfferError("Enter a valid calendar date and time.");
    }
    return parsed;
}

function choices(input) {
    if (input==null || input==="") return [];
    const rows = Array.isArray(input) ? input : [input];
    if (rows.length>100 || rows.some(v=>typeof v!=="string" || !v.trim() || v.length>80)) {
        throw new OfferError("Choose up to 100 valid values in each eligibility list.");
    }
    return [...new Set(rows.map(v=>v.trim()))];
}

function parse(body,current) {
    const code = typeof body.code==="string" ? body.code.trim().toUpperCase() : "";
    if (!/^[A-Z0-9_-]{2,30}$/.test(code) && current?.code!==code) throw new OfferError("Use 2–30 letters, numbers, hyphens or underscores for the code.");
    if (!["PERCENTAGE","FIXED"].includes(body.discountType)) throw new OfferError("Select a discount type.");
    if (!["true","false"].includes(body.active)) throw new OfferError("Choose whether the offer is active.");
    if (body.seller!==undefined || body.createdBy!==undefined || body.usedBy!==undefined || body.usedCount!==undefined) {
        throw new OfferError("Ownership and redemption history are managed by the store.");
    }
    const percentage = body.discountType==="PERCENTAGE";
    const startsAt=body.startsAt ? when(body.startsAt) : new Date();
    const expiresAt=when(body.expiresAt);
    if (expiresAt<=startsAt || expiresAt<=new Date()) throw new OfferError("Choose an expiry in the future and after the start time.");
    const usageLimit=amount(body.usageLimit,"total uses",{optional:true,integer:true,min:1});
    if (usageLimit && usageLimit<(current?.usedCount || 0)) throw new OfferError("Total uses cannot be lower than current redemptions.");
    const perUserLimit=amount(body.perUserLimit ?? "1","uses per buyer",{integer:true,min:1});
    const eligibleProducts=choices(body.eligibleProducts),eligibleCategories=choices(body.eligibleCategories);
    if (eligibleProducts.some(id=>!isObjectIdOrHexString(id))) throw new OfferError("Choose valid products.");
    if (body.allowSaleItems!=null && !["true","false"].includes(body.allowSaleItems)) throw new OfferError("Choose whether to include sale items.");
    if (current && body.scopeForm!=="1" && (current.eligibleProducts.length || current.eligibleCategories.length)) {
        throw new OfferError("Reload this coupon before changing its eligibility.",409);
    }
    return {
        code,startsAt,expiresAt,usageLimit,perUserLimit,discountType:body.discountType,active:body.active==="true",
        discountValue:amount(body.discountValue,"discount",{min:0.01,max:percentage?100:1000000000}),
        minimumOrderValue:amount(body.minimumOrderValue,"minimum spend",{optional:true}) ?? 0,
        maximumDiscount:percentage ? amount(body.maximumDiscount,"discount cap",{optional:true,min:0.01}) : null,
        eligibleProducts,eligibleCategories,allowSaleItems:body.allowSaleItems==null?current?.allowSaleItems!==false:body.allowSaleItems==="true"
    };
}

function scope(actor) {
    if (actor.role==="seller") return {seller:actor._id};
    if (actor.role==="admin") return {};
    throw new OfferError("Coupon management access required.",403);
}
async function linked(coupon,session) {
    return !!(coupon.usedCount || coupon.usedBy.length ||
        await Order.exists({"coupon.code":coupon.code}).session(session));
}

async function checkScope(data,owner,current,session) {
    const filter = owner ? {owner} : {};
    const {eligibleProducts,eligibleCategories} = data;
    if (eligibleProducts.length) {
        const keep = current?.eligibleProducts.map(String) || [];
        // Lock the selected product references against a simultaneous permanent removal.
        const selected = {...filter,_id:{$in:eligibleProducts},$or:[{archivedAt:null},{_id:{$in:keep}}]};
        const result = await Product.updateMany(selected,{$inc:{referenceVersion:1}},{session,timestamps:false});
        if (result.matchedCount!==eligibleProducts.length) throw new OfferError("Select available products from your own catalog.");
        if (eligibleCategories.length && await Product.exists({...selected,category:{$nin:eligibleCategories}}).session(session)) {
            throw new OfferError("Include the category of every selected product or clear the category filter.");
        }
    }
    if (eligibleCategories.length) {
        // Take one write lock per category. A concurrent bulk rename retries with the new names.
        for (const category of [...eligibleCategories].sort()) {
            const result = await Product.updateOne({...filter,category,archivedAt:null},{$inc:{referenceVersion:1}},{session,timestamps:false});
            if (!result.matchedCount && !current?.eligibleCategories.includes(category)) {
                throw new OfferError("Choose categories available in this catalog.");
            }
        }
    }
}

async function mutate(actor,id,body,action) {
    const restrictions=scope(actor);
    const admin=actor.role==="admin";
    if (id && !isObjectIdOrHexString(id)) throw new OfferError("Invalid coupon reference.",404);
    try {
        return await transact(async session=>{
            if (!admin) await lockSeller(actor._id,session);
            const current = id ? await Coupon.findOne({_id:id,...restrictions}).session(session) : null;
            if (id && !current) throw new OfferError("Coupon unavailable.",404);
            if (current?.pausedByAdmin && !admin) throw new OfferError("This coupon was paused by an administrator.",409);
            if (current && body.revision!=null && body.revision!==(current.updatedAt?.toISOString() || "")) {
                throw new OfferError("This coupon changed. Review the latest version and try again.",409);
            }
            let coupon = current, verb;
            if (action==="delete") {
                if (await linked(coupon,session)) throw new OfferError("This coupon has order history. Pause it to stop new uses.",409);
                await Coupon.deleteOne({_id:id},{session});
                verb="Deleted";
            } else if (action==="toggle") {
                if (!coupon.active && coupon.expiresAt<=new Date()) throw new OfferError("Update the expiry before enabling this coupon.");
                coupon.active=!coupon.active;
                if (admin) coupon.pausedByAdmin=!coupon.active;
                await coupon.save({session});
                verb=coupon.active?"Enabled":"Paused";
            } else {
                const data=parse(body,current);
                if (current && current.code!==data.code && await linked(current,session)) {
                    throw new OfferError("Coupons linked to past orders must keep their code.",409);
                }
                const owner=current?.seller || restrictions.seller || null;
                await checkScope(data,owner,current,session);
                coupon=current || new Coupon({createdBy:actor._id,seller:owner});
                Object.assign(coupon,data);
                if (admin) coupon.pausedByAdmin=!coupon.active;
                await coupon.save({session});
                verb=current?"Updated":"Created";
            }
            await Activity.create([{actor:actor._id,summary:verb+" coupon "+coupon.code+" ("+coupon._id+")"}],{session});
            return verb+" coupon "+coupon.code+".";
        });
    } catch(error) {
        if (error.code===11000) throw new OfferError("That coupon code is already in use.",409);
        throw error;
    }
}

function couponFilter(status, now = new Date()) {
    const current = {active:true, expiresAt:{$gt:now}, startsAt:{$lte:now}};
    const exhausted = { $and:[{$ne:["$usageLimit",null]},{$gte:["$usedCount","$usageLimit"]}] };
    switch(status) {
        case "expired": return {expiresAt:{$lte:now}};
        case "inactive": return {active:false,expiresAt:{$gt:now}};
        case "scheduled": return {active:true,startsAt:{$gt:now},expiresAt:{$gt:now}};
        case "exhausted": return {...current,$expr:exhausted};
        case "active": return {...current,$expr:{$not:[exhausted]}};
        default: return {};
    }
}

module.exports = {couponFilter,mutate,scope,parse,OfferError};
