#!/usr/bin/env bash
# 11.6 Restore a backup into a NEW database. It never touches the live one.
#
#   DATABASE_URL=postgres://user:pass@host:5432/leadmanager \
#     scripts/restore.sh backups/leadmanager-20261221T203000Z.dump leadmanager_restored
#
# Then, to use it: stop api and worker, point DATABASE_URL at the new database
# (or rename the databases), start them again. docs/Runbook.md has the full steps.
# Uploaded files: tar -xzf backups/uploads-<time>.tar.gz -C <UPLOAD_DIR>
set -euo pipefail
export PGOPTIONS="${PGOPTIONS:---client-min-messages=warning}"

: "${DATABASE_URL:?set DATABASE_URL (any database on the server; used to create the new one)}"
DUMP="${1:?usage: restore.sh <dump file> <new database name>}"
TARGET="${2:?usage: restore.sh <dump file> <new database name>}"
[ -f "$DUMP" ] || { echo "No such file: $DUMP" >&2; exit 1; }
[[ "$TARGET" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || { echo "Database name: lower-case letters, digits and _ only" >&2; exit 1; }

# The same server, another database: replace the path of the URL.
BASE="${DATABASE_URL%%\?*}"
QUERY=""
if [ "$BASE" != "$DATABASE_URL" ]; then QUERY="?${DATABASE_URL#*\?}"; fi
TARGET_URL="${BASE%/*}/$TARGET$QUERY"

if psql "$DATABASE_URL" -Atc "select 1 from pg_database where datname = '$TARGET'" | grep -q 1; then
  echo "Database $TARGET already exists; pick a new name." >&2
  exit 1
fi

# Server-wide pieces the dump can't carry: the tenant role (migration 006) and
# this login's membership in it, which dashboard requests need for SET ROLE.
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
  create role lm_tenant nologin;
exception when duplicate_object then null;
end $$;
do $$ begin
  execute format('grant lm_tenant to %I', current_user);
exception when others then null;
end $$;
SQL

psql "$DATABASE_URL" -qc "create database $TARGET"
pg_restore --no-owner --exit-on-error --dbname "$TARGET_URL" "$DUMP"
echo "Restored $DUMP into database $TARGET."
