import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireProvisionedUser } from "../../middleware/require-provisioned-user.js";
import {
    cancelRenewalRequestController,
    listOwnRenewalRequestsController,
    listVaultRenewalRequestsController,
    reviewRenewalRequestController,
} from "./renewal-request.controller.js";

/** Mounted at /api/v1/renewal-requests: the reader's own requests. */
export const readerRenewalRequestRoutes = Router();
readerRenewalRequestRoutes.use(authenticate, requireProvisionedUser);
readerRenewalRequestRoutes.get("/", listOwnRenewalRequestsController);
readerRenewalRequestRoutes.patch("/:requestId/cancel", cancelRenewalRequestController);

/** Mounted at /api/v1/vaults/:id/renewal-requests: the owner's review queue. */
export const ownerRenewalRequestRoutes = Router({ mergeParams: true });
ownerRenewalRequestRoutes.get("/", listVaultRenewalRequestsController);
ownerRenewalRequestRoutes.patch("/:requestId/review", reviewRenewalRequestController);
