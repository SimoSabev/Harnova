-- D-1070…D-1072: a Claude subscription signed in on Harnova online itself, without a computer of the person's.
-- Anthropic lets a person sign in to the unmodified Claude Code binary with their own plan where a platform hosts it
-- (https://code.claude.com/docs/en/legal-and-compliance, read 8.12.2026); ChatGPT is not allowed here (D-1071).
-- The web queues a login (public.subscription_logins); a hosted worker with Docker takes it, runs the CLI's own sign-in
-- in a container and keeps the login in a profile volume on its storage (mandat-profile-claude-h<16 hex of the account
-- id>, D-295). The page of the vendor and the state are all the web sees. The code a person pastes from the vendor's page
-- waits in private.subscription_login_codes only until the worker writes it to the CLI's stdin (then it is deleted).
-- A task of <cli>@<name> runs on a hosted worker on the storage that holds the login (private.hosted_account_ready).

create table if not exists public.subscription_accounts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  cli text not null check (cli in ('claude')),
  name text not null check (name ~ '^[a-z0-9][a-z0-9-]{0,31}$'),
  -- pending: the first sign-in has not finished; removing: the volume goes, then the row
  state text not null default 'pending' check (state in ('pending', 'signed_in', 'removing')),
  email text check (email is null or length(email) <= 320),
  plan text check (plan is null or length(plan) <= 100),
  -- the worker storage (private.workers.storage) that holds the profile volume
  storage text check (storage is null or storage ~ '^[A-Za-z0-9._-]{1,64}$'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  signed_in_at timestamptz,
  unique (org_id, cli, name)
);
alter table public.subscription_accounts enable row level security;
alter table public.subscription_accounts force row level security;
revoke all on public.subscription_accounts from anon, authenticated;
grant select on public.subscription_accounts to authenticated;
grant select, insert, update, delete on public.subscription_accounts to service_role;
create policy subscription_accounts_read on public.subscription_accounts for select to authenticated using ((select private.authorize('viewer', org_id)));

create table if not exists public.subscription_logins (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  account_id uuid not null references public.subscription_accounts (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  state text not null default 'queued' check (state in ('queued', 'starting', 'waiting_code', 'waiting_device', 'checking', 'done', 'failed', 'cancelled')),
  -- the vendor's sign-in page (packages/contract HostedLogin checks the host before the web shows it)
  url text check (url is null or (length(url) <= 4096 and url ~ '^https://')),
  failure text check (failure is null or failure in ('busy', 'images_missing', 'start_failed', 'no_url', 'invalid_code', 'not_logged_in', 'timeout', 'cancelled', 'no_server')),
  -- the hosted worker running it (private.workers.id) and its last sign of life
  worker text check (worker is null or worker ~ '^w_[A-Za-z0-9_-]{4,64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  beat_at timestamptz
);
create unique index if not exists subscription_logins_one_live on public.subscription_logins (account_id) where state in ('queued', 'starting', 'waiting_code', 'waiting_device', 'checking');
create index if not exists subscription_logins_queue on public.subscription_logins (created_at) where state = 'queued';
alter table public.subscription_logins enable row level security;
alter table public.subscription_logins force row level security;
revoke all on public.subscription_logins from anon, authenticated;
grant select on public.subscription_logins to authenticated;
grant select, insert, update, delete on public.subscription_logins to service_role;
create policy subscription_logins_read on public.subscription_logins for select to authenticated using ((select private.authorize('viewer', org_id)));

create table if not exists private.subscription_login_codes (
  login_id uuid primary key references public.subscription_logins (id) on delete cascade,
  code text not null check (length(code) between 8 and 512),
  created_at timestamptz not null default now()
);
revoke all on private.subscription_login_codes from public, anon, authenticated;
grant select, insert, update, delete on private.subscription_login_codes to service_role;

-- the task queue's gate (coordination.ts claimNext): a team's signed-in account of this agent on this storage
create or replace function private.hosted_account_ready(p_org uuid, p_agent text, p_storage text) returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.subscription_accounts a
                  where a.org_id = p_org and a.state = 'signed_in' and p_agent = a.cli || '@' || a.name
                    and (p_storage is null or a.storage = p_storage))
$$;
revoke execute on function private.hosted_account_ready(uuid, text, text) from public, anon, authenticated;
grant execute on function private.hosted_account_ready(uuid, text, text) to service_role;
