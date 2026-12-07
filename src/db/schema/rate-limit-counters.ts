import { integer, pgTable, primaryKey, timestamp, varchar, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const rateLimitCounters = pgTable(
    "rate_limit_counters",
    {
        limiterId: varchar("limiter_id", { length: 64 }).notNull(),
        clientKey: varchar("client_key", { length: 64 }).notNull(),
        hits: integer("hits").notNull().default(1),
        resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
    },
    (table) => [
        primaryKey({ columns: [table.limiterId, table.clientKey] }),
        index("rate_limit_counters_reset_at_idx").on(table.resetAt),
        check("rate_limit_counters_hits_nonnegative_check", sql`${table.hits} >= 0`),
    ],
);
