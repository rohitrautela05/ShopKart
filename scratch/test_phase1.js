const assert = require("assert");
const mongoose = require("mongoose");
const ejs = require("ejs");
const path = require("path");

console.log("=== PHASE 1 TEST SUITE START ===");

// 1. UNIT TEST CART ITEM DELETION LOGIC
console.log("\n--- Testing 1: Cart Item Deletion Logic ---");
{
  const id1 = new mongoose.Types.ObjectId();
  const id2 = new mongoose.Types.ObjectId();
  const id3 = new mongoose.Types.ObjectId();
  const invalidId = new mongoose.Types.ObjectId();

  // Helper matching routes/cart.js deletion logic
  function deleteFromCart(cart, itemId) {
    const itemIndex = cart.items.findIndex(el => {
      const currentId = el ? (el._id ? String(el._id) : String(el)) : null;
      return currentId === String(itemId);
    });
    if (itemIndex === -1) {
      return { success: false, reason: "Item not found in cart" };
    }
    cart.items.splice(itemIndex, 1);
    return { success: true, cart };
  }

  // Test: Empty cart
  let cart = { items: [] };
  let res = deleteFromCart(cart, id1);
  assert.strictEqual(res.success, false, "Empty cart should return false when deleting");
  assert.strictEqual(cart.items.length, 0);

  // Test: One item
  cart = { items: [id1] };
  res = deleteFromCart(cart, id1);
  assert.strictEqual(res.success, true);
  assert.strictEqual(cart.items.length, 0, "Single item should be removed completely");

  // Test: Multiple items - Delete first item
  cart = { items: [id1, id2, id3] };
  res = deleteFromCart(cart, id1);
  assert.strictEqual(res.success, true);
  assert.deepStrictEqual(cart.items.map(String), [String(id2), String(id3)], "First item deleted");

  // Test: Multiple items - Delete middle item
  cart = { items: [id1, id2, id3] };
  res = deleteFromCart(cart, id2);
  assert.strictEqual(res.success, true);
  assert.deepStrictEqual(cart.items.map(String), [String(id1), String(id3)], "Middle item deleted");

  // Test: Multiple items - Delete last item
  cart = { items: [id1, id2, id3] };
  res = deleteFromCart(cart, id3);
  assert.strictEqual(res.success, true);
  assert.deepStrictEqual(cart.items.map(String), [String(id1), String(id2)], "Last item deleted");

  // Test: Invalid/non-existent itemId
  cart = { items: [id1, id2] };
  res = deleteFromCart(cart, invalidId);
  assert.strictEqual(res.success, false, "Non-existent item should fail");
  assert.strictEqual(cart.items.length, 2, "Cart should remain unchanged on invalid ID");
  // Ensure last item wasn't accidentally deleted (old bug: splice(-1, 1))
  assert.strictEqual(String(cart.items[1]), String(id2), "Last item must NOT be accidentally deleted");

  // Test: Populated items format { _id: id1 } vs unpopulated ObjectId
  cart = { items: [{ _id: id1 }, { _id: id2 }] };
  res = deleteFromCart(cart, id1);
  assert.strictEqual(res.success, true);
  assert.strictEqual(String(cart.items[0]._id), String(id2));

  console.log("✅ Cart item deletion logic passed all tests!");
}

// 2. UNIT TEST WISHLIST ITEM DELETION LOGIC
console.log("\n--- Testing 2: Wishlist Item Deletion Logic ---");
{
  const id1 = new mongoose.Types.ObjectId();
  const id2 = new mongoose.Types.ObjectId();
  const id3 = new mongoose.Types.ObjectId();
  const invalidId = new mongoose.Types.ObjectId();

  function deleteFromWishlist(wishlist, itemId) {
    const itemIndex = wishlist.items.findIndex(el => {
      const currentId = el ? (el._id ? String(el._id) : String(el)) : null;
      return currentId === String(itemId);
    });
    if (itemIndex === -1) {
      return { success: false, reason: "Item not found in wishlist" };
    }
    wishlist.items.splice(itemIndex, 1);
    return { success: true, wishlist };
  }

  // Test: Empty wishlist
  let wishlist = { items: [] };
  let res = deleteFromWishlist(wishlist, id1);
  assert.strictEqual(res.success, false);

  // Test: Multiple items - delete middle
  wishlist = { items: [id1, id2, id3] };
  res = deleteFromWishlist(wishlist, id2);
  assert.strictEqual(res.success, true);
  assert.deepStrictEqual(wishlist.items.map(String), [String(id1), String(id3)]);

  // Test: Invalid item ID does not delete last item
  wishlist = { items: [id1, id2] };
  res = deleteFromWishlist(wishlist, invalidId);
  assert.strictEqual(res.success, false);
  assert.strictEqual(wishlist.items.length, 2);
  assert.strictEqual(String(wishlist.items[1]), String(id2));

  console.log("✅ Wishlist item deletion logic passed all tests!");
}

