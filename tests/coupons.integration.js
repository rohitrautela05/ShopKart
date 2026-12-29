const {test} = require("node:test");
const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const {store} = require("./store");
const {Buyer} = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");
const Coupon = require("../models/Coupon");
const {startAttempt,placeOrder} = require("../services/checkout");
const {calculateOrderPricing} = require("../utility/pricing");
const lifecycle = require("../utility/orderLifecycle");

test("coupon scope, redemption and history",async t=>{
    const db = await store(t);
    const {buyer,seller,admin,other,item,address,client} = db;
    try {
        const second = await Buyer.create({name:"Another customer",username:"second",email:"second@example.test",password:randomUUID()});
        const alt = await Product.create({owner:other._id,title:"Weekend hat",category:"Travel",price:139,stock:7});
        const merchant=await client(seller),manager=await client(admin),outsider=await client(other),shopper=await client(buyer);
        const base="/api/seller/coupons",adminBase="/api/admin/coupons";
        const offer = {code:"WALKS",discountType:"FIXED",discountValue:"150",perUserLimit:"1",active:"true",
            eligibleProducts:item.id,eligibleCategories:"Travel",scopeForm:"1",allowSaleItems:"false",
            expiresAt:require("../services/adminView").localTime(Date.now()+86400000)};
        async function attempt(user,code,products=[item]){
            const token=randomUUID();
            const pricing=await calculateOrderPricing({items:products.map(product=>({product})),couponCode:code,userId:user.id});
            assert.equal(pricing.couponError,null);
            await startAttempt(token,user.id,true,pricing);
            return {token,buyerId:user.id,isBuyNow:true,pricing,details:{shippingAddress:address,paymentMethod:"Card",paymentStatus:"Paid"}};
        }
        let coupon;
        await t.test("only approved sellers can target their own catalog, with active admin controls",async()=>{
            assert.equal((await shopper(base,offer)).status,302);
            assert.ok(!(await merchant(base+"/products?q=hat")).html.includes(alt.title));
            assert.equal((await merchant(base,{...offer,eligibleProducts:alt.id})).status,422);
            assert.equal((await merchant(base,{...offer,seller:other.id})).status,422);
            assert.equal((await merchant(base,{...offer,eligibleCategories:"Other sellers"})).status,422);
            assert.equal((await manager(adminBase,{...offer,expiresAt:"2030-02-30T09:00"})).status,422);
            assert.equal((await manager(adminBase,{...offer,discountValue:"10.777"})).status,422);
            assert.equal(await Coupon.countDocuments(),0);
            assert.equal((await merchant(base,offer)).location,base);
            coupon=await Coupon.findOne({code:"WALKS"});
            assert.equal(coupon.seller.toString(),seller.id);
            const url = base+"/"+coupon.id;
            assert.equal((await outsider(url+"/edit")).location,base);
            await outsider(url+"?_method=PUT",{...offer,discountValue:"1"});
            await outsider(url+"?_method=DELETE",{});
            assert.equal((await Coupon.findById(coupon.id)).discountValue,150);
            const toggle="/"+coupon.id+"/toggle?_method=PATCH";
            await manager(adminBase+toggle,{});
            await merchant(base+toggle,{});
            assert.equal((await Coupon.findById(coupon.id)).active,false);
            await manager(adminBase+toggle,{});
            assert.equal((await Coupon.findById(coupon.id)).active,true);
            const original=await Coupon.findById(coupon.id);
            await merchant(url+"?_method=PUT",{...offer,discountValue:"200",revision:original.updatedAt.toISOString()});
            await merchant(url+"?_method=PUT",{...offer,discountValue:"1",revision:original.updatedAt.toISOString()});
            await manager(adminBase+"/"+coupon.id+"?_method=DELETE",{revision:original.updatedAt.toISOString()});
            assert.equal((await Coupon.findById(coupon.id)).discountValue,200);
        });

        await t.test("mixed seller discount applies only once and the return keeps it consumed",async()=>{
            const args=await attempt(buyer,"walks",[item,alt]);
            assert.equal(args.pricing.finalTotal,2129);
            const order=await placeOrder(args);
            assert.deepEqual(order.items.map(i=>i.couponDiscount),[200,0]);
            assert.equal(order.coupon.eligibleSubtotal,2190);
            assert.equal(String(order.coupon.couponId),coupon.id);
            await assert.rejects(placeOrder(args),/expired/);
            await lifecycle.updateShipment(order,{stage:"Delivered",adminId:admin.id});
            const analytics=require("../utility/sellerAnalytics");
            const range=analytics.getDateRangeBoundaries("today");
            const a=await analytics.report(seller.id,range);
            const b=await analytics.report(other.id,range);
            assert.equal(a.kpis.deliveredSales,2190+1990);
            assert.equal(a.kpis.couponDiscounts,200);
            assert.equal(a.kpis.grossProfit,null);
            assert.equal(a.salesTrend[0].revenue,4180);
            assert.equal(a.topProducts[0].revenue,4180);
            assert.equal(b.kpis.couponDiscounts,0);
            assert.equal(b.kpis.deliveredSales,139);
            assert.equal(b.topProducts.length,1);
            assert.equal(b.topProducts[0].title,alt.title);
            const perf=await analytics.getSellerProductPerformance(seller.id,range,{search:"BAG-01"});
            assert.equal(perf.products[0].revenue,4180);
            assert.equal(perf.products[0].unitsSold,2);
            const csv=(await merchant("/api/seller/reports?format=csv&range=today")).html;
            assert.match(csv,/deliveredSales,4180/);
            assert.match(csv,/grossProfit,Unavailable/);
            const stats=await require("../services/adminSales").sellerUnits([seller._id,other._id]);
            assert.equal(stats.find(r=>r._id.toString()===seller.id).units,2);
            assert.equal(stats.find(r=>r._id.toString()===other.id).units,1);
            assert.match((await manager("/api/admin/sellers/"+seller.id)).html,/₹4,180/);
            assert.match((await merchant("/api/seller/orders?q="+order.id)).html,/₹1,990/);
            assert.doesNotMatch((await outsider("/api/seller/orders?q="+order.id)).html,/₹1,990|weekender|₹200/);
            await lifecycle.requestReturn(order,"Changed mind");
            await lifecycle.performReturnApproval(order,{adminId:admin.id});
            assert.equal(order.paymentStatus,"Refunded");
            const returned=await analytics.report(seller.id,range);
            assert.equal(returned.kpis.deliveredSales,2190);
            assert.equal(returned.kpis.refundedAmount,1990);
            assert.equal(returned.kpis.unitsSold,1);
            assert.equal(returned.kpis.returnRate,50);
            assert.equal(returned.topProducts[0].revenue,2190);
            assert.equal((await analytics.report(other.id,range)).kpis.refundedAmount,139);
            assert.equal((await Coupon.findById(coupon.id)).usedCount,1);
            const check=require("../services/checkout").redemptionFilter;
            assert.equal(await Coupon.exists(check(coupon._id,buyer._id,db.order._id)),null);
            assert.ok(await Coupon.exists(check(coupon._id,second._id,db.order._id)));
            const after=await calculateOrderPricing({items:[{product:item}],couponCode:"WALKS",userId:buyer.id});
            assert.match(after.couponError,/per-buyer/);
            assert.equal(await Order.countDocuments({"coupon.code":"WALKS"}),1);
        });

        await t.test("last redemption across buyers and per-user limits across tabs are atomic",async()=>{
            for (const [code,limit,user] of [["FINAL",1,second],["ONCE",10,buyer]]) {
                const {eligibleProducts,eligibleCategories,...form}=offer;
                assert.equal((await manager(adminBase,{...form,code,usageLimit:limit})).location,adminBase);
                const first=await attempt(buyer,code), next=await attempt(user,code,[alt]);
                const results=await Promise.allSettled([placeOrder(first),placeOrder(next)]);
                assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
                assert.match(results.find(r=>r.status==="rejected").reason.message,/Pricing changed|exhausted/);
                const order=results.find(r=>r.status==="fulfilled").value;
                const record=await Coupon.findOne({code});
                assert.equal(record.usedCount,1);
                assert.equal(record.usedBy.length,1);
                assert.equal(await Order.countDocuments({"coupon.code":code}),1);
                await lifecycle.performOrderCancellation(order);
                await lifecycle.performOrderCancellation(order);
                assert.equal((await Coupon.findById(record.id)).usedCount,0);
                const update=adminBase+"/"+record.id;
                await manager(update+"?_method=DELETE",{});
                await manager(update+"?_method=PUT",{...form,code:code+"X"});
                assert.equal((await Coupon.findById(record.id)).code,code);
            }
        });

        await t.test("checkout rejects scope changes and stacked or forged offers",async()=>{
            await shopper("/api/payment/buy/"+item.id,{quantity:1});
            const endpoint="/api/payment/coupon/apply",headers={accept:"application/json"};
            const invalid=await shopper(endpoint,{couponCode:"MISSING",total:"1"},headers);
            assert.equal(invalid.status,400);
            assert.equal((await shopper(endpoint,{couponCode:"ONCE",code:"FINAL"},headers)).status,400);
            assert.equal((await shopper(endpoint,{couponCode:"ONCE"},headers)).status,200);
            assert.equal((await shopper(endpoint,{couponCode:"FINAL"},headers)).status,400);
            const args=await attempt(buyer,"FINAL");
            const count=await Order.countDocuments();
            await Coupon.updateOne({code:"FINAL"},{$set:{eligibleProducts:[alt.id]}});
            await assert.rejects(placeOrder(args),/Pricing changed/);
            assert.equal(await Order.countDocuments(),count);
            assert.equal((await Coupon.findOne({code:"FINAL"})).usedCount,0);
        });
        await t.test("category renames preserve scope and merges cannot silently expand it",async()=>{
            const rename="/api/admin/categories/rename";
            await manager(rename,{from:"Travel",to:"Luggage"});
            assert.equal((await Product.findById(item.id)).category,"Luggage");
            assert.deepEqual(Array.from((await Coupon.findById(coupon.id)).eligibleCategories),["Luggage"]);
            await Product.create({title:"Book",price:5,owner:seller.id,category:"Books"});
            await manager(rename,{from:"Books",to:"Luggage"});
            assert.equal(await Product.countDocuments({category:"Books"}),1);
            assert.ok((await manager("/api/admin/products")).html.includes("coupon eligibility"));
        });
    } finally { await db.stop(); }
});
