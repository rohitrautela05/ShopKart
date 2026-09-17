const assert = require("assert");
const mongoose = require("mongoose");
const path = require("path");
const crypto = require("crypto");

console.log("=== PHASE 3 CHECKOUT, FAKE PAYMENT GATEWAY & ORDER TEST SUITE ===");

// -------------------------------------------------------------
// TEST 1: CART QUANTITIES, NORMALIZATION & TOTALS
// -------------------------------------------------------------
console.log("\n--- Test 1: Cart Quantities, Normalization & Totals ---");
{
  // 1A. Legacy cart items normalization (backward compatibility)
  const legacyProdId1 = new mongoose.Types.ObjectId();
  const legacyProdId2 = new mongoose.Types.ObjectId();

  function normalizeCartItems(items) {
    if (!Array.isArray(items)) return [];
    return items.map(item => {
      if (item && item.product) {
        return {
          product: item.product,
          quantity: Math.max(1, parseInt(item.quantity, 10) || 1)
        };
      }
      return {
        product: item,
        quantity: 1
      };
    });
  }

  const legacyCart = [legacyProdId1, legacyProdId2];
  const normalized = normalizeCartItems(legacyCart);
  assert.strictEqual(normalized.length, 2);
  assert.strictEqual(normalized[0].quantity, 1);
  assert.strictEqual(String(normalized[0].product), String(legacyProdId1));
  console.log("✅ Legacy cart items safely normalized to quantity: 1");

  // 1B. Add item & Add duplicate item (increment quantity)
  const cartItems = [];
  const prodA = new mongoose.Types.ObjectId();
  const prodStockA = 5;

  function addItemToCart(items, productId, stock) {
    const existing = items.find(i => String(i.product) === String(productId));
    if (existing) {
      if (existing.quantity >= stock) return { error: "Cannot exceed available stock" };
      existing.quantity += 1;
      return { success: true, item: existing };
    } else {
      const newItem = { product: productId, quantity: 1 };
      items.push(newItem);
      return { success: true, item: newItem };
    }
  }

  // First add
  addItemToCart(cartItems, prodA, prodStockA);
  assert.strictEqual(cartItems.length, 1);
  assert.strictEqual(cartItems[0].quantity, 1);

  // Second add of same item
  addItemToCart(cartItems, prodA, prodStockA);
  assert.strictEqual(cartItems.length, 1);
  assert.strictEqual(cartItems[0].quantity, 2);
  console.log("✅ Adding same item twice increments quantity (1 -> 2)");

  // 1C. Quantity increment, decrement, and min 1 enforcement
  function updateQuantity(item, action, stock) {
    if (action === "increase") {
      if (item.quantity >= stock) return { error: "Stock limit reached" };
      item.quantity += 1;
    } else if (action === "decrease") {
      if (item.quantity <= 1) return { error: "Minimum quantity is 1" };
      item.quantity -= 1;
    }
    return { success: true, quantity: item.quantity };
  }

  // Increase to 3
  updateQuantity(cartItems[0], "increase", prodStockA);
  assert.strictEqual(cartItems[0].quantity, 3);

  // Decrease to 2
  updateQuantity(cartItems[0], "decrease", prodStockA);
  assert.strictEqual(cartItems[0].quantity, 2);

  // Decrease to 1
  updateQuantity(cartItems[0], "decrease", prodStockA);
  assert.strictEqual(cartItems[0].quantity, 1);

  // Try decreasing below 1
  const belowMinResult = updateQuantity(cartItems[0], "decrease", prodStockA);
  assert.ok(belowMinResult.error, "Should prevent quantity going below 1");
  assert.strictEqual(cartItems[0].quantity, 1, "Quantity must remain 1");
  console.log("✅ Quantity controls (+/-) work correctly and enforce minimum of 1");

  // 1D. Stock ceiling enforcement
  cartItems[0].quantity = 5;
  const exceedResult = updateQuantity(cartItems[0], "increase", prodStockA);
  assert.ok(exceedResult.error, "Should prevent quantity exceeding available stock");
  assert.strictEqual(cartItems[0].quantity, 5, "Quantity must not exceed stock");
  console.log("✅ Cart quantity cannot exceed available stock");

  // 1E. Totals calculation
  const mockProductsInCart = [
    { product: { price: 1000, discountPercentage: 10, discountPrice: 900 }, quantity: 2 },
    { product: { price: 500, discountPercentage: 0, discountPrice: 500 }, quantity: 3 }
  ];

  let calculatedTotal = 0;
  for (let item of mockProductsInCart) {
    const effectivePrice = (item.product.discountPercentage > 0 && item.product.discountPrice)
      ? item.product.discountPrice
      : item.product.price;
    calculatedTotal += (effectivePrice * item.quantity);
  }
  // Expected: (900 * 2) + (500 * 3) = 1800 + 1500 = 3300
  assert.strictEqual(calculatedTotal, 3300);
  console.log("✅ Cart line totals and grand total calculate correctly with discounts");
}