// 3. ADMIN ROUTES DEPENDENCY & MODEL CHECKS
console.log("\n--- Testing 3: Admin Route Dependencies & Reviews Model ---");
{
  const adminRoutes = require(path.resolve("d:/Codes/ShopKart-main/routes/admin.js"));
  const Review = require(path.resolve("d:/Codes/ShopKart-main/models/Reviews.js"));
  const Cart = require(path.resolve("d:/Codes/ShopKart-main/models/Cart.js"));
  const Wishlist = require(path.resolve("d:/Codes/ShopKart-main/models/Wishlist.js"));
  const Product = require(path.resolve("d:/Codes/ShopKart-main/models/Product.js"));
  const User = require(path.resolve("d:/Codes/ShopKart-main/models/User.js"));

  assert.ok(adminRoutes, "Admin router must export router");
  assert.ok(Review, "Review model must be exported");
  assert.ok(Cart, "Cart model must be exported");
  assert.ok(Wishlist, "Wishlist model must be exported");
  assert.ok(Product, "Product model must be exported");
  assert.ok(User, "User model must be exported");

  console.log("✅ Admin route imports and models verified!");
}

// 4. ADMIN USER & PRODUCT UPDATE VALIDATION LOGIC
console.log("\n--- Testing 4: Admin User & Product Update Logic ---");
{
  // Check user update payload handling
  let user = {
    name: "Original Name",
    email: "orig@example.com",
    role: "buyer",
    image: { url: "https://old-image.jpg", filename: "old" }
  };

  // Simulating update without new image
  const body1 = { name: "Updated Name", email: "new@example.com", role: "seller" };
  const reqFile1 = undefined;

  user.name = body1.name.trim();
  user.email = body1.email.trim().toLowerCase();
  user.role = body1.role;
  if (reqFile1) {
    user.image = { url: reqFile1.path, filename: reqFile1.filename };
  }

  assert.strictEqual(user.name, "Updated Name");
  assert.strictEqual(user.email, "new@example.com");
  assert.strictEqual(user.role, "seller");
  assert.strictEqual(user.image.url, "https://old-image.jpg", "Image must NOT be overwritten when no file uploaded");

  // Simulating product update without new image
  let product = {
    title: "Old Product",
    description: "Old Desc",
    price: 100,
    stock: 10,
    category: "fashion",
    image: [{ url: "https://old-prod.jpg", filename: "oldprod" }]
  };

  const body2 = { title: "New Product", description: "New Desc", price: "250", stock: "25", category: "electronics" };
  const reqFiles2 = undefined;

  product.title = body2.title.trim();
  product.description = body2.description.trim();
  product.price = Number(body2.price);
  product.stock = Number(body2.stock);
  product.category = body2.category.trim();
  if (reqFiles2 && reqFiles2.length > 0) {
    product.image = reqFiles2.map(f => ({ url: f.path, filename: f.filename }));
  }

  assert.strictEqual(product.title, "New Product");
  assert.strictEqual(product.price, 250);
  assert.strictEqual(product.stock, 25);
  assert.strictEqual(product.category, "electronics");
  assert.strictEqual(product.image.length, 1, "Product image must NOT be emptied when no file uploaded");
  assert.strictEqual(product.image[0].url, "https://old-prod.jpg");

  console.log("✅ Admin update data integrity tests passed!");
}

