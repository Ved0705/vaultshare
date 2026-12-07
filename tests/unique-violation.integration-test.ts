import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";

import { db, pool } from "../src/db/client.js";
import { users } from "../src/db/schema/users.js";
import { vaults } from "../src/db/schema/vaults.js";
import { accessRequests } from "../src/db/schema/access-requests.js";
import { notificationOutbox } from "../src/db/schema/notification-outbox.js";
import { createUser } from "../src/modules/users/user.repository.js";
import { createAccessRequestService } from "../src/modules/shares/access-request.service.js";
import { isUniqueViolation } from "../src/shared/db-errors.js";

const ownerId = randomUUID();
const requesterId = randomUUID();
const vaultId = randomUUID();
const sub = `unique-violation-${randomUUID()}`;

async function run(): Promise<void> {
    try {
        // Helper: plain, wrapped and unrelated errors.
        assert.equal(isUniqueViolation({ code: "23505" }), true);
        assert.equal(isUniqueViolation(Object.assign(new Error("wrapped"), { cause: { code: "23505" } })), true);
        assert.equal(isUniqueViolation({ code: "23503" }), false);
        assert.equal(isUniqueViolation(new Error("other")), false);
        assert.equal(isUniqueViolation(null), false);
        console.log("PASS: helper detects plain and wrapped unique violations only");

        // The real error Drizzle throws for a duplicate user, which user provisioning
        // catches when two first requests race to create the same account.
        await createUser({ cognitoSub: sub, email: `${sub}@example.test`, emailVerified: true });
        let duplicateError: unknown;
        try {
            await createUser({ cognitoSub: sub, email: `${sub}@example.test`, emailVerified: true });
        } catch (error) {
            duplicateError = error;
        }
        assert.ok(duplicateError, "duplicate insert must fail");
        assert.equal(
            (duplicateError as { code?: string }).code,
            undefined,
            "fixture: Drizzle hides the SQLSTATE in cause (this is what broke the old check)",
        );
        assert.equal(isUniqueViolation(duplicateError), true);
        console.log("PASS: a real Drizzle duplicate-insert error is recognised (provisioning race path)");

        // Duplicate pending access request returns the intended 409, not a 500.
        await db.insert(users).values([ownerId, requesterId].map((id) => ({
            id, cognitoSub: `uv-${id}`, email: `uv-${id}@example.test`, emailVerified: true,
        })));
        await db.insert(vaults).values({
            id: vaultId, ownerId, name: "unique violation fixture", description: null,
            encryptedContent: "x", encryptedDek: "x", encryptionNonce: "n", encryptionTag: "t",
            status: "ACTIVE", overallTtlSeconds: 60, firstSharedAt: null, expiresAt: null,
            expiryPolicy: "REVOKE_ACCESS",
        });
        await createAccessRequestService(vaultId, requesterId);
        await assert.rejects(createAccessRequestService(vaultId, requesterId), (error: unknown) => {
            assert.equal((error as { statusCode?: number }).statusCode, 409);
            assert.equal((error as { code?: string }).code, "PENDING_REQUEST_EXISTS");
            return true;
        });
        console.log("PASS: a duplicate pending access request returns 409 PENDING_REQUEST_EXISTS");

        console.log("\nUnique violation integration test passed.");
    } finally {
        await db.delete(accessRequests).where(eq(accessRequests.vaultId, vaultId));
        await db.delete(notificationOutbox).where(inArray(notificationOutbox.recipientUserId, [ownerId, requesterId]));
        await db.delete(vaults).where(eq(vaults.id, vaultId));
        await db.delete(users).where(inArray(users.id, [ownerId, requesterId]));
        await db.delete(users).where(eq(users.cognitoSub, sub));
        await pool.end();
    }
}

run().catch((error) => {
    console.error("Unique violation integration test failed:", error);
    process.exitCode = 1;
});
