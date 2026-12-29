const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {store}=require("./store");
const Notification=require("../models/Notification");
const Product=require("../models/Product");
const {User}=require("../models/User");
const {startAttempt,placeOrder}=require("../services/checkout");
const {calculateOrderPricing}=require("../utility/pricing");
const {saveToWishlist}=require("../services/basket");
const {setArchived}=require("../services/listings");
const lifecycle=require("../utility/orderLifecycle");

test("recipient activity, preferences and transactional alerts",async t=>{
    const db=await store(t);
    try {
        const {buyer,seller,other,admin,address,item,order,client}=db;
        const shopper=await client(buyer),merchant=await client(seller),manager=await client(admin);
        const base="/api/notifications";
        const api={accept:"application/json"};
        const external={referer:"https://example.test/outside"};
        const prefs=(user,preference,enabled)=>user(base+"/preferences",{preference,enabled},api);
        const count=(recipient,type)=>Notification.countDocuments({recipient:recipient.id,type,relatedProduct:item.id});
        async function buy(quantity) {
            const token=randomUUID(),product=await Product.findById(item.id);
            const pricing=await calculateOrderPricing({items:[{product,quantity}],userId:buyer.id});
            await startAttempt(token,buyer.id,true,pricing);
            return placeOrder({token,pricing,isBuyNow:true,buyerId:buyer.id,
                details:{shippingAddress:address,paymentMethod:"Card",paymentStatus:"Paid"}});
        }

        await t.test("ownership, safe links, read status, CSRF and counts",async()=>{
            const common={title:"Delivery news",message:"Buyer only",type:"ORDER_SHIPPED",recipient:buyer.id};
            const [note,unsafe,rival]=await Notification.create([
                {...common,relatedOrder:order.id,link:"//example.test/other"},
                {...common,type:"ADMIN_ALERT",link:"https://example.test/other",title:"Local update"},
                {...common,recipient:seller.id,title:"Merchant only",message:"Private"}
            ]);
            assert.equal((await (await client())(base)).location,"/api/auth/login");
            const view=await shopper(base);
            assert.equal(view.status,200);
            assert.ok(view.html.includes("Delivery news") && view.html.includes("2 unread"));
            assert.doesNotMatch(view.html,/Merchant only|example.test\/other/);
            assert.equal(JSON.parse((await shopper(base+"/unread-count")).html).count,2);
            const read=id=>base+"/"+id+"/read";
            assert.equal((await shopper(read("bad"),{},api)).status,400);
            assert.equal((await shopper(read(rival.id),{action:"open"},api)).status,404);
            assert.equal((await shopper(read(note.id),{_csrf:"invalid"},api)).status,403);
            assert.equal((await shopper(read(note.id),{action:"open",target:"//example.test"},external)).location,
                "/api/payment/confirmation/"+order.id);
            assert.equal(JSON.parse((await shopper(read(note.id),{},api)).html).count,1);
            assert.equal((await shopper(read(unsafe.id),{action:"open"},external)).location,base);
            assert.equal((await shopper(base+"/read-all",{},external)).location,base);
            assert.equal((await Notification.findById(rival.id)).isRead,false);
            assert.match((await shopper(base+"?filter=unread")).html,/No unread notifications/);
        });

        await t.test("page bounds and topic filters cannot include other recipients",async()=>{
            await Notification.insertMany(Array.from({length:17},(_,i)=>({
                recipient:buyer.id,type:"RETURN_REQUESTED",title:"Return update "+i,message:"Reviewing the request"
            })));
            const last=await shopper(base+"?filter=unread&topic=returns&page=9999999999999999999999999");
            assert.match(last.html,/Page 2 of 2/);
            assert.equal((last.html.match(/<h2>Return update/g)||[]).length,2);
            assert.doesNotMatch((await shopper(base+"?topic=orders")).html,/Return update/);
            const response=await shopper(base+"/read-all",{},api);
            assert.equal(JSON.parse(response.html).modified,17);
            assert.equal(JSON.parse((await merchant(base+"/unread-count")).html).unreadCount,1);
        });

        await t.test("checkout crosses both stock thresholds and restoration sends one wishlist alert",async()=>{
            await saveToWishlist(buyer.id,item.id);
            await buy(3);
            const last=await buy(5);
            assert.equal(await count(seller,"LOW_STOCK"),1);
            assert.equal(await count(seller,"OUT_OF_STOCK"),1);
            assert.equal(await count(other,"OUT_OF_STOCK"),0);
            const note=await Notification.findOne({relatedOrder:last.id,recipient:seller.id,type:"NEW_SELLER_ORDER"});
            assert.equal((await merchant(base+"/"+note.id+"/read",{action:"open"})).location,"/api/seller/orders?q="+last.id);
            await lifecycle.performOrderCancellation(last);
            await lifecycle.performOrderCancellation(last);
            assert.equal(await count(buyer,"BACK_IN_STOCK"),1);
            const restock=await Notification.findOne({recipient:buyer.id,type:"BACK_IN_STOCK"});
            assert.equal((await shopper(base+"/"+restock.id+"/read",{action:"open"})).location,"/api/products/"+item.id);
            assert.equal(await Notification.countDocuments({relatedOrder:last.id,type:"REFUND_PROCESSED",recipient:buyer.id}),1);
        });

        await t.test("preferences only change allowed optional alerts for the current account",async()=>{
            assert.equal((await prefs(merchant,"wishlist",false)).status,400);
            assert.equal((await prefs(shopper,"inventory",false)).status,400);
            assert.equal((await prefs(manager,"inventory",false)).status,403);
            assert.equal((await prefs(shopper,"wishlist","off")).status,400);
            assert.equal((await prefs(shopper,"wishlist",false)).status,200);
            assert.equal((await prefs(merchant,"inventory",false)).status,200);
            assert.equal((await User.findById(buyer.id)).preferences.wishlist,false);
            assert.equal((await User.findById(other.id)).preferences.inventory,true);
            const placed=await buy(5);
            assert.equal(await count(seller,"OUT_OF_STOCK"),1);
            await lifecycle.updateShipment(placed,{stage:"Delivered",sellerId:seller.id});
            await assert.rejects(lifecycle.updateShipment(placed,{stage:"Delivered",sellerId:seller.id}),/already recorded/);
            await lifecycle.requestReturn(placed,"Test request");
            await lifecycle.performReturnApproval(placed,{adminId:admin.id});
            assert.equal(await count(buyer,"BACK_IN_STOCK"),1);
            for (const who of [buyer,seller,admin]) {
                assert.equal(await Notification.countDocuments({relatedOrder:placed.id,recipient:who._id,type:"RETURN_REQUESTED"}),1);
            }
            assert.equal(await Notification.countDocuments({relatedOrder:placed.id,recipient:buyer.id,type:"ORDER_DELIVERED"}),1);
            assert.equal(await Notification.countDocuments({relatedOrder:placed.id,recipient:other.id}),0);
        });

        await t.test("archived stock stays quiet until an authorized restore",async()=>{
            await prefs(shopper,"wishlist",true);
            const placed=await buy(5);
            await setArchived(item.id,seller,true);
            await lifecycle.performOrderCancellation(placed);
            assert.equal(await count(buyer,"BACK_IN_STOCK"),1);
            await setArchived(item.id,seller,false);
            await setArchived(item.id,seller,false);
            assert.equal(await count(buyer,"BACK_IN_STOCK"),2);
        });
    } finally {await db.stop();}
});
