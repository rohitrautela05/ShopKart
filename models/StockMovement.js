const mongoose = require("mongoose");

// Once a product's recent history is full, move displaced entries here.
// Keep legacy fields optional so incomplete records never need invented values.
const schema = new mongoose.Schema({
    product:{type:mongoose.Schema.Types.ObjectId,ref:"Product",required:true},
    originalId:mongoose.Schema.Types.ObjectId,
    at:Date,
    reason:String,
    change:Number
},{versionKey:false});
schema.index({product:1,at:-1,_id:-1});
module.exports = mongoose.model("StockMovement",schema);
