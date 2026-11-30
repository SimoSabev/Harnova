-- D-808: what the model does while the worker answers a conversation — its thinking, or the words of its answer as they
-- are written ({"kind": "thinking" | "writing", "text": …}, packages/contract ChatLive). The worker clears it when the
-- answer ends; it is never logged.
alter table public.conversations add column if not exists live jsonb
  check (live is null or (jsonb_typeof(live) = 'object' and length(live::text) <= 12000));
