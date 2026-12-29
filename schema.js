const Joi = require("joi");

module.exports.productSchema = Joi.object({
    product:Joi.object({
        title:Joi.string().trim().max(160).required().label("Product name"),
        description:Joi.string().trim().max(4000).required().label("Description"),
        price:Joi.number().min(0).max(1000000000).required().label("List price"),
        stock:Joi.number().integer().min(0).max(100000000).required().label("Stock"),
        unitCost:Joi.number().min(0).max(1000000000).empty("").label("Unit cost"),
        sku:Joi.string().trim().max(64).allow("").label("SKU"),
        variantGroup:Joi.string().trim().max(80).allow("").label("Variant group"),
        variantLabel:Joi.string().trim().max(80).allow("").label("Option"),
        category:Joi.string().trim().max(80).required().label("Category"),
        discountPercentage:Joi.number().min(0).max(100).label("Discount")
    }).required()
});

module.exports.userSchema = Joi.object({
    user : Joi.object({
        username: Joi.string().trim().min(3).max(30).required(),
        name: Joi.string().trim().min(1).max(50).required(),
        email: Joi.string().trim().email().required(),
        password: Joi.string().min(6).max(72,"utf8").required().messages({"string.max":"Use a password up to 72 bytes long."}),
        role: Joi.string().valid("seller", "buyer").default("buyer"),
    }).required()
})