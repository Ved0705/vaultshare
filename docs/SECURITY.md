# VaultShare — Security Architecture and Controls

## 1. Purpose and Scope

This document describes the security design and implemented controls in VaultShare.

VaultShare is a temporary secure file and secret-sharing application built as a modular layered monolith using Node.js, TypeScript, Express 5, and PostgreSQL.

The security model focuses on:
- Authenticated access and per-vault authorization.
- Encryption of vault content and uploaded files.
- Secure handling of share passphrases.
- Expiration, revocation, and permanent destruction.
- Isolation between readers and vaults.
- Safe handling of concurrent lifecycle and write operations.
- Deferred cleanup of encrypted storage.

This document distinguishes implemented controls from operational requirements that still need verification. It does not represent a production security certification.

## 2. Security Objectives

VaultShare aims to provide:

| Objective | Security expectation |
|---|---|
| Confidentiality | Vault content and stored file content remain encrypted. |
| Authorization | Users can access only resources permitted by authentication and vault-level permissions. |
| Integrity | Authenticated encryption detects unauthorized ciphertext modification. |
| Isolation | Revoking one reader's share does not revoke unrelated readers or destroy the source vault. |
| Expiration | Expired access cannot be used to continue accessing a vault. |
| Destruction | Destroyed vaults have their encrypted payload and key material cleared from the database. |
| Accountability | Lifecycle and access-related operations should be traceable without exposing secrets. |

## 3. Authentication and Authorization

### 3.1 Authentication

AWS Cognito is the identity provider.

The backend verifies Cognito access tokens before allowing access to protected routes. Authentication establishes the identity of the caller; it does not automatically grant access to every vault.

The application maintains its own user records in PostgreSQL.

Vault DEKs are wrapped by a `KeyProvider`: environment KEKs remain the default, a permission-checked local key file is available, and an AWS KMS adapter is opt-in. KMS is never contacted unless `KEY_PROVIDER=aws-kms` is explicitly selected. Keep previous KEK versions until all active rows and retained backups have been rewrapped or expired. `npm run kek:rotate -- --apply` rewraps stored vault and WRITE-request DEKs; it does not decrypt vault content or log key material.

### 3.2 Authorization

Authorization is evaluated separately from authentication.

Vault permissions are assigned per share:
- `READ`
- `WRITE`

Access decisions consider the applicable share, its status, permissions, passphrase verification, expiration, and access-count restrictions.

A user's permission on one vault must not be treated as permission on another vault.

### 3.3 Authorization boundaries

The backend must enforce authorization in business services, not rely solely on client-side checks.

Owner-only operations must verify ownership. Reader operations must verify the selected share and its permitted actions.

## 4. Encryption and Key Management

### 4.1 Envelope encryption

VaultShare uses server-managed envelope encryption.

- Each vault receives an independent Data Encryption Key (DEK).
- Vault content is encrypted using AES-256-GCM.
- The DEK is encrypted using a Key Encryption Key (KEK).
- Encrypted content, encrypted DEK, nonce, and authentication tag are persisted as encrypted vault data.
- The KEK is supplied through environment configuration and is not stored in vault database records.

### 4.2 Authenticated encryption

AES-256-GCM provides confidentiality and integrity verification.

Decryption must fail when the ciphertext or authentication data is invalid. Authentication tags must be verified before plaintext is accepted.

### 4.3 Key separation

A derived vault created after approval of a WRITE request receives a fresh encryption context and independent DEK. It must not reuse the source vault's DEK.

### 4.4 Versioned KEK envelopes and rotation

Vault and WRITE-request records carry a `kek_version`. The existing `VAULT_KEK_BASE64` remains KEK version 1 for backward compatibility. Version 2 is configured separately using `VAULT_KEK_V2_BASE64`; `VAULT_KEK_CURRENT_VERSION` controls which key encrypts newly created vault and WRITE-request DEKs.

The rotation utility rewraps the existing DEKs in both `vaults` and `write_requests` inside one PostgreSQL transaction. It does not decrypt/re-encrypt vault content. File DEKs are wrapped by their parent vault DEK, so they do not need individual rewrapping when the vault DEK's KEK envelope changes. A dry run is the default; `--apply` is required to commit.

