-- D-920: the online worker's own login role. Before, the worker connected as the database superuser; a bug or a hostile
-- input in the worker could then read the server's files, change roles or drop the database. mandat_worker is NOT a
-- superuser and holds nothing of its own: every session it opens starts as service_role (the role setting below), the
-- server role its queries were written for (every org's tasks through bypassrls, the private functions, the sealed keys).
-- It is created NOLOGIN; deploy/online/migrate.sh gives it LOGIN and its password from MANDAT_WORKER_DB_PASSWORD on the
-- server, so the repository never holds a password. The desktop (`pnpm local`) is unchanged.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'mandat_worker') then create role mandat_worker nologin noinherit; end if;
end $$;
alter role mandat_worker nosuperuser nocreatedb nocreaterole noreplication nobypassrls noinherit;
grant service_role to mandat_worker;
alter role mandat_worker set role = 'service_role';
