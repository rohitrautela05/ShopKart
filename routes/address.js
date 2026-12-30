const router = require("express").Router();
const { Buyer } = require("../models/User");
const { isLoggedIn, isBuyer } = require("../middleware/middleware");
const { isObjectIdOrHexString } = require("mongoose");
const { normalize } = require("../utility/address");
const { randomUUID } = require("node:crypto");

router.use(isLoggedIn,isBuyer);
const base = "/api/addresses";
const missing = (req,res) => {
    req.flash("error","This address changed or was removed. Review your saved addresses and try again.");
    return res.redirect(base);
};

function target(req,id) {
    const filter = {_id:req.session.user._id};
    if (!id) return filter;
    const revision=req.body?.revision;
    // Older stored addresses have no revision until their first edit.
    filter.addresses={$elemMatch:{_id:id,...(revision!=null && {revision:typeof revision==="string" ? (revision || null) : "invalid"})}};
    return filter;
}

async function render(req,res,invalid) {
    const buyer = await Buyer.findById(req.session.user._id).select("addresses");
    const id = req.params.id;
    const row = id && isObjectIdOrHexString(id) && buyer?.addresses.id(id);
    if (!buyer || (id && !row)) return missing(req,res);
    return res.status(invalid?422:200).render("user/Addresses/address",{
        addresses:buyer.addresses, editId:id, values:invalid?.fields || row || {}, errors:invalid?.errors || {}
    });
}

router.get("/",(req,res)=>render(req,res));
router.get("/:id/edit",(req,res)=>render(req,res));

async function save(req,res) {
    const checked = normalize(req.body?.address,{requirePhone:true});
    if (!checked.value) return render(req,res,checked);
    const {id} = req.params;
    if (id && !isObjectIdOrHexString(id)) return missing(req,res);
    const result = await Buyer.updateOne(target(req,id),id ? {$set:{"addresses.$":{...checked.value,_id:id,revision:randomUUID()}}} :
        {$push:{addresses:checked.value}}, {runValidators:true});
    if (!result.matchedCount) return missing(req,res);
    req.flash("success",id?"Address updated. Existing orders keep their original address.":"Address saved.");
    return res.redirect(base);
}
router.post("/",save);
router.put("/:id",save);
router.delete("/:id",async (req,res)=>{
    const {id} = req.params;
    if (!isObjectIdOrHexString(id)) return missing(req,res);
    const result = await Buyer.updateOne(target(req,id),{$pull:{addresses:{_id:id}}});
    if (!result.modifiedCount) return missing(req,res);
    req.flash("success","Address removed from your account.");
    return res.redirect(base);
});

module.exports = router;
