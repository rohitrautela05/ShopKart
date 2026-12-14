const mongoose = require("mongoose");
const {Schema , model} = mongoose;

const wishlistSchema = new Schema({
    items :[
     {
        type: Schema.Types.ObjectId,
        ref: "Product"
     },
    ],
    user: {
        type: Schema.Types.ObjectId,
        ref: "Buyer"
    }
}, { optimisticConcurrency:true });

// Index user for fast buyer wishlist lookup
wishlistSchema.index({ user: 1 });
wishlistSchema.index({ items: 1 });

const Wishlist = model("Wishlist", wishlistSchema);
module.exports = Wishlist;