Rotation procedure:
1. Take and verify a restorable database backup.
2. Stop the API, expiry scheduler, cleanup worker, and any other process that can write vault or WRITE-request records.
3. Keep the existing key in `VAULT_KEK_BASE64`; add a newly generated independent 32-byte key in `VAULT_KEK_V2_BASE64`.
4. Set `VAULT_KEK_CURRENT_VERSION=2` and apply database migrations.
5. Run `npm run kek:rotate` and confirm the dry-run counts.
6. Run `npm run kek:rotate -- --apply` to atomically rewrap all v1 envelopes.
7. Confirm no v1 records remain in either table, then run typecheck, build, and encryption/file tests before restarting services.
8. Retain KEK v1 in protected configuration until backup/recovery validation and a separately approved retirement procedure are complete. Never delete the old key automatically.

If rotation fails, the transaction is rolled back. Keep both keys configured and investigate before retrying. Never replace the v1 key with the v2 key or remove v1 while any v1 envelope or restorable backup may still require it.

Environment-based key storage is a development-stage mechanism, not a complete production KMS/HSM design. Secure KEK provisioning, access restrictions, backup and recovery, compromise response, and protection against deployment-secret leakage still require operational verification.

## 5. Passphrase Security

Share passphrases are verified using Argon2id-based password hashing.

Passphrases must not be stored or logged as plaintext.

Passphrase verification is separate from Cognito authentication. A valid Cognito identity does not bypass the passphrase requirement for a protected share.

Failed verification attempts must not increment the successful-open access counter.

## 6. Share Isolation

Share permissions are scoped to individual vault shares.

Revoking an individual reader's share must:
- Revoke the selected share.
- Preserve other readers' active shares.
- Preserve the source vault's encrypted payload.
- Preserve derived vaults and their lineage.

The share-revocation isolation integration test verifies these behaviors.

## 7. Vault Lifecycle Security

Vault lifecycle operations enforce the distinction between revoking access and permanently destroying content.

### 7.1 REVOKE_ACCESS

When the source vault is revoked or expires under the `REVOKE_ACCESS` policy:
- The source vault retains its encrypted payload.
- Reader shares across the lineage are invalidated.
- Descendant vaults are permanently destroyed.
- Encrypted WRITE proposal payloads are cleared.
- Pending WRITE requests are rejected.
- Cleanup jobs are queued for destroyed descendants.

### 7.2 DESTROY

When a vault is destroyed:
- Its encrypted content and key material are cleared from the vault record.
- Descendant vaults across the lineage are also destroyed.
- Shares associated with the affected lineage are invalidated.
- Pending WRITE requests are rejected and proposal payloads cleared.
- Cleanup jobs are queued for destroyed vault resources.

### 7.3 Expiration precedence

Overall vault expiration takes priority over an individual reader's post-open expiration.

Once an individual reader's post-open access period expires, that share cannot be used again.

A destroyed vault must not be restored through ordinary application operations.

### 7.4 Lifecycle verification

The lifecycle integration tests cover:
- Source revocation with root payload retention.
- Destruction of descendant generations.
- Share invalidation across the lineage.
- WRITE proposal payload clearing.
- Rejection of pending WRITE requests.
- Cleanup-job creation.
- DESTROY expiry of the root and descendants.

## 8. Concurrency and Transaction Safety

Lifecycle operations and WRITE-request review operations can affect the same vault records.

The implementation uses a consistent vault-first lock order for the relevant operations:
1. Source vault.
2. WRITE request.
3. Share, where applicable.

The WRITE approval versus source-revocation race test exercises competing operations and verifies the resulting lifecycle behavior.

Database transactions and row-level locking are used to protect state transitions from conflicting operations.

These tests provide targeted concurrency verification; they do not establish the absence of every possible race condition.

## 9. File Storage and Cleanup

Encrypted file blobs are stored in private local storage outside the publicly served application directory.

Storage keys are generated by the application rather than derived directly from user-supplied filenames.

Cleanup is handled asynchronously through cleanup jobs.

The cleanup worker:
- Claims eligible jobs with database locking.
- Processes file-blob and vault cleanup tasks.
- Treats an already-missing blob as successfully removed.
- Retries eligible failures with backoff.
- Marks jobs as failed after the configured maximum attempts.

