-- D-1070…D-1072: a Claude subscription signed in on Harnova online itself. The web queues a login, a hosted worker runs
-- the unmodified CLI's sign-in and keeps the login in a profile volume on its own storage; the code a person pastes waits
-- in a private table only until the worker takes it. Members read their team's accounts and logins; nobody but the server
-- writes them or reads a code. A task of <cli>@<name> may go to a hosted worker only on the storage that holds the login.
begin;
select plan(18);

insert into auth.users (id, email) values
  ('e1000000-0000-4000-8000-000000000001', 'ana@a.invalid'),
  ('f1000000-0000-4000-8000-000000000001', 'boris@b.invalid');
insert into public.orgs (id, name) values ('e0000000-0000-4000-8000-00000000000a', 'a'), ('f0000000-0000-4000-8000-00000000000b', 'b');
insert into public.members (org_id, user_id, role, role_id) values
  ('e0000000-0000-4000-8000-00000000000a', 'e1000000-0000-4000-8000-000000000001', 'viewer', 'builtin:owner'),
  ('f0000000-0000-4000-8000-00000000000b', 'f1000000-0000-4000-8000-000000000001', 'viewer', 'builtin:owner');

-- 1–2. the tables and RLS
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.subscription_accounts'::regclass), 'accounts: RLS on and forced');
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.subscription_logins'::regclass), 'logins: RLS on and forced');

-- 3–6. what the server may store
set local role service_role;
insert into public.subscription_accounts (id, org_id, cli, name, state, storage, created_by) values
  ('e2000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-00000000000a', 'claude', 'lichno', 'signed_in', 'vps-1', 'e1000000-0000-4000-8000-000000000001'),
  ('e2000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-00000000000a', 'claude', 'work', 'pending', null, 'e1000000-0000-4000-8000-000000000001'),
  ('f2000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-00000000000b', 'claude', 'lichno', 'signed_in', 'vps-1', 'f1000000-0000-4000-8000-000000000001');
select throws_ok($$ insert into public.subscription_accounts (org_id, cli, name) values ('e0000000-0000-4000-8000-00000000000a', 'codex', 'chat') $$, '23514', null, 'ChatGPT cannot sign in on the hosted server');
select throws_ok($$ insert into public.subscription_accounts (org_id, cli, name) values ('e0000000-0000-4000-8000-00000000000a', 'claude', 'lichno') $$, '23505', null, 'one account of a name per team and CLI');
insert into public.subscription_logins (id, org_id, account_id, created_by) values
  ('e5000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-00000000000a', 'e2000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000001');
select throws_ok($$ insert into public.subscription_logins (org_id, account_id) values ('e0000000-0000-4000-8000-00000000000a', 'e2000000-0000-4000-8000-000000000002') $$, '23505', null, 'one live login per account');
select throws_ok($$ update public.subscription_logins set url = 'http://claude.ai/x' where id = 'e5000000-0000-4000-8000-000000000001' $$, '23514', null, 'the page is https only');
insert into private.subscription_login_codes (login_id, code) values ('e5000000-0000-4000-8000-000000000001', 'test-code-0000');
select is((select count(*)::int from private.subscription_login_codes), 1, 'the server keeps a pasted code until the worker takes it');

-- 8–11. the gate of the task queue
select is(private.hosted_account_ready('e0000000-0000-4000-8000-00000000000a', 'claude@lichno', 'vps-1'), true, 'a signed-in account on this storage runs here');
select is(private.hosted_account_ready('e0000000-0000-4000-8000-00000000000a', 'claude@lichno', 'vps-2'), false, 'not on a storage without the login');
select is(private.hosted_account_ready('e0000000-0000-4000-8000-00000000000a', 'claude@work', 'vps-1'), false, 'a pending account does not run');
select is(private.hosted_account_ready('e0000000-0000-4000-8000-00000000000a', 'codex@lichno', 'vps-1'), false, 'another CLI of the same name does not run');
reset role;

-- 12–18. members read their own team, write nothing, never see a code
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select array_agg(name order by name) from public.subscription_accounts), array['lichno', 'work'], 'team a reads its two accounts');
select is((select count(*)::int from public.subscription_logins), 1, 'and its login');
select throws_ok($$ insert into public.subscription_accounts (org_id, cli, name) values ('e0000000-0000-4000-8000-00000000000a', 'claude', 'mine') $$, '42501', null, 'a member cannot add an account directly');
select throws_ok($$ update public.subscription_logins set state = 'done' $$, '42501', null, 'nor change a login');
select throws_ok($$ select code from private.subscription_login_codes $$, '42501', null, 'nor read a pasted code');
select throws_ok($$ select private.hosted_account_ready('e0000000-0000-4000-8000-00000000000a', 'claude@lichno', 'vps-1') $$, '42501', null, 'nor ask the gate');
select set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select array_agg(name order by name) from public.subscription_accounts), array['lichno'], 'team b reads only its own');
reset role;

select * from finish();
rollback;
