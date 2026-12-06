-- D-939: the online server runs N workers over one Postgres. Each worker registers itself here and beats every 10 s;
-- a task it claims carries its id (tasks.claimed_by). Another worker sees a task whose owner stopped beating (45 s) and
-- takes it back to the queue with a new attempt (D-940). The rows hold no tenant data, so they live in private (the
-- web reads them only through public.system_status, which returns counts).
create table if not exists private.workers (
  id text primary key check (id ~ '^w_[A-Za-z0-9_-]{4,64}$'),
  host text not null check (length(host) between 1 and 120),
  -- D-941: the disk that holds the project mirrors; workers that share it share the id
  storage text not null check (storage ~ '^[A-Za-z0-9._-]{1,64}$'),
  version text not null check (length(version) between 1 and 64),
  capacity int not null check (capacity between 0 and 64),
  running int not null default 0 check (running >= 0),
  state text not null default 'online' check (state in ('online', 'draining', 'stopped')),
  -- what the worker saw of its llm-proxy at the last beat (null: it has none, e.g. desktop)
  proxy_ok boolean,
  started_at timestamptz not null default now(),
  beat_at timestamptz not null default now(),
  stopped_at timestamptz
);
create index if not exists workers_beat on private.workers (beat_at desc);
revoke all on private.workers from public, anon, authenticated;
grant select, insert, update, delete on private.workers to service_role;

-- D-942: the periodic jobs that must run once for the whole system (night shift, evolve, memory sleep, CI poll) run on
-- the holder of a lease; the holder renews it, another worker takes it once it has lapsed.
create table if not exists private.worker_leases (
  name text primary key check (name ~ '^[a-z][a-z0-9_]{1,40}$'),
  holder text not null,
  until timestamptz not null
);
revoke all on private.worker_leases from public, anon, authenticated;
grant select, insert, update, delete on private.worker_leases to service_role;

alter table public.tasks add column if not exists claimed_by text check (claimed_by is null or claimed_by ~ '^w_[A-Za-z0-9_-]{4,64}$');
alter table public.tasks add column if not exists claimed_at timestamptz;
create index if not exists tasks_claimed_by on public.tasks (claimed_by) where claimed_by is not null;
alter table public.tasks drop constraint if exists tasks_retry_reason_check;
alter table public.tasks add constraint tasks_retry_reason_check check (retry_reason in ('channel', 'auto', 'human', 'conflict', 'rebase', 'ci', 'night', 'worker_lost', 'worker_stopped'));

-- D-941: the storage that holds a local project's mirror (null: any worker, e.g. GitHub projects or one machine)
alter table public.repos add column if not exists storage text check (storage is null or storage ~ '^[A-Za-z0-9._-]{1,64}$');

-- D-943: every change of a task's state wakes the web's event streams (LISTEN mandat_tasks); the payload is ids only
create or replace function private.notify_task_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_notify('mandat_tasks', json_build_object('org', new.org_id, 'id', new.id, 'state', new.state, 'seq', new.seq)::text);
  return new;
end $$;
revoke all on function private.notify_task_change() from public;
drop trigger if exists tasks_notify on public.tasks;
create trigger tasks_notify after insert or update of state, seq on public.tasks
  for each row execute function private.notify_task_change();

-- D-944: what the web's "System" page shows: workers by state, the queue, the proxy as the workers last saw it. Counts
-- only; the org's own queue is told apart from the whole system's. A worker is online while it beat within 45 s. A
-- signed-in profile (role authenticated) gets its org's counts only for an org it is a member of (else zeros); the
-- service role (the worker, the web's server actions) for any. anon cannot call it.
create or replace function public.system_status(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with o as (
    select p_org as id where coalesce(current_setting('role', true), 'none') <> 'authenticated'
       or exists (select 1 from public.members m where m.org_id = p_org and m.user_id = auth.uid())
  ), w as (
    select * from private.workers where state <> 'stopped' and beat_at > now() - interval '45 seconds'
  )
  select jsonb_build_object(
    'now', now(),
    'workers_online', (select count(*) from w where state = 'online'),
    'workers_draining', (select count(*) from w where state = 'draining'),
    'capacity', coalesce((select sum(capacity) from w where state = 'online'), 0),
    'running', coalesce((select sum(running) from w), 0),
    'proxy_ok', (select count(*) from w where proxy_ok),
    'proxy_bad', (select count(*) from w where proxy_ok = false),
    'last_beat_at', (select max(beat_at) from private.workers),
    'queued', (select count(*) from public.tasks where state = 'CREATED'),
    'queued_org', (select count(*) from public.tasks where state = 'CREATED' and org_id = (select id from o)),
    'oldest_queued_org_s', (select coalesce(extract(epoch from now() - min(created_at))::int, 0) from public.tasks where state = 'CREATED' and org_id = (select id from o)),
    -- the org's queued tasks no live worker can take (their project's mirror is on a storage without a worker, D-941)
    'stranded_org', (select count(*) from public.tasks t join public.repos r on r.id = t.repo_id
                      where t.state = 'CREATED' and t.org_id = (select id from o) and r.storage is not null
                        and not exists (select 1 from w where w.storage = r.storage and w.state = 'online'))
  )
$$;
revoke all on function public.system_status(uuid) from public, anon, authenticated;
grant execute on function public.system_status(uuid) to authenticated, service_role;