A permanently failed cleanup job requires operational investigation. Database payload clearing and physical blob deletion are separate operations; a queued cleanup job must not be interpreted as proof that every physical file has already been deleted.

## 10. Logging and Sensitive Data

Sensitive values must not appear in application logs or error responses.

This includes:
- Plaintext vault content.
- Share passphrases.
- Encryption keys and decrypted key material.
- Authentication tokens.
- Sensitive file contents.

Logs should contain operational metadata sufficient for debugging without recording secret values.

The Pino logger redacts authorization and cookie headers, request URLs and share-code parameters, and common secret-bearing fields. Centralized request-error logging records error names and request methods rather than raw exception objects. Background workers use sanitized error metadata. Runtime negative tests proving that secrets never appear in logs are still required before production deployment.

## 11. Application-Level Security

The Express application uses Helmet security headers, enables HSTS in production, and applies a configured CORS origin allowlist. Production startup fails closed unless CORS_ORIGINS is explicitly supplied and every configured origin uses HTTPS. The default development origin is http://localhost:5173.

A global API rate limiter is applied to /api/v1 before body parsing. Authenticated share-open requests have an additional 5-per-15-minute identity-and-IP limit; file operations are limited to 30/15 minutes and share creation to 20/15 minutes. The passphrase-attempt counter remains scoped to each reader/share. `RATE_LIMIT_STORE=memory` is the single-instance default; setting it to `postgres` uses migration 0021 and shares counters across instances. Client keys are hashed before persistence. TRUST_PROXY_HOPS defaults to 0 and must be set to the exact trusted proxy hop count only after deployment topology is known. Request payloads are validated using Zod; uploads use Multer and application-controlled paths.

Run `npm run security:middleware:test` to verify production HSTS/security headers, CORS allowlisting, global 429 behavior, and Pino secret redaction.

These controls reduce common input and application exposure risks but do not replace:
- Per-identity and endpoint-specific abuse controls.
- Security monitoring and alerting.
- Automated negative tests for log and response leakage.
- Dependency vulnerability management.
- Production infrastructure hardening.

## 12. Threats and Mitigations

| Threat | Intended mitigation |
|---|---|
| Unauthorized API access | Cognito access-token verification |
| Unauthorized vault access | Per-vault authorization and share-state checks |
| Passphrase disclosure | Argon2id hashing and secret-safe handling |
| Database disclosure | Envelope encryption of vault content |
| Ciphertext modification | AES-256-GCM authentication |
| Cross-reader access | Individual share isolation |
| Expired-link reuse | Share and vault lifecycle checks |
| Source revocation bypass through derived copies | Descendant destruction across vault lineage |
| Concurrent approval and revocation | Consistent lock order and transactional state changes |
| Storage-path manipulation | Generated storage keys and private storage |
| Incomplete physical cleanup | Durable cleanup jobs, retries, and failure states |

## 13. Known Gaps and Production Readiness

The following areas must not be treated as complete merely because the core encryption and lifecycle tests pass:

- For multiple API instances, configure `RATE_LIMIT_STORE=postgres` and validate the database-backed counters and connection capacity; the default `memory` store remains process-local.
- Audit events record authenticated API activity without request bodies or secrets; asynchronous persistence can still have gaps. A 365-day prune command is available in dry-run mode by default.
- Production KMS/HSM-backed KEK storage, access policy, recovery, and compromise procedures.
- Production backup retention and deletion guarantees. Local manual backup/restore guidance is in docs/BACKUP-RECOVERY.md; no automatic immutable backup service is configured.
- External monitoring/alerting is not configured. The cleanup:status command reports queue counts and exits non-zero when FAILED jobs exist or pending age exceeds 15 minutes.
- Production notification security and delivery controls.
- Automated security scanning and dependency monitoring.
- API-response leakage tests for every sensitive failure path and complete two-identity IDOR coverage remain release gates.
- Production deployment hardening and incident-response procedures.

These are deployment- and operations-dependent release gates; repository code alone cannot complete them. A production KMS/HSM, validated rate-limit deployment configuration, backup retention/deletion guarantees, monitoring, incident response, and external penetration test require infrastructure and decisions not present in this repository.

