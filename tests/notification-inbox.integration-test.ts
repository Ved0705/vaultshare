import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";

import { db, pool } from "../src/db/client.js";
import { users } from "../src/db/schema/users.js";
import { vaults } from "../src/db/schema/vaults.js";
import { accessRequests } from "../src/db/schema/access-requests.js";
import { notificationOutbox } from "../src/db/schema/notification-outbox.js";
import { notifications } from "../src/db/schema/notifications.js";
import { createAccessRequestService } from "../src/modules/shares/access-request.service.js";
import { reviewAccessRequestService } from "../src/modules/shares/access-request-owner.service.js";
import {
    countUnreadNotifications,
    listNotificationsService,
    markAllNotificationsReadService,
    markNotificationReadService,
} from "../src/modules/notifications/notification.service.js";
import { notificationCopy } from "../src/modules/notifications/notification-copy.js";

const ownerId = randomUUID();
const readerId = randomUUID();
const userIds = [ownerId, readerId];
const vaultIds = [randomUUID(), randomUUID()];

async function run(): Promise<void> {
    try {
        await db.insert(users).values(userIds.map((id) => ({
            id, cognitoSub: `inbox-${id}`, email: `inbox-${id}@example.test`, emailVerified: true,
        })));
        await db.insert(vaults).values(vaultIds.map((id) => ({
            id, ownerId, name: "Inbox fixture", description: null,
            encryptedContent: "x", encryptedDek: "x", encryptionNonce: "n", encryptionTag: "t",
            status: "ACTIVE", overallTtlSeconds: 3600, firstSharedAt: null, expiresAt: null,
            expiryPolicy: "REVOKE_ACCESS" as const,
        })));

        // Real producers write to the email outbox; the trigger mirrors each into the inbox.
        const first = await createAccessRequestService(vaultIds[0]!, readerId, "secret reason text");
        await createAccessRequestService(vaultIds[1]!, readerId);
        await reviewAccessRequestService(vaultIds[0]!, first.id, ownerId, "REJECT", "private reply text");

        const ownerInbox = await listNotificationsService({ userId: ownerId, limit: 20, offset: 0, unreadOnly: false });
        assert.equal(ownerInbox.notifications.length, 2, "owner gets one item per new access request");
        assert.ok(ownerInbox.notifications.every((n) => n.eventType === "ACCESS_REQUEST_CREATED"));
        assert.equal(ownerInbox.notifications[0]!.title, notificationCopy.ACCESS_REQUEST_CREATED.title);
        assert.equal(ownerInbox.unreadCount, 2);

        const readerInbox = await listNotificationsService({ userId: readerId, limit: 20, offset: 0, unreadOnly: false });
        assert.deepEqual(readerInbox.notifications.map((n) => n.eventType), ["ACCESS_REQUEST_REVIEWED"]);
        console.log("PASS: every emailed event is mirrored into the recipient's inbox, and only theirs");

        const serialized = JSON.stringify([ownerInbox, readerInbox]);
        assert.equal(serialized.includes("secret reason text"), false);
        assert.equal(serialized.includes("private reply text"), false);
        console.log("PASS: inbox items carry metadata only, never request or reply text");

        const target = ownerInbox.notifications[1]!;
        await assert.rejects(markNotificationReadService(target.id, readerId), (error: unknown) => {
            assert.equal((error as { code?: string }).code, "NOTIFICATION_NOT_FOUND");
            return true;
        });
        const afterRead = await markNotificationReadService(target.id, ownerId);
        assert.equal(afterRead.unreadCount, 1);
        const [stored] = await db.select().from(notifications).where(eq(notifications.id, target.id));
        const firstReadAt = stored!.readAt!;
        await markNotificationReadService(target.id, ownerId);
        const [again] = await db.select().from(notifications).where(eq(notifications.id, target.id));
        assert.equal(again!.readAt!.getTime(), firstReadAt.getTime(), "re-marking keeps the original read time");
        console.log("PASS: users can mark only their own notifications read; repeat marks are no-ops");

        const unreadOnly = await listNotificationsService({ userId: ownerId, limit: 20, offset: 0, unreadOnly: true });
        assert.equal(unreadOnly.notifications.length, 1);
        assert.equal(unreadOnly.notifications[0]!.readAt, null);
        const page = await listNotificationsService({ userId: ownerId, limit: 1, offset: 1, unreadOnly: false });
        assert.equal(page.notifications.length, 1);
        assert.equal(page.notifications[0]!.id, ownerInbox.notifications[1]!.id);
        console.log("PASS: unreadOnly filter and limit/offset paging work");

        const all = await markAllNotificationsReadService(ownerId);
        assert.equal(all.markedCount, 1);
        assert.equal(await countUnreadNotifications(ownerId), 0);
        assert.equal(await countUnreadNotifications(readerId), 1, "mark-all only affects the caller");
        console.log("PASS: mark-all-read clears only the caller's unread items");

        console.log("\nNotification inbox integration test passed.");
    } finally {
        await db.delete(accessRequests).where(inArray(accessRequests.vaultId, vaultIds));
        await db.delete(notificationOutbox).where(inArray(notificationOutbox.recipientUserId, userIds));
        await db.delete(notifications).where(inArray(notifications.userId, userIds));
        await db.delete(vaults).where(inArray(vaults.id, vaultIds));
        await db.delete(users).where(inArray(users.id, userIds));
        await pool.end();
    }
}

run().catch((error) => {
    console.error("Notification inbox integration test failed:", error);
    process.exitCode = 1;
});
