import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";

import { db, pool } from "../src/db/client.js";
import { users } from "../src/db/schema/users.js";
import { vaults } from "../src/db/schema/vaults.js";
import { shares } from "../src/db/schema/shares.js";
import { shareCredentials } from "../src/db/schema/share-credentials.js";
import { passphraseAttempts } from "../src/db/schema/passphrase-attempts.js";
import { notificationOutbox } from "../src/db/schema/notification-outbox.js";
import { renewalRequests } from "../src/db/schema/renewal-requests.js";
import { createShareService } from "../src/modules/shares/share.service.js";
import { openShareService } from "../src/modules/shares/share-access.service.js";
import {
    cancelRenewalRequestService,
    createRenewalRequestService,
    listOwnRenewalRequestsService,
    listVaultRenewalRequestsService,
    reviewRenewalRequestService,
} from "../src/modules/shares/renewal-request.service.js";

const ownerId = randomUUID();
const strangerId = randomUUID();
const userIds = [ownerId, strangerId];
const vaultIds: string[] = [];
const passphrase = "Renewal-Test-Passphrase-123!";

async function fixture(options: { maxAccessCount: number; postOpenTtlSeconds: number | null }) {
    const readerId = randomUUID();
    const vaultId = randomUUID();
    userIds.push(readerId);
    vaultIds.push(vaultId);
    await db.insert(users).values({
        id: readerId, cognitoSub: `renewal-${readerId}`, email: `renewal-${readerId}@example.test`, emailVerified: true,
    });
    await db.insert(vaults).values({
        id: vaultId, ownerId, name: "Renewal fixture", description: null,
        encryptedContent: "unused", encryptedDek: "unused", encryptionNonce: "n", encryptionTag: "t",
        status: "ACTIVE", overallTtlSeconds: 86400, firstSharedAt: null, expiresAt: null, expiryPolicy: "REVOKE_ACCESS",
    });
    const share = await createShareService({
        vaultId, ownerId, reader: { id: readerId }, permissions: ["WRITE"],
        maxAccessCount: options.maxAccessCount, postOpenTtlSeconds: options.postOpenTtlSeconds, passphrase,
    });
    return { readerId, vaultId, shareId: share.id, shareCode: share.shareCode };
}

const open = (f: { shareCode: string; readerId: string }) =>
    openShareService({ shareCode: f.shareCode, readerId: f.readerId, passphrase });

async function expectAppError(operation: Promise<unknown>, statusCode: number, code: string) {
    await assert.rejects(operation, (error: unknown) => {
        assert.equal((error as { statusCode?: number }).statusCode, statusCode, code);
        assert.equal((error as { code?: string }).code, code);
        return true;
    });
}

async function shareRow(id: string) {
    const [row] = await db.select().from(shares).where(eq(shares.id, id));
    return row!;
}

async function outboxCount(userId: string, eventType: string) {
    const rows = await db.select({ id: notificationOutbox.id }).from(notificationOutbox)
        .where(and(eq(notificationOutbox.recipientUserId, userId), eq(notificationOutbox.eventType, eventType)));
    return rows.length;
}

