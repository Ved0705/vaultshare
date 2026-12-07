import { pgTable, uuid, varchar, timestamp, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

import { users } from "./users.js";

/**
 * In-app notification inbox. Rows are created by a database trigger on
 * notification_outbox (see migration 0020), so every event that is emailed
 * also appears in the recipient's inbox. Metadata only: the event type,
 * never vault content, messages or secrets.
 */
export const notifications = pgTable(
    "notifications",
    {
        id: uuid("id").defaultRandom().primaryKey(),
        userId: uuid("user_id")
            .notNull()
            .references(() => users.id, { onDelete: "cascade" }),
        eventType: varchar("event_type", { length: 64 }).notNull(),
        createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
        readAt: timestamp("read_at", { withTimezone: true }),
    },
    (table) => [
        index("notifications_user_created_idx").on(table.userId, table.createdAt),
        index("notifications_user_unread_idx")
            .on(table.userId)
            .where(sql`${table.readAt} IS NULL`),
    ],
);
