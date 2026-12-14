const mongoose = require("mongoose");
const { Schema, model } = mongoose;

const cartItemSchema = new Schema({
    product: {
        type: Schema.Types.ObjectId,
        ref: "Product",
        required: true
    },
    quantity: {
        type: Number,
        validate: Number.isSafeInteger,
        default: 1,
        min: 1
    }
}, { _id: true });

function migrateLegacyCartItems(rawItems) {
    if (!Array.isArray(rawItems)) return [];
    const itemMap = new Map();
    const ids = new Map();

    for (const item of rawItems) {
        if (!item) continue;
        let prodId;
        let qty = 1;

        if (typeof item === 'object' && item !== null && item.product) {
            prodId = String(item.product._id || item.product);
            qty = Math.max(1, parseInt(item.quantity, 10) || 1);
        } else {
            // Legacy raw ObjectId or subdoc where product was missing
            prodId = String(item._id || item);
            qty = (item && item.quantity) ? Math.max(1, parseInt(item.quantity, 10) || 1) : 1;
        }

        if (mongoose.Types.ObjectId.isValid(prodId)) {
            if (itemMap.has(prodId)) {
                itemMap.set(prodId, itemMap.get(prodId) + qty);
            } else {
                itemMap.set(prodId, qty);
                ids.set(prodId, item.product && item._id ? item._id : new mongoose.Types.ObjectId(prodId));
            }
        }
    }

    return Array.from(itemMap.entries()).map(([productId, quantity]) => ({
        _id: ids.get(productId),
        product: new mongoose.Types.ObjectId(productId),
        quantity
    }));
}

const cartSchema = new Schema({
    items: [cartItemSchema],
    user: {
        type: Schema.Types.ObjectId,
        ref: "Buyer"
    }
}, { optimisticConcurrency: true });

// Hook to seamlessly transform legacy cart documents upon retrieval from MongoDB
cartSchema.pre("init", function(rawDoc) {
    if (rawDoc && Array.isArray(rawDoc.items)) {
        rawDoc.items = migrateLegacyCartItems(rawDoc.items);
    }
});

// Index user for fast buyer cart lookup
cartSchema.index({ user: 1 });

const Cart = model("Cart", cartSchema);
Cart.migrateLegacyCartItems = migrateLegacyCartItems;

module.exports = Cart;
module.exports.migrateLegacyCartItems = migrateLegacyCartItems;