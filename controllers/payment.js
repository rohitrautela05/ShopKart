const Order = require("../models/Order");
const Product = require("../models/Product");
const Cart = require("../models/Cart");
const Coupon = require("../models/Coupon");
const { Buyer, User } = require("../models/User");
const { asyncWrapper } = require("../utility/wrapAsync");
const { calculateOrderPricing } = require("../utility/pricing");
const mongoose = require("mongoose");
const crypto = require("crypto");
const notificationService = require("../utility/notifications");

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

// Helper: Collect raw checkout items from session (Buy Now) or Cart
async function getRawCheckoutItems(req, buyer) {
    let rawItems = [];
    let isBuyNow = false;

    if (req.session.buyNowProduct) {
        isBuyNow = true;
        const buyNowData = req.session.buyNowProduct;
        const prodId = buyNowData.productId || buyNowData;

        if (prodId && mongoose.Types.ObjectId.isValid(prodId)) {
            const product = await Product.findById(prodId);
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

    return { rawItems, isBuyNow };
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

    const { rawItems, isBuyNow } = await getRawCheckoutItems(req, buyer);

    if (rawItems.length === 0) {
        delete req.session.appliedCoupon;
        req.flash("error", "Your checkout is empty. Please add items to your cart.");
        return res.redirect("/api/cart");
    }

    // Verify stock availability
    for (const it of rawItems) {
        if (it.product.stock <= 0 || it.product.stock < it.quantity) {
            req.flash("error", `Item "${it.product.title}" exceeds available stock (Only ${it.product.stock} available). Please adjust quantity.`);
            return res.redirect(isBuyNow ? `/api/products/${it.product._id}` : "/api/cart");
        }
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
        req.flash("error", `Coupon "${invalidCode}" was removed: ${pricing.couponError}`);
        pricing = await calculateOrderPricing({
            items: rawItems,
            couponCode: null,
            userId: buyerId
        });
    }

    // Generate single-use idempotency orderToken
    const orderToken = crypto.randomBytes(16).toString("hex");
    req.session.orderToken = orderToken;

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

    const rawCode = (req.body.couponCode || req.body.code || "").trim();
    if (!rawCode) {
        if (isJson) return res.status(400).json({ success: false, message: "Please enter a coupon code." });
        req.flash("error", "Please enter a coupon code.");
        return res.redirect("/api/payment");
    }

    const { rawItems } = await getRawCheckoutItems(req, buyer);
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

    let appliedCouponDoc = null;
    const decrementedProducts = [];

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
        const { rawItems, isBuyNow } = await getRawCheckoutItems(req, buyer);

        if (rawItems.length === 0) {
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

        // Check fresh stock for all items
        for (let item of pricing.items) {
            const freshProduct = await Product.findById(item.productId);
            if (!freshProduct) {
                req.flash("error", `Product "${item.title}" is no longer available.`);
                return res.redirect("/api/cart");
            }

            if (freshProduct.stock < item.quantity) {
                req.flash("error", `Insufficient stock for "${freshProduct.title}". Only ${freshProduct.stock} available.`);
                return res.redirect("/api/cart");
            }
        }

        // --- 3. Atomically Reserve Coupon Usage if Applied ---
        if (pricing.coupon) {
            appliedCouponDoc = await Coupon.findOneAndUpdate(
                {
                    _id: pricing.coupon.id,
                    active: true,
                    $or: [
                        { usageLimit: null },
                        { $expr: { $lt: ["$usedCount", "$usageLimit"] } }
                    ]
                },
                {
                    $inc: { usedCount: 1 },
                    $push: {
                        usedBy: {
                            user: buyer._id,
                            usedAt: new Date()
                        }
                    }
                },
                { new: true }
            );

            if (!appliedCouponDoc) {
                delete req.session.appliedCoupon;
                req.flash("error", "The applied coupon has just reached its usage limit. Please complete checkout without it.");
                return res.redirect("/api/payment");
            }
        }

        const serverTotal = pricing.finalTotal;

        // --- 4. Validate and Snapshot Shipping Address ---
        const shippingAddress = extractShippingAddress(req, buyer);
        if (!shippingAddress || !shippingAddress.name || !shippingAddress.address || !shippingAddress.city || !shippingAddress.zip_code) {
            // Roll back coupon reservation
            if (appliedCouponDoc) {
                await Coupon.findByIdAndUpdate(appliedCouponDoc._id, {
                    $inc: { usedCount: -1 },
                    $pull: { usedBy: { user: buyer._id } }
                });
            }
            req.flash("error", "Please provide a complete shipping address.");
            return res.redirect("/api/payment");
        }

        if (req.body.saveAddress === "on" && !req.body.addressId) {
            buyer.addresses = buyer.addresses || [];
            buyer.addresses.push(shippingAddress);
            await buyer.save();
        }

        // --- 5. Validate Payment Method Whitelist ---
        const allowedMethods = ["Card", "Credit Card", "Debit Card", "UPI", "EMI", "Cash on Delivery", "COD"];
        const rawPaymentMethod = req.body.paymentMethod;

        if (!rawPaymentMethod || !allowedMethods.includes(rawPaymentMethod)) {
            if (appliedCouponDoc) {
                await Coupon.findByIdAndUpdate(appliedCouponDoc._id, {
                    $inc: { usedCount: -1 },
                    $pull: { usedBy: { user: buyer._id } }
                });
            }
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
                if (appliedCouponDoc) {
                    await Coupon.findByIdAndUpdate(appliedCouponDoc._id, {
                        $inc: { usedCount: -1 },
                        $pull: { usedBy: { user: buyer._id } }
                    });
                }
                return res.status(400).render("payment/failure.ejs", {
                    reason: "Invalid Card Number: Demo card must be 16 numeric digits.",
                    totalAmount: serverTotal
                });
            }

            if (!cardHolder) {
                if (appliedCouponDoc) {
                    await Coupon.findByIdAndUpdate(appliedCouponDoc._id, {
                        $inc: { usedCount: -1 },
                        $pull: { usedBy: { user: buyer._id } }
                    });
                }
                return res.status(400).render("payment/failure.ejs", {
                    reason: "Cardholder name is required.",
                    totalAmount: serverTotal
                });
            }

            if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(cardExpiry)) {
                if (appliedCouponDoc) {
                    await Coupon.findByIdAndUpdate(appliedCouponDoc._id, {
                        $inc: { usedCount: -1 },
                        $pull: { usedBy: { user: buyer._id } }
                    });
                }
                return res.status(400).render("payment/failure.ejs", {
                    reason: "Invalid Expiry Date: Format must be MM/YY.",
                    totalAmount: serverTotal
                });
            }

            if (!/^\d{3,4}$/.test(cardCvv)) {
                if (appliedCouponDoc) {
                    await Coupon.findByIdAndUpdate(appliedCouponDoc._id, {
                        $inc: { usedCount: -1 },
                        $pull: { usedBy: { user: buyer._id } }
                    });
                }
                return res.status(400).render("payment/failure.ejs", {
                    reason: "Invalid CVV: Must be 3 or 4 digits.",
                    totalAmount: serverTotal
                });
            }

            // Deterministic Demo Rule: Cards ending in 0000 or CVV 000 simulate failure
            if (cardNumber.endsWith("0000") || cardCvv === "000") {
                if (appliedCouponDoc) {
                    await Coupon.findByIdAndUpdate(appliedCouponDoc._id, {
                        $inc: { usedCount: -1 },
                        $pull: { usedBy: { user: buyer._id } }
                    });
                }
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
                if (appliedCouponDoc) {
                    await Coupon.findByIdAndUpdate(appliedCouponDoc._id, {
                        $inc: { usedCount: -1 },
                        $pull: { usedBy: { user: buyer._id } }
                    });
                }
                return res.status(400).render("payment/failure.ejs", {
                    reason: "Invalid UPI ID: Must be in format username@bank (e.g., demo@okhdfcbank).",
                    totalAmount: serverTotal
                });
            }

            // Deterministic Failure Rule
            if (upiId.toLowerCase().includes("fail") || upiId.toLowerCase().includes("decline")) {
                if (appliedCouponDoc) {
                    await Coupon.findByIdAndUpdate(appliedCouponDoc._id, {
                        $inc: { usedCount: -1 },
                        $pull: { usedBy: { user: buyer._id } }
                    });
                }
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
                if (appliedCouponDoc) {
                    await Coupon.findByIdAndUpdate(appliedCouponDoc._id, {
                        $inc: { usedCount: -1 },
                        $pull: { usedBy: { user: buyer._id } }
                    });
                }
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

        // --- 6. Atomically Decrement Inventory at Database Level ---
        let atomicStockFailure = null;

        for (let item of pricing.items) {
            const updatedProduct = await Product.findOneAndUpdate(
                { _id: item.productId, stock: { $gte: item.quantity } },
                { $inc: { stock: -item.quantity, sold: item.quantity } },
                { new: true }
            );

            if (!updatedProduct) {
                atomicStockFailure = `Insufficient stock for "${item.title}". It may have just been purchased by another customer.`;
                break;
            }

            decrementedProducts.push({
                productId: item.productId,
                quantity: item.quantity
            });
        }

        if (atomicStockFailure) {
            // Roll back decremented stock
            for (let rollback of decrementedProducts) {
                await Product.findByIdAndUpdate(rollback.productId, {
                    $inc: { stock: rollback.quantity, sold: -rollback.quantity }
                });
            }
            // Roll back coupon usage
            if (appliedCouponDoc) {
                await Coupon.findByIdAndUpdate(appliedCouponDoc._id, {
                    $inc: { usedCount: -1 },
                    $pull: { usedBy: { user: buyer._id } }
                });
            }
            req.flash("error", atomicStockFailure);
            return res.redirect("/api/cart");
        }

        // --- 7. Persist Order Snapshot with Pricing & Coupon Details ---
        const order = new Order({
            buyer: buyer._id,
            items: pricing.items.map(it => ({
                product: it.productId,
                quantity: it.quantity,
                price: it.effectivePrice,
                originalPrice: it.originalPrice
            })),
            originalAmount: pricing.originalTotal,
            productDiscountAmount: pricing.productDiscountTotal,
            subtotalAmount: pricing.subtotal,
            coupon: {
                code: pricing.couponCode || null,
                discount: pricing.couponDiscount || 0
            },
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
            // Roll back decremented stock
            for (let rollback of decrementedProducts) {
                await Product.findByIdAndUpdate(rollback.productId, {
                    $inc: { stock: rollback.quantity, sold: -rollback.quantity }
                });
            }
            // Roll back coupon usage
            if (appliedCouponDoc) {
                await Coupon.findByIdAndUpdate(appliedCouponDoc._id, {
                    $inc: { usedCount: -1 },
                    $pull: { usedBy: { user: buyer._id } }
                });
            }
            throw orderSaveErr;
        }

        // Link order to coupon record
        if (appliedCouponDoc) {
            await Coupon.updateOne(
                { _id: appliedCouponDoc._id, "usedBy.user": buyer._id },
                { $set: { "usedBy.$.order": order._id } }
            );
        }

        // Record in buyer's order history
        buyer.orders = buyer.orders || [];
        buyer.orders.push(order._id);
        await buyer.save();

        // --- Phase 10: In-App Notifications for Order Placement ---
        if (mongoose.connection.readyState === 1) {
            try {
            const shortOrderId = String(order._id).slice(-8);

            // 1. Notify Buyer
            await notificationService.createNotification({
                recipient: buyer._id,
                type: "ORDER_PLACED",
                title: `Order Placed Successfully (#${shortOrderId})`,
                message: `Thank you for your order! Your purchase of ${order.items.length} item(s) totaling ₹${order.totalAmount.toLocaleString('en-IN')} has been placed.`,
                link: "/api/user/orders",
                relatedOrder: order._id
            });

            // 2. Fetch product details with owners for seller notifications & low stock checks
            const itemProductIds = pricing.items.map(i => i.productId);
            const orderedProducts = await Product.find({ _id: { $in: itemProductIds } }).select("_id title owner stock").lean();
            const productMap = new Map(orderedProducts.map(p => [p._id.toString(), p]));

            // Group by seller
            const sellerItemsMap = new Map();
            for (const item of pricing.items) {
                const prod = productMap.get(item.productId.toString());
                if (prod && prod.owner) {
                    const ownerStr = prod.owner.toString();
                    if (!sellerItemsMap.has(ownerStr)) {
                        sellerItemsMap.set(ownerStr, []);
                    }
                    sellerItemsMap.get(ownerStr).push({
                        title: prod.title,
                        quantity: item.quantity,
                        subtotal: (item.effectivePrice || 0) * item.quantity,
                        stock: prod.stock,
                        productId: prod._id
                    });
                }
            }

            // Notify each seller
            for (const [sellerId, sItems] of sellerItemsMap.entries()) {
                const sellerTotal = sItems.reduce((acc, it) => acc + it.subtotal, 0);
                await notificationService.createNotification({
                    recipient: sellerId,
                    type: "NEW_SELLER_ORDER",
                    title: `New Order Received (#${shortOrderId})`,
                    message: `You have received a new order for ${sItems.length} product(s) totaling ₹${sellerTotal.toLocaleString('en-IN')}.`,
                    link: "/api/seller/customers",
                    relatedOrder: order._id
                });

                // Low stock alerts: check if stock <= 5 and previous stock was > 5
                for (const sItem of sItems) {
                    const previousStock = sItem.stock + sItem.quantity;
                    if (sItem.stock <= 5 && previousStock > 5) {
                        await notificationService.createNotification({
                            recipient: sellerId,
                            type: "LOW_STOCK",
                            title: `Low Stock Alert: ${sItem.title}`,
                            message: `"${sItem.title}" has reached a low stock level (${sItem.stock} units left). Please replenish your inventory.`,
                            link: "/api/seller/products",
                            relatedProduct: sItem.productId
                        });
                    }
                }
            }

            // 3. Notify Admins
            await notificationService.notifyAdmins({
                type: "ORDER_PLACED",
                title: `New Order Placed (#${shortOrderId})`,
                message: `Order #${shortOrderId} for ₹${order.totalAmount.toLocaleString('en-IN')} placed by ${buyer.name || buyer.username}.`,
                link: `/api/admin/orders/${order._id}`,
                relatedOrder: order._id
            });
        } catch (notifErr) {
                console.error("[NOTIFICATION FAILURE] Order placement notifications error:", notifErr.message);
            }
        }

        // --- 8. Clean Up Cart or Buy Now Session Only After Success ---
        delete req.session.appliedCoupon;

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