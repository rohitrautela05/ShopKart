const {test}=require("node:test");
const assert=require("node:assert/strict");
const {store}=require("./store");
const {User}=require("../models/User");
const Notification=require("../models/Notification");

test("HTTP errors, forms, authentication and privileges",async t=>{
    const db=await store(t);
    try {
        const {item,admin,buyer,seller,other,origin,client}=db;
        const guest=await client(),shopper=await client(buyer),merchant=await client(seller),outsider=await client(other);
        const api={accept:"application/json"};
        const account="/api/user/profile";
        const login="/api/auth/login";
        await t.test("sessions, form tokens and private responses",async()=>{
            const initial=await fetch(origin+login,{redirect:"manual"});
            assert.match(initial.headers.get("set-cookie"),/shopkart\.sid=.*HttpOnly.*SameSite=Lax/);
            assert.match(initial.headers.get("cache-control"),/no-store/);
            assert.equal(initial.headers.get("x-powered-by"),null);
            assert.equal(initial.headers.get("x-content-type-options"),"nosniff");
            assert.equal(initial.headers.get("x-frame-options"),"SAMEORIGIN");
            const html=await initial.text();
            const formToken=html.match(/name="csrf-token" content="([^"]+)"/)[1];
            assert.equal((await guest(account,undefined,api)).status,401);
            const secret=await shopper(account+"?_method=PUT",{_csrf:formToken,"user[name]":"Invalid"});
            assert.equal(secret.status,403);
            assert.match(secret.html,/This form has expired/);
            assert.match(secret.html,/Back to profile/);
            assert.equal((await shopper("/api/auth/logout",{_csrf:"₹".repeat(64)},api)).status,403);
            assert.equal((await shopper("/api/auth/logout")).status,404);
            assert.equal((await shopper(account)).status,200);
            const exposed=await fetch(origin+"/api/auth/login?_csrf="+formToken,{
                method:"POST",headers:{cookie:initial.headers.get("set-cookie").split(";")[0],...api},body:new URLSearchParams()
            });
            assert.equal(exposed.status,403);
            const payload=await exposed.json();
            assert.equal(payload.success,false);
            assert.ok(!payload.message.includes(formToken));
        });

        await t.test("photo forms use body tokens and reject mismatched sessions before upload",async()=>{
            for(const path of ["/api/seller/products/add","/api/seller/products/"+item.id+"/edit"]) {
                const edit=await merchant(path);
                assert.match(edit.html,/multipart\/form-data/);
                assert.doesNotMatch(edit.html,/[?&]_csrf=/);
            }
            const invalid=new FormData();
            invalid.set("_csrf","b".repeat(64));
            invalid.set("user[name]","Unverified");
            invalid.set("user[email]","invalid@example.test");
            invalid.append("user[image]",new Blob([Buffer.from("ffd8ffdb00","hex")],{type:"image/jpeg"}),"avatar.jpg");
            const denied=await fetch(origin+account+"?_method=PUT",{method:"POST",redirect:"manual",body:invalid});
            assert.equal(denied.status,403);
            assert.equal(db.media.uploads.length,0);
            const form=new FormData();
            form.set("user[name]","Updated buyer");
            form.set("user[email]",buyer.email);
            form.set("user[image]",invalid.get("user[image]"));
            assert.equal((await shopper(account+"?_method=PUT",form)).location,account);
            const updated=await User.findById(buyer.id);
            assert.equal(updated.name,"Updated buyer");
            assert.equal(updated.image.filename,db.media.uploads[0]);
        });

        await t.test("every admin section rejects buyers, sellers and non-admin writes",async()=>{
            const sections=["dashboard","users","sellers","products","coupons","orders","reviews","sales-report"];
            for (const actor of [shopper,merchant]) {
                for (const url of sections) {
                    const result=await actor("/api/admin/"+url,undefined,api);
                    assert.equal(result.status,403,url);
                    assert.equal(JSON.parse(result.html).success,false);
                }
                for (const url of ["users/"+admin.id+"?_method=DELETE","products/"+item.id+"/archive",
                    "coupons","categories/rename","orders/"+db.order.id+"/status?_method=PUT","sellers/"+seller.id+"/approve"]) {
                    assert.equal((await actor("/api/admin/"+url,{},api)).status,403,url);
                }
            }
            assert.equal((await shopper("/api/seller/orders",undefined,api)).status,403);
            assert.equal((await merchant("/api/cart",undefined,api)).status,403);
            assert.equal((await outsider("/api/seller/products/"+item.id+"/edit",undefined,api)).status,404);
            assert.equal((await merchant("/api/seller/products/bad-id/edit",undefined,api)).status,400);
            assert.equal((await User.findById(admin.id)).role,"admin");
        });

        await t.test("404, parser failures and write conflicts offer local recovery without private details",async sub=>{
            const missing=await shopper("/api/unknown-page");
            assert.equal(missing.status,404);
            assert.match(missing.html,/Page not found/);
            assert.match(missing.html,/Browse products/);
            const bad=await fetch(origin+login,{method:"POST",headers:{...api,"content-type":"application/json"},body:"invalid private text"});
            assert.equal(bad.status,400);
            assert.doesNotMatch(await bad.text(),/private text/);
            const badPath=await shopper("/api/products/%E0%A4");
            assert.equal(badPath.status,400);
            const note=await Notification.create({recipient:buyer.id,type:"ADMIN_ALERT",title:"Notice",message:"Test notice"});
            const read="/api/notifications/"+note.id+"/read";
            const error=new Error("fake-private-database-message");
            sub.mock.method(Notification,"findOneAndUpdate",()=>{throw error;});
            error.name="VersionError";
            const conflict=await shopper(read,{});
            assert.equal(conflict.status,409);
            assert.match(conflict.html,/This record changed/);
            assert.match(conflict.html,/Back to notifications/);
            assert.doesNotMatch(conflict.html,/fake-private/);
            const json=await shopper(read,{},api);
            assert.equal(json.status,409);
            assert.equal(JSON.parse(json.html).success,false);
            error.name="Unknown";
            const fault=await shopper(read,{});
            assert.equal(fault.status,500);
            assert.doesNotMatch(fault.html,/fake-private/);
            assert.match(fault.html,/Request reference/);
        });

        await t.test("cart never redirects to a supplied external location and oversized passwords are refused",async()=>{
            assert.equal((await shopper("/api/cart/"+item.id,{quantity:1},{referer:"https://outside.example.test"})).location,"/api/cart");
            assert.equal((await shopper("/api/cart/invalid/save",{})).location,"/api/cart");
            const veryLong="₹".repeat(25);
            const result=await shopper(account,{"user[oldPassword]":db.password,"user[newPassword]":veryLong,"user[newPasswordAgain]":veryLong});
            assert.equal(result.location,account+"/change-password");
            assert.ok(await (await User.findById(buyer.id)).validatePassword(db.password));
            await guest(login);
            const register=await guest("/api/auth/register",{"user[name]":"New","user[username]":"newuser",
                "user[email]":"newuser@example.com","user[password]":veryLong,"user[role]":"buyer"});
            assert.equal(register.location,"/api/auth/register");
            assert.equal(await User.exists({username:"newuser"}),null);
        });

        await t.test("invalid requests are throttled and cannot choose where to redirect",async()=>{
            require("../utility/rateLimiter").authLimiter.reset();
            const attempt=()=>guest(login,{}, {...api,referer:"https://outside.example.test"});
            for (let n=0;n<10;n++) assert.equal((await attempt()).status,302);
            const limited=await attempt();
            assert.equal(limited.status,429);
            assert.equal(limited.location,null);
            assert.ok(JSON.parse(limited.html).retryAfter>0);
            const form=await guest(login,{});
            assert.equal(form.status,429);
            assert.match(form.html,/Back to sign in/);
        });
    } finally {await db.stop();}
});
