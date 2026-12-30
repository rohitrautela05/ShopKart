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
            await shopper("/api/payment/buy/"+item.id,{quantity:"1"});
            const checkout=(await shopper("/api/payment")).html;
            const token=checkout.match(/name="orderToken" value="([^"]+)"/)[1];
            await shopper(route+"?_method=PUT",{...form,revision:"","address[address]":"8 West Lane"});
            // A stale edit, delete or checkout from a different tab cannot silently change the delivery destination.
            await shopper(route+"?_method=PUT",{...form,revision:"","address[address]":"Unconfirmed edit"});
            await shopper(route+"?_method=DELETE",{revision:""});
            const stale=await shopper("/api/payment/process",{orderToken:token,addressId:id,paymentMethod:"COD"});
            assert.equal(stale.location,"/api/payment");
            assert.match((await shopper(stale.location)).html,/saved address changed/);
            assert.equal(await require("../models/Order").countDocuments({checkoutToken:token}),0);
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
        await t.test("unpaid cancellation never fabricates a refund, and paid restoration occurs only once",async()=>{
            const Order = require("../models/Order");
            const api = {accept:"application/json"};
            for (const paymentMethod of ["Cash on Delivery","Card"]) {
                const placed = await Order.findOne({paymentMethod,orderStatus:"Placed"});
                const cancel = "/api/user/orders/"+placed.id+"/cancel";
                const initial = (await Product.findById(item.id)).stock;
                const response = await shopper(cancel,{reason:"Testing"},api);
                assert.equal(response.status,200);
                assert.ok(!response.html.includes("unitCost"));
                assert.equal((await shopper(cancel,{},api)).status,409);
                const final = await Order.findById(placed.id);
                assert.equal(final.paymentStatus,paymentMethod==="Card"?"Refunded":"Not collected");
                assert.equal(!!final.refundTransactionId,paymentMethod==="Card");
                assert.equal((await Product.findById(item.id)).stock,initial+1);
                const receipt = await shopper("/api/payment/confirmation/"+placed.id);
                assert.ok(receipt.html.includes(final.paymentStatus));
                if (paymentMethod==="Card") assert.ok(receipt.html.includes(final.refundTransactionId));
                else assert.ok(!receipt.html.includes("Refunded"));
            }
        });
        await t.test("private order lookup, legacy owner, shipment visibility and atomic returns",async()=>{
            const Order = require("../models/Order");
            const Notification = require("../models/Notification");
            const {Buyer} = require("../models/User");
            const stranger = await Buyer.create({username:"another",name:"Shopper",email:"another@example.test",password});
            const foreign = await client(stranger), merchant=await client(seller), manager=await client(admin);
            const api = {accept:"application/json"};
            const second = await Product.create({title:"Unlisted other seller",price:9467,owner:other.id,stock:1,sold:1});
            await Product.updateOne({_id:item.id},{$inc:{sold:1}});
            const mixed = await Order.create({buyer:buyer.id,totalAmount:11657,shippingAddress:db.address,items:[
                {product:item.id,price:2190,title:item.title,quantity:1,unitCost:319.21},
                {seller:other.id,product:second.id,price:9467,title:second.title,quantity:1}
            ]});
            const track = "/api/payment/confirmation/"+mixed.id;
            const own = "/api/user/orders/"+mixed.id;
            const update = "/api/seller/orders/"+mixed.id+"/status?_method=PUT";
            const manage = "/api/admin/orders/"+mixed.id;
            for(const url of [track,own+"/invoice.pdf"]) assert.equal((await foreign(url,undefined,api)).status,404);
            for(const route of ["/cancel","/return"]) assert.equal((await foreign(own+route,{},api)).status,404);
            const detail = (await shopper(track)).html;
            assert.ok(detail.includes("Shipment 2 of 2") && !detail.includes("319.21"));
            const view = (await merchant("/api/seller/orders?q="+mixed.id)).html;
            assert.ok(view.includes(item.title) && !view.includes(second.title) && !view.includes("9,467") && !view.includes("11,657"));
            const alt = (await outsider("/api/seller/orders?q="+mixed.id)).html;
            assert.ok(!alt.includes(item.title) && alt.includes(second.title));
            assert.equal((await outsider(update.replace(mixed.id,db.order.id),{orderStatus:"Delivered"},api)).status,404);
            assert.equal((await merchant(update,{orderStatus:"Cancelled"},api)).status,409);
            assert.equal((await merchant(update,{paymentStatus:"Paid"},api)).status,403);
            assert.equal((await manager(manage+"/status?_method=PUT",{paymentStatus:"Refunded"},api)).status,409);
            assert.equal((await merchant(update,{orderStatus:"Shipped"},api)).status,200);
            const partial = await Order.findById(mixed.id);
            assert.equal(partial.orderStatus,"Placed");
            assert.equal(partial.items[0].fulfillment,"Shipped");
            assert.equal(partial.items[1].fulfillment,"Placed");
            assert.equal((await shopper(own+"/cancel",{},api)).status,409);
            assert.equal((await merchant(update,{orderStatus:"Packed"},api)).status,409);
            await merchant(update,{orderStatus:"Shipped"},api);
            assert.equal(await Notification.countDocuments({relatedOrder:mixed.id,type:"ORDER_SHIPPED"}),1);
            await outsider(update,{orderStatus:"Delivered"},api);
            assert.equal((await Order.findById(mixed.id)).paymentStatus,"Pending");
            assert.equal((await merchant(update,{orderStatus:"Delivered",version:0},api)).status,409);
            await merchant(update,{orderStatus:"Delivered"},api);
            assert.equal((await Order.findById(mixed.id)).paymentStatus,"Paid");
            assert.equal((await shopper(own+"/return",{reason:"  "},api)).status,400);
            assert.equal((await shopper(own+"/return",{reason:"Incorrect size"},api)).status,200);
            assert.equal((await manager(manage+"/return-review",{action:"approve"},api)).status,200);
            assert.equal((await manager(manage+"/return-review",{action:"approve"},api)).status,409);
            const approved = await Order.findById(mixed.id);
            assert.ok(approved.refundTransactionId && approved.isInventoryRestored);
            assert.equal((await Product.findById(second.id)).stock,2);
            assert.ok((await shopper("/api/user/orders?status=Returns&q="+mixed.id.slice(-8))).html.includes("Return Approved"));
        });
    } finally { await db.stop(); }
});
