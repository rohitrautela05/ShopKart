const mongoose = require("mongoose");
const { Schema, model } = mongoose;
const bcrypt = require("bcrypt");

const userSchema = new Schema({
    sessionVersion: {type:Number,default:0},
    adminRevision:{type:Number,select:false},
    username: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    password: { type: String, required() { return !this.googleId; } },
    googleId: { type: String, unique: true, sparse: true },
    preferences: {wishlist:{type:Boolean,default:true},inventory:{type:Boolean,default:true}},
    role: { type: String, enum: ['admin', 'seller', 'buyer'], required: true },
    image: {
        filename: String,
        url: String,
    }
}, { discriminatorKey: 'role', timestamps: true })

// Pre-save hook to hash password before saving
userSchema.pre('save', async function (next) {
    if (!this.password || !this.isModified('password')) return next();  // Only hash if password is new or modified
    const salt = await bcrypt.genSalt(12);  // 12 rounds is a solid standard
    this.password = await bcrypt.hash(this.password, salt);
    next();
});

// Instance method to compare passwords during login
userSchema.methods.validatePassword = async function (candidatePassword) {
    return !!this.password && await bcrypt.compare(candidatePassword, this.password);
};

// Index email for fast login and password reset lookups
userSchema.index({ email: 1 }, { unique: true });

const User = mongoose.model("User", userSchema);

const buyerSchema = new Schema({
    orders: [
        {
            type: Schema.Types.ObjectId,
            ref: "Order"
        }
    ],
    cart: {
        type: Schema.Types.ObjectId,
        ref: "Cart"
    },
    wishlist: {
        type: Schema.Types.ObjectId,
        ref: "Wishlist"
    },
    addresses: [
        {
            revision: String,
            name: {
                type: String,
                required: true,
            },
            address: {
                type: String,
                required: true,
            },
            country: {
                type: String,
                enum: ["India"],
                default: "India"
            },
            zip_code:{
                type: Number,
                required: true,
            },
            city:{
                type: String,
                required: true
            },
            state:{
                type:String,
                required: true
            },
            mobile_number: {
                type: Number,
                required: false,
            }
        }
    ]
});

const Buyer = User.discriminator('buyer', buyerSchema);

const sellerSchema = new Schema({
    catalogRevision:{type:Number,select:false},
    approvalPending: Boolean,
    products: [
        {
            type: Schema.Types.ObjectId,
            ref: "Product"
        }
    ]
});

const Seller = User.discriminator('seller', sellerSchema);

const adminSchema = new Schema({});
const Admin = User.discriminator('admin', adminSchema);

module.exports = {
    User,
    Buyer,
    Seller,
    Admin
};