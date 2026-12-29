const {isObjectIdOrHexString} = require("mongoose");
const Order = require("../models/Order");
const Product = require("../models/Product");
const {orderShares,paise} = require("../utility/discountAllocation");

// Reports use purchase-time facts. Never use current prices, discounts or costs.
const columns = [
    "createdAt","paymentStatus","returnStatus","orderStatus","coupon.discount","coupon.couponId",
    "items.product","items.seller","items.title","items.price","items.originalPrice",
    "items.couponDiscount","items.quantity","items.unitCost","items.fulfillment"
].join(" ");

function sellerLines(order,sellerId,ownedIds) {
    const shares = orderShares(order);
    const results = [];
    order.items.forEach((i,n)=>{
        const key = String(i.product);
        if (i.seller!=null ? String(i.seller)!==String(sellerId) : !ownedIds.has(key)) return;
        const subtotal = paise(i.price*i.quantity);
        const discount = shares[n]==null ? null : paise(shares[n]);
        const list = i.originalPrice>=i.price && i.originalPrice!=null ? paise(i.originalPrice*i.quantity) : null;
        results.push({
            key, product:i.product, title:i.title, quantity:i.quantity, list, subtotal, discount,
            value:discount==null ? null : subtotal-discount,
            cost:Number.isFinite(i.unitCost) && i.unitCost>=0 ? paise(i.unitCost*i.quantity) : null,
            delivered:(i.fulfillment || order.orderStatus)==="Delivered"
        });
    });
    return results;
}

async function* purchases(sellerId,{startDate,endDate,productIds}={}) {
    if (!isObjectIdOrHexString(sellerId)) return;
    if (productIds && !productIds.length) return;
    const ids=productIds || await Product.distinct("_id",{owner:sellerId});
    const owned=new Set(ids.map(String));
    const filter=productIds ? {"items.product":{$in:ids}} : {
        $or:[{"items.seller":sellerId},{items:{$elemMatch:{seller:null,product:{$in:ids}}}}]
    };
    if (startDate && endDate) filter.createdAt={$gte:startDate,$lte:endDate};
    for await (const order of Order.find(filter).select(columns).lean().cursor()) {
        let lines=sellerLines(order,sellerId,owned);
        if (productIds) lines=lines.filter(line=>owned.has(line.key));
        if (lines.length) yield {
            lines, createdAt:order.createdAt,
            cancelled:order.orderStatus==="Cancelled",
            delivered:lines.every(line=>line.delivered),
            returned:order.returnStatus==="Return Approved",
            requested:order.returnStatus==="Return Requested",
            rejected:order.returnStatus==="Return Rejected",
            failed:["Failed","Not collected"].includes(order.paymentStatus),
            refunded:order.returnStatus==="Return Approved" || ["Refunded","Refund Received"].includes(order.paymentStatus),
            paid:order.paymentStatus==="Paid"
        };
    }
}

// A missing amount makes its total unknown. Counts and independent metrics remain useful.
const plus=(a,b)=>a==null || b==null ? null : a+b;
const rupees=n=>n==null ? null : n/100;
const rate=(count,base)=>base ? Math.round(count*1000/base)/10 : 0;

function recordProduct(products,line,order,seen) {
    const row=products.get(line.key) || {
        productId:line.product,title:line.title,unitsSold:0,orderCount:0,revenue:0,
        delivered:0,returned:0,deliveredUnits:0,deliveredRevenue:0,paidUnits:0
    };
    products.set(line.key,row);
    if (line.delivered) {
        row.delivered+=line.quantity;
        if (order.returned) row.returned+=line.quantity;
    }
    if (order.refunded) return;
    if (!seen.has(line.key)) row.orderCount++;
    seen.add(line.key);
    row.revenue=plus(row.revenue,line.value);
    row.unitsSold+=line.quantity;
    if (order.paid) {
        row.paidUnits+=line.quantity;
        if (line.delivered) {
            row.deliveredUnits+=line.quantity;
            row.deliveredRevenue=plus(row.deliveredRevenue,line.value);
        }
    }
}

