import { and, count, desc, eq, isNull } from "drizzle-orm";

import { db } from "../../db/client.js";
import { notifications } from "../../db/schema/notifications.js";
import { AppError } from "../../shared/app-error.js";
import { describeNotification } from "./notification-copy.js";

export async function countUnreadNotifications(userId: string): Promise<number> {
    const [row] = await db
        .select({ total: count() })
        .from(notifications)
        .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
    return row?.total ?? 0;
}

export async function listNotificationsService(input: {
    userId: string;
    limit: number;
    offset: number;
    unreadOnly: boolean;
}) {
    const rows = await db
        .select()
        .from(notifications)
        .where(and(
            eq(notifications.userId, input.userId),
            input.unreadOnly ? isNull(notifications.readAt) : undefined,
        ))
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(input.limit)
        .offset(input.offset);

    return {
        notifications: rows.map((row) => ({
            id: row.id,
            eventType: row.eventType,
            ...describeNotification(row.eventType),
            createdAt: row.createdAt,
            readAt: row.readAt,
        })),
        unreadCount: await countUnreadNotifications(input.userId),
    };
}

export async function markNotificationReadService(id: string, userId: string) {
    const [row] = await db
        .select({ id: notifications.id, readAt: notifications.readAt })
        .from(notifications)
        .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
        .limit(1);
    if (!row) throw new AppError(404, "NOTIFICATION_NOT_FOUND", "Notification not found.");

    // Marking an already-read notification is a no-op that keeps the original time.
    if (!row.readAt) {
        await db
            .update(notifications)
            .set({ readAt: new Date() })
            .where(and(eq(notifications.id, id), isNull(notifications.readAt)));
    }
    return { id, unreadCount: await countUnreadNotifications(userId) };
}

export async function markAllNotificationsReadService(userId: string) {
    const updated = await db
        .update(notifications)
        .set({ readAt: new Date() })
        .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
        .returning({ id: notifications.id });
    return { markedCount: updated.length, unreadCount: 0 };
}
