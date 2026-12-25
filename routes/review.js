const router = require("express").Router({mergeParams:true});
const { isLoggedIn, isBuyer } = require("../middleware/middleware");
const { isObjectIdOrHexString: validId } = require("mongoose");
const reviews = require("../services/reviews");

router.use(isLoggedIn, (req,res,next) => {
    if (validId(req.params.id)) return next();
    req.flash("error","Invalid product reference.");
    return res.redirect("/api/products");
});

router.post("/",isBuyer,async (req,res) => {
    const error = await reviews.submit(req.params.id,req.session.user,req.body?.review);
    req.flash(error ? "error" : "success",error || "Thanks for reviewing this product.");
    return res.redirect("/api/products/"+req.params.id+"#reviews");
});

router.delete("/:reviewId", async (req,res) => {
    const {id,reviewId} = req.params;
    const removed = validId(reviewId) && await reviews.remove(id,reviewId,req.session.user);
    req.flash(removed ? "success":"error",removed ? "Review removed." : "This review isn’t available for removal.");
    return res.redirect("/api/products/"+id+"#reviews");
});

module.exports = router;
