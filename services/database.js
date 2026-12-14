const mongoose = require("mongoose");

// Use the same durability and isolation policy in every multi-document workflow.
// The driver may retry the callback. Never send HTTP responses or call external
// systems inside it, and fetch mutable documents anew on each attempt.
const policy = {
    readPreference: "primary",
    readConcern: { level: "snapshot" },
    writeConcern: { w: "majority", j: true, wtimeout: 10000 },
    maxCommitTimeMS: 10000
};

function transact(work) {
    return mongoose.connection.transaction(work, {
        ...policy, readConcern: { ...policy.readConcern }, writeConcern: { ...policy.writeConcern }
    });
}

function checkTopology(hello) {
    if ((!hello.setName && hello.msg !== "isdbgrid") || !hello.isWritablePrimary) {
        throw new Error("ShopKart requires a writable MongoDB replica set or sharded cluster");
    }
}

async function connect(url) {
    await mongoose.connect(url, {
        maxPoolSize: 30, minPoolSize: 1, waitQueueTimeoutMS: 5000,
        serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000,
        retryWrites: true, writeConcern: { w: "majority", j: true },
        autoIndex: false, autoCreate: false, bufferCommands: false
    });
    const db = mongoose.connection.db;
    checkTopology(await db.admin().command({hello:1}));
    return mongoose.connection.getClient();
}

async function prepare() {
    const models = Object.values(mongoose.models).filter(model => !model.baseModelName);
    for (const model of models) {
        await model.createCollection();
        // Non-destructive: never drop existing indexes on startup.
        await model.createIndexes();
    }
    await mongoose.connection.db.collection("sessions").createIndex({expires:1}, {expireAfterSeconds:0});
    await transact(session => mongoose.model("Order").findOne().select("_id").session(session).lean());
}

module.exports = { transact, connect, prepare, checkTopology };
