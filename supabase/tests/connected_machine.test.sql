-- D-1022…D-1027: "Свързан компютър". A runner of kind task reports what it can run (names and status only); a run of a
-- task whose agent is a subscription or a saved connection goes only to a live runner of the same team that advertises
-- that agent; a silent runner (45 s) loses its run; members read their team's runs, never the run's data.
begin;
select plan(30);

insert into auth.users (id, email) values
  ('c1000000-0000-4000-8000-000000000001', 'ana@a.invalid'),
  ('c1000000-0000-4000-8000-000000000002', 'vera@a.invalid'),
  ('d1000000-0000-4000-8000-000000000001', 'boris@b.invalid');
insert into public.orgs (id, name) values ('c0000000-0000-4000-8000-00000000000a', 'a'), ('d0000000-0000-4000-8000-00000000000b', 'b');
insert into public.members (org_id, user_id, role, role_id) values
  ('c0000000-0000-4000-8000-00000000000a', 'c1000000-0000-4000-8000-000000000001', 'viewer', 'builtin:owner'),
  ('c0000000-0000-4000-8000-00000000000a', 'c1000000-0000-4000-8000-000000000002', 'viewer', 'builtin:viewer'),
  ('d0000000-0000-4000-8000-00000000000b', 'd1000000-0000-4000-8000-000000000001', 'viewer', 'builtin:owner');
insert into public.repos (id, org_id, provider, full_name, remote_url) values
  ('c3000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-00000000000a', 'local', 'local/a', 'file:///tmp/a.git'),
  ('d3000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-00000000000b', 'local', 'local/b', 'file:///tmp/b.git');
insert into public.tasks (id, org_id, repo_id, type, agent, text) values
  ('t_cm_sub', 'c0000000-0000-4000-8000-00000000000a', 'c3000000-0000-4000-8000-000000000001', 'bugfix', 'claude@simo', 'x'),
  ('t_cm_loc', 'c0000000-0000-4000-8000-00000000000a', 'c3000000-0000-4000-8000-000000000001', 'bugfix', 'claude+ollama', 'x'),
  ('t_cm_b', 'd0000000-0000-4000-8000-00000000000b', 'd3000000-0000-4000-8000-000000000001', 'bugfix', 'claude@simo', 'x');
-- runner A (team a, kind task), runner A2 (team a, outbox kinds only), runner B (team b, kind task)
insert into public.runners (id, org_id, name, kinds, secret_hash) values
  ('c4000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-00000000000a', 'simo-mac', '{task}', 'sha256:' || repeat('1', 64)),
  ('c4000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-00000000000a', 'vps-1', '{baseline}', 'sha256:' || repeat('2', 64)),
  ('d4000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-00000000000b', 'boris-pc', '{task}', 'sha256:' || repeat('3', 64));
create temp table run_ids (name text primary key, id uuid);
create temp table claimed (run_id uuid, task_id text, attempt int, agent text, input jsonb, bundle_sha256 text);
grant all on run_ids, claimed to authenticated, service_role;

-- 1–4. who needs a computer (the same rule as agentNeedsRunner in packages/contract)
select is(private.agent_needs_runner('claude@simo'), true, 'a subscription needs a computer');
select is(private.agent_needs_runner('claude+ollama'), true, 'a saved connection (a local model) needs a computer');
select is(private.agent_needs_runner('claude'), false, 'a key runs on the hosted worker');
select is(private.agent_needs_runner('fake:success'), false, 'a fake runs on the hosted worker');

-- 5–8. a heartbeat stores capabilities; only refs that need a computer; the kind must be task
set local role service_role;
select lives_ok($$ select private.runner_heartbeat('c4000000-0000-4000-8000-000000000001', '{"agents":[{"ref":"claude@simo"},{"ref":"claude+ollama"}]}'::jsonb, '{claude@simo,claude+ollama,claude}') $$, 'runner A beats with its capabilities');
select is((select agents from public.runners where id = 'c4000000-0000-4000-8000-000000000001'), '{claude+ollama,claude@simo}'::text[], 'a key ref is dropped: keys stay with the hosted workers');
select is(private.runner_can_take('c0000000-0000-4000-8000-00000000000a', 'claude@simo'), true, 'team a has a live computer for claude@simo');
select is(private.runner_can_take('c0000000-0000-4000-8000-00000000000a', 'codex@work'), false, 'nobody advertises codex@work');
select lives_ok($$ select private.runner_heartbeat('d4000000-0000-4000-8000-000000000001', '{}'::jsonb, '{claude@simo}') $$, 'runner B beats');
reset role;

-- 9–10. a runner without kind task never counts; a stale runner never counts
update public.runners set agents = '{claude@simo}', last_seen_at = now() where id = 'c4000000-0000-4000-8000-000000000002';
update public.runners set last_seen_at = now() - interval '1 minute' where id = 'd4000000-0000-4000-8000-000000000001';
set local role service_role;
select is(private.runner_can_take('d0000000-0000-4000-8000-00000000000b', 'claude@simo'), false, 'a runner silent for a minute is offline');
update public.runners set kinds = '{baseline}' where id = 'c4000000-0000-4000-8000-000000000001';
select is(private.runner_can_take('c0000000-0000-4000-8000-00000000000a', 'claude@simo'), false, 'a runner without kind task takes no task (vps-1 advertises it but is baseline only)');
update public.runners set kinds = '{task}' where id = 'c4000000-0000-4000-8000-000000000001';

