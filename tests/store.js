// Start the real application against a disposable loopback replica set only.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const { Buyer, Seller, Admin } = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");
const Cart = require("../models/Cart");
const Wishlist = require("../models/Wishlist");
const Notification = require("../models/Notification");
const Coupon = require("../models/Coupon");

async function store(t, {password=randomUUID(),preview=false}={}) {
    const { url } = await require("./replica")(t);
    assert.match(url, /^mongodb:\/\/127\.0\.0\.1:\d+\/shopkart_test\?replicaSet=shoptest$/);
    await mongoose.disconnect();
    t.mock.method(require("dotenv"), "config", () => ({}));
    Object.assign(process.env, {
        NODE_ENV: "test", MONGODB_ATLAS_URI: url, SESSION_SECRET: randomUUID(),
        GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", GOOGLE_REDIRECT_URI: "",
        DELIVERY_DAYS: "110001:3", REQUIRE_SELLER_APPROVAL: "false", SUPPORT_EMAIL:"", SUPPORT_PHONE:""
    });
    const media = {uploads:[],removed:[]};
    const uploader = require("cloudinary").v2.uploader;
    t.mock.method(uploader,"upload_stream",(options,callback)=>{
        const name = "ShopKart/"+randomUUID();
        return new (require("node:stream").Writable)({
            write(chunk,encoding,next){next();},
            final(next){
                if (media.reject) callback(new Error("Mock upload unavailable"));
                else {
                    media.uploads.push(name);
                    callback(null,{public_id:name,secure_url:preview ? "/placeholder.svg" : "https://example.test/"+name+".jpg"});
                }
                next();
            }
        });
    });
    t.mock.method(uploader,"destroy",async name=>{media.removed.push(name);return {result:"ok"};});
    const { server, stop } = await require("../server").start(0, "127.0.0.1");
    const origin = "http://127.0.0.1:" + server.address().port;
    if (preview) t.after(stop);
    const profile = (username, name) => ({ username, name, email: username + "@example.test", password });
    const address = { name:"Mira Kapoor", address:"14 Garden Street", city:"New Delhi", state:"Delhi", zip_code:110001 };
    const [buyer, seller, admin, other] = await Promise.all([
        Buyer.create({ ...profile("mira",address.name), addresses:[address] }),
        Seller.create(profile("studio","North Studio")), Admin.create(profile("manager","Store Manager")),
        Seller.create(profile("atelier","River Atelier"))
    ]);
    const item = await Product.create({
        owner:seller._id, title:"Forest canvas weekender", description:"Roomy cotton canvas bag with an adjustable strap and a zip pocket.",
        category:"Travel", price:2190, stock:8, sold:1, sku:"BAG-01", variantGroup:"Weekender", variantLabel:"Forest"
    });
    const order = await Order.create({
        buyer:buyer._id, items:[{ product:item._id, seller:seller._id, title:item.title, price:2190, quantity:1 }],
        shippingAddress:address, orderStatus:"Delivered", paymentStatus:"Paid", totalAmount:2190
    });
    buyer.orders.push(order._id);
    await buyer.save();
    async function client(user) {
        let cookie = "", csrf;
        async function request(path, data, headers = {}) {
            assert.ok(path.startsWith("/api/"));
            if (data instanceof FormData) data.set("_csrf",csrf);
            const response = await fetch(origin + path, {
                redirect:"manual", headers:{cookie,...headers},
                method:data ? "POST" : "GET",
                body:data instanceof FormData ? data : data ? new URLSearchParams({_csrf:csrf, ...data}) : undefined
            });
            cookie = response.headers.get("set-cookie")?.split(";")[0] || cookie;
            const html = await response.text();
            csrf = html.match(/name="csrf-token" content="([^"]+)"/)?.[1] || csrf;
            return { status:response.status, location:response.headers.get("location"), html };
        }
        if (user) {
            await request("/api/auth/login");
            const login = await request("/api/auth/login", {"user[username]":user.username, "user[password]":password});
            assert.equal(login.location, require("../utility/roleHome")(user.role));
            await request(login.location);
        }
        return request;
    }
    return { origin, stop, media, buyer, seller, other, admin, item, order, address, password, client };
}