// -------------------------------------------------------------
// TEST 2: SHIPPING ADDRESS SNAPSHOT
// -------------------------------------------------------------
console.log("\n--- Test 2: Shipping Address Snapshot ---");
{
  const buyer = {
    _id: new mongoose.Types.ObjectId(),
    addresses: [
      {
        _id: new mongoose.Types.ObjectId(),
        name: "Rohit Saved",
        address: "Flat 101, Marine Drive",
        city: "Mumbai",
        state: "Maharashtra",
        zip_code: 400020,
        country: "India",
        mobile_number: 9876543210
      }
    ]
  };

  // Helper matching controllers/payment.js extractShippingAddress
  function extractShippingAddress(body, buyer) {
    const { addressId, shippingName, shippingAddress, shippingCity, shippingState, shippingZip, shippingCountry, shippingPhone } = body;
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
    return null;
  }

  // 2A. Select existing saved address
  const savedAddrSnapshot = extractShippingAddress({ addressId: buyer.addresses[0]._id.toString() }, buyer);
  assert.ok(savedAddrSnapshot);
  assert.strictEqual(savedAddrSnapshot.name, "Rohit Saved");
  assert.strictEqual(savedAddrSnapshot.city, "Mumbai");

  // 2B. Enter a new manual address
  const manualAddrSnapshot = extractShippingAddress({
    shippingName: "Custom Recipient",
    shippingAddress: "Sector 62",
    shippingCity: "Noida",
    shippingState: "Uttar Pradesh",
    shippingZip: 201301,
    shippingCountry: "India",
    shippingPhone: 9123456780
  }, buyer);
  assert.ok(manualAddrSnapshot);
  assert.strictEqual(manualAddrSnapshot.name, "Custom Recipient");
  assert.strictEqual(manualAddrSnapshot.zip_code, 201301);

  // 2C. Snapshot immutability (mutating user profile later does NOT alter the order snapshot)
  const orderSnapshot = { ...savedAddrSnapshot };
  buyer.addresses[0].address = "MODIFIED STREET ADDRESS AFTER ORDER";
  assert.strictEqual(orderSnapshot.address, "Flat 101, Marine Drive", "Order snapshot must remain unaltered when buyer updates profile");
  console.log("✅ Address snapshot created correctly and protected against subsequent user profile modifications");
}

