const express = require("express");
const router = express.Router();
const { isLoggedIn } = require("../middleware/middleware");
const controllers = require("../controllers/notification");

// Enforce authentication on all notification endpoints
router.use(isLoggedIn);

// View notifications list (Activity Center)
router.get("/", controllers.renderNotificationsPage);

// API endpoint for real-time unread badge count
router.get("/unread-count", controllers.getUnreadNotificationCount);

router.post("/preferences", controllers.updatePreferences);

// Mark all user notifications as read
router.post("/read-all", controllers.markAllNotificationsAsRead);

// Mark single notification as read
router.post("/:id/read", controllers.markNotificationAsRead);

module.exports = router;
