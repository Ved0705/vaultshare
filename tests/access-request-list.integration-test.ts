import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";

import { db, pool } from "../src/db/client.js";
import { users } from "../src/db/schema/users.js";
import { vaults } from "../src/db/schema/vaults.js";
import { accessRequests } from "../src/db/schema/access-requests.js";
import { notificationOutbox } from "../src/db/schema/notification-outbox.js";
import { createAccessRequestService } from "../src/modules/shares/access-request.service.js";
import { cancelAccessRequestService } from "../src/modules/shares/access-request-cancel.service.js";
import { listOwnAccessRequestsService } from "../src/modules/shares/access-request-list.service.js";

const ownerId = randomUUID();
const requesterId = randomUUID();
const otherRequesterId = randomUUID();
const vaultIds = [randomUUID(), randomUUID()];
const userIds = [ownerId, requesterId, otherRequesterId];

function vaultFixture(id: string) {
    return {
        id,
        ownerId,
        name: `Secret vault name ${id}`,
        description: null,
        encryptedContent: "encrypted-fixture",
        encryptedDek: "encrypted-dek",
        encryptionNonce: "nonce",
        encryptionTag: "tag",
        status: "ACTIVE",
        overallTtlSeconds: 3600,
        firstSharedAt: null,
        expiresAt: null,
        expiryPolicy: "REVOKE_ACCESS" as const,
    };
}

async function run(): Promise<void> {
    try {
        await db.insert(users).values(userIds.map((id) => ({
            id,
            cognitoSub: `access-list-${id}`,
            email: `access-list-${id}@example.test`,
            emailVerified: true,
        })));
        await db.insert(vaults).values(vaultIds.map(vaultFixture));

        const first = await createAccessRequestService(vaultIds[0], requesterId, "first");
        const second = await createAccessRequestService(vaultIds[1], requesterId);
        await createAccessRequestService(vaultIds[0], otherRequesterId, "someone else");

        const own = await listOwnAccessRequestsService(requesterId, 50, 0);
        assert.equal(own.length, 2, "caller must see exactly their own requests");
        assert.deepEqual(
            new Set(own.map((r) => r.id)),
            new Set([first.id, second.id]),
            "other users' requests must not be listed",
        );
        assert.ok(own.every((r) => r.status === "PENDING"));
        assert.ok(
            own.every((r) => !Object.prototype.hasOwnProperty.call(r, "name")
                && !Object.prototype.hasOwnProperty.call(r, "vaultName")),
            "vault names must not be returned to requesters",
        );
        console.log("PASS: lists only the caller's access requests, without vault names");

        const page = await listOwnAccessRequestsService(requesterId, 1, 1);
        assert.equal(page.length, 1, "limit and offset must paginate");
        assert.notEqual(page[0].id, own[0].id, "offset must skip the first item");
        console.log("PASS: limit and offset paginate results");

        await cancelAccessRequestService(first.id, requesterId);
        const afterCancel = await listOwnAccessRequestsService(requesterId, 50, 0);
        const cancelled = afterCancel.find((r) => r.id === first.id);
        assert.equal(cancelled?.status, "CANCELLED");
        assert.ok(cancelled?.cancelledAt, "cancelled requests must include cancelledAt");
        console.log("PASS: cancelled requests show CANCELLED status");

        const none = await listOwnAccessRequestsService(ownerId, 50, 0);
        assert.equal(none.length, 0, "users with no requests get an empty list");
        console.log("PASS: users with no requests get an empty list");

        console.log("\nAccess request list integration test passed.");
    } finally {
        await db.delete(accessRequests).where(inArray(accessRequests.vaultId, vaultIds));
        await db.delete(notificationOutbox).where(inArray(notificationOutbox.recipientUserId, userIds));
        await db.delete(vaults).where(inArray(vaults.id, vaultIds));
        for (const id of userIds) await db.delete(users).where(eq(users.id, id));
        await pool.end();
    }
}

run().catch((error) => {
    console.error("Access request list integration test failed:", error);
    process.exitCode = 1;
});