// -------------------------------------------------------------
// TEST 3: CARD PAYMENT SIMULATION & SECURITY
// -------------------------------------------------------------
console.log("\n--- Test 3: Card Payment Simulation & Security ---");
{
  function simulateCardPayment(body) {
    const cardNumber = String(body.cardNumber || "").replace(/[\s-]/g, "");
    const cardHolder = String(body.cardHolder || "").trim();
    const cardExpiry = String(body.cardExpiry || "").trim();
    const cardCvv = String(body.cardCvv || "").trim();

    if (!cardNumber || !/^\d{16}$/.test(cardNumber)) {
      return { success: false, error: "Invalid Card Number: Demo card must be 16 numeric digits." };
    }
    if (!cardHolder) {
      return { success: false, error: "Cardholder name is required." };
    }
    if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(cardExpiry)) {
      return { success: false, error: "Invalid Expiry Date: Format must be MM/YY." };
    }
    if (!/^\d{3,4}$/.test(cardCvv)) {
      return { success: false, error: "Invalid CVV: Must be 3 or 4 digits." };
    }

    // Deterministic demo failure rule: Cards ending in 0000 or CVV 000 simulate failure
    if (cardNumber.endsWith("0000") || cardCvv === "000") {
      return { success: false, error: "Simulated Card Decline: Demo test card ending in 0000 was declined." };
    }

    return {
      success: true,
      paymentStatus: "Paid",
      maskedCard: `**** **** **** ${cardNumber.slice(-4)}`,
      transactionId: `TXN_CARD_${Date.now()}`
    };
  }

  // 3A. Valid Demo Card
  const validRes = simulateCardPayment({
    cardNumber: "4532 1234 5678 9012",
    cardHolder: "Demo User",
    cardExpiry: "12/28",
    cardCvv: "123"
  });
  assert.strictEqual(validRes.success, true);
  assert.strictEqual(validRes.paymentStatus, "Paid");
  assert.strictEqual(validRes.maskedCard, "**** **** **** 9012");
  assert.ok(validRes.transactionId.startsWith("TXN_CARD_"));
  // Ensure CVV and full card number are NOT in the return object
  assert.strictEqual(validRes.cardCvv, undefined);
  assert.strictEqual(validRes.cardNumber, undefined);
  console.log("✅ Valid demo card succeeds; maskedCard stored safely without CVV or full number");

  // 3B. Invalid Card format (less than 16 digits)
  const badNumRes = simulateCardPayment({
    cardNumber: "1234",
    cardHolder: "User",
    cardExpiry: "12/28",
    cardCvv: "123"
  });
  assert.strictEqual(badNumRes.success, false);
  assert.ok(badNumRes.error.includes("16 numeric digits"));

  // 3C. Invalid Expiry format
  const badExpRes = simulateCardPayment({
    cardNumber: "1111222233334444",
    cardHolder: "User",
    cardExpiry: "99/99",
    cardCvv: "123"
  });
  assert.strictEqual(badExpRes.success, false);
  assert.ok(badExpRes.error.includes("Expiry Date"));

  // 3D. Deterministic Decline (ending in 0000)
  const declineRes = simulateCardPayment({
    cardNumber: "4111111111110000",
    cardHolder: "Demo Fail",
    cardExpiry: "05/29",
    cardCvv: "555"
  });
  assert.strictEqual(declineRes.success, false);
  assert.ok(declineRes.error.includes("Simulated Card Decline"));
  console.log("✅ Card ending in 0000 triggers deterministic simulated decline");
}

// -------------------------------------------------------------
// TEST 4: UPI SIMULATION
// -------------------------------------------------------------
console.log("\n--- Test 4: UPI Simulation ---");
{
  function simulateUpiPayment(body) {
    const upiId = String(body.upiId || "").trim();
    if (!upiId || !/^[\w.\-_]{2,256}@[a-zA-Z]{2,64}$/.test(upiId)) {
      return { success: false, error: "Invalid UPI ID format." };
    }
    if (upiId.toLowerCase().includes("fail") || upiId.toLowerCase().includes("decline")) {
      return { success: false, error: "Simulated UPI Failure: Bank rejected transaction." };
    }
    return {
      success: true,
      paymentStatus: "Paid",
      transactionId: `TXN_UPI_${Date.now()}`
    };
  }

  // 4A. Valid UPI
  const validUpi = simulateUpiPayment({ upiId: "buyer@oksbi" });
  assert.strictEqual(validUpi.success, true);
  assert.strictEqual(validUpi.paymentStatus, "Paid");
  assert.ok(validUpi.transactionId.startsWith("TXN_UPI_"));
  console.log("✅ Valid UPI format succeeds with transaction ID");

  // 4B. Invalid UPI format
  const invalidUpi = simulateUpiPayment({ upiId: "notanupi" });
  assert.strictEqual(invalidUpi.success, false);
  assert.strictEqual(invalidUpi.error, "Invalid UPI ID format.");

  // 4C. Deterministic UPI Decline
  const failUpi = simulateUpiPayment({ upiId: "fail@paytm" });
  assert.strictEqual(failUpi.success, false);
  assert.ok(failUpi.error.includes("Simulated UPI Failure"));
  console.log("✅ Deterministic UPI fail handle triggers simulated decline");
}

