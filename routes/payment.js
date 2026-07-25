
const express = require("express");
const router = express.Router();
const Product = require("../models/Product");
const Order = require("../models/Order");
const { Buyer } = require("../models/User");
const Cart = require("../models/Cart");


router.get("/", (req, res) => {
    res.render("payment/payment");
});

router.get("/buy/:id", async (req, res) => {

    req.session.buyNowProduct = req.params.id;

    res.render("payment/payment");

});




router.post("/process", async (req, res) => {
    try {
        const { paymentMethod } = req.body;

        const paymentStatus =
            paymentMethod === "Cash on Delivery"
                ? "Pending"
                : "Paid";
        const buyer = await Buyer.findById(req.session.user._id);

        // =========================
        // BUY NOW
        // =========================
        if (req.session.buyNowProduct) {

            const product = await Product.findById(req.session.buyNowProduct);

            if (!product) {
                req.flash("error", "Product not found");
                return res.redirect("/api/products");
            }

            const order = new Order({
                buyer: buyer._id,
                items: [{
                    product: product._id,
                    quantity: 1
                }],
                totalAmount: product.price,
                paymentMethod,
                paymentStatus
            });

            await order.save();

            buyer.orders.push(order._id);
            await buyer.save();

            delete req.session.buyNowProduct;

            req.flash("success", "Order Placed Successfully");

            return res.redirect("/api/user/orders");
        }

        // =========================
        // CART CHECKOUT
        // =========================

        const cart = await Cart.findById(buyer.cart);

        if (!cart || cart.items.length === 0) {
            req.flash("error", "Your cart is empty");
            return res.redirect("/api/cart");
        }

        const products = await Product.find({
            _id: { $in: cart.items }
        });

        const total = products.reduce((sum, product) => sum + product.price, 0);

        const order = new Order({
            buyer: buyer._id,
            items: cart.items.map(productId => ({
                product: productId,
                quantity: 1
            })),
            totalAmount: total,
            paymentMethod,
            paymentStatus
        });

        await order.save();

        buyer.orders.push(order._id);
        await buyer.save();

        cart.items = [];
        await cart.save();

        req.flash("success", "Order Placed Successfully");

        return res.redirect("/api/user/orders");

    } catch (err) {

        console.log(err);

        req.flash("error", "Payment Failed");

        return res.redirect("/api/cart");
    }
});

module.exports = router;