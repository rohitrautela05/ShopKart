const mongoose = require("mongoose");
const { Schema, model } = mongoose;

const notificationTypes = [
    "ORDER_PLACED",
    "ORDER_PACKED",
    "ORDER_SHIPPED",
    "ORDER_DELIVERED",
    "ORDER_CANCELLED",
    "RETURN_REQUESTED",
    "RETURN_APPROVED",
    "RETURN_REJECTED",
    "REFUND_PROCESSED",
    "NEW_SELLER_ORDER",
    "LOW_STOCK",
    "OUT_OF_STOCK",
    "PRICE_DROP",
    "SELLER_APPROVED",
    "BACK_IN_STOCK",
    "ADMIN_ALERT"
];

const notificationSchema = new Schema(
    {
        recipient: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: [true, "Notification recipient is required"],
            index: true
        },
        type: {
            type: String,
            enum: {
                values: notificationTypes,
                message: "{VALUE} is not a supported notification type"
            },
            required: [true, "Notification type is required"]
        },
        title: {
            type: String,
            required: [true, "Notification title is required"],
            trim: true,
            maxlength: [150, "Notification title cannot exceed 150 characters"]
        },
        message: {
            type: String,
            required: [true, "Notification message is required"],
            trim: true,
            maxlength: [500, "Notification message cannot exceed 500 characters"]
        },
        link: {
            type: String,
            trim: true,
            default: ""
        },
        relatedOrder: {
            type: Schema.Types.ObjectId,
            ref: "Order",
            default: null
        },
        relatedProduct: {
            type: Schema.Types.ObjectId,
            ref: "Product",
            default: null
        },
        isRead: {
            type: Boolean,
            default: false,
            index: true
        }
    },
    {
        timestamps: true
    }
);

// Compound indexes for optimal retrieval & unread count lookups
notificationSchema.index({ recipient: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ recipient: 1, createdAt: -1 });

const Notification = model("Notification", notificationSchema);

module.exports = Notification;
module.exports.notificationTypes = notificationTypes;