## 14. Security Testing

The following targeted tests have been reported passing during development:

| Test | Verified behavior |
|---|---|
| `authorization:test` | Authorization permission checks |
| `encryption:test` | Encryption/decryption behavior |
| `storage:test` | Encrypted storage behavior |
| `lifecycle:test` | Vault lifecycle and descendant destruction |
| `file-cleanup:test` | Cleanup worker behavior |
| `write-race:test` | WRITE approval versus source-revocation race |
| `share-isolation:test` | Individual reader-share revocation isolation |

These are development integration tests, not a substitute for a full penetration test or independent security review.

### 14.1 Latest local validation run

The following checks were run locally after the versioned-KEK changes and reported passing:

| Check | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm run build` | PASS |
| `npm run encryption:test` | PASS, including KEK v1-to-v2 rewrap verification |
| `npm run storage:test` | PASS |

The database migration for KEK version columns was applied successfully. The `npm run kek:rotate` dry run completed successfully and reported zero vault rows and zero WRITE-request rows requiring rotation. No `--apply` operation was run because the dry-run found no rows to change. Keep both KEK versions available until the database contents and recovery requirements justify retiring an older key.

These results verify the reported local checks only. They do not mark the remaining runtime CORS/HSTS, rate-limit behavior, or log-leakage negative tests as complete.

## 15. Account Deletion

Account deletion is implemented as a retryable lifecycle workflow.

- The authenticated user is identified through the verified Cognito subject and matched to the application user record.
- The account is moved from `ACTIVE` to `DELETION_PENDING` before destructive work begins, blocking further application access.
- Vault data is destroyed and encrypted file cleanup is queued.
- The Cognito identity is deleted through the Cognito administrative API.
- Relational records are finalized while retaining a `DELETED` tombstone.
- If Cognito deletion fails, the account remains pending so the deletion worker can retry.

The workflow is designed to be safely retried. Account deletion tests are available through:

```bash
npm run account-deletion:test
```

Account deletion should be tested with dedicated development identities. Do not use a real production identity for destructive verification.

## 16. Security Status

### Runtime middleware verification

Run `npm run security:middleware:test`. The test starts the application in production mode on an ephemeral local port and checks CORS allow/reject behavior, HSTS and Helmet headers, global rate-limit HTTP 429 behavior, and representative Pino secret redaction. Authenticated route-specific limits should additionally be exercised with a Cognito/PostgreSQL test environment before release.

VaultShare has implemented core authentication, authorization, encryption, share isolation, lifecycle handling, and asynchronous cleanup mechanisms.

The project remains under development. Production readiness depends on completing the remaining security, operational, monitoring, backup, and deployment controls described above.


## 17. Audit history and notification privacy

The request audit middleware stores a normalized route (UUIDs and share codes are replaced with route placeholders), HTTP method, status code, actor identifiers when authenticated, and a resource UUID where available. It does not store request bodies or query strings. Authenticated users may retrieve their own paginated activity through `GET /api/v1/audit-events`; the endpoint does not expose other users' events. Persistence is asynchronous after the response finishes, so this application audit trail is operational evidence rather than a guaranteed, tamper-proof compliance ledger.

Notification events are written to a transactional outbox for share creation/revocation, access-request creation/review, and WRITE-request creation/review. Message content is generic and excludes vault contents, names, filenames, share codes, passphrases, and request messages/responses. The worker sends only to active users with verified email addresses, retries transient delivery failures up to five attempts, and runs separately from the API. Mailpit verifies local SMTP handoff only; production provider delivery and monitoring remain release gates.

## 18. Configurable upload limit

The single-file upload limit is configured through `MAX_FILE_SIZE_BYTES` (default 10 MiB, maximum 100 MiB). The upload middleware accepts arbitrary file types and validates the filename length; it enforces a per-vault cap of 100 active files and 100 MiB total active file bytes. A per-user aggregate quota (`USER_STORAGE_QUOTA_BYTES`, default 500 MiB) is enforced across all of the owner's vaults. Concurrent uploads by the same owner are serialised with a transaction-scoped advisory lock, so parallel uploads to different vaults cannot exceed it.
