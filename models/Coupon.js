const mongoose = require("mongoose");
const { Schema, model } = mongoose;

const couponSchema = new Schema({
    code: {
        type: String,
        required: [true, "Coupon code is required"],
        unique: true,
        trim: true,
        uppercase: true,
        set: (v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
        minlength: [2, "Coupon code must be at least 2 characters"],
        maxlength: [30, "Coupon code cannot exceed 30 characters"]
    },
    discountType: {
        type: String,
        required: [true, "Discount type is required"],
        enum: ["PERCENTAGE", "FIXED"],
        default: "PERCENTAGE"
    },
    discountValue: {
        type: Number,
        required: [true, "Discount value is required"],
        min: [0, "Discount value cannot be negative"],
        validate: {
            validator: function(val) {
                if (this.discountType === "PERCENTAGE" && val > 100) {
                    return false;
                }
                return true;
            },
            message: "Percentage discount cannot exceed 100%"
        }
    },
    minimumOrderValue: {
        type: Number,
        default: 0,
        min: [0, "Minimum order value cannot be negative"]
    },
    maximumDiscount: {
        type: Number,
        default: null,
        min: [0, "Maximum discount cannot be negative"]
    },
    startsAt: {
        type: Date,
        default: Date.now
    },
    expiresAt: {
        type: Date,
        required: [true, "Expiration date is required"]
    },
    usageLimit: {
        type: Number,
        default: null,
        min: [1, "Usage limit must be at least 1"]
    },
    usedCount: {
        type: Number,
        default: 0,
        min: 0
    },
    perUserLimit: {
        type: Number,
        default: 1,
        min: [1, "Per user limit must be at least 1"]
    },
    usedBy: [
        {
            user: {
                type: Schema.Types.ObjectId,
                ref: "User"
            },
            order: {
                type: Schema.Types.ObjectId,
                ref: "Order"
            },
            usedAt: {
                type: Date,
                default: Date.now
            },
            _id: false
        }
    ],
    active: {
        type: Boolean,
        default: true
    },
    seller:{type:Schema.Types.ObjectId,ref:"User",default:null},
    pausedByAdmin:{type:Boolean,default:false},
    allowSaleItems:{type:Boolean,default:true},
    eligibleCategories:[{type:String,trim:true,maxlength:80}],
    eligibleProducts: [{ type:Schema.Types.ObjectId, ref:"Product" }],
    createdBy: {
        type: Schema.Types.ObjectId,
        ref: "User"
    }
}, { timestamps: true });

// Pre-save normalization
couponSchema.pre("save", function(next) {
    if (this.code) {
        this.code = this.code.trim().toUpperCase();
    }
    // For percentage discounts, clamp discountValue <= 100
    if (this.discountType === "PERCENTAGE" && this.discountValue > 100) {
        return next(new Error("Percentage discount cannot exceed 100%"));
    }
    next();
});

// Database indexes
couponSchema.index({seller:1,createdAt:-1});
couponSchema.index({eligibleProducts:1});
couponSchema.index({ active: 1, expiresAt: 1 });

module.exports = model("Coupon", couponSchema);
