require("dotenv").config();

const mongoose = require("mongoose");


mongoose
  .connect(
    process.env.MONGODB_ATLAS_URI || "mongodb://127.0.0.1:27017/shopkart"
  )
  .then(() => {
    console.log("✅ Connected!");
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });