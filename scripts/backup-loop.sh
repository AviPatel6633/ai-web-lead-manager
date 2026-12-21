#!/usr/bin/env bash
# 11.6 The "backup" Compose service: a backup every day, a restore test every
# Sunday (UTC), and a status file the worker reads to alert when backups stop
# (BACKUP_STATUS_FILE). Started by: docker compose --profile backup up -d
set -uo pipefail
DIR=/backups
while true; do
  started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  ok=true
  /scripts/backup.sh "$DIR" || ok=false
  if [ "$ok" = true ] && [ "$(date -u +%u)" = "7" ]; then
    /scripts/restore-test.sh "$DIR" || ok=false
  fi
  printf '{"time": "%s", "ok": %s}\n' "$started" "$ok" > "$DIR/status.json.tmp" && mv "$DIR/status.json.tmp" "$DIR/status.json"
  [ "$ok" = true ] || echo "ALERT backup: the backup or the restore test failed at $started; see the lines above" >&2
  sleep "${BACKUP_EVERY_SECONDS:-86400}"
done
