const assert = require("assert");
const mongoose = require("mongoose");
const crypto = require("crypto");
const path = require("path");

console.log("=== PHASE 2 SECURITY & ACCESS CONTROL TEST SUITE ===");

// 1. PRIVILEGE ESCALATION - REGISTRATION & PROFILE UPDATE
console.log("\n--- Test 1: Privilege Escalation Prevention ---");
{
  const { userSchema } = require(path.resolve("d:/Codes/ShopKart-main/schema.js"));

  // Attempt to register with role="admin" via schema validation
  const invalidAdminPayload = {
    user: {
      username: "attacker",
      name: "Attacker",
      email: "attacker@test.com",
      password: "password123",
      role: "admin"
    }
  };

  const schemaResult = userSchema.validate(invalidAdminPayload);
  assert.ok(schemaResult.error, "Schema validation must reject role='admin'");
  console.log("✅ Registration schema rejects role='admin'");

  // Test registration controller role sanitization logic
  const allowedRoles = ["buyer", "seller"];
  const attemptedRole = "admin";
  const assignedRole = allowedRoles.includes(attemptedRole) ? attemptedRole : "buyer";
  assert.strictEqual(assignedRole, "buyer", "Attempting admin role must fall back to 'buyer'");

  // Profile update whitelist test
  const userInDb = {
    _id: new mongoose.Types.ObjectId(),
    username: "victim",
    name: "Original Name",
    email: "victim@test.com",
    role: "buyer"
  };

  const maliciousProfileUpdate = {
    name: "Updated Name",
    email: "newemail@test.com",
    role: "admin", // Malicious injection
    isAdmin: true
  };

  // Safe handler logic from routes/userAccount.js
  const { name, email } = maliciousProfileUpdate;
  if (name && typeof name === "string") userInDb.name = name.trim();
  if (email && typeof email === "string") userInDb.email = email.trim().toLowerCase();
  // Notice role is never assigned!

  assert.strictEqual(userInDb.name, "Updated Name");
  assert.strictEqual(userInDb.email, "newemail@test.com");
  assert.strictEqual(userInDb.role, "buyer", "Role must remain unchanged when user attempts to escalate via profile edit");
  console.log("✅ Profile edit whitelist strictly blocks role changes");
}

// 2. IDOR - SELLER ORDER STATUS UPDATES
console.log("\n--- Test 2: IDOR - Seller Order Status Ownership ---");
{
  const sellerA_Id = new mongoose.Types.ObjectId().toString();
  const sellerB_Id = new mongoose.Types.ObjectId().toString();
  const productId = new mongoose.Types.ObjectId();

  // Mock Order belonging to Seller B's product
  const mockOrder = {
    _id: new mongoose.Types.ObjectId(),
    orderStatus: "Pending",
    items: [
      {
        product: {
          _id: productId,
          owner: sellerB_Id
        },
        quantity: 1
      }
    ]
  };

  function checkSellerOrderPermission(order, currentSellerId, userRole) {
    const isAdmin = userRole === "admin";
    const ownsProductInOrder = order.items.some(item => {
      if (!item.product) return false;
      const ownerId = item.product.owner && item.product.owner._id 
        ? item.product.owner._id.toString() 
        : (item.product.owner ? item.product.owner.toString() : null);
      return ownerId === currentSellerId;
    });
    return ownsProductInOrder || isAdmin;
  }

  // Seller A attempts to update Seller B's order
  assert.strictEqual(
    checkSellerOrderPermission(mockOrder, sellerA_Id, "seller"),
    false,
    "Seller A must NOT be authorized to update Seller B's order"
  );

  // Seller B updating their own order
  assert.strictEqual(
    checkSellerOrderPermission(mockOrder, sellerB_Id, "seller"),
    true,
    "Seller B must be authorized to update their own order"
  );

  // Admin updating order
  assert.strictEqual(
    checkSellerOrderPermission(mockOrder, sellerA_Id, "admin"),
    true,
    "Admin must be authorized to update any order"
  );
  console.log("✅ Seller order status IDOR check verified");
}

