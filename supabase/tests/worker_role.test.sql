-- D-920: the online worker connects as its own login role mandat_worker, never as a superuser. It holds nothing of its
-- own; every session it opens starts as service_role (ALTER ROLE … SET role), the Supabase server role the worker's
-- queries were written for: the tasks of every org (bypassrls), the private functions and the sealed keys — and no
-- superuser rights (server files, roles, other databases).
begin;
select plan(15);

select ok(exists (select 1 from pg_roles where rolname = 'mandat_worker'), 'the role mandat_worker exists');
select is((select rolsuper from pg_roles where rolname = 'mandat_worker'), false, 'not a superuser');
select is((select rolcreaterole or rolcreatedb or rolreplication from pg_roles where rolname = 'mandat_worker'), false, 'cannot create roles or databases, no replication');
select is((select rolbypassrls from pg_roles where rolname = 'mandat_worker'), false, 'does not bypass RLS by itself');
select is((select rolinherit from pg_roles where rolname = 'mandat_worker'), false, 'inherits nothing: service_role only by its SET ROLE');
select is(
  (select array_agg(r.rolname::text order by r.rolname) from pg_auth_members m join pg_roles r on r.oid = m.roleid join pg_roles u on u.oid = m.member where u.rolname = 'mandat_worker'),
  array['service_role'], 'member of service_role only (no authenticated, no pg_read_server_files, no postgres)');
select ok(
  exists (select 1 from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where r.rolname = 'mandat_worker' and s.setdatabase = 0 and 'role=service_role' = any (s.setconfig)),
  'every session of mandat_worker starts as service_role');

-- SET ROLE is checked against the session user (a superuser in this test), so ask the catalog what mandat_worker may do
select ok(pg_has_role('mandat_worker', 'service_role', 'SET'), 'may switch to service_role');
select ok(not pg_has_role('mandat_worker', 'postgres', 'MEMBER') and not pg_has_role('mandat_worker', 'pg_read_server_files', 'MEMBER') and not pg_has_role('mandat_worker', 'pg_write_server_files', 'MEMBER') and not pg_has_role('mandat_worker', 'pg_execute_server_program', 'MEMBER'), 'never postgres, never the server-file roles');

-- what the worker's session (service_role) may do: every app table, the private tables it reads, the functions it calls
select is(
  (select array_agg(c.relname::text order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname <> 'ledger' and not (has_table_privilege('service_role', c.oid, 'select') and has_table_privilege('service_role', c.oid, 'insert') and has_table_privilege('service_role', c.oid, 'update') and has_table_privilege('service_role', c.oid, 'delete'))),
  null, 'service_role reads and writes every public table (the tasks of every org)');
select ok(has_table_privilege('service_role', 'public.ledger', 'select') and not has_table_privilege('service_role', 'public.ledger', 'update') and not has_table_privilege('service_role', 'public.ledger', 'delete'), 'the ledger stays append-only: read, and add only through private.ledger_append');
select ok((select rolbypassrls from pg_roles where rolname = 'service_role'), 'service_role bypasses RLS (it serves every org)');
select ok(has_table_privilege('service_role', 'private.api_keys', 'select') and has_table_privilege('service_role', 'private.hidden_tests', 'select'), 'reads the sealed keys and the stored hidden tests');
select ok(has_function_privilege('service_role', 'private.ledger_append(uuid, text, text, text, text)', 'execute') and has_function_privilege('service_role', 'private.store_api_key(uuid, text, bytea, bytea, text)', 'execute'), 'appends to the ledger and seals keys');

set local role service_role;
select throws_ok($$ select pg_read_file('postgresql.conf') $$, '42501', null, 'cannot read the server''s files');
reset role;

select * from finish();
rollback;
