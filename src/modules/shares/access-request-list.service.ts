import { desc, eq } from "drizzle-orm";

import { db } from "../../db/client.js";
import { accessRequests } from "../../db/schema/access-requests.js";

/**
 * Lists access requests created by the caller. Only request metadata is
 * returned: vault names and other vault details are withheld because the
 * requester may not have access to the vault.
 */
export async function listOwnAccessRequestsService(
    requesterId: string,
    limit: number,
    offset: number,
) {
    return db
        .select({
            id: accessRequests.id,
            vaultId: accessRequests.vaultId,
            message: accessRequests.message,
            status: accessRequests.status,
            requestedAt: accessRequests.requestedAt,
            reviewedAt: accessRequests.reviewedAt,
            cancelledAt: accessRequests.cancelledAt,
            responseMessage: accessRequests.responseMessage,
        })
        .from(accessRequests)
        .where(eq(accessRequests.requesterId, requesterId))
        .orderBy(desc(accessRequests.requestedAt), desc(accessRequests.id))
        .limit(limit)
        .offset(offset);
}