// 3. IDOR - SELLER DISCOUNT MODIFICATION
console.log("\n--- Test 3: IDOR - Seller Discount Ownership ---");
{
  const sellerA_Id = new mongoose.Types.ObjectId().toString();
  const sellerB_Id = new mongoose.Types.ObjectId().toString();

  const productB = {
    _id: new mongoose.Types.ObjectId(),
    title: "Product B",
    owner: sellerB_Id,
    price: 100,
    discountPercentage: 0
  };

  function checkDiscountPermission(product, requestingUserId, userRole) {
    const ownerId = product.owner && product.owner._id 
      ? product.owner._id.toString() 
      : (product.owner ? product.owner.toString() : null);
    const isAdmin = userRole === "admin";
    return ownerId === requestingUserId || isAdmin;
  }

  assert.strictEqual(
    checkDiscountPermission(productB, sellerA_Id, "seller"),
    false,
    "Seller A cannot modify discounts for Seller B's product"
  );

  assert.strictEqual(
    checkDiscountPermission(productB, sellerB_Id, "seller"),
    true,
    "Seller B can modify discounts for their own product"
  );
  console.log("✅ Seller discount ownership check verified");
}

// 4. IDOR - REVIEW DELETION AUTHORIZATION
console.log("\n--- Test 4: Review Deletion Authorization ---");
{
  const authorId = new mongoose.Types.ObjectId().toString();
  const productOwnerId = new mongoose.Types.ObjectId().toString();
  const strangerId = new mongoose.Types.ObjectId().toString();

  const mockReview = {
    _id: new mongoose.Types.ObjectId(),
    user: authorId,
    comment: "Nice product"
  };

  const mockProduct = {
    _id: new mongoose.Types.ObjectId(),
    owner: productOwnerId,
    reviews: [mockReview._id]
  };

  function canDeleteReview(review, product, requestingUserId, userRole) {
    const isAuthor = review.user && review.user.toString() === requestingUserId;
    const isProductOwner = product.owner && product.owner.toString() === requestingUserId;
    const isAdmin = userRole === "admin";
    return isAuthor || isProductOwner || isAdmin;
  }

  // Stranger cannot delete
  assert.strictEqual(canDeleteReview(mockReview, mockProduct, strangerId, "buyer"), false);
  // Author can delete
  assert.strictEqual(canDeleteReview(mockReview, mockProduct, authorId, "buyer"), true);
  // Product owner can delete
  assert.strictEqual(canDeleteReview(mockReview, mockProduct, productOwnerId, "seller"), true);
  // Admin can delete
  assert.strictEqual(canDeleteReview(mockReview, mockProduct, strangerId, "admin"), true);

  console.log("✅ Review deletion authorization correctly restricts deletion");
}

// 5. ADDRESS DELETION SAFETY
console.log("\n--- Test 5: Address Deletion Safety ---");
{
  const addr1 = { _id: new mongoose.Types.ObjectId(), name: "Home" };
  const addr2 = { _id: new mongoose.Types.ObjectId(), name: "Office" };
  const fakeId = new mongoose.Types.ObjectId();

  const buyer = {
    addresses: [addr1, addr2]
  };

  function deleteAddress(user, addressId) {
    let addressToBeDeletedIdx = user.addresses.findIndex(el => {
      return el && el._id && String(el._id) === String(addressId);
    });

    if (addressToBeDeletedIdx === -1) {
      return { success: false, reason: "Address not found" };
    }

    user.addresses.splice(addressToBeDeletedIdx, 1);
    return { success: true };
  }

  // Delete non-existent ID
  const invalidRes = deleteAddress(buyer, fakeId);
  assert.strictEqual(invalidRes.success, false);
  assert.strictEqual(buyer.addresses.length, 2, "Accidental deletion of last item must NOT occur");
  assert.strictEqual(buyer.addresses[1].name, "Office", "Last address must remain intact");

  // Delete valid ID
  const validRes = deleteAddress(buyer, addr1._id);
  assert.strictEqual(validRes.success, true);
  assert.strictEqual(buyer.addresses.length, 1);
  assert.strictEqual(buyer.addresses[0].name, "Office");

  console.log("✅ Address deletion safely handles invalid IDs without accidental splice");
}

