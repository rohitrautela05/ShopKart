const { parse } = require("csv-parse/sync");
const { productSchema } = require("../schema");
const Product = require("../models/Product");
const Wishlist = require("../models/Wishlist");
const notifications = require("../utility/notifications");

function parseListings(csv) {
    const rows = parse(csv, { columns:true, trim:true, skip_empty_lines:true, bom:true });
    if (!rows.length || rows.length > 100) throw new Error("Expected 1 to 100 products.");
    return rows.map((row, i) => {
        const { error, value } = productSchema.validate({product: row});
        if (error) throw new Error("Product " + (i + 1) + " - " + error.message);
        return value.product;
    });
}

async function notifyRestock(product) {
    if (product.archivedAt || product.stock < 1) return;
    const users = await Wishlist.distinct("user", {items:product._id});
    await notifications.createNotifications(users.map(recipient => ({
        recipient, type:"BACK_IN_STOCK", title:"Back in stock",
        message:product.title.slice(0,100) + " is available again.",
        relatedProduct:product._id, link:"/api/products/" + product._id
    })));
}

let revision = 0;
function invalidateCategories() {
    revision++;
    refreshAt = 0;
}
let categories;
let refreshAt = 0;
async function listCategories() {
    if (Date.now() >= refreshAt) {
        const before = revision;
        const names = await Product.distinct("category",{archivedAt:null});
        if (revision !== before) return listCategories();
        categories = names;
        refreshAt = Date.now() + 30000;
    }
    return categories;
}

module.exports = { parseListings, notifyRestock, listCategories, invalidateCategories };
