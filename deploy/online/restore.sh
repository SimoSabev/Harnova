#!/bin/sh
# D-948: a backup of backup.sh back into an EMPTY database (a new Postgres, or a new Supabase project with
# MANDAT_DB_SUPABASE=1). Never over a live one: it stops if public.tasks exists. Order: the checksums; the shim (roles,
# auth.users) unless Supabase has them; the roles the migrations make (no login — migrate.sh gives the passwords);
# auth.users rows; our schemas. After it, `migrate` applies only migrations newer than the backup.
# Usage: MANDAT_RESTORE_CONFIRM=<PGDATABASE> restore.sh harnova-<stamp>
set -eu
OUT=${MANDAT_BACKUP_DIR:-/backup}
name=${1:-}
case "$name" in harnova-[0-9]*Z) ;; *) echo "usage: restore.sh harnova-<stamp> (ls $OUT)" >&2; exit 2 ;; esac
db=${PGDATABASE:-postgres}
[ "${MANDAT_RESTORE_CONFIRM:-}" = "$db" ] || { echo "set MANDAT_RESTORE_CONFIRM=$db to restore into $db" >&2; exit 2; }
base="$OUT/$name"
[ -f "$base.json" ] || { echo "no backup $name in $OUT" >&2; exit 2; }
(cd "$OUT" && sha256sum -c "$name.sha256" >/dev/null) || { echo "checksums do not match: $name" >&2; exit 1; }

export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"
PSQL="psql -v ON_ERROR_STOP=1 -X -q"
if [ "$($PSQL -At -c "select to_regclass('public.tasks') is not null")" = "t" ]; then
  echo "$db already has public.tasks: restore only into an empty database" >&2
  exit 2
fi
if [ "${MANDAT_DB_SUPABASE:-0}" != "1" ]; then
  $PSQL -1 -f /mandat/supabase/shim/supabase-shim.sql
fi
$PSQL -c "do \$\$ begin
  if not exists (select 1 from pg_roles where rolname = 'mandat_runner') then create role mandat_runner nologin nobypassrls; end if;
  if not exists (select 1 from pg_roles where rolname = 'mandat_web') then create role mandat_web nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'mandat_worker') then create role mandat_worker nologin noinherit; end if;
end \$\$"
# role memberships and settings are not in a schema dump: the same lines as migrations 915, 920, 921 (a test keeps them equal)
$PSQL -c "grant authenticated, service_role to mandat_web;" \
  -c "alter role mandat_web set search_path = better_auth, public, extensions;" \
  -c "grant service_role to mandat_worker;" \
  -c "alter role mandat_worker set role = 'service_role';"
pg_restore --exit-on-error --no-owner -d "$db" "$base.users.dump"
# an empty database already has the schema public (and its comment): restore everything else of the dump
list=$(mktemp)
trap 'rm -f "$list"' EXIT
pg_restore --list "$base.schemas.dump" | grep -v -E ' (SCHEMA - public|COMMENT - SCHEMA public) ' > "$list"
pg_restore --exit-on-error --no-owner -L "$list" -d "$db" "$base.schemas.dump"
echo "restored $name into $db: $($PSQL -At -c "select count(*) from mandat_local.migrations") migrations, $($PSQL -At -c "select count(*) from public.tasks") tasks"
