import express from "express";
import helmet from "helmet";
import cors from "cors";
import { pinoHttp } from "pino-http";
import rateLimit from "express-rate-limit";
import { rateLimitStoreOptions } from "./middleware/security-rate-limit.js";
import { logger } from "./config/logger.js";
import { env } from "./config/env.js";
import { authenticate } from "./middleware/auth.middleware.js";
import { notFoundHandler } from "./middleware/not-found.js";
import { errorHandler } from "./middleware/error-handler.js";
import { getCurrentUser } from "./modules/users/user.controller.js";
import { deleteCurrentAccount } from "./modules/users/account-deletion.controller.js";
import vaultRoutes from "./modules/vaults/vault.routes.js";
import shareAccessRoutes from "./modules/shares/share-access.routes.js";
import accessRequestRoutes from "./modules/shares/access-request.routes.js";
import sharedFileRoutes from "./modules/files/shared-file.routes.js";
import folderRoutes from "./modules/folders/folder.routes.js";
import notificationRoutes from "./modules/notifications/notification.routes.js";
import { readerRenewalRequestRoutes } from "./modules/shares/renewal-request.routes.js";
import { auditRequest } from "./middleware/audit.middleware.js";
import { logoutController } from "./modules/users/auth-session.controller.js";
import { requireProvisionedUser } from "./middleware/require-provisioned-user.js";
import { listOwnAuditEventsController } from "./modules/audit/audit-history.controller.js";
import { randomUUID } from "node:crypto";
import { access, mkdir, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { pool } from "./db/client.js";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const READINESS_TIMEOUT_MS = 3000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    let timer: NodeJS.Timeout;
    return Promise.race([
        promise,
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("timeout")), ms); }),
    ]).finally(() => clearTimeout(timer));
}

const app = express();
app.disable("x-powered-by");
if (env.TRUST_PROXY_HOPS > 0) app.set("trust proxy", env.TRUST_PROXY_HOPS);

app.use(helmet(env.NODE_ENV === "production" ? {} : { hsts: false }));
app.use(cors({
    origin: (origin, callback) => {
        if (!origin || env.CORS_ORIGINS.includes(origin)) callback(null, true);
        else callback(null, false);
    },
    exposedHeaders: ["X-Request-ID"],
}));
app.use(pinoHttp({
    logger,
    genReqId(req, res) {
        const incoming = req.headers["x-request-id"];
        const requestId = typeof incoming === "string" && REQUEST_ID_PATTERN.test(incoming)
            ? incoming
            : randomUUID();
        res.setHeader("X-Request-ID", requestId);
        return requestId;
    },
    customProps: (req) => ({ requestId: req.id }),
    // Probes run every few seconds; don't flood the logs with them.
    autoLogging: { ignore: (req) => req.url === "/healthz" || req.url === "/readyz" },
}));
app.use(auditRequest);

const apiRateLimiter = rateLimit({
    ...rateLimitStoreOptions("global-api"),
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, error: { code: "RATE_LIMITED", message: "Too many requests. Please try again later." } },
});
app.use("/api/v1", apiRateLimiter);
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false }));

app.get("/health", (_req, res) => res.status(200).json({
    success: true, data: { status: "healthy", service: "VaultShare API" },
}));
app.get("/healthz", (_req, res) => res.status(200).json({ status: "ok" }));
app.get("/readyz", async (req, res) => {
    try {
        await withTimeout(pool.query("SELECT 1"), READINESS_TIMEOUT_MS);
        await mkdir(env.STORAGE_PATH, { recursive: true, mode: 0o700 });
        const storage = await stat(env.STORAGE_PATH);
        if (!storage.isDirectory()) throw new Error("storage unavailable");
        await access(env.STORAGE_PATH, constants.R_OK | constants.W_OK);
        res.status(200).json({ status: "ready", checks: { database: "ok", storage: "ok" } });
    } catch (error) {
        // Don't reveal which dependency failed or why to anonymous callers; log it instead.
        req.log.warn({ errorName: error instanceof Error ? error.name : "UnknownError" }, "Readiness check failed");
        res.status(503).json({ status: "not_ready" });
    }
});
app.get("/api/v1/auth/me", authenticate, getCurrentUser);
app.post("/api/v1/auth/logout", authenticate, logoutController);
app.delete("/api/v1/users/me", authenticate, deleteCurrentAccount);
app.get("/api/v1/audit-events", authenticate, requireProvisionedUser, listOwnAuditEventsController);
app.use("/api/v1/vaults", vaultRoutes);
app.use("/api/v1/folders", folderRoutes);
app.use("/api/v1/shares", shareAccessRoutes);
app.use("/api/v1/shares", sharedFileRoutes);
app.use("/api/v1/access-requests", accessRequestRoutes);
app.use("/api/v1/renewal-requests", readerRenewalRequestRoutes);
app.use("/api/v1/notifications", notificationRoutes);
app.use(notFoundHandler);
app.use(errorHandler);
export default app;
