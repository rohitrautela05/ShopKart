const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { advance } = require("../services/fulfillment");
const { canReturnOrder, canCancelOrder } = require("../utility/orderLifecycle");
const { calculateOrderPricing } = require("../utility/pricing");
const Cart = require("../models/Cart");

test("cart line IDs survive reload and legacy normalization", () => {
    const product = new mongoose.Types.ObjectId();
    const line = { product, _id: new mongoose.Types.ObjectId(), quantity: 2 };
    assert.deepEqual(Cart.migrateLegacyCartItems([line]), [line]);
    assert.deepEqual(Cart.migrateLegacyCartItems([product]), Cart.migrateLegacyCartItems([product]));
});

test("free products remain free", async () => {
    const product = { _id: new mongoose.Types.ObjectId(), price: 499, discountPercentage: 100, discountPrice: 0 };
    const result = await calculateOrderPricing({ items: [{ product, quantity: 2 }] });
    assert.equal(result.finalTotal, 0);
    assert.equal(result.productDiscountTotal, 998);
});

test("updating an old delivery does not reopen returns", () => {
    const order = { orderStatus: "Delivered", updatedAt: new Date(), deliveredAt: new Date(Date.now() - 15 * 86400000) };
    assert.equal(canReturnOrder(order).allowed, false);
    delete order.deliveredAt;
    assert.equal(canReturnOrder(order).allowed, true);
});

test("mixed shipments advance independently and block whole-order cancellation", () => {
    const order = { orderStatus: "Placed", items: [{seller:"a"}, {seller:"b"}] };
    assert.ok(advance(order, "Shipped", "a"));
    assert.equal(order.orderStatus, "Placed");
    assert.equal(canCancelOrder(order).allowed, false);
    assert.equal(advance(order, "Packed", "a"), false);
    assert.ok(advance(order, "Delivered", "b"));
    assert.equal(order.orderStatus, "Shipped");
    assert.ok(advance(order, "Delivered", "a"));
    assert.equal(order.orderStatus, "Delivered");
});

test("all EJS templates compile", () => {
    const fs = require("node:fs");
    for (const file of fs.readdirSync("views", {recursive:true}).filter(n => n.endsWith(".ejs"))) {
        require("ejs").compile(fs.readFileSync("views/" + file, "utf8"), { filename: file });
    }
});

test("CSV listings validate quantities and preserve commas in titles", () => {
    const { parseListings } = require("../services/catalog");
    const header="title,description,price,stock,category,sku,variantGroup,variantLabel\n";
    const row=parseListings(header+'"Blue, L",Tee,300,0,Clothing,B1,Tee,Blue')[0];
    assert.equal(row.stock,0);
    assert.equal(row.title,"Blue, L");
    assert.throws(()=>parseListings(header+"Tee,Blue,300,-1,Clothing,B1,Tee,Blue"));
});

test("startup rejects standalone MongoDB and secondaries", () => {
    const {checkTopology} = require("../services/database");
    assert.throws(()=>checkTopology({isWritablePrimary:true}));
    assert.throws(()=>checkTopology({setName:"rs",isWritablePrimary:false}));
    checkTopology({setName:"rs",isWritablePrimary:true});
});

test("comparison keeps the selected pair and rejects a third product", async t => {
    const {addToComparison} = require("../utility/recommendations");
    const ids = Array.from({length:3}, () => String(new mongoose.Types.ObjectId()));
    t.mock.method(require("../models/Product"),"find",filter=>{
        assert.equal(filter.archivedAt,null);
        return {select:()=>({lean:async()=>filter._id.$in.map(_id=>({_id}))})};
    });
    const req = {session:{comparison:ids.slice(0,2)}};
    assert.equal((await addToComparison(req,ids[0])).success,true);
    assert.equal((await addToComparison(req,ids[2])).success,false);
    assert.deepEqual(req.session.comparison,ids.slice(0,2));
});

test("default landing page matches the account role", () => {
    const home = require("../utility/roleHome");
    assert.equal(home("admin"), "/api/admin/dashboard");
    assert.equal(home("seller"), "/api/seller/dashboard");
    assert.equal(home("buyer"), "/api/products");
    assert.equal(home(), "/api/products");
});
