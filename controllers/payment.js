const Order = require("../models/Order");
const Product = require("../models/Product");
const { startAttempt, placeOrder, CheckoutError } = require("../services/checkout");
const { Buyer, User } = require("../models/User");
const { asyncWrapper } = require("../utility/wrapAsync");
const { calculateOrderPricing } = require("../utility/pricing");
const mongoose = require("mongoose");
const crypto = require("crypto");


// Helper: Normalize shipping address from request
function extractShippingAddress(req, buyer) {
    const { addressId, shippingName, shippingAddress, shippingCity, shippingState, shippingZip, shippingCountry, shippingPhone } = req.body;

    // 1. If buyer selected an existing saved address
    if (addressId && buyer.addresses && buyer.addresses.length > 0) {
        const matched = buyer.addresses.find(addr => String(addr._id) === String(addressId));
        if (matched) {
            return {
                name: matched.name,
                address: matched.address,
                city: matched.city,
                state: matched.state,
                zip_code: matched.zip_code,
                country: matched.country || "India",
                mobile_number: matched.mobile_number
            };
        }
    }

    if (addressId) return null;
    // 2. Otherwise use entered manual fields
    if (shippingName && shippingAddress && shippingCity && shippingState && /^[1-9][0-9]{5}$/.test(String(shippingZip)) && (!shippingPhone || /^[0-9]{10}$/.test(String(shippingPhone)))) {
        return {
            name: String(shippingName).trim(),
            address: String(shippingAddress).trim(),
            city: String(shippingCity).trim(),
            state: String(shippingState).trim(),
            zip_code: Number(shippingZip),
            country: shippingCountry ? String(shippingCountry).trim() : "India",
            mobile_number: shippingPhone ? Number(shippingPhone) : undefined
        };
    }

    // Never substitute another address for an incomplete selection.
    return null;
}

// Helper: Collect raw checkout items from session (Buy Now) or Cart
async function getRawCheckoutItems(req, buyer) {
    let rawItems = [];
    let isBuyNow = false;

    if (req.session.buyNowProduct) {
        isBuyNow = true;
        const buyNowData = req.session.buyNowProduct;
        const prodId = buyNowData.productId || buyNowData;

        if (prodId && mongoose.Types.ObjectId.isValid(prodId)) {
            const product = await Product.findOne({_id:prodId,archivedAt:null});
            if (product) {
                const quantity = Math.max(1, parseInt(buyNowData.quantity, 10) || 1);
                rawItems.push({ product, quantity });
            }
        }
    } else if (buyer.cart) {
        const cartItems = Array.isArray(buyer.cart) ? buyer.cart : (buyer.cart.items || []);
        for (let item of cartItems) {
            if (item.product && item.product._id) {
                const quantity = Math.max(1, parseInt(item.quantity, 10) || 1);
                rawItems.push({ product: item.product, quantity });
            }
        }
    }

    const stale = isBuyNow ? !rawItems.length : rawItems.length !== (buyer.cart?.items?.length || 0);
    const unavailable = stale || rawItems.some(({product,quantity}) => product.archivedAt || quantity > 10 || quantity > product.stock);
    return { rawItems, isBuyNow, unavailable };
}

// 1. Render Checkout Page (Supports both Cart & Buy Now)
module.exports.renderCheckoutPage = asyncWrapper(async (req, res) => {
    const buyerId = req.session.user._id;
    const buyer = await Buyer.findById(buyerId).populate({
        path: "cart",
        populate: { path: "items.product" }
    });

    if (!buyer) {
        req.flash("error", "Buyer account not found.");
        return res.redirect("/api/products");
    }

    const { rawItems, isBuyNow, unavailable } = await getRawCheckoutItems(req, buyer);
    if (unavailable) {
        delete req.session.buyNowProduct;
        delete req.session.appliedCoupon;
        req.flash("error", "Some items are unavailable or exceed stock. Review your items before checkout.");
        return res.redirect(isBuyNow ? "/api/products" : "/api/cart");
    }

    if (rawItems.length === 0) {
        delete req.session.appliedCoupon;
        req.flash("error", "Your checkout is empty. Please add items to your cart.");
        return res.redirect("/api/cart");
    }

    // Calculate pricing including applied coupon if present in session
    let pricing = await calculateOrderPricing({
        items: rawItems,
        couponCode: req.session.appliedCoupon || null,
        userId: buyerId
    });

    // If applied coupon is no longer valid, alert buyer and recalculate without coupon
    if (req.session.appliedCoupon && pricing.couponError) {
        const invalidCode = req.session.appliedCoupon;
        delete req.session.appliedCoupon;
        res.locals.error.push("Coupon " + invalidCode + " was removed. " + pricing.couponError);
        pricing = await calculateOrderPricing({
            items: rawItems,
            couponCode: null,
            userId: buyerId
        });
    }

    // Generate single-use idempotency orderToken
    const orderToken = crypto.randomBytes(16).toString("hex");
    await startAttempt(orderToken, buyerId, isBuyNow, pricing);

    res.render("payment/checkout.ejs", {
        items: pricing.items,
        originalTotal: pricing.originalTotal,
        productDiscount: pricing.productDiscountTotal,
        totalDiscount: pricing.productDiscountTotal, // backward compatibility
        subtotal: pricing.subtotal,
        appliedCoupon: pricing.coupon,
        couponDiscount: pricing.couponDiscount,
        finalTotal: pricing.finalTotal,
        savedAddresses: buyer.addresses || [],
        isBuyNow,
        buyer,
        orderToken
    });
});

