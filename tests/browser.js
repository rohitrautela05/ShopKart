const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright-core");
const { store, populate } = require("./store");
const scan=require("./accessibility");

const widths = [320, 375, 430, 768, 1024, 1440];
const output = "test-results";
const checks = process.env.SHOPKART_PAGES?.split(",").filter(Boolean);
const capture = new Set(["store","detail","login","cart","checkout","orders","profile","inventory","seller","admin","admin-products","inbox","missing","support","report","performance","shipments","admin-seller","activity","admin-order","receipt","compare","wishlist"]);

test("responsive storefront and account workspaces", {timeout: 600000}, async t => {
    const db = await store(t);
    let browser;
    try {
        const { item, order, seller, buyer, admin, origin } = db;
        const { products, coupon, pending } = await populate(db);
        const pages = {
            guest: {
                store:"products", login:"auth/login", register:"auth/register", categories:"products/categories",
                results:"products?q=canvas", detail:"products/"+item.id, support:"support", missing:"not-found", empty:"products?q=noResultsXYZ"
            },
            buyer: {
                catalog:"products", product:"products/"+item.id, compare:"products/compare", recent:"products/recent",
                cart:"cart", checkout:"payment", receipt:"payment/confirmation/"+order.id, wishlist:"wishlist",
                profile:"user/profile", edit:"user/profile/edit", password:"user/profile/change-password",
                orders:"user/orders", addresses:"addresses", "address-edit":"addresses/"+buyer.addresses[0]._id+"/edit", inbox:"notifications"
            },
            seller: {
                seller:"seller/dashboard", "seller-inbox":"notifications", inventory:"seller/products", create:"seller/products/add",
                update:"seller/products/"+item.id+"/edit", discounts:"seller/discount", shipments:"seller/orders",
                performance:"seller/analytics/products", report:"seller/reports",
                "seller-coupons":"seller/coupons", "seller-offer":"seller/coupons/new"
            },
            admin: {
                admin:"admin/dashboard", "admin-inbox":"notifications", "admin-products":"admin/products", "admin-edit":"admin/products/"+item.id+"/edit",
                "admin-orders":"admin/orders", "admin-order":"admin/orders/"+order.id, "admin-sales":"admin/sales-report",
                users:"admin/users", "admin-user":"admin/users/"+buyer.id+"/edit", sellers:"admin/sellers",
                "admin-seller":"admin/sellers/"+seller.id, coupons:"admin/coupons", coupon:"admin/coupons/"+coupon.id+"/edit",
                "new-coupon":"admin/coupons/new", reviews:"admin/reviews", activity:"admin/activity"
            }
        };
        fs.mkdirSync(output, {recursive:true});
        browser = await chromium.launch({
            channel:process.env.BROWSER_CHANNEL || (process.platform === "win32" ? "msedge" : "chrome"),
            chromiumSandbox:true, headless:true
        });
        const failures = [], issues = [], accessibility=[];
        let count = 0, links = 0, forms = 0, placedId;
        const sessions={},audits={};
        async function stateCheck(page,key,width) {
            const spills=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
            if (spills>1) failures.push(key+" spills "+spills+"px");
            accessibility.push(await scan(page,key,width));
            fs.writeFileSync(output+"/accessibility.json",JSON.stringify(accessibility,null,2));
            await page.screenshot({path:output+"/"+key+"-"+width+".png"});
        }
        for (const [role, routes] of Object.entries(pages)) {
            const selected = Object.entries(routes).filter(([key]) => !checks || checks.includes(key));
            if (!selected.length) continue;
            const context = await browser.newContext({baseURL:origin, reducedMotion:"reduce"});
            context.setDefaultTimeout(8000);
            const page=await context.newPage();
            const audit=require("./renderedRoutes")(page,role,origin,failures);
            sessions[role]=page;
            audits[role]=audit;
            await page.context().route("**/*", route => {
                const url = new URL(route.request().url());
                return url.origin === origin ? route.continue() : route.abort();
            });
            page.on("pageerror", err => failures.push(role+" script: "+err.message.slice(0,160)));
            if (role !== "guest") {
                await page.goto("/api/auth/login");
                await page.fill("#userUsername", db[role].username);
                await page.fill("#userPassword", db.password);
                await page.locator(".credentials button[type=submit]").click();
                await page.waitForURL("**"+require("../utility/roleHome")(role));
            }
            if (role === "buyer") {
                const csrf = await page.locator('meta[name=csrf-token]').getAttribute("content");
                for (const product of products.slice(0,2)) {
                    await page.request.post("/api/products/compare/"+product.id,{form:{_csrf:csrf},maxRedirects:0});
                }
                await page.goto("/api/products/"+products[1].id);
            }
            for (const [key, path] of selected) {
                const response = await page.goto("/api/"+path);
                if (response.status() !== (key==="missing"?404:200) || new URL(page.url()).pathname !== "/api/"+path.split("?")[0]) {
                    failures.push(key+" unexpected response: "+response.status()+" "+new URL(page.url()).pathname);
                    continue;
                }
                assert.match(await page.title(),/\S+.* · ShopKart(?: Admin)?$/,key+" needs a page title");
                if (key==="detail") assert.equal(await page.title(),item.title+" · ShopKart");
                if (key==="login") assert.equal(await page.title(),"Sign in · ShopKart");
                await page.evaluate(() => document.fonts.ready);
                await audit.collect(key);
                if (key==="update" || key==="admin-edit") {
                    assert.equal(await page.locator("#stock-history > div").count(),10);
                    assert.ok((await page.textContent("#stock-history")).includes("Purchase"));
                }
                if (key==="shipments") {
                    assert.ok((await page.textContent(".order-card:last-of-type .mini-list")).includes(item.title));
                }
                if (key==="report") {
                    const csvLink=await page.getAttribute("[href*=format]","href");
                    assert.ok(csvLink.includes("range=30days") && csvLink.includes("format=csv"));
                }
                for (const width of widths) {
                    await page.setViewportSize({ width, height:width < 768 ? 812 : 940 });
                    const result = await page.evaluate(async () => {
                        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
                        const overflow = document.documentElement.scrollWidth - innerWidth;
                        const elements = [...document.querySelectorAll("body *")];
                        const outside = overflow > 1 ? elements.filter(e=>e.getBoundingClientRect().right>innerWidth+1)
                            .slice(0,6).map(e=>e.localName+"."+String(e.className).slice(0,30)) : [];
                        const unlabeled = [...document.querySelectorAll("button,a,input,select,textarea")].filter(e=>
                            e.getClientRects().length && getComputedStyle(e).visibility === "visible" && !e.textContent?.trim() && !e.getAttribute("aria-label") &&
                            !e.labels?.length && !e.title && !e.querySelector("img[alt]") && !e.getAttribute("aria-labelledby")
                        ).map(e=>e.id || e.name || e.localName);
                        const missingTokens = [...document.forms].filter(form=>form.method==="post" &&
                            (!form.elements._csrf || new URL(form.getAttribute("action") || location.href,location.href).searchParams.has("_csrf"))).map(form=>new URL(form.getAttribute("action") || location.href,location.href).pathname);
                        const duplicateIds = [...document.querySelectorAll("[id]")].filter(e=>e.id && e!==document.getElementById(e.id)).map(e=>e.id);
                        return {overflow, outside, unlabeled, duplicateIds, missingTokens};
                    });
                    if (width===320 || width===1440) {
                        accessibility.push(await scan(page,key,width));
                        fs.writeFileSync(output+"/accessibility.json",JSON.stringify(accessibility,null,2));
                    }
                    count++;
                    if (result.overflow>1) failures.push(key+" "+width+"px spills "+result.overflow+"px "+result.outside.join(", "));
                    if (result.unlabeled.length || result.duplicateIds.length || result.missingTokens.length) issues.push({key,width,...result});
                    if ((checks || capture.has(key)) && [320,430,1440].includes(width)) {
                        await page.screenshot({path:output+"/"+key+"-"+width+".png",animations:"disabled"});
                    }
                }
            }
            if (!checks && role === "guest") {
                await page.setViewportSize({width:320,height:700});
                await page.goto("/api/products");
                await page.click("#menu-toggle");
                assert.ok(await page.isVisible("#mobile-menu"));
                await page.keyboard.press("Escape");
                assert.equal(await page.evaluate(()=>document.activeElement.id),"menu-toggle");
                await page.click("#refine-toggle");
                await page.fill('[name=minPrice]', "500");
                await page.keyboard.press("Escape");
                await page.locator('#refine-toggle[aria-expanded=false]').waitFor();
                assert.equal(await page.inputValue('[name=minPrice]'), "");
                await page.click("#refine-toggle");
                await page.check('[name=inStock]');
                await page.screenshot({path:output+"/filters-320.png"});
                await page.click('#refine button[type=submit]');
                await page.waitForURL(/inStock=true/);
                assert.equal(await page.locator(".sold-out").count(),0);
                await page.fill('[name=q]', "headphones");
                await page.keyboard.press("Enter");
                await page.waitForURL(/q=headphones/);
                assert.equal(await page.locator(".product-grid .product-tile").count(),1);
            }
            if (role==="guest" && (!checks || checks.includes("login"))) {
                await require("./googleBrowser")(t,page,origin,stateCheck);
            }
            if (role==="buyer" && (!checks || checks.includes("product"))) {
                await page.setViewportSize({width:375,height:812});
                await page.goto("/api/products/"+item.id+"#reviews");
                await page.selectOption('[name="review[rating]"]',"5");
                await page.fill('[name="review[comment]"]',"The inside pocket keeps my keys in reach.");
                await page.getByRole("button",{name:"Post review"}).click();
                await page.getByText("Thanks for reviewing this product.").waitFor();
                await page.locator("#reviews article",{hasText:"inside pocket"}).waitFor();
                await audit.collect("product review");
                await stateCheck(page,"posted-review",375);
            }
            if (role==="buyer" && (!checks || checks.includes("edit"))) {
                await page.setViewportSize({width:375,height:812});
                await page.goto("/api/user/profile/edit");
                await page.getByLabel("Full name").fill("Mira Sharma");
                await page.getByRole("button",{name:"Save changes"}).click();
                await page.waitForURL("**/api/user/profile");
                assert.equal(await page.textContent(".account-identity h1"),"Mira Sharma");
                await page.getByText("Profile updated successfully").waitFor();
            }
            if (role==="buyer" && (!checks || checks.includes("inbox"))) {
                await page.setViewportSize({width:320,height:740});
                await page.goto("/api/notifications");
                await page.click(".inbox details summary");
                await page.selectOption("#alerts","false");
                await page.getByRole("button",{name:"Save settings"}).click();
                await page.getByText("Notification settings saved.").waitFor();
                assert.equal(await page.inputValue("#alerts"),"false");
                await page.locator(".inbox-list button[value=open]").first().click();
                await page.waitForURL("**/api/payment/confirmation/*");
                await page.click(".quick-notifications");
                assert.equal(await page.locator(".inbox-list .unread").count(),0);
                await page.locator(".work-tabs a",{hasText:"Unread"}).click();
                await page.getByText("No unread notifications").waitFor();
            }
            if (role === "buyer" && (!checks || checks.includes("checkout"))) {
                await page.setViewportSize({width:375,height:812});
                // Exercise two tabs and the declined preset before the successful purchase.
                await page.goto("/api/payment");
                await require("./orderJourney").staleAddress(page,buyer);
                const beforeCount=await require("../models/Order").countDocuments();
                await page.check('[value=Card]');
                await page.selectOption('[name=demoCard]',"declined");
                await page.click("#place-order");
                await page.getByText("Payment didn’t go through").waitFor();
                assert.equal(await require("../models/Order").countDocuments(),beforeCount);
                await audit.collect("declined");
                await page.screenshot({path:output+"/declined-375.png"});
                await page.click('a[href="/api/payment"].control');
                await page.locator("#checkoutForm").waitFor();
                await page.goto("/api/products/"+item.id);
                await page.click(".photo-choices button:nth-child(2)");
                assert.equal(await page.getAttribute("#main-photo","src"),item.image[1].url);
                await page.selectOption('.purchase select',"2");
                await page.getByRole("button",{name:"Buy now"}).click();
                await page.waitForURL("**/api/payment");
                assert.ok((await page.textContent(".mini-list")).includes("2 ×"));
                await page.locator("#delivery-estimate",{hasText:"3 days"}).waitFor();
                await page.check('[name=addressId][value=""]');
                await page.fill("[name=shippingAddress]","12 Test Lane");
                await page.fill("[name=shippingCity]","Delhi");
                await page.fill("[name=shippingState]","Delhi");
                await page.fill("[name=shippingZip]","110001");
                await page.check('[value=EMI]');
                await page.selectOption("[name=emiDuration]","6");
                const before = await page.inputValue("[name=orderToken]");
                await page.fill("#coupon-code","WEEKEND");
                await page.click(".coupon-entry button");
                await page.locator(".coupon-input",{hasText:"WEEKEND applied"}).waitFor();
                assert.notEqual(await page.inputValue("[name=orderToken]"),before);
                assert.equal(await page.inputValue("[name=emiDuration]"),"6");
                assert.equal(await page.inputValue("[name=shippingAddress]"),"12 Test Lane");
                assert.equal(Number(await page.getAttribute(".checkout-summary","data-total")),3942);
                await page.locator("#place-order").scrollIntoViewIfNeeded();
                await page.screenshot({path:output+"/coupon-checkout-375.png"});
                await page.click(".coupon-entry button");
                await page.locator("#coupon-code").waitFor();
                assert.equal(Number(await page.getAttribute(".checkout-summary","data-total")),4380);
                await page.check('[value=Card]');
                await page.click("#place-order");
                await page.waitForURL("**/api/payment/confirmation/*");
                const placed = await require("../models/Order").findById(page.url().split("/").pop());
                placedId=placed.id;
                assert.equal(placed.paymentStatus,"Paid");
                assert.equal(placed.shippingAddress.address,"12 Test Lane");
                assert.equal(placed.totalAmount,4380);
            }
            if (["seller","admin"].includes(role) && (!checks || checks.includes(role==="seller"?"update":"admin-edit"))) {
                await page.setViewportSize({width:320,height:812});
                await page.goto("/api/"+role+"/products/"+item.id+"/edit#stock-history");
                await page.locator("#stock-history [rel=next]").click();
                await page.waitForURL("**/edit?page=2#stock-history");
                assert.ok((await page.locator("#stock-history > div").count())>=2);
                await page.screenshot({path:output+"/"+role+"-history-320.png"});
                await page.locator("#stock-history [rel=prev]").click();
                await page.waitForURL("**/edit?page=1#stock-history");
            }
            if (role==="seller" && (!checks || checks.includes("seller-offer"))) {
                await page.setViewportSize({width:375,height:812});
                await page.goto("/api/seller/coupons/new");
                await page.fill('#coupon-form [name=code]',"NORTH15");
                await page.fill('#coupon-form [name=discountValue]',"15");
                await page.fill('#coupon-form [name=expiresAt]',require("../services/adminView").localTime(Date.now()+86400000));
                await page.check('input[name=eligibleProducts][value="'+item.id+'"]');
                await page.fill("#offer-search","headphones");
                await page.locator("#offer-message",{hasText:"1 match."}).waitFor();
                assert.ok(await page.isChecked('input[name=eligibleProducts][value="'+item.id+'"]'));
                await page.getByRole("button",{name:"Create coupon"}).click();
                await page.waitForURL("**/seller/coupons");
                await page.getByText("NORTH15",{exact:true}).waitFor();
                await page.getByRole("link",{name:"Edit",exact:true}).first().click();
                assert.ok(await page.isChecked('input[name=eligibleProducts][value="'+item.id+'"]'));
            }
            if (!checks && role === "seller") {
                await page.setViewportSize({width:375,height:812});
                await page.goto("/api/seller/products");
                const action = name => page.locator('form[action="/api/seller/products/'+item.id+'/'+name+'"] button');
                const confirm = page.locator('#action-confirm button[value=confirm]');
                await action("archive").click();
                await page.keyboard.press("Escape");
                await action("archive").click();
                await confirm.click();
                await page.getByText(/Listing archived/).waitFor();
                await page.goto("/api/seller/products?status=archived");
                await action("restore").waitFor();
                assert.equal(await page.getByText("Delete permanently").count(),0);
                await page.screenshot({path:output+"/archived-375.png"});
                await action("restore").click();
                await confirm.click();
                await action("archive").waitFor();
            }
            if (role==="admin" && (!checks || checks.includes("activity"))) {
                await page.setViewportSize({width:375,height:812});
                await page.goto("/api/admin/orders/"+pending.id);
                await page.selectOption('[name=orderStatus]',"Packed");
                const submit=page.getByRole("button",{name:"Update order"});
                await submit.click();
                await page.locator("#confirm button[value=cancel]").click();
                const Order=require("../models/Order");
                assert.equal((await Order.findById(pending.id)).orderStatus,"Placed");
                await submit.click();
                await page.locator("#confirm button[value=confirm]").click();
                await page.getByText("Order updated.",{exact:false}).waitFor();
                assert.equal((await Order.findById(pending.id)).orderStatus,"Packed");
                await page.goto("/api/admin/activity");
                await page.fill('input[name=search]',pending.id);
                await page.selectOption('[name=period]',"7");
                await page.getByRole("button",{name:"Apply"}).click();
                await page.waitForURL(/period=7/);
                await page.locator("tbody tr",{hasText:"updated to Packed"}).waitFor();
                assert.equal(await page.locator("tbody tr").count(),1);
                await audit.collect("filtered activity");
                await page.screenshot({path:output+"/activity-375.png"});
            }
            if (!checks && role === "admin") {
                await page.setViewportSize({width:375,height:750});
                await page.click("#open-nav");
                assert.equal(await page.getAttribute("#open-nav","aria-expanded"),"true");
                await page.keyboard.press("Escape");
                assert.equal(await page.evaluate(()=>document.activeElement.id),"open-nav");
            }
        }
        if (placedId && sessions.seller && sessions.admin) {
            await require("./orderJourney").returnJourney(sessions,placedId,item,output,stateCheck);
        }
        for (const [role,audit] of Object.entries(audits)) {
            const results=await audit.verify();
            links+=results.links;
            forms+=results.forms;
            await sessions[role].context().close();
        }
        fs.writeFileSync(output+"/layout.json", JSON.stringify({count,links,forms,failures,issues},null,2));
        console.log(count+" layouts, "+links+" local links, "+forms+" form targets, "+issues.length+" with control labels or duplicate IDs to inspect.");
        const violations=accessibility.flatMap(r=>r.violations.map(v=>r.key+" "+r.width+" "+v.id));
        console.log(accessibility.length+" accessibility scans, "+violations.length+" violations. See test-results/accessibility.json for manual review.");
        assert.ok(count>0);
        assert.equal(failures.length,0,failures.join("\n"));
        assert.equal(issues.length,0,JSON.stringify(issues.slice(0,2)));
        assert.equal(violations.length,0,violations.slice(0,12).join("\n"));
    } finally {
        await browser?.close();
        await db.stop();
    }
});
