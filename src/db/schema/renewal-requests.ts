import {
    pgTable,
    uuid,
    varchar,
    integer,
    text,
    timestamp,
    index,
    uniqueIndex,
    check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

import { shares } from "./shares.js";
import { users } from "./users.js";
import { vaults } from "./vaults.js";

/**
 * A reader's request for more opens and/or more post-open time on an
 * existing share. Requests can only be made while the reader's post-open
 * window is still open; once it expires, access stays permanently over.
 */
export const renewalRequests = pgTable(
    "renewal_requests",
    {
        id: uuid("id").defaultRandom().primaryKey(),
        shareId: uuid("share_id")
            .notNull()
            .references(() => shares.id, { onDelete: "cascade" }),
        vaultId: uuid("vault_id")
            .notNull()
            .references(() => vaults.id, { onDelete: "cascade" }),
        readerId: uuid("reader_id")
            .notNull()
            .references(() => users.id, { onDelete: "cascade" }),
        additionalAccesses: integer("additional_accesses").notNull().default(0),
        extendPostOpenBySeconds: integer("extend_post_open_by_seconds"),
        message: text("message"),
        status: varchar("status", { length: 20 }).notNull().default("PENDING"),
        reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
        responseMessage: text("response_message"),
        requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
        reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
        cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
        updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
        index("renewal_requests_vault_id_idx").on(table.vaultId),
        index("renewal_requests_reader_id_idx").on(table.readerId),
        uniqueIndex("renewal_requests_pending_share_unique")
            .on(table.shareId)
            .where(sql`${table.status} = 'PENDING'`),
        check(
            "renewal_requests_status_check",
            sql`${table.status} IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')`,
        ),
        check(
            "renewal_requests_amount_check",
            sql`${table.additionalAccesses} >= 0
                AND ${table.additionalAccesses} <= 1000
                AND (${table.extendPostOpenBySeconds} IS NULL OR ${table.extendPostOpenBySeconds} > 0)
                AND (${table.additionalAccesses} > 0 OR ${table.extendPostOpenBySeconds} IS NOT NULL)`,
        ),
        check(
            "renewal_requests_review_check",
            sql`(
                (${table.status} = 'PENDING' AND ${table.reviewedAt} IS NULL AND ${table.cancelledAt} IS NULL)
                OR (${table.status} IN ('APPROVED', 'REJECTED') AND ${table.reviewedAt} IS NOT NULL
                    AND ${table.cancelledAt} IS NULL)
                OR (${table.status} = 'CANCELLED' AND ${table.cancelledAt} IS NOT NULL
                    AND ${table.reviewedAt} IS NULL)
            )`,
        ),
    ],
);
