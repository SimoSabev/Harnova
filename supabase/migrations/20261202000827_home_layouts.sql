-- D-827 (Simo 2.12.2026): Home is the person's own — which blocks it shows, their order, size and colour, the density
-- and the preset (packages/contract HomeLayout). One row per person and org; the person reads only their own row, only
-- the server writes (after the schema). Not a secret and nothing else depends on it: a bad row is read as the default.
create table if not exists public.home_layouts (
  user_id uuid not null references auth.users (id) on delete cascade,
  org_id uuid not null references public.orgs (id) on delete cascade,
  layout jsonb not null check (jsonb_typeof(layout) = 'object' and length(layout::text) <= 4000),
  updated_at timestamptz not null default now(),
  primary key (user_id, org_id)
);
alter table public.home_layouts enable row level security;
alter table public.home_layouts force row level security;
revoke all on public.home_layouts from anon, authenticated;
grant select on public.home_layouts to authenticated;
create policy home_layouts_read on public.home_layouts for select to authenticated
  using (user_id = (select auth.uid()) and (select private.authorize('viewer', org_id)));
grant select, insert, update, delete on public.home_layouts to service_role;
create policy home_layouts_service on public.home_layouts for all to service_role using (true) with check (true);
