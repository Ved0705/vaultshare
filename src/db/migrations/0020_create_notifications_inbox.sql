CREATE TABLE "notifications" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "event_type" varchar(64) NOT NULL,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "read_at" timestamptz
);
--> statement-breakpoint
CREATE INDEX "notifications_user_created_idx" ON "notifications" ("user_id", "created_at");
--> statement-breakpoint
CREATE INDEX "notifications_user_unread_idx" ON "notifications" ("user_id") WHERE "read_at" IS NULL;
--> statement-breakpoint
-- Mirror every queued email notification into the recipient's in-app inbox.
CREATE FUNCTION "mirror_notification_to_inbox"() RETURNS trigger AS $$
BEGIN
    INSERT INTO "notifications" ("user_id", "event_type", "created_at")
    VALUES (NEW."recipient_user_id", NEW."event_type", NEW."created_at");
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "notification_outbox_mirror_to_inbox"
    AFTER INSERT ON "notification_outbox"
    FOR EACH ROW EXECUTE FUNCTION "mirror_notification_to_inbox"();
--> statement-breakpoint
-- Backfill past notifications as already read, so existing users see their
-- history without a flood of unread items.
INSERT INTO "notifications" ("user_id", "event_type", "created_at", "read_at")
SELECT "recipient_user_id", "event_type", "created_at", "created_at"
FROM "notification_outbox";