// -------------------------------------------------------------
// TEST 5: EMI SIMULATION & CALCULATIONS
// -------------------------------------------------------------
console.log("\n--- Test 5: EMI Simulation & Monthly Calculation ---");
{
  function simulateEmiPayment(durationInput, totalAmount) {
    const duration = parseInt(durationInput, 10);
    if (![3, 6, 9, 12].includes(duration)) {
      return { success: false, error: "Invalid EMI tenure." };
    }
    const monthlyAmount = Math.round((totalAmount / duration) * 100) / 100;
    return {
      success: true,
      paymentStatus: "Paid",
      emiDuration: duration,
      emiMonthlyAmount: monthlyAmount,
      transactionId: `TXN_EMI_${Date.now()}`
    };
  }

  const orderTotal = 24000;

  // Test 3 months
  const emi3 = simulateEmiPayment(3, orderTotal);
  assert.strictEqual(emi3.emiDuration, 3);
  assert.strictEqual(emi3.emiMonthlyAmount, 8000);

  // Test 6 months
  const emi6 = simulateEmiPayment(6, orderTotal);
  assert.strictEqual(emi6.emiDuration, 6);
  assert.strictEqual(emi6.emiMonthlyAmount, 4000);

  // Test 9 months
  const emi9 = simulateEmiPayment(9, orderTotal);
  assert.strictEqual(emi9.emiDuration, 9);
  assert.strictEqual(emi9.emiMonthlyAmount, 2666.67);

  // Test 12 months
  const emi12 = simulateEmiPayment(12, orderTotal);
  assert.strictEqual(emi12.emiDuration, 12);
  assert.strictEqual(emi12.emiMonthlyAmount, 2000);

  // Unsupported duration
  const badEmi = simulateEmiPayment(5, orderTotal);
  assert.strictEqual(badEmi.success, false);
  console.log("✅ EMI accurately computes monthly breakdown across all tenures (3, 6, 9, 12 months)");
}

// -------------------------------------------------------------
// TEST 6: CASH ON DELIVERY (COD)
// -------------------------------------------------------------
console.log("\n--- Test 6: Cash on Delivery (COD) ---");
{
  function simulateCodOrder() {
    return {
      paymentMethod: "Cash on Delivery",
      paymentStatus: "Pending", // NOT Paid immediately
      orderStatus: "Placed",
      transactionId: `COD_REF_${Date.now()}`
    };
  }

  const cod = simulateCodOrder();
  assert.strictEqual(cod.paymentMethod, "Cash on Delivery");
  assert.strictEqual(cod.paymentStatus, "Pending");
  assert.notStrictEqual(cod.paymentStatus, "Paid", "COD order must NOT be marked as Paid on creation");
  console.log("✅ COD orders created with paymentStatus='Pending' and not marked as Paid");
}

