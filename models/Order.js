const mongoose = require("mongoose");
const { Schema } = mongoose;

const orderSchema = new Schema({
    checkoutToken: { type: String, select: false },
    deliveredAt: Date,
    buyer: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true
    },

    items: [
        {
            unitCost: Number,
            seller: Schema.Types.ObjectId,
            title: String,
            variantLabel:String,
            couponDiscount:{type:Number,min:0},
            fulfillment: { type: String, enum: ["Placed", "Packed", "Shipped", "Delivered"] },
            product: {
                type: Schema.Types.ObjectId,
                ref: "Product",
                required: true
            },
            quantity: {
                type: Number,
                validate: Number.isSafeInteger,
                required: true,
                min: 1
            },
            price: {
                type: Number,
                required: true,
                min: 0
            },
            originalPrice: {
                type: Number,
                min: 0
            }
        }
    ],

    originalAmount: {
        type: Number,
        min: 0
    },

    productDiscountAmount: {
        type: Number,
        default: 0,
        min: 0
    },

    subtotalAmount: {
        type: Number,
        min: 0
    },

    coupon: {
        couponId:{type:Schema.Types.ObjectId,ref:"Coupon"},
        eligibleSubtotal:Number,
        code: { type: String, uppercase: true, trim: true },
        discount: { type: Number, default: 0, min: 0 }
    },

    totalAmount: {
        type: Number,
        required: true,
        min: 0
    },

    shippingAddress: {
        name: { type: String, required: true },
        address: { type: String, required: true },
        city: { type: String, required: true },
        state: { type: String, required: true },
        zip_code: { type: Number, required: true },
        country: { type: String, default: "India" },
        mobile_number: { type: Number }
    },

    paymentMethod: {
        type: String,
        enum: ["Card", "UPI", "EMI", "Cash on Delivery", "COD", "Fake Payment Gateway"],
        required: true,
        default: "Cash on Delivery"
    },

    paymentStatus: {
        type: String,
        enum: ["Pending", "Processing", "Paid", "Failed", "Refunded", "Refund Received", "Not collected"],
        default: "Pending"
    },

    orderStatus: {
        type: String,
        enum: ["Placed", "Packed", "Shipped", "Delivered", "Cancelled"],
        default: "Placed"
    },

    // Simulated transaction metadata (No sensitive data: no full card numbers, CVVs, or credentials)
    transactionId: {
        type: String
    },
    maskedCard: {
        type: String // e.g. "**** **** **** 1234"
    },
    emiDuration: {
        type: Number // e.g. 3, 6, 9, 12 months
    },
    emiMonthlyAmount: {
        type: Number
    },

    // Cancellation Lifecycle & Idempotency Metadata
    cancelledAt: {
        type: Date
    },
    cancellationReason: {
        type: String,
        trim: true
    },
    cancellationInitiator: {
        type: String,
        enum: ["buyer", "seller", "admin"],
        default: "buyer"
    },

    // Return Lifecycle Metadata
    returnStatus: {
        type: String,
        enum: ["None", "Return Requested", "Return Approved", "Return Rejected"],
        default: "None"
    },
    returnReason: {
        type: String,
        trim: true
    },
    returnAdminComment: {
        type: String,
        trim: true
    },
    returnedAt: {
        type: Date
    },

    // Simulated Refund Metadata
    refundTransactionId: {
        type: String
    },
    refundedAt: {
        type: Date
    },

    // Idempotency Guards (Prevents multi-restoration race conditions)
    isInventoryRestored: {
        type: Boolean,
        default: false
    },
    isCouponRestored: {
        type: Boolean,
        default: false
    }

}, { timestamps: true, optimisticConcurrency: true });

orderSchema.pre("validate", function () {
    if (this.orderStatus === "Delivered" && !this.deliveredAt) {
        this.deliveredAt = this.isModified("orderStatus") ? new Date() : (this.updatedAt || this.createdAt);
    }
});

// Legacy orders do not have a checkout token.
orderSchema.index({ buyer:1, checkoutToken:1 }, { unique:true, partialFilterExpression:{ checkoutToken:{ $type:"string" } } });

// Database Indexes
// 1. Accelerates buyer order history: Order.find({ buyer }).sort({ createdAt: -1 })
orderSchema.index({ buyer: 1, createdAt: -1 });
orderSchema.index({ "coupon.code":1 },{sparse:true});

// 2. Accelerates seller order queries: Order.find({ "items.product": { $in: sellerProductIds } })
orderSchema.index({ "items.seller": 1, createdAt: -1, _id:-1 });
orderSchema.index({ "items.product": 1 });
orderSchema.index({ "items.product": 1, createdAt: -1 });

// 3. Accelerates order status filtering
orderSchema.index({ orderStatus: 1 });

// 4. Accelerates return request queue filtering
orderSchema.index({ returnStatus: 1 });

module.exports = mongoose.model("Order", orderSchema);