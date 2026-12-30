const mongoose = require("mongoose");
const schema = new mongoose.Schema({
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    summary: String,
    at: { type: Date, default:Date.now, index:true }
});
schema.index({actor:1,at:-1});
module.exports = mongoose.model("Activity",schema);
