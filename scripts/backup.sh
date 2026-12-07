#!/usr/bin/env bash
# Back up the PostgreSQL database and private storage into one timestamped archive.
# Never prints connection strings, keys or file contents.
set -euo pipefail
umask 077

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${STORAGE_PATH:?STORAGE_PATH is required}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
BACKUP_KEEP_LAST="${BACKUP_KEEP_LAST:-30}"
[[ "$BACKUP_KEEP_LAST" =~ ^[1-9][0-9]*$ ]] || { echo "BACKUP_KEEP_LAST must be a positive integer" >&2; exit 2; }
[[ -d "$STORAGE_PATH" ]] || { echo "Storage directory does not exist" >&2; exit 2; }

mkdir -p "$BACKUP_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
name="vaultshare-$stamp"
dest="$BACKUP_DIR/$name"
[[ ! -e "$dest" && ! -e "$dest.tar.gz" ]] || { echo "A backup with this timestamp already exists" >&2; exit 2; }
mkdir "$dest"
trap 'rm -rf -- "$dest"' EXIT

pg_dump --dbname="$DATABASE_URL" --format=custom --no-owner --file "$dest/database.dump"
tar -C "$(dirname "$STORAGE_PATH")" -czf "$dest/private-storage.tar.gz" "$(basename "$STORAGE_PATH")"
(cd "$dest" && sha256sum database.dump private-storage.tar.gz > SHA256SUMS)
tar -C "$BACKUP_DIR" -czf "$dest.tar.gz" "$name"

# Retention: keep the newest BACKUP_KEEP_LAST archives (names sort by timestamp).
ls -1 "$BACKUP_DIR" | grep -E '^vaultshare-[0-9]{8}T[0-9]{6}Z\.tar\.gz$' | sort -r \
  | tail -n +"$((BACKUP_KEEP_LAST + 1))" | while read -r old; do rm -f -- "$BACKUP_DIR/$old"; done

echo "Backup created: $dest.tar.gz"
