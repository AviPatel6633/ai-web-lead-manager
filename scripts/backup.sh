#!/usr/bin/env bash
# 11.6 Backup: the database (pg_dump, custom format) and the uploaded files.
#
#   DATABASE_URL=postgres://... scripts/backup.sh [backup folder]     (default ./backups)
#
# Writes leadmanager-<UTC time>.dump (and uploads-<UTC time>.tar.gz when
# UPLOAD_DIR is set and exists), deletes backups older than BACKUP_KEEP_DAYS
# (default 14), and copies the new files to BACKUP_S3_URI when it is set and
# the aws CLI is installed. pg_dump must be the same major version as the server
# or newer. On the one-server setup the "backup" Compose service runs this nightly.
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL}"
DIR="${1:-./backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$DIR"

DUMP="$DIR/leadmanager-$STAMP.dump"
# Write to a temporary name first, so a half-written dump never looks complete.
# Privileges stay in the dump: the column grants that hide CRM tokens from
# dashboard requests (migration 008) must come back exactly.
pg_dump --format=custom --no-owner --file "$DUMP.partial" "$DATABASE_URL"
mv "$DUMP.partial" "$DUMP"
echo "Database: $DUMP ($(du -h "$DUMP" | cut -f1))"

FILES=("$DUMP")
if [ -n "${UPLOAD_DIR:-}" ] && [ -d "$UPLOAD_DIR" ]; then
  TAR="$DIR/uploads-$STAMP.tar.gz"
  tar -czf "$TAR.partial" -C "$UPLOAD_DIR" .
  mv "$TAR.partial" "$TAR"
  FILES+=("$TAR")
  echo "Uploads:  $TAR ($(du -h "$TAR" | cut -f1))"
fi

find "$DIR" -maxdepth 1 -type f \( -name 'leadmanager-*.dump' -o -name 'uploads-*.tar.gz' \) -mtime +"$KEEP_DAYS" -print -delete

if [ -n "${BACKUP_S3_URI:-}" ]; then
  if command -v aws >/dev/null; then
    for f in "${FILES[@]}"; do aws s3 cp --only-show-errors "$f" "$BACKUP_S3_URI/"; done
    echo "Copied to $BACKUP_S3_URI"
  else
    echo "ALERT backup: BACKUP_S3_URI is set but the aws CLI is missing; the off-server copy was skipped" >&2
  fi
fi
