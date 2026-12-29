const mongoose = require("mongoose");
const Product = require("../models/Product");
const {summarize} = require("../services/salesLedger");
const pagination = require("./pagination");

const day=86400000;
const ist=19800000;
const calendar=d=>new Date(+d+ist).toISOString().slice(0,10);

function validDay(value) {
    if (value instanceof Date && Number.isFinite(+value)) return calendar(value);
    if (typeof value!=="string" || !/^\d{4}-\d\d-\d\d$/.test(value)) return null;
    const date=new Date(value);
    return Number.isFinite(+date) && date.toISOString().slice(0,10)===value ? value : null;
}

// All reporting periods include both endpoints in the store's time zone.
function getDateRangeBoundaries(preset="30days",customStart,customEnd,now=new Date()) {
    const today=Date.parse(calendar(now));
    let end=today, start, label, notice="";
    switch (preset) {
        case "today": start=today; label="Today"; break;
        case "7days": start=today-6*day; label="Last 7 days"; break;
        case "this_month": start=Date.parse(calendar(now).slice(0,7)+"-01"); label="This month"; break;
        case "last_month": {
            end=Date.parse(calendar(now).slice(0,7)+"-01")-day;
            start=Date.parse(calendar(end).slice(0,7)+"-01");
            label="Last month";
            break;
        }
        case "custom": {
            const a=validDay(customStart),b=validDay(customEnd);
            if (a && b && a<=b) {
                start=Date.parse(a);
                end=Date.parse(b);
                if (end-start>364*day) {
                    start=end-364*day;
                    notice="Showing the last 365 days of the selected period.";
                }
                label="Custom dates";
            } else notice="Choose valid start and end dates in order. Showing the last 30 days.";
            break;
        }
    }
    if (start==null) {
        preset="30days";
        start=today-29*day;
        label="Last 30 days";
    }
    const startDate=new Date(start-ist),endDate=new Date(end+day-ist-1);
    const from=calendar(startDate),to=calendar(endDate);
    const query=new URLSearchParams({range:preset,startDate:from,endDate:to}).toString();
    return {startDate,endDate,from,to,preset,label,notice,query,daysInPeriod:1+(end-start)/day};
}

function sortRevenue(a,b) {
    return (b.revenue ?? -1)-(a.revenue ?? -1) || b.unitsSold-a.unitsSold ||
        String(a.productId).localeCompare(String(b.productId));
}

async function report(sellerId,range,limit=5) {
    const bucket=date=>calendar(date).slice(0,range.daysInPeriod>62 ? 7 : 10);
    const {kpis,products,trend}=await summarize(sellerId,{...range,bucket});
    const topProducts=[...products.values()].filter(p=>p.unitsSold>0).sort(sortRevenue)
        .slice(0,Math.max(1,Math.min(20,Number.parseInt(limit,10)||5)));
    const missing=topProducts.filter(p=>!p.title);
    if (missing.length) {
        const titles=await Product.find({_id:{$in:missing.map(p=>p.productId)},owner:sellerId}).select("title").lean();
        for (const p of missing) p.title=titles.find(t=>String(t._id)===String(p.productId))?.title || "Historical listing";
    }
    const salesTrend=[];
    if (trend.size) {
        const max=Math.max(1,...[...trend.values()].map(row=>row.revenue ?? 0));
        for (let t=+range.startDate;t<=+range.endDate;t+=day) {
            const date=bucket(t);
            if (salesTrend.at(-1)?.date===date) continue;
            const row=trend.get(date) || {date,units:0,orders:0,revenue:0};
            salesTrend.push({...row,percentage:Math.round(100*(row.revenue ?? 0)/max)});
        }
    }
    return {kpis,salesTrend,topProducts};
}

