const Product = require("../models/Product");
const { User } = require("../models/User");
const products = require("./data");
const dotenv = require("dotenv");
const mongoose = require("mongoose");

const path = require("path");

dotenv.config({
  path: path.join(__dirname, "..", ".env"),
});
console.log(process.env.MONGODB_ATLAS_URI);

const dbUrl = process.env.MONGODB_ATLAS_URI;

main()
  .then(() => {
    console.log("Connected To DB");
    addData();
  })
  .catch(console.log);

async function main() {
  await mongoose.connect(dbUrl);
}

async function addData() {
  try {
    const id = "6a5e0421c8cee28c5be3216f"; // Seller/User ID
    const user = await User.findById(id);

    if (!user) {
      console.log("User not found!");
      return;
    }

    await Product.deleteMany({});

    const productsToInsert = products.products.map((p) => ({
      ...p,
      owner: user._id,
    }));

    await Product.insertMany(productsToInsert);

    console.log("Products inserted successfully!");
  } catch (err) {
    console.error(err);
  } finally {
    mongoose.connection.close();
  }
}