// 2. Buy Now Trigger
module.exports.buyNow = asyncWrapper(async (req, res) => {
    const { id } = req.params;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        req.flash("error", "Invalid product ID");
        return res.redirect("/api/products");
    }

    const product = await Product.findOne({_id:id,archivedAt:null});
    if (!product) {
        req.flash("error", "Product not found");
        return res.redirect("/api/products");
    }

    if (product.stock <= 0) {
        req.flash("error", "Product is out of stock.");
        return res.redirect(`/api/products/${id}`);
    }

    const quantity = Number(req.body?.quantity ?? 1);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > Math.min(product.stock,10)) {
        req.flash("error", "Choose a quantity between 1 and " + Math.min(product.stock,10) + ".");
        return res.redirect("/api/products/"+id);
    }

    req.session.buyNowProduct = {
        productId: product._id.toString(),
        quantity: quantity
    };

    return res.redirect("/api/payment");
});

// 3. Apply Coupon
module.exports.applyCoupon = asyncWrapper(async (req, res) => {
    const isJson = req.xhr || (req.headers.accept && req.headers.accept.includes("json"));
    const buyerId = (req.user && req.user._id) || (req.session.user && req.session.user._id);
    const buyer = await Buyer.findById(buyerId).populate({
        path: "cart",
        populate: { path: "items.product" }
    });

    if (!buyer) {
        if (isJson) return res.status(404).json({ success: false, message: "Buyer account not found." });
        req.flash("error", "Buyer account not found.");
        return res.redirect("/api/products");
    }

    const code = req.body.couponCode || req.body.code;
    const rawCode = typeof code === "string" ? code.trim() : "";
    if (!rawCode) {
        if (isJson) return res.status(400).json({ success: false, message: "Please enter a coupon code." });
        req.flash("error", "Please enter a coupon code.");
        return res.redirect("/api/payment");
    }

    const { rawItems, unavailable } = await getRawCheckoutItems(req, buyer);
    if (unavailable) {
        const message = "Review unavailable items before applying a coupon.";
        if (isJson) return res.status(409).json({success:false,message});
        req.flash("error", message);
        return res.redirect("/api/cart");
    }
    if (rawItems.length === 0) {
        if (isJson) return res.status(400).json({ success: false, message: "Your checkout is empty. Please add items before applying a coupon." });
        req.flash("error", "Your checkout is empty. Please add items before applying a coupon.");
        return res.redirect("/api/cart");
    }

    const pricing = await calculateOrderPricing({
        items: rawItems,
        couponCode: rawCode,
        userId: buyerId
    });

    if (pricing.couponError) {
        if (isJson) return res.status(400).json({ success: false, message: pricing.couponError });
        req.flash("error", pricing.couponError);
        return res.redirect("/api/payment");
    }

    if (!pricing.coupon) {
        if (isJson) return res.status(400).json({ success: false, message: "Invalid or unrecognized coupon code." });
        req.flash("error", "Invalid or unrecognized coupon code.");
        return res.redirect("/api/payment");
    }

    req.session.appliedCoupon = pricing.couponCode;
    const msg = `Coupon "${pricing.couponCode}" applied successfully! You saved ₹${pricing.couponDiscount.toLocaleString('en-IN')}.`;
    if (isJson) {
        return res.json({ success: true, message: msg, pricing });
    }
    req.flash("success", msg);
    return res.redirect("/api/payment");
});