-- 11–14. the hosted worker queues a run; only runner A claims it
insert into run_ids values ('sub', private.runner_run_create('c0000000-0000-4000-8000-00000000000a', 't_cm_sub', 1, 'claude@simo', 'w_tap00001', '{"contract":{},"options":{}}'::jsonb, '\x00'::bytea, 'sha256:' || repeat('a', 64)));
select throws_ok($$ select private.runner_run_create('c0000000-0000-4000-8000-00000000000a', 't_cm_sub', 1, 'claude', 'w_tap00001', '{}'::jsonb, '\x00'::bytea, 'sha256:' || repeat('a', 64)) $$, '23514', null, 'a key agent is never a runner run');
update public.runners set last_seen_at = now() where id = 'd4000000-0000-4000-8000-000000000001';
select is((select count(*)::int from private.runner_run_claim('d4000000-0000-4000-8000-000000000001', 4)), 0, 'team b''s computer never gets team a''s run');
select is((select count(*)::int from private.runner_run_claim('c4000000-0000-4000-8000-000000000002', 4)), 0, 'a baseline-only runner never gets a run');
insert into claimed select * from private.runner_run_claim('c4000000-0000-4000-8000-000000000001', 4);
select results_eq($$ select task_id, agent from claimed $$, $$ values ('t_cm_sub'::text, 'claude@simo'::text) $$, 'runner A claims the run of its agent');

-- 15–18. the holder beats, sends events, gets the bundle; another runner cannot
select is(private.runner_run_beat('c4000000-0000-4000-8000-000000000001', (select id from run_ids where name = 'sub')), false, 'the holder beats (no cancel)');
select is(private.runner_run_beat('d4000000-0000-4000-8000-000000000001', (select id from run_ids where name = 'sub')), null, 'another runner''s beat: refused');
select is(private.runner_run_events_add('c4000000-0000-4000-8000-000000000001', (select id from run_ids where name = 'sub'), '[{"kind":"text"}]'::jsonb, 0.01), true, 'the holder sends events');
select is(private.runner_run_bundle('d4000000-0000-4000-8000-000000000001', (select id from run_ids where name = 'sub')), null, 'another runner never gets the bundle');

-- 19–21. members see their team's runs, never the data (the input carries hidden tests)
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is((select runner_name from public.runner_runs where task_id = 't_cm_sub'), 'simo-mac', 'a viewer of team a sees which computer runs it');
select is(has_table_privilege('authenticated', 'private.runner_run_data', 'select'), false, 'nobody signed in reads the run''s input or bundle');
select set_config('request.jwt.claims', '{"sub":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from public.runner_runs), 0, 'team b sees none of team a''s runs');
reset role;

-- 22–24. a silent holder (45 s) loses the run; its late result is refused
update public.runner_runs set beat_at = now() - interval '46 seconds' where id = (select id from run_ids where name = 'sub');
set local role service_role;
select is((select state from private.runner_run_poll((select id from run_ids where name = 'sub'), 45)), 'lost', 'the hosted worker sees the run lost after 45 s');
select is(private.runner_run_finish('c4000000-0000-4000-8000-000000000001', (select id from run_ids where name = 'sub'), true, '{}'::jsonb, '[]'::jsonb, null), false, 'a lost run cannot be finished');
select is((select runner_name from private.runner_run_poll((select id from run_ids where name = 'sub'), 45)), 'simo-mac', 'the lost run still names the computer (the task says whom it waits for)');

-- 25–27. a queued run nobody can take is lost after 45 s; a fresh one is not
insert into run_ids values ('loc', private.runner_run_create('c0000000-0000-4000-8000-00000000000a', 't_cm_loc', 1, 'codex@work', 'w_tap00001', '{}'::jsonb, '\x00'::bytea, 'sha256:' || repeat('a', 64)));
select is((select state from private.runner_run_poll((select id from run_ids where name = 'loc'), 45)), 'queued', 'a fresh queued run waits');
update public.runner_runs set created_at = now() - interval '46 seconds' where id = (select id from run_ids where name = 'loc');
select is((select state from private.runner_run_poll((select id from run_ids where name = 'loc'), 45)), 'lost', 'queued 45 s with no computer for it → lost');

-- 28–30. a run finished by its holder: the result is the hosted worker's to read, then the data goes
insert into run_ids values ('sub2', private.runner_run_create('c0000000-0000-4000-8000-00000000000a', 't_cm_sub', 2, 'claude@simo', 'w_tap00001', '{}'::jsonb, '\x00'::bytea, 'sha256:' || repeat('a', 64)));
update public.runners set last_seen_at = now() where id = 'c4000000-0000-4000-8000-000000000001';
select is((select count(*)::int from private.runner_run_claim('c4000000-0000-4000-8000-000000000001', 4)), 1, 'runner A claims attempt 2');
select is(private.runner_run_finish('c4000000-0000-4000-8000-000000000001', (select id from run_ids where name = 'sub2'), true, '{"exit":0}'::jsonb, '[]'::jsonb, null), true, 'the holder finishes it');
select is((select result ->> 'exit' from private.runner_run_result((select id from run_ids where name = 'sub2'))), '0', 'the hosted worker reads the result');
reset role;

select * from finish();
rollback;