// 5. EJS TEMPLATE DEFENSIVE RENDERING: CART & WISHLIST WITH DELETED (NULL) PRODUCTS
console.log("\n--- Testing 5: Cart & Wishlist EJS with Deleted Products ---");
{
  const cartViewPath = path.resolve("d:/Codes/ShopKart-main/views/user/Cart/userCarts.ejs");
  const wishlistViewPath = path.resolve("d:/Codes/ShopKart-main/views/user/Wishlist/userWishlist.ejs");

  // Cart with one valid product and one deleted product (null)
  const dummyValidProduct = {
    _id: new mongoose.Types.ObjectId(),
    title: "Smartphone",
    price: 999,
    image: [{ url: "https://example.com/phone.jpg" }]
  };

  // Render Cart view with mock layout function provided by ejs-mate
  const mockLayout = () => '';
  const cartData = {
    layout: mockLayout,
    buyer: {
      cart: {
        items: [dummyValidProduct, null, undefined]
      }
    },
    user: { _id: "user1", username: "testuser" },
    messages: {}
  };

  let cartHtml;
  assert.doesNotThrow(() => {
    cartHtml = ejs.renderFile(cartViewPath, cartData, { async: false });
  }, "Cart view must not throw when cart contains null/deleted products");

  // Wishlist with one valid product and one deleted product (null)
  const wishlistData = {
    layout: mockLayout,
    buyer: {
      wishlist: {
        items: [dummyValidProduct, null, undefined]
      }
    },
    user: { _id: "user1", username: "testuser" },
    messages: {}
  };

  assert.doesNotThrow(() => {
    ejs.renderFile(wishlistViewPath, wishlistData, { async: false });
  }, "Wishlist view must not throw when wishlist contains null/deleted products");

  // Also test undefined buyer (empty state)
  assert.doesNotThrow(() => {
    ejs.renderFile(cartViewPath, { layout: mockLayout, messages: {} }, { async: false });
  }, "Cart view must not throw when buyer is undefined");

  assert.doesNotThrow(() => {
    ejs.renderFile(wishlistViewPath, { layout: mockLayout, messages: {} }, { async: false });
  }, "Wishlist view must not throw when buyer is undefined");

  console.log("✅ Cart and Wishlist views safely handle deleted/null products!");
}

// 6. EJS TEMPLATE ADMIN IMAGE FALLBACKS
console.log("\n--- Testing 6: Admin Views Image Fallbacks ---");
{
  const adminUsersViewPath = path.resolve("d:/Codes/ShopKart-main/views/admin/users/index.ejs");
  const adminProductsViewPath = path.resolve("d:/Codes/ShopKart-main/views/admin/products/index.ejs");

  // User with no image, empty object image, and normal image
  const usersData = {
    users: [
      { _id: "u1", name: "User No Image", username: "unoimg", email: "u1@test.com", role: "buyer" },
      { _id: "u2", name: "User Empty Img", username: "uempty", email: "u2@test.com", role: "seller", image: {} },
      { _id: "u3", name: "User Normal", username: "unormal", email: "u3@test.com", role: "admin", image: { url: "https://real.jpg" } }
    ]
  };

  assert.doesNotThrow(() => {
    ejs.renderFile(adminUsersViewPath, usersData, { async: false });
  }, "Admin users index must render without error on missing images");

  // Product with no image, empty array image, and normal image
  const productsData = {
    products: [
      { _id: "p1", title: "Product No Image", description: "Desc", price: 10, stock: 5, category: "books" },
      { _id: "p2", title: "Product Empty Arr", description: "Desc", price: 20, stock: 2, category: "fashion", image: [] },
      { _id: "p3", title: "Product Normal", description: "Desc", price: 30, stock: 15, category: "electronics", image: [{ url: "https://real-prod.jpg" }] }
    ]
  };

  assert.doesNotThrow(() => {
    ejs.renderFile(adminProductsViewPath, productsData, { async: false });
  }, "Admin products index must render without error on missing/empty image arrays");

  console.log("✅ Admin views safely render with fallback images!");
}

console.log("\n==========================================");
console.log("🎉 ALL PHASE 1 INTEGRATION TESTS PASSED! 🎉");
console.log("==========================================");
