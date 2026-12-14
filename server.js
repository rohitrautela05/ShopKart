const mongoose = require("mongoose");
const { once } = require("node:events");
const database = require("./services/database");

async function start(port = Number(process.env.PORT ?? 8080), host = process.env.HOST || "0.0.0.0") {
    const app = require("./app");
    await app.locals.connected;
    await database.prepare();
    app.locals.accepting = true;
    const server = app.listen(port, host);
    server.requestTimeout = 30000;
    server.headersTimeout = 15000;
    server.keepAliveTimeout = 5000;
    await once(server, "listening");
    console.log(JSON.stringify({event:"ready",port:server.address().port}));
    let closing;
    function stop() {
        if (closing) return closing;
        app.locals.accepting = false;
        closing = (async () => {
            const deadline = setTimeout(() => server.closeAllConnections(), 20000);
            deadline.unref();
            try {
                await new Promise(resolve => server.close(resolve));
                await mongoose.disconnect();
            } finally { clearTimeout(deadline); }
        })();
        return closing;
    }
    return {server,stop};
}

async function main() {
    try {
        require("dotenv").config();
        const {stop} = await start();
        for (const signal of ["SIGINT","SIGTERM"]) {
            process.once(signal, () => stop().catch(() => { process.exitCode = 1; }));
        }
    } catch (error) {
        console.error(JSON.stringify({event:"startup_failed",type:error.name,code:error.code,
            reason:error.message.startsWith("ShopKart requires") ? error.message : "Check configuration, database topology and indexes"}));
        await mongoose.disconnect();
        process.exitCode = 1;
    }
}

module.exports = { start, main };
if (require.main === module) main();
