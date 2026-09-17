const Order = require("../models/Order");
const Product = require("../models/Product");
const Cart = require("../models/Cart");
const { Buyer, User } = require("../models/User");
const { asyncWrapper } = require("../utility/wrapAsync");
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

    // 2. Otherwise use entered manual fields
    if (shippingName && shippingAddress && shippingCity && shippingState && shippingZip) {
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

    // 3. Fallback to buyer's first saved address if available
    if (buyer.addresses && buyer.addresses.length > 0) {
        const first = buyer.addresses[0];
        return {
            name: first.name,
            address: first.address,
            city: first.city,
            state: first.state,
            zip_code: first.zip_code,
            country: first.country || "India",
            mobile_number: first.mobile_number
        };
    }

    return null;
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

    let checkoutItems = [];
    let isBuyNow = false;

    // A. Check for Buy Now in session
    if (req.session.buyNowProduct) {
        isBuyNow = true;
        const buyNowData = req.session.buyNowProduct;
        const prodId = buyNowData.productId || buyNowData;

        if (!prodId || !mongoose.Types.ObjectId.isValid(prodId)) {
            delete req.session.buyNowProduct;
            req.flash("error", "Invalid product reference.");
            return res.redirect("/api/products");
        }

        const product = await Product.findById(prodId);

        if (!product) {
            delete req.session.buyNowProduct;
            req.flash("error", "Selected product is no longer available.");
            return res.redirect("/api/products");
        }

        const quantity = Math.max(1, parseInt(buyNowData.quantity, 10) || 1);

        if (product.stock <= 0 || product.stock < quantity) {
            delete req.session.buyNowProduct;
            req.flash("error", `Product "${product.title}" has insufficient stock (Only ${product.stock} available).`);
            return res.redirect(`/api/products/${prodId}`);
        }

        const effectivePrice = (product.discountPercentage > 0 && product.discountPrice)
            ? product.discountPrice
            : product.price;

        checkoutItems.push({
            product: product,
            quantity: quantity,
            price: effectivePrice
        });
    } 
    // B. Check Cart items
    else if (buyer.cart && buyer.cart.items && buyer.cart.items.length > 0) {
        for (let item of buyer.cart.items) {
            const product = item.product;
            if (!product || !product._id) continue;

            const quantity = Math.max(1, parseInt(item.quantity, 10) || 1);

            // Stock check: if cart quantity exceeds current stock, warn user
            if (product.stock <= 0 || product.stock < quantity) {
                req.flash("error", `Item "${product.title}" exceeds available stock (Only ${product.stock} available). Please adjust cart quantity.`);
                return res.redirect("/api/cart");
            }

            const effectivePrice = (product.discountPercentage > 0 && product.discountPrice)
                ? product.discountPrice
                : product.price;

            checkoutItems.push({
                product: product,
                quantity: quantity,
                price: effectivePrice
            });
        }
    }

    if (checkoutItems.length === 0) {
        req.flash("error", "Your checkout is empty. Please add items to your cart.");
        return res.redirect("/api/cart");
    }

    // Calculate totals strictly server-side
    let originalTotal = 0;
    let finalTotal = 0;
    let totalDiscount = 0;

    for (let item of checkoutItems) {
        const origPrice = (item.product.price || 0) * item.quantity;
        const effPrice = item.price * item.quantity;

        originalTotal += origPrice;
        finalTotal += effPrice;
        if (origPrice > effPrice) {
            totalDiscount += (origPrice - effPrice);
        }
    }

    // Generate single-use idempotency orderToken
    const orderToken = crypto.randomBytes(16).toString("hex");
    req.session.orderToken = orderToken;

    res.render("payment/checkout.ejs", {
        items: checkoutItems,
        originalTotal,
        finalTotal,
        totalDiscount,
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

    const product = await Product.findById(id);
    if (!product) {
        req.flash("error", "Product not found");
        return res.redirect("/api/products");
    }

    if (product.stock <= 0) {
        req.flash("error", "Product is out of stock.");
        return res.redirect(`/api/products/${id}`);
    }

    const requestedQty = Math.max(1, parseInt((req.body && req.body.quantity) || req.query.quantity, 10) || 1);
    const quantity = Math.min(requestedQty, product.stock, 10);

    req.session.buyNowProduct = {
        productId: product._id.toString(),
        quantity: quantity
    };

    return res.redirect("/api/payment");
});

// 3. Process Simulated Payment & Create Order
module.exports.processPayment = asyncWrapper(async (req, res) => {
    const buyerId = req.session.user._id;

    // --- Idempotency & Concurrency Guards ---
    // A. Single-use Order Token check (prevents replay / back-button / refresh duplicates)
    const submittedToken = req.body.orderToken;
    if (!submittedToken || submittedToken !== req.session.orderToken) {
        req.flash("error", "This checkout session has expired or was already processed.");
        return res.redirect("/api/cart");
    }
    // Invalidate token immediately
    delete req.session.orderToken;

    // B. Session concurrency check
    if (req.session.paymentProcessing) {
        req.flash("error", "Your payment is already processing. Please do not submit repeatedly.");
        return res.redirect("/api/payment");
    }
    req.session.paymentProcessing = true;

    // C. Database-level atomic concurrency lock on Buyer
    const lockedBuyer = await Buyer.findOneAndUpdate(
        { _id: buyerId, orderProcessingLock: { $ne: true } },
        { $set: { orderProcessingLock: true } },
        { new: true }
    );

    if (!lockedBuyer) {
        delete req.session.paymentProcessing;
        req.flash("error", "An order is already being processed for your account. Please wait.");
        return res.redirect("/api/payment");
    }

    try {
        const buyer = await Buyer.findById(buyerId).populate({
            path: "cart",
            populate: { path: "items.product" }
        });

        if (!buyer) {
            req.flash("error", "Buyer account not found");
            return res.redirect("/api/products");
        }

        // --- 1. Identify Items to Purchase ---
        let purchaseItems = [];
        let isBuyNow = false;

        if (req.session.buyNowProduct) {
            isBuyNow = true;
            const buyNowData = req.session.buyNowProduct;
            const prodId = buyNowData.productId || buyNowData;

            if (!prodId || !mongoose.Types.ObjectId.isValid(prodId)) {
                delete req.session.buyNowProduct;
                req.flash("error", "Invalid product reference in session.");
                return res.redirect("/api/products");
            }

            const product = await Product.findById(prodId);
            if (!product) {
                delete req.session.buyNowProduct;
                req.flash("error", "Product is no longer available.");
                return res.redirect("/api/products");
            }

            const quantity = Math.max(1, parseInt(buyNowData.quantity, 10) || 1);
            purchaseItems.push({
                product: product,
                quantity: quantity
            });
        } else if (buyer.cart && buyer.cart.items && buyer.cart.items.length > 0) {
            for (let item of buyer.cart.items) {
                if (item.product && item.product._id) {
                    purchaseItems.push({
                        product: item.product,
                        quantity: Math.max(1, parseInt(item.quantity, 10) || 1)
                    });
                }
            }
        }

        if (purchaseItems.length === 0) {
            req.flash("error", "Your cart is empty.");
            return res.redirect("/api/cart");
        }

        // --- 2. Calculate Server Total & Verify Fresh Product Data ---
        let orderItems = [];
        let serverTotal = 0;

        for (let item of purchaseItems) {
            const freshProduct = await Product.findById(item.product._id);
            if (!freshProduct) {
                req.flash("error", "One of your selected products is no longer available.");
                return res.redirect("/api/cart");
            }

            if (freshProduct.stock < item.quantity) {
                req.flash("error", `Insufficient stock for "${freshProduct.title}". Only ${freshProduct.stock} available.`);
                return res.redirect("/api/cart");
            }

            const effectivePrice = (freshProduct.discountPercentage > 0 && freshProduct.discountPrice)
                ? freshProduct.discountPrice
                : freshProduct.price;

            orderItems.push({
                product: freshProduct._id,
                quantity: item.quantity,
                price: effectivePrice
            });

            serverTotal += (effectivePrice * item.quantity);
        }

        // --- 3. Validate and Snapshot Shipping Address ---
        const shippingAddress = extractShippingAddress(req, buyer);
        if (!shippingAddress || !shippingAddress.name || !shippingAddress.address || !shippingAddress.city || !shippingAddress.zip_code) {
            req.flash("error", "Please provide a complete shipping address.");
            return res.redirect("/api/payment");
        }

        if (req.body.saveAddress === "on" && !req.body.addressId) {
            buyer.addresses = buyer.addresses || [];
            buyer.addresses.push(shippingAddress);
            await buyer.save();
        }

        // --- 4. Validate Payment Method Whitelist ---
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

        // --- 5. Atomically Decrement Inventory at Database Level ---
        // Uses MongoDB conditional atomic updates: { stock: { $gte: quantity } }
        // This guarantees stock can NEVER become negative, and two concurrent
        // orders can NEVER purchase the same inventory.
        const decrementedProducts = [];
        let atomicStockFailure = null;

        for (let item of purchaseItems) {
            const updatedProduct = await Product.findOneAndUpdate(
                { _id: item.product._id, stock: { $gte: item.quantity } },
                { $inc: { stock: -item.quantity, sold: item.quantity } },
                { new: true }
            );

            if (!updatedProduct) {
                atomicStockFailure = `Insufficient stock for "${item.product.title}". It may have just been purchased by another customer.`;
                break;
            }

            decrementedProducts.push({
                productId: item.product._id,
                quantity: item.quantity
            });
        }

        if (atomicStockFailure) {
            // Roll back any products decremented so far in this attempt
            for (let rollback of decrementedProducts) {
                await Product.findByIdAndUpdate(rollback.productId, {
                    $inc: { stock: rollback.quantity, sold: -rollback.quantity }
                });
            }
            req.flash("error", atomicStockFailure);
            return res.redirect("/api/cart");
        }

        // --- 6. Persist Order Snapshot ---
        const order = new Order({
            buyer: buyer._id,
            items: orderItems,
            totalAmount: serverTotal,
            shippingAddress: shippingAddress,
            paymentMethod: paymentMethod,
            paymentStatus: paymentStatus,
            orderStatus: "Placed",
            transactionId: transactionId,
            maskedCard: maskedCard,
            emiDuration: emiDuration,
            emiMonthlyAmount: emiMonthlyAmount
        });

        try {
            await order.save();
        } catch (orderSaveErr) {
            // If order saving fails, roll back decremented stock immediately
            for (let rollback of decrementedProducts) {
                await Product.findByIdAndUpdate(rollback.productId, {
                    $inc: { stock: rollback.quantity, sold: -rollback.quantity }
                });
            }
            throw orderSaveErr;
        }

        buyer.orders = buyer.orders || [];
        buyer.orders.push(order._id);
        await buyer.save();

        // --- 7. Clean Up Cart or Buy Now Session Only After Success ---
        if (isBuyNow) {
            delete req.session.buyNowProduct;
        } else {
            if (buyer.cart) {
                await Cart.findByIdAndUpdate(buyer.cart._id || buyer.cart, { items: [] });
            }
        }

        return res.redirect(`/api/payment/confirmation/${order._id}`);
    } finally {
        // Always release database-level and session locks
        await Buyer.findByIdAndUpdate(buyerId, { $set: { orderProcessingLock: false } }).catch(() => {});
        delete req.session.paymentProcessing;
    }
});

// 4. Order Confirmation Page (With Strict Authorization)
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