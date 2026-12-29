const {isObjectIdOrHexString}=require("mongoose");
const {User}=require("../models/User");
const inbox=require("../utility/notifications");
const pagination=require("../utility/pagination");
const base="/api/notifications";
const json=req=>req.xhr || req.get("accept")?.includes("json");
const preferenceFor={buyer:"wishlist",seller:"inventory"};
const icons={orders:"box",returns:"rotate-left",stock:"tags",account:"bell"};

function selection(query) {
    const filter=query.filter==="unread" ? "unread" : "all";
    const topic=typeof query.topic==="string" && Object.hasOwn(inbox.topics,query.topic) ? query.topic : "";
    const page=Math.min(1000000,Math.max(1,Number.parseInt(query.page,10)||1));
    return {filter,topic,page};
}

function goBack(req) {
    const {filter,topic,page}=selection(req.query);
    const params=new URLSearchParams();
    if (filter==="unread") params.set("filter",filter);
    if (topic) params.set("topic",topic);
    if (page>1) params.set("page",page);
    return base+(params.size?"?"+params:"");
}

function problem(req,res,status,message) {
    if (json(req)) return res.status(status).json({success:false,message});
    req.flash("error",message);
    return res.redirect(goBack(req));
}

module.exports.renderNotificationsPage=async(req,res)=>{
    const user=req.session.user;
    const {filter,topic,page}=selection(req.query);
    const data=await inbox.getUserNotifications(user._id,{
        page,unreadOnly:filter==="unread",types:inbox.topics[topic],
        unreadCount:req.get("accept")?.includes("json") || req.xhr ? undefined : res.locals.unreadNotificationCount
    });
    const notifications=data.notifications.map(row=>{
        const group=Object.keys(inbox.topics).find(key=>inbox.topics[key].includes(row.type));
        return {...row,icon:icons[group] || "bell",target:inbox.destination(row,user.role)};
    });
    const pager=pagination({filter,topic,page},data.totalCount,data.limit);
    const preference=preferenceFor[user.role];
    const subscribed=req.verifiedAccount?.preferences?.[preference]!==false;
    res.render("notifications/index",{
        ...data,notifications,filter,topic,pager,preference,subscribed,currUser:user,
        unreadNotificationCount:data.unreadCount,context:pager.url(pager.page)
    });
};

module.exports.markNotificationAsRead=async(req,res)=>{
    const {id}=req.params;
    const user=req.session.user;
    if (!isObjectIdOrHexString(id)) return problem(req,res,400,"Choose a valid notification.");
    const row=await inbox.readOne(id,user._id);
    if (!row) return problem(req,res,404,"Notification unavailable.");
    const target=req.body?.action==="open" ? inbox.destination(row,user.role) : null;
    if (json(req)) {
        const count=await inbox.getUnreadCount(user._id);
        return res.json({success:true,message:"Notification marked as read.",count,unreadCount:count,target});
    }
    return res.redirect(target || goBack(req));
};

module.exports.markAllNotificationsAsRead=async(req,res)=>{
    const userId=req.session.user._id;
    const modified=await inbox.markAllAsRead(userId);
    if (json(req)) {
        const count=await inbox.getUnreadCount(userId);
        return res.json({success:true,modified,count,unreadCount:count});
    }
    req.flash("success",modified ? "All notifications marked as read." : "You're up to date.");
    return res.redirect(base);
};

module.exports.getUnreadNotificationCount=async(req,res)=>{
    const count=await inbox.getUnreadCount(req.session.user._id);
    res.json({count,unreadCount:count});
};

module.exports.updatePreferences=async(req,res)=>{
    const user=req.session.user;
    const field=preferenceFor[user.role];
    if (!field) return problem(req,res,403,"These alerts are unavailable for this account.");
    const {enabled,preference}=req.body || {};
    if (field!==preference || !["true","false"].includes(enabled)) return problem(req,res,400,"Choose an alert preference.");
    const result=await User.updateOne({_id:user._id,role:user.role},
        {$set:{["preferences."+field]:enabled==="true"}},{runValidators:true});
    if (!result.matchedCount) return problem(req,res,403,"Your account has changed. Sign in again.");
    if (json(req)) return res.json({success:true,preference:field,enabled:enabled==="true"});
    req.flash("success","Notification settings saved.");
    res.redirect(goBack(req));
};
