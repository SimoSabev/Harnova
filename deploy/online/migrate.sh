#!/bin/sh
# D-923: the hosted Postgres — the Supabase shim (roles, auth.users) and every migration in name order, each once and
# each in one transaction. The same bookkeeping table as `pnpm local` (mandat_local.migrations, D-292), so a database
# made either way stays in step. Runs as the one-shot `migrate` service before the web and the worker start.
set -eu
PSQL="psql -v ON_ERROR_STOP=1 -X -q"
# D-949: several servers may deploy at once (a second worker VPS runs `migrate` too). Each step takes one advisory lock
# inside its transaction and checks the bookkeeping again under it, so each migration is applied exactly once.
LOCK="select pg_advisory_xact_lock(4801949);"
$PSQL -1 -c "$LOCK" -c "create schema if not exists mandat_local; create table if not exists mandat_local.migrations (name text primary key, applied_at timestamptz not null default now())"
applied() { [ "$($PSQL -At -c "select 1 from mandat_local.migrations where name = '$1'")" = "1" ]; }
# once: the file $2 under the lock, recorded as $1, unless another server got there first
apply_once() {
  $PSQL -1 -f - <<SQL
$LOCK
select exists (select 1 from mandat_local.migrations where name = '$1') as done \gset
\if :done
\else
\i $2
insert into mandat_local.migrations (name) values ('$1');
\echo applied $1
\endif
SQL
}
# D-935: a real Supabase database already has what the shim stands in for (roles, auth.users); MANDAT_DB_SUPABASE=1
if [ "${MANDAT_DB_SUPABASE:-0}" != "1" ] && ! applied shim; then
  apply_once shim /mandat/supabase/shim/supabase-shim.sql
fi
for f in $(ls /mandat/supabase/migrations/*.sql | sort); do
  n=$(basename "$f")
  case "$n" in *[!A-Za-z0-9._-]*) echo "bad migration name: $n" >&2; exit 1 ;; esac
  applied "$n" || apply_once "$n" "$f"
done
# D-926, D-931: the web and the worker sign in as mandat_web and mandat_worker (not superusers); their passwords only from
# this server's environment. psql's \getenv keeps them off the command line; :'pw' quotes each as a literal.
if [ -n "${MANDAT_WEB_DB_PASSWORD:-}" ]; then
  printf '%s\n' '\getenv pw MANDAT_WEB_DB_PASSWORD' "alter role mandat_web login password :'pw';" | $PSQL
  echo "mandat_web can sign in"
fi
if [ -n "${MANDAT_WORKER_DB_PASSWORD:-}" ]; then
  printf '%s\n' '\getenv pw MANDAT_WORKER_DB_PASSWORD' "alter role mandat_worker login password :'pw';" | $PSQL
  echo "mandat_worker can sign in"
fi
echo "migrations up to date"
