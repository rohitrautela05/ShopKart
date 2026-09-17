const Joi = require("joi");

module.exports.productSchema = Joi.object({
    product : Joi.object({
        title: Joi.string().required(),
        description: Joi.string().required(),
        price: Joi.number().min(1).required(),
        stock: Joi.number().min(1).required(),
        category: Joi.string().required(),
    }).required()
})

module.exports.userSchema = Joi.object({
    user : Joi.object({
        username: Joi.string().trim().min(3).max(30).required(),
        name: Joi.string().trim().min(1).max(50).required(),
        email: Joi.string().trim().email().required(),
        password: Joi.string().min(6).required(),
        role: Joi.string().valid("seller", "buyer").default("buyer"),
    }).required()
})