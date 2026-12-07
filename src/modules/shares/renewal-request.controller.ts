import type { Request, Response } from "express";

import { AppError } from "../../shared/app-error.js";
import { getAuthenticatedUserId } from "../../shared/get-authenticated-user.js";
import {
    cancelRenewalRequestService,
    createRenewalRequestService,
    listOwnRenewalRequestsService,
    listVaultRenewalRequestsService,
    reviewRenewalRequestService,
} from "./renewal-request.service.js";
import {
    createRenewalRequestSchema,
    listQuerySchema,
    requestIdParamsSchema,
    reviewRenewalRequestSchema,
    shareCodeParamsSchema,
    vaultParamsSchema,
    vaultRequestParamsSchema,
} from "./renewal-request.validation.js";

function invalid(message: string): never {
    throw new AppError(400, "VALIDATION_ERROR", message);
}

/** POST /api/v1/shares/:shareCode/renewal-requests (reader) */
export async function createRenewalRequestController(req: Request, res: Response) {
    const params = shareCodeParamsSchema.safeParse(req.params);
    const body = createRenewalRequestSchema.safeParse(req.body);
    if (!params.success) invalid("Invalid share code.");
    if (!body.success) {
        invalid("Ask for more opens (1-1000), more time in seconds, or both, and include the share passphrase.");
    }
    const request = await createRenewalRequestService({
        shareCode: params.data.shareCode,
        readerId: getAuthenticatedUserId(req),
        passphrase: body.data.passphrase,
        additionalAccesses: body.data.additionalAccesses,
        ...(body.data.extendPostOpenBySeconds !== undefined
            ? { extendPostOpenBySeconds: body.data.extendPostOpenBySeconds }
            : {}),
        ...(body.data.message !== undefined ? { message: body.data.message } : {}),
    });
    res.status(201).json({ success: true, data: { request } });
}

/** GET /api/v1/renewal-requests (reader's own) */
export async function listOwnRenewalRequestsController(req: Request, res: Response) {
    const query = listQuerySchema.safeParse(req.query);
    if (!query.success) invalid("limit must be 1-100 and offset must be 0 or greater.");
    const requests = await listOwnRenewalRequestsService(
        getAuthenticatedUserId(req),
        query.data.limit,
        query.data.offset,
    );
    res.status(200).json({ success: true, data: { requests, limit: query.data.limit, offset: query.data.offset } });
}

/** PATCH /api/v1/renewal-requests/:requestId/cancel (reader) */
export async function cancelRenewalRequestController(req: Request, res: Response) {
    const params = requestIdParamsSchema.safeParse(req.params);
    if (!params.success) invalid("Invalid renewal request ID.");
    const request = await cancelRenewalRequestService(params.data.requestId, getAuthenticatedUserId(req));
    res.status(200).json({ success: true, data: { request } });
}

/** GET /api/v1/vaults/:id/renewal-requests (owner) */
export async function listVaultRenewalRequestsController(req: Request, res: Response) {
    const params = vaultParamsSchema.safeParse(req.params);
    if (!params.success) invalid("Invalid vault ID.");
    const requests = await listVaultRenewalRequestsService(params.data.id, getAuthenticatedUserId(req));
    res.status(200).json({ success: true, data: { requests } });
}

/** PATCH /api/v1/vaults/:id/renewal-requests/:requestId/review (owner) */
export async function reviewRenewalRequestController(req: Request, res: Response) {
    const params = vaultRequestParamsSchema.safeParse(req.params);
    const body = reviewRenewalRequestSchema.safeParse(req.body);
    if (!params.success) invalid("Invalid vault or renewal request ID.");
    if (!body.success) invalid("decision must be APPROVE or REJECT.");
    const result = await reviewRenewalRequestService({
        vaultId: params.data.id,
        requestId: params.data.requestId,
        ownerId: getAuthenticatedUserId(req),
        decision: body.data.decision,
        ...(body.data.responseMessage !== undefined ? { responseMessage: body.data.responseMessage } : {}),
    });
    res.status(200).json({ success: true, data: result });
}
