# Backup, retention and recovery

A recoverable backup set has four parts:

1. the PostgreSQL dump,
2. the private encrypted file-storage directory (`STORAGE_PATH`),
3. every KEK version that any retained backup still needs, held **separately** in the key-custody provider (never in the backup), and
4. the application release and migration version that produced the dump.

A database-only dump is not enough, because file blobs live outside the database. A backup without its KEKs cannot be decrypted.

The scripts are local tools. They don't provision cloud storage and cost nothing to run.

## Schedule and retention policy

| What | When | Kept |
|---|---|---|
| Full backup (`scripts/backup.sh` or `scripts/backup.ps1`) | Daily, at a quiet hour | Newest 30 archives (`BACKUP_KEEP_LAST=30`, about 30 days) |
| Off-machine copy of the newest archive | Weekly | At least 4 weekly copies, on an encrypted disk you control |
| Restore drill (see below) | Weekly, and after every migration release | Drill log kept for 1 year |
| KEK versions | As long as any retained backup uses them | Retire an old KEK only after the last backup that needs it has aged out |

These targets are the V1 starting point. A real RPO/RTO isn't established until a deployment's backup duration and restore time have been measured (see the drill log).

Retention counts archives, not days: each run deletes the oldest `vaultshare-*` archives beyond `BACKUP_KEEP_LAST` in `BACKUP_DIR`. Other files in that directory are left alone.

## What the scripts do

`backup` writes `vaultshare-<UTC timestamp>.tar.gz` (Linux/macOS) or `.zip` (Windows) containing:

- `database.dump`: `pg_dump` custom format, without ownership
- `private-storage.tar.gz` or `.zip`: the storage tree
- `SHA256SUMS`: checksums of both, verified on restore

The archive holds encrypted file blobs, but the database metadata is **not** encrypted by these scripts. Protect the whole destination: an encrypted disk, operator-only access, and never inside the repository or a web-served folder. The scripts create archives with owner-only permissions (`umask 077` on Linux/macOS).

The scripts never print connection strings, keys or file contents.

`pg_dump` and `pg_restore` must match the server's major version (17). On Windows, set `PG_BIN_DIR` to the folder containing them if they aren't on `PATH`.

## Create a backup

Linux/macOS (cron example: `15 3 * * *`):

```bash
DATABASE_URL=... STORAGE_PATH=/srv/vaultshare/private-storage \
BACKUP_DIR=/secure/vaultshare-backups BACKUP_KEEP_LAST=30 \
scripts/backup.sh
```

Windows (Task Scheduler, daily):

```powershell
$env:BACKUP_DIR = 'D:\vaultshare-backups'
$env:BACKUP_KEEP_LAST = '30'
./scripts/backup.ps1
```

`DATABASE_URL` and `STORAGE_PATH` come from the same environment as the API.

## Restore

Restore is destructive for the target database (`pg_restore --clean`), so it refuses to run unless `RESTORE_CONFIRM=YES` is set. Existing storage is never deleted: it is moved to `<STORAGE_PATH>.pre-restore-<timestamp>` before the backup's storage is put in place. The archive's checksums are verified before anything is changed.

```bash
RESTORE_CONFIRM=YES DATABASE_URL=... STORAGE_PATH=... scripts/restore.sh /secure/vaultshare-backups/vaultshare-20261207T031500Z.tar.gz
```

```powershell
$env:RESTORE_CONFIRM = 'YES'; ./scripts/restore.ps1 D:\vaultshare-backups\vaultshare-20261207T031500Z.zip
```

Stop the API and workers before restoring a live system, and start them only after the checks below pass.

## Restore drill procedure

Run against an **isolated** database and storage directory, never production.

1. Pick the newest archive and note its name (the backup ID).
2. Create an empty scratch database and an empty scratch storage path.
3. Make sure the KEK versions in use when the backup was taken are available to the key-custody provider.
4. Run the restore script with `RESTORE_CONFIRM=YES`, pointed at the scratch database and storage.
5. Check the migration version: the latest row in `drizzle.__drizzle_migrations` matches the release.
6. Compare row counts for `users`, `vaults`, `files`, `shares` and `notification_outbox` with the counts recorded at backup time.
7. Check that every active `files` row has its blob, and hash a sample of blobs.
8. Start the API against the scratch environment and open a representative vault and file as its owner, which proves decryption with the KEKs.
9. Record the date, backup ID, row counts, hash sample result, total restore time and pass/fail in the drill log.
10. Drop the scratch database and delete the scratch storage.

CI runs the automated version on every push (`npm run backup:recovery:test`). It backs up a scratch database and storage tree, wipes both, restores, and verifies row counts, file hashes, retention, the confirmation gate, and that existing storage is preserved. It does not cover steps 3, 5 and 8, which need a real deployment.

## Retention and deletion limits

Deleting an account or destroying a vault doesn't erase older backups. Deleted encrypted data can stay in retained archives until they age out of the 30-copy window. Don't claim backup erasure on deletion.

Don't upload archives to paid services without explicit approval.