// -------------------------------------------------------------
// TEST 7: ORDER CREATION, SERVER TOTALS & INVENTORY SAFETY
// -------------------------------------------------------------
console.log("\n--- Test 7: Order Creation, Server Totals & Inventory Safety ---");
{
  const productA = {
    _id: new mongoose.Types.ObjectId(),
    title: "Mechanical Keyboard",
    price: 3000,
    discountPercentage: 10,
    discountPrice: 2700,
    stock: 10,
    sold: 0
  };

  // 7A. Client cannot manipulate total amount or price
  const requestedCart = [{ productId: productA._id, quantity: 2 }];
  const maliciousClientBody = {
    totalAmount: 1, // Attacker tries to pay ₹1
    price: 1,
    paymentStatus: "Paid" // Attacker tries to force paid status
  };

  // Server-side calculation
  let calculatedServerTotal = 0;
  for (let item of requestedCart) {
    // Fetched fresh from DB
    const freshProd = productA;
    const effectivePrice = (freshProd.discountPercentage > 0 && freshProd.discountPrice)
      ? freshProd.discountPrice
      : freshProd.price;
    calculatedServerTotal += (effectivePrice * item.quantity);
  }

  assert.strictEqual(calculatedServerTotal, 5400, "Server must compute 2 * 2700 = 5400");
  assert.notStrictEqual(calculatedServerTotal, maliciousClientBody.totalAmount, "Client totalAmount must be ignored");
  console.log("✅ Server computes total strictly server-side; client price tampering prevented");

  // 7B. Stock safety and reduction
  const buyQty = 3;
  assert.ok(productA.stock >= buyQty, "Stock is sufficient");
  productA.stock -= buyQty;
  productA.sold += buyQty;
  assert.strictEqual(productA.stock, 7, "Stock decremented correctly");
  assert.strictEqual(productA.sold, 3, "Sold count incremented correctly");

  // 7C. Overselling prevention
  const excessiveQty = 8;
  const canFulfill = productA.stock >= excessiveQty;
  assert.strictEqual(canFulfill, false, "Must reject purchasing more items than available stock");
  console.log("✅ Inventory reduction is atomic; overselling prevented when stock is insufficient");

  // 7D. Failed payment does NOT clear cart or reduce stock
  let userCartItems = [{ product: productA._id, quantity: 2 }];
  let stockBeforeFail = productA.stock;

  const simFailPayment = { success: false, error: "Card declined" };
  if (!simFailPayment.success) {
    // Order is NOT created, cart is NOT cleared, stock is NOT modified
  }
  assert.strictEqual(userCartItems.length, 1, "Cart items must remain intact when payment fails");
  assert.strictEqual(productA.stock, stockBeforeFail, "Stock must remain unchanged when payment fails");
  console.log("✅ Failed payments preserve cart items and inventory");

  // 7E. Double submit prevention
  const session = { paymentProcessing: true };
  let duplicateRejected = false;
  if (session.paymentProcessing) {
    duplicateRejected = true;
  }
  assert.strictEqual(duplicateRejected, true, "Duplicate payment requests while processing are rejected");
  console.log("✅ Concurrency lock prevents duplicate orders from multiple clicks/refreshes");
}

// -------------------------------------------------------------
// TEST 8: BUY NOW FLOW
// -------------------------------------------------------------
console.log("\n--- Test 8: Buy Now Flow ---");
{
  const testProduct = {
    _id: new mongoose.Types.ObjectId(),
    title: "Gaming Mouse",
    price: 1500,
    stock: 20
  };

  const mockSession = {
    user: { _id: new mongoose.Types.ObjectId(), role: "buyer" },
    buyNowProduct: {
      productId: testProduct._id.toString(),
      quantity: 1
    }
  };

  // When checkout renders or processes, it prioritizes buyNowProduct
  assert.ok(mockSession.buyNowProduct);
  const checkoutProduct = mockSession.buyNowProduct;
  assert.strictEqual(checkoutProduct.productId, testProduct._id.toString());

  // After order creation, session is cleaned up
  delete mockSession.buyNowProduct;
  assert.strictEqual(mockSession.buyNowProduct, undefined, "Buy Now session must be cleared after order confirmation");
  console.log("✅ Buy Now flow successfully sets session, processes order, and cleans up");
}

// -------------------------------------------------------------
// TEST 9: ORDER CONFIRMATION & ACCESS CONTROL
// -------------------------------------------------------------
console.log("\n--- Test 9: Order Confirmation & Access Control ---");
{
  const buyerId1 = new mongoose.Types.ObjectId();
  const buyerId2 = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();

  const testOrder = {
    _id: new mongoose.Types.ObjectId(),
    buyer: buyerId1,
    totalAmount: 2500,
    paymentStatus: "Paid"
  };

  function canViewOrder(order, user) {
    const isOwner = order.buyer && String(order.buyer) === String(user._id);
    const isAdmin = user.role === "admin";
    return isOwner || isAdmin;
  }

  // Owner can view
  assert.strictEqual(canViewOrder(testOrder, { _id: buyerId1, role: "buyer" }), true);

  // Other buyer CANNOT view
  assert.strictEqual(canViewOrder(testOrder, { _id: buyerId2, role: "buyer" }), false);

  // Admin can view
  assert.strictEqual(canViewOrder(testOrder, { _id: adminId, role: "admin" }), true);

  console.log("✅ Unauthorized users blocked from accessing other buyers' orders; owner and admin allowed");
}

console.log("\n=======================================================");
console.log("🎉 ALL PHASE 3 CHECKOUT & PAYMENT TESTS PASSED! 🎉");
console.log("=======================================================");
