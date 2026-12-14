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
            productDoc = await Product.findById(prodId);
            if (!productDoc) {
                return {
                    valid: false,
                    error: `A selected product is no longer available.`,
                    missingProductId: prodId
                };
            }
        }

        if (!productDoc || typeof productDoc !== "object") {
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
            itemEffectiveTotal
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

        if (!coupon) {
            couponError = "Invalid coupon code.";
        } else if (!coupon.active) {
            couponError = "This coupon is currently inactive.";
        } else if (coupon.startsAt && Date.now() < new Date(coupon.startsAt).getTime()) {
            couponError = "This coupon promotion has not started yet.";
        } else if (coupon.expiresAt && Date.now() > new Date(coupon.expiresAt).getTime()) {
            couponError = "This coupon has expired.";
        } else if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
            couponError = "This coupon has reached its maximum usage limit.";
        } else if (coupon.minimumOrderValue > 0 && subtotal < coupon.minimumOrderValue) {
            couponError = `Minimum order amount of ₹${coupon.minimumOrderValue.toLocaleString('en-IN')} required for coupon "${coupon.code}".`;
        } else if (userId && coupon.perUserLimit && Array.isArray(coupon.usedBy)) {
            const userUsageCount = coupon.usedBy.filter(u => u.user && String(u.user) === String(userId)).length;
            if (userUsageCount >= coupon.perUserLimit) {
                couponError = "You have already reached the maximum usage limit for this coupon.";
            }
        }

        if (!couponError && coupon) {
            let calculatedDiscount = 0;
            if (coupon.discountType === "PERCENTAGE") {
                const rawPctDiscount = subtotal * (coupon.discountValue / 100);
                calculatedDiscount = (coupon.maximumDiscount && coupon.maximumDiscount > 0)
                    ? Math.min(rawPctDiscount, coupon.maximumDiscount)
                    : rawPctDiscount;
            } else {
                // FIXED
                calculatedDiscount = coupon.discountValue;
            }

            // Cap coupon discount so it never exceeds subtotal
            couponDiscount = Math.min(subtotal, Math.max(0, Math.round(calculatedDiscount * 100) / 100));

            appliedCoupon = {
                id: coupon._id,
                code: coupon.code,
                discountType: coupon.discountType,
                discountValue: coupon.discountValue,
                discountAmount: couponDiscount,
                maximumDiscount: coupon.maximumDiscount,
                minimumOrderValue: coupon.minimumOrderValue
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
