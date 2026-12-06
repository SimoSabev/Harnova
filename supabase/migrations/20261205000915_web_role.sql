-- D-926: the online web's own login role. Before, the web connected as the database superuser; a bug in the web could
-- then read files, change roles or drop the database. mandat_web is NOT a superuser and inherits nothing: it reaches the
-- app's tables only through SET ROLE authenticated / service_role (apps/web/src/lib/server/sql.ts), and owns access to
-- Better Auth's tables only. It is created NOLOGIN; deploy/online/migrate.sh gives it LOGIN and its password from
-- MANDAT_WEB_DB_PASSWORD on the server, so the repository never holds a password.
-- D-936: drop only the powers a role holds. On a hosted database (Supabase) the owner who runs the migrations is not a
-- superuser: it may make roles (CREATEROLE) but may not even say NOSUPERUSER or NOBYPASSRLS, so a plain
-- "alter role ... nosuperuser nobypassrls" fails there although the role never had either.
create or replace function private.drop_login_powers(r name) returns void
language plpgsql set search_path = pg_catalog as $$
declare
  p pg_roles%rowtype;
  a text := '';
begin
  select * into strict p from pg_roles where rolname = r;
  if p.rolsuper then a := a || ' nosuperuser'; end if;
  if p.rolcreatedb then a := a || ' nocreatedb'; end if;
  if p.rolcreaterole then a := a || ' nocreaterole'; end if;
  if p.rolreplication then a := a || ' noreplication'; end if;
  if p.rolbypassrls then a := a || ' nobypassrls'; end if;
  if p.rolinherit then a := a || ' noinherit'; end if;
  if a <> '' then execute format('alter role %I%s', r, a); end if;
end $$;
revoke all on function private.drop_login_powers(name) from public;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'mandat_web') then create role mandat_web nologin noinherit; end if;
end $$;
select private.drop_login_powers('mandat_web');
grant authenticated, service_role to mandat_web;

grant usage on schema better_auth to mandat_web;
grant select, insert, update, delete on all tables in schema better_auth to mandat_web;
alter default privileges in schema better_auth grant select, insert, update, delete on tables to mandat_web;