async function getSellerInventoryStats(sellerId) {
    if (!sellerId || !mongoose.Types.ObjectId.isValid(sellerId)) {
        return { totalProducts: 0, totalStock: 0, outOfStockCount: 0, lowStockCount: 0, healthyStockCount: 0 };
    }
    const sellerObjId = new mongoose.Types.ObjectId(sellerId);

    const agg = await Product.aggregate([
        { $match: { owner: sellerObjId, archivedAt:null } },
        {
            $group: {
                _id: null,
                totalProducts: { $sum: 1 },
                totalStock: { $sum: "$stock" },
                outOfStockCount: { $sum: { $cond: [{ $eq: ["$stock", 0] }, 1, 0] } },
                lowStockCount: { $sum: { $cond: [{ $and: [{ $gt: ["$stock", 0] }, { $lte: ["$stock", 5] }] }, 1, 0] } },
                healthyStockCount: { $sum: { $cond: [{ $gt: ["$stock", 5] }, 1, 0] } }
            }
        }
    ]);

    if (!agg || agg.length === 0) {
        return { totalProducts: 0, totalStock: 0, outOfStockCount: 0, lowStockCount: 0, healthyStockCount: 0 };
    }

    return {
        totalProducts: agg[0].totalProducts || 0,
        totalStock: agg[0].totalStock || 0,
        outOfStockCount: agg[0].outOfStockCount || 0,
        lowStockCount: agg[0].lowStockCount || 0,
        healthyStockCount: agg[0].healthyStockCount || 0
    };
}

async function getSellerProductPerformance(sellerId,range,options={}) {
    const {sort,stockStatus,search}=options;
    const filter={owner:sellerId,archivedAt:stockStatus==="archived" ? {$ne:null} : null};
    if (typeof search==="string" && search.trim()) {
        const pattern=new RegExp(search.trim().slice(0,100).replace(/[.*+?^$}{()|[\]\\]/g,"\\$&"),"i");
        filter.$or=[{title:pattern},{sku:pattern},{variantLabel:pattern}];
    }
    if (stockStatus==="out") filter.stock=0;
    if (stockStatus==="low") filter.stock={$gt:0,$lte:5};
    if (stockStatus==="healthy") filter.stock={$gt:5};
    const limit=Math.min(50,Math.max(1,Number.parseInt(options.limit,10)||10));
    const orderings=new Map([
        ["stock_asc",{stock:1}],["stock_desc",{stock:-1}],["price_asc",{price:1}],
        ["price_desc",{price:-1}],["newest",{createdAt:-1}]
    ]);
    const byField=orderings.get(sort);
    const ids=byField ? null : await Product.distinct("_id",filter);
    const totalCount=ids ? ids.length : await Product.countDocuments(filter);
    const pager=pagination(options,totalCount,limit);
    const skip=(pager.page-1)*limit;
    const details=match=>Product.find(match).select("title category sku variantLabel image price stock archivedAt");
    let amounts,list;
    if (byField) {
        list=await details(filter).sort({...byField,_id:1}).skip(skip).limit(limit).lean();
        amounts=await summarize(sellerId,{...range,productIds:list.map(p=>p._id)});
    } else {
        amounts=await summarize(sellerId,{...range,productIds:ids});
        const rows=ids.map(id=>amounts.products.get(String(id)) || {productId:id,unitsSold:0,revenue:0});
        rows.sort(sort==="units" ? (a,b)=>b.unitsSold-a.unitsSold || sortRevenue(a,b) : sortRevenue);
        const selected=rows.slice(skip,skip+limit).map(row=>row.productId);
        const records=await details({...filter,_id:{$in:selected}}).lean();
        const lookup=new Map(records.map(p=>[String(p._id),p]));
        list=selected.map(id=>lookup.get(String(id))).filter(Boolean);
    }
    const products=list.map(p=>{
        const row=amounts.products.get(String(p._id));
        const unitsSold=row?.unitsSold || 0;
        const inventoryStatus=p.archivedAt ? "Archived" : !p.stock ? "Out of stock" : p.stock<=5 ? "Low stock" : "In stock";
        return {...p,image:p.image?.[0],unitsSold,inventoryStatus,ordersCount:row?.orderCount || 0,
            revenue:row ? row.revenue : 0,salesVelocity:Math.round(unitsSold*100/range.daysInPeriod)/100};
    });
    return {products,totalCount,...pager,currentPage:pager.page,totalPages:pager.pages};
}

module.exports={
    getDateRangeBoundaries,getSellerInventoryStats,getSellerProductPerformance,report,
    getSellerKPIs:async(id,range)=>(await summarize(id,range)).kpis,
    getSellerTopProducts:async(id,range,limit)=>(await report(id,range,limit)).topProducts,
    getSellerSalesTrend:async(id,range)=>(await report(id,range)).salesTrend
};
