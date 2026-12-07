# VaultShare V1 — Release Readiness Checklist

This checklist is a gate, not a declaration that the service is production-ready. The V1 requirement of ₹0 personal out-of-pocket cost is mandatory. Do not provision paid infrastructure, enable billable AWS services, register paid domains, or add paid third-party services without explicit approval.

## 1. Repository and build

- [ ] Work from the intended release commit and a clean working tree.
- [ ] Install with the lockfile using npm ci.
- [ ] Apply all Drizzle migrations to an isolated release-test database.
- [ ] Run npm run typecheck and npm run build.
- [ ] Run every database-backed integration test with disposable test identities/data.
- [ ] Review dependency audit and security advisories.
- [ ] Confirm .env, real Cognito credentials, KEKs, tokens, SMTP credentials, and private-storage blobs are not committed.

## 2. Product acceptance

- [ ] Verify owner and reader workflows from the API and the actual client.
- [ ] Verify folder CRUD and cross-user isolation.
- [ ] Verify custom and generated passphrases; generated passphrases must be copied securely and are not retrievable later.
- [ ] Verify first-share overall TTL, first-successful-open post-open TTL, access-count behavior, and overall-TTL precedence.
- [ ] Verify owner-controlled extension and exhausted-count reactivation.
- [x] Reader-submitted renewal requests (allowed only while the post-open window is open).
- [ ] Verify WRITE approval/rejection and multi-generation derived-copy destruction.
- [ ] Verify account deletion with dedicated development Cognito identities.
- [ ] Add the `COGNITO_TEST_*` secrets for a dedicated development pool and run the manual `cognito-opt-in` workflow job.
- [x] Per-vault 100-file / 100-MiB limits and a 500 MiB per-user quota are enforced.
- [x] Build and test the in-app/web notification experience.

## 3. Security and privacy

- [ ] Keep Cognito access-token verification and PostgreSQL authorization authoritative.
- [ ] Store KEKs outside the database and verify backup/recovery access to historical key versions.
- [ ] Verify production CORS origins are explicit HTTPS origins and TRUST_PROXY_HOPS matches the actual topology.
- [ ] For multiple API instances, apply migration 0021, set `RATE_LIMIT_STORE=postgres`, and verify counters are shared across instances.
- [ ] Verify audit and application logs contain no secrets, request bodies, raw share codes, or plaintext content.
- [ ] Verify email content remains metadata-only.
- [ ] Review upload size, aggregate quota, storage path, file permissions, and memory limits.
- [ ] Complete independent security review / penetration testing and dependency scanning.

## 4. Operations and recovery

- [ ] Configure and supervise the API, expiry scheduler, cleanup worker, and notification worker as separate processes.
- [ ] Configure SMTP provider, sender authentication, bounce handling, retry monitoring, and delivery alerts.
- [ ] Point the platform's liveness check at `/healthz` and readiness at `/readyz`.
- [ ] Configure monitoring, alert routing, incident ownership, and operational runbooks; use `X-Request-ID` / `requestId` to correlate reports with logs.
- [x] Backup schedule and retention policy defined (docs/BACKUP-RECOVERY.md: daily, 30 copies, weekly drill).
- [ ] Schedule the backup script on the deployment host and measure backup and restore times to set RPO/RTO.
- [ ] Run and record a complete isolated restore drill using PostgreSQL dump, private encrypted blobs, matching KEK versions, and matching application/migration version.
- [ ] Verify cleanup jobs in FAILED state alert operators and have a recovery procedure.
- [ ] Verify account/vault deletion disclosures explain that retained backups may contain historical encrypted data until retention expires.

## 5. Cost and deployment

- [ ] Confirm every infrastructure component and usage limit against current pricing before deployment.
- [ ] Confirm the chosen V1 deployment path costs ₹0 personally; otherwise do not deploy until the user explicitly approves a different budget.
- [ ] Do not assume AWS free-tier eligibility, credits, or non-billable usage.
- [ ] Keep development Docker credentials and local ports out of production.
- [ ] Do not describe the service as production-ready until all applicable gates above are completed and evidenced.

## Current known blockers

These block calling VaultShare production-ready:

1. **Frontend acceptance:** the real client workflows haven't been accepted end to end by users. Unit tests and backend CI don't cover this.
2. **Zero-cost deployment validation:** no hosting path has been checked against current provider limits and pricing. Nothing may be deployed until a ₹0 path is confirmed.
3. **Live Cognito:** the opt-in test exists but hasn't been run against a real development pool, and account deletion's Cognito call has never run against one.
4. **Production email:** sender domain, deliverability and bounce handling aren't verified; Mailpit is local only.
5. **Key custody choice:** env or file for a ₹0 deployment, or approve KMS after a pricing review.
6. **Backup operations:** the scripts are tested in CI, but no scheduled backups or recorded restore drill exist for a real deployment.
7. **Monitoring and incident response:** probes and request IDs exist; alerting, ownership and runbooks don't.
8. **Independent security review** and dependency scanning haven't been done.
