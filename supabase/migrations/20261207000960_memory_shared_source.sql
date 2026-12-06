-- D-964 (docs/prd/memory-shared.md 4.2): a memory shared one reach up lands as a new row with source 'shared' — a trial
-- that proves itself again where it lands, never trusted like its origin (a person's own words are never made invalid
-- by utility; a shared copy can be).
alter table public.memory_items drop constraint if exists memory_items_source_check;
alter table public.memory_items add constraint memory_items_source_check check (source in ('human', 'chat', 'agent_session', 'agent_sandbox', 'consolidation', 'harness', 'shared'));
