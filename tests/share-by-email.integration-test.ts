import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";

import { db, pool } from "../src/db/client.js";
import { users } from "../src/db/schema/users.js";
import { vaults } from "../src/db/schema/vaults.js";
import { shares } from "../src/db/schema/shares.js";
import { shareCredentials } from "../src/db/schema/share-credentials.js";
import { notificationOutbox } from "../src/db/schema/notification-outbox.js";
import { createShareService } from "../src/modules/shares/share.service.js";
import { createShareSchema } from "../src/modules/shares/share.validation.js";
import { AppError } from "../src/shared/app-error.js";

const ownerId = randomUUID();
const readerId = randomUUID();
const deletedId = randomUUID();
const unverifiedId = randomUUID();
const userIds = [ownerId, readerId, deletedId, unverifiedId];
const vaultId = randomUUID();
const email = (id: string) => `share-email-${id}@example.test`;

const baseInput = {
    vaultId,
    ownerId,
    permissions: ["READ"] as ("READ" | "WRITE")[],
    maxAccessCount: 3,
    postOpenTtlSeconds: null,
    passphrase: "Correct-Test-Passphrase-123!",
};

async function expectError(promise: Promise<unknown>, code: string, label: string) {
    try {
        await promise;
    } catch (error) {
        assert.ok(error instanceof AppError, `${label}: expected AppError`);
        assert.equal(error.code, code, `${label}: wrong error code`);
        return error;
    }
    assert.fail(`${label}: expected an error`);
}

async function run(): Promise<void> {
    try {
        await db.insert(users).values([
            { id: ownerId, cognitoSub: `se-${ownerId}`, email: email(ownerId), emailVerified: true },
            { id: readerId, cognitoSub: `se-${readerId}`, email: email(readerId), emailVerified: true },
            { id: deletedId, cognitoSub: `se-${deletedId}`, email: email(deletedId), emailVerified: true, status: "DELETED" },
            { id: unverifiedId, cognitoSub: `se-${unverifiedId}`, email: email(unverifiedId), emailVerified: false },
        ]);
        await db.insert(vaults).values({
            id: vaultId,
            ownerId,
            name: "Share by email fixture",
            description: null,
            encryptedContent: "unused",
            encryptedDek: "unused",
            encryptionNonce: "nonce",
            encryptionTag: "tag",
            status: "ACTIVE",
            overallTtlSeconds: 3600,
            firstSharedAt: null,
            expiresAt: null,
            expiryPolicy: "REVOKE_ACCESS",
        });

        // Validation: exactly one of readerId / readerEmail.
        const body = { permissions: ["READ"], maxAccessCount: 1, postOpenTtlSeconds: null, passphrase: "x".repeat(12) };
        assert.equal(createShareSchema.safeParse(body).success, false, "neither identifier must fail");
        assert.equal(createShareSchema.safeParse({ ...body, readerId, readerEmail: email(readerId) }).success, false, "both identifiers must fail");
        assert.equal(createShareSchema.safeParse({ ...body, readerEmail: "not-an-email" }).success, false, "invalid email must fail");
        const normalised = createShareSchema.safeParse({ ...body, readerEmail: `  ${email(readerId).toUpperCase()} ` });
        assert.ok(normalised.success && normalised.data.readerEmail === email(readerId), "email must be trimmed and lower-cased");
        console.log("PASS: validation requires exactly one reader identifier and normalises email");

        // Unknown, deleted and unverified accounts get the same generic error.
        const unknown = await expectError(createShareService({ ...baseInput, reader: { email: "nobody-here@example.test" } }), "READER_UNAVAILABLE", "unknown email");
        const deleted = await expectError(createShareService({ ...baseInput, reader: { email: email(deletedId) } }), "READER_UNAVAILABLE", "deleted account");
        const unverified = await expectError(createShareService({ ...baseInput, reader: { email: email(unverifiedId) } }), "READER_UNAVAILABLE", "unverified account");
        for (const error of [deleted, unverified]) {
            assert.equal(error.statusCode, unknown.statusCode, "status must not reveal account existence");
            assert.equal(error.message, unknown.message, "message must not reveal account existence");
        }
        console.log("PASS: unknown, deleted and unverified emails return one generic error");

        await expectError(createShareService({ ...baseInput, reader: { email: email(ownerId) } }), "INVALID_READER", "owner's own email");
        console.log("PASS: sharing with the owner's own email is rejected");

        const share = await createShareService({ ...baseInput, reader: { email: email(readerId).toUpperCase() } });
        assert.equal(share.readerId, readerId, "email lookup must resolve to the reader's account");
        console.log("PASS: sharing by email (case-insensitive) creates a share for the right reader");

        const byId = await expectError(createShareService({ ...baseInput, reader: { id: deletedId } }), "READER_NOT_FOUND", "deleted account by ID");
        assert.ok(byId);
        console.log("PASS: sharing by reader ID still works as before");

        console.log("\nShare by email integration test passed.");
    } finally {
        const shareRows = await db.select({ id: shares.id }).from(shares).where(eq(shares.vaultId, vaultId));
        const ids = shareRows.map((row) => row.id);
        if (ids.length) await db.delete(shareCredentials).where(inArray(shareCredentials.shareId, ids));
        await db.delete(notificationOutbox).where(inArray(notificationOutbox.recipientUserId, userIds));
        await db.delete(shares).where(eq(shares.vaultId, vaultId));
        await db.delete(vaults).where(eq(vaults.id, vaultId));
        await db.delete(users).where(inArray(users.id, userIds));
        await pool.end();
    }
}

run().catch((error) => {
    console.error("Share by email integration test failed:", error);
    process.exitCode = 1;
});
