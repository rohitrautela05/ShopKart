const StockMovement = require("../models/StockMovement");
const pagination = require("../utility/pagination");
const recentLimit = 50;

// Call once per append with the pre-update document and the same transaction.
// A rollback or retry also rolls back the archived entries.
async function preserveOlder(product, session) {
    const prior = product.movements || [];
    if (prior.length < recentLimit) return;
    const displaced = prior.slice(0,prior.length - recentLimit + 1);
    await StockMovement.insertMany(displaced.map(m=>({
        product:product._id,originalId:m._id,at:m.at,reason:m.reason,change:m.change
    })),{session});
}

// The editor looks up the listing by owner before it requests any history.
async function historyPage(product, page) {
    const recent = product.movements || [];
    const filter = {product:product._id};
    const older = recent.length >= recentLimit ? await StockMovement.countDocuments(filter) : 0;
    const total = recent.length + older;
    const pager = pagination({page},total,10);
    const offset = (pager.page-1)*pager.limit;
    const rows = [...recent].reverse().slice(offset,offset+pager.limit);
    if (older && rows.length < pager.limit) {
        const past = await StockMovement.find(filter).sort({at:-1,_id:-1})
            .skip(Math.max(0,offset-recent.length)).limit(pager.limit-rows.length).lean();
        rows.push(...past);
    }
    return {rows,total,pager};
}

module.exports = {recentLimit,preserveOlder,historyPage};