async function summarize(sellerId,options={}) {
    const products=new Map(),trend=new Map();
    const k={
        totalOrders:0,activeOrders:0,cancelledOrders:0,deliveredOrders:0,failedOrders:0,
        returnRequestedOrders:0,returnApprovedOrders:0,returnRejectedOrders:0,
        unitsSold:0,cancelledUnits:0,paidUnits:0,retainedOrders:0,completedOrders:0
    };
    const money={
        grossSales:0,productDiscounts:0,couponDiscounts:0,netSales:0,paidSales:0,
        pendingSales:0,deliveredSales:0,cancelledAmount:0,refundedAmount:0
    };
    let cost=0;
    for await (const order of purchases(sellerId,options)) {
        k.totalOrders++;
        if (order.cancelled) {
            k.cancelledOrders++;
            for (const line of order.lines) {
                k.cancelledUnits+=line.quantity;
                money.cancelledAmount=plus(money.cancelledAmount,line.value);
            }
            continue;
        }
        if (order.failed) { k.failedOrders++; continue; }
        k.activeOrders++;
        if (order.delivered) k.deliveredOrders++;
        if (order.returned) k.returnApprovedOrders++;
        if (order.requested) k.returnRequestedOrders++;
        if (order.rejected) k.returnRejectedOrders++;
        if (!order.refunded) {
            k.retainedOrders++;
            if (order.paid && order.delivered) k.completedOrders++;
        }
        const seen=new Set();
        let point;
        if (!order.refunded && options.bucket && order.createdAt) {
            const date=options.bucket(order.createdAt);
            point=trend.get(date) || {date,revenue:0,units:0,orders:0};
            point.orders++;
            trend.set(date,point);
        }
        for (const line of order.lines) {
            recordProduct(products,line,order,seen);
            money.grossSales=plus(money.grossSales,line.list);
            money.productDiscounts=plus(money.productDiscounts,line.list==null ? null : line.list-line.subtotal);
            money.couponDiscounts=plus(money.couponDiscounts,line.discount);
            if (order.refunded) {
                money.refundedAmount=plus(money.refundedAmount,line.value);
                continue;
            }
            k.unitsSold+=line.quantity;
            money.netSales=plus(money.netSales,line.value);
            if (point) {
                point.units+=line.quantity;
                point.revenue=plus(point.revenue,line.value);
            }
            if (order.paid) {
                k.paidUnits+=line.quantity;
                money.paidSales=plus(money.paidSales,line.value);
            }
            if (line.delivered && order.paid) {
                cost=plus(cost,line.cost);
                money.deliveredSales=plus(money.deliveredSales,line.value);
            } else money.pendingSales=plus(money.pendingSales,line.value);
        }
    }
    money.totalDiscounts=plus(money.productDiscounts,money.couponDiscounts);
    money.grossProfit=cost==null ? null : plus(money.deliveredSales,-cost);
    money.aov=k.retainedOrders && money.netSales!=null ? Math.round(money.netSales/k.retainedOrders) : money.netSales;
    for (const [key,n] of Object.entries(money)) k[key]=rupees(n);
    k.cancellationRate=rate(k.cancelledOrders,k.totalOrders);
    k.returnRate=rate(k.returnApprovedOrders,k.deliveredOrders);
    k.returnRequests=k.returnRequestedOrders;
    k.approvedReturns=k.returnApprovedOrders;
    k.rejectedReturns=k.returnRejectedOrders;
    for (const row of products.values()) {
        row.revenue=rupees(row.revenue);
        row.deliveredRevenue=rupees(row.deliveredRevenue);
        row.returnRate=rate(row.returned,row.delivered);
    }
    for (const point of trend.values()) point.revenue=rupees(point.revenue);
    return {kpis:k,products,trend};
}

module.exports={summarize,sellerLines};
