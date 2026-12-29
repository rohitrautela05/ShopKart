const paise = value=>Math.round(Number(value)*100);

// Exact integer largest-remainder allocation. Ties follow the order of the lines.
function allocate(discount, weights) {
    const sum = weights.reduce((n,w)=>n+w,0);
    if (![discount,sum,...weights].every(n=>Number.isSafeInteger(n) && n>=0) || discount>sum) {
        throw new RangeError("Invalid discount allocation.");
    }
    if (!discount) return weights.map(()=>0);
    const divisor=BigInt(sum);
    const parts = weights.map((weight,index)=>{
        const numerator=BigInt(weight)*BigInt(discount);
        return {index,amount:Number(numerator/divisor),remainder:numerator%divisor};
    });
    const remaining=discount-parts.reduce((n,p)=>n+p.amount,0);
    const ranked=[...parts].sort((a,b)=>Number(b.remainder-a.remainder));
    for (let i=0;i<remaining;i++) ranked[i].amount++;
    return parts.map(p=>p.amount);
}

function orderShares(order) {
    const saved = order.items.map(i=>i.couponDiscount);
    const total = paise(order.coupon?.discount ?? 0);
    const unknown = saved.map(()=>null);
    if (!Number.isSafeInteger(total) || total<0) return unknown;
    if (saved.every(n=>n!=null)) {
        if (saved.some((n,index)=>!Number.isFinite(n) || n<0 || paise(n)>paise(order.items[index].price*order.items[index].quantity))) return unknown;
        return saved.reduce((sum,n)=>sum+paise(n),0)===total ? saved : unknown;
    }
    // New scoped orders must have a complete allocation. Never spread a missing share across sellers.
    if (total && (order.coupon?.couponId || saved.some(n=>n!=null))) return unknown;
    // Before scope support every line was eligible. Use historical line prices only.
    const amounts = order.items.map(i=>paise(i.price*i.quantity));
    if (!total) return amounts.map(()=>0);
    if (amounts.some(n=>!Number.isSafeInteger(n) || n<0) || total>amounts.reduce((n,p)=>n+p,0)) {
        return amounts.map(()=>null);
    }
    return allocate(total,amounts).map(n=>n/100);
}

function evaluate(coupon,items,userId,now=Date.now()) {
    if (!coupon) return {error:"Invalid coupon code."};
    if (!coupon.active) return {error:"This coupon is currently inactive."};
    if (coupon.startsAt && new Date(coupon.startsAt).getTime()>now) return {error:"This coupon promotion has not started yet."};
    if (!coupon.expiresAt || !(new Date(coupon.expiresAt).getTime()>now)) return {error:"This coupon has expired."};
    if (coupon.usageLimit!=null && coupon.usedCount>=coupon.usageLimit) return {error:"This coupon has reached its usage limit."};
    if (userId && coupon.perUserLimit && coupon.usedBy?.filter(u=>String(u.user)===String(userId)).length>=coupon.perUserLimit) {
        return {error:"You have already reached the per-buyer usage limit for this coupon."};
    }
    const products = new Set((coupon.eligibleProducts || []).map(String));
    const categories = new Set(coupon.eligibleCategories || []);
    const weights = items.map(line=>{
        const p = line.product;
        if (p.archivedAt || coupon.seller && String(p.owner)!==String(coupon.seller)) return 0;
        if (products.size && !products.has(String(p._id))) return 0;
        if (categories.size && !categories.has(p.category)) return 0;
        if (coupon.allowSaleItems===false && line.effectivePrice<line.originalPrice) return 0;
        return paise(line.itemEffectiveTotal);
    });
    const eligible = weights.reduce((a,b)=>a+b,0);
    if (!eligible) return {error:"No eligible items in this order. Check the seller, products and categories."+
        (coupon.allowSaleItems===false?" Sale items are excluded.":"")};
    if (eligible<paise(coupon.minimumOrderValue || 0)) {
        return {error:"Minimum order amount of ₹"+coupon.minimumOrderValue.toLocaleString("en-IN")+
            " on eligible items. You have ₹"+(eligible/100).toLocaleString("en-IN")+" toward this offer."};
    }
    if (!Number.isFinite(coupon.discountValue) || coupon.discountValue<=0 || !["PERCENTAGE","FIXED"].includes(coupon.discountType)) {
        return {error:"This coupon is unavailable."};
    }
    const percentage = coupon.discountType==="PERCENTAGE";
    const raw = percentage ? Math.round(eligible*coupon.discountValue/100) : paise(coupon.discountValue);
    const cap = percentage && coupon.maximumDiscount>0 ? paise(coupon.maximumDiscount) : eligible;
    const total = Math.min(eligible,raw,cap);
    if (!Number.isSafeInteger(total) || total<=0) return {error:"This coupon doesn’t reduce your order total."};
    const amounts = allocate(total,weights);
    items.forEach((item,i)=>{
        item.couponDiscount = amounts[i]/100;
        item.couponEligible = weights[i]>0;
    });
    return {discount:total/100,eligibleSubtotal:eligible/100};
}

module.exports={evaluate,orderShares,allocate,paise};
