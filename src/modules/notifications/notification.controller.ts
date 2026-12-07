import type { Request, Response } from "express";
import { z } from "zod";

import { AppError } from "../../shared/app-error.js";
import { getAuthenticatedUserId } from "../../shared/get-authenticated-user.js";
import {
    countUnreadNotifications,
    listNotificationsService,
    markAllNotificationsReadService,
    markNotificationReadService,
} from "./notification.service.js";

const listQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    unreadOnly: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
});
const idParamsSchema = z.object({ id: z.string().uuid() });

export async function listNotificationsController(req: Request, res: Response) {
    const query = listQuerySchema.safeParse(req.query);
    if (!query.success) {
        throw new AppError(400, "INVALID_PARAMETERS", "limit must be 1-100, offset 0 or more, unreadOnly true or false.");
    }
    const result = await listNotificationsService({ userId: getAuthenticatedUserId(req), ...query.data });
    res.status(200).json({ success: true, data: { ...result, limit: query.data.limit, offset: query.data.offset } });
}

export async function unreadCountController(req: Request, res: Response) {
    const unreadCount = await countUnreadNotifications(getAuthenticatedUserId(req));
    res.status(200).json({ success: true, data: { unreadCount } });
}

export async function markNotificationReadController(req: Request, res: Response) {
    const params = idParamsSchema.safeParse(req.params);
    if (!params.success) throw new AppError(400, "INVALID_PARAMETERS", "Invalid notification ID.");
    const result = await markNotificationReadService(params.data.id, getAuthenticatedUserId(req));
    res.status(200).json({ success: true, data: result });
}

export async function markAllNotificationsReadController(req: Request, res: Response) {
    const result = await markAllNotificationsReadService(getAuthenticatedUserId(req));
    res.status(200).json({ success: true, data: result });
}
