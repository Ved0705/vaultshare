import { and, desc, eq } from "drizzle-orm";

import { db } from "../../db/client.js";
import { notificationOutbox } from "../../db/schema/notification-outbox.js";
import { renewalRequests } from "../../db/schema/renewal-requests.js";
import { shares } from "../../db/schema/shares.js";
import { users } from "../../db/schema/users.js";
import { vaults } from "../../db/schema/vaults.js";
import { AppError } from "../../shared/app-error.js";
import { verifySharePassphrase } from "./passphrase-verification.service.js";
import { extendShareInTransaction } from "./share-extension.service.js";

const MAX_TOTAL_ACCESSES = 1000;

interface CreateRenewalRequestInput {
    shareCode: string;
    readerId: string;
    passphrase: string;
    additionalAccesses: number;
    extendPostOpenBySeconds?: number;
    message?: string;
}

function isUniqueViolation(error: unknown): boolean {
    // Drizzle wraps driver errors, so check the error and its cause.
    for (let current: unknown = error, depth = 0; current && depth < 3; depth++) {
        if (typeof current === "object" && "code" in current && current.code === "23505") return true;
        current = typeof current === "object" && "cause" in current ? current.cause : undefined;
    }
    return false;
}

/**
 * A reader asks the owner for more opens and/or more post-open time.
 *
 * Policy: renewal can only be requested while the reader's access window is
 * still open. Once the post-open window has expired (or the share was
 * revoked, or the vault is gone), access is permanently over and no request
 * can be made. A share that ran out of opens but is still inside its window
 * may ask for more.
 */
export async function createRenewalRequestService(input: CreateRenewalRequestInput) {
    if (input.additionalAccesses <= 0 && input.extendPostOpenBySeconds === undefined) {
        throw new AppError(
            400,
            "EMPTY_RENEWAL_REQUEST",
            "Ask for more opens, more time, or both.",
        );
    }

    let result;
    try {
        result = await db.transaction(async (tx) => {
            const now = new Date();

            const [initialShare] = await tx
                .select({ id: shares.id, vaultId: shares.vaultId })
                .from(shares)
                .where(and(eq(shares.shareCode, input.shareCode), eq(shares.readerId, input.readerId)))
                .limit(1);
            if (!initialShare) throw new AppError(404, "SHARE_NOT_FOUND", "Share not found.");

            // Lock the vault before the share to keep lock ordering consistent.
            const [vault] = await tx
                .select({ id: vaults.id, ownerId: vaults.ownerId, status: vaults.status, expiresAt: vaults.expiresAt })
                .from(vaults)
                .where(eq(vaults.id, initialShare.vaultId))
                .for("update")
                .limit(1);
            if (!vault || vault.status !== "ACTIVE" || (vault.expiresAt && vault.expiresAt <= now)) {
                throw new AppError(410, "VAULT_UNAVAILABLE", "This vault is no longer available.");
            }

            const [share] = await tx
                .select()
                .from(shares)
                .where(and(eq(shares.id, initialShare.id), eq(shares.readerId, input.readerId)))
                .for("update")
                .limit(1);
            if (!share) throw new AppError(404, "SHARE_NOT_FOUND", "Share not found.");

            if (share.status === "revoked" || (share.postOpenExpiresAt && share.postOpenExpiresAt <= now)) {
                throw new AppError(
                    410,
                    "SHARE_PERMANENTLY_EXPIRED",
                    "Your access to this vault has ended and can't be renewed.",
                );
            }
            const exhaustedByCount =
                share.status === "expired" && share.successfulOpenCount >= share.maxAccessCount;
            if (share.status !== "active" && !exhaustedByCount) {
                throw new AppError(409, "SHARE_NOT_RENEWABLE", "This share can't be renewed.");
            }

            if (share.maxAccessCount + input.additionalAccesses > MAX_TOTAL_ACCESSES) {
                throw new AppError(
                    400,
                    "ACCESS_LIMIT_TOO_LARGE",
                    `The total number of opens can't exceed ${MAX_TOTAL_ACCESSES}.`,
                );
            }
            if (input.extendPostOpenBySeconds !== undefined) {
                if (share.firstOpenedAt === null) {
                    throw new AppError(
                        409,
                        "SHARE_NOT_OPENED",
                        "More time can only be requested after you have opened the share.",
                    );
                }
                if (share.postOpenTtlSeconds === null) {
                    throw new AppError(
                        409,
                        "POST_OPEN_TTL_NOT_CONFIGURED",
                        "This share has no time limit to extend.",
                    );
                }
            }

            const validPassphrase = await verifySharePassphrase({
                tx,
                shareId: share.id,
                readerId: input.readerId,
                passphrase: input.passphrase,
            });
            // Return instead of throwing so the failed attempt is committed.
            if (!validPassphrase) return { kind: "invalid-passphrase" as const };

            const [request] = await tx
                .insert(renewalRequests)
                .values({
                    shareId: share.id,
                    vaultId: vault.id,
                    readerId: input.readerId,
                    additionalAccesses: input.additionalAccesses,
                    extendPostOpenBySeconds: input.extendPostOpenBySeconds ?? null,
                    message: input.message?.trim() || null,
                    status: "PENDING",
                })
                .returning({
                    id: renewalRequests.id,
                    status: renewalRequests.status,
                    additionalAccesses: renewalRequests.additionalAccesses,
                    extendPostOpenBySeconds: renewalRequests.extendPostOpenBySeconds,
                    requestedAt: renewalRequests.requestedAt,
                });

            await tx.insert(notificationOutbox).values({
                recipientUserId: vault.ownerId,
                eventType: "RENEWAL_REQUEST_CREATED",
            });

            return { kind: "success" as const, data: request };
        });
    } catch (error) {
        if (isUniqueViolation(error)) {
            throw new AppError(
                409,
                "PENDING_RENEWAL_EXISTS",
                "You already have a pending renewal request for this share.",
            );
        }
        throw error;
    }

    if (result.kind === "invalid-passphrase") {
        throw new AppError(401, "INVALID_PASSPHRASE", "The supplied passphrase is incorrect.");
    }
    return result.data;
}

