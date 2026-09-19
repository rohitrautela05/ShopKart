const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const dotenv = require("dotenv");
dotenv.config();

const { User } = require("../models/User");
const Product = require("../models/Product");
const Order = require("../models/Order");
const Cart = require("../models/Cart");
const Coupon = require("../models/Coupon");
const Notification = require("../models/Notification");
const { products: allProducts } = require("../init/data");

async function seed() {
    const mongoUri = process.env.MONGO_URL || "mongodb://127.0.0.1:27017/shopkart";
    await mongoose.connect(mongoUri);
    console.log("Connected to MongoDB for demo seeding");

    // Clear old data safely
    await User.deleteMany({ email: { $in: ["buyer@demo.com", "seller@demo.com", "admin@demo.com"] } });
    await Product.deleteMany({});
    await Order.deleteMany({});
    await Cart.deleteMany({});
    await Coupon.deleteMany({ code: { $in: ["WELCOME10", "SAVE500", "FESTIVE20"] } });
    await Notification.deleteMany({});

    // Create Seller
    const seller = new User({
        username: "DemoSeller",
        name: "Demo Seller",
        email: "seller@demo.com",
        password: "Password123!",
        role: "seller",
        mobile_number: 9876543210
    });
    await seller.save();

    // Create Admin
    const admin = new User({
        username: "DemoAdmin",
        name: "Demo Admin",
        email: "admin@demo.com",
        password: "Password123!",
        role: "admin",
        mobile_number: 9876543211
    });
    await admin.save();

    // Create Products
    const productsToInsert = allProducts.map((p, idx) => ({
        ...p,
        price: Math.round(p.price * 80), // INR scale
        discountPercentage: idx % 2 === 0 ? 15 : 0,
        discountPrice: idx % 2 === 0 ? Math.round(p.price * 80 * 0.85) : Math.round(p.price * 80),
        averageRating: 4.2 + (idx % 8) * 0.1,
        totalRatings: 10 + idx * 5,
        sold: 5 + idx * 3,
        owner: seller._id
    }));
    const insertedProducts = await Product.insertMany(productsToInsert);
    console.log(`Inserted ${insertedProducts.length} products`);

    // Create Buyer
    const buyer = new User({
        username: "DemoBuyer",
        name: "Demo Buyer",
        email: "buyer@demo.com",
        password: "Password123!",
        role: "buyer",
        mobile_number: 9876543212,
        addresses: [{
            name: "Demo Buyer",
            address: "Flat 402, Skyline Residency",
            city: "Bengaluru",
            state: "Karnataka",
            zip_code: 560001,
            mobile_number: 9876543212,
            isDefault: true
        }]
    });
    await buyer.save();

    // Create Cart for Buyer
    const cart = new Cart({
        user: buyer._id,
        items: [
            { product: insertedProducts[0]._id, quantity: 1 },
            { product: insertedProducts[1]._id, quantity: 2 }
        ]
    });
    await cart.save();

    // Create Sample Orders
    const order1 = new Order({
        buyer: buyer._id,
        items: [{
            product: insertedProducts[0]._id,
            quantity: 1,
            price: insertedProducts[0].discountPrice || insertedProducts[0].price,
            productSnapshot: {
                title: insertedProducts[0].title,
                price: insertedProducts[0].price,
                discountPrice: insertedProducts[0].discountPrice,
                image: insertedProducts[0].image && insertedProducts[0].image[0] ? insertedProducts[0].image[0].url : ""
            }
        }],
        grossSubtotal: insertedProducts[0].price,
        productDiscounts: (insertedProducts[0].price - (insertedProducts[0].discountPrice || insertedProducts[0].price)),
        couponDiscount: 0,
        finalTotal: insertedProducts[0].discountPrice || insertedProducts[0].price,
        totalAmount: insertedProducts[0].discountPrice || insertedProducts[0].price,
        paymentStatus: "Paid",
        paymentMethod: "Card",
        maskedCard: "•••• 4242",
        orderStatus: "Delivered",
        shippingAddress: buyer.addresses[0]
    });
    await order1.save();

    const order2 = new Order({
        buyer: buyer._id,
        items: [{
            product: insertedProducts[2]._id,
            quantity: 1,
            price: insertedProducts[2].discountPrice || insertedProducts[2].price,
            productSnapshot: {
                title: insertedProducts[2].title,
                price: insertedProducts[2].price,
                discountPrice: insertedProducts[2].discountPrice,
                image: insertedProducts[2].image && insertedProducts[2].image[0] ? insertedProducts[2].image[0].url : ""
            }
        }],
        grossSubtotal: insertedProducts[2].price,
        productDiscounts: 0,
        couponDiscount: 0,
        finalTotal: insertedProducts[2].price,
        totalAmount: insertedProducts[2].price,
        paymentStatus: "Pending",
        paymentMethod: "COD",
        orderStatus: "Placed",
        shippingAddress: buyer.addresses[0]
    });
    await order2.save();

    buyer.orders.push(order1._id, order2._id);
    await buyer.save();

    // Create Coupons
    await Coupon.create({
        code: "WELCOME10",
        description: "10% off on your order",
        discountType: "PERCENTAGE",
        discountValue: 10,
        minOrderValue: 500,
        maxDiscountAmount: 500,
        expiresAt: new Date(Date.now() + 864000000),
        active: true
    });

    // Create Notifications
    await Notification.create([
        {
            recipient: buyer._id,
            type: "ORDER_PLACED",
            title: "Order Placed Successfully",
            message: `Your order #${order2._id.toString().slice(-6)} has been placed.`,
            link: `/api/user/orders/${order2._id}`,
            isRead: false
        },
        {
            recipient: buyer._id,
            type: "ORDER_DELIVERED",
            title: "Order Delivered",
            message: `Your order #${order1._id.toString().slice(-6)} was delivered.`,
            link: `/api/user/orders/${order1._id}`,
            isRead: true
        },
        {
            recipient: seller._id,
            type: "NEW_SELLER_ORDER",
            title: "New Order Received",
            message: `You have received a new order for ${insertedProducts[0].title}.`,
            link: "/api/seller/orders",
            isRead: false
        }
    ]);

    console.log("Demo data seeded successfully!");
    console.log("Accounts created:");
    console.log("- Buyer: buyer@demo.com / Password123!");
    console.log("- Seller: seller@demo.com / Password123!");
    console.log("- Admin: admin@demo.com / Password123!");

    await mongoose.connection.close();
}

seed().catch(err => {
    console.error("Seeding error:", err);
    process.exit(1);
});
