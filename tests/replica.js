const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const { once } = require("node:events");
const mongoose = require("mongoose");

module.exports = async function replica(t) {
    const socket = net.createServer();
    socket.listen(0, "127.0.0.1");
    await once(socket, "listening");
    const host = "127.0.0.1:" + socket.address().port;
    socket.close();
    await once(socket, "close");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shopkart-test-"));
    const db = spawn("mongod", ["--dbpath", dir, "--bind_ip", "127.0.0.1", "--port", host.split(":")[1],
        "--replSet", "shoptest", "--oplogSize", "50", "--logpath", path.join(dir,"server.log")],
        { windowsHide: true, stdio:"ignore" });
    await once(db,"spawn");
    const exited = once(db,"exit");
    t.after(async () => {
        await mongoose.disconnect();
        if (db.exitCode === null) db.kill();
        await exited;
        fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
    });
    const uri = "mongodb://" + host + "/shopkart_test";
    const admin = new mongoose.mongo.MongoClient(uri + "?directConnection=true");
    try {
        await admin.db("admin").command({replSetInitiate:{_id:"shoptest",members:[{_id:0,host}]}});
    } finally { await admin.close(); }
    await mongoose.connect(uri + "?replicaSet=shoptest");
};
