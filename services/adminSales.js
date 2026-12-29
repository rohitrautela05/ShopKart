const Order = require("../models/Order");
const paid = { paymentStatus:"Paid", orderStatus:{$ne:"Cancelled"}, returnStatus:{$ne:"Return Approved"} };

// Match a seller recorded at purchase. Consult listing ownership only for legacy lines.
async function sellerUnits(ids) {
    const match=ids ? {_id:{$in:ids}} : {_id:{$ne:null}};
    const pipeline=[
        {$match:paid},
        {$unwind:"$items"},
        {$group:{_id:{seller:"$items.seller",product:"$items.product"},units:{$sum:"$items.quantity"}}},
        {$set:{legacy:{$cond:[{$eq:[{$ifNull:["$_id.seller",null]},null]},"$_id.product",null]}}},
        {$lookup:{from:"products",localField:"legacy",foreignField:"_id",pipeline:[{$project:{owner:1}}],as:"legacyListing"}},
        {$group:{_id:{$ifNull:["$_id.seller",{$first:"$legacyListing.owner"}]},units:{$sum:"$units"}}},
        {$match:match}
    ];
    if (!ids) pipeline.push({$sort:{units:-1,_id:1}},{$limit:5},
        {$lookup:{from:"users",localField:"_id",foreignField:"_id",pipeline:[{$project:{name:1}}],as:"seller"}},
        {$project:{units:1,name:{$first:"$seller.name"}}});
    return Order.aggregate(pipeline);
}

async function report({rankings=true}={}) {
    const now = new Date(Date.now()+19800000);
    const start = Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-5,1);
    const [orders, totalOrders] = await Promise.all([
        Order.aggregate([
            {$match:paid},
            {$facet:{
                summary:[{$group:{_id:null,total:{$sum:"$totalAmount"},count:{$sum:1},units:{$sum:{$sum:"$items.quantity"}}}}],
                monthly:[
                    {$match:{createdAt:{$gte:new Date(start-19800000)}}},
                    {$group:{_id:{$dateToString:{format:"%Y-%m",date:"$createdAt",timezone:"Asia/Kolkata"}},
                        revenue:{$sum:"$totalAmount"},orders:{$sum:1}}}
                ],
                ...(rankings && {rankings:[
                    {$unwind:"$items"},
                    {$group:{_id:"$items.product",snapshot:{$first:"$items.title"},units:{$sum:"$items.quantity"},
                        value:{$sum:{$multiply:["$items.price","$items.quantity"]}}}},
                    {$lookup:{from:"products",localField:"_id",foreignField:"_id",pipeline:[{$project:{title:1,category:1}}],as:"product"}},
                    {$project:{units:1,value:1,title:{$ifNull:["$snapshot",{$first:"$product.title"}]},
                        category:{$ifNull:[{$first:"$product.category"},"Uncategorised"]}}}
                ]})
            }}
        ]), Order.countDocuments()
    ]);
    const {summary:[summary],monthly,rankings:items=[]} = orders[0];
    const monthlyData = Array.from({length:6},(_,i) => {
        const d = new Date(start);
        d.setUTCMonth(d.getUTCMonth()+i);
        const row = monthly.find(m=>m._id === d.toISOString().slice(0,7));
        return {label:d.toLocaleDateString("en-GB",{month:"short",year:"2-digit",timeZone:"UTC"}),
            revenue:row?.revenue || 0,orders:row?.orders || 0};
    });
    const categories = new Map();
    for (const p of items) categories.set(p.category,(categories.get(p.category)||0)+p.units);
    return { totalRevenue:summary?.total || 0, totalOrders, paidOrders:summary?.count || 0,
        totalUnits:summary?.units || 0, aov:summary?.count ? summary.total/summary.count : 0,
        monthlyData,topProducts:items.sort((a,b)=>b.units-a.units).slice(0,6),
        topCategories:[...categories].sort((a,b)=>b[1]-a[1]).slice(0,6) };
}
module.exports = {report,paid,sellerUnits};
