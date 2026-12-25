const router = require("express").Router();
const { Buyer } = require("../models/User");
const { isLoggedIn, isBuyer } = require("../middleware/middleware");
const { isObjectIdOrHexString } = require("mongoose");
const { normalize } = require("../utility/address");

router.use(isLoggedIn,isBuyer);
const base = "/api/addresses";
const missing = (req,res) => {
    req.flash("error","This address is no longer in your account. Choose another or add a new one.");
    return res.redirect(base);
};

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
    const filter = {_id:req.session.user._id};
    if (id) filter["addresses._id"]=id;
    const result = await Buyer.updateOne(filter,id ? {$set:{"addresses.$":{...checked.value,_id:id}}} :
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
    const result = await Buyer.updateOne({_id:req.session.user._id},{$pull:{addresses:{_id:id}}});
    if (!result.modifiedCount) return missing(req,res);
    req.flash("success","Address removed from your account.");
    return res.redirect(base);
});

module.exports = router;
