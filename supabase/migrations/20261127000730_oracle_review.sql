-- D-731 (critic 27.11.2026, run 6): a ready oracle gets a second reader (a model on the conversation's own route) that
-- compares its hidden tests with the spec. An advisor only: its advice is stored here for the person; it never changes
-- the oracle's status, manifest or hash, and never reaches the writer or a verdict.
alter table public.oracles add column if not exists review_status text not null default 'none'
  check (review_status in ('none', 'queued', 'running', 'done', 'unavailable'));
alter table public.oracles add column if not exists advice jsonb not null default '[]'::jsonb
  check (jsonb_typeof(advice) = 'array' and pg_column_size(advice) <= 32768);
alter table public.oracles add column if not exists review_at timestamptz;
create index if not exists oracles_review_queue on public.oracles (review_status, updated_at) where review_status in ('queued', 'running');
