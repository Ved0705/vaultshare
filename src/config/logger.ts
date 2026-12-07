import pino from "pino";
import { env } from "./env.js";

/** Field names that must never reach the logs, wherever they appear. */
const sensitiveKeys = [
    "password", "passphrase", "token", "accessToken", "refreshToken", "idToken", "secret",
    "dek", "kek", "content", "proposedContent", "vaultContent", "encryptedContent", "encryptedDek",
    "encryptionNonce", "encryptionTag", "VAULT_KEK_BASE64", "VAULT_KEK_V2_BASE64", "shareCode",
] as const;

export const sensitiveLogRedactionPaths = [
    "req.headers.authorization", "req.headers.cookie", "req.url", "req.originalUrl",
    "req.body", "req.query", "req.params", 'req.headers["x-share-code"]', 'req.headers["x-passphrase"]',
    'res.headers["set-cookie"]',
    // Top-level and one level deep (pino wildcards match a single level).
    ...sensitiveKeys,
    ...sensitiveKeys.map((key) => `*.${key}`),
];

export const logger = pino({
    level: env.NODE_ENV === "development" ? "debug" : "info",
    redact: { paths: sensitiveLogRedactionPaths, censor: "[REDACTED]" },
    timestamp: pino.stdTimeFunctions.isoTime,
    base: { service: "vaultshare-api" },
});
