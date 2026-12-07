import type { Request, Response } from "express";
import { z } from "zod";

import { AppError } from "../../shared/app-error.js";
import { getAuthenticatedUserId } from "../../shared/get-authenticated-user.js";
import { listOwnAccessRequestsService } from "./access-request-list.service.js";

const querySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
});

export async function listOwnAccessRequestsController(
    req: Request,
    res: Response,
) {
    const query = querySchema.safeParse(req.query);

    if (!query.success) {
        throw new AppError(
            400,
            "INVALID_PARAMETERS",
            "limit must be 1-100 and offset must be 0 or greater.",
        );
    }

    const requests = await listOwnAccessRequestsService(
        getAuthenticatedUserId(req),
        query.data.limit,
        query.data.offset,
    );

    res.status(200).json({
        success: true,
        data: { requests, limit: query.data.limit, offset: query.data.offset },
    });
}
