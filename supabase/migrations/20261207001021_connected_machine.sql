-- D-1022…D-1027: "Свързан компютър". A person's own computer joins the team as a runner of kind task (the same
-- registration as D-701). It reports in its heartbeat which agents it can run — subscriptions (<cli>@<account>) and
-- saved connections such as local models (<cli>+<id>) — as names and status only. The hosted worker keeps the task and
-- all its database work; the agent's run goes to a live runner of the same team that advertises the agent, through
-- public.runner_runs. A runner silent for 45 s loses its run (D-940's rule); the hosted worker then puts the task back
-- in the queue, where it waits until a computer for it is live again (coordination.ts claimNext). Nothing here holds a
-- login: the subscription stays on the computer (D-1021).

alter table public.runners drop constraint if exists runners_kinds_check;
alter table public.runners add constraint runners_kinds_check check (kinds <@ '{baseline,mcp_vet,harness_scan,task}'::text[]);
-- what the computer can run (RunnerCaps in packages/contract, checked at the edge) and the refs it advertises
alter table public.runners add column if not exists caps jsonb not null default '{}'::jsonb check (jsonb_typeof(caps) = 'object' and length(caps::text) <= 16384);
alter table public.runners add column if not exists agents text[] not null default '{}' check (cardinality(agents) <= 40);
grant select (caps, agents) on public.runners to authenticated;

-- D-1025: a task whose computer went silent goes back to the queue with this reason (workers.ts requeueForRunner)
alter table public.tasks drop constraint if exists tasks_retry_reason_check;
alter table public.tasks add constraint tasks_retry_reason_check check (retry_reason in ('channel', 'auto', 'human', 'conflict', 'rebase', 'ci', 'night', 'worker_lost', 'worker_stopped', 'runner_lost'));

-- the same rule as agentNeedsRunner (packages/contract/src/runner-task.ts): a subscription or a saved connection
create or replace function private.agent_needs_runner(p_agent text) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_agent ~ '^(claude|codex|gemini|copilot|kimi|antigravity|cursor|minimax)@[a-z0-9][a-z0-9-]{0,31}$'
               or p_agent ~ '^(claude|codex|gemini)\+[a-z0-9][a-z0-9-]{0,31}$', false)
$$;
grant execute on function private.agent_needs_runner(text) to authenticated, service_role;

create table if not exists public.runner_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  task_id text not null references public.tasks (id) on delete cascade,
  attempt int not null check (attempt between 1 and 100),
  agent text not null check (private.agent_needs_runner(agent)),
  -- the hosted worker that waits for the run (private.workers.id)
  worker text not null check (worker ~ '^w_[A-Za-z0-9_-]{4,64}$'),
  state text not null default 'queued' check (state in ('queued', 'running', 'done', 'failed', 'lost', 'cancelled')),
  runner_id uuid references public.runners (id) on delete set null,
  runner_name text check (runner_name is null or runner_name ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  cancel boolean not null default false,
  error text check (error is null or length(error) <= 300),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  beat_at timestamptz,
  finished_at timestamptz
);
create unique index if not exists runner_runs_one_live on public.runner_runs (task_id) where state in ('queued', 'running');
create index if not exists runner_runs_queue on public.runner_runs (org_id, created_at) where state = 'queued';
alter table public.runner_runs enable row level security;
alter table public.runner_runs force row level security;
revoke all on public.runner_runs from anon, authenticated;
grant select on public.runner_runs to authenticated;
create policy runner_runs_read on public.runner_runs for select to authenticated using ((select private.authorize('viewer', org_id)));

-- the run's input (contract, options — hidden tests among them), the project's bundle and the result: the server's only
create table if not exists private.runner_run_data (
  run_id uuid primary key references public.runner_runs (id) on delete cascade,
  input jsonb not null,
  bundle bytea not null,
  bundle_sha256 text not null check (bundle_sha256 ~ '^sha256:[0-9a-f]{64}$'),
  result jsonb,
  files jsonb
);
create table if not exists private.runner_run_events (
  id bigserial primary key,
  run_id uuid not null references public.runner_runs (id) on delete cascade,
  events jsonb not null check (jsonb_typeof(events) = 'array'),
  usd numeric
);
revoke all on private.runner_run_data, private.runner_run_events from public, anon, authenticated;
grant select, insert, update, delete on private.runner_run_data, private.runner_run_events to service_role;
grant usage on sequence private.runner_run_events_id_seq to service_role;

