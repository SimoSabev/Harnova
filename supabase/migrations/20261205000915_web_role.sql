-- D-915: the online web's own login role. Before, the web connected as the database superuser; a bug in the web could
-- then read files, change roles or drop the database. mandat_web is NOT a superuser and inherits nothing: it reaches the
-- app's tables only through SET ROLE authenticated / service_role (apps/web/src/lib/server/sql.ts), and owns access to
-- Better Auth's tables only. It is created NOLOGIN; deploy/online/migrate.sh gives it LOGIN and its password from
-- MANDAT_WEB_DB_PASSWORD on the server, so the repository never holds a password.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'mandat_web') then create role mandat_web nologin noinherit; end if;
end $$;
alter role mandat_web nosuperuser nocreatedb nocreaterole noreplication nobypassrls noinherit;
grant authenticated, service_role to mandat_web;

grant usage on schema better_auth to mandat_web;
grant select, insert, update, delete on all tables in schema better_auth to mandat_web;
alter default privileges in schema better_auth grant select, insert, update, delete on tables to mandat_web;
