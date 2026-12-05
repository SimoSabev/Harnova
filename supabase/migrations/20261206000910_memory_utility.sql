-- ML3 (docs/prd/memory-loop.md 3.6–3.7): what each exposure did, decided once when the attempt's verdict is known.
-- helped: the weight (0, 0.5 uncited, 2 cited) when the task reached VERIFIED in no more attempts than the median of its
-- type; harmed: the memory was cited and the attempt FAILED on a check naming the same path or script. A memory's utility
-- is Beta(1 + Σ helped, 1 + Σ harmed) with a 60-day half-life; it promotes a trial, demotes a harmful active memory.
alter table public.memory_exposures add column if not exists helped real not null default 0 check (helped >= 0 and helped <= 2);
alter table public.memory_exposures add column if not exists harmed boolean not null default false;

alter table public.memory_events drop constraint if exists memory_events_action_check;
alter table public.memory_events add constraint memory_events_action_check check (action in ('created', 'edited', 'approved', 'rejected', 'archived', 'restored', 'pinned', 'unpinned', 'superseded', 'merged', 'supported', 'promoted', 'demoted'));
create index if not exists memory_exposures_item on public.memory_exposures (item_id, created_at);
