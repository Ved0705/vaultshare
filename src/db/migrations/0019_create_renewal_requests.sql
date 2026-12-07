CREATE TABLE "renewal_requests" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "share_id" uuid NOT NULL REFERENCES "shares"("id") ON DELETE CASCADE,
    "vault_id" uuid NOT NULL REFERENCES "vaults"("id") ON DELETE CASCADE,
    "reader_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "additional_accesses" integer NOT NULL DEFAULT 0,
    "extend_post_open_by_seconds" integer,
    "message" text,
    "status" varchar(20) NOT NULL DEFAULT 'PENDING',
    "reviewed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
    "response_message" text,
    "requested_at" timestamptz NOT NULL DEFAULT now(),
    "reviewed_at" timestamptz,
    "cancelled_at" timestamptz,
    "updated_at" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "renewal_requests_status_check"
        CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
    CONSTRAINT "renewal_requests_amount_check"
        CHECK ("additional_accesses" >= 0 AND "additional_accesses" <= 1000
            AND ("extend_post_open_by_seconds" IS NULL OR "extend_post_open_by_seconds" > 0)
            AND ("additional_accesses" > 0 OR "extend_post_open_by_seconds" IS NOT NULL)),
    CONSTRAINT "renewal_requests_review_check"
        CHECK (
            ("status" = 'PENDING' AND "reviewed_at" IS NULL AND "cancelled_at" IS NULL)
            OR ("status" IN ('APPROVED', 'REJECTED') AND "reviewed_at" IS NOT NULL AND "cancelled_at" IS NULL)
            OR ("status" = 'CANCELLED' AND "cancelled_at" IS NOT NULL AND "reviewed_at" IS NULL)
        )
);
--> statement-breakpoint
CREATE INDEX "renewal_requests_vault_id_idx" ON "renewal_requests" ("vault_id");
--> statement-breakpoint
CREATE INDEX "renewal_requests_reader_id_idx" ON "renewal_requests" ("reader_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "renewal_requests_pending_share_unique"
    ON "renewal_requests" ("share_id") WHERE "status" = 'PENDING';
