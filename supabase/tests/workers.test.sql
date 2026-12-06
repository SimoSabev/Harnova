-- D-939…D-944: the worker registry and the leases are private (no profile reads them); the web learns the system's
-- state only through public.system_status — counts, and its org's own queue only for an org the profile belongs to.
begin;
select plan(9);

select is(has_table_privilege('authenticated', 'private.workers', 'select'), false, 'a profile cannot read the worker registry');
select is(has_table_privilege('anon', 'private.worker_leases', 'select'), false, 'nobody signed out reads the leases');
select is(has_table_privilege('service_role', 'private.workers', 'update'), true, 'the worker (service_role) beats');
select is(has_function_privilege('anon', 'public.system_status(uuid)', 'execute'), false, 'anon cannot call system_status');
select is(has_function_privilege('authenticated', 'public.system_status(uuid)', 'execute'), true, 'a profile can call system_status');
select ok(exists (select 1 from pg_trigger where tgname = 'tasks_notify' and tgrelid = 'public.tasks'::regclass), 'a task change wakes LISTEN mandat_tasks');

insert into auth.users (id, email) values ('e1000000-0000-4000-8000-000000000001', 'ana@try.test'), ('e1000000-0000-4000-8000-000000000002', 'boris@try.test');
insert into public.orgs (id, name) values ('e2000000-0000-4000-8000-000000000001', 'ana'), ('e2000000-0000-4000-8000-000000000002', 'boris');
insert into public.members (org_id, user_id, role) values ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'owner'), ('e2000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000002', 'owner');
insert into public.repos (id, org_id, provider, full_name, remote_url) values ('e3000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001', 'local', 'local/a', 'file:///tmp/a.git');
insert into public.tasks (id, org_id, repo_id, type, agent, text) values ('t_ws_1', 'e2000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001', 'bugfix', 'claude', 'x');
insert into private.workers (id, host, storage, version, capacity) values ('w_tap00001', 'vps-1', 'vps-1', '0.1.0', 2);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((public.system_status('e2000000-0000-4000-8000-000000000001') ->> 'queued_org')::int, 1, 'Ana sees her org''s queue');
select is((public.system_status('e2000000-0000-4000-8000-000000000001') ->> 'workers_online')::int, 1, 'and the live worker');
select set_config('request.jwt.claims', '{"sub":"e1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is((public.system_status('e2000000-0000-4000-8000-000000000001') ->> 'queued_org')::int, 0, 'Boris asking for Ana''s org gets zeros, not her queue');
reset role;

select * from finish();
rollback;
