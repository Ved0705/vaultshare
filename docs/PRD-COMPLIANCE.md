# VaultShare V1 — PRD Compliance Audit

**Audit basis:** approved VaultShare V1 requirements and decisions recorded in the project, compared with the repository implementation on the combined PR6b–6e branch.

**Status meanings**
- **Implemented:** corresponding backend behavior exists in the repository.
- **Implemented + regression coverage:** implementation and a repository integration/regression test exist. The current branch's CI result must still be checked before merge.
- **Partial / operational gate:** code exists, but production operation, external integration, or acceptance evidence is incomplete.
- **Gap / decision required:** approved behavior is not implemented, or the PRD does not define enough policy to implement it safely.

This is an engineering compliance audit, not a security certification or a claim of production readiness.

## 1. Approved architecture and non-negotiable constraints

| Requirement / decision | Repository evidence | Status |
|---|---|---|
| Modular layered monolith; no V1 microservices | Express application, domain modules, services, infrastructure and middleware | Implemented |
| Cognito access tokens authenticate callers; PostgreSQL is authoritative for application users and permissions | Cognito JWT verification, provisioned-user middleware, PostgreSQL user/share records | Implemented |
| READ and WRITE are per-vault share permissions; no permanent global Reader/Writer roles | Share permission arrays and service-level authorization | Implemented |
| V1 personal out-of-pocket cost must remain ₹0; no paid service without explicit approval | Local Docker PostgreSQL and Mailpit; cloud deployment is not required for local development | Hard constraint; deployment not approved |
| Secrets, vault content, passphrases and key material must not appear in logs or notification content | Logger redaction, normalized audit paths, metadata-only notification templates | Implemented controls; retain negative-test coverage |

## 2. Identity, account and session requirements

| Approved requirement | Implementation / evidence | Status |
|---|---|---|
| Cognito access-token authentication | Authentication middleware and protected API routes | Implemented |
| Application user provisioning and PostgreSQL authority | Provisioned-user middleware and users schema | Implemented |
| Logout/session termination | POST /api/v1/auth/logout stores token JTI in revocation table; authentication checks revocation | Implemented |
| User-initiated account deletion | DELETE /api/v1/users/me; retryable account-deletion workflow and worker | Implemented + database integration test |
| Account deletion destroys owned vault data, invalidates shares/copies and queues file cleanup | Account-deletion lifecycle and cascade integration tests | Implemented + regression coverage |
| Cognito identity is deleted as part of account deletion | Administrative Cognito call with retry path | Partial: CI does not call a live Cognito User Pool |
| Live Cognito sign-in, verification and provisioning | `npm run cognito:opt-in:test`: sign-in, the app's own token verifier, idempotent provisioning, and rejection of tampered, malformed and mismatched tokens; skips unless all `COGNITO_TEST_*` are set; manual-only `cognito-opt-in` CI job | Implemented; not yet run against a real development pool |
| Deleted-account tombstone and retry-safe finalization | Account-deletion service and integration test | Implemented + database integration test |

## 3. Folders and vault organization

| Approved requirement | Implementation / evidence | Status |
|---|---|---|
| Create folders | POST /api/v1/folders (added in this branch) | Implemented; CI pending |
| List only the caller's folders | GET /api/v1/folders (added in this branch) | Implemented; CI pending |
| Rename a folder | PATCH /api/v1/folders/:id (added in this branch) | Implemented; CI pending |
| Delete a folder without deleting its vaults | DELETE /api/v1/folders/:id; vaults detach to root | Implemented + integration coverage |
| Prevent cross-user folder access/mutation | Owner-scoped service predicates and 404 behavior | Implemented + integration coverage |

## 4. Vault creation, editing and encryption

