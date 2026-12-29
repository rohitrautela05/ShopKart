const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { OAuth2Client } = require("google-auth-library");
const { User } = require("../models/User");

test("password and Google sign-in with isolated sessions and database", async t => {
    const { url } = await require("./replica")(t);
    await mongoose.disconnect();
    t.mock.method(require("dotenv"),"config",()=>({}));
    Object.assign(process.env, {
        NODE_ENV: "test", MONGODB_ATLAS_URI: url, SESSION_SECRET: require("node:crypto").randomUUID(),
        GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "fixture",
        GOOGLE_REDIRECT_URI: "http://localhost:8080/api/auth/google/callback"
    });
    const { server, stop } = await require("../server").start(0, "127.0.0.1");
    try {
        const origin = "http://127.0.0.1:" + server.address().port;
        let cookie = "", csrf, identity, challenge, lastCallback, exchanges=0;
        async function request(path, data) {
            const response = await fetch(origin + path, {
                redirect: "manual", headers: { cookie },
                method: data ? "POST" : "GET",
                body: data ? new URLSearchParams({ _csrf: csrf, ...data }) : undefined
            });
            cookie = response.headers.get("set-cookie")?.split(";")[0] || cookie;
            const html = await response.text();
            if (response.status === 302) return response.headers.get("location");
            assert.equal(response.status, 200, path);
            csrf = html.match(/name="csrf-token" content="([^"]+)"/)[1];
            return html;
        }
        t.mock.method(OAuth2Client.prototype, "getToken", async ({code,codeVerifier}) => {
            assert.equal(code,"test");
            assert.equal(require("node:crypto").createHash("sha256").update(codeVerifier).digest("base64url"),challenge);
            exchanges++;
            return {tokens:{id_token:"test"}};
        });
        t.mock.method(OAuth2Client.prototype, "verifyIdToken", async ({ audience }) => {
            assert.equal(audience, "test-client");
            return { getPayload: () => identity };
        });
        async function google(email, sub, overrides = {}, invalidState = false) {
            const auth = new URL(await request("/api/auth/google", {}));
            assert.equal(auth.hostname, "accounts.google.com");
            assert.equal(auth.searchParams.get("code_challenge_method"),"S256");
            challenge=auth.searchParams.get("code_challenge");
            assert.ok(challenge);
            const nonce = auth.searchParams.get("nonce");
            const state = auth.searchParams.get("state");
            assert.ok(state && nonce);
            identity = { email, sub, nonce, email_verified: true, ...overrides };
            lastCallback="/api/auth/google/callback?code=test&state=" + state;
            return request(invalidState ? "/api/auth/google/callback?code=test&state=bad" : lastCallback);
        }
        const email = "shopper@example.com";
        const login = "/api/auth/login";
        const profile = "/api/user/profile";
        const credentials = { "user[username]": "shopper", "user[password]": "example-password" };
        assert.match(await request("/api/auth/register"), /Continue with Google/);
        assert.equal(await request("/api/auth/register", {
            ...credentials, "user[name]": "Test", "user[email]": email, "user[role]": "seller"
        }), login);
        assert.match(await request(login), /user\[password\]/);
        assert.equal(await google(email, "one"), login);
        assert.equal((await User.findOne({ email })).googleId, undefined);
        const oldCookie=cookie;
        assert.equal(await request(login, credentials), "/api/seller/dashboard");
        assert.notEqual(cookie,oldCookie);
        assert.match(await request(profile), /Link Google/);
        assert.equal(await google("different@example.test", "different"), profile);
        assert.equal((await User.findOne({email})).googleId,undefined);
        assert.equal(await google(email, "one"), profile);
        assert.match(await request(profile), /Google connected/);
        cookie = "";
        await request(login);
        assert.equal(await google(email, "one"), "/api/seller/dashboard");
        cookie = "";
        await request(login);
        const other = "buyer@example.com";
        const before=exchanges;
        assert.equal(await google(other,"two",{},true),login);
        assert.equal(await request(lastCallback),login);
        assert.equal(exchanges,before);
        assert.equal(await google(other, "two", { nonce: "wrong" }), login);
        assert.equal(await google(other, "two", { email_verified: false }), login);
        assert.equal(await User.countDocuments({ email: other }), 0);
        assert.equal(await google(other, "two"), "/api/products");
        const buyer = await User.findOne({ email: other });
        assert.equal(buyer.role, "buyer");
        assert.equal(await buyer.validatePassword("guess"), false);
        assert.doesNotMatch(await request(profile), /Change password/);
        const completed=exchanges;
        assert.equal(await request(lastCallback),profile);
        assert.equal(exchanges,completed);
        assert.equal(await User.countDocuments({email:other}),1);
        assert.equal(await request("/api/user/profile/change-password"),profile);
    } finally {
        await stop();
    }
});
