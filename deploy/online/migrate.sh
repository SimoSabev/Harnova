#!/bin/sh
# D-912: the hosted Postgres — the Supabase shim (roles, auth.users) and every migration in name order, each once and
# each in one transaction. The same bookkeeping table as `pnpm local` (mandat_local.migrations, D-292), so a database
# made either way stays in step. Runs as the one-shot `migrate` service before the web and the worker start.
set -eu
PSQL="psql -v ON_ERROR_STOP=1 -X -q"
$PSQL -c "create schema if not exists mandat_local; create table if not exists mandat_local.migrations (name text primary key, applied_at timestamptz not null default now())"
applied() { [ "$($PSQL -At -c "select 1 from mandat_local.migrations where name = '$1'")" = "1" ]; }
if ! applied shim; then
  $PSQL -1 -f /mandat/supabase/shim/supabase-shim.sql -c "insert into mandat_local.migrations (name) values ('shim')"
  echo "applied shim"
fi
for f in $(ls /mandat/supabase/migrations/*.sql | sort); do
  n=$(basename "$f")
  case "$n" in *[!A-Za-z0-9._-]*) echo "bad migration name: $n" >&2; exit 1 ;; esac
  if ! applied "$n"; then
    $PSQL -1 -f "$f" -c "insert into mandat_local.migrations (name) values ('$n')"
    echo "applied $n"
  fi
done
echo "migrations up to date"