const requestColumns = {
    id: renewalRequests.id,
    shareId: renewalRequests.shareId,
    vaultId: renewalRequests.vaultId,
    additionalAccesses: renewalRequests.additionalAccesses,
    extendPostOpenBySeconds: renewalRequests.extendPostOpenBySeconds,
    message: renewalRequests.message,
    status: renewalRequests.status,
    requestedAt: renewalRequests.requestedAt,
    reviewedAt: renewalRequests.reviewedAt,
    cancelledAt: renewalRequests.cancelledAt,
    responseMessage: renewalRequests.responseMessage,
};

/** The caller's own renewal requests, newest first. */
export async function listOwnRenewalRequestsService(readerId: string, limit: number, offset: number) {
    return db
        .select(requestColumns)
        .from(renewalRequests)
        .where(eq(renewalRequests.readerId, readerId))
        .orderBy(desc(renewalRequests.requestedAt), desc(renewalRequests.id))
        .limit(limit)
        .offset(offset);
}

export async function cancelRenewalRequestService(requestId: string, readerId: string) {
    const now = new Date();
    const [updated] = await db
        .update(renewalRequests)
        .set({ status: "CANCELLED", cancelledAt: now, updatedAt: now })
        .where(and(
            eq(renewalRequests.id, requestId),
            eq(renewalRequests.readerId, readerId),
            eq(renewalRequests.status, "PENDING"),
        ))
        .returning({ id: renewalRequests.id, status: renewalRequests.status, cancelledAt: renewalRequests.cancelledAt });

    if (!updated) {
        throw new AppError(404, "RENEWAL_REQUEST_NOT_FOUND", "Pending renewal request not found.");
    }
    return updated;
}

/** Renewal requests for one of the caller's vaults, with the reader's email and current share state. */
export async function listVaultRenewalRequestsService(vaultId: string, ownerId: string) {
    const [vault] = await db
        .select({ id: vaults.id })
        .from(vaults)
        .where(and(eq(vaults.id, vaultId), eq(vaults.ownerId, ownerId)))
        .limit(1);
    if (!vault) throw new AppError(404, "VAULT_NOT_FOUND", "Vault not found.");

    return db
        .select({
            ...requestColumns,
            readerId: renewalRequests.readerId,
            readerEmail: users.email,
            share: {
                status: shares.status,
                maxAccessCount: shares.maxAccessCount,
                successfulOpenCount: shares.successfulOpenCount,
                postOpenExpiresAt: shares.postOpenExpiresAt,
            },
        })
        .from(renewalRequests)
        .innerJoin(users, eq(renewalRequests.readerId, users.id))
        .innerJoin(shares, eq(renewalRequests.shareId, shares.id))
        .where(eq(renewalRequests.vaultId, vaultId))
        .orderBy(desc(renewalRequests.requestedAt));
}

/**
 * Owner approves or rejects a renewal request. Approval extends the share
 * with exactly the requested amounts, using the same rules as the owner's
 * own "extend" action, so it fails if the reader's window has expired in
 * the meantime. The request then stays pending and can only be rejected.
 */
export async function reviewRenewalRequestService(input: {
    vaultId: string;
    requestId: string;
    ownerId: string;
    decision: "APPROVE" | "REJECT";
    responseMessage?: string;
}) {
    return db.transaction(async (tx) => {
        const [vault] = await tx
            .select({ id: vaults.id })
            .from(vaults)
            .where(and(eq(vaults.id, input.vaultId), eq(vaults.ownerId, input.ownerId)))
            .for("update");
        if (!vault) throw new AppError(404, "VAULT_NOT_FOUND", "Vault not found.");

        const [request] = await tx
            .select()
            .from(renewalRequests)
            .where(and(eq(renewalRequests.id, input.requestId), eq(renewalRequests.vaultId, vault.id)))
            .for("update");
        if (!request) throw new AppError(404, "RENEWAL_REQUEST_NOT_FOUND", "Renewal request not found.");
        if (request.status !== "PENDING") {
            throw new AppError(409, "RENEWAL_REQUEST_ALREADY_REVIEWED", "This renewal request has already been handled.");
        }

        let share = null;
        if (input.decision === "APPROVE") {
            share = await extendShareInTransaction(tx, {
                vaultId: vault.id,
                shareId: request.shareId,
                ownerId: input.ownerId,
                additionalAccesses: request.additionalAccesses,
                ...(request.extendPostOpenBySeconds !== null
                    ? { extendPostOpenBySeconds: request.extendPostOpenBySeconds }
                    : {}),
            });
        }

        const now = new Date();
        const [reviewed] = await tx
            .update(renewalRequests)
            .set({
                status: input.decision === "APPROVE" ? "APPROVED" : "REJECTED",
                reviewedBy: input.ownerId,
                reviewedAt: now,
                responseMessage: input.responseMessage?.trim() || null,
                updatedAt: now,
            })
            .where(eq(renewalRequests.id, request.id))
            .returning({
                id: renewalRequests.id,
                status: renewalRequests.status,
                reviewedAt: renewalRequests.reviewedAt,
                responseMessage: renewalRequests.responseMessage,
            });

        await tx.insert(notificationOutbox).values({
            recipientUserId: request.readerId,
            eventType: "RENEWAL_REQUEST_REVIEWED",
        });

        return { request: reviewed, share };
    });
}
