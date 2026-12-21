#!/usr/bin/env bash
# 11.6 The tested restore: a backup only counts once it has been restored.
#
#   DATABASE_URL=postgres://... scripts/restore-test.sh [backup folder] [--compare]
#
# Restores the newest dump in the folder (default ./backups) into a scratch
# database, checks it, and drops the scratch database again:
# - every migration file is recorded as applied
# - the main tables exist, the Default organization is there
# - row-level security is still on, and dashboard requests still can't read CRM tokens
# - with --compare: row counts match DATABASE_URL (use it right after a backup)
# Exits non-zero on any failure, with an ALERT line (CloudWatch alarms on those).
# Run it weekly (the "backup" Compose service does) and after any change to backups.
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL}"
DIR="${1:-./backups}"
COMPARE="${2:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
MIGRATIONS="${MIGRATIONS_DIR:-$HERE/../apps/api/migrations}"

DUMP="$(ls -1t "$DIR"/leadmanager-*.dump 2>/dev/null | head -n 1 || true)"
if [ -z "$DUMP" ]; then
  echo "ALERT restore_test: no backup found in $DIR" >&2
  exit 1
fi
SCRATCH="restore_check_$(date -u +%Y%m%d%H%M%S)"
BASE="${DATABASE_URL%%\?*}"
QUERY=""
if [ "$BASE" != "$DATABASE_URL" ]; then QUERY="?${DATABASE_URL#*\?}"; fi
SCRATCH_URL="${BASE%/*}/$SCRATCH$QUERY"

cleanup() { psql "$DATABASE_URL" -qc "drop database if exists $SCRATCH" >/dev/null 2>&1 || true; }
trap cleanup EXIT

fail() {
  echo "ALERT restore_test: $1 (backup $DUMP)" >&2
  exit 1
}

echo "Restoring $DUMP into $SCRATCH..."
"$HERE/restore.sh" "$DUMP" "$SCRATCH" >/dev/null || fail "pg_restore failed"

q() { psql "$SCRATCH_URL" -Atc "$1"; }

expected="$(find "$MIGRATIONS" -maxdepth 1 -name '*.sql' | wc -l | tr -d ' ')"
applied="$(q "select count(*) from schema_migrations")"
[ "$applied" = "$expected" ] || fail "$applied migrations recorded, $expected files"

for table in organizations users websites conversations messages leads llm_calls documents chunks jobs; do
  [ "$(q "select to_regclass('public.$table') is not null")" = "t" ] || fail "table $table is missing"
done
[ "$(q "select count(*) from organizations where id = '00000000-0000-4000-8000-000000000001'")" = "1" ] \
  || fail "the Default organization is missing"
[ "$(q "select relrowsecurity from pg_class where relname = 'leads'")" = "t" ] || fail "row-level security is off on leads"
[ "$(q "select has_column_privilege('lm_tenant', 'integrations', 'access_token_enc', 'select')")" = "f" ] \
  || fail "dashboard requests could read CRM tokens"

if [ "$COMPARE" = "--compare" ]; then
  for table in organizations users conversations messages leads llm_calls documents chunks; do
    a="$(psql "$DATABASE_URL" -Atc "select count(*) from $table")"
    b="$(q "select count(*) from $table")"
    [ "$a" = "$b" ] || fail "$table has $a rows in the database and $b in the backup"
  done
fi

echo "Restore test passed: $DUMP restores, $applied migrations, security settings intact."