-- a live computer of the team that runs tasks and advertises the agent
create or replace function private.runner_can_take(p_org uuid, p_agent text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.runners r where r.org_id = p_org and r.revoked_at is null and 'task' = any (r.kinds)
                   and p_agent = any (r.agents) and r.last_seen_at > now() - interval '45 seconds')
$$;

-- POST /api/runner/heartbeat with caps: only the refs that need a computer are kept (a key is the hosted workers')
create or replace function private.runner_heartbeat(p_runner uuid, p_caps jsonb, p_agents text[]) returns void language sql security definer set search_path = '' as $$
  update public.runners r set last_seen_at = now(),
         caps = case when p_caps is null then r.caps else p_caps end,
         agents = case when p_agents is null then r.agents else
           coalesce((select array_agg(distinct a order by a) filter (where private.agent_needs_runner(a)) from unnest(p_agents) a), '{}') end
   where r.id = p_runner and r.revoked_at is null
$$;

-- the hosted worker queues the run of a task attempt (an older live run of the task is cancelled)
create or replace function private.runner_run_create(p_org uuid, p_task text, p_attempt int, p_agent text, p_worker text, p_input jsonb, p_bundle bytea, p_sha text) returns uuid
  language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  update public.runner_runs set state = 'cancelled', finished_at = now() where task_id = p_task and state in ('queued', 'running');
  insert into public.runner_runs (org_id, task_id, attempt, agent, worker) values (p_org, p_task, p_attempt, p_agent, p_worker) returning id into v_id;
  insert into private.runner_run_data (run_id, input, bundle, bundle_sha256) values (v_id, p_input, p_bundle, p_sha);
  return v_id;
end $$;

-- claim: the team's queued runs of an agent the runner advertises; SKIP LOCKED against another computer of the team
create or replace function private.runner_run_claim(p_runner uuid, p_limit int)
  returns table (run_id uuid, task_id text, attempt int, agent text, input jsonb, bundle_sha256 text)
  language sql security definer set search_path = '' as $$
  with r as (select x.id, x.org_id, x.name, x.agents from public.runners x where x.id = p_runner and x.revoked_at is null and 'task' = any (x.kinds)),
  c as (
    select q.id from public.runner_runs q, r
     where q.org_id = r.org_id and q.state = 'queued' and q.agent = any (r.agents)
     order by q.created_at limit greatest(1, least(p_limit, 4)) for update of q skip locked
  ), u as (
    update public.runner_runs q set state = 'running', runner_id = r.id, runner_name = r.name, claimed_at = now(), beat_at = now()
      from c, r where q.id = c.id
    returning q.id, q.task_id, q.attempt, q.agent
  )
  select u.id, u.task_id, u.attempt, u.agent, d.input, d.bundle_sha256 from u join private.runner_run_data d on d.run_id = u.id
$$;

-- the holder of a running run: beat (returns cancel; null = not the holder any more), events, bundle, finish
create or replace function private.runner_run_beat(p_runner uuid, p_run uuid) returns boolean language sql security definer set search_path = '' as $$
  update public.runner_runs q set beat_at = now() where q.id = p_run and q.runner_id = p_runner and q.state = 'running'
     and exists (select 1 from public.runners r where r.id = p_runner and r.revoked_at is null)
  returning q.cancel
$$;
create or replace function private.runner_run_events_add(p_runner uuid, p_run uuid, p_events jsonb, p_usd numeric) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if private.runner_run_beat(p_runner, p_run) is null then return false; end if;
  insert into private.runner_run_events (run_id, events, usd) values (p_run, p_events, p_usd);
  return true;
end $$;
create or replace function private.runner_run_bundle(p_runner uuid, p_run uuid) returns bytea language sql security definer set search_path = '' as $$
  select d.bundle from private.runner_run_data d join public.runner_runs q on q.id = d.run_id
   where q.id = p_run and q.runner_id = p_runner and q.state = 'running'
     and exists (select 1 from public.runners r where r.id = p_runner and r.revoked_at is null)
$$;
create or replace function private.runner_run_finish(p_runner uuid, p_run uuid, p_ok boolean, p_result jsonb, p_files jsonb, p_error text) returns boolean
  language plpgsql security definer set search_path = '' as $$
begin
  update public.runner_runs q set state = case when p_ok then 'done' else 'failed' end, finished_at = now(), error = left(p_error, 300)
   where q.id = p_run and q.runner_id = p_runner and q.state = 'running'
     and exists (select 1 from public.runners r where r.id = p_runner and r.revoked_at is null);
  if not found then return false; end if;
  update private.runner_run_data set result = p_result, files = p_files, bundle = '\x'::bytea where run_id = p_run;
  return true;
end $$;

-- the hosted worker waits: a running run whose holder is silent for p_stale seconds, or a queued run nobody live can
-- take for p_stale seconds, is lost; the state and the computer it was (or would be) on
create or replace function private.runner_run_poll(p_run uuid, p_stale int default 45) returns table (state text, runner_name text, error text, cancel boolean)
  language plpgsql security definer set search_path = '' as $$
begin
  update public.runner_runs q set state = 'lost', finished_at = now(), error = coalesce(q.error, 'runner_offline')
   where q.id = p_run and (
     (q.state = 'running' and q.beat_at < now() - make_interval(secs => p_stale))
     or (q.state = 'queued' and q.created_at < now() - make_interval(secs => p_stale) and not private.runner_can_take(q.org_id, q.agent)));
  return query select q.state, coalesce(q.runner_name, (select r.name from public.runners r where r.org_id = q.org_id and q.agent = any (r.agents) and r.revoked_at is null order by r.last_seen_at desc nulls last limit 1)), q.error, q.cancel
    from public.runner_runs q where q.id = p_run;
end $$;
create or replace function private.runner_run_take_events(p_run uuid, p_after bigint) returns table (id bigint, events jsonb, usd numeric)
  language sql security definer set search_path = '' as $$
  select e.id, e.events, e.usd from private.runner_run_events e where e.run_id = p_run and e.id > p_after order by e.id limit 100
$$;
create or replace function private.runner_run_result(p_run uuid) returns table (result jsonb, files jsonb) language sql security definer set search_path = '' as $$
  select d.result, d.files from private.runner_run_data d where d.run_id = p_run
$$;
-- after the hosted worker took the result: the data and the events go (the run row stays: who ran it, when)
create or replace function private.runner_run_cleanup(p_run uuid) returns void language sql security definer set search_path = '' as $$
  delete from private.runner_run_events where run_id = p_run;
  delete from private.runner_run_data where run_id = p_run;
$$;
create or replace function private.runner_run_cancel(p_run uuid) returns void language sql security definer set search_path = '' as $$
  update public.runner_runs set cancel = true where id = p_run and state in ('queued', 'running');
$$;

do $$
declare f text;
begin
  foreach f in array array['private.runner_can_take(uuid, text)', 'private.runner_heartbeat(uuid, jsonb, text[])',
    'private.runner_run_create(uuid, text, int, text, text, jsonb, bytea, text)', 'private.runner_run_claim(uuid, int)',
    'private.runner_run_beat(uuid, uuid)', 'private.runner_run_events_add(uuid, uuid, jsonb, numeric)', 'private.runner_run_bundle(uuid, uuid)',
    'private.runner_run_finish(uuid, uuid, boolean, jsonb, jsonb, text)', 'private.runner_run_poll(uuid, int)',
    'private.runner_run_take_events(uuid, bigint)', 'private.runner_run_result(uuid)', 'private.runner_run_cleanup(uuid)', 'private.runner_run_cancel(uuid)']
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
