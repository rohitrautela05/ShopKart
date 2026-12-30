const Joi = require("joi");
const {User} = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");
const Review = require("../models/Reviews");
const Coupon = require("../models/Coupon");
const Activity = require("../models/Activity");
const {transact} = require("./database");
const {withImages} = require("../cloudConfig");

class AccountError extends Error {
    constructor(message) { super(message); this.statusCode=409; }
}

const identity = Joi.object({
    name:Joi.string().trim().max(50).required(),
    email:Joi.string().trim().lowercase().max(254).email({tlds:{allow:false}}).required(),
    username:Joi.string().trim().min(3).max(30),
    role:Joi.string().valid("buyer","seller","admin")
}).required();

// Lock the acting administrator too. Concurrent edits by two administrators
// cannot remove or demote both of them after each passed a stale role check.
async function lockAdmin(actor,session) {
    const result = await User.updateOne({_id:actor,role:"admin"},{$inc:{adminRevision:1}},{session,timestamps:false});
    if (!result.matchedCount) throw new AccountError("Sign in as an administrator to continue.");
}

function checkRevision(user,revision) {
    if (revision!=null && revision!==(user.updatedAt?.toISOString() || "")) {
        throw new AccountError("This account changed. Check the latest details and try again.");
    }
}

async function edit(actor,id,input,file,admin=false,revision) {
    if (!admin && String(actor._id)!==String(id)) throw new AccountError("Choose your own profile.");
    const {value,error} = identity.validate(input);
    if (error) throw new AccountError("Check your name and email address"+(admin?", username and account type":"")+".");
    if (!admin && (value.role || value.username)) throw new AccountError("Only your name, contact email and picture can be changed here.");
    return withImages(file?[file]:[],images=>transact(async session=>{
        if (admin) await lockAdmin(actor._id,session);
        const user = await User.findById(id).session(session);
        if (!user) throw new AccountError("Account unavailable.");
        checkRevision(user,revision);
        const fields = {name:value.name,email:value.email,updatedAt:new Date()};
        if (admin && value.username) fields.username=value.username;
        if (images.length) fields.image=images[0];
        const update = {$set:fields};
        const changedRole = value.role && value.role!==user.role;
        if (changedRole) {
            const linked = String(actor._id)===String(id) || user.cart || user.wishlist ||
                user.addresses?.length || user.orders?.length || user.products?.length ||
                await Order.exists({$or:[{buyer:id},{"items.seller":id}]}).session(session) ||
                await Product.exists({owner:id}).session(session) || await Review.exists({user:id}).session(session) ||
                await Coupon.exists({seller:id}).session(session);
            if (linked) throw new AccountError("Your own account and accounts with store records must keep their type.");
            fields.role=value.role;
            update.$inc={sessionVersion:1};
            if (value.role==="seller") fields.approvalPending=true;
            if (user.role==="seller") update.$unset={approvalPending:"",products:"",catalogRevision:""};
            if (user.role==="buyer") update.$unset={addresses:"",orders:"",cart:"",wishlist:""};
        }
        // Cross-discriminator update. Never write request keys, credentials or the Google subject.
        await User.collection.updateOne({_id:user._id,role:user.role},update,{session});
        if (admin) await Activity.create([{actor:actor._id,summary:changedRole?
            "Changed account "+id+" from "+user.role+" to "+value.role:"Updated account "+id}],{session});
        return {result:fields,obsolete:images.length && user.image?.filename?[user.image]:[]};
    }));
}

module.exports = {AccountError,lockAdmin,checkRevision,edit};
