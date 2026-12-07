#!/usr/bin/env bash
# Restore a backup made by scripts/backup.sh. Destructive for the target database;
# existing storage is moved aside, never deleted.
set -euo pipefail
umask 077

[[ "${RESTORE_CONFIRM:-}" == "YES" ]] || { echo "Refusing to restore: set RESTORE_CONFIRM=YES to confirm." >&2; exit 2; }
: "${DATABASE_URL:?DATABASE_URL must point to the intended restore database}"
: "${STORAGE_PATH:?STORAGE_PATH must point to the intended restore storage directory}"
archive="${1:?Usage: scripts/restore.sh <vaultshare-YYYYMMDDTHHMMSSZ.tar.gz>}"
[[ -f "$archive" ]] || { echo "Backup archive not found" >&2; exit 2; }

stage="$(mktemp -d)"
trap 'rm -rf -- "$stage"' EXIT
tar -xzf "$archive" -C "$stage" --no-same-owner
dir="$(find "$stage" -mindepth 1 -maxdepth 1 -type d -name 'vaultshare-*' -print -quit)"
[[ -n "$dir" && -f "$dir/database.dump" && -f "$dir/private-storage.tar.gz" ]] || { echo "Archive is incomplete" >&2; exit 2; }
if [[ -f "$dir/SHA256SUMS" ]]; then
  (cd "$dir" && sha256sum --quiet -c SHA256SUMS) || { echo "Archive checksum mismatch" >&2; exit 2; }
fi

pg_restore --clean --if-exists --no-owner --exit-on-error --dbname="$DATABASE_URL" "$dir/database.dump"

parent="$(dirname "$STORAGE_PATH")"
mkdir -p "$parent"
if [[ -e "$STORAGE_PATH" ]]; then
  aside="${STORAGE_PATH}.pre-restore-$(date -u +%Y%m%dT%H%M%SZ)"
  mv -- "$STORAGE_PATH" "$aside"
  echo "Existing storage moved to: $aside"
fi
storage_name="$(basename "$STORAGE_PATH")"
mkdir "$stage/storage"
tar -xzf "$dir/private-storage.tar.gz" -C "$stage/storage" --no-same-owner
extracted="$(find "$stage/storage" -mindepth 1 -maxdepth 1 -type d -print -quit)"
[[ -n "$extracted" ]] || { echo "Storage archive is empty" >&2; exit 2; }
mv -- "$extracted" "$parent/$storage_name"
echo "Restore completed. Verify application version, key availability, row counts and file hashes before serving traffic."