// 4. Remove Coupon
module.exports.removeCoupon = asyncWrapper(async (req, res) => {
    const isJson = req.xhr || (req.headers.accept && req.headers.accept.includes("json"));
    delete req.session.appliedCoupon;
    const msg = "Coupon removed from your order.";
    if (isJson) {
        return res.json({ success: true, message: msg });
    }
    req.flash("success", msg);
    return res.redirect("/api/payment");
});

// 5. Process Simulated Payment & Create Order
module.exports.processPayment = asyncWrapper(async (req, res) => {
    const buyerId = req.session.user._id;

    const token = req.body.orderToken;
    if (typeof token !== "string" || !token) return res.redirect("/api/payment");
    // A previous response may have been lost after commit, even when the cart is now empty.
    const receipt = () => Order.findOne({ buyer: buyerId, checkoutToken:token }).select("_id").lean();
    const prior = await receipt();
    if (prior) return res.redirect("/api/payment/confirmation/" + prior._id);
    const buyer = await Buyer.findById(buyerId).populate({
        path: "cart",
        populate: { path: "items.product" }
    });

    if (!buyer) {
        req.flash("error", "Buyer account not found");
        return res.redirect("/api/products");
    }

    // --- 1. Identify Items to Purchase ---
    const { rawItems, isBuyNow, unavailable } = await getRawCheckoutItems(req, buyer);
    if (unavailable) {
        delete req.session.buyNowProduct;
        delete req.session.appliedCoupon;
        req.flash("error", "Some items are unavailable or exceed stock. Review your items before checkout.");
        return res.redirect(isBuyNow ? "/api/products" : "/api/cart");
    }

    if (rawItems.length === 0) {
        const completed = await receipt();
        if (completed) return res.redirect("/api/payment/confirmation/" + completed._id);
        req.flash("error", "Your cart is empty.");
        return res.redirect("/api/cart");
    }

    // --- 2. Calculate Server Total Authoritatively via Pricing Engine ---
    const pricing = await calculateOrderPricing({
        items: rawItems,
        couponCode: req.session.appliedCoupon || null,
        userId: buyerId
    });

    if (!pricing.valid) {
        req.flash("error", pricing.error || "Order pricing calculation failed.");
        return res.redirect("/api/cart");
    }

    if (pricing.couponError) {
        delete req.session.appliedCoupon;
        req.flash("error", pricing.couponError + " Please confirm the updated total.");
        return res.redirect("/api/payment");
    }
    const serverTotal = pricing.finalTotal;

    // --- 4. Validate and Snapshot Shipping Address ---
    const shippingAddress = extractShippingAddress(req, buyer);
    if (!shippingAddress || !shippingAddress.name || !shippingAddress.address || !shippingAddress.city || !shippingAddress.state || !shippingAddress.zip_code) {
        req.flash("error", "Please provide a complete shipping address.");
        return res.redirect("/api/payment");
    }

    // --- 5. Validate Payment Method Whitelist ---
    const allowedMethods = ["Card", "Credit Card", "Debit Card", "UPI", "EMI", "Cash on Delivery", "COD"];
    const rawPaymentMethod = req.body.paymentMethod;

    if (!rawPaymentMethod || !allowedMethods.includes(rawPaymentMethod)) {
        return res.status(400).render("payment/failure.ejs", {
            reason: "Invalid or unsupported payment method selected.",
            totalAmount: serverTotal
        });
    }

    const paymentMethod = (rawPaymentMethod === "COD" || rawPaymentMethod === "Cash on Delivery")
        ? "Cash on Delivery"
        : (rawPaymentMethod === "Credit Card" || rawPaymentMethod === "Debit Card")
            ? "Card"
            : rawPaymentMethod;

    let paymentStatus = "Pending";
    let transactionId = null;
    let maskedCard = null;
    let emiDuration = null;
    let emiMonthlyAmount = null;

    // CARD SIMULATION
    if (paymentMethod === "Card") {
        const cardNumber = String(req.body.cardNumber || "").replace(/[\s-]/g, "");
        const cardHolder = String(req.body.cardHolder || "").trim();
        const cardExpiry = String(req.body.cardExpiry || "").trim();
        const cardCvv = String(req.body.cardCvv || "").trim();

        if (!cardNumber || !/^\d{16}$/.test(cardNumber)) {
            return res.status(400).render("payment/failure.ejs", {
                reason: "Invalid Card Number: Demo card must be 16 numeric digits.",
                totalAmount: serverTotal
            });
        }

        if (!cardHolder) {
            return res.status(400).render("payment/failure.ejs", {
                reason: "Cardholder name is required.",
                totalAmount: serverTotal
            });
        }

        if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(cardExpiry)) {
            return res.status(400).render("payment/failure.ejs", {
                reason: "Invalid Expiry Date: Format must be MM/YY.",
                totalAmount: serverTotal
            });
        }

        if (!/^\d{3,4}$/.test(cardCvv)) {
            return res.status(400).render("payment/failure.ejs", {
                reason: "Invalid CVV: Must be 3 or 4 digits.",
                totalAmount: serverTotal
            });
        }

        // Deterministic Demo Rule: Cards ending in 0000 or CVV 000 simulate failure
        if (cardNumber.endsWith("0000") || cardCvv === "000") {
            return res.status(402).render("payment/failure.ejs", {
                reason: "Simulated Card Decline: Demo test card ending in 0000 was declined by issuer.",
                totalAmount: serverTotal
            });
        }

        paymentStatus = "Paid";
        maskedCard = `**** **** **** ${cardNumber.slice(-4)}`;
        transactionId = `TXN_CARD_${Date.now()}_${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    }

    // UPI SIMULATION
    else if (paymentMethod === "UPI") {
        const upiId = String(req.body.upiId || "").trim();

        if (!upiId || !/^[\w.\-_]{2,256}@[a-zA-Z]{2,64}$/.test(upiId)) {
            return res.status(400).render("payment/failure.ejs", {
                reason: "Invalid UPI ID: Must be in format username@bank (e.g., demo@okhdfcbank).",
                totalAmount: serverTotal
            });
        }

        // Deterministic Failure Rule
        if (upiId.toLowerCase().includes("fail") || upiId.toLowerCase().includes("decline")) {
            return res.status(402).render("payment/failure.ejs", {
                reason: "Simulated UPI Failure: Bank rejected demo transaction for requested handle.",
                totalAmount: serverTotal
            });
        }

        paymentStatus = "Paid";
        transactionId = `TXN_UPI_${Date.now()}_${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    }

    // EMI SIMULATION
    else if (paymentMethod === "EMI") {
        const duration = parseInt(req.body.emiDuration, 10);
        if (![3, 6, 9, 12].includes(duration)) {
            return res.status(400).render("payment/failure.ejs", {
                reason: "Invalid EMI tenure selected. Choose 3, 6, 9, or 12 months.",
                totalAmount: serverTotal
            });
        }

        emiDuration = duration;
        emiMonthlyAmount = Math.round((serverTotal / duration) * 100) / 100;
        paymentStatus = "Paid";
        transactionId = `TXN_EMI_${Date.now()}_${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    }

    // CASH ON DELIVERY (COD)
    else {
        paymentStatus = "Pending";
        transactionId = `COD_REF_${Date.now()}_${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    }

    let order;
    try {
        order = await placeOrder({ token, buyerId, pricing, isBuyNow,
            saveAddress: req.body.saveAddress === "on" && !req.body.addressId,
            details: { shippingAddress, paymentMethod, paymentStatus, transactionId,
                maskedCard, emiDuration, emiMonthlyAmount }
        });
    } catch (error) {
        const committed = await receipt();
        if (committed) return res.redirect("/api/payment/confirmation/" + committed._id);
        if (!(error instanceof CheckoutError)) throw error;
        req.flash("error", error.message);
        return res.redirect("/api/payment");
    }

    // The order, cart, coupon and in-app messages have committed together.
    delete req.session.appliedCoupon;

    if (isBuyNow) {
        delete req.session.buyNowProduct;
    }
    return res.redirect(`/api/payment/confirmation/${order._id}`);
});

// 6. Order Confirmation Page (With Strict Authorization)
module.exports.renderConfirmationPage = asyncWrapper(async (req, res) => {
    const { orderId } = req.params;

    if (!orderId || !mongoose.Types.ObjectId.isValid(orderId)) {
        req.flash("error", "Invalid order reference");
        return res.redirect("/api/products");
    }

    const order = await Order.findById(orderId).populate("items.product");
    if (!order) {
        req.flash("error", "Order not found");
        return res.redirect("/api/products");
    }

    const currUserId = req.session.user._id.toString();
    const isBuyerOwner = order.buyer && order.buyer.toString() === currUserId;
    const isAdmin = req.session.user.role === "admin";

    if (!isBuyerOwner && !isAdmin) {
        req.flash("error", "Unauthorized: You do not have permission to view this order.");
        return res.redirect("/api/products");
    }

    res.render("payment/confirmation.ejs", { order });
});
