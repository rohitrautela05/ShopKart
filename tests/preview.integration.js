const assert=require("node:assert/strict");
const {test}=require("node:test");
const {spawn}=require("node:child_process");
const {once}=require("node:events");
const {randomUUID}=require("node:crypto");
const readline=require("node:readline");

test("preview isolates the sample store, signs in all three roles and closes cleanly",{timeout:90000},async()=>{
    const child=spawn(process.execPath,["scripts/preview.js"],{
        windowsHide:true,env:{...process.env,MONGODB_ATLAS_URI:"disabled",GOOGLE_CLIENT_ID:"unused",NODE_ENV:"test"}
    });
    const done=once(child,"close");
    const password=randomUUID();
    let output="",origin;
    child.stdout.on("data",chunk=>{output+=chunk;});
    child.stderr.on("data",chunk=>{output+=chunk;});
    const lines=readline.createInterface({input:child.stdout});
    child.stdin.write("short\n"+password+"\n");
    try {
        for await (const line of lines) {
            const match=line.match(/^Open (http:\/\/127\.0\.0\.1:\d+)\/api\/products$/);
            if (match) {origin=match[1];break;}
        }
        assert.ok(origin,"Local preview did not become ready");
        assert.ok(output.includes("Enter a temporary password"));
        const catalog=await fetch(origin+"/api/products");
        assert.equal(catalog.status,200);
        assert.ok((await catalog.text()).includes("Forest canvas weekender"));
        for (const [username,role] of [["mira","buyer"],["studio","seller"],["manager","admin"]]) {
            const url=origin+"/api/auth/login";
            const page=await fetch(url);
            const cookie=page.headers.get("set-cookie").split(";")[0];
            const html=await page.text();
            assert.ok(html.includes("Google sign-in is currently unavailable"));
            const token=html.match(/name="csrf-token" content="([^"]+)"/)[1];
            const data=new URLSearchParams({_csrf:token,"user[username]":username,"user[password]":password});
            const result=await fetch(url,{method:"POST",headers:{cookie},redirect:"manual",body:data});
            assert.equal(result.headers.get("location"),require("../utility/roleHome")(role));
            const session=result.headers.get("set-cookie").split(";")[0];
            const response=await fetch(origin+result.headers.get("location"),{headers:{cookie:session},redirect:"manual"});
            assert.equal(response.status,200);
            assert.ok((await response.text()).includes("/api/auth/logout"));
        }
    } finally {
        child.stdin.end("\n");
        const [code]=await done;
        assert.ok(!output.includes(password),"Preview must never echo the password");
        assert.equal(code,0);
        assert.ok(output.includes("Preview closed."));
    }
});
