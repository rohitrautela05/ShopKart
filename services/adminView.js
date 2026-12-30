const sections = [
    ["dashboard","Overview","grip","dashboard"],
    ["sales","Sales report","chart-line","sales-report"],
    ["orders","Orders","bag-shopping","orders"],
    ["products","Products","cube","products"],
    ["coupons","Coupons","ticket","coupons"],
    ["users","Users","user-group","users"],
    ["sellers","Sellers","store","sellers"],
    ["reviews","Reviews","star","reviews"],
    ["activity","Activity","clock-rotate-left","activity"]
];
const money = new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:0,maximumFractionDigits:2});
const date = new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Kolkata"});
const styles = {
    good:["Delivered","Paid","Active","Approved","In stock","Return Approved"],
    bad:["Failed","Expired","Cancelled","Out of stock","Return Rejected"],
    wait:["Pending","Placed","Low stock","Return Requested","Awaiting approval"],
    blue:["Shipped","Packed","Scheduled","Processing","seller","admin"]
};

module.exports = {
    sections,
    money: value => money.format(value ?? 0),
    date: value => value ? date.format(new Date(value)) : "—",
    localTime: value => value ? new Date(new Date(value).getTime()+19800000).toISOString().slice(0,16) : "",
    id: value => "#" + String(value).slice(-8).toUpperCase(),
    name: person => person?.name || person?.username || "Unavailable",
    tone: value => Object.keys(styles).find(k => styles[k].includes(value)) || "neutral",
    couponStatus(c) {
        if (new Date(c.expiresAt) <= new Date()) return "Expired";
        if (!c.active) return "Inactive";
        if (new Date(c.startsAt) > new Date()) return "Scheduled";
        if (c.usageLimit && c.usedCount >= c.usageLimit) return "Exhausted";
        return "Active";
    }
};
