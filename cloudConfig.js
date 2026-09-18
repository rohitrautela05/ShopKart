const cloudinary = require("cloudinary");
const CloudinaryStorage = require("multer-storage-cloudinary");

cloudinary.config({
    cloud_name: process.env.CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUD_API_KEY || process.env.CLOUDINARY_KEY,
    api_secret: process.env.CLOUD_API_SECRET || process.env.CLOUDINARY_SECRET,
});

const uploadLimits = {
    fileSize: 5 * 1024 * 1024 // 5 MB max file size
};

const storage = new CloudinaryStorage({
    cloudinary,
    params: {
        folder: "ShopKart",
        allowed_formats: ["png", "jpg", "jpeg", "webp"],
    },
});

module.exports = { cloudinary, storage, uploadLimits };