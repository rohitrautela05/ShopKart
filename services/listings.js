const { transact } = require("./database");
const Product = require("../models/Product");
const Order = require("../models/Order");
const Review = require("../models/Reviews");
const Wishlist = require("../models/Wishlist");
const Cart = require("../models/Cart");
const { Seller, User } = require("../models/User");
const cloudinary = require("cloudinary").v2;

async function deleteRecords(id, session) {

    // Touch inventory first so a racing checkout conflicts and retries.
    const item = await Product.findByIdAndDelete(id, {session});
    if (!item) return null;
    if (await Order.exists({"items.product":id}).session(session)) {
        const error = new Error("This item has order history. Set its stock to zero to stop new sales.");
        error.statusCode = 409;
        throw error;
    }
    await Review.deleteMany({_id:{$in:item.reviews}}, {session});
    await Cart.updateMany({"items.product":id}, {$pull:{items:{product:id}}, $inc:{__v:1}}, {session});
    await Cart.collection.updateMany({items:item._id}, {$pull:{items:item._id}, $inc:{__v:1}}, {session});
    await Wishlist.updateMany({items:id}, {$pull:{items:id}, $inc:{__v:1}}, {session});
    await Seller.updateOne({_id:item.owner}, {$pull:{products:id}}, {session});
    return item;
}

async function removeListing(id) {
    const product = await transact(session => deleteRecords(id,session));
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
        const listings = await Product.find({owner:id}).select("_id").session(session);
        for (const listing of listings) {
            const item = await deleteRecords(listing._id,session);
            images.push(...item.image.map(i=>i.filename));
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

module.exports = { removeListing, removeAccount };
