const assert = require("node:assert/strict");
const {OAuth2Client} = require("google-auth-library");

// This redirects only within the isolated server. No browser or server call reaches Google.
module.exports = async function googleBrowser(t,page,origin,check) {
    const button=page.getByRole("button",{name:"Continue with Google"});
    await page.goto("/api/auth/login");
    assert.ok(await button.isDisabled());
    const redirect=origin+"/api/auth/google/callback";
    const temporary={GOOGLE_CLIENT_ID:"browser-fixture",GOOGLE_CLIENT_SECRET:"fixture",GOOGLE_REDIRECT_URI:redirect};
    const saved=Object.fromEntries(Object.keys(temporary).map(key=>[key,process.env[key]]));
    Object.assign(process.env,temporary);
    let nonce;
    const hooks=[
        t.mock.method(OAuth2Client.prototype,"generateAuthUrl",params=>{
            nonce=params.nonce;
            return redirect+"?code=fixture&state="+encodeURIComponent(params.state);
        }),
        t.mock.method(OAuth2Client.prototype,"getToken",async()=>({tokens:{id_token:"fixture"}})),
        t.mock.method(OAuth2Client.prototype,"verifyIdToken",async()=>({getPayload:()=>({
            name:"Browser shopper",sub:"fixture-subject",email:"browser@example.test",email_verified:true,nonce
        })}))
    ];
    try {
        await page.goto("/api/auth/login");
        assert.ok(await button.isEnabled());
        assert.ok(await page.isVisible(".credentials [type=submit]"));
        for (const width of [375,1440]) {
            await page.setViewportSize({width,height:width===375?812:940});
            await page.evaluate(()=>document.fonts.ready);
            await check(page,"google-options",width);
        }
        await button.click();
        await page.waitForURL("**/api/products");
        await page.goto("/api/user/profile");
        await page.getByText("Google connected").waitFor();
        assert.equal(await page.textContent("h1"),"Browser shopper");
        assert.equal(await page.locator('a[href$="change-password"]').count(),0);
        await page.goto("/api/user/orders");
        await page.getByText("No orders yet").waitFor();
        await page.setViewportSize({width:320,height:812});
        await check(page,"no-orders",320);
        await page.goto("/api/cart");
        await check(page,"empty-cart",320);
        await page.goto("/api/wishlist");
        await check(page,"empty-wishlist",320);
        await page.goto("/api/addresses");
        await check(page,"empty-addresses",320);
        await page.click("#menu-toggle");
        await page.locator('#mobile-menu form[action="/api/auth/logout"] button').click();
        await page.locator('.masthead a[href="/api/auth/login"]').first().waitFor({state:"attached"});
    } finally {
        for (const hook of hooks) hook.mock.restore();
        Object.assign(process.env,saved);
    }
};
