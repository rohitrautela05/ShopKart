const mongoose = require("mongoose");
const { Schema, model } = mongoose;

const productSchema = new Schema({
    // Queries for null include existing listings where the field is absent.
    archivedAt: { type:Date, default:null },
    archivedByAdmin: { type:Boolean, default:false },
    referenceVersion: { type:Number, select:false },
    unitCost: { type:Number, min:0, select:false },
    movements: { type:[{ at:Date, reason:String, change:Number }], select:false, default:undefined },
    sku: { type: String, trim:true, maxlength:64, set: v => v?.trim() || undefined },
    variantGroup: { type:String, trim:true, maxlength:80 },
    variantLabel: { type:String, trim:true, maxlength:80 },
    title: {
        type: String,
        required: true,
        trim: true
    },
    description: {
        type: String,
        trim: true
    },
    price: {
        type: Number,
        required: true,
        min: 0
    },
    discountPercentage: {
        type: Number,
        default: 0,
        min: 0,
        max: 100
    },
    discountPrice: {
        type: Number,
        default: null,
        min: 0
    },
    stock: {
        type: Number,
        validate: Number.isSafeInteger,
        required: true,
        min: 0,
        default: 0
    },
    sold: {
        type: Number,
        validate: Number.isSafeInteger,
        default: 0,
        min: 0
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
        trim: true,
        default: "General"
    },
    reviews: [
        { type: Schema.Types.ObjectId, ref: "Review" }
    ],
    averageRating: {
        type: Number,
        default: 0,
        min: 0,
        max: 5
    },
    reviewCount: {
        type: Number,
        default: 0,
        min: 0
    },
    owner: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true
    }
}, { timestamps: true });

// Pre-save hook: Keep discountPrice in sync with price and discountPercentage
productSchema.pre("save", function (next) {
    if (this.price !== undefined && this.discountPercentage !== undefined) {
        if (this.discountPercentage > 0) {
            const calc = this.price - (this.price * (this.discountPercentage / 100));
            this.discountPrice = Math.round(calc * 100) / 100;
        } else {
            this.discountPrice = null;
        }
    }
    next();
});

productSchema.index({owner:1, sku:1}, {unique:true, partialFilterExpression:{sku:{$type:"string"}}});
productSchema.index({owner:1, variantGroup:1});
productSchema.index({owner:1, archivedAt:1, createdAt:-1});
productSchema.index({archivedAt:1, createdAt:-1, _id:1});

// Database Indexes
// 1. Speeds up seller queries: Product.find({ owner: sellerId })
productSchema.index({ owner: 1 });
productSchema.index({ owner: 1, stock: 1 });

// 2. Speeds up category browsing: Product.find({ category })
productSchema.index({ category: 1 });

// 3. Powers text searches on title and category
productSchema.index({ title: "text", category: "text" });

// 4. Discovery & Filtering Performance Indexes
productSchema.index({ category: 1, price: 1 });
productSchema.index({ price: 1 });
productSchema.index({ averageRating: -1 });
productSchema.index({ createdAt: -1 });
productSchema.index({ sold: -1 });

const Product = model("Product", productSchema);

module.exports = Product;