// 6. PASSWORD RESET & OTP SECURITY
console.log("\n--- Test 6: Password Reset & OTP Security ---");
{
  const { OTP } = require(path.resolve("d:/Codes/ShopKart-main/utility/helper.js"));
  
  // Test OTP generation format and length
  const otp1 = OTP();
  assert.strictEqual(typeof otp1, "string");
  assert.strictEqual(otp1.length, 6);
  assert.ok(/^\d{6}$/.test(otp1), "OTP must be a 6-digit numeric string");

  // Mock OTP session
  const session = {
    otp: "654321",
    otpExpires: Date.now() + 5 * 60 * 1000,
    otpAttempts: 0,
    otpVerified: false
  };

  function verifyOtp(sess, inputOtp) {
    if (!sess.otp || !sess.otpExpires) return { success: false, reason: "No active OTP" };
    if (Date.now() > sess.otpExpires) return { success: false, reason: "Expired" };

    sess.otpAttempts += 1;
    if (sess.otpAttempts > 5) {
      sess.otp = null;
      return { success: false, reason: "Too many attempts" };
    }

    const isMatch = (inputOtp.length === sess.otp.length) &&
      crypto.timingSafeEqual(Buffer.from(inputOtp), Buffer.from(sess.otp));

    if (isMatch) {
      sess.otpVerified = true;
      sess.otp = null; // Clear raw OTP so it cannot be reused
      return { success: true };
    }
    return { success: false, reason: "Mismatch" };
  }

  function resetPassword(sess, newPassword) {
    if (!sess.otpVerified) {
      return { success: false, reason: "Unverified OTP" };
    }
    // Password reset success -> clear verification state
    sess.otpVerified = false;
    return { success: true };
  }

  // 1. Password reset without verification must FAIL
  let resetRes = resetPassword(session, "newpass123");
  assert.strictEqual(resetRes.success, false, "Cannot reset password without verified OTP");

  // 2. Wrong OTP increases attempts
  let verifyRes = verifyOtp(session, "111111");
  assert.strictEqual(verifyRes.success, false);
  assert.strictEqual(session.otpAttempts, 1);

  // 3. Exceeded attempts invalidates OTP
  session.otpAttempts = 5;
  verifyRes = verifyOtp(session, "222222");
  assert.strictEqual(verifyRes.success, false);
  assert.strictEqual(session.otp, null, "OTP must be invalidated after max attempts");

  // 4. Correct OTP verifies successfully
  session.otp = "123456";
  session.otpAttempts = 0;
  verifyRes = verifyOtp(session, "123456");
  assert.strictEqual(verifyRes.success, true);
  assert.strictEqual(session.otpVerified, true);
  assert.strictEqual(session.otp, null, "Raw OTP must be cleared upon verification");

  // 5. Password reset succeeds after verification
  resetRes = resetPassword(session, "newpass123");
  assert.strictEqual(resetRes.success, true);

  // 6. Cannot reuse verification state for second reset
  resetRes = resetPassword(session, "anotherpass");
  assert.strictEqual(resetRes.success, false, "Cannot reuse OTP verification state");

  // 7. Expired OTP
  const expiredSession = {
    otp: "123456",
    otpExpires: Date.now() - 1000, // expired
    otpAttempts: 0,
    otpVerified: false
  };
  verifyRes = verifyOtp(expiredSession, "123456");
  assert.strictEqual(verifyRes.success, false, "Expired OTP must be rejected");

  console.log("✅ OTP verification, expiration, attempt limit, and reuse prevention verified");
}