async function run(): Promise<void> {
    try {
        await db.insert(users).values([
            { id: ownerId, cognitoSub: `renewal-owner-${ownerId}`, email: `renewal-owner-${ownerId}@example.test`, emailVerified: true },
            { id: strangerId, cognitoSub: `renewal-stranger-${strangerId}`, email: `renewal-stranger-${strangerId}@example.test`, emailVerified: true },
        ]);

        // 1. A reader who ran out of opens (window still open) can ask; approval extends the share.
        {
            const f = await fixture({ maxAccessCount: 1, postOpenTtlSeconds: 3600 });
            await open(f);
            await expectAppError(open(f), 410, "ACCESS_LIMIT_REACHED");
            const before = await shareRow(f.shareId);
            assert.equal(before.successfulOpenCount, before.maxAccessCount, "fixture: opens exhausted");

            const request = await createRenewalRequestService({
                shareCode: f.shareCode, readerId: f.readerId, passphrase,
                additionalAccesses: 2, extendPostOpenBySeconds: 1800, message: "Need it once more",
            });
            assert.equal(request.status, "PENDING");
            assert.equal(await outboxCount(ownerId, "RENEWAL_REQUEST_CREATED"), 1, "owner is notified");

            const ownerList = await listVaultRenewalRequestsService(f.vaultId, ownerId);
            assert.equal(ownerList.length, 1);
            assert.equal(ownerList[0]!.readerEmail, `renewal-${f.readerId}@example.test`);
            await expectAppError(listVaultRenewalRequestsService(f.vaultId, strangerId), 404, "VAULT_NOT_FOUND");

            const { request: reviewed, share } = await reviewRenewalRequestService({
                vaultId: f.vaultId, requestId: request.id, ownerId, decision: "APPROVE",
            });
            assert.equal(reviewed!.status, "APPROVED");
            assert.equal(share!.maxAccessCount, 3);
            assert.equal(share!.status, "active");
            const after = await shareRow(f.shareId);
            assert.equal(
                after.postOpenExpiresAt!.getTime() - before.postOpenExpiresAt!.getTime(), 1800_000,
                "post-open window extended by exactly the requested time",
            );
            assert.equal(await outboxCount(f.readerId, "RENEWAL_REQUEST_REVIEWED"), 1, "reader is notified");
            await open(f);
            console.log("PASS: reader out of opens can request; approval adds opens and time and notifies both sides");

            await expectAppError(
                reviewRenewalRequestService({ vaultId: f.vaultId, requestId: request.id, ownerId, decision: "REJECT" }),
                409, "RENEWAL_REQUEST_ALREADY_REVIEWED",
            );
            console.log("PASS: a reviewed request can't be reviewed again");
        }

        // 2. Once the post-open window has expired, no request can be made (access is permanently over).
        {
            const f = await fixture({ maxAccessCount: 5, postOpenTtlSeconds: 3600 });
            await open(f);
            await db.update(shares).set({ postOpenExpiresAt: new Date(Date.now() - 1000) }).where(eq(shares.id, f.shareId));
            await expectAppError(createRenewalRequestService({
                shareCode: f.shareCode, readerId: f.readerId, passphrase, additionalAccesses: 1,
            }), 410, "SHARE_PERMANENTLY_EXPIRED");
            console.log("PASS: requests are refused after the reader's window has expired");
        }

        // 3. If the window expires while a request is pending, approval fails; the owner can still reject.
        {
            const f = await fixture({ maxAccessCount: 5, postOpenTtlSeconds: 3600 });
            await open(f);
            const request = await createRenewalRequestService({
                shareCode: f.shareCode, readerId: f.readerId, passphrase, additionalAccesses: 1,
            });
            await db.update(shares).set({ postOpenExpiresAt: new Date(Date.now() - 1000) }).where(eq(shares.id, f.shareId));
            await expectAppError(reviewRenewalRequestService({
                vaultId: f.vaultId, requestId: request.id, ownerId, decision: "APPROVE",
            }), 410, "SHARE_PERMANENTLY_EXPIRED");
            const [stillPending] = await db.select().from(renewalRequests).where(eq(renewalRequests.id, request.id));
            assert.equal(stillPending!.status, "PENDING", "failed approval leaves the request pending");
            const { request: rejected } = await reviewRenewalRequestService({
                vaultId: f.vaultId, requestId: request.id, ownerId, decision: "REJECT", responseMessage: "Too late",
            });
            assert.equal(rejected!.status, "REJECTED");
            assert.equal(rejected!.responseMessage, "Too late");
            console.log("PASS: approval re-checks expiry; an expired request can only be rejected");
        }

        // 4. Revoked shares, bad passphrases, duplicates, other readers and invalid amounts.
        {
            const f = await fixture({ maxAccessCount: 5, postOpenTtlSeconds: null });
            await open(f);

            await expectAppError(createRenewalRequestService({
                shareCode: f.shareCode, readerId: f.readerId, passphrase: "wrong-passphrase", additionalAccesses: 1,
            }), 401, "INVALID_PASSPHRASE");
            await expectAppError(createRenewalRequestService({
                shareCode: f.shareCode, readerId: strangerId, passphrase, additionalAccesses: 1,
            }), 404, "SHARE_NOT_FOUND");
            await expectAppError(createRenewalRequestService({
                shareCode: f.shareCode, readerId: f.readerId, passphrase, additionalAccesses: 0,
            }), 400, "EMPTY_RENEWAL_REQUEST");
            await expectAppError(createRenewalRequestService({
                shareCode: f.shareCode, readerId: f.readerId, passphrase, additionalAccesses: 996,
            }), 400, "ACCESS_LIMIT_TOO_LARGE");
            await expectAppError(createRenewalRequestService({
                shareCode: f.shareCode, readerId: f.readerId, passphrase, additionalAccesses: 0, extendPostOpenBySeconds: 60,
            }), 409, "POST_OPEN_TTL_NOT_CONFIGURED");
            console.log("PASS: wrong passphrase, other readers, empty, too-large and no-TTL requests are refused");

            const first = await createRenewalRequestService({
                shareCode: f.shareCode, readerId: f.readerId, passphrase, additionalAccesses: 1,
            });
            await expectAppError(createRenewalRequestService({
                shareCode: f.shareCode, readerId: f.readerId, passphrase, additionalAccesses: 2,
            }), 409, "PENDING_RENEWAL_EXISTS");
            console.log("PASS: only one pending request per share");

            await expectAppError(cancelRenewalRequestService(first.id, strangerId), 404, "RENEWAL_REQUEST_NOT_FOUND");
            const cancelled = await cancelRenewalRequestService(first.id, f.readerId);
            assert.equal(cancelled.status, "CANCELLED");
            const mine = await listOwnRenewalRequestsService(f.readerId, 50, 0);
            assert.equal(mine.length, 1);
            assert.equal(mine[0]!.status, "CANCELLED");
            assert.equal((await listOwnRenewalRequestsService(strangerId, 50, 0)).length, 0);
            console.log("PASS: readers can list and cancel only their own requests");

            await db.update(shares).set({ status: "revoked", revokedAt: new Date() }).where(eq(shares.id, f.shareId));
            await expectAppError(createRenewalRequestService({
                shareCode: f.shareCode, readerId: f.readerId, passphrase, additionalAccesses: 1,
            }), 410, "SHARE_PERMANENTLY_EXPIRED");
            console.log("PASS: revoked shares can't be renewed");
        }

        console.log("\nRenewal request integration test passed.");
    } finally {
        if (vaultIds.length) {
            const shareRows = await db.select({ id: shares.id }).from(shares).where(inArray(shares.vaultId, vaultIds));
            const shareIds = shareRows.map((r) => r.id);
            await db.delete(renewalRequests).where(inArray(renewalRequests.vaultId, vaultIds));
            if (shareIds.length) {
                await db.delete(passphraseAttempts).where(inArray(passphraseAttempts.shareId, shareIds));
                await db.delete(shareCredentials).where(inArray(shareCredentials.shareId, shareIds));
                await db.delete(shares).where(inArray(shares.id, shareIds));
            }
            await db.delete(vaults).where(inArray(vaults.id, vaultIds));
        }
        await db.delete(notificationOutbox).where(inArray(notificationOutbox.recipientUserId, userIds));
        await db.delete(users).where(inArray(users.id, userIds));
        await pool.end();
    }
}

run().catch((error) => {
    console.error("Renewal request integration test failed:", error);
    process.exitCode = 1;
});
