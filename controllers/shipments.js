const {isObjectIdOrHexString, Types} = require("mongoose");
const Order = require("../models/Order");
const Product = require("../models/Product");
const {sellerOf, stages, paymentLabel} = require("../services/fulfillment");
const lifecycle = require("../utility/orderLifecycle");
const pagination = require("../utility/pagination");
const filters = [...stages,"Cancelled","Returns"];

async function list(req,res) {
    const seller = new Types.ObjectId(req.session.user._id);
    const products = await Product.distinct("_id",{owner:seller});
    const status = filters.includes(req.query.status) ? req.query.status : "";
    const term = typeof req.query.q==="string" ? req.query.q.trim().slice(0,80) : "";
    const query = {};
    if (status==="Returns") query.returnStatus={$in:["Return Requested","Return Approved","Return Rejected"]};
    else if (status) query.orderStatus=status;
    const id = term.replace(/^#/,"");
    if (isObjectIdOrHexString(id)) query._id = new Types.ObjectId(id);
    else if (/^[0-9a-f]{8}$/i.test(id)) {
        query.$expr={$eq:[{$substrBytes:[{$toString:"$_id"},16,8]},id.toLowerCase()]};
    } else if (term) {
        const regex = new RegExp(require("./product").escapeRegex(term),"i");
        query.$or=[{"items.title":regex},{"shippingAddress.name":regex}];
    }
    // A seller snapshot takes precedence. Only older lines fall back to current product ownership.
    const ours={$or:[
        {$eq:["$$i.seller",seller]},{$and:[{$eq:[{$ifNull:["$$i.seller",null]},null]},{$in:["$$i.product",products]}]}
    ]};
    const pipeline = [
        {$match:{$or:[{"items.seller":seller},{items:{$elemMatch:{seller:null,product:{$in:products}}}}]}},
        {$project:{
            createdAt:1, __v:1, shippingAddress:1, orderStatus:1, returnStatus:1, paymentStatus:1, paymentMethod:1,
            totalLines:{$size:"$items"},items:{$filter:{input:"$items",as:"i",cond:ours}},
            "coupon.couponId":1,"coupon.discount":1,
            amounts:{$cond:[{$gt:["$coupon.discount",0]},{$map:{input:"$items",as:"i",in:{
                ours,price:"$$i.price",quantity:"$$i.quantity",couponDiscount:"$$i.couponDiscount"
            }}},[]]}
        }},
        {$set:{mixed:{$ne:["$totalLines",{$size:"$items"}]}, orderStatus:{$cond:[
            {$eq:["$orderStatus","Cancelled"]},"Cancelled",{$ifNull:[{$arrayElemAt:["$items.fulfillment",0]},"$orderStatus"]}
        ]}}},
        {$match:query}
    ];
    const [result] = await Order.aggregate([...pipeline,{$count:"count"}]);
    const count = result?.count || 0;
    const pager = pagination(req.query,count,10);
    const orders = await Order.aggregate([...pipeline,{$sort:{createdAt:-1,_id:-1}},
        {$skip:(pager.page-1)*pager.limit},{$limit:pager.limit},{$unset:["totalLines","items.unitCost"]}]);
    await Order.populate(orders,{path:"items.product",match:{owner:seller},select:"title image sku",options:{lean:true}});
    for (const order of orders) {
        order.paymentStatus = paymentLabel(order);
        order.gross = order.items.reduce((n,i)=>n+i.price*i.quantity,0);
        // Compute historical allocations before discarding the anonymous price weights.
        const shares=require("../utility/discountAllocation").orderShares({coupon:order.coupon,items:order.amounts});
        order.discount=shares.some(n=>n==null)?null:shares.reduce((sum,n,i)=>sum+(order.amounts[i].ours?n:0),0);
        delete order.amounts;
        delete order.coupon;
        order.canCancel = !order.mixed && lifecycle.canCancelOrder(order).allowed;
    }
    return res.render("seller/orders",{orders,filters,status,term,pager,count,stages});
}

function manage(review=false) {
    return async (req,res) => {
        const {id} = req.params;
        const user = req.session.user;
        const admin = user.role==="admin";
        const actor = String(user._id);
        const base = admin?"/api/admin/orders":"/api/seller/orders";
        let target = base;
        const reply = (code,message) => {
            const success = code===200;
            if (req.xhr || req.get("accept")?.includes("json")) return res.status(code).json({success,message});
            req.flash(success?"success":"error",message);
            return res.redirect(target);
        };
        if (!admin && (review || user.role!=="seller")) return reply(403,"Administrator access required.");
        if (!isObjectIdOrHexString(id)) return reply(400,"Select a valid order.");
        const order = await Order.findById(id).populate("items.product","owner");
        const visible = order && (admin || order.items.some(i=>sellerOf(i)===actor));
        if (!visible) return reply(404,"Order unavailable.");
        if (admin) target=base+"/"+id;
        const {version,action,orderStatus:stage,paymentStatus:payment} = req.body || {};
        if (version!=null && (!/^\d+$/.test(version) || Number(version)!==(order.__v || 0))) {
            return reply(409,"Order changed. Check its current status before trying again.");
        }
        const text = review ? req.body.adminComment : req.body.cancellationReason ?? req.body.reason;
        if (text!=null && (typeof text!=="string" || text.length>500)) return reply(400,"Use a note of up to 500 characters.");
        try {
            if (review) {
                if (!["approve","reject"].includes(action)) return reply(400,"Choose whether to approve or decline the return.");
                if (order.returnStatus!=="Return Requested" || order.orderStatus!=="Delivered") return reply(409,"There is no open return request for this order.");
                const decide = action==="approve" ? lifecycle.performReturnApproval : lifecycle.performReturnRejection;
                await decide(order,{adminId:actor,adminComment:text?.trim() || undefined});
                return reply(200,action==="approve"?"Return approved. Stock restored.":"Return declined. The buyer was notified.");
            }
            if (stage==="Cancelled") {
                if (!admin && order.items.some(i=>sellerOf(i)!==actor)) return reply(409,"Contact support to cancel an order with multiple sellers.");
                const check = lifecycle.canCancelOrder(order);
                if (!check.allowed) return reply(409,check.reason);
                await lifecycle.performOrderCancellation(order,{initiator:user.role,actor,reason:text?.trim() || "Cancelled by "+user.role});
                return reply(200,"Order cancelled and inventory restored.");
            }
            if (stage!=null && !stages.includes(stage)) return reply(400,"Select a valid shipment status.");
            if (!admin && payment!=null) return reply(403,"Sellers cannot edit payment status.");
            if (!stage && !payment) return reply(400,"Select a new status.");
            await lifecycle.updateShipment(order,{stage,payment,...(admin?{adminId:actor}:{sellerId:actor})});
            return reply(200,"Order updated.");
        } catch(error) {
            if (error.name==="VersionError") return reply(409,"Order changed. Check its current status before trying again.");
            if (error.statusCode===409) return reply(409,error.message);
            throw error;
        }
    };
}

module.exports={list,update:manage(),decideReturn:manage(true)};
