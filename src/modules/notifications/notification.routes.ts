import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireProvisionedUser } from "../../middleware/require-provisioned-user.js";
import {
    listNotificationsController,
    markAllNotificationsReadController,
    markNotificationReadController,
    unreadCountController,
} from "./notification.controller.js";

/** Mounted at /api/v1/notifications. Every route only touches the caller's own inbox. */
const router = Router();
router.use(authenticate, requireProvisionedUser);
router.get("/", listNotificationsController);
router.get("/unread-count", unreadCountController);
router.patch("/read-all", markAllNotificationsReadController);
router.patch("/:id/read", markNotificationReadController);

export default router;
