const express = require("express");
const router = express.Router();
const Product = require("../models/Product");
const Order = require("../models/Order");
const { Buyer } = require("../models/User");
const Cart = require("../models/Cart");

// 1. Render Payment Page (Handles Total Amount Calculation for Both Cart & Buy Now)
router.get("/", async (req, res) => {
    try {
        const buyer = await Buyer.findById(req.session.user._id);
        let totalAmount = 0;

        // Check if it's a Buy Now flow
        if (req.session.buyNowProduct) {
            const product = await Product.findById(req.session.buyNowProduct);
            if (product) {
                totalAmount = (product.discountPercentage > 0 && product.discountPrice) ? product.discountPrice : product.price;
            }
        } 
        // Otherwise, calculate from Cart
        else if (buyer && buyer.cart) {
            const cart = await Cart.findById(buyer.cart).populate("items");
            if (cart && cart.items.length > 0) {
                for (let product of cart.items) {
                    let effectivePrice = (product.discountPercentage > 0 && product.discountPrice) ? product.discountPrice : product.price;
                    totalAmount += effectivePrice;
                }
            }
        }

        res.render("payment/payment", { totalAmount });
    } catch (err) {
        console.log(err);
        res.render("payment/payment", { totalAmount: 0 });
    }
});

// 2. Buy Now Route Trigger
router.get("/buy/:id", async (req, res) => {
    req.session.buyNowProduct = req.params.id;
    res.redirect("/api/payment");
});

// 3. Process Payment, Update Stock & Sold Counts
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

            if (product.stock <= 0) {
                req.flash("error", "Product is out of stock");
                return res.redirect(`/api/products/${product._id}`);
            }

            const effectivePrice = (product.discountPercentage > 0 && product.discountPrice) ? product.discountPrice : product.price;

            const order = new Order({
                buyer: buyer._id,
                items: [{
                    product: product._id,
                    quantity: 1,
                    price: effectivePrice
                }],
                totalAmount: effectivePrice,
                paymentMethod,
                paymentStatus
            });

            await order.save();

            // --- REDUCE STOCK & INCREASE SOLD ---
            product.stock -= 1;
            product.sold = (product.sold || 0) + 1;
            await product.save();

            buyer.orders.push(order._id);
            await buyer.save();

            delete req.session.buyNowProduct;

            req.flash("success", "Order Placed Successfully");
            return res.redirect("/api/user/orders");
        }

        // =========================
        // CART CHECKOUT
        // =========================
        const cart = await Cart.findById(buyer.cart).populate("items");

        if (!cart || cart.items.length === 0) {
            req.flash("error", "Your cart is empty");
            return res.redirect("/api/cart");
        }

        let orderItems = [];
        let totalAmount = 0;

        for (let product of cart.items) {
            if (product.stock <= 0) {
                req.flash("error", `Sorry, ${product.title} is out of stock.`);
                return res.redirect("/api/cart");
            }

            const effectivePrice = (product.discountPercentage > 0 && product.discountPrice) ? product.discountPrice : product.price;

            orderItems.push({
                product: product._id,
                quantity: 1,
                price: effectivePrice
            });

            totalAmount += effectivePrice;

            // --- REDUCE STOCK & INCREASE SOLD ---
            product.stock -= 1;
            product.sold = (product.sold || 0) + 1;
            await product.save();
        }

        const order = new Order({
            buyer: buyer._id,
            items: orderItems,
            totalAmount: totalAmount,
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