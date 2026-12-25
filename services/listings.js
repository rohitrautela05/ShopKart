const { transact } = require("./database");
const Product = require("../models/Product");
const Order = require("../models/Order");
const Review = require("../models/Reviews");
const Wishlist = require("../models/Wishlist");
const Cart = require("../models/Cart");
const { Seller, User } = require("../models/User");
const cloudinary = require("cloudinary").v2;

const { invalidateCategories } = require("./catalog");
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
        Order.distinct("items.product",{"items.product":{$in:ids}}),
        Product.distinct("_id",{_id:{$in:ids}, $or:[{sold:{$gt:0}},{"movements.0":{$exists:true}},{"reviews.0":{$exists:true}}]}),
        Cart.distinct("items.product",{"items.product":{$in:ids}}),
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
    for (const image of product?.image || []) {
        if (image.filename) await cloudinary.uploader.destroy(image.filename)
            .catch(() => console.error(JSON.stringify({event:"media_cleanup_failed",product:id,filename:image.filename})));
    }
    return product;
}

async function removeAccount(id) {
    const files = await transact(async session => {
        const user = await User.findById(id).session(session);
        if (!user) return [];
        if (await Order.exists({buyer:id}).session(session)) {
            throw Object.assign(new Error("Accounts with orders must be retained for order history."),{statusCode:409});
        }
        const images = [user.image?.filename];
        if (await Product.exists({owner:id}).session(session) ||
            await Order.exists({"items.seller":id}).session(session)) {
            throw new ListingConflict("Keep this seller account for its listings and sales history.");
        }
        const reviews = await Review.distinct("_id",{user:id}).session(session);
        if (reviews.length) {
            const affected = await Product.find({reviews:{$in:reviews}}).session(session);
            await Review.deleteMany({user:id},{session});
            for (const product of affected) {
                const kept = await Review.find({_id:{$in:product.reviews}}).select("rating").session(session);
                product.reviews = kept.map(r=>r._id);
                product.reviewCount = kept.length;
                product.averageRating = kept.length ? +(kept.reduce((sum,r)=>sum+r.rating,0)/kept.length).toFixed(1) : 0;
                await product.save({session});
            }
        }
        if (user.cart) await Cart.deleteOne({_id:user.cart},{session});
        if (user.wishlist) await Wishlist.deleteOne({_id:user.wishlist},{session});
        await User.deleteOne({_id:id},{session});
        return images.filter(Boolean);
    });
    for (const filename of files) await cloudinary.uploader.destroy(filename)
        .catch(()=>console.error(JSON.stringify({event:"media_cleanup_failed",filename})));
}

module.exports = { markUnused, removeListing, removeAccount, setArchived, retainActive, ListingConflict };