| Approved requirement | Implementation / evidence | Status |
|---|---|---|
| AES-256-GCM vault content encryption | Encryption infrastructure and vault services | Implemented |
| Per-vault DEK protected by a KEK (envelope encryption) | Encryption service and versioned KEK columns | Implemented |
| KEK remains outside database | `KEY_PROVIDER` = env (default), permission-checked file, or opt-in AWS KMS (#32) | Implemented; production custody choice remains an operational gate |
| Argon2id share passphrase verification | Share credential service | Implemented |
| Vault metadata/content editable only before first successful reader open | Vault update and file upload lifecycle checks | Implemented; preserve regression coverage |
| Overall TTL starts when first shared, not at creation | First-share transaction in share creation | Implemented |
| New shares cannot bypass overall expiry | Share creation checks vault status and overall expiry | Implemented |
| Derived vaults receive fresh DEK and encryption context | WRITE approval creates a new vault/encryption context | Implemented |

## 5. Sharing, passphrases and access policy

| Approved requirement | Implementation / evidence | Status |
|---|---|---|
| Share with registered users using per-vault READ/WRITE permissions | Share creation and authorization services | Implemented |
| Custom passphrases | Share creation accepts 12–128 characters and stores only an Argon2id verifier | Implemented |
| Generate a strong passphrase for the owner | POST /api/v1/vaults/:id/shares/passphrase returns a fresh 32-character Base64URL passphrase (192 bits entropy); it is not persisted | Implemented in this branch; CI pending |
| Reader must authenticate and provide share passphrase | Share-open and shared-file validation | Implemented |
| Overall TTL takes precedence over per-reader post-open TTL | Lifecycle and share-access checks | Implemented + lifecycle tests |
| Per-reader post-open TTL begins on first successful open | First-open timestamp and expiry fields | Implemented |
| Once a reader's post-open TTL expires, that reader cannot regain access to the same vault | Replacement-share prevention | Implemented |
| Only successful opens consume access count; failed passphrases do not | Share-open transaction and attempt tracking | Implemented + share-access tests |
| Owner can extend exhausted access count while reader post-open window remains valid | PATCH /api/v1/vaults/:id/shares/:shareId/extend | Implemented |
| Owner can extend post-open TTL, capped by overall TTL | Share extension service | Implemented |
| Reader can submit renewal/additional-access request for owner approval | `renewal_requests` table; reader create/list/cancel and owner list/review endpoints; approval reuses the owner extension rules; email notifications both ways. Policy (decided): requests only while the post-open window is still open, so the permanent-expiry rule is unchanged | Implemented + integration coverage |
| Revoke one reader without affecting others | Individual share revocation | Implemented + isolation test |
| Revoke all shares | Revoke-all endpoint | Implemented |

## 6. Access requests, WRITE requests and derived-copy lineage

| Approved requirement | Implementation / evidence | Status |
|---|---|---|
| Reader can request access; owner can approve/reject | Access-request routes and services | Implemented |
| Reader can cancel pending access request | Cancellation endpoint | Implemented |
| WRITE recipient can submit proposed change | Share write-request endpoint | Implemented |
| Owner can approve or reject WRITE request | Owner review endpoint | Implemented |
| Rejected WRITE proposal cannot later be approved | Request state-transition checks | Implemented; retain regression coverage |
| Approval creates independent derived vault rather than overwriting source | WRITE approval service | Implemented |
| Copies of derived copies are supported with lineage | Parent/child lineage model | Implemented |
| Source revocation/expiry destroys all descendants and invalidates lineage shares | Shared lifecycle service | Implemented + multi-generation and race tests |
| DESTROY destroys root and descendants | Lifecycle service | Implemented |
| REVOKE_ACCESS retains source payload but destroys descendants | Lifecycle service | Implemented + lifecycle tests |
| Pending WRITE proposal payloads are cleared when source lifecycle ends | Lifecycle service | Implemented + lifecycle tests |

## 7. Files, storage, quotas and abuse controls

| Approved requirement | Implementation / evidence | Status |
|---|---|---|
| Encrypted file storage outside public web root | Private local storage and per-file encryption | Implemented |
| Support arbitrary file types | Upload filter validates filename and does not restrict MIME type | Implemented |
| Configurable maximum file size | MAX_FILE_SIZE_BYTES, default 10 MiB and hard maximum 100 MiB (added in this branch) | Implemented in this branch; CI pending |
| One file per upload request | Multer single-file upload | Implemented |
| Per-user or per-vault aggregate storage quota | Per-vault limits: 100 active files and 100 MiB. Per-user limit: 500 MiB across all vaults (`USER_STORAGE_QUOTA_BYTES`), serialised per owner with an advisory lock | Implemented + regression coverage |
| Global API rate limit | 100 requests per 15 minutes at /api/v1 | Implemented |
| Additional passphrase-attempt rate limit | 5 per 15 minutes by identity and IP, plus database-backed attempt tracking | Implemented |
| Additional file-operation rate limit | 30 per 15 minutes by identity and IP | Implemented |
| Distributed rate-limit store for multiple API replicas | `RATE_LIMIT_STORE=postgres` persists counters in PostgreSQL migration 0021; `memory` remains the default | Implemented + two-instance integration coverage |
| Pluggable key custody for vault DEKs | `KeyProvider` supports env (default), permission-checked file, and opt-in AWS KMS; rotation rewraps DEKs only | Implemented + integration coverage (#32) |
| Liveness/readiness probes and request correlation | `/healthz` (liveness), `/readyz` (PostgreSQL with a 3 s timeout, plus storage read/write), `X-Request-ID` on every response (well-formed client IDs echoed, others replaced), `requestId` on every request log line, redaction of sensitive keys at the top level and one level deep | Implemented + integration coverage |

Per-vault file-count and byte limits and the 500 MiB per-user quota are enforced in the upload service.

## 8. Notifications and audit history

| Approved requirement | Implementation / evidence | Status |
|---|---|---|
| Notify reader when a share is created | Transactional outbox event SHARE_CREATED | Implemented |
| Notify reader when a share is revoked | SHARE_REVOKED | Implemented |
| Notify owner when an access request is created | ACCESS_REQUEST_CREATED | Implemented |
| Notify requester when access request is reviewed | ACCESS_REQUEST_REVIEWED | Implemented |
| Notify owner when a WRITE request is created | WRITE_REQUEST_CREATED | Implemented |
| Notify requester when a WRITE request is reviewed | WRITE_REQUEST_REVIEWED | Implemented |
| Do not include sensitive content in emails | Generic metadata-only templates; no vault content/name, filename, share code, passphrase or request message/response | Implemented |
| Transactional notification enqueue and retry | Outbox write shares business transaction; worker retries up to five attempts and uses SKIP LOCKED | Implemented + Mailpit integration coverage |
| Notification delivery runs separately from API | npm run notifications:worker | Implemented; operator must start it |
| In-app/web notification inbox | `notifications` table filled by a trigger on `notification_outbox`, so every emailed event also lands in the inbox; list, unread count, mark-read and mark-all-read endpoints; topbar bell in the frontend; removed on account deletion | Implemented + integration and UI tests |
| Audit successful and denied API requests | Middleware records actor, sanitized route, method, resource UUID where available and status | Implemented |
| User can view own audit history | GET /api/v1/audit-events with bounded pagination (added in this branch) | Implemented in this branch; CI pending |
| Tamper-proof ledger / guaranteed synchronous audit writes | Audit persistence is asynchronous after response completion | Not guaranteed; do not claim tamper-proof or gap-free evidence |

## 9. Deletion, backups and recovery

| Approved requirement | Implementation / evidence | Status |
|---|---|---|
| Database records and encrypted blobs handled separately during deletion | Cleanup jobs and private storage worker | Implemented |
| Cleanup is retryable and terminal failures observable | Cleanup worker, retry states and cleanup status command | Implemented |
| Local backup includes PostgreSQL and private encrypted blobs | `scripts/backup.sh` and `scripts/backup.ps1`: custom-format `pg_dump` plus storage archive, SHA-256 checksums, 30-copy retention | Implemented + integration coverage (Linux scripts in CI) |
| Restore into isolated environment and verify row counts/file hashes | Restore scripts require `RESTORE_CONFIRM=YES`, verify checksums and move existing storage aside; the integration test checks row counts, file hashes, retention and the confirmation gate | Implemented + integration coverage; recorded operational drill still required |
| Backup retention and deletion propagation are defined | Daily schedule, 30-copy retention, weekly restore drill; deletions age out with retained copies | Policy documented; operator scheduling required |
| Account/vault deletion erases old backup copies immediately | Not supported; historical backups may retain prior encrypted data until retention expires | Not guaranteed; disclose in retention policy |

## 10. Documentation and release readiness

| Requirement | Evidence | Status |
|---|---|---|
| Architecture reflects current modules and workers | docs/ARCHITECTURE.md updated | Implemented in this branch |
| API reference covers registered routes and validation | docs/API.md updated | Implemented |
| Machine-readable OpenAPI contract | docs/openapi.yaml | Implemented |
| Local setup and worker commands | docs/SETUP.md and .env.example | Implemented |
| Security model and known limitations | docs/SECURITY.md | Implemented |
| Backup and recovery procedure | docs/BACKUP-RECOVERY.md | Documented; operational drill outstanding |
| Release and PRD status | This matrix and README | Implemented in this branch |

## 11. Remaining acceptance gates

These items cannot honestly be marked complete from repository code alone:

1. ~~**Reader renewal/additional-access requests**~~: implemented; requests are limited to an open post-open window.
2. ~~**In-app/web notifications**~~: implemented; the inbox mirrors emailed events.
3. ~~**Aggregate storage quotas**~~: 500 MiB per user, plus the per-vault limits.
4. **Production key custody:** choose env or file for a no-cost deployment, or separately approve KMS after current pricing review.
5. **Production email provider:** validate sender domain, deliverability, bounce handling and alerting. Mailpit is local test infrastructure only.
6. **Backup operations:** schedule daily scripts and complete a recorded weekly isolated restore drill; CI coverage alone is not an operational drill.
7. **Distributed rate limiting:** set `RATE_LIMIT_STORE=postgres` for multiple instances and validate database capacity.
8. **Monitoring and incident response:** configure alerting, ownership, and response runbooks.
9. **External security review:** complete independent penetration testing and dependency/security scanning.
10. **Frontend acceptance:** validate the actual client workflows with users; backend CI does not cover acceptance.
11. **Free-tier deployment validation:** verify real provider limits and costs before deployment; no paid infrastructure is approved.
12. **Live Cognito test:** configure dedicated development credentials and manually dispatch the opt-in test; destructive account deletion remains separately untested.

## 12. Audit conclusion

The backend now covers the main approved V1 workflows: encrypted vaults/files, Cognito-backed identity, per-vault sharing, access and WRITE requests, owner-controlled share extension/count renewal, derived-copy lineage, lifecycle destruction, account deletion, folder CRUD, metadata-only email notifications, audit capture/history, and configurable single-file upload size. Reader-submitted renewal requests and the in-app notification inbox are implemented.

Production-readiness work adds a shared PostgreSQL rate-limit store, pluggable key custody, backup/restore tooling with an automated restore test, health/readiness probes, request IDs with redacted structured logs, and an opt-in live Cognito test.

VaultShare is **not yet production-ready**. Frontend acceptance, free-tier deployment validation, production email, monitoring, independent security review, live Cognito validation, and a recorded restore drill remain release gates.
