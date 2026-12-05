-- ML2 (docs/prd/memory-loop.md, Симо 05.12.2026): memory learns from the verdict. A lesson the harness or a sandbox agent
-- proposes is a trial ("проба"): shown in half of the tasks it fits, marked as unconfirmed, and active only after measured
-- use (ML3) or a person's word. New: status trial, source harness (templates from the verdict, fail→pass pairs,
-- episodes), the event "supported" (a duplicate lesson adds support instead of a row), and the exposure slots of a trial
-- (shown) and of a trial held back by the coin (held: the comparison without it).
alter table public.memory_items drop constraint if exists memory_items_status_check;
alter table public.memory_items add constraint memory_items_status_check check (status in ('active', 'pending', 'trial', 'rejected', 'invalid', 'archived'));
alter table public.memory_items drop constraint if exists memory_items_source_check;
alter table public.memory_items add constraint memory_items_source_check check (source in ('human', 'chat', 'agent_session', 'agent_sandbox', 'consolidation', 'harness'));

alter table public.memory_events drop constraint if exists memory_events_action_check;
alter table public.memory_events add constraint memory_events_action_check check (action in ('created', 'edited', 'approved', 'rejected', 'archived', 'restored', 'pinned', 'unpinned', 'superseded', 'merged', 'supported'));

alter table public.memory_exposures drop constraint if exists memory_exposures_slot_check;
alter table public.memory_exposures add constraint memory_exposures_slot_check check (slot in ('core', 'recall', 'trial', 'held', 'interview', 'session'));
alter table public.memory_exposures drop constraint if exists memory_exposures_where;
alter table public.memory_exposures add constraint memory_exposures_where check (
  (task_id is not null and attempt is not null and conversation_id is null and session is null and slot in ('core', 'recall', 'trial', 'held'))
  or (task_id is null and attempt is null and conversation_id is not null and session is null and slot = 'interview')
  or (task_id is null and attempt is null and conversation_id is null and session is not null and slot = 'session')
);
create index if not exists memory_items_learned_day on public.memory_items (repo_id, created_at) where source in ('harness', 'agent_sandbox');
