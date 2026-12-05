-- ML1 (docs/prd/memory-loop.md): which memory was in front of which task attempt, interview or own session, in which
-- slot and at which rank; whether the agent cited it (a USED: line or memory_used) and how the attempt ended. Without
-- this nothing about a memory's use can be measured (П2 of docs/research/memory-loop.md). It goes with the memory when
-- the person deletes it, and with the task.
create table if not exists public.memory_exposures (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.orgs (id) on delete cascade,
  item_id uuid not null references public.memory_items (id) on delete cascade,
  task_id text references public.tasks (id) on delete cascade,
  attempt int check (attempt >= 1),
  conversation_id text references public.conversations (id) on delete cascade,
  session text check (length(session) between 1 and 80),
  slot text not null check (slot in ('core', 'recall', 'interview', 'session')),
  rank int not null check (rank >= 0),
  cited boolean not null default false,
  outcome text check (outcome in ('VERIFIED', 'FAILED', 'UNKNOWN')),
  created_at timestamptz not null default now(),
  constraint memory_exposures_where check (
    (task_id is not null and attempt is not null and conversation_id is null and session is null and slot in ('core', 'recall'))
    or (task_id is null and attempt is null and conversation_id is not null and session is null and slot = 'interview')
    or (task_id is null and attempt is null and conversation_id is null and session is not null and slot = 'session')
  )
);
create unique index if not exists memory_exposures_task_item on public.memory_exposures (task_id, attempt, item_id) where task_id is not null;
create index if not exists memory_exposures_item on public.memory_exposures (item_id, id);
create index if not exists memory_exposures_org on public.memory_exposures (org_id, created_at desc);
alter table public.memory_exposures enable row level security;
alter table public.memory_exposures force row level security;
revoke all on public.memory_exposures from anon, authenticated;
grant select on public.memory_exposures to authenticated;
-- a person sees the exposures of the memories they see (their own user scope, the org's project memory)
create policy memory_exposures_read on public.memory_exposures for select to authenticated
  using (exists (select 1 from public.memory_items m where m.id = item_id));
grant select, insert, update, delete on public.memory_exposures to service_role;
grant usage on sequence public.memory_exposures_id_seq to service_role;
create policy memory_exposures_service on public.memory_exposures for all to service_role using (true) with check (true);
