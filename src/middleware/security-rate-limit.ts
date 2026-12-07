import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { Request } from "express";
import { env } from "../config/env.js";
import { PostgresRateLimitStore } from "../infrastructure/rate-limit/postgres-store.js";

function identityAndIpKey(req: Request): string {
    return `${req.user?.cognitoSub ?? "anonymous"}:${ipKeyGenerator(req.ip ?? "0.0.0.0")}`;
}

export function rateLimitStoreOptions(limiterId: string) {
    return env.RATE_LIMIT_STORE === "postgres"
        ? { store: new PostgresRateLimitStore(limiterId) }
        : {};
}

const commonOptions = {
    windowMs: 15 * 60 * 1000,
    standardHeaders: "draft-8" as const,
    legacyHeaders: false,
    keyGenerator: identityAndIpKey,
    message: { success: false, error: { code: "RATE_LIMITED", message: "Too many requests. Please try again later." } },
};

export const passphraseRateLimiter = rateLimit({ ...commonOptions, ...rateLimitStoreOptions("passphrase"), limit: 5 });
export const fileOperationRateLimiter = rateLimit({ ...commonOptions, ...rateLimitStoreOptions("file-operation"), limit: 30 });
// Share creation can look readers up by email, so cap attempts to slow
// down anyone trying to discover which email addresses are registered.
export const shareCreationRateLimiter = rateLimit({ ...commonOptions, ...rateLimitStoreOptions("share-creation"), limit: 20 });
