const mongoose = require("mongoose");
const { Schema, model } = mongoose;

const productSchema = new Schema({
    title: {
        type: String,
    },
    description: {
        type: String,
    },
    price: {
        type: Number,
    },
    discountPercentage: {
        type: Number,
        default: 0
    },
    discountPrice: {
        type: Number,
        default: null
    },
    stock: {
        type: Number,
    },
    sold: {
        type: Number,
        default: 0 // Tracks total units sold
    },
    image: [
        {
            filename: { type: String, required: true },
            url: { type: String, required: true }, 
            _id: false,
        }
    ],
    category: {
        type: String,
    },
    reviews: [
        {type: Schema.Types.ObjectId, ref: "Review"}
    ],
    owner: {
        type: Schema.Types.ObjectId,
        ref: "User"
    }
});

const Product = model("Product", productSchema);

module.exports = Product;