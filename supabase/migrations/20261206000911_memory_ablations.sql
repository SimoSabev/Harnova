-- ML3 (docs/prd/memory-loop.md 3.6, AC-3.6): bench ablation reports of memory — a pair of tasks with a repeated trap,
-- with the project's memory and without it, measured on the second task. Written by `mandat bench --memory --save`
-- (and by the night sleep, ML4); the Memory screen shows the newest. Never deleted by Mandat.
create table if not exists public.memory_ablations (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.orgs (id) on delete cascade,
  repo_id uuid references public.repos (id) on delete cascade,
  report jsonb not null,
  better boolean not null,
  created_at timestamptz not null default now()
);
create index if not exists memory_ablations_org on public.memory_ablations (org_id, created_at desc);
alter table public.memory_ablations enable row level security;
alter table public.memory_ablations force row level security;
revoke all on public.memory_ablations from anon, authenticated;
grant select on public.memory_ablations to authenticated;
create policy memory_ablations_read on public.memory_ablations for select to authenticated using ((select private.authorize('viewer', org_id)));
grant select, insert on public.memory_ablations to service_role;
grant usage on sequence public.memory_ablations_id_seq to service_role;
create policy memory_ablations_service on public.memory_ablations for all to service_role using (true) with check (true);
