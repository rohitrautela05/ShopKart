const {test} = require("node:test");
const assert = require("node:assert/strict");
const {store} = require("./store");
const Product = require("../models/Product");
const Review = require("../models/Reviews");

test("buyer journeys",async t=>{
    const db = await store(t);
    const {item,buyer,password,other,seller,admin,client} = db;
    const path = "/api/products/"+item.id;
    try {
        const shopper = await client(buyer), outsider = await client(other);
        await t.test("guest can return to a product with comparison and recent history after login",async()=>{
            const guest = await client();
            assert.ok((await guest(path)).html.includes("/api/auth/login?product="+item.id));
            await guest("/api/products/compare/"+item.id,{});
            await guest("/api/auth/login?product="+item.id);
            const result = await guest("/api/auth/login",{"user[username]":buyer.username,"user[password]":password});
            assert.equal(result.location,path);
            assert.ok((await guest("/api/products/compare")).html.includes(item.title));
            assert.ok((await guest("/api/products/recent")).html.includes(item.title));
        });
        await t.test("review writes are delivered-only, single, validated and scoped to the actual listing",async()=>{
            const form = {"review[rating]":"4","review[comment]":"Great bag."};
            const route = path+"/review";
            const different = await Product.create({title:"Unrelated",price:10,owner:other._id});
            await shopper("/api/products/"+different.id+"/review",form);
            await outsider(route,form);
            await shopper(route,{...form,"review[comment]":"x".repeat(1501)});
            await shopper(route,{...form,"review[rating]":"2.5"});
            assert.equal(await Review.countDocuments(),0);
            const second = await client(buyer);
            await Promise.all([shopper(route,form),second(route,form)]);
            assert.equal(await Review.countDocuments(),1);
            const product = await Product.findById(item.id);
            assert.equal(product.reviewCount,1);
            assert.equal(product.averageRating,4);
            const page = await shopper(path);
            assert.ok(page.html.includes("Great bag.") && !page.html.includes("Post review"));
            const suffix = "/review/"+product.reviews[0]+"?_method=DELETE";
            await outsider("/api/products/"+different.id+suffix,{});
            await outsider(path+suffix,{});
            assert.equal(await Review.countDocuments(),1);
            assert.equal((await Product.findById(different.id)).reviewCount,0);
            await shopper(path+suffix,{});
            assert.equal((await Product.findById(item.id)).averageRating,0);
            assert.equal(await Review.countDocuments(),0);
            await shopper(route,form);
            const manager = await client(admin);
            await manager("/api/admin/reviews/"+(await Review.findOne()).id+"?_method=DELETE",{});
            assert.equal((await Product.findById(item.id)).reviewCount,0);
            assert.equal(await Review.countDocuments(),0);
        });
    } finally { await db.stop(); }
});
