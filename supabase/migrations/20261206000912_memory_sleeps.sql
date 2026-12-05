-- ML4 (docs/prd/memory-loop.md 3.4): the night "sleep" of a project's memory. One row per sleep: applied (its moves,
-- conventions and the core hash before and after), refused (the golden set fell under D-401's thresholds — nothing was
-- applied) or undone (every event of the sleep was reversed by one action). The events of a sleep carry its id
-- (memory_events.after->>'sleep'), which is what "Върни" reverses. Nothing is deleted.
create table if not exists public.memory_sleeps (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  repo_id uuid not null references public.repos (id) on delete cascade,
  status text not null check (status in ('applied', 'refused', 'undone')),
  core_before text not null check (core_before ~ '^sha256:[0-9a-f]{64}$'),
  core_after text not null check (core_after ~ '^sha256:[0-9a-f]{64}$'),
  counts jsonb not null default '{}'::jsonb,
  reason text check (length(reason) <= 500),
  created_at timestamptz not null default now(),
  undone_at timestamptz
);
create index if not exists memory_sleeps_repo on public.memory_sleeps (repo_id, created_at desc);
create index if not exists memory_events_sleep on public.memory_events ((after ->> 'sleep')) where after ? 'sleep';
alter table public.memory_sleeps enable row level security;
alter table public.memory_sleeps force row level security;
revoke all on public.memory_sleeps from anon, authenticated;
grant select on public.memory_sleeps to authenticated;
create policy memory_sleeps_read on public.memory_sleeps for select to authenticated using ((select private.authorize('viewer', org_id)));
grant select, insert, update on public.memory_sleeps to service_role;
create policy memory_sleeps_service on public.memory_sleeps for all to service_role using (true) with check (true);