// Synthetic artwork keeps browser fixtures independent of Cloudinary and third-party assets.
function sampleImage(index) {
    const [bg, fill] = [["#f6eadc","#216b55"],["#e5edfa","#44547d"],["#f9e1d3","#cd5b39"],["#e6efde","#35463a"]][index%4];
    const shapes = [
        '<path d="M78 99Q78 37 120 37T162 99" fill="none" stroke="#163a30" stroke-width="11"/><rect x="32" y="83" width="176" height="110" rx="23"/><path d="M74 83V192M166 83V192" stroke="#c7d6a1" stroke-width="12"/><rect x="100" y="121" width="40" height="22" fill="#fbeccd" rx="4"/>',
        '<path d="M49 145V110a71 71 0 0 1 142 0v35" fill="none" stroke="currentColor" stroke-width="15"/><g transform="rotate(-12 58 145)"><rect x="32" y="102" width="51" height="86" rx="24"/></g><g transform="rotate(12 180 145)"><rect x="157" y="102" width="51" height="86" rx="24"/></g>',
        '<path d="M90 34Q120 60 150 34L187 47L221 98L181 123L168 102V200H72V102L59 123L19 98L53 47Z"/><path d="M93 35Q120 83 147 35" fill="none" stroke="#fff8" stroke-width="6"/><path d="M127 92h30v25l-15 8-15-8Z" fill="#0002"/>',
        '<rect x="77" y="58" width="86" height="145" rx="22"/><rect x="88" y="24" width="64" height="38" rx="9" fill="#222"/><path d="M77 107H163V161H77Z" fill="#f3e5c0"/><circle cx="120" cy="134" r="15"/>'
    ];
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 225" color="'+fill+'" fill="'+fill+'"><rect width="240" height="225" fill="'+bg+'"/><ellipse cx="120" cy="203" rx="84" ry="8" fill="#0001"/>'+shapes[index%4]+'</svg>';
    return { filename:"fixture-"+index, url:"data:image/svg+xml;base64,"+Buffer.from(svg).toString("base64") };
}

async function populate(store) {
    const { buyer, seller, item, address } = store;
    const names = ["Forest canvas weekender","Studio over-ear headphones","Everyday cotton tee","Insulated steel bottle",
        "Sand canvas weekender","Wireless listening set","Vintage crew neck","Travel flask"];
    const categories = ["Travel","Audio","Clothing","Home & living"];
    item.image = [sampleImage(0),sampleImage(3)];
    item.movements=Array.from({length:12},(_,i)=>({
        at:new Date(Date.now()-(12-i)*86400000),reason:i===11?"Purchase":"Seller edit",change:i%2?-1:1
    }));
    await item.save();
    const products = [item];
    for (let i=1; i<names.length; i++) products.push(await Product.create({
        title:names[i], category:categories[i%4], owner:seller._id, price:499+i*210, stock:i===6?0:i+1,
        description:"A thoughtfully designed everyday essential.", sku:"SHOP-0"+i,
        ...(i===4 ? { variantGroup:"Weekender", variantLabel:"Sand" } : {}),
        image:[sampleImage(i)], discountPercentage:i%2 ? 15 : 0
    }));
    const cart = await Cart.create({user:buyer._id,items:[{product:item._id,quantity:1},{product:products[1]._id,quantity:1}]});
    const wishlist = await Wishlist.create({user:buyer._id,items:[item._id,products[2]._id]});
    buyer.cart = cart._id;
    buyer.wishlist = wishlist._id;
    const pending = await Order.create({
        buyer:buyer._id, items:[{product:products[1]._id, seller:seller._id, price:602.65, title:products[1].title, quantity:1}],
        totalAmount:602.65, shippingAddress:address
    });
    buyer.orders.push(pending._id);
    await buyer.save();
    const coupon = await Coupon.create({code:"WEEKEND",discountValue:10,expiresAt:new Date(Date.now()+86400000)});
    await Notification.create({recipient:buyer._id, type:"ORDER_PLACED", title:"Order placed",
        message:"Your order for Studio over-ear headphones has been placed.", link:"/api/user/orders",relatedOrder:pending._id});
    return {products, coupon, pending};
}
module.exports = { store, populate };
