-- D-909: the online web — profiles by Better Auth (email + password, GitHub when its OAuth app is set). Better Auth
-- keeps its own four tables in the schema better_auth (the web server reaches them over its own pool with
-- search_path=better_auth; no user role may). A profile's id is a UUID and is ALSO its auth.users id, so RLS
-- (auth.uid() from request.jwt.claims) works unchanged. On sign-up the profile gets a personal org: the org is the
-- tenant of every table (teams_rls.test.sql, online_profiles.test.sql), so one profile never sees another's projects,
-- tasks, keys or memory.
create schema if not exists better_auth;
revoke all on schema better_auth from public;

create table if not exists better_auth."user" (
  id text primary key,
  name text not null,
  email text not null unique,
  "emailVerified" boolean not null default false,
  image text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create table if not exists better_auth.session (
  id text primary key,
  "expiresAt" timestamptz not null,
  token text not null unique,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now(),
  "ipAddress" text,
  "userAgent" text,
  "userId" text not null references better_auth."user" (id) on delete cascade
);
create index if not exists ba_session_user on better_auth.session ("userId");
create table if not exists better_auth.account (
  id text primary key,
  "accountId" text not null,
  "providerId" text not null,
  "userId" text not null references better_auth."user" (id) on delete cascade,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope text,
  password text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists ba_account_user on better_auth.account ("userId");
create table if not exists better_auth.verification (
  id text primary key,
  identifier text not null,
  value text not null,
  "expiresAt" timestamptz not null,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists ba_verification_identifier on better_auth.verification (identifier);
revoke all on all tables in schema better_auth from public;

-- sign-up → the profile's auth.users row, its personal org (owner) and the two default model channels (the keys are
-- the profile's own, sealed in private.api_keys). Idempotent: a second call returns the same org.
create or replace function private.online_provision(p_user uuid, p_email text, p_name text)
  returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
  v_anthropic uuid := gen_random_uuid();
  v_openai uuid := gen_random_uuid();
begin
  if p_email is null or length(p_email) not between 3 and 320 then raise exception 'bad email'; end if;
  insert into auth.users (id, email, created_at) values (p_user, lower(p_email), now())
    on conflict (id) do update set email = excluded.email;
  select m.org_id into v_org from public.members m where m.user_id = p_user order by m.created_at limit 1;
  if v_org is not null then return v_org; end if;
  insert into public.orgs (name) values (left(coalesce(nullif(trim(p_name), ''), split_part(p_email, '@', 1)), 100)) returning id into v_org;
  insert into public.members (org_id, user_id, role) values (v_org, p_user, 'owner');
  insert into public.model_channels (id, org_id, label, provider, kind, model, budget_usd_day, quality, cost) values
    (v_anthropic, v_org, 'anthropic-key', 'anthropic', 'api_key', 'claude-sonnet-5-5', 3, 0.9, 0.6),
    (v_openai, v_org, 'openai-key', 'openai', 'api_key', 'gpt-5-codex', 3, 0.85, 0.5);
  insert into public.routing_rules (org_id, priority, match, channel_id, repo_id, mode, fallback_channel_ids)
    values (v_org, 1, '{}', v_anthropic, null, 'auto', array[v_openai]);
  return v_org;
end $$;
revoke all on function private.online_provision(uuid, text, text) from public, anon, authenticated;
grant execute on function private.online_provision(uuid, text, text) to service_role;
