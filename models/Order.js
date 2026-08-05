const mongoose = require("mongoose");
const { Schema } = mongoose;

const orderSchema = new Schema({

    buyer: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true
    },

    items: [
        {
            product: {
                type: Schema.Types.ObjectId,
                ref: "Product",
                required: true
            },
            quantity: {
                type: Number,
                required: true
            },
            price: {
                type: Number,
                required: true 
            }
        }
    ],

    totalAmount: {
        type: Number,
        required: true
    },

    paymentMethod: {
        type: String,
        default: "Fake Payment Gateway"
    },

    paymentStatus: {
        type: String,
        enum: ["Pending", "Paid", "Failed","Refund Received"],
        default: "Paid"
    },

    orderStatus: {
        type: String,
        enum: ["Placed", "Packed", "Shipped", "Delivered", "Cancelled"],
        default: "Placed"
    }

}, { timestamps: true });

module.exports = mongoose.model("Order", orderSchema);