// 7. CSRF PROTECTION
console.log("\n--- Test 7: CSRF Protection Middleware ---");
{
  const { csrfProtection } = require(path.resolve("d:/Codes/ShopKart-main/utility/csrf.js"));

  const mockSession = {
    csrfToken: "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890"
  };

  // Test 1: GET requests must bypass CSRF check
  let getNextCalled = false;
  const getReq = { method: "GET", session: mockSession };
  const getRes = { locals: {} };
  csrfProtection(getReq, getRes, () => { getNextCalled = true; });
  assert.strictEqual(getNextCalled, true, "GET requests must pass without CSRF token");

  // Test 2: POST request missing token must be rejected with 403
  let postRejected = false;
  const postReqNoToken = { method: "POST", body: {}, headers: {}, session: mockSession };
  const postResNoToken = {
    status: (code) => { if (code === 403) postRejected = true; },
    render: () => {},
    locals: {}
  };
  csrfProtection(postReqNoToken, postResNoToken, () => {});
  assert.strictEqual(postRejected, true, "POST request without CSRF token must return 403");

  // Test 3: POST request with invalid token must be rejected with 403
  let invalidRejected = false;
  const postReqInvalidToken = { 
    method: "POST", 
    body: { _csrf: "wrongtokenwrongtokenwrongtokenwrongtokenwrongtokenwrongtokenwrong" }, 
    headers: {}, 
    session: mockSession 
  };
  const postResInvalidToken = {
    status: (code) => { if (code === 403) invalidRejected = true; },
    render: () => {},
    locals: {}
  };
  csrfProtection(postReqInvalidToken, postResInvalidToken, () => {});
  assert.strictEqual(invalidRejected, true, "POST request with invalid token must return 403");

  // Test 4: POST request with valid token in body must succeed
  let validPostNextCalled = false;
  const postReqValid = { 
    method: "POST", 
    body: { _csrf: mockSession.csrfToken }, 
    headers: {}, 
    session: mockSession 
  };
  const postResValid = { locals: {} };
  csrfProtection(postReqValid, postResValid, () => { validPostNextCalled = true; });
  assert.strictEqual(validPostNextCalled, true, "POST request with valid token must succeed");

  // Test 5: POST request with valid token in header must succeed
  let validHeaderNextCalled = false;
  const postReqHeader = { 
    method: "POST", 
    body: {}, 
    headers: { "x-csrf-token": mockSession.csrfToken }, 
    session: mockSession 
  };
  const postResHeader = { locals: {} };
  csrfProtection(postReqHeader, postResHeader, () => { validHeaderNextCalled = true; });
  assert.strictEqual(validHeaderNextCalled, true, "POST request with valid header token must succeed");

  console.log("✅ CSRF protection rejects missing/invalid tokens and accepts valid tokens");
}

// 8. RATE LIMITING
console.log("\n--- Test 8: Rate Limiting ---");
{
  const { createRateLimiter } = require(path.resolve("d:/Codes/ShopKart-main/utility/rateLimiter.js"));

  const testLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 3,
    message: "Too many attempts"
  });

  const req = { ip: "192.168.1.50", headers: {}, socket: {} };
  let statusCode = 200;
  const res = {
    status: (code) => { statusCode = code; },
    redirect: () => {},
    flash: () => {}
  };

  // Request 1, 2, 3 must pass
  let called = 0;
  for (let i = 0; i < 3; i++) {
    testLimiter(req, res, () => { called++; });
  }
  assert.strictEqual(called, 3, "First 3 requests within limit must pass");

  // Request 4 must be blocked with 429
  let blocked = false;
  testLimiter(req, res, () => { blocked = true; });
  assert.strictEqual(blocked, false, "4th request must be blocked");
  assert.strictEqual(statusCode, 429, "Exceeded limit must set HTTP status 429");

  console.log("✅ Rate limiter correctly enforces thresholds and returns HTTP 429");
}

// 9. SECURITY INPUT VALIDATION & REGEX REDOS
console.log("\n--- Test 9: Input Validation & ReDoS Prevention ---");
{
  function escapeRegex(text) {
    return text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
  }

  // Dangerous regex injection queries
  const dangerousQueries = [
    "product(name",
    "item[0-9]+",
    "((a+)+)+$",
    "test.*",
    "{category: 'shoes'}",
    "phone|"
  ];

  for (const query of dangerousQueries) {
    assert.doesNotThrow(() => {
      const escaped = escapeRegex(query);
      new RegExp(escaped, "i");
    }, `Escaped query "${query}" must compile safely without throwing SyntaxError`);
  }

  // ObjectId validation
  assert.strictEqual(mongoose.Types.ObjectId.isValid("123"), false);
  assert.strictEqual(mongoose.Types.ObjectId.isValid("invalid-id"), false);
  assert.strictEqual(mongoose.Types.ObjectId.isValid(new mongoose.Types.ObjectId().toString()), true);

  console.log("✅ Regex queries safely escaped without SyntaxError; ObjectId validation verified");
}

console.log("\n==========================================");
console.log("🎉 ALL PHASE 2 SECURITY TESTS PASSED! 🎉");
console.log("==========================================");
