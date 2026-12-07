import { z } from "zod";

export const createRenewalRequestSchema = z.object({
    passphrase: z.string().min(1).max(128),
    additionalAccesses: z.number().int().min(0).max(1000).default(0),
    extendPostOpenBySeconds: z.number().int().positive().max(365 * 24 * 3600).optional(),
    message: z.string().trim().max(500).optional(),
}).strict().refine(
    (body) => body.additionalAccesses > 0 || body.extendPostOpenBySeconds !== undefined,
    "Ask for more opens, more time, or both.",
);

export const shareCodeParamsSchema = z.object({ shareCode: z.string().min(1).max(64) });
export const requestIdParamsSchema = z.object({ requestId: z.string().uuid() });
export const vaultRequestParamsSchema = z.object({ id: z.string().uuid(), requestId: z.string().uuid() });
export const vaultParamsSchema = z.object({ id: z.string().uuid() });

export const listQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
});

export const reviewRenewalRequestSchema = z.object({
    decision: z.enum(["APPROVE", "REJECT"]),
    responseMessage: z.string().trim().max(500).optional(),
}).strict();
