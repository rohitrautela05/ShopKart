const mongoose = require("mongoose");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");

/**
 * Authoritative Server-Side Pricing Engine
 * 
 * Enforces the strict pricing hierarchy:
 * 1. Product Original Base Price (DB authoritative)
 * 2. Product Discount (effectivePrice = discountPrice || basePrice - discount%)
 * 3. Cart/Buy Now Subtotal = Sum(effectivePrice * quantity)
 * 4. Coupon Discount = Evaluated against Subtotal (capped at maxDiscount and subtotal)
 * 5. Final Order Total = Max(0, Subtotal - CouponDiscount)
 * 
 * @param {Object} params
 * @param {Array} params.items - Array of item objects [{ product, quantity }]
 * @param {string} [params.couponCode] - Optional coupon code string
 * @param {string|ObjectId} [params.userId] - Optional current user ID for per-user limits
 * @param {Object} [params.options] - Optional flags (e.g. skipDbFetch for tests)
 * @returns {Promise<Object>} Pricing breakdown and validation status
 */
async function calculateOrderPricing({ items = [], couponCode = null, userId = null, couponDoc = null, options = {} }) {
    if (!Array.isArray(items) || items.length === 0) {
        return {
            valid: false,
            error: "No items provided for pricing calculation.",
            items: [],
            originalTotal: 0,
            productDiscountTotal: 0,
            subtotal: 0,
            coupon: null,
            couponCode: null,
            couponDiscount: 0,
            couponError: null,
            finalTotal: 0
        };
    }

    const processedItems = [];
    let originalTotal = 0;
    let subtotal = 0;

    for (const item of items) {
        if (!item) continue;
        const rawProd = item.product || item;
        const prodId = rawProd._id || (typeof rawProd === "string" ? rawProd : null);
        const quantity = Math.max(1, parseInt(item.quantity, 10) || 1);

        let productDoc = rawProd;
        if (!options.skipDbFetch && (!productDoc || typeof productDoc.price !== "number") && prodId && mongoose.Types.ObjectId.isValid(prodId)) {
            productDoc = await Product.findOne({_id:prodId,archivedAt:null}).session(options.session || null);
            if (!productDoc) {
                return {
                    valid: false,
                    error: `A selected product is no longer available.`,
                    missingProductId: prodId
                };
            }
        }

        if (!productDoc || productDoc.archivedAt || typeof productDoc !== "object" || !Number.isFinite(productDoc.price) || productDoc.price<0) {
            return {
                valid: false,
                error: "Invalid product data.",
                missingProductId: prodId
            };
        }

        const basePrice = Math.max(0, Number(productDoc.price) || 0);
        let effectivePrice = basePrice;

        const discountPct = Number(productDoc.discountPercentage) || 0;
        if (discountPct > 0 && productDoc.discountPrice !== null && productDoc.discountPrice !== undefined) {
            effectivePrice = Math.max(0, Number(productDoc.discountPrice));
        } else if (discountPct > 0) {
            const calculated = basePrice - (basePrice * (Math.min(100, discountPct) / 100));
            effectivePrice = Math.max(0, Math.round(calculated * 100) / 100);
        }

        // Safety: Effective price cannot exceed base price
        effectivePrice = Math.min(effectivePrice, basePrice);

        const itemOriginalTotal = Math.round(basePrice * quantity * 100) / 100;
        const itemEffectiveTotal = Math.round(effectivePrice * quantity * 100) / 100;

        originalTotal += itemOriginalTotal;
        subtotal += itemEffectiveTotal;

        processedItems.push({
            product: productDoc,
            productId: productDoc._id,
            title: productDoc.title,
            quantity,
            originalPrice: basePrice,
            effectivePrice,
            itemOriginalTotal,
            itemEffectiveTotal,
            couponDiscount:0
        });
    }

    originalTotal = Math.round(originalTotal * 100) / 100;
    subtotal = Math.round(subtotal * 100) / 100;
    const productDiscountTotal = Math.max(0, Math.round((originalTotal - subtotal) * 100) / 100);

    // Coupon Evaluation
    let appliedCoupon = null;
    let couponDiscount = 0;
    let couponError = null;

    if (couponCode && typeof couponCode === "string" && couponCode.trim()) {
        const normalizedCode = couponCode.trim().toUpperCase();
        let coupon = null;

        const resolvedCoupon = couponDoc || options.mockCoupon || options.couponDoc;
        if (resolvedCoupon) {
            coupon = resolvedCoupon;
        } else {
            coupon = await Coupon.findOne({ code: normalizedCode }).session(options.session || null);
        }

        const evaluation = require("./discountAllocation").evaluate(coupon,processedItems,userId);
        if (evaluation.error) couponError=evaluation.error;
        else {
            couponDiscount = evaluation.discount;
            appliedCoupon = {
                id:coupon._id, code:coupon.code, discountType:coupon.discountType, discountValue:coupon.discountValue,
                eligibleSubtotal:evaluation.eligibleSubtotal,discountAmount:couponDiscount,
                maximumDiscount:coupon.maximumDiscount,minimumOrderValue:coupon.minimumOrderValue
            };
        }
    }

    const finalTotal = Math.max(0, Math.round((subtotal - couponDiscount) * 100) / 100);

    return {
        valid: true,
        items: processedItems,
        originalTotal,
        originalAmount: originalTotal,
        productDiscountTotal,
        productDiscountAmount: productDiscountTotal,
        subtotal, // Price after product discounts, before coupon
        subtotalAmount: subtotal,
        coupon: appliedCoupon,
        appliedCoupon,
        couponCode: appliedCoupon ? appliedCoupon.code : null,
        couponDiscount,
        couponDiscountAmount: couponDiscount,
        couponError,
        finalTotal
    };
}

module.exports = {
    calculateOrderPricing
};
