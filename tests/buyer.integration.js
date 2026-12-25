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
        await t.test("address validation, edits and deletion affect only the owner and leave order snapshots intact",async()=>{
            const {Buyer} = require("../models/User");
            const base = "/api/addresses";
            const id = buyer.addresses[0].id;
            const route = base+"/"+id;
            const form = Object.fromEntries(Object.entries({...db.address,mobile_number:"9876543210"})
                .map(([name,value])=>["address["+name+"]",value]));
            assert.equal((await outsider(base)).status,302);
            assert.equal((await shopper(route+"/edit")).status,200);
            const bad = await shopper(base,{...form,"address[zip_code]":"1e5","address[city]":" ","address[country]":"Other","address[mobile_number]":"123"});
            assert.equal(bad.status,422);
            for(const text of ["six-digit PIN","ten-digit mobile","within India","Enter the city","14 Garden Street"]) assert.ok(bad.html.includes(text),text);
            const foreign = new Product.base.Types.ObjectId();
            await shopper(base+"/"+foreign+"?_method=PUT",form);
            await shopper(base+"/"+foreign+"?_method=DELETE",{});
            assert.equal((await Buyer.findById(buyer.id)).addresses.length,1);
            await shopper(route+"?_method=PUT",{...form,"address[address]":"8 West Lane"});
            assert.equal((await Buyer.findById(buyer.id)).addresses.id(id).address,"8 West Lane");
            assert.equal((await require("../models/Order").findById(db.order.id)).shippingAddress.address,db.address.address);
            await shopper(base,form);
            const next = (await Buyer.findById(buyer.id)).addresses;
            assert.equal(next.length,2);
            await shopper(base+"/"+next[1].id+"?_method=DELETE",{});
            assert.equal((await Buyer.findById(buyer.id)).addresses.length,1);
        });
        await t.test("one-time delivery, bad inputs, payment declines, all demo methods and idempotent retries",async()=>{
            const Order = require("../models/Order");
            assert.equal(JSON.parse((await shopper("/api/payment/delivery/110001")).html).days,3);
            assert.equal((await shopper("/api/payment/delivery/bad")).status,400);
            const processPath="/api/payment/process";
            for (const payment of [{paymentMethod:"Card",demoCard:"approved"},{paymentMethod:"UPI",upiId:"shopper@demo"},{paymentMethod:"EMI",emiDuration:"6"},{paymentMethod:"COD"}]) {
                await shopper("/api/payment/buy/"+item.id,{quantity:"1"});
                const page = await shopper("/api/payment");
                const orderToken = page.html.match(/name="orderToken" value="([^"]+)"/)[1];
                const body = {orderToken, ...payment, addressId:buyer.addresses[0].id, totalAmount:"0.01",discount:"99999"};
                if (payment.paymentMethod==="Card") {
                    await shopper(processPath,{...body,addressId:new Product.base.Types.ObjectId()});
                    await shopper(processPath,{...body,addressId:"",shippingName:"  ",shippingAddress:"a",shippingCity:"b",shippingZip:"123456",shippingState:"c"});
                    assert.equal((await shopper(processPath,{...body,demoCard:"declined"})).status,402);
                    assert.equal((await shopper(processPath,{...body,paymentMethod:"UPI",upiId:"fail@demo"})).status,402);
                    assert.equal((await shopper(processPath,{...body,paymentMethod:"EMI",emiDuration:"6bad"})).status,400);
                    assert.equal(await Order.countDocuments({checkoutToken:orderToken}),0);
                }
                const result = await shopper(processPath,body);
                assert.match(result.location,/confirmation/);
                const placed = await Order.findOne({checkoutToken:orderToken});
                assert.equal(placed.totalAmount,item.price);
                assert.equal(placed.shippingAddress.address,"8 West Lane");
                assert.equal(placed.paymentStatus,payment.paymentMethod==="COD"?"Pending":"Paid");
                assert.equal((await shopper(processPath,body)).location,result.location);
                assert.equal(await Order.countDocuments({checkoutToken:orderToken}),1);
            }
        });
    } finally { await db.stop(); }
});
