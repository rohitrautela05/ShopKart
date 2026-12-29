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

test("discount allocations use paise across ties and preserve historic prices",()=>{
    const {allocate,orderShares}=require("../utility/discountAllocation");
    assert.deepEqual(allocate(2,[1,1,1,0]),[1,1,0,0]);
    assert.deepEqual(allocate(101,[500,300,200]),[51,30,20]);
    assert.throws(()=>allocate(101,[100]));
    assert.deepEqual(orderShares({coupon:{discount:3},items:[{price:12,quantity:2},{price:6,quantity:1}]}),[2.4,0.6]);
    assert.deepEqual(orderShares({coupon:{discount:3},items:[{couponDiscount:0},{couponDiscount:3}]}),[0,3]);
    for (let n=1;n<=50;n++){
        const weights=Array.from({length:n},(_,i)=>i*199+1);
        const total=Math.floor(weights.reduce((sum,p)=>sum+p,0)*0.535);
        const result=allocate(total,weights);
        assert.equal(result.reduce((sum,p)=>sum+p,0),total);
        assert.ok(result.every((p,i)=>Number.isInteger(p) && p>=0 && p<=weights[i]));
    }
});

test("coupon value, expiry, minimum and per-buyer limits use qualifying items only",async()=>{
    const a=new mongoose.Types.ObjectId(), b=new mongoose.Types.ObjectId();
    const item=(owner,category="Books",sale=false)=>({product:{_id:new mongoose.Types.ObjectId(),owner,category,price:100,
        discountPercentage:sale?10:0,discountPrice:sale?90:null}});
    const items=[item(a),item(a,"Books",true),item(b),item(a,"Home")];
    const template={code:"BOOK20",seller:a,eligibleCategories:["Books"],active:true,expiresAt:new Date(Date.now()+60000),
        discountType:"PERCENTAGE",discountValue:20,allowSaleItems:false,perUserLimit:1,usedBy:[],usedCount:0};
    const quote=overrides=>calculateOrderPricing({items,couponCode:"book20",couponDoc:{...template,...overrides},userId:b});
    const result=await quote({maximumDiscount:6.55});
    assert.equal(result.coupon.eligibleSubtotal,100);
    assert.equal(result.finalTotal,383.45);
    assert.deepEqual(result.items.map(i=>i.couponDiscount),[6.55,0,0,0]);
    assert.equal((await quote({allowSaleItems:true})).couponDiscount,38);
    assert.equal((await quote({discountType:"FIXED",discountValue:500})).couponDiscount,100);
    assert.match((await quote({minimumOrderValue:100.01})).couponError,/eligible items/);
    assert.match((await quote({eligibleProducts:[items[2].product._id]})).couponError,/No eligible items/);
    assert.match((await quote({expiresAt:new Date()})).couponError,/expired/);
    assert.match((await quote({startsAt:new Date(Date.now()+30000)})).couponError,/not started/);
    assert.match((await quote({usageLimit:1,usedCount:1})).couponError,/usage limit/);
    assert.match((await quote({usedBy:[{user:b}]})).couponError,/per-buyer/);
    assert.match((await quote({active:false})).couponError,/inactive/);
});

test("store dates use IST boundaries and guard custom periods",()=>{
    const {getDateRangeBoundaries:dates}=require("../utility/sellerAnalytics");
    const today=dates("today",null,null,new Date("2026-12-31T18:30:00.000Z"));
    assert.equal(today.from,"2027-01-01");
    assert.equal(today.startDate.toISOString(),"2026-12-31T18:30:00.000Z");
    assert.equal(today.endDate.toISOString(),"2027-01-01T18:29:59.999Z");
    assert.equal(dates("last_month",null,null,today.startDate).from,"2026-12-01");
    assert.equal(dates("custom","2028-02-28","2028-03-01").daysInPeriod,3);
    assert.equal(dates("custom","2027-02-29","2027-03-01").preset,"30days");
    assert.equal(dates("custom","2024-01-01","2026-01-01").daysInPeriod,365);
});

test("historic seller shares use snapshot ownership and keep missing metrics unknown",()=>{
    const {sellerLines}=require("../services/salesLedger");
    const legacy={items:[{product:"a",price:1,quantity:2},{product:"b",seller:"previous",price:4,quantity:1}],coupon:{discount:1}};
    const owned=new Set(["a","b"]);
    const [row,...extra]=sellerLines(legacy,"current",owned);
    assert.equal(extra.length,0);
    assert.equal(row.value,167);
    assert.equal(row.list,null);
    assert.equal(row.cost,null);
    assert.equal(sellerLines(legacy,"previous",new Set())[0].value,333);
    legacy.coupon.couponId="scoped";
    assert.equal(sellerLines(legacy,"current",owned)[0].value,null);
    legacy.items[0].couponDiscount=1;
    legacy.items[1].couponDiscount=0;
    assert.equal(sellerLines(legacy,"current",owned)[0].value,100);
});

test("sign-in accepts the configured callback location and local buyer return pages",()=>{
    const {validRedirect}=require("../controllers/google");
    const {returnPage}=require("../utility/finishLogin");
    const suffix="/api/auth/google/callback";
    assert.ok(validRedirect("https://shop.example.test"+suffix,true));
    assert.ok(validRedirect("http://localhost:8080"+suffix,false));
    assert.ok(validRedirect("http://127.0.0.1"+suffix,false));
    for(const input of ["http://shop.example.test"+suffix,"https://u@example.test"+suffix,
        "https://shop.example.test"+suffix+"?next=any","https://shop.example.test/other",
        "http://localhost:8080"+suffix,"invalid",""]) assert.equal(validRedirect(input,true),false);
    for(const value of ["//remote.test","/\\remote.test","https://remote.test/","/api/admin/dashboard",
        "/api/products/../../auth/login","/api/cart%2foops","/api/cart\r\n","/api/auth/google/callback"]) {
        assert.equal(returnPage(value),null);
    }
    assert.equal(returnPage("/api/user/orders?page=2&_csrf=hidden&state=removed"),"/api/user/orders?page=2");
});

test("CSRF comparisons reject malformed and multibyte inputs",()=>{
    const {matches}=require("../utility/csrf");
    const token="a".repeat(64);
    assert.equal(matches(token,token),true);
    for(const value of [null,[token],"a","z".repeat(64),"₹".repeat(64),"b".repeat(64),token+"!"]) {
        assert.equal(matches(value,token),false);
    }
});
