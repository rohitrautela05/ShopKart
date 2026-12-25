const {isObjectIdOrHexString} = require("mongoose");
const Order = require("../models/Order");
const lifecycle = require("../utility/orderLifecycle");
const {stages, shipments, paymentLabel} = require("../services/fulfillment");
const pagination = require("../utility/pagination");

const base = "/api/user/orders";
const detail = "/api/payment/confirmation/";
const filters = [...stages,"Cancelled","Returns"];
const money = n => "₹"+Number(n).toLocaleString("en-IN",{maximumFractionDigits:2});
const date = value => value ? new Date(value).toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Kolkata"}) : "";
const ui = {stages,shipments,paymentLabel,money,date,canCancel:lifecycle.canCancelOrder,canReturn:lifecycle.canReturnOrder};

function orderSearch(term) {
    const short = term.replace(/^#/,"");
    if (isObjectIdOrHexString(short)) return {_id:short};
    const regex = new RegExp(require("./product").escapeRegex(term),"i");
    if (/^[0-9a-f]{8}$/i.test(short)) {
        return {$or:[{"items.title":regex},{$expr:{$eq:[{$substrBytes:[{$toString:"$_id"},16,8]},short.toLowerCase()]}}]};
    }
    return {"items.title":regex};
}

async function history(req,res) {
    const term = typeof req.query.q==="string" ? req.query.q.trim().slice(0,80) : "";
    const status = filters.includes(req.query.status)?req.query.status:"";
    const filter = {buyer:req.session.user._id,...(term && orderSearch(term))};
    if (status==="Returns") filter.returnStatus={$in:["Return Requested","Return Approved","Return Rejected"]};
    else if (status) filter.orderStatus=status;
    const count = await Order.countDocuments(filter);
    const pager = pagination(req.query,count,8);
    const orders = await Order.find(filter).select("-items.unitCost").sort({createdAt:-1,_id:-1})
        .skip((pager.page-1)*pager.limit).limit(pager.limit)
        .populate("items.product","title image owner archivedAt").lean();
    return res.render("user/Account/orders",{orders,pager,term,status,count,filters,ui});
}

async function lookup(req) {
    const id = req.params.id || req.params.orderId;
    if (!isObjectIdOrHexString(id)) return null;
    return Order.findOne({_id:id,buyer:req.session.user._id}).select("-items.unitCost")
        .populate("items.product","title image owner archivedAt").lean();
}

function respond(req,res,status,message,location=base) {
    const success = status===200;
    if (req.xhr || req.get("accept")?.includes("json")) return res.status(status).json({success,message});
    req.flash(success?"success":"error",message);
    return res.redirect(location);
}

async function receipt(req,res) {
    const order = await lookup(req);
    if (!order) return respond(req,res,404,"This order isn’t available in your account.");
    return res.render("payment/confirmation",{order,ui});
}

async function invoice(req,res) {
    const order = await lookup(req);
    if (!order) return respond(req,res,404,"Choose an order from your account to download its invoice.");
    const pdf = require("../services/invoice")(order);
    res.attachment("ShopKart-"+order._id+".pdf");
    pdf.pipe(res);
    pdf.end();
}

function action(cancel) {
    return async (req,res)=>{
        const id = req.params.id;
        if (!isObjectIdOrHexString(id)) return respond(req,res,400,"Choose an order from your account.");
        const order = await Order.findOne({_id:id,buyer:req.session.user._id});
        if (!order) return respond(req,res,404,"This order isn’t available in your account.");
        const check = cancel ? lifecycle.canCancelOrder(order) : lifecycle.canReturnOrder(order);
        if (!check.allowed) return respond(req,res,409,check.reason,detail+id);
        const raw = req.body?.[cancel?"cancellationReason":"returnReason"] ?? req.body?.reason ?? "";
        if (typeof raw!=="string" || raw.trim().length>500 || (!cancel && !raw.trim())) {
            return respond(req,res,400,"Add a reason of up to 500 characters.",detail+id);
        }
        try {
            if (cancel) await lifecycle.performOrderCancellation(order,{reason:raw.trim() || "Cancelled by buyer"});
            else await lifecycle.requestReturn(order,raw.trim());
        } catch(error) {
            if (error.name==="VersionError") return respond(req,res,409,"Order updated. Check the latest shipment status.",detail+id);
            if (error.statusCode===409) return respond(req,res,409,error.message,detail+id);
            throw error;
        }
        return respond(req,res,200,cancel?"Order cancelled.":"Return request sent for review.",detail+id);
    };
}

module.exports = {history,receipt,invoice,cancel:action(true),requestReturn:action(false)};
