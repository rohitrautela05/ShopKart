// Run the standard application with the same isolated store as the browser tests.
// Never load .env, connect to an existing MongoDB, publish a port, or call live providers.
const readline = require("node:readline");
const { Writable } = require("node:stream");
const { mock } = require("node:test");
const { store, populate } = require("../tests/store");

async function preview() {
    const cleanup=[];
    const input=readline.createInterface({
        input:process.stdin,terminal:!!process.stdin.isTTY,historySize:0,
        output:new Writable({write(chunk,encoding,done){done();}})
    });
    const stop=()=>input.close();
    input.once("SIGINT",stop);
    process.once("SIGINT",stop);
    process.once("SIGTERM",stop);
    let started=false;
    try {
        console.log("ShopKart local preview · Temporary sample data only.");
        console.log("Choose a throwaway password for this preview (8–72 bytes, typing is hidden).");
        for await (const line of input) {
            if (started) break;
            if (!line.trim() || Buffer.byteLength(line)<8 || Buffer.byteLength(line)>72) {
                console.log("Enter a temporary password of 8–72 bytes.");
                continue;
            }
            console.log("Preparing an isolated store…");
            const db=await store({mock,after:fn=>cleanup.push(fn)},{preview:true,password:line});
            await populate(db);
            started=true;
            console.log("Open "+db.origin+"/api/products");
            console.log("Use the password you just chose with buyer mira, seller studio or admin manager.");
            console.log("Try coupon WEEKEND. Payments and uploads are simulated. Google is disabled.");
            console.log("Press Enter to stop and discard this preview.");
        }
    } finally {
        input.close();
        process.removeListener("SIGINT",stop);
        process.removeListener("SIGTERM",stop);
        try {
            for (const fn of cleanup.reverse()) await fn();
        } finally {
            mock.restoreAll();
        }
        if (started) console.log("Preview closed.");
    }
}

preview().catch(error=>{
    console.error(error.code==="ENOENT" ? "Install MongoDB Server and put mongod on PATH." :
        "Unable to run the local preview. Check Node, npm dependencies and mongod.");
    process.exitCode=1;
});
