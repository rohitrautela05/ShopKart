const Order = require("../models/Order");
const Product = require("../models/Product");
const User = require("../models/User");
const { asyncWrapper } = require("../utility/wrapAsync.js");

// 1. Render Payment Page with Total Amount
module.exports.renderPaymentPage = asyncWrapper(async (req, res) => {
    const buyerId = req.session.user._id;
    const buyer = await User.findById(buyerId).populate("cart.items");

    let totalAmount = 0;
    if (buyer && buyer.cart && buyer.cart.items) {
        for (let item of buyer.cart.items) {
            let effectivePrice = (item.discountPercentage > 0 && item.discountPrice) ? item.discountPrice : item.price;
            totalAmount += effectivePrice;
        }
    }

    res.render("payment/checkout.ejs", { totalAmount });
});

// 2. Process Payment, Create Order, Reduce Stock & Increase Sold
module.exports.processPayment = asyncWrapper(async (req, res) => {
    const buyerId = req.session.user._id;
    const { paymentMethod } = req.body;

    const buyer = await User.findById(buyerId).populate("cart.items");

    if (!buyer || !buyer.cart || buyer.cart.items.length === 0) {
        req.flash("error", "Your cart is empty or session expired.");
        return res.redirect("/api/cart");
    }

    let orderItems = [];
    let totalAmount = 0;

    for (let cartItem of buyer.cart.items) {
        let product = await Product.findById(cartItem._id || cartItem);
        if (!product) continue;

        let effectivePrice = (product.discountPercentage > 0 && product.discountPrice) ? product.discountPrice : product.price;
        let quantity = cartItem.quantity || 1;

        if (product.stock < quantity) {
            req.flash("error", `Sorry, ${product.title} is out of stock.`);
            return res.redirect("/api/cart");
        }

        orderItems.push({
            product: product._id,
            quantity: quantity,
            price: effectivePrice
        });

        totalAmount += effectivePrice * quantity;

        // --- DECREMENT STOCK & INCREMENT SOLD COUNTER ---
        product.stock -= quantity;
        product.sold = (product.sold || 0) + quantity;
        await product.save();
    }

    // Save the new order record
    let newOrder = new Order({
        buyer: buyerId,
        items: orderItems,
        totalAmount: totalAmount,
        paymentMethod: paymentMethod || "UPI",
        createdAt: new Date()
    });

    await newOrder.save();

    // Clear user cart after successful payment
    buyer.cart.items = [];
    await buyer.save();

    req.flash("success", "Payment successful! Order placed.");
    return res.redirect("/api/user/orders");
});