const { transact } = require("./database");
const Product = require("../models/Product");
const Order = require("../models/Order");
const Review = require("../models/Reviews");
const Wishlist = require("../models/Wishlist");
const Cart = require("../models/Cart");
const StockMovement = require("../models/StockMovement");
const { Seller, User } = require("../models/User");

const { invalidateCategories,notifyChange } = require("./catalog");
const Activity = require("../models/Activity");
const Notification = require("../models/Notification");
const Coupon = require("../models/Coupon");

class ListingConflict extends Error {
    constructor(message) {
        super(message);
        this.statusCode = 409;
    }
}

function scope(id, actor) {
    if (!actor?._id || !["seller","admin"].includes(actor.role)) throw new ListingConflict("Listing access denied.");
    return actor.role === "admin" ? { _id:id } : { _id:id, owner:actor._id };
}

async function setArchived(id, actor, archive) {
    const result = await transact(async session => {
        const filter = scope(id, actor);
        const product = await Product.findOne(filter).session(session);
        if (!product) return null;
        if (Boolean(product.archivedAt) === archive) return product;
        if (!archive) {
            if (actor.role !== "admin" && product.archivedByAdmin) {
                throw new ListingConflict("An administrator must restore this listing.");
            }
            const approved = await Seller.exists({ _id:product.owner, approvalPending:{ $ne:true } }).session(session);
            if (!approved) throw new ListingConflict("An approved seller account is required to restore this listing.");
        }
        product.archivedAt = archive ? new Date() : null;
        product.archivedByAdmin = archive && actor.role === "admin";
        await product.save({session});
        if (!archive && product.stock>0) await notifyChange(product,{stock:0},session);
        await Activity.create([{actor:actor._id, summary:(archive ? "Archived " : "Restored ") + product.title + " (" + id + ")"}], {session});
        return product;
    });
    invalidateCategories();
    return result;
}

// Only show permanent removal for seemingly unused archives. Recheck inside deleteRecords.
async function markUnused(rows) {
    if (!rows.length) return;
    const ids = rows.map(row=>row._id);
    const linked = await Promise.all([
        StockMovement.distinct("product",{product:{$in:ids}}),
        Order.distinct("items.product",{"items.product":{$in:ids}}),
        Product.distinct("_id",{_id:{$in:ids}, $or:[{sold:{$gt:0}},{"movements.0":{$exists:true}},{"reviews.0":{$exists:true}}]}),
        Cart.distinct("items.product",{"items.product":{$in:ids}}),
        Cart.collection.distinct("items",{items:{$in:ids}}),
        Wishlist.distinct("items",{items:{$in:ids}}),
        Notification.distinct("relatedProduct",{relatedProduct:{$in:ids}}),
        Coupon.distinct("eligibleProducts",{eligibleProducts:{$in:ids}})
    ]);
    const used = new Set(linked.flat().map(String));
    for (const row of rows) row.unused = !used.has(String(row._id));
}

// Serialize a new reference with removal without changing the product's edit date.
async function retainActive(id, session) {
    return Product.findOneAndUpdate({_id:id,archivedAt:null}, {$inc:{referenceVersion:1}},
        {session, timestamps:false, projection:{stock:1,owner:1}});
}

async function deleteRecords(id, session, actor) {
    // The tentative delete locks this document. A conflict aborts the whole transaction.
    const item = await Product.findOneAndDelete(scope(id, actor), {session}).select("+movements");
    if (!item) return null;
    if (item.archivedByAdmin && actor.role!=="admin") throw new ListingConflict("An administrator manages this archived listing.");
    if (await Order.exists({"items.product":id}).session(session)) {
        throw new ListingConflict("This listing has order history. Archive it to stop sales and keep invoices and returns available.");
    }
    if (item.sold || item.movements?.length || item.reviews?.length ||
        await StockMovement.exists({product:item._id}).session(session) ||
        await Cart.collection.findOne({$or:[{"items.product":item._id},{items:item._id}]},{session,projection:{_id:1}}) ||
        await Wishlist.exists({items:id}).session(session) ||
        await Notification.exists({relatedProduct:id}).session(session) ||
        await Coupon.exists({eligibleProducts:item._id}).session(session)) {
        throw new ListingConflict("Other records still use this listing. Archive it instead of deleting it.");
    }
    await Seller.updateOne({_id:item.owner}, {$pull:{products:id}}, {session});
    if (actor._id) await Activity.create([{actor:actor._id,summary:"Deleted unused listing "+item.title+" ("+id+")"}],{session});
    return item;
}

async function removeListing(id, actor) {
    const product = await transact(session => deleteRecords(id,session,actor));
    invalidateCategories();
    // External media deletion must never run in a retried database callback.
    await require("../cloudConfig").discardImages(product?.image || []);
    return product;
}

// The same check controls the UI and is repeated inside the deletion transaction.
async function accountUsage(user,session=null) {
    const id=user._id;
    if (user.orders?.length || await Order.exists({buyer:id}).session(session)) {
        return "Keep this account for its orders, invoices and returns.";
    }
    if (user.products?.length || await Product.exists({owner:id}).session(session) ||
        await Order.exists({"items.seller":id}).session(session)) {
        return "Keep this seller account for its listings and sales history.";
    }
    if (user.addresses?.length || await Review.exists({user:id}).session(session)) {
        return "This account has saved addresses or reviews.";
    }
    if (await Coupon.exists({$or:[{seller:id},{createdBy:id},{"usedBy.user":id}]}).session(session) ||
        await Activity.exists({actor:id}).session(session)) {
        return "This account is linked to coupons or audit history.";
    }
    if (await Cart.exists({user:id,"items.0":{$exists:true}}).session(session) ||
        await Wishlist.exists({user:id,"items.0":{$exists:true}}).session(session) ||
        await Notification.exists({recipient:id}).session(session)) {
        return "This account has saved items or notifications.";
    }
    return null;
}

async function removeAccount(id,actor,revision) {
    if (!actor || String(actor)===String(id)) throw new ListingConflict("You cannot delete your own administrator account.");
    const files = await transact(async session => {
        const {lockAdmin,checkRevision}=require("./accounts");
        await lockAdmin(actor,session);
        const user = await User.findById(id).select("-password -googleId").session(session);
        if (!user) throw new ListingConflict("This account is no longer available.");
        checkRevision(user,revision);
        const usage=await accountUsage(user,session);
        if (usage) throw new ListingConflict(usage);
        const images = [user.image?.filename];
        await Cart.deleteMany({user:user._id,"items.0":{$exists:false}},{session});
        await Wishlist.deleteMany({user:user._id,"items.0":{$exists:false}},{session});
        await User.deleteOne({_id:id},{session});
        await Activity.create([{actor,summary:"Deleted unused "+user.role+" account "+id}],{session});
        return images.filter(Boolean);
    });
    await require("../cloudConfig").discardImages(files.map(filename=>({filename})));
}

module.exports = { markUnused, removeListing, accountUsage, removeAccount, setArchived, retainActive, ListingConflict };
