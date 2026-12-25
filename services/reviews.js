const { transact } = require("./database");
const Review = require("../models/Reviews");
const Product = require("../models/Product");
const Order = require("../models/Order");
const Activity = require("../models/Activity");

// Writing the product in the same transaction serializes simultaneous submissions.
async function syncRatings(product, session) {
    const rows = await Review.find({_id:{$in:product.reviews}}).select("rating").session(session);
    const average = rows.length ? rows.reduce((sum,row)=>sum+row.rating,0)/rows.length : 0;
    await Product.updateOne({_id:product._id}, {$set:{
        reviews:rows.map(row=>row._id), reviewCount:rows.length, averageRating:Number(average.toFixed(1))
    }}, {session, timestamps:false});
}

async function submit(id, buyer, body) {
    if (buyer.role !== "buyer") return "Only buyers can leave reviews.";
    const {rating, comment} = body || {};
    if (typeof rating !== "string" || !/^[1-5]$/.test(rating)) return "Choose a rating from 1 to 5.";
    if (typeof comment !== "string" || !comment.trim() || comment.trim().length > 1500) {
        return "Write a review of up to 1,500 characters.";
    }
    return transact(async session => {
        const product = await Product.findOne({_id:id, archivedAt:null}).select("reviews").session(session);
        if (!product) return "This listing is no longer available.";
        const delivered = await Order.exists({buyer:buyer._id, orderStatus:"Delivered", "items.product":id}).session(session);
        if (!delivered) return "You can review this product after delivery.";
        if (await Review.exists({_id:{$in:product.reviews},user:buyer._id}).session(session)) {
            return "You already reviewed this product.";
        }
        const [review] = await Review.create([{rating:Number(rating),comment:comment.trim(),user:buyer._id}],{session});
        product.reviews.push(review._id);
        await syncRatings(product,session);
        return null;
    });
}

async function remove(id, reviewId, actor) {
    return transact(async session => {
        const admin = actor.role === "admin";
        if (!id && !admin) return false;
        const product = await Product.findOne({...(id && {_id:id}), reviews:reviewId}).select("owner reviews").session(session);
        if (!product && (id || !admin)) return false;
        const review = await Review.findById(reviewId).session(session);
        if (!review) return false;
        const owner = actor.role === "seller" && product.owner.equals(actor._id);
        if (!admin && !owner && !review.user.equals(actor._id)) return false;
        await Review.deleteOne({_id:reviewId},{session});
        if (product) await syncRatings(product,session);
        if (admin || owner) await Activity.create([{actor:actor._id,summary:"Removed review "+reviewId}],{session});
        return true;
    });
}

module.exports = {submit, remove};
