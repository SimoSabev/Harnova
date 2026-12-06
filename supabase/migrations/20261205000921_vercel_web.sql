-- D-932: on Vercel the web has no disk shared with the worker and no git, so "Add project by address" becomes a request:
-- the web writes it here (service role), the worker clones the mirror next to its own disk and writes the answer back,
-- and the web reads it. A private repository's token (D-929) travels sealed under the KEK (as private.api_keys) and the
-- worker wipes it as soon as the clone is over, whatever the outcome.
create table if not exists private.project_adds (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  url text not null check (url ~ '^https://' and length(url) <= 300),
  token_ciphertext bytea check (octet_length(token_ciphertext) between 1 and 4096),
  token_nonce bytea check (octet_length(token_nonce) = 12),
  token_kek_id text check (token_kek_id ~ '^[0-9a-f]{1,64}$'),
  state text not null default 'pending' check (state in ('pending', 'working', 'done', 'failed')),
  reply jsonb,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  constraint project_adds_token_whole check ((token_ciphertext is null) = (token_nonce is null) and (token_nonce is null) = (token_kek_id is null)),
  constraint project_adds_answered check ((state in ('done', 'failed')) = (reply is not null))
);
create index if not exists project_adds_pending on private.project_adds (created_at) where state = 'pending';
revoke all on private.project_adds from public, anon, authenticated;
grant select, insert, update, delete on private.project_adds to service_role;

-- D-933: Better Auth's rate limit in the database (rateLimit.storage = "database"): every copy of the web (Vercel runs
-- many) counts the same sign-in attempts per address. The columns are the ones Better Auth 1.7.14 expects
-- (@better-auth/core/dist/db/get-tables.mjs: key unique, count, lastRequest as a bigint of milliseconds).
create table if not exists better_auth."rateLimit" (
  id text primary key,
  key text not null unique,
  count integer not null,
  "lastRequest" bigint not null
);
revoke all on better_auth."rateLimit" from public, anon, authenticated;
grant select, insert, update, delete on better_auth."rateLimit" to mandat_web;

-- D-934: Better Auth's pool used to set search_path=better_auth as a connection option; a database pooler (Supabase's,
-- for a web on Vercel) may not pass such options on. The role's own setting does the same on every connection. The
-- web's other queries name their schema (public., private., auth.), and no public table shares a name with Better
-- Auth's, so better_auth first changes nothing for them.
alter role mandat_web set search_path = better_auth, public, extensions;
