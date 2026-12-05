-- ML5 (docs/prd/memory-loop.md 3.2 Д, D-918): a model reflector's DOWNVOTE (and the old memory an UPDATE would replace)
-- is a recorded signal on the memory: a "downvoted" event with the evidence it cites. It does not move a status itself.
alter table public.memory_events drop constraint if exists memory_events_action_check;
alter table public.memory_events add constraint memory_events_action_check check (action in ('created', 'edited', 'approved', 'rejected', 'archived', 'restored', 'pinned', 'unpinned', 'superseded', 'merged', 'supported', 'promoted', 'demoted', 'downvoted'));
