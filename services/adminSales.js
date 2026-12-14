const Order = require("../models/Order");
const paid = { paymentStatus:"Paid", orderStatus:{$ne:"Cancelled"}, returnStatus:{$ne:"Return Approved"} };

async function report() {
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
                rankings:[
                    {$unwind:"$items"},
                    {$group:{_id:"$items.product",snapshot:{$first:"$items.title"},units:{$sum:"$items.quantity"},
                        value:{$sum:{$multiply:["$items.price","$items.quantity"]}}}},
                    {$lookup:{from:"products",localField:"_id",foreignField:"_id",as:"product"}},
                    {$project:{units:1,value:1,title:{$ifNull:["$snapshot",{$first:"$product.title"}]},
                        category:{$ifNull:[{$first:"$product.category"},"Uncategorised"]}}}
                ]
            }}
        ]), Order.countDocuments()
    ]);
    const {summary:[summary],monthly,rankings} = orders[0];
    const monthlyData = Array.from({length:6},(_,i) => {
        const d = new Date(start);
        d.setUTCMonth(d.getUTCMonth()+i);
        const row = monthly.find(m=>m._id === d.toISOString().slice(0,7));
        return {label:d.toLocaleDateString("en-GB",{month:"short",year:"2-digit",timeZone:"UTC"}),
            revenue:row?.revenue || 0,orders:row?.orders || 0};
    });
    const categories = new Map();
    for (const p of rankings) categories.set(p.category,(categories.get(p.category)||0)+p.units);
    return { totalRevenue:summary?.total || 0, totalOrders, paidOrders:summary?.count || 0,
        totalUnits:summary?.units || 0, aov:summary?.count ? summary.total/summary.count : 0,
        monthlyData,topProducts:rankings.sort((a,b)=>b.units-a.units).slice(0,6),
        topCategories:[...categories].sort((a,b)=>b[1]-a[1]).slice(0,6) };
}
module.exports = {report,paid};
