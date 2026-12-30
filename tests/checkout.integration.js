const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const replica = require("./replica");
const { startAttempt, placeOrder, Attempt } = require("../services/checkout");
const { calculateOrderPricing } = require("../utility/pricing");
const { performOrderCancellation, performReturnApproval } = require("../utility/orderLifecycle");
const { Buyer } = require("../models/User");
const Product = require("../models/Product");
const Cart = require("../models/Cart");
const Order = require("../models/Order");
const Coupon = require("../models/Coupon");

test("checkout on an isolated replica set", async t => {
    const {url,restart} = await replica(t);
    t.mock.method(require("dotenv"),"config",()=>({}));
    await Promise.all(Object.values(mongoose.models).map(m => m.init()));
    const owner = new mongoose.Types.ObjectId();
    const StockMovement = require("../models/StockMovement");
    const movements=Array.from({length:50},(_,i)=>({at:new Date(2025,0,1+i),reason:"Legacy "+i,change:i%2?1:-1}));
    const a = await Product.create({owner,movements,title:"A",unitCost:300,price:999,discountPercentage:150/999*100,stock:3});
    assert.equal(a.discountPrice,849);
    const b = await Product.create({owner,movements,title:"B",price:20,stock:0});
    const cart = await Cart.create({ items:[{product:a._id,quantity:2},{product:b._id,quantity:1}] });
    const buyer = await Buyer.create({ username:"buyer",name:"Buyer",email:"test@example.org",password:"fixture",cart:cart._id });
    const buyerId = buyer._id;
    const coupon = await Coupon.create({code:"SAVE",discountValue:10,expiresAt:new Date(Date.now()+600000)});
    const pricing = await calculateOrderPricing({items:[{product:a},{product:b}],couponCode:"SAVE",userId:buyerId});
    const details = { shippingAddress:{name:"Test",address:"Street",city:"City",state:"State",zip_code:123456},paymentStatus:"Paid" };
    const args = { token:"one",buyerId,isBuyNow:false,pricing,details };
    for (const token of ["one","two"]) await startAttempt(token,buyerId,false,pricing);

    await t.test("stock failure rolls back earlier deductions, coupon and token", async () => {
        await assert.rejects(placeOrder(args),/insufficient stock/);
        assert.equal((await Product.findById(a)).stock,3);
        assert.equal(await StockMovement.countDocuments(),0);
        assert.equal((await Coupon.findById(coupon)).usedCount,0);
        assert.equal(await Attempt.countDocuments(),2);
        assert.equal(await Order.countDocuments(),0);
    });
    await Product.updateOne({_id:b._id},{stock:1});
    await t.test("expired coupon or changed quote requires confirmation", async () => {
        await Coupon.updateOne({_id:coupon._id},{expiresAt:new Date(0)});
        await assert.rejects(placeOrder(args),/Pricing changed/);
        await Coupon.updateOne({_id:coupon._id},{expiresAt:coupon.expiresAt});
        await assert.rejects(placeOrder({...args,pricing:{...pricing,finalTotal:0}}),/Checkout changed/);
    });
    await t.test("late order validation failure restores the cart", async () => {
        await assert.rejects(placeOrder({...args,details:{}}),mongoose.Error.ValidationError);
        assert.equal((await Cart.findById(cart)).items.length,2);
        assert.equal((await Product.findById(b)).stock,1);
    });
    await t.test("a failed inbox write rolls back order, inventory, coupon and cart", async () => {
        const events = require("../services/orderEvents");
        const original = events.recordPlacement;
        events.recordPlacement = async (...params) => {
            await original(...params);
            throw new Error("simulated interruption before commit");
        };
        try {
            await assert.rejects(placeOrder(args), /simulated interruption/);
        } finally { events.recordPlacement = original; }
        assert.equal(await Order.countDocuments(),0);
        assert.equal(await require("../models/Notification").countDocuments(),0);
        assert.equal((await Product.findById(b)).stock,1);
        assert.equal((await Coupon.findById(coupon)).usedCount,0);
        assert.equal((await Cart.findById(cart)).items.length,2);
        assert.equal((await Buyer.findById(buyerId)).orders.length,0);
    });
    await t.test("two attempts compete for one unit and preserve additional quantity", async () => {
        const results = await Promise.allSettled([placeOrder(args),placeOrder({...args,token:"two"})]);
        assert.equal(results.filter(r=>r.status==="fulfilled").length,1, String(results[0].reason));
        const order = await Order.findOne();
        assert.equal(await StockMovement.countDocuments(),2);
        assert.equal((await StockMovement.findOne({product:a._id})).reason,"Legacy 0");
        assert.equal(order.items[0].unitCost,300);
        assert.equal((await Cart.findById(cart)).items[0].quantity,1);
        assert.equal((await Product.findById(b)).stock,0);
        assert.equal(String((await Coupon.findById(coupon)).usedBy[0].order),String(order._id));
        await assert.rejects(placeOrder({...args,token:results[0].value?"one":"two"}),/expired/);
        const stale = await Order.findById(order);
        await Product.updateOne({_id:b._id},{sold:0});
        await assert.rejects(performOrderCancellation(order),/reconciled/);
        assert.equal(await StockMovement.countDocuments(),2);
        assert.equal((await Product.findById(a)).stock,2);
        assert.equal((await Order.findById(order)).orderStatus,"Placed");
        await Product.updateOne({_id:b._id},{sold:1});
        await performOrderCancellation(order);
        assert.equal(order.orderStatus,"Cancelled");
        await assert.rejects(performOrderCancellation(stale));
        assert.equal((await Product.findById(b)).stock,1);
        assert.equal((await Coupon.findById(coupon)).usedCount,0);
    });
    await t.test("buy now, delivery and approved return preserve cart and restore inventory", async () => {
        const direct = await calculateOrderPricing({items:[{product:b}]});
        await startAttempt("direct",buyerId,true,direct);
        const order = await placeOrder({...args,token:"direct",isBuyNow:true,pricing:direct});
        order.orderStatus="Delivered";
        await order.save();
        assert.ok(order.deliveredAt);
        order.returnStatus="Return Requested";
        await order.save();
        await performReturnApproval(order);
        assert.equal((await Product.findById(b)).stock,1);
        assert.equal((await Cart.findById(cart)).items[0].quantity,1);
    });
    await t.test("purchases, cancellations and returns retain each displaced stock change once",async()=>{
        const {historyPage} = require("../services/stockHistory");
        for (const [product,events] of [[a,["Purchase","Cancellation"]],[b,["Purchase","Cancellation","Purchase","Return"]]]) {
            const loaded=await Product.findById(product.id).select("+movements").lean();
            assert.equal(loaded.movements.length,50);
            assert.deepEqual(loaded.movements.slice(-events.length).map(m=>m.reason),events);
            const last=await historyPage(loaded,9999);
            assert.equal(last.pager.page,6);
            assert.equal(last.total,50+events.length);
            assert.deepEqual(last.rows.map(m=>m.reason),events.map((_,index)=>"Legacy "+index).reverse());
            assert.ok(last.rows.at(-1).originalId.equals(product.movements[0]._id));
        }
    });
    await t.test("storefront routes render and submit a checkout with a PDF invoice", async t => {
        const express = require("express");
        const app = express();
        app.engine("ejs",require("ejs-mate"));
        app.set("view engine","ejs");
        app.use(express.urlencoded({extended:true}));
        const session = { user:{_id:String(buyerId),role:"buyer",username:"buyer",name:"Buyer"} };
        app.use((req,res,next)=>{
            req.session=session;
            req.flash=()=>[];
            Object.assign(res.locals,{csrfToken:"fixture",currUser:session.user,success:[],error:[],cartCount:1});
            next();
        });
        for(const [name,route] of Object.entries({payment:"payment",cart:"cart",user:"userAccount",products:"product",seller:"seller",admin:"admin"})){
            app.use("/api/"+name,require("../routes/"+route));
        }
        app.use("/api/products/:id/review", require("../routes/review"));
        const server = app.listen(0,"127.0.0.1");
        await require("node:events").once(server,"listening");
        const request = async (url,body,expected=200)=>{
            const options=body?{method:"POST",body:new URLSearchParams(body)}:{};
            const response=await fetch("http://127.0.0.1:"+server.address().port+"/api/"+url,{redirect:"manual",...options});
            assert.equal(response.status,expected,url+" "+(response.headers.get("location")||""));
            return response.text();
        };
        try {
            for(const url of ["products/suggestions?q=test","products/categories","products","products/"+a._id,"products/recent","cart","user/orders"]) await request(url);
            await t.test("comparison and product variants stay separate from browsing history", async () => {
                await request("products/compare/"+a._id,{},302);
                await request("products/compare/"+b._id,{},302);
                const comparison = await request("products/compare");
                assert.match(comparison,/2\/2/);
                assert.doesNotMatch(comparison,/Add second product/);
                await request("products/"+b._id);
                await Product.updateOne({_id:a._id},{variantGroup:"sample-group",variantLabel:"Original"});
                const variant = await Product.create({owner,title:"Alternate",price:100,stock:1,variantGroup:"sample-group",variantLabel:"Alternate size"});
                try {
                    assert.match(await request("products/"+a._id),/Alternate size/);
                } finally {
                    await Product.deleteOne({_id:variant._id});
                    await Product.updateOne({_id:a._id},{$unset:{variantGroup:1,variantLabel:1}});
                }
                await request("products/compare/clear",{},302);
            });
            await t.test("catalog filters use sale prices and keep one limit across pages", async () => {
                const extra = await Product.create({owner,title:"Regular",price:900,stock:1});
                const sale = await request("products?minPrice=850&maxPrice=800&sort=price_asc");
                assert.match(sale, /View A"/);
                assert.doesNotMatch(sale, /View Regular"/);
                const sorted = await request("products?sort=price_desc&limit=1&page=99");
                assert.match(sorted,/Page 3 of 3/);
                const prev = sorted.match(/rel="prev" href="([^"]+)"/)[1];
                assert.equal(prev.match(/limit=/g).length,1);
                const first = await request("products?sort=price_desc&limit=1");
                assert.match(first, /View Regular"/);
                assert.match(await request("products?q=missing-product"),/No matching products/);
                await Product.deleteOne({_id:extra._id});
            });
            await t.test("cancelled orders cannot be reviewed before delivery",async () => {
                assert.ok(!(await request("products/"+a._id)).includes('action="/api/products/'+a._id+'/review"'));
                assert.ok((await request("products/"+b._id)).includes('action="/api/products/'+b._id+'/review"'));
                await request("products/"+a._id+"/review",{"review[rating]":"5","review[comment]":"Fixture"},302);
                assert.equal((await Product.findById(a)).reviews.length,0);
            });
            await Buyer.updateOne({_id:buyerId},{$push:{addresses:details.shippingAddress}});
            const page = await request("payment");
            const orderToken = page.match(/name="orderToken" value="([^"]+)"/)[1];
            await request("payment");
            const shipping = {orderToken,shippingName:"Buyer",shippingCity:"City",shippingState:"State",shippingAddress:"Address",shippingZip:"123456"};
            await t.test("incomplete address never falls back to the first saved address",async () => {
                await request("payment/process",{orderToken,shippingName:"Incomplete",paymentMethod:"COD"},302);
                assert.equal(await Order.countDocuments({orderStatus:"Placed"}),0);
                assert.ok(await Attempt.exists({_id:orderToken}));
            });
            await request("payment/process",{...shipping,paymentMethod:"Card"},400);
            assert.equal((await Product.findById(a)).stock,3);
            await request("payment/process",{...shipping,paymentMethod:"COD"},302);
            const placed = await Order.findOne({orderStatus:"Placed"});
            assert.ok(placed);
            await t.test("repeating checkout after a lost response returns the same receipt",async () => {
                const response = await fetch("http://127.0.0.1:"+server.address().port+"/api/payment/process",{
                    method:"POST",redirect:"manual",body:new URLSearchParams({...shipping,paymentMethod:"COD"})
                });
                assert.equal(response.headers.get("location"),"/api/payment/confirmation/"+placed._id);
                assert.equal(await Order.countDocuments({checkoutToken:orderToken}),1);
                assert.equal(await require("../models/Notification").countDocuments({relatedOrder:placed._id,type:"ORDER_PLACED",recipient:buyerId}),1);
            });
            assert.match(await request("user/orders/"+placed._id+"/invoice.pdf"),/^%PDF/);
            await request("cart/"+a._id,{quantity:"1"},302);
            const updatedCart = await Cart.findById(cart);
            const line = updatedCart.items[0]._id;
            await request("cart/"+line+"/quantity",{action:"increase"},302);
            assert.equal((await Cart.findById(cart)).items[0].quantity,2);
            await request("cart/"+line+"/save",{},302);
            assert.equal((await Cart.findById(cart)).items.length,0);
            assert.ok((await Buyer.findById(buyerId)).wishlist);
            const seller = await require("../models/User").Seller.create({_id:owner,username:"seller",name:"Seller",email:"seller@example.org",password:"fixture"});
            session.user={_id:String(seller._id),role:"seller",username:"seller",name:"Seller"};
            assert.doesNotMatch(await request("products/"+a._id),/Add to comparison|>Recently Viewed<|> Add to Cart/);
            for(const url of ["seller/dashboard","seller/products","seller/orders","seller/reports","seller/products/"+a._id+"/edit"]) await request(url);
            assert.match(await request("seller/reports?format=csv"),/pendingSales/);
            const csv="title,description,price,stock,category,sku,variantGroup,variantLabel\nNew item,Description,150,1,New,sku01,Group,Red";
            await request("seller/products/import",{csv},302);
            assert.ok(await Product.findOne({sku:"sku01"}));
            const kpis=await require("../utility/sellerAnalytics").getSellerKPIs(owner,{startDate:new Date(0),endDate:new Date()});
            assert.equal(kpis.pendingSales,849);
            assert.equal(kpis.deliveredSales,0);
            assert.match(await request("seller/products"),/100% returned/);
            await require("../models/User").Seller.updateOne({_id:owner},{approvalPending:true});
            const admin = await require("../models/User").Admin.create({username:"admin",name:"Admin",email:"admin@example.org",password:"fixture"});
            session.user={_id:String(admin._id),role:"admin",name:"Admin"};
            await t.test("admin product pages show management links without shopping prompts", async () => {
                const detail = await request("products/"+a._id);
                assert.ok(detail.includes("/api/admin/products/"+a._id+"/edit"));
                assert.doesNotMatch(detail,/Add to comparison|>Recently Viewed<|> Add to Cart|Be the first/);
            });
            await t.test("render all 15 admin screens", async () => {
                const screens = ["dashboard","activity","sales-report","products","products/"+a._id+"/edit",
                    "orders","orders/"+placed._id,"reviews","coupons","coupons/new","coupons/"+coupon._id+"/edit",
                    "sellers","sellers/"+owner,"users","users/"+buyerId+"/edit"];
                for (const screen of screens) assert.match(await request("admin/"+screen),/id="workspace"/,screen);
            });
            await request("admin/sellers/"+owner+"/approve",{},302);
            await request("admin/categories/rename",{from:"New",to:"Renamed"},302);
            assert.equal((await Product.findOne({sku:"sku01"})).category,"Renamed");
            assert.match(await request("admin/products"),/Approved seller/);
        } finally { server.close(); }
    });
    await t.test("parallel first adds create just one linked cart and retain both increments",async () => {
        const customer = await Buyer.create({username:"parallel",name:"Buyer",email:"parallel@example.org",password:"fixture"});
        const {addItem} = require("../services/basket");
        await Product.updateOne({_id:a._id},{stock:5});
        const results = await Promise.all([addItem(customer._id,a._id,1),addItem(customer._id,a._id,1)]);
        assert.deepEqual(results,[null,null]);
        assert.equal(await Cart.countDocuments({user:customer._id}),1);
        const linked = await Buyer.findById(customer._id).populate("cart");
        assert.equal(linked.cart.items[0].quantity,2);
    });
    await t.test("deleting referenced products rolls back and unused listings can be removed", async () => {
        const {removeListing}=require("../services/listings");
        await assert.rejects(removeListing(a._id,{role:"seller",_id:owner}), /order history/);
        assert.ok(await Product.exists({_id:a._id}));
        const unused=await Product.findOne({sku:"sku01"});
        await Cart.updateOne({_id:cart._id},{$push:{items:{product:unused._id,quantity:1}}});
        const actor = {role:"seller",_id:owner};
        await assert.rejects(removeListing(unused._id,actor), /Other records/);
        assert.ok(await Product.exists({_id:unused._id}));
        await Cart.updateOne({_id:cart._id},{$pull:{items:{product:unused._id}}});
        await removeListing(unused._id,actor);
        assert.equal(await Product.exists({_id:unused._id}),null);
        assert.equal(await Cart.exists({"items.product":unused._id}),null);
    });
    await t.test("shipment, return request and decision stay consistent with inbox entries",async () => {
        const lifecycle = require("../utility/orderLifecycle");
        const placed = await Order.findOne({orderStatus:"Placed"});
        await lifecycle.updateShipment(placed,{sellerId:String(owner),stage:"Delivered"});
        assert.ok(placed.deliveredAt);
        await lifecycle.requestReturn(placed,"Wrong size");
        await lifecycle.performReturnRejection(placed,{adminComment:"Return declined"});
        assert.equal(placed.returnStatus,"Return Rejected");
        const events = await require("../models/Notification").distinct("type",{recipient:buyerId,relatedOrder:placed._id});
        for(const type of ["ORDER_PLACED","ORDER_DELIVERED","RETURN_REQUESTED","RETURN_REJECTED"]) assert.ok(events.includes(type));
    });
    await t.test("committed data survives database restart and production bootstrap serves health probes",async () => {
        const count = await Order.countDocuments();
        await restart();
        process.env.MONGODB_ATLAS_URI = url;
        process.env.NODE_ENV = "production";
        process.env.SESSION_SECRET = require("node:crypto").randomUUID();
        const {server,stop}=await require("../server").start(0,"127.0.0.1");
        try {
            const root="http://127.0.0.1:"+server.address().port;
            assert.equal(await Order.countDocuments(),count);
            const get = path => new Promise((resolve,reject) => {
                require("node:http").get(root+path, response => {
                    response.resume();
                    resolve({status:response.statusCode,headers:new Headers(response.headers)});
                }).on("error",reject);
            });
            const live=await get("/health/live");
            assert.equal(live.status,200);
            assert.ok(live.headers.get("x-request-id"));
            assert.equal((await get("/health/ready")).status,200);
            assert.equal((await get("/api/products")).status,200);
            require("../app").locals.accepting=false;
            assert.equal((await get("/health/ready")).status,503);
            assert.equal((await get("/api/products")).status,503);
        } finally { await stop(); }
        assert.equal(mongoose.connection.readyState,0);
    });
});
