-- D-915: the online web connects as its own login role mandat_web, never as a superuser. mandat_web holds nothing of
-- its own except Better Auth's four tables; for everything else it switches per transaction to authenticated (RLS as
-- the signed-in profile) or service_role (the server's writes), as apps/web/src/lib/server/sql.ts already does.
begin;
select plan(16);

select ok(exists (select 1 from pg_roles where rolname = 'mandat_web'), 'the role mandat_web exists');
select is((select rolsuper from pg_roles where rolname = 'mandat_web'), false, 'not a superuser');
select is((select rolcreaterole or rolcreatedb or rolreplication from pg_roles where rolname = 'mandat_web'), false, 'cannot create roles or databases, no replication');
select is((select rolbypassrls from pg_roles where rolname = 'mandat_web'), false, 'does not bypass RLS by itself');
select is((select rolinherit from pg_roles where rolname = 'mandat_web'), false, 'inherits nothing: other roles only by an explicit SET ROLE');
select is(
  (select array_agg(r.rolname::text order by r.rolname) from pg_auth_members m join pg_roles r on r.oid = m.roleid join pg_roles u on u.oid = m.member where u.rolname = 'mandat_web'),
  array['authenticated', 'service_role'], 'member of authenticated and service_role only (no pg_read_server_files, no postgres)');

set local role mandat_web;
select lives_ok($$ select count(*) from better_auth."user" $$, 'reads Better Auth''s tables');
select lives_ok($$ insert into better_auth.verification (id, identifier, value, "expiresAt") values ('v1', 'x', 'y', now()) $$, 'writes Better Auth''s tables');
select throws_ok($$ select count(*) from public.tasks $$, '42501', null, 'its own role reads no app table');
select throws_ok($$ select count(*) from private.api_keys $$, '42501', null, 'nor the sealed keys');
reset role;
-- SET ROLE is checked against the session user (a superuser in this test), so ask the catalog what mandat_web may do
select ok(pg_has_role('mandat_web', 'authenticated', 'SET') and pg_has_role('mandat_web', 'service_role', 'SET'), 'may switch to authenticated and service_role');
select ok(not pg_has_role('mandat_web', 'service_role', 'USAGE'), 'but holds service_role''s rights only after switching');
select ok(not pg_has_role('mandat_web', 'postgres', 'MEMBER') and not pg_has_role('mandat_web', 'pg_read_server_files', 'MEMBER') and not pg_has_role('mandat_web', 'pg_execute_server_program', 'MEMBER'), 'never postgres, never the server-file roles');


-- D-925: on a hosted database (Supabase) the owner who runs the migrations is not a superuser: it may make roles
-- (CREATEROLE) but may not even say NOSUPERUSER or NOBYPASSRLS. The login roles drop only the powers they hold.
select has_function('private', 'drop_login_powers', array['name'], 'private.drop_login_powers(name) exists');
create role mandat_t_owner createrole nologin;
grant usage on schema private to mandat_t_owner;
grant execute on function private.drop_login_powers(name) to mandat_t_owner;
set local role mandat_t_owner;
create role mandat_t_login nologin noinherit;
select lives_ok($$ select private.drop_login_powers('mandat_t_login') $$, 'an owner without SUPERUSER (as on Supabase) can run it');
reset role;
alter role mandat_t_login createdb inherit;
select private.drop_login_powers('mandat_t_login');
select is((select rolcreatedb or rolinherit from pg_roles where rolname = 'mandat_t_login'), false, 'it takes away the powers a role holds');

select * from finish();
rollback;
