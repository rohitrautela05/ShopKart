require("dotenv").config();

const mongoose = require("mongoose");

console.log("URI:", process.env.MONGODB_ATLAS_URI);

mongoose
  .connect(
    process.env.MONGODB_ATLAS_URI ||
      "mongodb+srv://rohitrautela3231_db_user:YOUR_PASSWORD@cluster0.0t6s6jc.mongodb.net/shopkart?retryWrites=true&w=majority&appName=Cluster0"
  )
  .then(() => {
    console.log("✅ Connected!");
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });