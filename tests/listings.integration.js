const { test } = require("node:test");
const assert = require("node:assert/strict");
const { store } = require("./store");
const Product = require("../models/Product");
const Order = require("../models/Order");

test("deleting a listing with order history returns to management with recovery guidance", async t => {
    const { stop, seller, admin, buyer, other, item, order, client, address } = await store(t);
    try {
        // A reference alone must block deletion even when no stock or sales remain.
        await Product.updateOne({_id:item._id}, {$set:{sold:0, stock:0}});
        await assert.rejects(require("../services/listings").removeListing(item._id,seller), /order history/);
        for (const user of [seller, admin]) await t.test(user.role, async () => {
            const request = await client(user);
            const route = user.role === "admin" ? "/api/admin/products" : "/api/products";
            const result = await request(route + "/" + item._id + "?_method=DELETE", {});
            assert.ok(await Product.exists({_id:item._id}));
            assert.ok(await Order.exists({_id:order._id, "items.product":item._id}));
            assert.equal(result.status, 302, result.html.match(/This item has order history[^<]+/)?.[0]?.trim());
            assert.equal(result.location, "/api/" + user.role + "/products");
            assert.match((await request(result.location)).html, /order history[^<]*archiv/i);
        });
        await Product.updateOne({_id:item._id}, {$set:{sold:1, stock:8}});
        const merchant = await client(seller), manager = await client(admin);
        const shopper = await client(buyer), outsider = await client(other);
        const sellerPath = "/api/seller/products/" + item.id;
        const adminPath = "/api/admin/products/" + item.id;
        const publicPath = "/api/products/" + item.id;
        const { addItem, saveToWishlist } = require("../services/basket");
        const { calculateOrderPricing } = require("../utility/pricing");
        const { placeOrder, startAttempt } = require("../services/checkout");
        const pricing = await calculateOrderPricing({items:[{product:item}]});
        const checkout = {buyerId:buyer.id, token:"archive", pricing, isBuyNow:true, details:{shippingAddress:address}};
        await startAttempt(checkout.token,buyer.id,true,pricing);
        await t.test("listing API returns actionable conflicts and hides other sellers' resources",async()=>{
            const api={accept:"application/json"};
            for(const [request,base,home] of [[merchant,publicPath,sellerPath],[manager,adminPath,adminPath]]) {
                const response=await request(base+"?_method=DELETE",{},api);
                assert.equal(response.status,409);
                const result=JSON.parse(response.html);
                assert.equal(result.success,false);
                assert.equal(result.href,home.slice(0,home.lastIndexOf("/")));
                assert.match(result.message,/order history.*archive/i);
            }
            assert.equal((await manager("/api/admin/products/bad-id/archive",{},api)).status,400);
            assert.equal((await manager("/api/admin/products/"+new Product.base.Types.ObjectId()+"/restore",{},api)).status,404);
            assert.equal((await outsider(sellerPath+"/archive",{},api)).status,404);
            assert.equal((await shopper(adminPath+"/archive",{},api)).status,403);
            assert.ok(await Product.exists({_id:item.id,archivedAt:null}));
            assert.ok(await Order.exists({_id:order.id,"items.product":item.id}));
        });
        await t.test("one seller cannot archive, restore or access another seller's edit form",async () => {
            assert.equal((await outsider(sellerPath+"/edit")).status,302);
            await outsider(sellerPath+"/archive",{});
            await shopper(sellerPath+"/archive",{});
            assert.equal((await Product.findById(item.id)).archivedAt,null);
        });
        await t.test("archiving hides public and cached discovery and preserves inventory, order and invoice",async () => {
            // Legacy listings without an archive field are active.
            await Product.updateOne({_id:item.id},{$unset:{archivedAt:1}});
            assert.match((await shopper(publicPath)).html,/Forest canvas/);
            assert.match((await shopper("/api/products")).html,/Travel/);
            await shopper("/api/products/compare/"+item.id,{});
            assert.equal(await addItem(buyer.id,item.id,1),null);
            assert.ok(await saveToWishlist(buyer.id,item.id));
            const page = await shopper("/api/payment");
            const orderToken = page.html.match(/name="orderToken" value="([^"]+)"/)[1];
            assert.equal((await merchant(sellerPath+"/archive",{})).status,302);
            await merchant(sellerPath+"/archive",{});
            const preserved = await Product.findById(item.id);
            assert.ok(preserved.archivedAt);
            assert.equal(preserved.stock,8);
            assert.equal(preserved.sold,1);
            assert.equal(await require("../models/Activity").countDocuments({summary:/^Archived/}),1);
            assert.equal((await shopper(publicPath)).location,"/api/products");
            for(const path of ["products","products?q=canvas","products/recent","products/compare","products/suggestions?q=Forest","products/categories"]) {
                const page = await shopper("/api/"+path);
                assert.equal(page.status,200,path);
                assert.doesNotMatch(page.html,/Forest canvas|Travel/,path);
            }
            const archived = await merchant("/api/seller/products?status=archived");
            assert.match(archived.html,/Forest canvas/);
            assert.match(archived.html,/Restore/);
            assert.doesNotMatch(archived.html,/Delete permanently/);
            assert.match((await shopper("/api/cart")).html,/No longer available/);
            assert.match((await shopper("/api/wishlist")).html,/No longer available/);
            assert.equal((await shopper("/api/payment")).location,"/api/cart");
            assert.equal((await shopper("/api/payment/buy/"+item.id,{quantity:"1"})).location,"/api/products");
            assert.equal((await shopper("/api/payment/process",{orderToken,paymentMethod:"COD",addressId:buyer.addresses[0].id})).location,"/api/cart");
            assert.ok(await addItem(buyer.id,item.id,1));
            assert.equal(await saveToWishlist(buyer.id,item.id),false);
            await assert.rejects(placeOrder(checkout),/no longer available/);
            assert.equal(await Order.countDocuments(),1);
            assert.match((await shopper("/api/user/orders")).html,/Forest canvas/);
            assert.match((await shopper("/api/payment/confirmation/"+order.id)).html,/Forest canvas/);
            assert.match((await shopper("/api/user/orders/"+order.id+"/invoice.pdf")).html,/^%PDF/);
        });
        await t.test("only the owner or admin restores, and sellers cannot reverse an admin hold", async () => {
            await outsider(sellerPath+"/restore",{});
            assert.ok((await Product.findById(item.id)).archivedAt);
            await merchant(sellerPath+"/restore",{});
            assert.match((await shopper("/api/products")).html,/Forest canvas/);
            await manager(adminPath+"/archive",{});
            assert.match((await manager("/api/admin/products?status=archived")).html,/Forest canvas/);
            await merchant(sellerPath+"/restore",{});
            assert.ok((await Product.findById(item.id)).archivedAt);
            const restored=await manager(adminPath+"/restore",{},{accept:"application/json"});
            assert.equal(restored.status,200);
            assert.equal(JSON.parse(restored.html).success,true);
            assert.equal((await shopper(publicPath)).status,200);
        });
        await t.test("inventory movements and legacy carts block permanent deletion",async()=>{
            const {removeListing}=require("../services/listings");
            const record = await Product.create({owner:seller.id,title:"History",price:10,stock:0,movements:[{reason:"Edit",change:-1,at:new Date()}]});
            await assert.rejects(removeListing(record.id,seller),/Other records/);
            const legacy = await Product.create({owner:seller.id,title:"Legacy cart",price:10,stock:2});
            await require("../models/Cart").collection.insertOne({items:[legacy._id]});
            await assert.rejects(removeListing(legacy.id,seller),/Other records/);
            const archived = await Product.create({owner:seller.id,title:"Earlier changes",price:10,stock:0,archivedAt:new Date()});
            await require("../models/StockMovement").create({product:archived.id,reason:"Archived adjustment",change:1});
            await assert.rejects(removeListing(archived.id,seller),/Other records/);
            const rows = [legacy,record,archived].map(row=>({_id:row._id}));
            await require("../services/listings").markUnused(rows);
            assert.deepEqual(rows.map(row=>row.unused),[false,false,false]);
        });
        await t.test("concurrent archive and checkout serialize without orphan orders",async()=>{
            const outcomes = await Promise.allSettled([
                require("../services/listings").setArchived(item.id,seller,true),placeOrder(checkout)
            ]);
            assert.equal(outcomes[0].status,"fulfilled");
            const final = await Product.findById(item.id);
            assert.ok(final.archivedAt);
            const committed = outcomes[1].status==="fulfilled";
            if (!committed) assert.match(outcomes[1].reason.message,/no longer available/);
            assert.equal(final.stock,committed?7:8);
            assert.equal(await Order.countDocuments({"items.product":item.id}),committed?2:1);
            await assert.rejects(require("../services/listings").removeListing(item.id,admin),/order history/);
        });
    } finally { await stop(); }
});
